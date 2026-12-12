import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import type { AgentSession, BuildSystemPromptOptions, SessionManager } from "@earendil-works/pi-coding-agent";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import { collapseSystemMessages, createAssistantMessageEventStream, getSystemMessageText, type AssistantMessage, type Message } from "@earendil-works/pi-ai";
import type { InteractionMode } from "@vela/shared";
import { AgentRuntime, type AgentRuntimeOptions } from "../src/runtime.ts";
import type { AgentSessionRequest } from "../src/agent-control.ts";
import { promptSnapshotEntryType } from "../src/prompt-assembly.ts";
import { compilePromptBase, digestPromptBase } from "../src/prompt-modules.ts";
import { createPromptSnapshot, promptSnapshotPath, readPromptSnapshot } from "../src/prompt-snapshot.ts";
import { SandboxPermissionManager } from "../../workspace/src/sandbox-permission-manager.ts";
import { createSandboxedToolDefinitions } from "../../workspace/src/sandbox-tools.ts";

interface Request { head: string; history: string[]; messages: Message[] }

type Internals = {
  conversations: Map<string, { session: AgentSession; sessionManager: SessionManager; sessionFile: string | null }>;
  createChildSession(entry: unknown, input: AgentSessionRequest): Promise<AgentSession>;
};

/** One scripted reply; records the provider-facing request as a collapsing transport would send it. */
function script(target: AgentSession, requests: Request[]): void {
  const stream: StreamFn = (model, context) => {
    const messages = structuredClone(context.messages) as Message[];
    const collapsed = collapseSystemMessages({ messages }).messages;
    const head = collapsed[0]?.role === "system" ? getSystemMessageText(collapsed[0]) : "";
    requests.push({ head, history: collapsed.filter(message => message.role !== "system").map(message => JSON.stringify(message)), messages });
    const message: AssistantMessage = { role: "assistant", api: model.api, provider: model.provider, model: model.id,
      content: [{ type: "text", text: "done" }], stopReason: "stop", timestamp: 1,
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
    const output = createAssistantMessageEventStream();
    output.push({ type: "start", partial: message });
    output.push({ type: "done", reason: "stop", message });
    return output;
  };
  target.agent.streamFunction = stream;
}

const piContextFile = { path: "/workspace/AGENTS.md", content: "Pi contextFiles must not enter the system prompt." };
const historicalContext = "<project_context>\nProject-specific instructions and guidelines:\n\n<project_instructions path=\"old/AGENTS.md\">\nRetired file instruction.\n</project_instructions>\n</project_context>";
const firstTool = { name: "fixture_first", description: "Initial tool", parameters: { type: "object" } };
const laterTool = { name: "fixture_later", description: "Later tool", parameters: { type: "object" } };

function injectPiContextFile(session: AgentSession): void {
  const { _baseSystemPromptOptions: prompt } = session as unknown as { _baseSystemPromptOptions: BuildSystemPromptOptions };
  prompt.contextFiles = [piContextFile];
}

const contextRecords = (request: Request) => request.messages.flatMap(message => {
  if (message.role !== "user") return [];
  const text = typeof message.content === "string" ? message.content : message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("");
  return text.startsWith("<vela_runtime_context") ? [text] : [];
});

async function fixture(t: TestContext, options: Partial<AgentRuntimeOptions> = {}) {
  const root = await mkdtemp(join(tmpdir(), "vela-modular-prompt-"));
  const cwd = join(root, "workspace");
  const agentDir = join(root, "agent");
  await mkdir(cwd);
  await mkdir(agentDir);
  const children: AgentSession[] = [];
  // One hook, in order: sessions and the runtime stop writing before the directory goes away.
  t.after(async () => {
    for (const session of children) session.dispose();
    await runtime.dispose();
    await rm(root, { recursive: true, force: true });
  });
  const permission = new SandboxPermissionManager(join(root, "permissions.json"));
  const folders: string[] = [];
  const preference = { value: "Use metric units." };
  const runtimeOptions: AgentRuntimeOptions = {
    cwd, agentDir, promptAssembly: "modular", globalPrompt: () => preference.value, workspaceFolders: () => folders,
    modelDirectory: { configDir: agentDir, refreshCatalogOnStart: false },
    toolFactory: dir => createSandboxedToolDefinitions({ cwd: dir, workspace: dir, permission }),
    ...options,
  };
  const requests: Request[] = [];
  let runtime = new AgentRuntime(runtimeOptions);
  await runtime.addModel({ providerId: "prompt-local", providerName: "Prompt fixture", modelId: "prompt-model",
    modelName: "Prompt fixture", api: "openai-completions", baseUrl: "http://127.0.0.1:1/v1",
    apiKey: "synthetic-test-key", reasoning: false, contextWindow: 32768, maxTokens: 4096 });
  await runtime.saveAgentSettings({ ...await runtime.getAgentSettings(), provider: "prompt-local", modelId: "prompt-model" });

  const internals = () => runtime as unknown as Internals;
  const entry = (id: string) => internals().conversations.get(id)!;
  async function create(): Promise<string> {
    const id = (await runtime.createConversation(cwd)).id!;
    await runtime.renameConversation(id, "Modular prompt fixture");
    return id;
  }
  async function send(id: string, mode: InteractionMode = "agent"): Promise<Request> {
    if (runtime.getSnapshot(id).mode !== mode) await runtime.setMode(id, mode);
    script(entry(id).session, requests);
    const before = requests.length;
    await runtime.prompt(id, `${mode} turn ${before}`);
    assert.equal(requests.length, before + 1, runtime.getSnapshot(id).error ?? "the scripted model must receive one request");
    return requests.at(-1)!;
  }
  async function restart(): Promise<void> {
    await runtime.dispose();
    runtime = new AgentRuntime(runtimeOptions);
  }
  async function child(id: string, kind: "general" | "explore") {
    const session = await internals().createChildSession(entry(id), { agentId: `${kind}-fixture`, parentId: id, parentPath: "/root",
      parentSession: entry(id).session, kind, name: kind, path: `/root/${kind}`, forkMessages: [], customTools: [] });
    children.push(session);
    return async () => {
      script(session, requests);
      await session.prompt(`${kind} turn`);
      return { request: requests.at(-1)!, file: session.sessionManager.getSessionFile()! };
    };
  }
  return { runtime: () => runtime, create, send, restart, child, entry, folders, preference, requests, agentDir };
}

describe("modular system prompt", () => {
  it("does not lock a draft, then keeps the request head byte-identical across live changes", { timeout: 30_000 }, async t => {
    const f = await fixture(t);
    const id = await f.create();
    const file = f.entry(id).sessionFile!;
    assert.equal(existsSync(promptSnapshotPath(file)), false, "creating an empty chat does not freeze its prompt");
    assert.deepEqual(f.runtime().getPromptStatus(id), { state: "draft" });

    injectPiContextFile(f.entry(id).session);
    const first = await f.send(id, "agent");
    const stored = readPromptSnapshot(promptSnapshotPath(file));
    assert.equal(stored.status, "ok");
    assert.ok(!stored.snapshot.base.modules.some(module => module.id === "project_context"));
    assert.ok(!first.head.includes(piContextFile.content));
    assert.equal(f.runtime().getPromptStatus(id)?.state, "locked");
    assert.match(first.head, /User preferences[\s\S]*Use metric units\./);
    assert.match(first.head, /<vela_runtime_contract>/);
    assert.doesNotMatch(first.head, /<vela_mode>|<vela_subagent_models>/, "live sections stay out of the base");
    assert.equal(contextRecords(first).length, 1);
    assert.match(contextRecords(first)[0]!, /<control id="subagent_models">/);

    const noop = await f.send(id, "agent");
    assert.equal(contextRecords(noop).length, 1, "an unchanged state adds no record");

    const plan = await f.send(id, "plan");
    const planRecord = contextRecords(plan).at(-1)!;
    assert.match(planRecord, /<control id="mode">\n[\s\S]*Plan mode/);
    const position = (needle: string) => plan.messages.findLastIndex(message => JSON.stringify(message).includes(needle));
    assert.ok(position("Plan mode") < position("plan turn"), "after the first request, state arrives before the new work");
    assert.equal(plan.messages.at(-1)?.role, "user");
    assert.match(JSON.stringify(plan.messages.at(-1)), /plan turn/);

    f.folders.push("/extra");
    f.preference.value = "Use imperial units.";
    const changed = await f.send(id, "agent");
    assert.match(contextRecords(changed).at(-1)!, /<control id="workspace_folders">[\s\S]*\/extra/);

    for (const request of [noop, plan, changed]) assert.equal(request.head, first.head);
    assert.doesNotMatch(changed.head, /imperial/, "a preference edit does not rewrite a locked base");
    for (const [index, request] of [first, noop, plan].entries()) {
      const next = [noop, plan, changed][index]!;
      assert.deepEqual(next.history.slice(0, request.history.length), request.history, "earlier history is replayed unchanged");
    }
  });

  it("updates the model identity without changing the locked prompt after a model switch", async t => {
    const f = await fixture(t);
    const id = await f.create();
    const first = await f.send(id);
    assert.doesNotMatch(first.head, /<model>|prompt-model/);
    assert.match(contextRecords(first).at(-1)!, /<control id="model_capabilities">[\s\S]*prompt-model/);
    await f.runtime().registerModel({ providerId: "prompt-local", providerName: "Prompt fixture", modelId: "alternate-model",
      modelName: "Alternate", api: "openai-completions", baseUrl: "http://127.0.0.1:1/v1",
      apiKey: "synthetic-test-key", reasoning: false, contextWindow: 32768, maxTokens: 4096 });
    await f.runtime().selectModel("prompt-local", "alternate-model", id);
    const next = await f.send(id);
    assert.equal(next.head, first.head);
    assert.match(contextRecords(next).at(-1)!, /alternate-model/);
    assert.doesNotMatch(contextRecords(next).at(-1)!, /prompt-model/);
  });

  it("keeps checklist tool names out of a locked Codex base and leaves them to the mode record", { timeout: 30_000 }, async t => {
    const f = await fixture(t, { systemPromptProfile: "codex" });
    f.runtime().setRunView(true);
    const id = await f.create();
    const first = await f.send(id, "agent");
    assert.match(first.head, /## Ambition vs\. precision/, "the Codex rules are sealed");
    assert.doesNotMatch(first.head, /update_todos|update_plan/);
    assert.match(contextRecords(first).join("\n"), /<control id="mode">[\s\S]*update_todos/);
    f.runtime().setRunView(false);
    const off = await f.send(id, "agent");
    assert.equal(off.head, first.head);
    assert.doesNotMatch(contextRecords(off).at(-1)!, /update_todos/, "the mode record follows the current tools");
  });

  it("replays the saved bytes after a restart and refuses to run without them", { timeout: 30_000 }, async t => {
    const f = await fixture(t);
    const id = await f.create();
    const first = await f.send(id, "agent");
    f.preference.value = "Answer in haiku.";
    await f.restart();
    await f.runtime().switchConversation(id);
    const resumed = await f.send(id, "agent");
    assert.equal(resumed.head, first.head);
    assert.equal(contextRecords(resumed).length, 1, "the restored history already carries the current state");

    // A running session keeps the bytes it loaded; a reopened one must find them on disk.
    await unlink(promptSnapshotPath(f.entry(id).sessionFile!));
    await f.restart();
    await f.runtime().switchConversation(id);
    const before = f.requests.length;
    f.entry(id).session.agent.streamFunction = (() => { throw new Error("must not reach the provider"); }) as StreamFn;
    await f.runtime().prompt(id, "after loss");
    assert.equal(f.requests.length, before);
    assert.match(f.runtime().getSnapshot(id).error ?? "", /locked system prompt is missing/);
    assert.equal(f.runtime().getPromptStatus(id)?.state, "error");
  });

  it("keeps existing chats on the legacy prompt and never locks with the switch off", { timeout: 30_000 }, async t => {
    const f = await fixture(t, { promptAssembly: "legacy" });
    const id = await f.create();
    injectPiContextFile(f.entry(id).session);
    const legacy = await f.send(id, "agent");
    assert.ok(!legacy.head.includes(piContextFile.content));
    assert.equal(existsSync(promptSnapshotPath(f.entry(id).sessionFile!)), false);
    assert.match(legacy.head, /<vela_mode>/);
    assert.equal(f.runtime().getPromptStatus(id)?.state, "legacy");
    f.preference.value = "Use imperial units.";
    assert.match((await f.send(id, "agent")).head, /imperial/, "legacy chats keep applying preference edits live");
  });

  it("reopens an older seal without rewriting it and renders the exact head even with opaque system history", { timeout: 30_000 }, async t => {
    const f = await fixture(t);
    const id = await f.create();
    const { sessionManager: manager, sessionFile } = f.entry(id);
    const path = promptSnapshotPath(sessionFile!);
    const base = compilePromptBase({ preamble: "Locked preamble.", cwd: "/sealed/workspace", parts: {
      vela_rules: "Locked rules.\n\nKeep the spacing.",
      vela_global_prompt: "Locked preferences.",
    } });
    const text = historicalContext.split("\n").slice(1, -1).join("\n");
    base.modules.splice(1, 0, {
      id: "project_context", version: 1, slot: "workspace", source: "workspace", text,
      sha256: createHash("sha256").update(text).digest("hex"),
    });
    base.sha256 = digestPromptBase(base);
    createPromptSnapshot(path, { kind: "vela-prompt-snapshot", schema: 1, role: "root", profile: "v2",
      createdAt: "2026-01-01T00:00:00.000Z", base });
    const original = await readFile(path, "utf8");
    manager.appendCustomEntry(promptSnapshotEntryType, { sha256: base.sha256 });
    manager.appendMessage({ role: "system", content: `Old opaque prompt.\n\n${historicalContext}`, toolsAdded: [firstTool], timestamp: 1 });
    manager.appendMessage({ role: "user", content: "Previous turn", timestamp: 2 });
    manager.appendMessage({ role: "system", content: "", sections: { project_context: historicalContext },
      toolsRemoved: [{ name: firstTool.name }], toolsAdded: [laterTool], timestamp: 3 });
    manager.appendCustomMessageEntry("fixture-file-instructions", "<project_context>Keep this separate instruction message.</project_context>", false);

    await f.restart();
    await f.runtime().switchConversation(id);
    const request = await f.send(id);
    const [head, , toolChange] = request.messages;
    const expected = "Locked preamble.\n\n<cwd>\n/sealed/workspace\n</cwd>\n\n<vela_rules>\nLocked rules.\n\nKeep the spacing.\n</vela_rules>\n\n<vela_global_prompt>\nLocked preferences.\n</vela_global_prompt>";
    assert.ok(head?.role === "system");
    assert.equal(getSystemMessageText(head), expected);
    assert.equal(request.head, expected);
    assert.deepEqual(head.toolsAdded, [firstTool]);
    assert.deepEqual(toolChange, { role: "system", timestamp: 3, content: "", toolsRemoved: [{ name: firstTool.name }], toolsAdded: [laterTool] });
    assert.doesNotMatch(JSON.stringify(request.messages), /Retired file instruction|Old opaque prompt/);
    assert.ok(request.history.some(line => line.includes("Keep this separate instruction message.")));
    assert.ok(contextRecords(request).length > 0);
    assert.equal((await f.send(id)).head, expected);
    assert.equal(await readFile(path, "utf8"), original);
    const restored = readPromptSnapshot(path);
    assert.equal(restored.status, "ok");
    assert.deepEqual(restored.snapshot.base, base);
    assert.equal(f.runtime().getPromptStatus(id)?.state, "locked");
  });

  it("scrubs an old Pi compaction checkpoint and later legacy patches without changing stored messages or tool deltas", { timeout: 30_000 }, async t => {
    const f = await fixture(t, { promptAssembly: "legacy" });
    const id = await f.create();
    const { sessionManager: manager, sessionFile } = f.entry(id);
    manager.appendMessage({ role: "system", content: "", sections: { preamble: "Historical lead.", project_context: historicalContext },
      toolsAdded: [firstTool], timestamp: 1 });
    manager.appendMessage({ role: "user", content: "Compacted turn", timestamp: 2 });
    manager.appendCompaction("Historical summary.", null, 10);
    manager.appendMessage({ role: "user", content: "Kept turn", timestamp: 3 });
    manager.appendMessage({ role: "system", content: "Historical addendum.", sections: { project_context: historicalContext },
      toolsRemoved: [{ name: firstTool.name }], toolsAdded: [laterTool], timestamp: 4 });
    const original = await readFile(sessionFile!, "utf8");
    assert.match(original, /"systemMessage":\{[^\n]*Retired file instruction/);

    await f.restart();
    await f.runtime().switchConversation(id);
    const request = await f.send(id);
    assert.doesNotMatch(JSON.stringify(request.messages), /Retired file instruction|project_context/);
    const [head] = request.messages;
    assert.ok(head?.role === "system");
    assert.equal(getSystemMessageText(head), "Historical lead.");
    assert.deepEqual(head.toolsAdded, [firstTool]);
    assert.deepEqual(request.messages.find(message => message.role === "system" && message.timestamp === 4), {
      role: "system", timestamp: 4, content: "Historical addendum.", toolsRemoved: [{ name: firstTool.name }], toolsAdded: [laterTool],
    });
    assert.match(request.head, /<vela_mode>/);
    assert.ok(request.history.some(line => line.includes("Historical summary.")));
    assert.ok((await readFile(sessionFile!, "utf8")).startsWith(original));
  });

  it("gives children their own sealed base with the parent's locked preferences", { timeout: 30_000 }, async t => {
    const f = await fixture(t);
    const id = await f.create();
    await f.send(id, "agent");
    f.preference.value = "Edited after the parent locked.";
    const turn = await f.child(id, "explore");
    const { request, file } = await turn();
    assert.equal(readPromptSnapshot(promptSnapshotPath(file)).status, "ok");
    assert.notEqual(promptSnapshotPath(file), promptSnapshotPath(f.entry(id).sessionFile!));
    assert.match(request.head, /read-only investigation subagent/);
    assert.match(request.head, /Use metric units\./);
    assert.doesNotMatch(request.head, /Edited after the parent locked/);
    const again = await turn();
    assert.equal(again.request.head, request.head);
  });

  it("branches inherit the locked base by default or re-lock with the latest defaults", { timeout: 30_000 }, async t => {
    const f = await fixture(t);
    const id = await f.create();
    const first = await f.send(id, "agent");
    f.preference.value = "Newest defaults.";
    const inherited = (await f.runtime().branchConversation(id, 0)).id!;
    const inheritedRequest = await f.send(inherited, "agent");
    assert.equal(inheritedRequest.head, first.head);
    const latest = (await f.runtime().branchConversation(id, 0, { latestPrompt: true })).id!;
    const latestRequest = await f.send(latest, "agent");
    assert.match(latestRequest.head, /Newest defaults\./);
    assert.doesNotMatch(latestRequest.head, /Use metric units\./);
    assert.equal((await f.send(latest, "agent")).head, latestRequest.head);
    const original = await f.send(id, "agent");
    assert.equal(original.head, first.head, "the source chat is unchanged");
    for (const request of [inheritedRequest, latestRequest]) {
      assert.ok(request.messages.some(message => message.role === "user"), "the branch keeps its history");
    }
  });

  it("removes memory from the outgoing request as soon as memory is turned off", { timeout: 30_000 }, async t => {
    const f = await fixture(t);
    await writeFile(join(f.agentDir, "MEMORY.md"), "Prefers tabs over spaces.\n", "utf8");
    const id = await f.create();
    const withMemory = await f.send(id, "agent");
    const records = contextRecords(withMemory).join("\n");
    assert.match(records, /<reference id="memory">[\s\S]*Prefers tabs over spaces\./);
    assert.match(records, /<control id="memory_guidance">/);
    assert.doesNotMatch(withMemory.head, /Prefers tabs/, "memory excerpts never enter the locked base");
    await f.runtime().setMemoryEnabled(false);
    const without = await f.send(id, "agent");
    assert.equal(without.head, withMemory.head);
    assert.doesNotMatch(JSON.stringify(without.messages), /Prefers tabs over spaces/);
    assert.match(contextRecords(without).at(-1)!, /<removed id="memory" \/>/);
    await f.runtime().setMemoryEnabled(true);
    assert.match(JSON.stringify((await f.send(id, "agent")).messages), /Prefers tabs over spaces/);
  });
});

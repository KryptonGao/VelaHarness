import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, unlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { createAssistantMessageEventStream, getSystemMessageText, type AssistantMessage, type Message, type ToolCall } from "@earendil-works/pi-ai";
import type { AgentSession, AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { CustomModelApi, ProjectInstructionFiles } from "@vela/shared";
import { AgentRuntime, type AgentRuntimeOptions } from "../src/runtime.ts";
import { selectForkMessages, type AgentSessionRequest } from "../src/agent-control.ts";
import { projectInstructionUsage } from "../src/project-instructions.ts";

const providerId = "project-instruction-fixture";
const modelId = "project-instruction-model";
const rootRule = "# Project scope\n\nUse `alpha` as the output label.\n- Keep <sample> verbatim.";
const updatedRule = rootRule.replace("alpha", "omega");
const claudeRule = "# Local conventions\n\nPreserve the `Copper Finch` headings.";
const nestedRule = "Use the `Marble Heron` fixture in this directory.";
const siblingRule = "Use the `Indigo Tern` fixture in this directory.";
const fileContents = "Fixture read: `nested/note.txt`\n";
const summary = "The compacted conversation contains a synthetic history summary.";
const windowTokens = 20_000;

interface ModelMessage { role: string; text: string }

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.flatMap(block => typeof block?.text === "string" ? [block.text] : []).join("");
}

function modelMessages(messages: Message[]): ModelMessage[] {
  return messages.map(message => ({ role: message.role,
    text: message.role === "system" ? getSystemMessageText(message) : textOf(message.content) }));
}

function oneUserMessage(messages: ModelMessage[], text: string): number {
  const indices = messages.flatMap((message, index) => message.text.includes(text) ? [index] : []);
  assert.equal(indices.length, 1, `expected exactly one model message containing ${JSON.stringify(text)}`);
  const index = indices[0]!;
  assert.equal(messages[index]!.role, "user", `${JSON.stringify(text)} must be user text, not system or tool content`);
  return index;
}

function assertFiles(messages: ModelMessage[], expected: string[], excluded: string[] = []): void {
  const instructions = messages.filter(message => message.text.startsWith("Project instructions "));
  assert.equal(instructions.length, expected.length);
  for (const [index, body] of expected.entries()) {
    assert.equal(instructions[index]!.role, "user");
    assert.ok(instructions[index]!.text.endsWith(`\n\n${body}`), `expected instruction ${index + 1}: ${body}`);
  }
  for (const body of excluded) assert.ok(messages.every(message => !message.text.includes(body)), `unexpected instruction: ${body}`);
}

function initialInstructions(messages: ModelMessage[], task: string): void {
  const taskIndex = oneUserMessage(messages, task);
  const positions = [rootRule, claudeRule].map(rule => oneUserMessage(messages, rule));
  assert.equal(new Set(positions).size, positions.length, "each instruction file gets its own message");
  assert.ok(positions.every(index => index < taskIndex), "instruction messages precede, and are separate from, the task");
}

function assertHistoryPrefix(previous: Message[], next: Message[]): Message[] {
  const history = (messages: Message[]) => messages.filter(message => message.role !== "system");
  const prefix = history(previous);
  const expanded = history(next);
  assert.deepEqual(expanded.slice(0, prefix.length), prefix, "previous model-facing history must be replayed verbatim");
  return expanded.slice(prefix.length);
}

async function fixture(test: TestContext, promptAssembly: AgentRuntimeOptions["promptAssembly"], wire?: { api: CustomModelApi; baseUrl: string }) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "vela-project-instruction-runtime-"));
  const project = join(root, "project");
  const cwd = join(project, "workspace");
  const agentDir = join(root, "agent");
  await mkdir(cwd, { recursive: true });
  await mkdir(agentDir);
  const agentsPath = join(cwd, "AGENTS.md");
  const claudePath = join(project, "CLAUDE.md");
  await writeFile(agentsPath, rootRule);
  await writeFile(claudePath, claudeRule);
  const options: AgentRuntimeOptions = { cwd, agentDir, promptAssembly, modelDirectory: { configDir: agentDir, refreshCatalogOnStart: false } };
  let runtime = new AgentRuntime(options);
  test.after(async () => { await runtime.dispose(); await rm(root, { recursive: true, force: true }); });
  await runtime.setMemoryEnabled(false);
  await runtime.addModel({ providerId, providerName: "Project instruction fixture", modelId, modelName: modelId,
    api: wire?.api ?? "openai-completions", baseUrl: wire?.baseUrl ?? "http://127.0.0.1:1/v1",
    apiKey: "synthetic-test-key", reasoning: false, contextWindow: windowTokens, maxTokens: 2048 });
  await runtime.saveAgentSettings({ ...await runtime.getAgentSettings(), provider: providerId, modelId });
  const id = (await runtime.createConversation(cwd)).id!;
  await runtime.renameConversation(id, "Project instruction fixture");
  const internals = () => runtime as unknown as { conversations: Map<string, { session: AgentSession }>; createChildSession(entry: unknown, input: AgentSessionRequest): Promise<AgentSession> };
  const session = (conversationId = id) => internals().conversations.get(conversationId)!.session;
  const child = async (fork: "all" | "none") => {
    const parentSession = session();
    const childSession = await internals().createChildSession(internals().conversations.get(id), { agentId: `child-${fork}`, kind: "general", name: fork,
      parentId: id, parentPath: "/root", parentSession, path: `/root/${fork}`, fork, forkMessages: selectForkMessages(parentSession.messages, fork), customTools: [] });
    test.after(() => childSession.dispose());
    return childSession;
  };
  const prompt = async (text: string) => {
    await runtime.prompt(id, text);
    assert.equal(runtime.getSnapshot(id).error, null);
  };
  const restart = async () => {
    await runtime.dispose();
    runtime = new AgentRuntime(options);
    await runtime.switchConversation(id);
  };
  const configure = async (enabled: boolean, files: ProjectInstructionFiles) => {
    await runtime.saveAgentSettings({ ...await runtime.getAgentSettings(), projectInstructions: { enabled, files } });
  };
  return { runtime: () => runtime, id, session, child, prompt, restart, configure, cwd, agentsPath, claudePath };
}

type Reply = { content: string | ToolCall[]; input?: number };

function script(session: AgentSession) {
  const provider = session.modelRuntime.getProvider(providerId);
  assert.ok(provider);
  const normal: Message[][] = [];
  const summaries: Message[][] = [];
  const replies: Reply[] = [];
  provider.streamSimple = (model, request) => {
    const messages = modelMessages(request.messages);
    const isSummary = messages.some(message => message.role === "user" &&
      (message.text.startsWith("# Conversation\n") || message.text.startsWith("<conversation>\n")));
    (isSummary ? summaries : normal).push(structuredClone(request.messages));
    const reply = isSummary ? { content: summary } : replies.shift() ?? { content: "Fixture reply" };
    const input = reply.input ?? 100;
    const stopReason = typeof reply.content === "string" ? "stop" : "toolUse";
    const message: AssistantMessage = {
      role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
      content: typeof reply.content === "string" ? [{ type: "text", text: reply.content }] : reply.content, stopReason,
      usage: { input, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: input + 5,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    };
    const stream = createAssistantMessageEventStream();
    stream.push({ type: "start", partial: message });
    if (typeof reply.content !== "string") {
      reply.content.forEach((toolCall, contentIndex) => stream.push({ type: "toolcall_end", contentIndex, toolCall, partial: message }));
    }
    stream.push({ type: "done", reason: stopReason, message });
    return stream;
  };
  return { normal, summaries, replies };
}

describe("project instructions in Pi requests", () => {
  for (const promptAssembly of ["modular", "legacy"] as const) {
    it(`${promptAssembly}: replays the prefix and appends only changed or deleted files`, { timeout: 20_000 }, async test => {
      const fixtureRuntime = await fixture(test, promptAssembly);
      const { normal } = script(fixtureRuntime.session());
      const stableFileTime = new Date("2020-01-01T00:00:00Z");
      await utimes(fixtureRuntime.agentsPath, stableFileTime, stableFileTime);
      const firstTask = "First project instruction task";
      await fixtureRuntime.prompt(firstTask);
      assert.equal(normal.length, 1);
      const first = normal[0]!;
      initialInstructions(modelMessages(first), firstTask);
      assert.equal(fixtureRuntime.runtime().getPromptStatus(fixtureRuntime.id)?.state, promptAssembly === "modular" ? "locked" : "legacy");

      await fixtureRuntime.prompt("Second project instruction task");
      assert.equal(normal.length, 2);
      const unchanged = normal[1]!;
      const stableTail = modelMessages(assertHistoryPrefix(first, unchanged));
      assert.deepEqual(stableTail.filter(message => message.role === "user").map(message => message.text), ["Second project instruction task"]);

      await fixtureRuntime.restart();
      const resumedRequests = script(fixtureRuntime.session()).normal;
      await fixtureRuntime.prompt("Resumed project instruction task");
      assert.equal(resumedRequests.length, 1);
      const resumed = resumedRequests[0]!;
      const resumedTail = modelMessages(assertHistoryPrefix(unchanged, resumed));
      assert.deepEqual(resumedTail.filter(message => message.role === "user").map(message => message.text), ["Resumed project instruction task"]);

      assert.equal(Buffer.byteLength(updatedRule), Buffer.byteLength(rootRule));
      await writeFile(fixtureRuntime.agentsPath, updatedRule);
      await utimes(fixtureRuntime.agentsPath, stableFileTime, stableFileTime);
      await fixtureRuntime.prompt("Task after same-size edit");
      assert.equal(resumedRequests.length, 2);
      const changed = resumedRequests[1]!;
      const changedTail = modelMessages(assertHistoryPrefix(resumed, changed));
      const changeIndex = oneUserMessage(changedTail, updatedRule);
      assert.ok(changeIndex < oneUserMessage(changedTail, "Task after same-size edit"));
      assert.equal(changedTail.filter(message => message.role === "user").length, 2, "only the changed file and the task are new user messages");
      assert.ok(changedTail.every(message => !message.text.includes(claudeRule) && !message.text.includes(rootRule)));

      await unlink(fixtureRuntime.claudePath);
      await fixtureRuntime.prompt("Task after local file deletion");
      assert.equal(resumedRequests.length, 3);
      const deleted = resumedRequests[2]!;
      const deletedTail = modelMessages(assertHistoryPrefix(changed, deleted));
      const deletionIndex = oneUserMessage(deletedTail, "CLAUDE.md");
      assert.match(deletedTail[deletionIndex]!.text, /\b(?:remove[ds]?|delet(?:ed|ion)|no longer)\b/i);
      assert.ok(deletionIndex < oneUserMessage(deletedTail, "Task after local file deletion"));
      assert.equal(deletedTail.filter(message => message.role === "user").length, 2, "only the deletion notice and the task are new user messages");
      assert.ok(deletedTail.every(message => ![rootRule, updatedRule, claudeRule].some(rule => message.text.includes(rule))));

      await fixtureRuntime.prompt("Task after deletion was recorded");
      assert.equal(resumedRequests.length, 4);
      const afterDeletion = resumedRequests[3]!;
      const settledTail = modelMessages(assertHistoryPrefix(deleted, afterDeletion));
      assert.deepEqual(settledTail.filter(message => message.role === "user").map(message => message.text), ["Task after deletion was recorded"]);
      for (const request of [unchanged, ...resumedRequests]) {
        const systems = modelMessages(request).filter(message => message.role === "system");
        assert.ok(systems.every(message => ![rootRule, updatedRule, claudeRule].some(rule => message.text.includes(rule))));
        if (promptAssembly === "modular") assert.deepEqual(systems, modelMessages(first).filter(message => message.role === "system"));
      }
    });

    it(`${promptAssembly}: applies the saved file choice to an open chat without replaying excluded revisions`, { timeout: 20_000 }, async test => {
      const chat = await fixture(test, promptAssembly);
      const { normal } = script(chat.session());
      const localPath = join(chat.cwd, "CLAUDE.md");
      const localRule = "Local Claude version one";
      const changedLocalRule = "Local Claude version two";
      await writeFile(localPath, localRule);
      const request = async (task: string) => { await chat.prompt(task); return modelMessages(normal.at(-1)!); };
      const warming = () => chat.session().extensionRunner.emitCacheWarmingDecision({ type: "cache_warming_decision", action: "warm",
        warmCost: 0.05, missCost: 1, continuationProbability: 1 });
      assertFiles(await request("Start with the default choice"), [claudeRule, rootRule], [localRule]);
      assert.equal(await warming(), "warm");
      await chat.configure(true, "both");
      assert.equal(await warming(), "stop", "a cached request from a different policy must not be replayed");
      assertFiles(await request("Load both families"), [claudeRule, rootRule, localRule]);
      await writeFile(localPath, changedLocalRule);
      await request("Record an inline revision");
      const tail = assertHistoryPrefix(normal.at(-2)!, normal.at(-1)!);
      oneUserMessage(modelMessages(tail), changedLocalRule);
      await chat.configure(true, "agents");
      const agentOnly = { enabled: true, files: "agents" } as const;
      const usageBefore = projectInstructionUsage(chat.session().sessionManager, agentOnly);
      assert.ok(usageBefore.visible > 0 && usageBefore.visible === usageBefore.compacted);
      assertFiles(await request("Use only the AGENTS family"), [rootRule], [claudeRule, localRule, changedLocalRule]);
      assert.deepEqual(projectInstructionUsage(chat.session().sessionManager, agentOnly), usageBefore);
      await request("Keep this choice");
      assertHistoryPrefix(normal.at(-2)!, normal.at(-1)!);
      await chat.configure(true, "claude");
      assertFiles(await request("Use only the CLAUDE family"), [claudeRule, changedLocalRule], [rootRule, localRule]);
      await chat.configure(true, "auto");
      assertFiles(await request("Return to automatic selection"), [claudeRule, rootRule], [localRule, changedLocalRule]);
    });

    it(`${promptAssembly}: discovers nested instructions only after the structured read result`, { timeout: 20_000 }, async test => {
      const fixtureRuntime = await fixture(test, promptAssembly);
      const { normal, replies } = script(fixtureRuntime.session());
      await mkdir(join(fixtureRuntime.cwd, "nested"));
      await mkdir(join(fixtureRuntime.cwd, "sibling"));
      await writeFile(join(fixtureRuntime.cwd, "nested", "AGENTS.md"), nestedRule);
      await writeFile(join(fixtureRuntime.cwd, "nested", "note.txt"), fileContents);
      await writeFile(join(fixtureRuntime.cwd, "sibling", "CLAUDE.md"), siblingRule);
      const callId = "read-nested-note";
      replies.push({ content: [{ type: "toolCall", id: callId, name: "read", arguments: { path: "nested/note.txt" } }] });
      const task = "Inspect a file in a nested fixture directory";
      await fixtureRuntime.prompt(task);
      assert.equal(normal.length, 2, "Pi makes an initial request and a follow-up after executing the read");
      const [first, followUp] = normal as [Message[], Message[]];
      initialInstructions(modelMessages(first), task);
      assert.ok(modelMessages(first).every(message => !message.text.includes(nestedRule)));
      const tail = assertHistoryPrefix(first, followUp);
      const callIndex = tail.findIndex(message => message.role === "assistant" &&
        message.content.some(part => part.type === "toolCall" && part.id === callId));
      const resultIndex = tail.findIndex(message => message.role === "toolResult" && message.toolCallId === callId &&
        !message.isError && textOf(message.content).includes(fileContents.trimEnd()));
      assert.ok(callIndex >= 0 && resultIndex > callIndex, "the provider receives the real structured result of the read call");
      assert.ok(oneUserMessage(modelMessages(tail), nestedRule) > resultIndex, "nested instructions must only arrive after the result");
      assert.ok([first, followUp].every(request => modelMessages(request).every(message => !message.text.includes(siblingRule))),
        "an untouched sibling must not supply instructions");
      await fixtureRuntime.prompt("Continue after the nested read");
      assert.equal(normal.length, 3);
      assertHistoryPrefix(followUp, normal[2]!);
      oneUserMessage(modelMessages(normal[2]!), nestedRule);
    });
  }

  it("keeps an equivalent file choice cache-stable but removes excluded files that exist only in history", { timeout: 20_000 }, async test => {
    const chat = await fixture(test, "modular");
    const { normal } = script(chat.session());
    await chat.prompt("Start with one family per directory");
    await writeFile(chat.agentsPath, updatedRule);
    await chat.prompt("Record the edit inline");
    const manager = chat.session().sessionManager;
    const usage = projectInstructionUsage(manager, { enabled: true, files: "auto" });
    assert.ok(usage.visible > usage.compacted);
    await chat.configure(true, "both");
    assert.deepEqual(projectInstructionUsage(manager, { enabled: true, files: "both" }), usage);
    await chat.prompt("Both still selects the same versions");
    assertHistoryPrefix(normal[1]!, normal[2]!);
    await unlink(chat.claudePath);
    await chat.prompt("Withdraw an old file");
    oneUserMessage(modelMessages(normal[3]!), claudeRule);
    await chat.configure(true, "agents");
    await chat.prompt("Do not include historical CLAUDE messages");
    assertFiles(modelMessages(normal[4]!), [updatedRule], [claudeRule, rootRule]);
  });

  it("disabling during a turn removes instructions from the continuation and does not activate that tool's scope", { timeout: 20_000 }, async test => {
    const chat = await fixture(test, "modular");
    const session = chat.session();
    const { normal, replies } = script(session);
    await mkdir(join(chat.cwd, "nested"));
    await writeFile(join(chat.cwd, "nested", "AGENTS.md"), nestedRule);
    await writeFile(join(chat.cwd, "nested", "note.txt"), fileContents);
    await chat.configure(true, "both");
    const stream = session.agent.streamFunction;
    session.agent.streamFunction = async (...args) => {
      session.agent.streamFunction = stream;
      await chat.configure(false, "both");
      return stream(...args);
    };
    replies.push({ content: [{ type: "toolCall", id: "visit-while-off", name: "read", arguments: { path: "nested/note.txt" } }] });
    await chat.prompt("Read the nested note");
    assert.equal(normal.length, 2);
    assertFiles(modelMessages(normal[0]!), [claudeRule, rootRule], [nestedRule]);
    const afterTool = modelMessages(normal[1]!);
    assert.ok(afterTool.some(message => message.role === "toolResult" && message.text.includes(fileContents.trimEnd())));
    assertFiles(afterTool, [], [rootRule, claudeRule, nestedRule]);
    assert.deepEqual(projectInstructionUsage(session.sessionManager, { enabled: false, files: "both" }), { visible: 0, compacted: 0 });
    await chat.configure(true, "both");
    await chat.prompt("Resume automatic loading");
    assertFiles(modelMessages(normal[2]!), [claudeRule, rootRule], [nestedRule]);
  });

  it("keeps compaction, restart and child forks from restoring disabled or deselected file bodies", { timeout: 20_000 }, async test => {
    const chat = await fixture(test, "modular");
    const { replies } = script(chat.session());
    await mkdir(join(chat.cwd, "nested"));
    await writeFile(join(chat.cwd, "nested", "CLAUDE.md"), nestedRule);
    await writeFile(join(chat.cwd, "nested", "note.txt"), fileContents);
    await chat.configure(true, "both");
    replies.push({ content: [{ type: "toolCall", id: "visit-before-off", name: "read", arguments: { path: "nested/note.txt" } }] });
    await chat.prompt("Visit a scope before changing settings");
    const full = await chat.child("all");
    const childRequests = script(full);
    await full.prompt("Use inherited scopes");
    assertFiles(modelMessages(childRequests.normal[0]!), [claudeRule, rootRule, nestedRule]);
    await chat.configure(false, "both");
    await full.prompt("Continue after opt-out");
    assertFiles(modelMessages(childRequests.normal[1]!), [], [rootRule, claudeRule, nestedRule]);
    chat.session().sessionManager.appendCompaction(summary, null, 100);
    await chat.restart();
    assert.deepEqual((await chat.runtime().getAgentSettings()).projectInstructions, { enabled: false, files: "both" });
    const resumed = script(chat.session());
    await chat.prompt("Reopen while disabled");
    assertFiles(modelMessages(resumed.normal[0]!), [], [rootRule, claudeRule, nestedRule]);
    await writeFile(chat.agentsPath, updatedRule);
    await chat.configure(true, "agents");
    await chat.prompt("Re-enable with only one family");
    assertFiles(modelMessages(resumed.normal[1]!), [updatedRule], [rootRule, claudeRule, nestedRule]);
    await chat.configure(true, "both");
    await chat.prompt("Restore both families in visited scopes");
    assertFiles(modelMessages(resumed.normal[2]!), [claudeRule, updatedRule, nestedRule], [rootRule]);
  });

  it("keeps visited scopes branch-local, including full vs. empty child forks after compaction and restart", async test => {
    const chat = await fixture(test, "modular");
    await mkdir(join(chat.cwd, "nested"));
    await writeFile(join(chat.cwd, "nested", "CLAUDE.md"), nestedRule);
    await writeFile(join(chat.cwd, "nested", "note.txt"), fileContents);
    const { replies } = script(chat.session());
    await chat.prompt("Before the directory was visited");
    replies.push({ content: [{ type: "toolCall", id: "visit-nested", name: "read", arguments: { path: "nested/note.txt" } }] });
    await chat.prompt("Visit the directory");
    const branch = (await chat.runtime().branchConversation(chat.id, 0)).id!;
    const branched = script(chat.session(branch));
    await chat.runtime().prompt(branch, "Continue from before the visit");
    assert.ok(modelMessages(branched.normal[0]!).every(message => !message.text.includes(nestedRule)));

    chat.session().sessionManager.appendCompaction(summary, null, 100);
    await chat.restart();
    const restored = script(chat.session());
    await chat.prompt("Resume the original compacted chat");
    oneUserMessage(modelMessages(restored.normal[0]!), nestedRule);
    for (const fork of ["all", "none"] as const) {
      const child = await chat.child(fork);
      const requests = script(child);
      await child.prompt(`Check ${fork} fork`);
      const messages = modelMessages(requests.normal[0]!);
      oneUserMessage(messages, rootRule);
      if (fork === "all") oneUserMessage(messages, nestedRule);
      else assert.ok(messages.every(message => !message.text.includes(nestedRule)));
    }
  });

  for (const reason of ["manual", "threshold"] as const) {
    it(`preserves current raw instructions across ${reason} compaction`, { timeout: 20_000 }, async test => {
      const fixtureRuntime = await fixture(test, "modular");
      const session = fixtureRuntime.session();
      const events: AgentSessionEvent[] = [];
      session.subscribe(event => events.push(event));
      session.settingsManager.applyOverrides({ compaction: { enabled: true, reserveTokens: 4000, keepRecentTokens: 64 } });
      const { normal, summaries, replies } = script(session);
      await fixtureRuntime.prompt("Old history that is eligible for compaction. ".repeat(12));
      await writeFile(fixtureRuntime.agentsPath, updatedRule);
      await fixtureRuntime.prompt("Work after the file edit. ".repeat(12));
      replies.push({ content: "Compaction anchor reply", input: reason === "threshold" ? 16_500 : 100 });
      await fixtureRuntime.prompt("A recent anchor long enough to replace earlier context. ".repeat(12));
      if (reason === "manual") await fixtureRuntime.runtime().compactConversation(fixtureRuntime.id);
      assert.ok(events.some(event => event.type === "compaction_start" && event.reason === reason), `Pi must actually run ${reason} compaction`);
      const summaryMessages = summaries.flatMap(modelMessages);
      assert.ok(summaryMessages.some(message => message.text.includes("Old history that is eligible for compaction")),
        "old conversation must really be compacted away");
      for (const ruleText of ["Use `alpha` as the output label.", "Use `omega` as the output label.", "Preserve the `Copper Finch` headings."]) {
        assert.ok(summaryMessages.every(message => !message.text.includes(ruleText)),
          `raw or superseded instruction text must not reach the summarizer: ${ruleText}`);
      }
      const resumedTask = "Resume work with compacted history";
      await fixtureRuntime.prompt(resumedTask);
      const request = modelMessages(normal.at(-1)!);
      assert.ok(request.every(message => !message.text.includes(rootRule)), "superseded instruction bytes must not be retained");
      const positions = [updatedRule, claudeRule, summary, resumedTask].map(text => oneUserMessage(request, text));
      assert.equal(new Set(positions).size, positions.length, "each raw file remains separate from the summary and the task");
      assert.ok(positions.slice(0, 2).every(index => index < positions[3]!), "current raw files arrive before the new task");
    });
  }
});

interface WireItem { role?: string; type?: string; content?: unknown; parts?: unknown }
interface WireBody { messages?: WireItem[]; input?: WireItem[]; contents?: WireItem[]; system?: unknown; instructions?: string; systemInstruction?: { parts: unknown } }

function wireMessages(body: WireBody): ModelMessage[] {
  return [
    { role: "system", text: [textOf(body.system), textOf(body.instructions), textOf(body.systemInstruction?.parts)].join("\n") },
    ...(body.messages ?? body.input ?? body.contents ?? []).map(item => ({
      role: item.role ?? item.type ?? "unknown", text: textOf(item.content ?? item.parts),
    })),
  ];
}

function wireResponse(api: CustomModelApi): Response {
  const reply = "Fixture reply";
  const messagesReply = { type: "message", id: "msg_fixture", role: "assistant", model: modelId, content: [],
    stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } };
  const responsesReply = { type: "message", id: "msg_fixture", role: "assistant", status: "completed", content: [{ type: "output_text", text: reply, annotations: [] }] };
  const completion = { id: "chatcmpl-fixture", object: "chat.completion.chunk", model: modelId, created: 1 };
  const events = {
    "openai-completions": [
      { ...completion, choices: [{ index: 0, delta: { role: "assistant", content: reply }, finish_reason: null }] },
      { ...completion, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
      "[DONE]",
    ],
    "openai-responses": [
      { type: "response.output_item.done", output_index: 0, item: responsesReply },
      { type: "response.completed", response: { id: "resp_fixture", status: "completed", output: [responsesReply] } },
    ],
    "anthropic-messages": [
      { type: "message_start", message: messagesReply },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: reply } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 2 } },
      { type: "message_stop" },
    ],
    "google-generative-ai": [
      { candidates: [{ index: 0, content: { role: "model", parts: [{ text: reply }] }, finishReason: "STOP" }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 } },
    ],
  }[api];
  return new Response(events.map(event => typeof event === "string" ? `data: ${event}\n\n`
    : `${api === "anthropic-messages" && "type" in event ? `event: ${event.type}\n` : ""}data: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "Content-Type": "text/event-stream" } });
}

const endpoints: Readonly<Record<CustomModelApi, RegExp>> = {
  "openai-completions": /\/chat\/completions$/,
  "openai-responses": /\/responses$/,
  "anthropic-messages": /\/messages$/,
  "google-generative-ai": /:streamGenerateContent$/,
};

describe("standalone project instructions on the provider wire", () => {
  for (const api of Object.keys(endpoints) as CustomModelApi[]) {
    it(`${api} preserves one user item per file and replays them on the next request`, { timeout: 20_000 }, async test => {
      const origin = "https://project-instructions.invalid";
      const bodies: WireBody[] = [];
      test.mock.method(globalThis, "fetch", async (...args: Parameters<typeof fetch>) => {
        const request = new Request(...args);
        const url = new URL(request.url);
        if (url.origin !== origin) return new Response(null, { status: 503 });
        assert.equal(request.method, "POST");
        assert.match(url.pathname, endpoints[api]);
        bodies.push(await request.json() as WireBody);
        return wireResponse(api);
      });
      const fixtureRuntime = await fixture(test, "modular", { api, baseUrl: `${origin}/v1` });
      const firstTask = "First wire-format fixture task";
      await fixtureRuntime.prompt(firstTask);
      assert.equal(bodies.length, 1);
      const first = wireMessages(bodies[0]!);
      initialInstructions(first, firstTask);
      assert.ok(first.some(message => ["system", "developer"].includes(message.role) && message.text.trim()), "the provider body has a system prompt");
      const nextTask = "Second wire-format fixture task";
      await fixtureRuntime.prompt(nextTask);
      assert.equal(bodies.length, 2);
      const next = wireMessages(bodies[1]!);
      assert.deepEqual(next.slice(0, first.length), first, "the wire prefix preserves message roles and text");
      initialInstructions(next, nextTask);
      const pairedRule = "Second instruction family in the working directory";
      await writeFile(join(fixtureRuntime.cwd, "CLAUDE.md"), pairedRule);
      await fixtureRuntime.configure(true, "both");
      await fixtureRuntime.prompt("Use the selected pair");
      assertFiles(wireMessages(bodies[2]!), [claudeRule, rootRule, pairedRule]);
      await fixtureRuntime.configure(false, "both");
      await fixtureRuntime.prompt("Continue with loading off");
      assertFiles(wireMessages(bodies[3]!), [], [claudeRule, rootRule, pairedRule]);
    });
  }
});

import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import { createAssistantMessageEventStream, getSystemMessageText, type AssistantMessage, type Message } from "@earendil-works/pi-ai";
import { AgentRuntime, type AgentRuntimeOptions } from "../src/runtime.ts";
import type { AgentSessionRequest } from "../src/agent-control.ts";

const projectRule = "PROJECT-RULE: use the release checklist for this repository";
const cwdRule = "CWD-RULE: use local names for conversation exports";
const globalRule = "GLOBAL-RULE: use descriptive test names";
const shadowedProjectRule = "SHADOWED-RULE: use fallback names for releases";
const shadowedGlobalRule = "SHADOWED-GLOBAL-RULE: number test names";

async function requests(test: TestContext, hasWorkspace: boolean, promptAssembly: AgentRuntimeOptions["promptAssembly"]) {
  const root = await mkdtemp(join(await realpath(tmpdir()), "vela-context-files-"));
  const project = join(root, "project");
  const cwd = join(project, "chats");
  const agentDir = join(root, "agent");
  await mkdir(cwd, { recursive: true });
  await mkdir(agentDir);
  await writeFile(join(project, "AGENTS.md"), projectRule);
  await writeFile(join(project, "CLAUDE.md"), shadowedProjectRule);
  await writeFile(join(cwd, "CLAUDE.MD"), cwdRule);
  await writeFile(join(agentDir, "AGENTS.override.md"), globalRule);
  await writeFile(join(agentDir, "AGENTS.md"), shadowedGlobalRule);
  const runtime = new AgentRuntime({ cwd, agentDir, promptAssembly, modelDirectory: { configDir: agentDir, refreshCatalogOnStart: false } });
  let child: AgentSession | undefined;
  test.after(async () => { child?.dispose(); await runtime.dispose(); await rm(root, { recursive: true, force: true }); });
  await runtime.setMemoryEnabled(false);
  await runtime.createConversation(cwd, { hasWorkspace });
  const id = runtime.activeConversationId!;
  await runtime.renameConversation(id, "Context fixture");
  await runtime.addModel({ providerId: "context-local", providerName: "Context fixture", modelId: "context-model",
    modelName: "Context fixture", api: "openai-completions", baseUrl: "http://127.0.0.1:1/v1",
    apiKey: "synthetic-test-key", reasoning: false, contextWindow: 32768, maxTokens: 4096 });
  const internals = runtime as unknown as {
    conversations: Map<string, { session: AgentSession }>;
    createChildSession(entry: unknown, input: AgentSessionRequest): Promise<AgentSession>;
  };
  const entry = internals.conversations.get(id)!;

  async function capture(target: AgentSession, run: () => Promise<unknown>): Promise<Message[]> {
    const captured: Message[][] = [];
    const stream: StreamFn = (model, context) => {
      captured.push(structuredClone(context.messages));
      const message: AssistantMessage = { role: "assistant", api: model.api, provider: model.provider, model: model.id,
        content: [{ type: "text", text: "done" }], stopReason: "stop", timestamp: 1,
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      const output = createAssistantMessageEventStream();
      output.push({ type: "start", partial: message });
      output.push({ type: "done", reason: "stop", message });
      return output;
    };
    target.agent.streamFunction = stream;
    await run();
    assert.equal(captured.length, 1, runtime.getSnapshot(id).error ?? "the scripted model must receive one request");
    return captured[0]!;
  }

  const mainTask = "Main context fixture task";
  const childTask = "Child context fixture task";
  const main = await capture(entry.session, () => runtime.prompt(id, mainTask));
  assert.equal(runtime.getPromptStatus(id)?.state, promptAssembly === "modular" ? "locked" : "legacy");
  const childSession = await internals.createChildSession(entry, { agentId: "general-fixture",
    parentId: id, parentPath: "/root", parentSession: entry.session, kind: "general", name: "general", path: "/root/general",
    forkMessages: [], customTools: [] });
  child = childSession;
  const childRequest = await capture(childSession, () => childSession.prompt(childTask));
  return [{ name: "main", messages: main, task: mainTask }, { name: "child", messages: childRequest, task: childTask }];
}

function userText(message: Message): string | undefined {
  if (message.role !== "user") return undefined;
  return typeof message.content === "string" ? message.content : message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("");
}

describe("project context files", () => {
  for (const promptAssembly of ["modular", "legacy"] as const) {
    for (const hasWorkspace of [true, false]) {
      it(`${promptAssembly}: ${hasWorkspace ? "sends workspace" : "omits workspace and sends only global"} instructions in main and child requests`, { timeout: 20_000 }, async test => {
        for (const { name, messages, task } of await requests(test, hasWorkspace, promptAssembly)) {
          for (const shadowed of [shadowedProjectRule, shadowedGlobalRule]) {
            assert.ok(messages.every(message => !JSON.stringify(message).includes(shadowed)), `${name} skips lower-priority files in the same directory`);
          }
          const systems = messages.filter(message => message.role === "system").map(getSystemMessageText);
          assert.ok(systems.some(Boolean), `${name} has an actual system prompt`);
          const taskIndex = messages.findIndex(message => userText(message)?.includes(task));
          assert.ok(taskIndex >= 0, `${name} has a user task`);
          for (const rule of [projectRule, cwdRule, globalRule]) {
            assert.ok(systems.every(text => !text.includes(rule)), `${name} keeps ${rule} out of the system prompt`);
            const occurrences = messages.flatMap((message, index) => JSON.stringify(message).includes(rule) ? [index] : []);
            if (!hasWorkspace && rule !== globalRule) {
              assert.deepEqual(occurrences, [], `${name} must omit ${rule} without a workspace`);
              continue;
            }
            assert.equal(occurrences.length, 1, `${name} sends ${rule} once`);
            const index = occurrences[0]!;
            assert.ok(index < taskIndex, `${name} sends ${rule} separately before the task`);
            const text = userText(messages[index]!);
            assert.ok(text !== undefined && text.includes(rule), `${name} sends ${rule} as user text`);
            assert.ok([projectRule, cwdRule, globalRule].every(other => other === rule || !text.includes(other)),
              `${name} sends one file per message`);
          }
        }
      });
    }
  }
});

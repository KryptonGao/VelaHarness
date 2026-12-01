import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import type { AssistantMessage, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";
import { SessionManager, type AgentSession } from "@earendil-works/pi-coding-agent";
import { emptyAgentUsage } from "@vela/shared";
import type { AgentControl, AgentSessionRequest } from "../src/agent-control.ts";
import type { StoredAgent } from "../src/agent-history.ts";
import { ConversationStore } from "../src/conversation-store.ts";
import { AgentRuntime } from "../src/runtime.ts";
import { createPersistedSession } from "../src/session-persistence.ts";
import { TurnCheckpoints } from "../src/turn-checkpoints.ts";

const childId = "child-backend";
const nestedId = "child-review";
const laterId = "child-later";
const initialTask = "Inspect the API implementation";
const initialReply = "The initial inspection is complete";
const followupTask = "Inspect the new route too";
const followupReply = "The new route has also been inspected";
const thinking = "Read the implementation before reporting";
const readBody = "export const healthcheck = () => 'ok';";
const firstTurn = "Inspect the API";
const secondTurn = "Now inspect the new route";

function assistant(manager: SessionManager, content: AssistantMessage["content"]) {
  return manager.appendMessage({ role: "assistant", api: "openai-completions", provider: "fixture", model: "fixture",
    content, stopReason: content.some(part => part.type === "toolCall") ? "toolUse" : "stop", timestamp: Date.now(),
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
}

function user(manager: SessionManager, content: string, timestamp = Date.now()) {
  return manager.appendMessage({ role: "user", content, timestamp });
}

function reply(manager: SessionManager, text: string) {
  return assistant(manager, [{ type: "text", text }]);
}

function tool(manager: SessionManager, id: string, name: string, args: ToolCall["arguments"], text: string,
  details?: ToolResultMessage["details"], thought?: string) {
  assistant(manager, [...(thought ? [{ type: "thinking" as const, thinking: thought }] : []),
    { type: "toolCall", id, name, arguments: args }]);
  manager.appendMessage({ role: "toolResult", toolCallId: id, toolName: name, details,
    content: [{ type: "text", text }], isError: false, timestamp: Date.now() });
}

function spawnResult(caller: SessionManager, agent: StoredAgent) {
  tool(caller, `spawn-${agent.id}`, "spawn_agent", { agent: agent.kind, task: agent.task, name: agent.name },
    `agent_id: ${agent.id}`, { agentId: agent.id, path: agent.path, kind: agent.kind, status: "idle", model: null });
}

async function fixture(context: TestContext, boundary: "checkpoint" | "separated" | "tied" = "checkpoint") {
  const root = await mkdtemp(join(tmpdir(), "vela-branch-agents-"));
  const cwd = join(root, "workspace");
  const agentDir = join(root, "agent");
  let runtime: AgentRuntime | undefined;
  context.after(async () => { await runtime?.dispose(); await rm(root, { recursive: true, force: true }); });
  await mkdir(cwd);
  const manager = createPersistedSession(cwd, join(agentDir, "sessions"));
  const sourceId = manager.getSessionId();
  const checkpoints = new TurnCheckpoints(join(agentDir, "checkpoints", sourceId), cwd, agentDir);
  const childDir = (id: string) => join(agentDir, "subagents", id);
  const leafManagers = new Map<string, SessionManager>();
  const agents: StoredAgent[] = [];
  const begin = () => checkpoints.begin(manager.getLeafId(), {
    plans: [], latestProposedPlanId: null, executionPlans: [], activeExecutionPlanId: null, goal: null,
    agents: structuredClone(agents), agentLeaves: Object.fromEntries([...leafManagers].map(([id, child]) => [id, child.getLeafId()])),
  });

  function child(id: string, name: string, task: string, finalText: string, parent?: StoredAgent) {
    const history = createPersistedSession(cwd, childDir(sourceId));
    const path = `${parent?.path ?? "/root"}/${name}`;
    history.appendSessionInfo(path);
    user(history, task);
    const sessionFile = history.getSessionFile();
    assert.ok(sessionFile);
    const stored: StoredAgent = { id, name, parentId: parent?.id ?? sourceId, path, kind: "general", status: "completed",
      depth: parent ? parent.depth + 1 : 1, task, finalText, mutated: false, error: null, steps: [], usage: { ...emptyAgentUsage },
      activeMs: 0, runningSince: null, pauseRequested: false, createdAt: Date.now(), updatedAt: Date.now(), sessionFile };
    leafManagers.set(id, history);
    agents.push(stored);
    return { history, stored };
  }

  const createdAt = Date.now() - 60_000;
  context.mock.timers.enable({ apis: ["Date"], now: createdAt });
  const first = await begin();
  const firstUser = user(manager, firstTurn);
  context.mock.timers.tick(100);
  const backend = child(childId, "backend", initialTask, initialReply);
  spawnResult(manager, backend.stored);
  tool(backend.history, "read-api", "read", { path: "api.ts" }, readBody, undefined, thinking);
  backend.stored.steps.push({ id: "read-api", name: "read", summary: "api.ts", status: "done" });
  const reviewer = child(nestedId, "review", "Verify the healthcheck", "Healthcheck verified", backend.stored);
  spawnResult(backend.history, reviewer.stored);
  reply(reviewer.history, "Healthcheck verified");
  reply(backend.history, initialReply);
  reply(manager, "Initial checks complete");
  manager.appendCustomMessageEntry("vela_agent_result", initialReply, false,
    { agentId: childId, path: backend.stored.path, kind: backend.stored.kind, status: "completed" });
  await checkpoints.finish(first, firstUser);

  if (boundary !== "checkpoint") context.mock.timers.tick(10_000);
  const second = boundary === "checkpoint" ? await begin() : null;
  const secondUser = user(manager, secondTurn, Date.now() + (boundary === "separated" ? 1_000 : 0));
  if (boundary === "separated") context.mock.timers.tick(100);
  user(backend.history, followupTask);
  const activeLeaf = reply(backend.history, followupReply);
  user(backend.history, "Abandoned follow-up");
  reply(backend.history, "Abandoned result");
  backend.history.branch(activeLeaf);
  backend.history.appendCustomEntry("vela_rewind", { turnIndex: 2 });
  Object.assign(backend.stored, { task: followupTask, finalText: followupReply, updatedAt: Date.now() });
  if (boundary === "tied") backend.stored.createdAt = 0;
  tool(manager, "followup-backend", "followup_task", { agent_id: childId, task: followupTask }, followupReply,
    { agentId: childId, path: backend.stored.path, kind: backend.stored.kind, status: "completed",
      finalText: followupReply, steps: backend.stored.steps.map(step => ({ ...step })), mutated: false });
  const later = child(laterId, "later", "Investigate the rollout", "Rollout verified");
  spawnResult(manager, later.stored);
  reply(later.history, "Rollout verified");
  reply(manager, "New route checks complete");
  if (second) await checkpoints.finish(second, secondUser);
  const updatedAt = Date.now();
  context.mock.timers.reset();

  const storeFile = join(agentDir, "conversations.json");
  const store = new ConversationStore(storeFile);
  const sessionFile = manager.getSessionFile();
  assert.ok(sessionFile);
  store.put({ id: sourceId, cwd, title: "API review", createdAt, updatedAt, messageCount: 4, toolCallCount: 3,
    sessionFile, instructions: "", mode: "agent", plans: [], latestProposedPlanId: null,
    executionPlans: [], activeExecutionPlanId: null, goal: null, archivedAt: null, agents });
  store.flushSync(true);

  async function open(id: string) {
    await runtime?.dispose();
    const active = new AgentRuntime({ cwd, agentDir, modelDirectory: { configDir: agentDir, refreshCatalogOnStart: false } });
    runtime = active;
    await active.setMemoryEnabled(false);
    const internals = active as unknown as {
      conversations: Map<string, { control: AgentControl }>;
      createChildSession(entry: { id: string }, request: AgentSessionRequest): Promise<AgentSession>;
    };
    context.mock.method(internals, "createChildSession", async (entry: { id: string }, request: AgentSessionRequest) => {
      const dir = childDir(entry.id);
      const history = request.sessionFile ? SessionManager.open(request.sessionFile, dir, cwd) : createPersistedSession(cwd, dir);
      if (!request.sessionFile) history.appendSessionInfo(request.path);
      return {
        sessionManager: history,
        get messages() { return history.buildSessionProjection().messages; },
        async prompt(text: string) { user(history, text); reply(history, `Done: ${text}`); },
        subscribe: () => () => {}, abort: async () => {}, dispose: () => {},
        agent: { state: {}, abort: () => {} }, extensionRunner: { emit: async () => {} },
      } as unknown as AgentSession;
    });
    await active.switchConversation(id);
    return { runtime: active, control(conversationId: string) {
      const control = internals.conversations.get(conversationId)?.control;
      assert.ok(control, `expected live control for ${conversationId}`);
      return control;
    } };
  }

  return { ...await open(sourceId), sourceId, open, sourceFile: backend.stored.sessionFile! };
}

function topology(runtime: AgentRuntime, id: string) {
  return Object.fromEntries(runtime.getAgents(id).filter(agent => agent.kind !== "root")
    .map(agent => [agent.id, [agent.parentId, agent.path]]));
}

function inputs(runtime: AgentRuntime, id: string, agentId: string) {
  return runtime.getAgentMessages(id, agentId).filter(message => message.role === "user").map(message => message.text);
}

function assertFirstTurnChildren(runtime: AgentRuntime, id: string) {
  assert.deepEqual(topology(runtime, id), { [childId]: [id, "/root/backend"], [nestedId]: [childId, "/root/backend/review"] });
  const backend = runtime.getAgents(id).find(agent => agent.id === childId);
  assert.equal(backend?.task, initialTask);
  assert.equal(backend?.finalText, initialReply);
  const history = runtime.getAgentMessages(id, childId, "owned");
  assert.deepEqual(history.filter(message => message.role === "user").map(message => message.text), [initialTask]);
  assert.equal(history.at(-1)?.text, initialReply);
  assert.equal(history.find(message => message.thinking)?.thinking, thinking);
  assert.equal(history.flatMap(message => message.tools).find(item => item.name === "read")?.activity.body, readBody);
  assert.equal(history.flatMap(message => message.tools).find(item => item.name === "spawn_agent")?.activity.agentId, nestedId);
  assert.equal(runtime.getAgentMessages(id, nestedId).at(-1)?.text, "Healthcheck verified");
  assert.deepEqual(runtime.getMessages(id).flatMap(message => message.tools)
    .filter(item => item.name === "spawn_agent").map(item => item.activity.agentId), [childId]);
  assert.deepEqual(runtime.getAgentMessages(id, laterId), []);
}

describe("branching conversations with subagents", () => {
  it("retains the selected child history and topology without sharing writable history", async context => {
    const { runtime, sourceId, sourceFile, control } = await fixture(context);
    const original = await readFile(sourceFile, "utf8");
    const branchId = (await runtime.branchConversation(sourceId, 0)).id!;
    assert.notEqual(branchId, sourceId);
    assertFirstTurnChildren(runtime, branchId);

    const continued = await control(branchId).followup(branchId, childId, "Branch-only follow-up", AbortSignal.timeout(2_000));
    assert.equal(continued.status, "completed");
    assert.deepEqual(inputs(runtime, branchId, childId), [initialTask, "Branch-only follow-up"]);
    assert.deepEqual(inputs(runtime, sourceId, childId), [initialTask, followupTask]);
    assert.equal(await readFile(sourceFile, "utf8"), original);
    assert.deepEqual(topology(runtime, sourceId), {
      [childId]: [sourceId, "/root/backend"], [nestedId]: [childId, "/root/backend/review"], [laterId]: [sourceId, "/root/later"],
    });
  });

  it("keeps the latest child work and reserves inherited names before and after restarting", async context => {
    const { runtime, sourceId, control, open } = await fixture(context);
    const branchId = (await runtime.branchConversation(sourceId, 1)).id!;
    assert.deepEqual(inputs(runtime, branchId, childId), [initialTask, followupTask]);
    assert.equal(runtime.getAgentMessages(branchId, laterId).at(-1)?.text, "Rollout verified");
    assert.equal(runtime.getMessages(branchId).flatMap(message => message.tools)
      .find(item => item.name === "followup_task")?.activity.agentId, childId);
    const spawn = (tree: AgentControl) => tree.spawn(branchId, { kind: "general", name: "backend", task: "Independent check" });
    const before = spawn(control(branchId));
    assert.equal(before.path, "/root/backend-2");
    await runtime.waitForIdle(branchId, { signal: AbortSignal.timeout(2_000) });
    assert.equal(runtime.getAgents(branchId).find(agent => agent.id === before.id)?.status, "completed");

    const restarted = await open(branchId);
    assert.deepEqual(inputs(restarted.runtime, branchId, childId), [initialTask, followupTask]);
    assert.equal(restarted.runtime.getAgents(branchId).find(agent => agent.id === nestedId)?.parentId, childId);
    const after = spawn(restarted.control(branchId));
    assert.equal(after.path, "/root/backend-3");
    await restarted.runtime.waitForIdle(branchId, { signal: AbortSignal.timeout(2_000) });
    assert.equal(restarted.runtime.getAgents(branchId).find(agent => agent.id === after.id)?.status, "completed");
  });

  it("rewinds a branch's copied checkpoints without rewinding source children", async context => {
    const { runtime, sourceId, sourceFile, open } = await fixture(context);
    const original = await readFile(sourceFile, "utf8");
    const branchId = (await runtime.branchConversation(sourceId, 1)).id!;
    assert.deepEqual(inputs(runtime, branchId, childId), [initialTask, followupTask]);
    await runtime.rewindConversation(branchId, 1);
    assertFirstTurnChildren(runtime, branchId);
    const restarted = await open(branchId);
    assertFirstTurnChildren(restarted.runtime, branchId);
    assert.deepEqual(inputs(restarted.runtime, sourceId, childId), [initialTask, followupTask]);
    assert.equal(await readFile(sourceFile, "utf8"), original);
  });

  it("uses the next user's persisted entry time, not message time, when the checkpoint is missing", async context => {
    const { runtime, sourceId } = await fixture(context, "separated");
    const branchId = (await runtime.branchConversation(sourceId, 0)).id!;
    assertFirstTurnChildren(runtime, branchId);
  });

  it("uses retained root reports when an old child file is missing instead of showing a future conclusion", async context => {
    const { runtime, sourceId, sourceFile } = await fixture(context, "separated");
    await rm(sourceFile);
    const branchId = (await runtime.branchConversation(sourceId, 0)).id!;
    const child = runtime.getAgents(branchId).find(agent => agent.id === childId);
    assert.equal(child?.historyIncomplete, true);
    assert.equal(child?.task, initialTask);
    assert.equal(child?.finalText, initialReply);
    assert.deepEqual(runtime.getAgentMessages(branchId, childId).map(message => message.text), [initialTask, initialReply]);
  });

  it("retains spawn evidence when creation time is unknown, but excludes work tied with the next user entry", async context => {
    const { runtime, sourceId } = await fixture(context, "tied");
    const branchId = (await runtime.branchConversation(sourceId, 0)).id!;
    assertFirstTurnChildren(runtime, branchId);
  });
});

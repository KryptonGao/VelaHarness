import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { describe, it, type TestContext } from "node:test";
import { createAssistantMessageEventStream, type AssistantMessage, type Usage } from "@earendil-works/pi-ai";
import { type AgentSession, SessionManager } from "@earendil-works/pi-coding-agent";
import { AgentRuntime } from "../src/runtime.ts";
import type { TaskBudgetTask } from "../src/task-budget.ts";

interface Entry { session: AgentSession; budget: TaskBudgetTask }
interface Internals {
  conversations: Map<string, Entry>;
  beginTaskBudget(entry: Entry): void;
  endTaskBudget(entry: Entry): void;
  checkTaskBudget(entry: Entry): void;
}

const usage = (input: number, output: number): Usage => ({ input, output, cacheRead: 0, cacheWrite: 0,
  totalTokens: input + output, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
const modelKey = "accounting/fixture";

async function fixture(test: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "vela-async-ledger-"));
  const agentDir = join(root, "agent");
  await mkdir(agentDir);
  const runtime = new AgentRuntime({ cwd: root, agentDir, modelDirectory: { refreshCatalogOnStart: false } });
  let releaseRequest = () => {};
  test.after(async () => { releaseRequest(); await runtime.dispose(); await rm(root, { recursive: true, force: true }); });
  await runtime.createConversation(root);
  const id = runtime.activeConversationId!;
  await runtime.addModel({ providerId: "accounting", providerName: "Accounting", modelId: "fixture", modelName: "Fixture",
    api: "openai-completions", baseUrl: "http://127.0.0.1:1/v1", apiKey: "fixture-only", reasoning: false, contextWindow: 64_000, maxTokens: 1024 });
  const internals = runtime as unknown as Internals;
  const entry = internals.conversations.get(id)!;
  const { session } = entry;
  const manager = session.sessionManager;
  session.settingsManager.applyOverrides({ compaction: { keepRecentTokens: 10, reserveTokens: 16_000 } });
  const reply = (tokens: Usage, stopReason: "stop" | "aborted" = "stop"): AssistantMessage => ({
    role: "assistant", content: [{ type: "text", text: "summary fixture" }], api: "openai-completions", provider: "accounting", model: "fixture",
    usage: tokens, timestamp: Date.now(), stopReason,
  });
  manager.appendMessage({ role: "user", content: "summarize this older part of the conversation".repeat(20), timestamp: 1 });
  manager.appendMessage({ role: "user", content: "retain this recent message in full".repeat(5), timestamp: 2 });
  manager.appendMessage(reply(usage(42_000, 10)));
  const response = createAssistantMessageEventStream();
  const finish = (stopReason: "stop" | "aborted" = "aborted", input = 700) => {
    const message = reply(usage(input, 12), stopReason);
    if (stopReason === "stop") response.push({ type: "done", reason: "stop", message });
    else response.push({ type: "error", reason: "aborted", error: message });
  };
  let signal: AbortSignal | undefined;
  const provider = session.modelRuntime.getProvider("accounting")!;
  let begin!: () => void;
  const begun = new Promise<void>(resolve => { begin = resolve; });
  const wire = test.mock.method(provider, "streamSimple", (_model, _context, options) => {
    signal = options?.signal;
    assert.notEqual(options?.sessionId, session.sessionId);
    assert.equal(options?.cacheRetention, "none");
    begin();
    return response;
  });
  releaseRequest = finish;
  async function start() {
    runtime.setAsyncCompactionEnabled(true);
    internals.beginTaskBudget(entry);
    await session.extensionRunner.emit({ type: "turn_start", turnIndex: 0, timestamp: Date.now() });
    assert.equal(runtime.getUsage(id).asyncCompaction?.status, "running");
    await begun;
  }
  return { runtime, id, entry, internals, manager, session, start, finish, agentDir, signal: () => signal, wire };
}

describe("async compaction accounting", { timeout: 20_000 }, () => {
  it("settles a cancelled, late response once to its starting task, not the next task's token or cost budget", async test => {
    const fixtureState = await fixture(test);
    const { runtime, id, entry, internals, manager, start, finish, signal, agentDir } = fixtureState;
    runtime.setTaskBudgetSettings({ enabled: true, maxTokens: 10_000, maxMinutes: null });
    await start();
    const owner = entry.budget;
    await runtime.abort(id);
    assert.equal(signal()?.aborted, true);
    internals.endTaskBudget(entry);
    assert.equal(owner.recorded, false);
    internals.beginTaskBudget(entry);
    const next = entry.budget;
    assert.notEqual(next.id, owner.id);
    finish();
    await setImmediate();
    assert.equal(owner.requests, 1);
    assert.equal(owner.usageByModel[modelKey]?.totalTokens, 712);
    assert.equal(next.requests, 0);
    assert.deepEqual(next.usageByModel, {});
    internals.checkTaskBudget(entry);
    assert.equal(runtime.getSnapshot().taskBudget?.tokensUsed, 0);
    const history = JSON.parse(await readFile(join(agentDir, "task-cost-history.json"), "utf8"));
    assert.equal(history.length, 1);
    assert.equal(history[0].usageByModel[modelKey].totalTokens, 712);
    const rows = manager.getEntries().filter(record => record.type === "usage" && record.kind === "async_compaction");
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.ok(row?.type === "usage");
    const trace = await runtime.getTrace(id);
    assert.equal(trace.summaries.find(record => record.id === `async-compaction-${row.note}`)?.usage?.totalTokens, 712);
    assert.equal(trace.nodes.find(node => node.id === `async-compaction-${row.note}`)?.status, "Interrupted");
    assert.equal(manager.getEntries().some(record => record.type === "compaction"), false);
    assert.equal(runtime.getUsage(id).sessionTokens, 42_000 + 10 + 712);
  });

  it("keeps the in-flight job independent of foreground retry and charges a discarded success when its session closes", async test => {
    const { runtime, id, manager, session, start, finish, signal, wire } = await fixture(test);
    await start();
    const recorder = (runtime as unknown as { trace(id: string): import("../src/trace.ts").TraceRecorder }).trace(id);
    recorder.handle({ type: "auto_retry_start", attempt: 1, maxAttempts: 2, delayMs: 25, errorMessage: "fixture retry" });
    recorder.handle({ type: "auto_retry_end", attempt: 1, success: true });
    recorder.settle("Completed");
    const trace = await runtime.getTrace(id);
    assert.equal(trace.nodes.find(node => node.id.startsWith("async-compaction-"))?.status, "Running");
    assert.ok(trace.nodes.some(node => node.summary.includes("1/2") && node.status === "Completed"));
    const closing = runtime.dispose();
    assert.equal(signal()?.aborted, true);
    finish("stop");
    await closing;
    assert.equal(wire.mock.callCount(), 1);
    const reopened = SessionManager.open(manager.getSessionFile()!);
    assert.equal(reopened.getEntries().filter(record => record.type === "usage" && record.kind === "async_compaction").length, 1);
    assert.equal(reopened.getBranch().some(record => record.type === "compaction"), false);
    assert.deepEqual(reopened.buildSessionProjection().messages, session.sessionManager.buildSessionProjection().messages);
  });

  it("cancels a ready candidate when its own generation consumes the remaining budget", async test => {
    const { runtime, id, entry, manager, start, finish } = await fixture(test);
    runtime.setTaskBudgetSettings({ enabled: true, maxTokens: 10_000, maxMinutes: null });
    await start();
    finish("stop", 10_000);
    await setImmediate();
    assert.equal(entry.budget.exhausted, true);
    assert.equal(runtime.getSnapshot().taskBudget?.tokensUsed, 10_012);
    assert.equal(runtime.getUsage(id).asyncCompaction?.status, "idle");
    assert.equal(manager.getEntries().some(record => record.type === "compaction"), false);
  });
});

import assert from "node:assert/strict";
import fs, { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import type { Worker } from "node:worker_threads";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import type { AgentSession, AgentSessionEvent, SessionEntry, SessionManager } from "@earendil-works/pi-coding-agent";
import type { TraceSnapshot, TraceSummaryRequest, TraceUpdate } from "@vela/shared";
import { redactMcpDisplay } from "../src/mcp-redaction.ts";
import { ConversationTraces, subscribeTracedSession } from "../src/runtime-tracing.ts";
import { AgentRuntime } from "../src/runtime.ts";

function fixture(t: TestContext, coldLimit: number, emit: (event: TraceUpdate) => void = () => {}, branch: SessionEntry[] = []) {
  const agentDir = mkdtempSync(join(tmpdir(), "vela-runtime-tracing-"));
  let historyReads = 0;
  const traces = new ConversationTraces({
    agentDir, coldLimit, emit,
    history: () => {
      historyReads++;
      return { getBranch: () => branch } as unknown as SessionManager;
    },
  });
  t.after(() => {
    traces.dispose();
    rmSync(agentDir, { recursive: true, force: true });
  });
  return { traces, agentDir, historyReads: () => historyReads };
}

const user = (content: string): AgentSessionEvent => ({ type: "message_start", message: { role: "user", content, timestamp: 1 } });
const summary: Omit<TraceSummaryRequest, "id"> = {
  model: "test/code-model", status: "Completed", startedAt: 1, completedAt: 2, durationMs: 1, usage: null,
};

function fakeSession() {
  const listeners = new Set<(event: AgentSessionEvent) => void>();
  let calls = 0;
  const original: StreamFn = () => {
    calls++;
    return {} as ReturnType<StreamFn>;
  };
  const session = {
    agent: { streamFunction: original },
    subscribe(listener: (event: AgentSessionEvent) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  } as unknown as AgentSession;
  const emit = (event: unknown) => {
    for (const listener of listeners) listener(event as AgentSessionEvent);
  };
  return { session, original, emit, calls: () => calls, listenerCount: () => listeners.size };
}

const streamArgs = [{ id: "code-model", provider: "test" }, { messages: [] }] as unknown as Parameters<StreamFn>;

describe("conversation trace cache", () => {
  it("opens legacy history only when no main trace can be recovered and the scan succeeded", t => {
    const branch: SessionEntry[] = [{
      type: "message", id: "legacy-user", parentId: null, timestamp: new Date(1).toISOString(),
      message: { role: "user", content: "synthetic history", timestamp: 1 },
    }];
    const { traces, agentDir, historyReads } = fixture(t, 0, undefined, branch);
    mkdirSync(join(agentDir, "traces"));
    const badRow = '{"type":"node","value":';
    const request = { id: "request-1", number: 1, turn: 1, model: "test/model", status: "Completed",
      contextId: "context-1", startedAt: null, completedAt: null, durationMs: null,
      firstTokenMs: null, generationMs: null, usage: null };
    writeFileSync(traces.file("empty"), "");
    writeFileSync(traces.file("corrupt"), badRow);
    writeFileSync(traces.file("summary-only"), JSON.stringify({ type: "summary", value: { id: "summary-1", ...summary } }));
    writeFileSync(traces.file("request-and-corruption"), JSON.stringify({ type: "request", value: { request, blocks: [] } }) + "\n" + badRow);
    writeFileSync(traces.file("reset"), JSON.stringify({ type: "reset", value: { version: 4, turn: 0, sequence: 3 } }));
    mkdirSync(traces.file("unreadable"));

    for (const id of ["missing", "empty", "corrupt", "summary-only"]) {
      const readsBefore = historyReads();
      traces.withRecorder(id, recorder => {
        assert.equal(recorder.needsHistory, false, id);
        assert.equal(recorder.details("history-legacy-user")?.content, "synthetic history", id);
        if (id === "summary-only") assert.equal(recorder.usageSnapshot().summaries.length, 1);
      });
      assert.equal(historyReads(), readsBefore + 1, id);
    }
    assert.ok(readFileSync(traces.file("corrupt"), "utf8").startsWith(badRow + "\n"));

    for (const id of ["request-and-corruption", "reset", "unreadable"]) {
      const readsBefore = historyReads();
      traces.withRecorder(id, recorder => {
        assert.equal(recorder.needsHistory, false, id);
        const original = recorder.snapshot();
        recorder.restoreHistory(branch);
        assert.deepEqual(recorder.snapshot(), original, id);
        assert.equal(original.nodes.length, 0, id);
        if (id === "request-and-corruption") assert.deepEqual(original.requests, [request]);
      });
      assert.equal(historyReads(), readsBefore, id);
    }
  });

  it("evicts the least recently used cold recorder without reopening session history for a valid trace", t => {
    const { traces, historyReads } = fixture(t, 2);
    const oldest = traces.get("oldest");
    oldest.handle(user("合成历史"));
    const node = oldest.snapshot().nodes[0]!;
    traces.get("recent");
    assert.equal(traces.get("oldest"), oldest);
    traces.get("newest");
    assert.equal(traces.has("recent"), false);
    traces.get("another");
    assert.equal(traces.has("oldest"), false);
    assert.equal(historyReads(), 4);
    const reopened = traces.get("oldest");
    assert.notEqual(reopened, oldest);
    assert.equal(reopened.details(node.id)?.content, "合成历史");
    assert.equal(historyReads(), 4);
    const before = readFileSync(traces.file("oldest"));
    assert.throws(() => oldest.recordSummary(summary));
    assert.deepEqual(readFileSync(traces.file("oldest")), before);
  });

  it("pins an attached session through churn and restores its stream on unsubscribe", t => {
    const { traces } = fixture(t, 1);
    const { session, original, emit, calls, listenerCount } = fakeSession();
    const lease = traces.acquire("active");
    const recorder = lease.recorder;
    let foregroundCalls = 0;
    const unsubscribe = subscribeTracedSession(session, lease, event => traces.get("active").handle(event), stream => (...args) => {
      foregroundCalls++;
      return stream(...args);
    });
    const tracedStream = session.agent.streamFunction;
    emit(user("active user"));
    emit({ type: "turn_start" });
    traces.get("cold-a");
    traces.get("cold-b");
    assert.equal(traces.get("active"), recorder);
    tracedStream(...streamArgs);
    assert.equal(recorder.usageSnapshot().requests[0]?.status, "Running");
    emit({ type: "compaction_start", reason: "manual" });
    assert.equal(session.agent.streamFunction, original);
    emit({ type: "compaction_end", aborted: false });
    assert.equal(session.agent.streamFunction, tracedStream);
    emit({ type: "message_end", message: {
      role: "assistant", provider: "test", model: "code-model", timestamp: 2, stopReason: "stop",
      content: [{ type: "text", text: "synthetic response" }],
      usage: { input: 2, output: 3, totalTokens: 5, cacheRead: 0, cacheWrite: 0 },
    } });
    assert.equal(recorder.usageSnapshot().requests[0]?.usage?.totalTokens, 5);
    emit({ type: "turn_start" });
    unsubscribe();
    unsubscribe();
    assert.equal(listenerCount(), 0);
    assert.equal(session.agent.streamFunction, original);
    traces.get("cold-c");
    assert.equal(traces.has("active"), false);
    tracedStream(...streamArgs);
    assert.equal(calls(), 2);
    assert.equal(foregroundCalls, 1);
    assert.throws(() => recorder.recordSummary(summary));
    const reopened = traces.get("active");
    assert.equal(reopened.usageSnapshot().requests.length, 1);
    assert.equal(reopened.details("request-1-block-0")?.content, "synthetic response");
  });

  it("releases the lease and restores the stream when subscription setup fails", t => {
    const { traces } = fixture(t, 0);
    const { session, original } = fakeSession();
    session.subscribe = () => { throw new Error("subscribe failed"); };
    assert.throws(() => subscribeTracedSession(session, traces.acquire("active"), () => {}), /subscribe failed/);
    assert.equal(session.agent.streamFunction, original);
    assert.equal(traces.has("active"), false);
  });

  it("pins both sides of a fork even when no cold recorder is retained", t => {
    const { traces } = fixture(t, 0);
    traces.withRecorder("source", recorder => recorder.handle(user("fork body")));
    assert.equal(traces.has("source"), false);
    traces.fork("source", "target", 0);
    assert.equal(traces.has("source"), false);
    assert.equal(traces.has("target"), false);
    traces.withRecorder("target", recorder => {
      const node = recorder.snapshot().nodes[0]!;
      assert.equal(recorder.details(node.id)?.content, "fork body");
    });
  });

  it("keeps unsaved recorders authoritative and retries them without snapshotting on strict persistence", t => {
    const { traces, agentDir } = fixture(t, 0);
    const { recorder, release } = traces.acquire("dirty");
    const barrier = join(agentDir, "traces");
    writeFileSync(barrier, "not a directory");
    recorder.recordSummary(summary);
    release();
    traces.withRecorder("other", () => {});
    assert.equal(traces.has("dirty"), true);
    assert.equal(traces.get("dirty"), recorder);
    recorder.snapshot = () => { throw new Error("strict persistence called snapshot"); };
    assert.throws(() => traces.flushStrict(), /轨迹保存失败/);
    rmSync(barrier);
    traces.flushStrict();
    assert.equal(traces.has("dirty"), false);
    traces.withRecorder("dirty", reopened => {
      assert.notEqual(reopened, recorder);
      assert.deepEqual(reopened.usageSnapshot().summaries, [{ id: "summary-1", ...summary }]);
    });
  });

  it("does not retire a recorder leased by a subscriber during the eviction flush", t => {
    let duringFlush: (() => void) | null = null;
    const { traces } = fixture(t, 0, () => duringFlush?.());
    const { recorder, release } = traces.acquire("reentrant");
    recorder.beginRequest([], "test/code-model");
    const actual = { lease: null as ReturnType<ConversationTraces["acquire"]> | null };
    duringFlush = () => { actual.lease = traces.acquire("reentrant"); };
    release();
    duringFlush = null;
    assert.equal(actual.lease?.recorder, recorder);
    recorder.recordSummary(summary);
    actual.lease?.release();
    assert.equal(traces.has("reentrant"), false);
  });

  it("does not recursively retry a failed eviction flush or replace its writer", t => {
    let duringFlush: ((event: TraceUpdate) => void) | null = null;
    const { traces, agentDir } = fixture(t, 0, event => duringFlush?.(event));
    const opened = traces.acquire("failed-flush");
    opened.recorder.beginRequest([], "test/code-model");
    const barrier = join(agentDir, "traces");
    writeFileSync(barrier, "not a directory");
    let notifications = 0;
    const actual = { lease: null as ReturnType<ConversationTraces["acquire"]> | null };
    duringFlush = () => {
      if (++notifications !== 1) return;
      actual.lease = traces.acquire("failed-flush");
      assert.throws(() => traces.flushStrict(), /轨迹保存失败/);
    };
    opened.release();
    duringFlush = null;
    assert.equal(notifications, 1);
    assert.equal(actual.lease?.recorder, opened.recorder);
    assert.equal(traces.has("failed-flush"), true);
    rmSync(barrier);
    actual.lease?.release();
    assert.equal(traces.has("failed-flush"), false);
    const rows = readFileSync(traces.file("failed-flush"), "utf8").trim().split("\n");
    assert.equal(rows.filter(row => JSON.parse(row).type === "request").length, 1);
    traces.withRecorder("failed-flush", reopened => {
      assert.notEqual(reopened, opened.recorder);
      assert.throws(() => opened.recorder.recordSummary(summary), /retired/);
      assert.equal(reopened.usageSnapshot().requests.length, 1);
    });
  });

  it("holds the recorder for the entire prompt failure despite reentrant cold cache access", t => {
    let duringFlush: (() => void) | null = null;
    const { traces } = fixture(t, 1, () => duringFlush?.());
    const id = "failed-prompt";
    traces.withRecorder(id, recorder => recorder.beginRequest([], "test/code-model"));
    const runtime = Object.assign(Object.create(AgentRuntime.prototype), {
      traces, emit: () => {}, patchEntry: () => {},
    }) as { failPrompt: (entry: { id: string }, message: string) => void };
    let listenerRan = false;
    duringFlush = () => {
      duringFlush = null;
      listenerRan = true;
      traces.get("cold-read-during-fail");
    };
    runtime.failPrompt({ id }, "synthetic prompt failure");
    assert.equal(listenerRan, true);
    assert.equal(traces.has("cold-read-during-fail"), false);
    traces.withRecorder(id, recorder => {
      assert.equal(recorder.usageSnapshot().requests[0]?.status, "Failed");
      assert.ok(recorder.snapshot().nodes.some(node => node.kind === "error" && node.summary === "synthetic prompt failure"));
    });
  });

  it("saves new records queued by a flush listener without reporting early strict success", t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let duringFlush: (() => void) | null = null;
    const { traces } = fixture(t, 0, () => duringFlush?.());
    const { recorder, release } = traces.acquire("queue-during-flush");
    duringFlush = () => {
      duringFlush = null;
      recorder.recordSummary(summary);
      assert.throws(() => traces.flushStrict(), /仍有轨迹待写入/);
    };
    recorder.recordSummary(summary);
    const path = traces.file("queue-during-flush");
    assert.equal(readFileSync(path, "utf8").trim().split("\n").length, 1);
    t.mock.timers.tick(100);
    assert.equal(readFileSync(path, "utf8").trim().split("\n").length, 2);
    release();
  });
});

function usageRuntime(traces: ConversationTraces, ids: string[]) {
  const usageCache = new Map<string, unknown>();
  const runtime = Object.assign(Object.create(AgentRuntime.prototype), {
    conversations: new Map(ids.map(id => [id, {}])), traces, usageCache,
    redactMcpForConversation: (_id: string, snapshot: TraceSnapshot) => redactMcpDisplay(snapshot, ["code"]),
  }) as AgentRuntime;
  return { runtime, usageCache };
}

describe("cold trace reads", () => {
  it("indexes a large log off the calling thread, shares its recorder, and pages in UTF-8 details", async t => {
    const { traces, agentDir, historyReads } = fixture(t, 1);
    const id = "large";
    const file = traces.file(id);
    const content = "远洋🎐".repeat(850_000);
    const row = (sequence: number, body: string) => JSON.stringify({ type: "node", value: {
      node: { id: "node-" + sequence, sequence, turn: 1, version: sequence, status: "Completed", summary: "code" },
      content: body, contextId: null,
    } });
    mkdirSync(join(agentDir, "traces"));
    writeFileSync(file, [row(2, "older"), row(1, content), "damaged", row(2, "latest")].join("\n"));
    const { runtime } = usageRuntime(traces, [id]);
    const openSync = fs.openSync;
    const stub = t.mock.method(fs, "openSync", (...args: Parameters<typeof openSync>) => {
      assert.notEqual(args[0], file, "cold snapshot opened the trace on the calling thread");
      return openSync(...args);
    });
    syncBuiltinESMExports();
    try {
      const pending = runtime.getTrace(id);
      assert.equal(runtime.isTraceLoaded(id), true);
      const lease = await traces.acquireAsync(id);
      try {
        const snapshot = await pending;
        assert.deepEqual(snapshot.nodes.map(node => node.sequence), [1, 2]);
        assert.match(snapshot.warning ?? "", /无法读取/);
        assert.notEqual(snapshot.nodes[0]?.summary, "code");
        assert.equal(historyReads(), 0);
        assert.equal(traces.get(id), lease.recorder);
        assert.deepEqual(await runtime.getTrace(id), snapshot);
      } finally { lease.release(); }
    } finally { stub.mock.restore(); syncBuiltinESMExports(); }
    assert.equal((await runtime.getTraceDetails(id, "node-1"))?.content, content);
    assert.equal((await runtime.getTraceDetails(id, "node-2"))?.content, "latest");
  });

  it("keeps a writer authoritative across cold reads and cache churn, including at a zero limit", async t => {
    const { traces } = fixture(t, 0);
    const id = "concurrent";
    traces.withRecorder(id, recorder => recorder.handle(user("large".repeat(100_000))));
    const started = once(process, "worker");
    const opening = traces.acquireAsync(id);
    await started;
    const live = traces.acquire(id);
    live.recorder.recordSummary(summary);
    live.release();
    traces.withRecorder("other", () => {});
    const reader = await opening;
    try {
      assert.equal(reader.recorder, live.recorder);
      assert.equal(reader.recorder.snapshot().summaries.length, 1);
    } finally { reader.release(); }
    assert.equal(traces.inUse(id), false);
  });

  it("discards an index if the file changed before publication and can retry", async t => {
    const { traces } = fixture(t, 0);
    const id = "replaced";
    traces.withRecorder(id, recorder => recorder.handle(user("large".repeat(100_000))));
    const started = once(process, "worker");
    const pending = traces.acquireAsync(id);
    const [worker] = await started as [Worker];
    worker.prependOnceListener("message", () => writeFileSync(traces.file(id), JSON.stringify({
      type: "reset", value: { version: 42, turn: 0, sequence: 0 },
    })));
    await assert.rejects(pending, /changed while indexed/);
    assert.equal(traces.inUse(id), false);
    const lease = await traces.acquireAsync(id);
    try { assert.equal(lease.recorder.snapshot().version, 42); }
    finally { lease.release(); }
  });

  it("does not publish a recorder after shutdown", async t => {
    const { traces } = fixture(t, 0);
    const pending = traces.acquireAsync("closing");
    traces.dispose();
    await assert.rejects(pending, /closed/);
    assert.equal(traces.inUse("closing"), false);
  });
});

describe("runtime trace usage", () => {
  it("uses node-free live usage and preserves model names on both live and cold paths", async t => {
    const { traces } = fixture(t, 0);
    const { runtime } = usageRuntime(traces, ["usage"]);
    const { recorder, release } = traces.acquire("usage");
    recorder.beginRequest([], "test/code-model");
    recorder.settle("Completed");
    recorder.recordSummary(summary);
    recorder.snapshot = () => { throw new Error("usage called snapshot"); };
    const live = await runtime.getTraceUsage("usage");
    assert.deepEqual(live.nodes, []);
    assert.equal(live.requests[0]?.model, "test/code-model");
    release();
    const cold = await runtime.getTraceUsage("usage");
    assert.deepEqual(cold.nodes, []);
    assert.deepEqual(cold.requests, live.requests);
    assert.deepEqual(cold.summaries, live.summaries);
    assert.equal(traces.has("usage"), false);
    appendFileSync(traces.file("usage"), JSON.stringify({
      type: "request", value: { request: { ...cold.requests[0], status: "Running", contextId: "code" }, blocks: [] },
    }) + "\n");
    const refreshed = await runtime.getTraceUsage("usage");
    assert.equal(refreshed.requests[0]?.status, "Running");
    assert.equal(refreshed.requests[0]?.contextId, "code");
    assert.equal(traces.has("usage"), false);
  });

  it("keeps only eight cold usage entries and prefers a recorder opened during a cold read", async t => {
    const { traces } = fixture(t, 0);
    const ids = Array.from({ length: 10 }, (_, index) => `usage-${index}`);
    const { runtime, usageCache } = usageRuntime(traces, ids);
    for (const id of ids) {
      traces.withRecorder(id, recorder => recorder.recordSummary(summary));
      await runtime.getTraceUsage(id);
    }
    assert.equal(usageCache.size, 8);
    assert.equal(usageCache.has(ids[0]!), false);
    const id = ids[0]!;
    const scanning = Promise.withResolvers<void>();
    const createReadStream = fs.createReadStream;
    const stub = t.mock.method(fs, "createReadStream", (...args: Parameters<typeof createReadStream>) => {
      const stream = createReadStream(...args);
      scanning.resolve();
      return stream;
    });
    syncBuiltinESMExports();
    try {
      const pending = runtime.getTraceUsage(id);
      await scanning.promise;
      const { recorder, release } = traces.acquire(id);
      try {
        recorder.recordSummary({ ...summary, model: "test/live-only" });
        const result = await pending;
        assert.equal(result.version, recorder.usageSnapshot().version);
        assert.deepEqual(result.summaries.map(row => row.model), [summary.model, "test/live-only"]);
        assert.equal(usageCache.has(id), false);
      } finally { release(); }
    } finally {
      stub.mock.restore();
      syncBuiltinESMExports();
    }
  });
});

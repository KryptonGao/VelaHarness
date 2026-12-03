import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { describe, it } from "node:test";
import type { Usage } from "@earendil-works/pi-ai";
import { SessionManager, type SessionBoundaryDraft } from "@earendil-works/pi-coding-agent";
import {
  AsyncCompactionController,
  asyncCompactThreshold,
  type AsyncCompactionOptions,
  type AsyncCompactionRequestResult,
  type AsyncCompactionSnapshot,
  type AsyncCompactionStart,
} from "../src/async-compaction.ts";

const usage: Usage = {
  input: 30, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 32,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function setup() {
  const manager = SessionManager.inMemory();
  const first = manager.appendMessage({ role: "user", content: "earlier discussion ".repeat(20), timestamp: 0 });
  const second = manager.appendMessage({ role: "user", content: "another discussion ".repeat(20), timestamp: 0 });
  const last = manager.appendMessage({ role: "user", content: "keep this", timestamp: 0 });
  const view = (changes: Partial<AsyncCompactionStart> = {}): AsyncCompactionStart => ({
    sessionInstanceId: "session-1",
    taskId: "task-1",
    historyEpoch: 0,
    requestContextKey: "openai:model/account/settings",
    entries: manager.getBranch(),
    contextWindow: 1000,
    reserveTokens: 100,
    settings: { enabled: true, reserveTokens: 100, keepRecentTokens: 10 },
    ...changes,
  });
  return { manager, first, second, last, view };
}

function harness() {
  const requests: Array<{
    snapshot: AsyncCompactionSnapshot;
    signal: AbortSignal;
    resolve: (outcome: AsyncCompactionRequestResult) => void;
    reject: (error: unknown) => void;
  }> = [];
  const states: Parameters<NonNullable<AsyncCompactionOptions["onStateChange"]>>[0][] = [];
  const settlements: Parameters<NonNullable<AsyncCompactionOptions["onSettled"]>>[0][] = [];
  const controller = new AsyncCompactionController({
    request: (snapshot, signal) => new Promise((resolve, reject) => requests.push({ snapshot, signal, resolve, reject })),
    onStateChange: state => states.push(state),
    onSettled: settlement => settlements.push(settlement),
  });
  const complete = (index = 0, summary = "Earlier conversation summarized.") => {
    const { snapshot, resolve } = requests[index];
    resolve({ status: "completed", result: {
      summary, firstKeptEntryId: snapshot.firstKeptEntryId, tokensBefore: snapshot.preparation.tokensBefore,
      usage, details: { readFiles: ["file.txt"], modifiedFiles: [] },
    } });
  };
  return { controller, requests, states, settlements, complete };
}

describe("async compaction", () => {
  it("reserves growth room below the effective window's foreground threshold", () => {
    assert.equal(asyncCompactThreshold(64_000, 16_000), 41_600);
    assert.equal(asyncCompactThreshold(10_000, 8_000), 1_500);
    assert.equal(asyncCompactThreshold(10_000, 9_999), null);
  });

  it("does not start without a Pi preparation or when compaction is disabled", () => {
    const { manager, first, view } = setup();
    const { controller } = harness();
    const settings = { ...view().settings, enabled: false };
    assert.equal(controller.start(view({ settings })), undefined);
    manager.branch(first);
    assert.equal(controller.start(view()), undefined);
    assert.equal(controller.state.status, "idle");
  });

  it("prepares once, publishes a usage-free draft, and applies only on its append acknowledgement", async () => {
    const { manager, view } = setup();
    const { controller, requests, states, settlements, complete } = harness();
    assert.equal(controller.state.status, "idle");
    const snapshot = controller.start(view());
    assert.ok(snapshot);
    assert.equal(controller.start(view()), undefined);
    assert.equal(controller.candidateFor(view()), undefined);
    await setImmediate();
    assert.equal(requests.length, 1);
    complete();
    await setImmediate();
    assert.equal(controller.state.status, "ready");
    assert.equal(controller.start(view()), undefined);
    const draft = controller.candidateFor(view());
    assert.ok(draft);
    assert.equal(draft.usage, undefined);
    assert.equal("fromHook" in draft, false);
    assert.equal(draft.preservePiDetails, true);
    assert.equal(draft.tokensBefore, snapshot.preparation.tokensBefore);
    assert.equal(draft.details.velaAsyncCompactionJobId, snapshot.jobId);
    assert.deepEqual(draft.details.readFiles, ["file.txt"]);
    const untouched: SessionBoundaryDraft = { type: "custom", customType: "prior" };
    const accepted = controller.guard(view(), [untouched, draft]);
    assert.deepEqual(accepted, [untouched, draft]);
    assert.equal(accepted[1], draft);
    assert.equal(controller.state.status, "ready");
    assert.equal(controller.acknowledge(manager.getLeafEntry()!), false);
    const id = manager.appendCompaction(draft.summary, draft.firstKeptEntryId, draft.tokensBefore + 20, draft.details, false);
    const entry = manager.getEntry(id)!;
    assert.ok(entry.type === "compaction");
    assert.equal("preservePiDetails" in entry, false);
    assert.equal(controller.acknowledge({ ...entry, fromHook: true }), false);
    assert.equal(controller.acknowledge(entry), true);
    assert.equal(controller.acknowledge(entry), false);
    assert.deepEqual(states.map(state => state.status), ["running", "ready", "applied"]);
    assert.equal(settlements.length, 1);
    assert.equal(settlements[0].jobId, snapshot.jobId);
    assert.equal(settlements[0].taskId, "task-1");
    assert.deepEqual(settlements[0].usage, usage);
  });

  it("makes Pi's preparation an isolated snapshot, including previous summary and file state", async () => {
    const { manager, last, view } = setup();
    manager.appendCompaction("previous summary", last, 120, { readFiles: ["prior.txt"], modifiedFiles: [] });
    const editTarget = manager.appendMessage({ role: "user", content: "old prep content ".repeat(20), timestamp: 0 });
    manager.appendMessage({ role: "user", content: "retain enough recent text to exceed the retention budget", timestamp: 0 });
    const { controller, requests, complete } = harness();
    const input = view();
    const snapshot = controller.start(input);
    assert.ok(snapshot);
    const preparation = snapshot.preparation;
    assert.equal(preparation.previousSummary, "previous summary");
    assert.ok(preparation.fileOps.read.has("prior.txt"));
    preparation.fileOps.read.add("not-in-snapshot.txt");
    preparation.messagesToSummarize.splice(0);
    input.settings.keepRecentTokens = 10000;
    const target = manager.getEntry(editTarget);
    assert.ok(target?.type === "message" && target.message.role === "user");
    target.message.content = "mutated live history";
    await setImmediate();
    assert.equal(requests[0].snapshot.preparation.settings.keepRecentTokens, 10);
    assert.equal(requests[0].snapshot.preparation.fileOps.read.has("not-in-snapshot.txt"), false);
    assert.ok(requests[0].snapshot.preparation.messagesToSummarize.some(message =>
      message.role === "user" && typeof message.content === "string" && message.content.startsWith("old prep")));
    complete();
    await setImmediate();
    assert.equal(controller.candidateFor(view()), undefined);
    assert.equal(controller.state.status, "discarded");
  });

  it("passes Pi's split-turn history and turn prefix to the request", async () => {
    const { manager, view } = setup();
    const kept = manager.appendMessage({
      role: "assistant", content: [{ type: "text", text: "latest assistant text ".repeat(5) }],
      api: "openai-responses", provider: "openai", model: "model", usage, stopReason: "stop", timestamp: 0,
    });
    const { controller, requests, complete } = harness();
    assert.ok(controller.start(view()));
    await setImmediate();
    const preparation = requests[0].snapshot.preparation;
    assert.equal(preparation.isSplitTurn, true);
    assert.equal(preparation.firstKeptEntryId, kept);
    assert.ok(preparation.messagesToSummarize.length > 0);
    assert.deepEqual(preparation.turnPrefixMessages, [{ role: "user", content: "keep this", timestamp: 0 }]);
    complete();
    await setImmediate();
    assert.equal(controller.candidateFor(view())?.firstKeptEntryId, kept);
  });

  it("settles failures and thrown errors without making a candidate", async () => {
    const { view } = setup();
    const { controller, requests, settlements } = harness();
    controller.start(view());
    const foreground = controller.waitForCandidate(view);
    await setImmediate();
    const error = new Error("split-turn request failed after the first part");
    requests[0].resolve({ status: "failed", usage, error });
    assert.equal(await foreground, undefined);
    assert.equal(controller.state.status, "failed");
    assert.equal(settlements[0].status, "failed");
    assert.equal(settlements[0].error, error);
    assert.deepEqual(settlements[0].usage, usage);
    controller.start(view({ taskId: "next" }));
    await setImmediate();
    requests[1].reject(new Error("network failure"));
    await setImmediate();
    assert.equal(settlements[1].taskId, "next");
    assert.equal(settlements[1].status, "failed");
    assert.equal(settlements[1].usage, undefined);
  });

  it("rejects provider results that move the cut but still settles their usage", async () => {
    const { first, view } = setup();
    const { controller, requests, settlements } = harness();
    const snapshot = controller.start(view());
    assert.ok(snapshot && snapshot.firstKeptEntryId !== first);
    await setImmediate();
    requests[0].resolve({ status: "completed", result: { summary: "wrong cut", firstKeptEntryId: first, tokensBefore: 5, usage } });
    await setImmediate();
    assert.equal(controller.state.status, "failed");
    assert.equal(controller.candidateFor(view()), undefined);
    assert.equal(settlements[0].status, "failed");
    assert.equal(settlements[0].requestStatus, "completed");
    assert.deepEqual(settlements[0].usage, usage);
  });

  it("aborts a cancelled job, keeps late usage on its original task, and cannot replace a newer candidate", async () => {
    const { view } = setup();
    const { controller, requests, settlements, complete } = harness();
    const first = controller.start(view());
    assert.ok(first);
    await setImmediate();
    const foreground = controller.waitForCandidate(view);
    controller.cancel("user stopped");
    assert.equal(requests[0].signal.aborted, true);
    assert.equal(await foreground, undefined);
    const second = controller.start(view({ taskId: "other-task" }));
    assert.ok(second);
    await setImmediate();
    complete(1, "new summary");
    await setImmediate();
    complete(0, "obsolete summary");
    await setImmediate();
    assert.equal(controller.candidateFor(view())?.summary, "new summary");
    assert.deepEqual(settlements.map(settlement => [settlement.jobId, settlement.taskId, settlement.status, settlement.requestStatus, settlement.usage]), [
      [second.jobId, "other-task", "completed", "completed", usage],
      [first.jobId, "task-1", "cancelled", "completed", usage],
    ]);
  });

  it("closes permanently, but accepts settlement with partial usage from the cancelled request", async () => {
    const { view } = setup();
    const { controller, requests, settlements } = harness();
    controller.start(view());
    await setImmediate();
    controller.close();
    assert.equal(controller.start(view()), undefined);
    assert.equal(requests[0].signal.aborted, true);
    requests[0].resolve({ status: "cancelled", usage });
    await setImmediate();
    assert.equal(controller.candidateFor(view()), undefined);
    assert.equal(controller.state.status, "cancelled");
    assert.equal(settlements.length, 1);
    assert.equal(settlements[0].requestStatus, "cancelled");
    assert.deepEqual(settlements[0].usage, usage);
  });

  it("uses effective edits throughout the branch and permits harmless or tail-only changes", async () => {
    const { manager, first, second, view } = setup();
    manager.appendContextEdit(first, { content: "edited before snapshot ".repeat(20) });
    const { controller, complete } = harness();
    const snapshot = controller.start(view());
    assert.ok(snapshot);
    assert.ok(snapshot.preparation.messagesToSummarize.some(message =>
      message.role === "user" && typeof message.content === "string" && message.content.startsWith("edited before snapshot")));
    await setImmediate();
    complete();
    await setImmediate();
    const tail = manager.appendMessage({ role: "user", content: "tail before edit", timestamp: 0 });
    manager.appendContextEdit(tail, { content: "current tail" });
    manager.appendContextEdit(first, { content: "edited before snapshot ".repeat(20) });
    assert.ok(controller.candidateFor(view()));
    manager.appendContextEdit(second, null);
    assert.equal(controller.candidateFor(view()), undefined);
    assert.equal(controller.state.status, "discarded");
  });

  it("refuses rewinds, history epochs, compatibility changes, session changes, and intervening compactions", async () => {
    const cases = ["rewind", "historyEpoch", "requestContextKey", "sessionInstanceId", "compaction"] as const;
    for (const scenario of cases) {
      const { manager, second, last, view } = setup();
      const { controller, requests, complete, settlements } = harness();
      controller.start(view());
      await setImmediate();
      if (scenario === "rewind") manager.branch(second);
      if (scenario === "compaction") manager.appendCompaction("replacement", last, 200);
      const changes = scenario === "historyEpoch" ? { historyEpoch: 1 } :
        scenario === "requestContextKey" ? { requestContextKey: "different-provider/account" } :
          scenario === "sessionInstanceId" ? { sessionInstanceId: "replacement" } : {};
      controller.invalidate(view(changes));
      assert.equal(controller.state.status, "discarded", scenario);
      assert.equal(requests[0].signal.aborted, true, scenario);
      complete();
      await setImmediate();
      assert.equal(controller.candidateFor(view()), undefined, scenario);
      assert.equal(settlements[0].status, "discarded", scenario);
      assert.deepEqual(settlements[0].usage, usage, scenario);
    }
  });

  it("keeps appended user, tool and custom messages in order and does not duplicate them", async () => {
    const { manager, view } = setup();
    const { controller, complete } = harness();
    const snapshot = controller.start(view());
    assert.ok(snapshot);
    const tail = manager.appendMessage({ role: "user", content: "new user message", timestamp: 0 });
    const tool = manager.appendMessage({ role: "toolResult", content: [{ type: "text", text: "new tool result" }], toolCallId: "call", toolName: "test", isError: false, timestamp: 0 });
    const custom = manager.appendCustomMessageEntry("subagent", "subagent result", false);
    await setImmediate();
    complete();
    await setImmediate();
    const draft = controller.candidateFor(view());
    assert.ok(draft);
    const id = manager.appendCompaction(draft.summary, draft.firstKeptEntryId, draft.tokensBefore, draft.details, true);
    const sources = manager.buildSessionProjection().entries.filter(entry => entry.messages.length).map(entry => entry.sourceEntry.id);
    assert.deepEqual(sources.slice(-3), [tail, tool, custom]);
    assert.equal(sources.filter(source => source === id).length, 1);
    assert.equal(sources.filter(source => source === snapshot.firstKeptEntryId).length, 1);
  });

  it("revalidates the live view after a foreground wait and refuses an oversized retained tail", async () => {
    const { manager, view } = setup();
    const { controller, complete } = harness();
    controller.start(view());
    const waiting = controller.waitForCandidate(view);
    manager.appendMessage({ role: "user", content: "large tail ".repeat(1000), timestamp: 0 });
    await setImmediate();
    complete();
    assert.equal(await waiting, undefined);
    assert.equal(controller.state.status, "discarded");
  });

  it("times out or aborts only the foreground wait; manual instructions never reuse a candidate", async () => {
    const { view } = setup();
    const { controller, requests, complete } = harness();
    controller.start(view());
    assert.equal(await controller.waitForCandidate(view, { timeoutMs: 1 }), undefined);
    const abort = new AbortController();
    const foreground = controller.waitForCandidate(view, { signal: abort.signal });
    abort.abort();
    assert.equal(await foreground, undefined);
    assert.equal(controller.state.status, "running");
    assert.equal(requests[0].signal.aborted, false);
    const reusable = controller.waitForCandidate(view);
    complete();
    assert.ok(await reusable);
    assert.equal(await controller.waitForCandidate(view, { customInstructions: "keep all filenames" }), undefined);
    assert.equal(await controller.waitForCandidate(view, { signal: abort.signal }), undefined);
  });

  it("rejects changed, competing, duplicate and prefix-editing final drafts but preserves other drafts", async () => {
    const scenarios = ["changed details", "changed summary", "competing", "duplicate", "prefix edit", "oversized draft"] as const;
    for (const scenario of scenarios) {
      const { first, view } = setup();
      const { controller, complete } = harness();
      controller.start(view());
      await setImmediate();
      complete();
      await setImmediate();
      const draft = controller.candidateFor(view());
      assert.ok(draft);
      const marker: SessionBoundaryDraft = { type: "custom", customType: "prior" };
      const additional: SessionBoundaryDraft[] = [];
      if (scenario === "changed details") draft.details = { ...draft.details, readFiles: [] };
      if (scenario === "changed summary") draft.summary = "modified by downstream extension";
      if (scenario === "competing") additional.push({ type: "compaction", firstKeptEntryId: null, summary: "other summary" });
      if (scenario === "prefix edit") additional.push({ type: "context_edit", targetId: first, replacement: null });
      if (scenario === "oversized draft") additional.push({ type: "custom_message", customType: "oversized", content: "extra ".repeat(2000), display: false });
      const finalDrafts = [marker, draft, ...(scenario === "duplicate" ? [structuredClone(draft)] : []), ...additional];
      assert.deepEqual(controller.guard(view(), finalDrafts), [marker, ...additional], scenario);
      assert.equal(controller.state.status, "discarded", scenario);
    }
  });

  it("rejects proposed draft copies with markers removed even if the payload also changed", async () => {
    const scenarios = ["top-level", "persisted", "both"] as const;
    for (const scenario of scenarios) {
      const { view } = setup();
      const { controller, complete } = harness();
      controller.start(view());
      await setImmediate();
      complete();
      await setImmediate();
      const draft = controller.candidateFor(view());
      assert.ok(draft);
      const { asyncCompactionJobId: _marker, ...withoutTopLevel } = draft;
      const altered = scenario === "top-level" ? withoutTopLevel :
        scenario === "persisted" ? { ...draft, details: {} } :
          { ...withoutTopLevel, details: {}, firstKeptEntryId: null, summary: "changed by a later extension" };
      const unrelated: SessionBoundaryDraft = { type: "compaction", summary: "independent replacement", firstKeptEntryId: null };
      assert.deepEqual(controller.guard(view(), [altered, unrelated]), [unrelated], scenario);
      assert.equal(controller.state.status, "discarded", scenario);
    }
  });

  it("requires the exact Pi opt-in and original token count on the final draft", async () => {
    const changes = ["missing opt-in", "false opt-in", "truthy string opt-in", "missing tokens", "changed tokens"] as const;
    for (const change of changes) {
      const { view } = setup();
      const { controller, complete } = harness();
      controller.start(view());
      await setImmediate();
      complete();
      await setImmediate();
      const draft = controller.candidateFor(view());
      assert.ok(draft);
      const { preservePiDetails: _preservePiDetails, ...withoutPreservePiDetails } = draft;
      const { tokensBefore: _tokensBefore, ...withoutTokens } = draft;
      const changed = change === "missing opt-in" ? withoutPreservePiDetails :
        change === "missing tokens" ? withoutTokens :
          change === "changed tokens" ? { ...draft, tokensBefore: draft.tokensBefore + 1 } :
            { ...draft, preservePiDetails: change === "false opt-in" ? false : "true" } as unknown as SessionBoundaryDraft;
      assert.deepEqual(controller.guard(view(), [changed]), [], change);
      assert.equal(controller.state.status, "discarded", change);
    }
  });

  it("strips stale tags without invalidating a newer ready job, and retains tail-only edit drafts", async () => {
    const { manager, view } = setup();
    const { controller, complete } = harness();
    controller.start(view());
    await setImmediate();
    complete(0, "first summary");
    await setImmediate();
    const oldDraft = controller.candidateFor(view());
    assert.ok(oldDraft);
    controller.cancel();
    controller.start(view());
    await setImmediate();
    complete(1, "new summary");
    await setImmediate();
    const draft = controller.candidateFor(view());
    assert.ok(draft);
    const tail = manager.appendMessage({ role: "user", content: "new tail", timestamp: 0 });
    const edit: SessionBoundaryDraft = { type: "context_edit", targetId: tail, replacement: { content: "edited tail" } };
    assert.deepEqual(controller.guard(view(), [oldDraft, edit]), [edit]);
    assert.deepEqual(controller.guard(view(), [draft, edit]), [draft, edit]);
    assert.equal(controller.state.status, "ready");
  });
});

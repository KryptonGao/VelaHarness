import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { it } from "node:test";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { AsyncCompactionController, type AsyncCompactionRequestResult, type AsyncCompactionSettlement } from "../src/async-compaction.ts";

it("keeps only the live projection through repeated rewinds, late summaries and a large tool result", async () => {
  const manager = SessionManager.inMemory();
  const usage = { input: 300, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 310,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  const toolCall = (id: string): AssistantMessage => ({ role: "assistant", provider: "fixture", api: "openai-completions", model: "fixture",
    content: [{ type: "toolCall", name: "read", arguments: { path: `${id}.txt` }, id }], stopReason: "toolUse", usage, timestamp: 0 });
  const result = (toolCallId: string, text: string) => manager.appendMessage({ role: "toolResult", toolCallId, toolName: "read",
    content: [{ type: "text", text }], isError: false, timestamp: 0 });
  for (let turn = 0; turn < 128; turn++) {
    manager.appendMessage({ role: "user", content: `Long session ${turn}`, timestamp: turn });
    manager.appendMessage(toolCall(`read-${turn}`));
    result(`read-${turn}`, "Context line\n".repeat(100));
  }
  const savedLeaf = manager.getLeafId()!;
  let epoch = 0;
  const view = () => ({ sessionInstanceId: "stress", requestContextKey: "fixture", historyEpoch: epoch,
    entries: manager.getBranch(), contextWindow: 64_000, reserveTokens: 16_000,
    settings: { enabled: true, keepRecentTokens: 1000, reserveTokens: 16_000 } });
  const finish: Array<() => void> = [];
  const settled: AsyncCompactionSettlement[] = [];
  const controller = new AsyncCompactionController({
    request: snapshot => new Promise<AsyncCompactionRequestResult>(resolve => {
      finish.push(() => resolve({ status: "completed", result: {
        summary: `summary for ${snapshot.taskId}`, firstKeptEntryId: snapshot.firstKeptEntryId, tokensBefore: snapshot.preparation.tokensBefore, usage,
      } }));
    }),
    onSettled: result => settled.push(result),
  });
  for (let revision = 0; revision < 20; revision++) {
    manager.appendMessage({ role: "user", content: `abandoned-${revision}`, timestamp: revision });
    assert.ok(controller.start({ ...view(), taskId: `abandoned-${revision}` }));
    await setImmediate();
    manager.branch(savedLeaf);
    epoch++;
    controller.invalidate(view());
  }
  manager.appendMessage({ role: "user", content: "large tool", timestamp: 500 });
  assert.ok(controller.start({ ...view(), taskId: "before-huge-tool" }));
  await setImmediate();
  manager.appendMessage(toolCall("huge-result"));
  result("huge-result", "x".repeat(2 * 1024 * 1024));
  for (const complete of finish.splice(0).reverse()) complete();
  await setImmediate();
  assert.equal(controller.candidateFor(view()), undefined);
  assert.equal(controller.state.status, "discarded");
  assert.equal(settled.length, 21);
  assert.equal(new Set(settled.map(job => job.jobId)).size, 21);
  assert.equal(settled.reduce((tokens, job) => tokens + (job.usage?.totalTokens ?? 0), 0), 21 * usage.totalTokens);
  assert.equal(manager.buildSessionProjection().messages.some(message => message.role === "compactionSummary"), false);
  manager.branch(savedLeaf);
  epoch++;
  manager.appendMessage({ role: "user", content: "final branch", timestamp: 1000 });
  assert.ok(controller.start({ ...view(), taskId: "final" }));
  await setImmediate();
  const tail = manager.appendMessage({ role: "user", content: "final branch tail", timestamp: 1001 });
  finish[0]!();
  await setImmediate();
  const draft = controller.candidateFor(view());
  assert.ok(draft);
  assert.deepEqual(controller.guard(view(), [draft]), [draft]);
  const committed = manager.appendCompaction(draft.summary, draft.firstKeptEntryId, draft.tokensBefore, draft.details, false);
  assert.equal(controller.acknowledge(manager.getEntry(committed)!), true);
  const projection = manager.buildSessionProjection();
  assert.equal(projection.entries.filter(entry => entry.sourceEntry.id === tail).length, 1);
  assert.equal(projection.messages.filter(message => message.role === "compactionSummary").length, 1);
  assert.ok(!JSON.stringify(projection.messages).includes("abandoned-"));
});

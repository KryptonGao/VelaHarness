import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isStreamEvent } from "../src/preload/stream-event.ts";

describe("preload 事件白名单", () => {
  it("放行 proposed_plan 三类事件，聊天里的计划卡片才能实时出现", () => {
    assert.equal(isStreamEvent({ type: "proposed_plan_start", conversationId: "c1", planId: "p1", revision: 1 }), true);
    assert.equal(isStreamEvent({ type: "proposed_plan_delta", conversationId: "c1", planId: "p1", delta: "# 方案" }), true);
    assert.equal(isStreamEvent({ type: "proposed_plan_end", conversationId: "c1", plan: { id: "p1", markdown: "# 方案" } }), true);
  });

  it("丢弃字段不完整的 proposed_plan 事件", () => {
    assert.equal(isStreamEvent({ type: "proposed_plan_start", conversationId: "c1", planId: "p1" }), false);
    assert.equal(isStreamEvent({ type: "proposed_plan_delta", conversationId: "c1", delta: "x" }), false);
    assert.equal(isStreamEvent({ type: "proposed_plan_end", conversationId: "c1", plan: null }), false);
  });

  it("放行 assistant_update / assistant_end，模型来源才能随消息更新", () => {
    assert.equal(isStreamEvent({ type: "assistant_update", conversationId: "c1", model: "m", provider: "p" }), true);
    assert.equal(isStreamEvent({ type: "assistant_end", conversationId: "c1", model: "m", provider: "p" }), true);
  });

  it("forwards eviction and restoration only with an explicit scoped history", () => {
    const event = { type: "session_history", conversationId: "chat" };
    assert.ok(isStreamEvent({ ...event, messages: null }));
    assert.ok(isStreamEvent({ ...event, messages: [] }));
    assert.equal(isStreamEvent(event), false);
    assert.equal(isStreamEvent({ ...event, messages: false }), false);
    assert.equal(isStreamEvent({ type: "session_history", messages: null }), false);
  });

  it("allows scoped background compaction updates and reset", () => {
    const event = { type: "async_compaction", conversationId: "c1" };
    for (const status of ["idle", "running", "ready", "waiting"]) {
      assert.equal(isStreamEvent({ ...event, asyncCompaction: { status } }), true);
    }
    assert.equal(isStreamEvent({ ...event, asyncCompaction: null }), true);
    assert.equal(isStreamEvent({ ...event, asyncCompaction: { status: "idle", lastCompaction: {
      beforeTokens: 50_000, afterTokens: 17_000, durationMs: 320.5,
    } } }), true);
  });

  it("rejects incomplete or malformed compaction updates", () => {
    const event = { type: "async_compaction", conversationId: "c1" };
    assert.equal(isStreamEvent(event), false);
    assert.equal(isStreamEvent({ type: event.type, asyncCompaction: null }), false);
    assert.equal(isStreamEvent({ ...event, asyncCompaction: { status: "finished" } }), false);
    for (const durationMs of [NaN, Infinity, -1, "320", undefined]) {
      assert.equal(isStreamEvent({ ...event, asyncCompaction: { status: "idle", lastCompaction: {
        beforeTokens: 50_000, afterTokens: 17_000, durationMs,
      } } }), false);
    }
  });

  it("仍然拒绝未知事件", () => {
    assert.equal(isStreamEvent({ type: "nope", conversationId: "c1" }), false);
    assert.equal(isStreamEvent(null), false);
  });
});

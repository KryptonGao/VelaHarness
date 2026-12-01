import assert from "node:assert/strict";
import test from "node:test";
import { CHAT_TURN_WINDOW_LIMIT, ChatTurnLayout, initialTurnRange, mountedTurnIndices } from "../src/renderer/components/chat-turn-window";

const history = (count: number) => Array.from({ length: count }, (_, index) => ({ id: `turn-${index}` }));

test("first render mounts only recent turns, later windows retain at most the latest and the focused turn", () => {
  const count = 10_000;
  const initial = mountedTurnIndices(count, initialTurnRange(count), -1);
  assert.equal(initial.length, 12);
  assert.equal(initial.at(-1), count - 1);
  const layout = new ChatTurnLayout();
  layout.reconcile(history(count));
  for (const position of [0, layout.top(1800), layout.totalHeight - 1]) {
    const range = layout.range(position, position + 800);
    const indices = mountedTurnIndices(count, range, 500);
    assert.ok(indices.includes(layout.indexAt(position)));
    assert.ok(indices.includes(500));
    assert.equal(indices.at(-1), count - 1);
    assert.ok(indices.length <= CHAT_TURN_WINDOW_LIMIT + 2);
  }
  const oversizedViewport = layout.range(layout.top(700), layout.top(800));
  assert.ok(oversizedViewport.start <= 700 && oversizedViewport.end > 700);
  assert.equal(oversizedViewport.end - oversizedViewport.start, CHAT_TURN_WINDOW_LIMIT);
});

test("measurements above the viewport move the same reading anchor by the exact delta", () => {
  const layout = new ChatTurnLayout();
  const turns = history(20);
  layout.reconcile(turns);
  assert.equal(layout.measure("turn-0", 530.5), true);
  const offset = layout.top(5) + 60;
  const anchor = layout.anchorAt(offset)!;
  assert.deepEqual(anchor, { id: "turn-5", offset: 60 });
  layout.measure("turn-0", 103.25);
  layout.measure("turn-12", 5300.5);
  assert.equal(layout.offsetOf(anchor), offset - 427.25);
  assert.equal(layout.indexAt(layout.top(12) + 4000), 12);
  assert.equal(layout.indexAt(layout.top(13)), 13);
  layout.measure("turn-5", 38);
  assert.equal(layout.offsetOf(anchor), layout.top(5) + 37);
});

test("appending, removing and replacing turns keeps only measurements for surviving identities", () => {
  const turns = history(100);
  const layout = new ChatTurnLayout();
  layout.reconcile(turns);
  layout.measure("turn-0", 800);
  layout.measure("turn-50", 900);
  const before = layout.totalHeight;
  assert.equal(layout.reconcile(turns.map(turn => ({ ...turn }))), false);
  layout.reconcile(history(101));
  assert.equal(layout.totalHeight, before + layout.height("turn-100"));
  layout.reconcile(turns.slice(0, 25));
  assert.equal(layout.indexOf("turn-50"), -1);
  assert.equal(layout.offsetOf({ id: "turn-50", offset: 10 }), null);
  layout.reconcile([{ id: "replacement" }, ...turns.slice(1)]);
  assert.equal(layout.height("turn-50"), layout.height("replacement"));
  assert.equal(layout.indexAt(layout.totalHeight), 99);
});

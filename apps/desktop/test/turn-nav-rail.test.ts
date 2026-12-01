import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  revealTurnNavRailRow,
  turnNavRailIndices,
  turnNavRailRowTop,
  TURN_NAV_RAIL_MAX_HEIGHT,
  TURN_NAV_RAIL_PADDING,
  TURN_NAV_ROW_HEIGHT,
  TURN_NAV_WINDOW_THRESHOLD,
} from "../src/renderer/components/turn-nav.ts";

const count = 100_000;
const height = 500;

function windowAt(top: number, viewport = height, retained: readonly (number | null)[] = []) {
  return turnNavRailIndices(count, top, viewport, retained);
}

describe("turn navigation rail window", () => {
  it("renders every dot in order for short chats", () => {
    assert.deepEqual(turnNavRailIndices(4, 0, 0, [3, null]), [0, 1, 2, 3]);
    assert.equal(turnNavRailIndices(TURN_NAV_WINDOW_THRESHOLD, 0, height, []).length, TURN_NAV_WINDOW_THRESHOLD);
  });

  it("bounds the initial window before measuring and keeps the active tab stop", () => {
    const indices = windowAt(0, 0, [count - 1]);
    assert.equal(indices[0], 0);
    assert.equal(indices.at(-1), count - 1);
    assert.ok(indices.length < TURN_NAV_WINDOW_THRESHOLD);
  });

  it("covers partially visible edge rows and retains only valid unique extra rows", () => {
    const first = 50_000;
    const last = first + Math.floor(height / TURN_NAV_ROW_HEIGHT);
    const indices = windowAt(turnNavRailRowTop(first) + 1, height, [last, 7, 7, count - 1, null, count, -1]);
    assert.deepEqual(indices, [...new Set(indices)].sort((left, right) => left - right));
    assert.equal(indices[0], 7);
    assert.equal(indices.at(-1), count - 1);
    for (let index = first; index <= last; index++) assert.ok(indices.includes(index));
    assert.ok(indices.length < TURN_NAV_WINDOW_THRESHOLD);
  });

  it("caps rendered rows even in an unusually tall viewport and clamps a stale scroll position", () => {
    const middle = turnNavRailRowTop(count / 2);
    const indices = windowAt(middle, 10_000, [0, 1, count - 1]);
    assert.deepEqual(indices, windowAt(middle, TURN_NAV_RAIL_MAX_HEIGHT, [0, 1, count - 1]));
    assert.ok(indices.length < 280);
    const bottom = windowAt(Number.MAX_SAFE_INTEGER, height);
    assert.equal(bottom.at(-1), count - 1);
    assert.ok(bottom[0]! >= count - TURN_NAV_WINDOW_THRESHOLD);
  });

  it("reveals Home, End, and adjacent targets with minimal movement", () => {
    const index = 5_000;
    const top = turnNavRailRowTop(index);
    const bottom = top + TURN_NAV_ROW_HEIGHT;
    assert.equal(revealTurnNavRailRow(index, count, top + 1, height), top);
    assert.equal(revealTurnNavRailRow(index, count, top - 10, height), top - 10);
    assert.equal(revealTurnNavRailRow(index, count, bottom - height - 1, height), bottom - height);
    assert.equal(revealTurnNavRailRow(0, count, top, height), 0);
    const end = revealTurnNavRailRow(count - 1, count, 0, height);
    assert.equal(end, turnNavRailRowTop(count) + TURN_NAV_RAIL_PADDING - height);
    assert.ok(windowAt(end).includes(count - 1));
  });
});

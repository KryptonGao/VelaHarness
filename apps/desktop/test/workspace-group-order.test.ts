import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isWorkspaceOrder, moveWorkspaceInOrder, reconcileWorkspaceGroups } from "../src/renderer/components/workspace-group-order.ts";

const groups = (...paths: string[]) => paths.map(cwd => ({ cwd, name: cwd, conversations: [] }));

describe("sidebar workspace order", () => {
  it("prepends unseen groups, keeping hidden groups' places until they return", () => {
    const saved = ["/beta", "/hidden", "/alpha"];
    const added = reconcileWorkspaceGroups(groups("/newer", "/alpha", "/new", "/beta"), saved);
    assert.deepEqual(added.orderedGroups.map(group => group.cwd), ["/newer", "/new", "/beta", "/alpha"]);
    assert.deepEqual(added.order, ["/newer", "/new", "/beta", "/hidden", "/alpha"]);
    const restored = reconcileWorkspaceGroups(groups("/alpha", "/hidden", "/beta"), added.order);
    assert.deepEqual(restored.orderedGroups.map(group => group.cwd), saved);
    assert.equal(restored.order, added.order);
    assert.equal(reconcileWorkspaceGroups([], added.order).order, added.order);
  });

  it("moves before or after an anchor in either direction without mutating the saved order", () => {
    const original = Object.freeze(["/alpha", "/beta", "/gamma", "/delta"]);
    assert.deepEqual(moveWorkspaceInOrder(original, "/alpha", "/gamma", "before"), ["/beta", "/alpha", "/gamma", "/delta"]);
    assert.deepEqual(moveWorkspaceInOrder(original, "/alpha", "/delta", "after"), ["/beta", "/gamma", "/delta", "/alpha"]);
    assert.deepEqual(moveWorkspaceInOrder(original, "/delta", "/alpha", "before"), ["/delta", "/alpha", "/beta", "/gamma"]);
    assert.deepEqual(moveWorkspaceInOrder(original, "/delta", "/alpha", "after"), ["/alpha", "/delta", "/beta", "/gamma"]);
    assert.equal(moveWorkspaceInOrder(original, "/alpha", "/beta", "before"), original);
    assert.equal(moveWorkspaceInOrder(original, "/gamma", "/gamma", "after"), original);
    assert.equal(moveWorkspaceInOrder(original, "/alpha", "/gone", "after"), original);
    assert.equal(moveWorkspaceInOrder(original, "/gone", "/alpha", "before"), original);
  });

  it("rejects invalid saved paths and duplicates", () => {
    for (const value of [null, {}, "bad", ["/alpha", 1], [""], ["/alpha", "/alpha"]]) assert.equal(isWorkspaceOrder(value), false);
    assert.equal(isWorkspaceOrder([]), true);
    assert.equal(isWorkspaceOrder(["/alpha", "C:\\beta"]), true);
  });
});

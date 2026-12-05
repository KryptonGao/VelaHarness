import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ConversationSummary } from "@vela/shared";
import { adjacentConversation, nextAttentionConversation, sidebarConversationOrder } from "../src/renderer/conversation-nav.ts";
import { moveWorkspaceSection } from "../src/renderer/components/workspace-sections.ts";

function chat(id: string, patch: Partial<ConversationSummary> = {}): ConversationSummary {
  return { id, title: id, cwd: "/work/a", updatedAt: 1000, archivedAt: null, messageCount: 2, status: "idle", hasWorkspace: true, ...patch } as ConversationSummary;
}

describe("keyboard chat navigation", () => {
  const order = [chat("a"), chat("b"), chat("c")];

  it("moves to the neighbour and wraps around", () => {
    assert.equal(adjacentConversation(order, "a", 1)?.id, "b");
    assert.equal(adjacentConversation(order, "c", 1)?.id, "a");
    assert.equal(adjacentConversation(order, "a", -1)?.id, "c");
  });

  it("starts from an end when the active chat is not listed", () => {
    assert.equal(adjacentConversation(order, "new", 1)?.id, "a");
    assert.equal(adjacentConversation(order, null, -1)?.id, "c");
  });

  it("has nowhere to go with zero or one chat", () => {
    assert.equal(adjacentConversation([], "a", 1), null);
    assert.equal(adjacentConversation([chat("a")], "a", 1), null);
  });

  it("finds the next chat that waits for an answer or failed", () => {
    const list = [chat("a"), chat("b", { status: "error" }), chat("c"), chat("d")];
    assert.equal(nextAttentionConversation(list, "a", {})?.id, "b");
    assert.equal(nextAttentionConversation(list, "b", { waitingConversationIds: ["d"] })?.id, "d");
    assert.equal(nextAttentionConversation(list, "d", { waitingConversationIds: ["d"] })?.id, "b");
    assert.equal(nextAttentionConversation(list, "b", {}), null);
    assert.equal(nextAttentionConversation([chat("a"), chat("c")], "a", {}), null);
  });

  it("orders like the sidebar: activity view by attention, workspace view by project", () => {
    const list = [
      chat("old", { cwd: "/work/a", createdAt: 1, updatedAt: 10 }),
      chat("fresh", { cwd: "/work/b", createdAt: 20, updatedAt: 5000 }),
      chat("alone", { hasWorkspace: false, updatedAt: 7000 }),
      chat("archived", { archivedAt: 1 }),
      chat("empty", { messageCount: 0 }),
    ];
    const now = 6000;
    const activity = sidebarConversationOrder(list, "activity", { waitingConversationIds: ["old"] }, "New chat", now).map(item => item.id);
    assert.deepEqual(activity, ["old", "alone", "fresh"]);
    const workspaces = sidebarConversationOrder(list, "workspaces", {}, "New chat", now).map(item => item.id);
    assert.deepEqual(workspaces, ["fresh", "old", "alone"]);
  });

  it("follows manual workspace order within pin sections without changing activity navigation", () => {
    const list = [chat("alpha", { cwd: "/alpha", createdAt: 1 }), chat("beta", { cwd: "/beta", createdAt: 2 }),
      chat("gamma", { cwd: "/gamma", createdAt: 3 }), chat("loose", { hasWorkspace: false })];
    const options = { workspaceOrder: ["/beta", "/gamma", "/alpha"], pinnedWorkspaces: { "/alpha": true, "/gamma": true } };
    assert.deepEqual(sidebarConversationOrder(list, "workspaces", options, "New chat").map(item => item.id), ["gamma", "alpha", "beta", "loose"]);
    assert.deepEqual(sidebarConversationOrder(list, "activity", options, "New chat", 2000), sidebarConversationOrder(list, "activity", {}, "New chat", 2000));
  });

  it("follows custom section order for chat and attention navigation but leaves activity view unchanged", () => {
    const list = [
      chat("red-old", { cwd: "/red", updatedAt: 10, status: "error" }),
      chat("red-new", { cwd: "/red", updatedAt: 80 }),
      chat("blue", { cwd: "/blue", status: "error" }),
      chat("pin", { cwd: "/pin" }),
      chat("other", { cwd: "/other" }),
      chat("stale", { cwd: "/stale" }),
      chat("loose", { hasWorkspace: false }),
    ];
    const workspaceSections = {
      order: ["red", "empty", "other", "blue"],
      names: { red: "Red", blue: "Blue", empty: "Empty" },
      assignments: { "/red": "red", "/blue": "blue", "/pin": "blue", "/stale": "gone" },
    };
    const options = {
      workspaceOrder: ["/blue", "/stale", "/red", "/pin", "/other"],
      pinnedWorkspaces: { "/pin": true },
      workspaceSections,
    };
    const original = sidebarConversationOrder(list, "workspaces", options, "New chat");
    assert.deepEqual(original.map(item => item.id), ["pin", "red-new", "red-old", "stale", "other", "blue", "loose"]);
    assert.equal(nextAttentionConversation(original, "pin", {})?.id, "red-old");

    const movedOptions = { ...options, workspaceSections: moveWorkspaceSection(workspaceSections, "blue", "red", "before") };
    const moved = sidebarConversationOrder(list, "workspaces", movedOptions, "New chat");
    assert.deepEqual(moved.map(item => item.id), ["pin", "blue", "red-new", "red-old", "stale", "other", "loose"]);
    assert.equal(adjacentConversation(moved, "pin", 1)?.id, "blue");
    assert.equal(nextAttentionConversation(moved, "pin", {})?.id, "blue");
    assert.deepEqual(sidebarConversationOrder(list, "activity", movedOptions, "New chat", 2000), sidebarConversationOrder(list, "activity", {}, "New chat", 2000));
  });
});

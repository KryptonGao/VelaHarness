import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ConversationSummary } from "@vela/shared";
import { activityReason, groupActivityConversations, isSidebarView } from "../src/renderer/components/conversation-activity.ts";

const now = new Date(2026, 9, 2, 12).getTime();
const timestamp = (day: number, hour = 12) => new Date(2026, 9, day, hour).getTime();
function conversation(id: string, updatedAt: number, overrides: Partial<ConversationSummary> = {}): ConversationSummary {
  return { id, title: id, cwd: `/projects/${id}`, createdAt: updatedAt, updatedAt, archivedAt: null, status: "ready", ...overrides };
}

describe("sidebar activity", () => {
  it("keeps unsent chats out of activity groups until the first message is sent", () => {
    const draft = conversation("draft", now, { messageCount: 0, status: "starting" });
    const options = { waitingConversationIds: ["draft"] };
    assert.deepEqual(groupActivityConversations([draft], options, now), []);
    assert.deepEqual(groupActivityConversations([{ ...draft, status: "ready" }], {}, now), []);
    const sent = { ...draft, messageCount: 1, status: "streaming" as const };
    assert.deepEqual(groupActivityConversations([sent], {}, now).map(group => [group.id, group.conversations.map(item => item.id)]),
      [["priority", ["draft"]]]);
    assert.equal(groupActivityConversations([{ ...sent, status: "ready" }], {}, now)[0]?.id, "today");
  });

  it("prioritizes waiting, errors and running chats across workspaces and ignores legacy marks", () => {
    const conversations = [
      conversation("recent", now),
      conversation("running", timestamp(1), { status: "streaming" }),
      conversation("marked", timestamp(1)),
      conversation("error", timestamp(1), { status: "error" }),
      conversation("waiting", timestamp(1), { status: "streaming" }),
      conversation("starting", timestamp(1, 13), { status: "starting" }),
    ];
    const original = structuredClone(conversations);
    const legacyOptions = { priorityConversations: { marked: true }, waitingConversationIds: ["waiting"] };
    const groups = groupActivityConversations(conversations, legacyOptions, now);
    assert.deepEqual(groups.map(group => [group.id, group.conversations.map(item => item.id)]), [
      ["priority", ["waiting", "error", "starting", "running"]],
      ["today", ["recent"]],
      ["yesterday", ["marked"]],
    ]);
    assert.deepEqual(conversations, original);
  });

  it("groups regular chats at local calendar boundaries and sorts each group by recency", () => {
    const groups = groupActivityConversations([
      conversation("earlier", timestamp(0, 23)),
      conversation("today-midnight", timestamp(2, 0)),
      conversation("yesterday-midnight", timestamp(1, 0)),
      conversation("today-newest", now),
      conversation("yesterday-newest", timestamp(1, 23)),
    ], {}, now);
    assert.deepEqual(groups.map(group => [group.id, group.conversations.map(item => item.id)]), [
      ["today", ["today-newest", "today-midnight"]],
      ["yesterday", ["yesterday-newest", "yesterday-midnight"]],
      ["earlier", ["earlier"]],
    ]);
    const nextDay = groupActivityConversations([conversation("chat", now)], {}, timestamp(3, 0));
    assert.equal(nextDay[0]!.id, "yesterday");
  });

  it("includes the five-day boundary and expires even priority chats as time advances", () => {
    const cutoff = now - 5 * 24 * 60 * 60 * 1000;
    const chats = [
      conversation("running", cutoff - 1, { status: "streaming" }),
      conversation("boundary", cutoff),
      conversation("updated", now, { createdAt: cutoff - 1 }),
    ];
    const visible = (at: number) => groupActivityConversations(chats, {}, at)
      .flatMap(group => group.conversations.map(item => item.id));
    assert.deepEqual(visible(now), ["updated", "boundary"]);
    assert.deepEqual(visible(now + 1), ["updated"]);
  });

  it("keeps tied timestamps deterministic without making the selected chat jump to the top", () => {
    const groups = groupActivityConversations([conversation("b", now), conversation("a", now)], {}, now);
    assert.deepEqual(groups[0]!.conversations.map(item => item.id), ["a", "b"]);
  });

  it("excludes archived chats even when waiting and omits empty groups", () => {
    const archived = conversation("archived", now, { status: "error", archivedAt: now });
    assert.deepEqual(groupActivityConversations([archived], { waitingConversationIds: ["archived"] }, now), []);
    assert.deepEqual(groupActivityConversations([], {}, now), []);
  });

  it("updates priority when a question resolves or a run completes", () => {
    const running = conversation("chat", now, { status: "streaming" });
    assert.equal(activityReason(running, { waitingConversationIds: ["chat"] }), "waiting");
    assert.equal(activityReason(running, {}), "streaming");
    const completed = { ...running, status: "ready" as const, turnCompletedAt: now };
    assert.equal(groupActivityConversations([completed], {}, now)[0]!.id, "today");
    assert.equal(activityReason({ ...completed, status: "error" }, {}), "error");
  });

  it("accepts only supported stored sidebar views", () => {
    assert.equal(isSidebarView("activity"), true);
    assert.equal(isSidebarView("workspaces"), true);
    for (const value of [null, {}, [], true, "priority", ""]) assert.equal(isSidebarView(value), false);
  });
});

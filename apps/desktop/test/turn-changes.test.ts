import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ToolTrace } from "@vela/shared";
import { applyStreamEvent, sanitizeAgentEvent, toUiMessage, type UiMessage } from "../src/renderer/hooks/useSession.ts";
import { createDelegatedEditQueue } from "../src/renderer/hooks/delegated-edits.ts";
import { changesByFinalMessage, createLiveChangesSelector, summarizeTurnChanges } from "../src/renderer/components/turn-changes.ts";
import { lastTurnChanges } from "../src/renderer/components/workspace-changes.ts";

function tool(id: string, path: string, diff: string, status: ToolTrace["status"] = "done"): ToolTrace {
  return { id, name: "edit", status, activity: { path, diff } };
}

function message(id: string, role: UiMessage["role"], tools: ToolTrace[] = []): UiMessage {
  return { id, role, text: "", thinking: "", tools };
}

describe("turn change summary", () => {
  it("counts displayed edits by file and ignores failed calls", () => {
    const changes = summarizeTurnChanges([
      tool("one", "/repo/src/a.ts", "-1 old\n+1 new\n 2 kept"),
      tool("two", "src/a.ts", "+2 next"),
      tool("failed", "src/b.ts", "+1 ignored", "error"),
      { id: "bash", name: "bash", status: "done", activity: { path: "src/c.ts", diff: "+1 ignored" } },
    ], "/repo");
    assert.deepEqual(changes, {
      files: [{ path: "src/a.ts", added: 2, removed: 1, diffs: ["-1 old\n+1 new\n 2 kept", "+2 next"] }],
      added: 2,
      removed: 1,
    });
  });

  it("collects late child edits in the dispatching turn and counts a shared path once", () => {
    const queue = createDelegatedEditQueue();
    const spawn: ToolTrace = { id: "spawn", name: "spawn_agent", status: "done", activity: {} };
    const followup: ToolTrace = { id: "followup", name: "followup_task", status: "running", activity: {} };
    const messages = [message("u1", "user"), message("a1", "assistant", [tool("root", "/repo/a.ts", "-1 old"), spawn]),
      message("u2", "user"), message("a2", "assistant", [followup])];
    const result = (rootToolCallId: string, path: string, diff: string, toolCallId = "local-id") => sanitizeAgentEvent({ type: "tool_end", toolName: "write",
      toolCallId, isError: false, activity: { path, diff }, rootToolCallId })!;
    const first = result("spawn", "./a.ts", "+1 child");
    queue.record("chat", "child", first);
    queue.record("chat", "child", first);
    queue.record("chat", "nested", result("spawn", "/repo/b.ts", "+1 nested"));
    queue.record("chat", "child", result("followup", "c.ts", "+1 later", "later"));
    const updated = queue.apply("chat", messages);
    assert.equal(updated[0], messages[0]);
    assert.equal(spawn.delegatedEdits, undefined);
    const card = changesByFinalMessage(updated, true, "/repo").get("a1");
    assert.deepEqual(card, { files: [
      { path: "a.ts", added: 1, removed: 1, diffs: ["-1 old", "+1 child"] },
      { path: "b.ts", added: 1, removed: 0, diffs: ["+1 nested"] },
    ], added: 2, removed: 1 });
    assert.deepEqual(lastTurnChanges(updated, true, "/repo"), card);
    const select = createLiveChangesSelector();
    const live = select(updated.slice(3), "/repo");
    assert.deepEqual(live?.files.map(file => file.path), ["c.ts"]);
    assert.equal(select([{ tools: [...updated[3]!.tools] }], "/repo"), live);
    const finished = applyStreamEvent({ chat: updated }, { type: "tool_end", conversationId: "chat", toolCallId: "followup",
      toolName: "followup_task", isError: false, activity: {} }).chat!;
    assert.deepEqual(changesByFinalMessage(finished, false, "/repo").get("a2"), live);
  });

  it("reconciles edits arriving before history without duplicating restored results or crossing chats/rewinds", () => {
    const queue = createDelegatedEditQueue();
    const edit = { type: "tool_end", rootToolCallId: "spawn", toolName: "edit", toolCallId: "edit", isError: false, activity: { path: "a.ts" } } as const;
    for (const event of [{ ...edit, isError: true }, { ...edit, toolName: "read" }, { ...edit, activity: {} },
      { ...edit, rootToolCallId: undefined }, { ...edit, type: "tool_start" as const }]) assert.equal(queue.record("chat", "child", event), false);
    assert.equal(queue.record("chat", "child", edit), true);
    const empty: UiMessage[] = [];
    assert.equal(queue.apply("chat", empty), empty);
    const restored = [toUiMessage({ id: "answer", role: "assistant", thinking: "", text: "done", timestamp: 1, tools: [{ id: "spawn",
      name: "spawn_agent", status: "done", activity: {}, delegatedEdits: [{ agentId: "child", toolCallId: "edit", path: "a.ts" }] }] })];
    queue.record("chat", "second", { ...edit, activity: { path: "second.ts" } });
    assert.equal(queue.apply("other", restored), restored);
    const merged = queue.apply("chat", restored);
    assert.deepEqual(merged[0]!.tools[0]!.delegatedEdits?.map(item => item.path), ["a.ts", "second.ts"]);
    queue.record("chat", "child", edit);
    assert.equal(queue.apply("chat", merged), merged);
    queue.record("chat", "obsolete", edit);
    queue.clear("chat");
    assert.equal(queue.apply("chat", restored), restored);
  });

  it("carries consecutive interruptions into exactly one completed card", () => {
    const stopped = (id: string, edits: ToolTrace[]) => ({ ...message(id, "assistant", edits), turnStopped: true });
    const interrupted = [
      message("u1", "user"), stopped("a1", [tool("1", "/repo/a", "-1 old")]),
      message("u2", "user"), stopped("a2", [tool("2", "a", "+1 new"), tool("3", "b", "+1 other")]),
    ];
    assert.equal(changesByFinalMessage(interrupted, false, "/repo").size, 0);
    const resumed = [...interrupted, message("u3", "user"), message("a3", "assistant")];
    assert.equal(changesByFinalMessage(resumed, true, "/repo").size, 0);
    const cards = changesByFinalMessage([...resumed, message("u4", "user"), message("a4", "assistant", [tool("4", "c", "+1 later")])], false, "/repo");
    assert.deepEqual([...cards.keys()], ["a3", "a4"]);
    assert.deepEqual(cards.get("a3"), {
      files: [{ path: "a", added: 1, removed: 1, diffs: ["-1 old", "+1 new"] }, { path: "b", added: 1, removed: 0, diffs: ["+1 other"] }],
      added: 2, removed: 1,
    });
    assert.deepEqual(cards.get("a4")?.files.map(file => file.path), ["c"]);
    const withEdits = changesByFinalMessage([...resumed, message("final", "assistant", [tool("5", "a", "+2 resumed")])], false, "/repo");
    assert.deepEqual(withEdits.get("final")?.files[0]?.diffs, ["-1 old", "+1 new", "+2 resumed"]);
  });

  it("places one card after the final assistant message of each completed turn", () => {
    const messages = [
      message("user-1", "user"),
      message("step-1", "assistant", [tool("edit-1", "a.ts", "+1 first")]),
      message("reply-1", "assistant", [tool("edit-2", "b.ts", "-1 old\n+1 new")]),
      message("user-2", "user"),
      message("reply-2", "assistant", [tool("edit-3", "c.ts", "+1 next")]),
    ];
    const streaming = changesByFinalMessage(messages, true, null);
    assert.deepEqual([...streaming.keys()], ["reply-1"]);
    assert.deepEqual(streaming.get("reply-1")?.files.map((file) => file.path), ["a.ts", "b.ts"]);
    assert.deepEqual([...changesByFinalMessage(messages, false, null).keys()], ["reply-1", "reply-2"]);
  });
});

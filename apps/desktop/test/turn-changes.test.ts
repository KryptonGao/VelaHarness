import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ToolTrace } from "@vela/shared";
import type { UiMessage } from "../src/renderer/hooks/useSession.ts";
import { changesByFinalMessage, summarizeTurnChanges } from "../src/renderer/components/turn-changes.ts";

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

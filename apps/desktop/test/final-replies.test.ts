import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ToolTrace } from "@vela/shared";
import type { UiMessage } from "../src/renderer/hooks/useSession.ts";
import { buildTurnItems } from "../src/renderer/components/tool-sequence.ts";
import { webChatMessages } from "../src/renderer/components/web-chat-messages.ts";
import { selectFinalReplies } from "../src/renderer/components/final-replies.ts";

function tool(name: string): ToolTrace {
  return { id: `${name}-call`, name, status: "done", activity: {} };
}

function assistant(id: string, text: string, tools: ToolTrace[] = []): UiMessage {
  return { id, role: "assistant", text, thinking: "", tools };
}

describe("final reply selection", () => {
  it("keeps the answer visible when a short sign-off follows recommend_actions", () => {
    const answer = assistant("answer", "做好了，雙擊 index.html 就能開席。", [tool("recommend_actions")]);
    const signOff = assistant("sign-off", "已完成。");
    const replies = selectFinalReplies([assistant("work", "", [tool("bash")]), answer, signOff]);
    assert.deepEqual(replies.map((reply) => reply.id), ["answer", "sign-off"]);
  });

  it("merges consecutive prose messages and skips thinking-only ones between them", () => {
    const thinking: UiMessage = { ...assistant("think", ""), thinking: "hmm" };
    const replies = selectFinalReplies([assistant("a", "first"), thinking, assistant("b", "second")]);
    assert.deepEqual(replies.map((reply) => reply.id), ["a", "b"]);
  });

  it("leaves narration before real tool calls in the process", () => {
    const replies = selectFinalReplies([
      assistant("narration", "我先看一下文件。", [tool("read")]),
      assistant("answer", "结论如下。"),
    ]);
    assert.deepEqual(replies.map((reply) => reply.id), ["answer"]);
  });

  it("returns nothing when no message has text", () => {
    assert.deepEqual(selectFinalReplies([assistant("tools", "", [tool("bash")])]), []);
  });

  it("keeps trailing show_visual cards and surrounding prose out of the collapsed process", () => {
    const work = assistant("work", "", [tool("bash")]);
    const intro = assistant("intro", "Below is the current approval bar layout.");
    const visualOnly = assistant("visual", "", [tool("show_visual")]);
    const outro = assistant("outro", "It matches ApprovalBanner.tsx.");
    assert.deepEqual(
      selectFinalReplies([work, intro, visualOnly, outro]).map((reply) => reply.id),
      ["intro", "visual", "outro"],
    );
    assert.deepEqual(
      selectFinalReplies([work, intro, visualOnly]).map((reply) => reply.id),
      ["intro", "visual"],
    );
  });

  it("keeps show_visual followed by more work in the process section", () => {
    const earlyVisual = assistant("early", "Draft preview:", [tool("show_visual")]);
    const moreWork = assistant("work", "", [tool("edit")]);
    const finalAnswer = assistant("final", "Updated file.");
    assert.deepEqual(
      selectFinalReplies([earlyVisual, moreWork, finalAnswer]).map((reply) => reply.id),
      ["final"],
    );
  });

  it("leaves earlier interleaved prose and visuals in place when the turn collapses", () => {
    const visualBefore = { ...tool("show_visual"), id: "draft" };
    const visualAfter = { ...tool("show_visual"), id: "final" };
    const work = tool("edit");
    const source = { ...assistant("a", "Draft.Final.Closing.", [visualBefore, work, visualAfter]), model: "gpt-6",
      textPositions: [{ end: 6 }, { afterCallId: work.id, end: 12 }, { afterCallId: visualAfter.id, end: 20 }] };
    const [reply] = selectFinalReplies([source]);
    assert.equal(reply?.text, "Final.Closing.");
    assert.deepEqual(reply.parts.map(p => p.kind === "text" ? p.text : p.id), ["Final.", "final", "Closing."]);
    const finalIds = new Set(reply.parts.map(part => part.id));
    const process = buildTurnItems([source], {
      includeText: (_message, id) => !finalIds.has(id),
      includeTool: tool => !finalIds.has(tool.id),
    });
    assert.deepEqual(process.flatMap(p => p.kind === "text" ? [p.text] : p.kind === "tool" ? [p.id] : []), ["Draft.", "draft", work.id]);
  });

  it("keeps text ids stable when web projection merges the original text anchor", () => {
    const searchA = { ...tool("web_search"), id: "first" };
    const searchB = { ...tool("web_search"), id: "second" };
    const source = { ...assistant("a", "Look.Answer", [searchA, searchB]), model: "gpt-6",
      textPositions: [{ end: 5 }, { afterCallId: searchB.id, end: 11 }] };
    const [reply] = selectFinalReplies([source]);
    const projected = webChatMessages([source]);
    assert.deepEqual(projected[0]!.tools.map(t => t.id), ["first"]);
    const process = buildTurnItems(projected, { includeText: (_message, id) => !reply!.parts.some(p => p.id === id) });
    assert.deepEqual(process.flatMap(p => p.kind === "text" ? [p.text] : []), ["Look."]);
    assert.equal(reply?.text, "Answer");
  });

  it("keeps narration before trailing work in the process even when no final answer arrived", () => {
    const read = tool("read");
    const source = { ...assistant("a", "Inspecting.", [read]), model: "gpt-6", textPositions: [{ end: 11 }] };
    assert.deepEqual(selectFinalReplies([source]), []);
    const trailing = { ...assistant("b", "", [tool("bash")]), model: "gpt-6" };
    assert.deepEqual(selectFinalReplies([{ ...source, textPositions: [{ afterCallId: read.id, end: 11 }] }, trailing]), []);
  });
});

import assert from "node:assert/strict";
import { it } from "node:test";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { TranscriptMessage, TranscriptTool } from "@vela/shared";
import { attachDelegatedEdits } from "../src/delegated-edits.ts";
import { ownedAgentTranscript } from "../src/transcript.ts";

const worker = { id: "worker", path: "/root/worker" };
const nested = { id: "nested", path: "/root/worker/nested" };

function input(text: string, inputSender?: string, rootToolCallId?: string): TranscriptMessage {
  return { id: text, role: "user", text, inputSender, rootToolCallId, thinking: "", tools: [], timestamp: null };
}

function output(...tools: TranscriptTool[]): TranscriptMessage {
  return { id: "output", role: "assistant", text: "", thinking: "", tools, timestamp: null };
}

function dispatch(id: string, name: string, agentId?: string, agentPrompt?: string): TranscriptTool {
  return { id, name, status: "done", activity: { agentId, agentPrompt } };
}

function change(id: string, diff?: string): TranscriptTool {
  return { id, name: "edit", status: "done", resultRecorded: true, activity: { path: `${id}.ts`, diff } };
}

it("uses explicit root call IDs across agents and turns, deduplicating only within each agent", () => {
  const spawn = dispatch("spawn", "spawn_agent", worker.id, "first task");
  const send = dispatch("send", "send_message");
  const followup = dispatch("followup", "followup_task", worker.id, "same text");
  followup.resultRecorded = false;
  const local = change("local");
  const histories = new Map([
    [worker.id, [
      input("first task", "/root", spawn.id), output(change("reused-id", "-1 before\n+1 after")),
      output(change("reused-id"), change("another")),
      input("same text", "/root", followup.id), output(change("followed")),
      input("same text", "/root", "call-not-in-this-chat"), output(change("foreign")),
      input("first task", "user", spawn.id), output(change("direct-user")),
    ]],
    [nested.id, [
      input("nested task", worker.path, spawn.id), output(change("reused-id")),
      input("later task", worker.path, send.id), output(change("later")),
      input("not a delegation", worker.path, local.id), output(change("unrelated")),
    ]],
  ]);
  const root = [output(spawn, send, followup, local)];
  for (let restore = 0; restore < 2; restore++) attachDelegatedEdits(root, [worker, nested], id => histories.get(id) ?? []);

  assert.deepEqual(spawn.delegatedEdits, [
    { agentId: worker.id, toolCallId: "reused-id", path: "reused-id.ts", diff: "-1 before\n+1 after" },
    { agentId: worker.id, toolCallId: "another", path: "another.ts" },
    { agentId: nested.id, toolCallId: "reused-id", path: "reused-id.ts" },
  ]);
  assert.deepEqual(send.delegatedEdits, [{ agentId: nested.id, toolCallId: "later", path: "later.ts" }]);
  assert.deepEqual(followup.delegatedEdits, [{ agentId: worker.id, toolCallId: "followed", path: "followed.ts" }]);
  assert.equal(local.delegatedEdits, undefined);
});

it("takes only real successful edit/write results with paths from the owned branch", () => {
  const spawn = dispatch("spawn", "spawn_agent", worker.id, "task");
  const timestamp = "2026-01-01T00:00:00Z";
  const entry = (id: string, message: object): SessionEntry => ({
    type: "message", id, parentId: null, timestamp, message,
  }) as SessionEntry;
  const user = (id: string) => entry(id, { role: "user", content: "task", rootToolCallId: spawn.id });
  const call = (id: string, name = "edit", path?: string) => entry(`${id}-call`, {
    role: "assistant", content: [{ type: "toolCall", id, name, arguments: { path } }],
  });
  const result = (id: string, toolName = "edit", isError = false, diff?: string) => entry(`${id}-result`, {
    role: "toolResult", toolName, toolCallId: id, isError, content: [], details: { diff },
  });
  const branch: SessionEntry[] = [
    user("inherited-input"), call("inherited", "edit", "inherited.ts"), result("inherited"),
    { type: "session_info", id: "boundary", parentId: null, timestamp, name: worker.path },
    call("before-input", "edit", "before-input.ts"), result("before-input"),
    user("owned-input"),
    call("edited", "edit", "edited.ts"), result("edited", "edit", false, "+1 edited"),
    call("written", "write", "written.ts"), result("written", "write"),
    call("missing-result", "write", "pending.ts"),
    call("failed", "edit", "failed.ts"), result("failed", "edit", true),
    call("no-path"), result("no-path"),
    call("blank-path", "edit", " "), result("blank-path"),
    call("not-an-edit", "read", "read.ts"), result("not-an-edit", "read"),
  ];
  const owned = ownedAgentTranscript(branch, worker.path);
  owned.push(output({ ...change("not-marked"), resultRecorded: undefined }));
  attachDelegatedEdits([output(spawn)], [worker], () => owned);

  assert.deepEqual(spawn.delegatedEdits, [
    { agentId: worker.id, toolCallId: "edited", path: "edited.ts", diff: "+1 edited" },
    { agentId: worker.id, toolCallId: "written", path: "written.ts" },
  ]);
});

it("matches legacy dispatches by stable ID, original prompt and root sender, permitting only a first senderless spawn", () => {
  const spawn = dispatch("spawn", "spawn_agent", worker.id, "  build\nthis  ");
  spawn.activity.body = "spawn receipt";
  const send = dispatch("send", "send_message", worker.id, "refine");
  const followup = dispatch("follow", "followup_task", nested.id, "refine");
  const failed = { ...dispatch("failed", "send_message", worker.id, "failed"), status: "error" as const };
  const pathOnly = dispatch("path", "send_message", undefined, "path only");
  pathOnly.activity.agentPath = worker.path;
  const receiptOnly = dispatch("receipt", "send_message", worker.id);
  receiptOnly.activity.body = "receipt only";
  const noSender = dispatch("unknown-sender", "send_message", worker.id, "unknown sender");
  const root = [output(spawn, send, failed, pathOnly, receiptOnly, noSender, followup)];
  attachDelegatedEdits(root, [worker, nested], id => id === worker.id ? [
    input("build\nthis"), output(change("first")),
    input("refine", "/root"), output(change("sent")),
    input("refine", "user"), output(change("user")),
    input("refine", nested.path), output(change("nested-sender")),
    input("refine!", "/root"), output(change("no-fuzzy-match")),
    input("build\nthis"), output(change("later-senderless")),
    input("failed", "/root"), output(change("failed-dispatch")),
    input("path only", "/root"), output(change("unstable-target")),
    input("receipt only", "/root"), output(change("receipt-is-not-prompt")),
    input("unknown sender"), output(change("sender-required")),
  ] : [input("refine", "/root"), output(change("followed"))]);

  assert.deepEqual(spawn.delegatedEdits, [{ agentId: worker.id, toolCallId: "first", path: "first.ts" }]);
  assert.deepEqual(send.delegatedEdits, [{ agentId: worker.id, toolCallId: "sent", path: "sent.ts" }]);
  assert.deepEqual(followup.delegatedEdits, [{ agentId: nested.id, toolCallId: "followed", path: "followed.ts" }]);
  for (const tool of [failed, pathOnly, receiptOnly, noSender]) assert.equal(tool.delegatedEdits, undefined);
});

it("does not guess when calls or inputs repeat, an ID is unmatched, or the spawn was not the first input", () => {
  const spawn = dispatch("spawn", "spawn_agent", worker.id, "start");
  const send = dispatch("send", "send_message", worker.id, "repeated call");
  const followup = dispatch("followup", "followup_task", worker.id, "repeated call");
  const repeated = dispatch("repeated", "send_message", worker.id, "repeated input");
  const claimed = dispatch("claimed", "send_message", worker.id, "already claimed");
  const foreign = dispatch("foreign", "send_message", worker.id, "different root call");
  attachDelegatedEdits([output(spawn, send, followup, repeated, claimed, foreign)], [worker], () => [
    input("direct user first", "user"), output(change("direct")),
    input("start"), output(change("late")),
    input("repeated call", "/root"), output(change("either-call")),
    input("repeated input", "/root"), output(change("input-one")),
    input("repeated input", "/root"), output(change("input-two")),
    input("already claimed", "/root", claimed.id), output(change("tagged")),
    input("already claimed", "/root"), output(change("untagged")),
    input("different root call", "/root", "unknown"), output(change("unmatched-id")),
  ]);

  assert.deepEqual(claimed.delegatedEdits, [{ agentId: worker.id, toolCallId: "tagged", path: "tagged.ts" }]);
  for (const tool of [spawn, send, followup, repeated, foreign]) assert.equal(tool.delegatedEdits, undefined);
});

it("skips reads without dispatches and isolates missing or unreadable child histories", () => {
  const reads: string[] = [];
  attachDelegatedEdits([output(change("root-edit"))], [worker], id => {
    reads.push(id);
    return [];
  });
  assert.deepEqual(reads, []);

  const spawn = dispatch("spawn", "spawn_agent", worker.id, "task");
  attachDelegatedEdits([output(spawn)], [
    { id: "root", path: "/root" }, { id: "corrupt", path: "/root/corrupt" },
    { id: "missing", path: "/root/missing" }, worker, worker,
  ], id => {
    reads.push(id);
    if (id === "corrupt") throw new Error("unreadable child session");
    return id === worker.id ? [input("task", "/root", spawn.id), output(change("kept"))] : [];
  });
  assert.deepEqual(reads, ["corrupt", "missing", worker.id]);
  assert.deepEqual(spawn.delegatedEdits, [{ agentId: worker.id, toolCallId: "kept", path: "kept.ts" }]);
});

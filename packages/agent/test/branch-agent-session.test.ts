import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it, type TestContext } from "node:test";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { CURRENT_SESSION_VERSION, SessionManager } from "@earendil-works/pi-coding-agent";
import type { StoredAgent } from "../src/agent-history.ts";
import { cloneBranchedAgentSession } from "../src/branch-agent-session.ts";
import { decidePromptAssembly, promptSealRequestEntryType, promptSnapshotEntryType } from "../src/prompt-assembly.ts";
import { compilePromptBase } from "../src/prompt-modules.ts";
import { createPromptSnapshot, promptSnapshotPath } from "../src/prompt-snapshot.ts";
import { createPersistedSession } from "../src/session-persistence.ts";

const epoch = Date.parse("2026-01-01T10:00:00.000Z");
const agentPath = "/root/worker";
const usage = { input: 3, output: 5, cacheRead: 2, cacheWrite: 1, totalTokens: 11,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };

function fixture(test: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "vela-branch-agent-"));
  test.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, "workspace");
  const source = createPersistedSession(cwd, join(dir, "source"));
  const file = source.getSessionFile()!;
  const target = join(dir, "target", "agents");
  const agent: StoredAgent = {
    id: "worker-id", parentId: "root-id", path: agentPath, name: "worker", kind: "general", depth: 1,
    task: "later task", status: "failed", steps: [{ id: "later-call", name: "edit", summary: "later path", status: "error" }],
    mutated: true, finalText: "later summary", error: "later error",
    usage: { input: 82, output: 18, cacheRead: 0, cacheWrite: 0, total: 100 }, outputSpeed: 50,
    activeMs: 100, runningSince: null, pauseRequested: false, model: { provider: "later", modelId: "later-model" },
    effectiveThinkingLevel: "high", createdAt: epoch, updatedAt: epoch + 100, sessionFile: file,
  };
  return { cwd, source, file, target, agent };
}

function reply(content: AssistantMessage["content"], stopReason: AssistantMessage["stopReason"] = "stop"): AssistantMessage {
  return { role: "assistant", content, stopReason, model: "retained-model", provider: "openai", api: "openai-completions",
    timestamp: epoch, usage };
}

it("copies the exact checkpoint ancestry, including labels and references to nested agents", test => {
  const { cwd, source, file, target, agent } = fixture(test);
  source.appendSessionInfo(agentPath);
  const prompt = source.appendMessage({ role: "user", content: "delegated task", timestamp: epoch });
  const call = { type: "toolCall" as const, id: "spawn-call", name: "spawn_agent", arguments: { task: "nested task" } };
  source.appendMessage(reply([call], "toolUse"));
  const nested = { agentId: "nested-child-id", path: `${agentPath}/nested` };
  const result = source.appendMessage({ role: "toolResult", toolName: call.name, toolCallId: call.id, content: [{ type: "text", text: "spawned" }],
    details: nested, timestamp: epoch, isError: false });
  const leaf = source.appendLabelChange(result, "checkpoint");
  const expected = source.getBranch(leaf);
  source.branch(prompt);
  const activeLeaf = source.appendMessage(reply([{ type: "text", text: "different active branch" }]));
  const original = readFileSync(file, "utf8");

  const clone = cloneBranchedAgentSession(agent, target, cwd, { leaf });
  assert.ok(clone.sessionFile);
  assert.equal(dirname(clone.sessionFile), target);
  assert.notEqual(clone.sessionFile, file);
  assert.equal(clone.id, agent.id);
  assert.equal(clone.parentId, agent.parentId);
  assert.deepEqual(clone.steps, agent.steps);
  assert.notEqual(clone.steps, agent.steps);
  const manager = SessionManager.open(clone.sessionFile, target, cwd);
  assert.equal(manager.getHeader()?.parentSession, undefined);
  assert.notEqual(manager.getSessionId(), source.getSessionId());
  assert.equal(manager.getLeafId(), leaf);
  assert.deepEqual(manager.getEntries(), expected);
  assert.equal(manager.getEntry(activeLeaf), undefined);
  assert.match(readFileSync(clone.sessionFile, "utf8"), /nested-child-id/);
  manager.appendMessage({ role: "user", content: "clone only", timestamp: epoch });
  assert.equal(readFileSync(file, "utf8"), original);
});

it("copies the retained child prompt seal by value without bringing a later seal into an earlier branch", test => {
  const { cwd, source, file, target, agent } = fixture(test);
  source.appendSessionInfo(agentPath);
  const request = source.appendCustomEntry(promptSealRequestEntryType, { reason: "child" });
  const sourceSnapshot = promptSnapshotPath(file);
  const base = compilePromptBase({ cwd, preamble: "Original child prompt", preambleSource: { kind: "builtin" }, parts: {} });
  createPromptSnapshot(sourceSnapshot, { kind: "vela-prompt-snapshot", schema: 1, role: "general", profile: "v2",
    base, createdAt: new Date(epoch + 2).toISOString() });
  const seal = source.appendCustomEntry(promptSnapshotEntryType, { sha256: base.sha256 });
  const entries = source.getEntries().map((entry, index) => ({ ...entry, timestamp: new Date(epoch + index).toISOString() }));
  writeFileSync(file, `${[source.getHeader(), ...entries].map(entry => JSON.stringify(entry)).join("\n")}\n`);
  const original = readFileSync(sourceSnapshot, "utf8");

  for (const selection of [{ leaf: seal }, { beforeTimestamp: epoch + 3 }]) {
    const clone = cloneBranchedAgentSession(agent, target, cwd, selection);
    assert.ok(clone.sessionFile);
    const clonedSnapshot = promptSnapshotPath(clone.sessionFile);
    assert.equal(readFileSync(clonedSnapshot, "utf8"), original);
    assert.equal(decidePromptAssembly(SessionManager.open(clone.sessionFile), false).mode, "modular");
    writeFileSync(clonedSnapshot, "changed clone only");
    assert.equal(readFileSync(sourceSnapshot, "utf8"), original);
  }

  for (const selection of [{ leaf: request }, { beforeTimestamp: epoch + 2 }]) {
    const clone = cloneBranchedAgentSession(agent, target, cwd, selection);
    assert.ok(clone.sessionFile);
    assert.equal(existsSync(promptSnapshotPath(clone.sessionFile)), false);
    assert.equal(decidePromptAssembly(SessionManager.open(clone.sessionFile), false).mode, "seal");
  }
});

it("writes a fresh header for both a header-only source and an explicit empty checkpoint", test => {
  const { cwd, source, target, agent } = fixture(test);
  const headerOnly = cloneBranchedAgentSession(agent, target, cwd);
  assert.ok(headerOnly.sessionFile && existsSync(headerOnly.sessionFile));
  assert.equal(SessionManager.open(headerOnly.sessionFile).getLeafId(), null);
  source.appendSessionInfo(agentPath);
  source.appendMessage({ role: "user", content: "not at this checkpoint", timestamp: epoch });
  const emptyCheckpoint = cloneBranchedAgentSession(agent, target, cwd, { leaf: null });
  assert.ok(emptyCheckpoint.sessionFile && existsSync(emptyCheckpoint.sessionFile));
  assert.notEqual(emptyCheckpoint.sessionFile, headerOnly.sessionFile);
  assert.deepEqual(SessionManager.open(emptyCheckpoint.sessionFile).getEntries(), []);
});

it("persists the current ancestry even when there is no assistant response", test => {
  const { cwd, source, target, agent } = fixture(test);
  source.appendSessionInfo(agentPath);
  const leaf = source.appendMessage({ role: "user", content: "unanswered task", timestamp: epoch });
  const clone = cloneBranchedAgentSession(agent, target, cwd);
  assert.ok(clone.sessionFile && existsSync(clone.sessionFile));
  const manager = SessionManager.open(clone.sessionFile);
  assert.equal(manager.getLeafId(), leaf);
  assert.deepEqual(manager.getEntries(), source.getBranch());
});

it("reconstructs task, result, steps and usage before an exclusive cutoff", test => {
  const { cwd, source, file, target, agent } = fixture(test);
  source.appendMessage({ role: "user", content: "inherited task", timestamp: epoch });
  source.appendSessionInfo(agentPath);
  source.appendMessage({ role: "user", content: "retained\n task", timestamp: epoch });
  source.appendMessage(reply([{ type: "toolCall", id: "read-call", name: "read", arguments: { path: "notes.txt" } }], "toolUse"));
  source.appendMessage({ role: "toolResult", toolName: "read", toolCallId: "read-call", content: [{ type: "text", text: "read successfully" }],
    timestamp: epoch, isError: false });
  const leaf = source.appendMessage(reply([{ type: "text", text: "retained summary" }]));
  const boundary = source.appendMessage({ role: "user", content: agent.task, timestamp: epoch });
  const later = source.appendMessage(reply([{ type: "text", text: agent.finalText! }]));
  const entries = source.getEntries().map((entry, index) => ({
    ...entry, timestamp: new Date(entry.id === later ? epoch - 1 : epoch + index).toISOString(),
  }));
  writeFileSync(file, [source.getHeader(), ...entries].map(entry => JSON.stringify(entry)).join("\n") + "\n");
  const cutoff = Date.parse(entries.find(entry => entry.id === boundary)!.timestamp);

  const clone = cloneBranchedAgentSession(agent, target, cwd, { beforeTimestamp: cutoff });
  assert.ok(clone.sessionFile);
  const manager = SessionManager.open(clone.sessionFile);
  assert.equal(manager.getLeafId(), leaf);
  assert.deepEqual(manager.getEntries(), entries.slice(0, -2));
  assert.equal(clone.task, "retained task");
  assert.equal(clone.status, "completed");
  assert.equal(clone.finalText, "retained summary");
  assert.deepEqual(clone.steps, [{ id: "read-call", name: "read", summary: "notes.txt", status: "done" }]);
  assert.deepEqual(clone.usage, { input: 6, output: 10, cacheRead: 4, cacheWrite: 2, total: 22 });
  assert.deepEqual(clone.model, { provider: "openai", modelId: "retained-model" });
  assert.equal(clone.updatedAt, cutoff - 1);
  assert.equal(clone.error, null);
  assert.equal(clone.activeMs, 0);
  assert.equal(clone.outputSpeed, undefined);
  assert.equal(clone.effectiveThinkingLevel, undefined);
  assert.equal(clone.mutated, false);
  assert.doesNotMatch(JSON.stringify(clone), /later /);
});

it("does not infer a result from inherited context or a previous task when the retained task is unfinished", test => {
  const { cwd, source, target, agent } = fixture(test);
  source.appendMessage({ role: "user", content: "inherited task", timestamp: epoch });
  source.appendMessage(reply([{ type: "text", text: "inherited answer" }]));
  source.appendSessionInfo(agentPath);
  source.appendMessage({ role: "user", content: "first task", timestamp: epoch });
  source.appendMessage(reply([{ type: "text", text: "first answer" }]));
  source.appendMessage({ role: "user", content: "unfinished task", timestamp: epoch });
  source.appendMessage(reply([{ type: "text", text: "I will use a tool" },
    { type: "toolCall", id: "unrun", name: "edit", arguments: { path: "notes.txt" } }], "toolUse"));
  const now = Date.now();
  const clone = cloneBranchedAgentSession({ ...agent, updatedAt: now + 20_000 }, target, cwd, { beforeTimestamp: now + 10_000 });
  assert.ok(clone.sessionFile);
  assert.equal(clone.task, "unfinished task");
  assert.equal(clone.status, "aborted");
  assert.equal(clone.finalText, null);
  assert.equal(clone.error, null);
  assert.deepEqual(clone.steps, []);
  assert.equal(clone.mutated, false);
});

it("does not write to missing, empty or corrupt files, or substitute a different leaf", test => {
  const { cwd, source, file, target, agent } = fixture(test);
  source.appendSessionInfo(agentPath);
  const staleLeaf = cloneBranchedAgentSession(agent, target, cwd, { leaf: "missing-leaf" });
  assert.deepEqual(staleLeaf, { ...agent, sessionFile: null, historyIncomplete: true });
  const missing = join(dirname(file), "missing.jsonl");
  assert.deepEqual(cloneBranchedAgentSession({ ...agent, sessionFile: missing }, target, cwd), staleLeaf);
  assert.equal(existsSync(missing), false);
  for (const content of ["", "not a Pi session", `${JSON.stringify(source.getHeader())}\ntruncated entry`]) {
    writeFileSync(file, content);
    assert.deepEqual(cloneBranchedAgentSession(agent, target, cwd), staleLeaf);
    assert.equal(readFileSync(file, "utf8"), content);
  }
  const historical = cloneBranchedAgentSession(agent, target, cwd, { beforeTimestamp: epoch + 1 });
  assert.equal(historical.historyIncomplete, true);
  assert.equal(historical.sessionFile, null);
  assert.doesNotMatch(JSON.stringify(historical), /later/);
  assert.equal(existsSync(target), false);
});

it("reports a destination write failure without modifying the source", test => {
  const { cwd, file, agent } = fixture(test);
  const blockedDir = join(dirname(file), "not-a-directory");
  writeFileSync(blockedDir, "existing file");
  const original = readFileSync(file, "utf8");
  assert.throws(() => cloneBranchedAgentSession(agent, blockedDir, cwd), { code: "ENOTDIR" });
  assert.equal(readFileSync(file, "utf8"), original);
  assert.equal(readFileSync(blockedDir, "utf8"), "existing file");
});

it("migrates old Pi entries in memory without rewriting the source", test => {
  const { cwd, source, file, target, agent } = fixture(test);
  const leaf = source.appendSessionInfo(agentPath);
  const previousVersion = `${[{ ...source.getHeader(), version: 2 }, ...source.getEntries()].map(entry => JSON.stringify(entry)).join("\n")}\n`;
  writeFileSync(file, previousVersion);
  const clone = cloneBranchedAgentSession(agent, target, cwd, { leaf });
  assert.ok(clone.sessionFile);
  const manager = SessionManager.open(clone.sessionFile);
  assert.equal(manager.getHeader()?.version, CURRENT_SESSION_VERSION);
  assert.equal(manager.getLeafId(), leaf);
  assert.equal(readFileSync(file, "utf8"), previousVersion);
});

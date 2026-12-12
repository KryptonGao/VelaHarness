import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { CURRENT_SESSION_VERSION, SessionManager, type FileEntry, type SessionEntry } from "@earendil-works/pi-coding-agent";
import { emptyAgentUsage, type AgentUsage, type ToolStep } from "@vela/shared";
import { lastAssistantModel, type StoredAgent } from "./agent-history";
import { userMessageText } from "./context-usage";
import { promptSnapshotEntryType } from "./prompt-assembly";
import { copyPromptSnapshot, promptSnapshotPath, readPromptSnapshot } from "./prompt-snapshot";
import { clipText, lastAssistantText, stepSummary } from "./subagent";
import { toolResultIsError } from "./tool-activity";

export type BranchAgentSessionSelection =
  | { leaf: string | null; beforeTimestamp?: never }
  | { beforeTimestamp: number; leaf?: never };

/** A checkpoint supplies both its StoredAgent and exact leaf (null means an empty chain).
 * Without a checkpoint, beforeTimestamp is an exclusive epoch-ms cutoff on the active ancestry.
 * With neither, copy the active ancestry as-is. Agent IDs and parent IDs are left to the caller. */
export function cloneBranchedAgentSession(
  agent: StoredAgent,
  targetSessionDir: string,
  cwd: string,
  selection?: BranchAgentSessionSelection,
): StoredAgent {
  const { sessionFile: sourceFile, ...metadata } = structuredClone(agent);
  const selected = sourceFile ? selectEntries(sourceFile, cwd, selection) : null;
  const before = selection?.beforeTimestamp;
  const needsHistoricalState = before !== undefined && (selected?.excludedByTime
    || !Number.isFinite(agent.updatedAt) || agent.updatedAt <= 0 || !(agent.updatedAt < before) || !Number.isFinite(before));
  const clone: StoredAgent = {
    ...metadata,
    ...(needsHistoricalState && retainedState(agent, selected?.branch ?? [])),
    sessionFile: null,
  };
  if (!sourceFile || !selected) return { ...clone, historyIncomplete: true };
  const destination = SessionManager.create(cwd, targetSessionDir);
  const file = destination.getSessionFile();
  const header = destination.getHeader();
  if (!file || !header) throw new Error("无法创建分支会话");
  const jsonl = [header, ...selected.branch].map(entry => JSON.stringify(entry)).join("\n");
  if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${jsonl}\n`, { flag: "wx", mode: 0o600 });
  if (shouldCopyPromptSnapshot(sourceFile, selected, selection)) copyPromptSnapshot(sourceFile, file);
  return { ...clone, sessionFile: file };
}

interface SelectedEntries {
  branch: SessionEntry[];
  excludedByTime: boolean;
  sourceHasPromptSeal: boolean;
}

function isPromptSeal(entry: SessionEntry): boolean {
  return entry.type === "custom" && entry.customType === promptSnapshotEntryType;
}

function shouldCopyPromptSnapshot(sourceFile: string, selected: SelectedEntries, selection?: BranchAgentSessionSelection): boolean {
  if (selection?.leaf === null) return false;
  if (!selection || selected.branch.some(isPromptSeal)) return true;
  if (selected.sourceHasPromptSeal) return false;
  if (selection.beforeTimestamp === undefined) return true;
  const read = readPromptSnapshot(promptSnapshotPath(sourceFile));
  return read.status === "ok" && Date.parse(read.snapshot.createdAt) < selection.beforeTimestamp;
}

/** Read and migrate in memory: opening a legacy or empty file with Pi can rewrite it in place. */
function selectEntries(file: string, cwd: string, selection?: BranchAgentSessionSelection): SelectedEntries | null {
  try {
    if (!statSync(file).isFile()) return null;
    const entries: FileEntry[] = readFileSync(file, "utf8").split("\n")
      .filter(line => line.trim()).map(line => JSON.parse(line));
    const header = entries[0];
    if (header?.type !== "session" || typeof header.id !== "string" || !header.id
      || (header.version !== undefined && (!Number.isInteger(header.version) || header.version < 1 || header.version > CURRENT_SESSION_VERSION))) return null;

    const manager = SessionManager.inMemory(cwd, undefined, entries);
    const all = manager.getEntries();
    const seen = new Set<string>();
    for (const entry of all) {
      if (typeof entry.type !== "string" || typeof entry.id !== "string" || !entry.id || seen.has(entry.id)
        || (entry.parentId !== null && !seen.has(entry.parentId))) return null;
      if (entry.type === "message") {
        const message = entry.message;
        if (typeof message?.role !== "string") return null;
        if ((message.role === "user" || message.role === "assistant" || message.role === "toolResult")
          && Array.isArray(message.content) && message.content.some(part => typeof part?.type !== "string"
            || (part.type === "text" && typeof part.text !== "string"))) return null;
      }
      seen.add(entry.id);
    }
    if (entries.length !== all.length + 1) return null;

    const leaf = selection?.leaf;
    const sourceHasPromptSeal = all.some(isPromptSeal);
    if (leaf === null) return { branch: [], excludedByTime: false, sourceHasPromptSeal };
    if (leaf !== undefined && !seen.has(leaf)) return null;
    const branch = manager.getBranch(leaf);
    const before = selection?.beforeTimestamp;
    if (before === undefined) return { branch, excludedByTime: false, sourceHasPromptSeal };
    const outsideCutoff = (entry: SessionEntry) => typeof entry.timestamp !== "string"
      || !(Date.parse(entry.timestamp) < before) || !Number.isFinite(before);
    const end = branch.findIndex(outsideCutoff);
    return { branch: end < 0 ? branch : branch.slice(0, end), excludedByTime: end >= 0 || all.some(outsideCutoff), sourceHasPromptSeal };
  } catch {
    return null;
  }
}

/** Reconstruct only state evidenced by the retained log, not today's task metadata.
 * The session name marks where the child's own messages begin after inherited context. */
function retainedState(agent: StoredAgent, branch: readonly SessionEntry[]): Partial<StoredAgent> {
  const owner = branch.findIndex(entry => entry.type === "session_info" && entry.name === agent.path);
  const messages = owner < 0 ? [] : branch.slice(owner + 1).flatMap(entry => entry.type === "message" ? [entry.message] : []);
  let lastUser = -1;
  const summaries = new Map<string, string>();
  const steps = new Map<string, ToolStep>();
  let mutated = false;
  for (const [index, message] of messages.entries()) {
    if (message.role === "user") lastUser = index;
    if (message.role === "assistant" && Array.isArray(message.content)) {
      for (const part of message.content) {
        if (part.type === "toolCall") summaries.set(part.id, stepSummary(part.name, part.arguments));
      }
    }
    if (message.role === "toolResult") {
      const name = message.toolName;
      steps.set(message.toolCallId, {
        id: message.toolCallId, name, summary: summaries.get(message.toolCallId) ?? name,
        status: toolResultIsError(name, message, message.isError) ? "error" : "done",
      });
      mutated ||= ["bash", "edit", "write", "browser_repl"].includes(name);
    }
  }
  const taskMessage = messages[lastUser];
  const task = taskMessage?.role === "user" && (typeof taskMessage.content === "string" || Array.isArray(taskMessage.content))
    ? clipText(userMessageText(taskMessage).replace(/\s+/g, " ").trim(), 160).text : "";
  const response = lastUser < 0 ? undefined : messages.slice(lastUser + 1).findLast(message => message.role === "assistant");
  const status = response?.stopReason === "error" ? "failed"
    : response?.stopReason === "stop" && Array.isArray(response.content) && !response.content.some(part => part.type === "toolCall") ? "completed"
    : "aborted";
  const modelEntry = branch.findLast(entry => entry.type === "model_change");
  const lastEntryTime = Date.parse(branch.at(-1)?.timestamp ?? "");
  return {
    task, steps: [...steps.values()], mutated, status,
    finalText: status === "completed" && response ? lastAssistantText([response]) || null : null,
    error: status === "failed" && typeof response?.errorMessage === "string" ? response.errorMessage.trim() || null : null,
    usage: retainedUsage(branch),
    outputSpeed: undefined, activeMs: 0, runningSince: null, pauseRequested: false,
    model: lastAssistantModel(messages) ?? (modelEntry ? { provider: modelEntry.provider, modelId: modelEntry.modelId } : null),
    effectiveThinkingLevel: undefined,
    updatedAt: Number.isFinite(lastEntryTime) ? Math.max(agent.createdAt, lastEntryTime) : agent.createdAt,
  };
}

/** Match Pi's session stats but only over the entries written to this clone. */
function retainedUsage(branch: readonly SessionEntry[]): AgentUsage {
  const usage = { ...emptyAgentUsage };
  for (const entry of branch) {
    const recorded = entry.type === "usage" || entry.type === "compaction" || entry.type === "branch_summary" ? entry.usage
      : entry.type === "message" && (entry.message.role === "assistant" || entry.message.role === "toolResult") ? entry.message.usage
      : undefined;
    for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) {
      const count = recorded?.[key];
      if (typeof count !== "number" || !Number.isFinite(count) || count < 0) continue;
      usage[key] += count;
      usage.total += count;
    }
  }
  return usage;
}

import type { ToolActivity, ToolTrace } from "@vela/shared";
import type { UiMessage } from "../hooks/useSession";

export interface TurnFileChange {
  path: string;
  added: number;
  removed: number;
  diffs: string[];
  /** 对应 diffs 的真实工具 ID，用于验收定位。 */
  diffToolIds?: string[];
  /** 工作区同一文件的索引与未暂存差异。 */
  diffScopes?: ("index" | "worktree")[];
  /** diffs 的格式;默认是工具保存的带行号记录,工作区 Git 变更用 unified。 */
  format?: "tool" | "unified";
}

export interface TurnChanges {
  files: TurnFileChange[];
  added: number;
  removed: number;
}

export interface TurnReviewRequest {
  /** Live reviews use the stable turn ID until the final assistant message is known. */
  live?: boolean;
  /** A saved tool call identifies the same child turn across stream and history message IDs. */
  subagent?: { agentId: string; toolId: string };
  turnId: string;
  changes: TurnChanges;
}

function displayPath(path: string, workspaceRoot: string | null): string {
  const normalized = path.trim().replaceAll("\\", "/").replace(/^\.\//, "");
  const root = workspaceRoot?.replaceAll("\\", "/").replace(/\/+$/, "");
  return root && normalized.startsWith(`${root}/`) ? normalized.slice(root.length + 1) : normalized;
}

function diffLines(diff: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (/^\+(?!\+\+)\s*\d+ /.test(line)) added += 1;
    else if (/^-(?!--)\s*\d+ /.test(line)) removed += 1;
  }
  return { added, removed };
}

export function isCompletedFileEdit(tool: ToolTrace & { resultRecorded?: boolean }): boolean {
  return tool.resultRecorded !== false && tool.status === "done" && (tool.name === "edit" || tool.name === "write");
}

type FileEdit = Pick<ToolActivity, "path" | "diff">;

function completedEdits(tools: readonly ToolTrace[]): FileEdit[] {
  const edits: FileEdit[] = [];
  for (const tool of tools) {
    if (isCompletedFileEdit(tool) && tool.activity?.path) edits.push(tool.activity);
    if (tool.delegatedEdits) for (const edit of tool.delegatedEdits) edits.push(edit);
  }
  return edits;
}

export function summarizeTurnChanges(tools: ToolTrace[], workspaceRoot: string | null): TurnChanges | null {
  return summarizeEdits(completedEdits(tools), workspaceRoot);
}

function summarizeEdits(edits: FileEdit[], workspaceRoot: string | null): TurnChanges | null {
  const files = new Map<string, TurnFileChange>();
  for (const edit of edits) {
    const path = edit.path && displayPath(edit.path, workspaceRoot);
    if (!path) continue;
    const file = files.get(path) ?? { path, added: 0, removed: 0, diffs: [] };
    const diff = edit.diff;
    if (diff) {
      const stat = diffLines(diff);
      file.added += stat.added;
      file.removed += stat.removed;
      file.diffs.push(diff);
    }
    files.set(path, file);
  }
  if (files.size === 0) return null;
  const values = [...files.values()];
  return {
    files: values,
    added: values.reduce((sum, file) => sum + file.added, 0),
    removed: values.reduce((sum, file) => sum + file.removed, 0),
  };
}

/** Text deltas and tool previews should not reparse saved diffs or refresh an open review. */
export function createLiveChangesSelector() {
  let previous: FileEdit[] = [];
  let root: string | null = null;
  let changes: TurnChanges | null = null;
  return (assistants: readonly Pick<UiMessage, "tools">[], workspaceRoot: string | null) => {
    const edits = assistants.flatMap(message => completedEdits(message.tools));
    if (root !== workspaceRoot || edits.length !== previous.length || edits.some((edit, i) => edit !== previous[i])) {
      previous = edits;
      root = workspaceRoot;
      changes = summarizeEdits(edits, root);
    }
    return changes;
  };
}

interface ChangeTurn { assistants: UiMessage[] }

/** Keep stopped segments pending until the next uninterrupted reply, even if that reply made no edits. */
export function createTurnCardSelector(root: string | null) {
  const cache = new WeakMap<ChangeTurn, { segments: ChangeTurn[]; changes: TurnChanges | null }>();
  return <T extends ChangeTurn>(turns: T[], streaming: boolean) => {
    const cards = new Map<string, TurnChanges>();
    let segments: T[] = [];
    const finalByTurn = new Map<ChangeTurn, string>();
    for (const turn of turns) {
      const last = turn.assistants.at(-1);
      if (!last) continue;
      segments.push(turn);
      if (last.turnStopped || (streaming && turn === turns.at(-1))) continue;
      const old = cache.get(turn);
      let latest: TurnChanges | null;
      if (old && old.segments.length === segments.length && segments.every((part, i) => old.segments[i] === part)) {
        latest = old.changes;
      } else {
        latest = summarizeTurnChanges(segments.flatMap(part => part.assistants.flatMap(message => message.tools)), root);
        cache.set(turn, { segments, changes: latest });
      }
      if (latest) {
        cards.set(last.id, latest);
        for (const segment of segments) finalByTurn.set(segment, last.id);
      }
      segments = [];
    }
    return { cards, finalByTurn, pending: segments };
  };
}

export function changesByFinalMessage(messages: UiMessage[], streaming: boolean, root: string | null) {
  const turns: ChangeTurn[] = [];
  for (const message of messages) {
    if (message.role === "user" || !turns.length) turns.push({ assistants: [] });
    if (message.role === "assistant") turns.at(-1)!.assistants.push(message);
  }
  return createTurnCardSelector(root)(turns, streaming).cards;
}

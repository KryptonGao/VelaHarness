import { closeSync, copyFileSync, existsSync, fsyncSync, linkSync, openSync, readFileSync, unlinkSync, writeSync, constants } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import type { SystemPromptProfile } from "@vela/shared";
import { validatePromptBase, type CompiledPromptBase } from "./prompt-modules";

/**
 * The sealed base of one Pi session, stored next to its JSONL so it shares the transcript's
 * lifecycle. It holds the exact bytes; nothing is ever rebuilt from hashes or newer templates.
 */

export const promptSnapshotKind = "vela-prompt-snapshot";
export const promptSnapshotSchema = 1;

export type PromptRole = "root" | "resident" | "general" | "explore";

export interface PromptSnapshot {
  kind: typeof promptSnapshotKind;
  schema: typeof promptSnapshotSchema;
  role: PromptRole;
  profile: SystemPromptProfile;
  /** Informational only; never rendered into the prompt. */
  createdAt: string;
  base: CompiledPromptBase;
}

export type PromptSnapshotRead =
  | { status: "missing" }
  | { status: "ok"; snapshot: PromptSnapshot }
  | { status: "invalid"; reason: string };

export function promptSnapshotPath(sessionFile: string): string {
  return sessionFile.replace(/\.jsonl$/, "") + ".prompt.json";
}

function parse(raw: string): PromptSnapshotRead {
  let value: Partial<PromptSnapshot>;
  try { value = JSON.parse(raw); } catch { return { status: "invalid", reason: "not valid JSON" }; }
  if (value?.kind !== promptSnapshotKind) return { status: "invalid", reason: "not a prompt snapshot" };
  if (value.schema !== promptSnapshotSchema) return { status: "invalid", reason: `unsupported schema ${String(value.schema)}` };
  if (!validatePromptBase(value.base)) return { status: "invalid", reason: "digest or structure check failed" };
  return { status: "ok", snapshot: value as PromptSnapshot };
}

export function readPromptSnapshot(path: string): PromptSnapshotRead {
  let raw: string;
  try { raw = readFileSync(path, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "missing" };
    return { status: "invalid", reason: (error as Error).message };
  }
  return parse(raw);
}

function fsyncDirectory(path: string): void {
  try {
    const fd = openSync(dirname(path), constants.O_RDONLY);
    try { fsyncSync(fd); } finally { closeSync(fd); }
  } catch { /* Directory fsync is unavailable on some file systems; the file itself is synced. */ }
}

/**
 * Durable create-if-absent. The snapshot is written and synced under a unique name, then hard-linked
 * into place: link fails when the target exists, so concurrent creators (Desktop and a headless
 * runner on the same session) agree on one winner. The winner's snapshot is returned.
 */
export function createPromptSnapshot(path: string, snapshot: PromptSnapshot): PromptSnapshot {
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  const fd = openSync(temporary, "wx", 0o600);
  try {
    writeSync(fd, `${JSON.stringify(snapshot, null, 2)}\n`);
    fsyncSync(fd);
  } finally { closeSync(fd); }
  try {
    linkSync(temporary, path);
    fsyncDirectory(path);
    return snapshot;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const existing = readPromptSnapshot(path);
    if (existing.status !== "ok") throw new Error(`An existing prompt snapshot is unreadable: ${existing.status === "invalid" ? existing.reason : "missing"}`);
    return existing.snapshot;
  } finally {
    try { unlinkSync(temporary); } catch { /* already gone */ }
  }
}

/** A history branch keeps its source's base by value. Returns false when the source has none. */
export function copyPromptSnapshot(fromSessionFile: string, toSessionFile: string): boolean {
  const from = promptSnapshotPath(fromSessionFile);
  if (!existsSync(from)) return false;
  const to = promptSnapshotPath(toSessionFile);
  copyFileSync(from, to, constants.COPYFILE_EXCL);
  fsyncDirectory(to);
  return true;
}

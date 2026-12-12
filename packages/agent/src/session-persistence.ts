import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { ModelRef } from "@vela/shared";
import { existsSync, mkdirSync, writeFileSync, openSync, fsyncSync, closeSync } from "node:fs";
import { dirname } from "node:path";

export const sentModelEntryType = "vela_sent_model";

/** Read only the active branch, ignoring picker changes made after the last send. */
export function lastSentModel(manager: SessionManager): ModelRef | undefined {
  const branch = manager.getBranch();
  let response: ModelRef | undefined;
  let sawUser = false;
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type === "message") {
      const message = entry.message;
      if (message.role === "assistant" && message.provider && message.model) {
        response ??= { provider: message.provider, modelId: message.model };
        if (sawUser) return response;
      }
      if (message.role === "user" && !sawUser) {
        sawUser = true;
        const marker = branch[i - 1];
        if (marker?.type === "custom" && marker.customType === sentModelEntryType) {
          const ref = marker.data as Partial<ModelRef> | null;
          if (typeof ref?.provider === "string" && ref.provider && typeof ref.modelId === "string" && ref.modelId) {
            return { provider: ref.provider, modelId: ref.modelId };
          }
        }
        // Older chats have no send marker. Prefer the reply over later unsent changes.
        if (response) return response;
      }
    } else if (sawUser && entry.type === "model_change") {
      // A send interrupted before its reply still has Pi's selected model.
      return { provider: entry.provider, modelId: entry.modelId };
    }
  }
  return response;
}

/**
 * Pi defers creating the directory and JSONL file until the first message.
 * Write and reopen the header now so Vela can restore even an empty conversation.
 */
export function createPersistedSession(cwd: string, sessionDir: string, reservedId?: string): SessionManager {
  const manager = SessionManager.create(cwd, sessionDir, reservedId ? { id: reservedId } : undefined);
  const file = manager.getSessionFile();
  const header = manager.getHeader();
  if (!file || !header) return manager;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(header)}\n`, { flag: "wx" });
  } catch {
    // 并发创建或磁盘不可写:文件已存在就按已有内容打开,否则退回 Pi 的懒创建。
    if (reservedId) throw new Error("无法持久化配方对话");
    if (!existsSync(file)) return manager;
  }
  if (reservedId) {
    const descriptor = openSync(file, "r");
    try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
  }
  return SessionManager.open(file, sessionDir, cwd);
}

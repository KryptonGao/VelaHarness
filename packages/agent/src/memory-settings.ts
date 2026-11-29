import { readFileSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

/** Profile 内持久化的 Agent 记忆总开关；不读写任何记忆正文。 */
export class MemorySettings {
  enabled = true;
  private readonly path: string;
  private writeGate: Promise<void> = Promise.resolve();

  constructor(private readonly agentDir: string) {
    this.path = join(agentDir, "memory-settings.json");
    try {
      const value = JSON.parse(readFileSync(this.path, "utf8"));
      // 损坏或无效的已有设置不应意外重新启用记忆。
      this.enabled = value?.enabled === true;
    } catch (error) {
      this.enabled = (error as NodeJS.ErrnoException).code === "ENOENT";
    }
  }

  setEnabled(enabled: boolean): Promise<void> {
    if (typeof enabled !== "boolean") return Promise.reject(new Error("记忆开关必须是布尔值"));
    const save = async () => {
      await mkdir(this.agentDir, { recursive: true });
      const temporary = `${this.path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, `${JSON.stringify({ enabled })}\n`, { mode: 0o600, flag: "wx" });
        await rename(temporary, this.path);
        this.enabled = enabled;
      } finally {
        await rm(temporary, { force: true });
      }
    };
    const pending = this.writeGate.then(save, save);
    this.writeGate = pending.catch(() => undefined);
    return pending;
  }
}

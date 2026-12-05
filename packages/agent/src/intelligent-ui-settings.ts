import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { defaultUiPreference, isRunningSummaryMode, isUiPreference, type IntelligentUiState, type RunningSummaryMode, type UiPreference } from "@vela/shared";

/** Profile-owned UI settings used by the runtime before a renderer opens. */
export class IntelligentUiSettings {
  preference: UiPreference = defaultUiPreference;
  microApps = true;
  runningSummaryMode: RunningSummaryMode = "off";
  private readonly path: string;

  constructor(private readonly agentDir: string) {
    this.path = join(agentDir, "intelligent-ui-settings.json");
    try {
      const value = JSON.parse(readFileSync(this.path, "utf8"));
      // 损坏或未知的值回到默认，而不是静默打开更激进的模式。
      if (isUiPreference(value?.preference)) this.preference = value.preference;
      if (isRunningSummaryMode(value?.runningSummaryMode)) this.runningSummaryMode = value.runningSummaryMode;
      else if (value?.runningSummaryMode === undefined && value?.forceGptGrouping === true) this.runningSummaryMode = "forced";
      this.microApps = value !== null && typeof value === "object" && !Array.isArray(value)
        && (value.microApps === undefined || value.microApps === true);
    } catch (error) {
      // New profiles use the default; unreadable or corrupt settings must not start code.
      this.microApps = (error as NodeJS.ErrnoException).code === "ENOENT";
    }
  }

  get state(): IntelligentUiState {
    return { preference: this.preference, microApps: this.microApps };
  }

  setPreference(preference: UiPreference): void {
    if (!isUiPreference(preference)) throw new Error("Intelligent UI 偏好无效");
    this.write({ preference, microApps: this.microApps });
    this.preference = preference;
  }

  setMicroApps(enabled: boolean): void {
    if (typeof enabled !== "boolean") throw new Error("微应用开关无效");
    this.write({ preference: this.preference, microApps: enabled });
    this.microApps = enabled;
  }

  setRunningSummaryMode(mode: RunningSummaryMode): RunningSummaryMode {
    if (!isRunningSummaryMode(mode)) throw new Error("GPT 实时分组模式无效");
    if (mode !== this.runningSummaryMode) {
      this.write(this.state, mode);
      this.runningSummaryMode = mode;
    }
    return this.runningSummaryMode;
  }

  private write(state: IntelligentUiState, runningSummaryMode = this.runningSummaryMode): void {
    mkdirSync(this.agentDir, { recursive: true });
    const temporary = `${this.path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, `${JSON.stringify({ ...state, runningSummaryMode })}\n`, { mode: 0o600, flag: "wx" });
      renameSync(temporary, this.path);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}

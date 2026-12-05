export const runningSummaryToolName = "update_running_summary";
export const runningSummaryTitleLimit = 80;

export type RunningSummaryMode = "off" | "smart" | "forced";

export function isRunningSummaryMode(value: unknown): value is RunningSummaryMode {
  return value === "off" || value === "smart" || value === "forced";
}

export interface RunningSummary {
  inProgress: string;
  completed: string;
}

/** Position among the real tool calls in the originating assistant message. */
export interface RunningSummaryMarker {
  id: string;
  toolIndex: number;
  summary: RunningSummary | null;
}

/** Exclusive offset in visible message.text and the immediately preceding SDK tool call. */
export interface AssistantTextPosition {
  afterCallId?: string;
  end: number;
}

export function supportsRunningSummary(model?: string, modelName?: string): boolean {
  return /gpt/i.test(model ?? "") || /gpt/i.test(modelName ?? "");
}

export function parseRunningSummary(value: unknown): RunningSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const fields = value as Record<string, unknown>;
  if (Object.keys(fields).some(key => key !== "inProgress" && key !== "completed")) return null;
  const title = (text: unknown): string | undefined => {
    if (typeof text !== "string" || /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(text)) return;
    const trimmed = text.trim();
    return trimmed.length > 0 && [...trimmed].length <= runningSummaryTitleLimit ? trimmed : undefined;
  };
  const inProgress = title(fields.inProgress);
  const completed = title(fields.completed);
  return inProgress && completed ? { inProgress, completed } : null;
}

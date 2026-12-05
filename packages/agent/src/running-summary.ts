import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { defineTool, type AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { parseRunningSummary, runningSummaryTitleLimit, runningSummaryToolName, supportsRunningSummary, type AssistantTextPosition, type RunningSummaryMarker } from "@vela/shared";
import { Type } from "typebox";
import { createPlanStreamParser, normalizeTranscriptProse } from "./plan";

export const runningSummaryUnavailableReason = "Running summaries are unavailable for this request.";

export function createRunningSummaryTool(enabled: () => boolean) {
  return defineTool({
    name: runningSummaryToolName,
    label: "Running summary",
    description: "Label a new multi-step objective in the user's language. Call once before its first real tool call, preferably first in the same batch. Keep the same group while working toward that objective. Skip single ordinary calls. Supply short present and past tense titles describing just that work. Do not predict outcomes or claim actions you have not verified.",
    parameters: Type.Object({
      inProgress: Type.String({ minLength: 1, maxLength: runningSummaryTitleLimit }),
      completed: Type.String({ minLength: 1, maxLength: runningSummaryTitleLimit }),
    }, { additionalProperties: false }),
    async execute(id, _args, _signal, _update, ctx) {
      const assistant = ctx.sessionManager.getBranch().findLast(entry => entry.type === "message" && entry.message.role === "assistant" &&
        entry.message.content.some(part => part.type === "toolCall" && part.name === runningSummaryToolName && part.id === id));
      if (!enabled() || assistant?.type !== "message" || assistant.message.role !== "assistant" ||
          !supportsRunningSummary(assistant.message.model, savedModelName(assistant.message)) || unavailableRunningSummary(assistant.message)) {
        throw new Error(runningSummaryUnavailableReason);
      }
      // Pi validates a clone of the arguments and may coerce scalar fields to strings.
      const call = assistant.message.content.find(part => part.type === "toolCall" && part.name === runningSummaryToolName && part.id === id);
      const runningSummary = call?.type === "toolCall" && !call.argumentsError ? parseRunningSummary(call.arguments) : null;
      if (!runningSummary) throw new Error("Both running summary titles must be short, nonempty, single-line labels.");
      return { content: [{ type: "text", text: "Recorded." }], details: { runningSummary } };
    },
  });
}

export function resultRunningSummary(result: unknown, isError: boolean) {
  const details = (result as { details?: { runningSummary?: unknown } } | null)?.details;
  return isError ? null : parseRunningSummary(details?.runningSummary);
}

export function savedModelName(message: AgentMessage): string | undefined {
  return "modelName" in message && typeof message.modelName === "string" ? message.modelName : undefined;
}

export function unavailableRunningSummary(message: AgentMessage): boolean {
  return "runningSummaryUnavailable" in message && message.runningSummaryUnavailable === true;
}

/** Ignore an unsolicited tool emitted from a request that never offered the experimental feature. */
export function suppressRunningSummaries(message: AgentMessage): void {
  if (message.role === "assistant" && message.content.some(part => part.type === "toolCall" && part.name === runningSummaryToolName)) {
    Object.assign(message, { runningSummaryUnavailable: true });
  }
}

export function hiddenRunningSummary(message: AgentMessage, callId: string): boolean {
  return unavailableRunningSummary(message) || ("runningSummaryDuplicates" in message &&
    Array.isArray(message.runningSummaryDuplicates) && message.runningSummaryDuplicates.includes(callId));
}

/** After an unsuccessful correction, close the previous stage at this call. The
 * boundary is UI metadata on the assistant message, without a provider tool result. */
export function runningSummaryFallbackAt(message: Extract<AgentMessage, { role: "assistant" }>, index: number, callId: string): RunningSummaryMarker | undefined {
  if (!("runningSummaryFallbacks" in message) || !Array.isArray(message.runningSummaryFallbacks)
    || !message.runningSummaryFallbacks.includes(index) || !supportsRunningSummary(message.model, savedModelName(message))) return;
  return { id: `fallback:${message.timestamp}:${callId}`, toolIndex: index, summary: null };
}

/** The legacy transcript stores a single text string. Preserve its boundaries around
 * real and metadata calls, accounting for plan removal and history's text normalization. */
export function assistantTextPositions(message: Extract<AgentMessage, { role: "assistant" }>, format: "history" | "main" | "child",
  refusedMarkers?: ReadonlySet<string>): { textPositions?: AssistantTextPosition[] } {
  if (!supportsRunningSummary(message.model, savedModelName(message)) || !message.content.some(part => part.type === "toolCall")) return {};
  const positions: AssistantTextPosition[] = [];
  let text = "";
  let afterCallId: string | undefined;
  const plan = format !== "child" ? createPlanStreamParser() : undefined;
  const capture = (delta: string) => {
    if (!delta) return;
    text += delta;
    const previous = positions.at(-1);
    if (previous && previous.afterCallId === afterCallId) previous.end = text.length;
    else positions.push({ ...(afterCallId ? { afterCallId } : {}), end: text.length });
  };
  for (const part of message.content) {
    if (part.type === "toolCall" && (part.name !== runningSummaryToolName ||
        (!hiddenRunningSummary(message, part.id) && !refusedMarkers?.has(part.id)))) afterCallId = part.id;
    if (part.type !== "text") continue;
    if (!plan) capture(part.text);
    else for (const event of plan.push(part.text)) if (event.type === "text") capture(event.delta);
  }
  if (plan) for (const event of plan.flush()) if (event.type === "text") capture(event.delta);
  if (!positions.length) return {};
  if (format === "history") {
    // extractProposedPlans trims and collapses whitespace after removing plan blocks.
    const visible = normalizeTranscriptProse(text);
    if (visible !== text) {
      let start = 0;
      const normalized: AssistantTextPosition[] = [];
      for (const position of positions) {
        const end = Math.min(visible.length, normalizeTranscriptProse(text.slice(0, position.end)).length);
        if (end > start) normalized.push({ ...position, end });
        start = end;
      }
      return normalized.length ? { textPositions: normalized } : {};
    }
  }
  return { textPositions: positions };
}

export function assistantOutcome(message: Extract<AgentMessage, { role: "assistant" }>) {
  if (message.stopReason === "aborted") return { turnStopped: true };
  if (message.stopReason === "error" || message.errorMessage) return { turnFailed: true };
  return {};
}

/** Pi starts execution in assistant-content order, even for parallel batches. File argument
 * previews can arrive earlier; the position belongs to the call, never its result time. */
export function runningSummaryEvent(event: Extract<AgentSessionEvent, { type: "tool_execution_start" | "tool_execution_end" }>, messages: AgentMessage[]): RunningSummaryMarker | undefined {
  // Parallel batches can start real work before any result is delivered. Publish
  // the label at start and retract it at its original index if validation fails.
  const summary = event.type === "tool_execution_start" ? parseRunningSummary(event.args) : resultRunningSummary(event.result, event.isError);
  if (event.type === "tool_execution_end" && summary) return;
  const assistant = messages.findLast(message => message.role === "assistant" &&
    message.content.some(part => part.type === "toolCall" && part.name === runningSummaryToolName && part.id === event.toolCallId));
  if (assistant?.role !== "assistant" || !supportsRunningSummary(assistant.model, savedModelName(assistant)) || hiddenRunningSummary(assistant, event.toolCallId)) return;
  let toolIndex = 0;
  for (const part of assistant.content) {
    if (part.type !== "toolCall") continue;
    if (part.name !== runningSummaryToolName) toolIndex++;
    else if (part.id === event.toolCallId) return {
      id: part.id, toolIndex, summary,
    };
  }
}

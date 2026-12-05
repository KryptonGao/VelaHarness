import type { AgentMessage, StreamFn } from "@earendil-works/pi-agent-core";
import {
  cleanupSessionResources, createAssistantMessageEventStream, getCurrentTools, normalizeContext,
  type Api, type AssistantMessage, type Model, type SimpleStreamOptions, type Tool, type ToolCall,
} from "@earendil-works/pi-ai";
import { parseRunningSummary, runningSummaryToolName, supportsRunningSummary, visualToolName } from "@vela/shared";
import { randomUUID } from "node:crypto";
import { unavailableRunningSummary } from "./running-summary";
import { userMessageText } from "./context-usage";
import { auxiliaryRequestOptions } from "./provider-headers";

const requiredGuidance = "For each new stage of a multi-step task, you MUST call this tool before its first actual tool. Place it first in the same tool batch or call it immediately beforehand. Do not repeat it when continuing the same stage. Plain replies and single simple actions need no marker.";
const interactionTools = new Set(["ask_user_question", "submit_plan", "submit_outcome", "recommend_actions", visualToolName]);
const correctionTimeoutMs = 8000;

type Content = AssistantMessage["content"];
type Correct = (calls: ToolCall[], narration: string) => Promise<ToolCall | undefined>;

interface Phase {
  multiStep: boolean;
  mode: "new" | "probe" | "marked" | "fallback";
  label?: string;
  markerId?: string;
  hadWork: boolean;
  corrected: boolean;
  narration: string;
  checklistStep?: string;
  needsFallbackBoundary: boolean;
}

function freshPhase(multiStep: boolean): Phase {
  return { multiStep, mode: "new", hadWork: false, corrected: false, narration: "", needsFallbackBoundary: false };
}

function newPhase(phase: Phase, needsFallbackBoundary = false) {
  phase.mode = "new";
  phase.label = undefined;
  phase.markerId = undefined;
  phase.hadWork = false;
  phase.corrected = false;
  phase.needsFallbackBoundary = needsFallbackBoundary;
}

function explicitSteps(text: string): boolean {
  const numbered = /(?:^|\n)\s*1[.)、][\s\S]*?(?:^|\n)\s*2[.)、]/m;
  const sequence = /\b(?:multi[- ]step|multiple steps|and then)\b|\bfirst\b[\s\S]{1,400}\b(?:then|next|finally)\b|先[^。\n]{1,150}(?:再|然后|然後)|多(?:个|個)?(?:步骤|步驟|阶段|階段)/i;
  const operations = /\b(?:inspect|read|compare|implement|edit|update|fix|change|verify|test|check|run|build|write|commit|push)\b[\w ,./'-]{0,100}\b(?:and|then)\s+(?:inspect|read|compare|implement|edit|update|fix|change|verify|test|check|run|build|write|commit|push)\b/i;
  const chineseOperations = /(?:检查|檢查|核对|核對|修复|修復|修改|编辑|編輯|测试|測試|验证|驗證|构建|建置|提交|推送)[^。！？\n]{0,40}(?:并|並|再|然后|然後)(?:且)?\s*(?:检查|檢查|修复|修復|修改|编辑|編輯|测试|測試|验证|驗證|运行|執行|构建|建置|提交|推送)/;
  return numbered.test(text) || sequence.test(text) || operations.test(text) || chineseOperations.test(text);
}

function validMarker(call: ToolCall) {
  if (call.name !== runningSummaryToolName || typeof call.id !== "string" || !call.id.trim() || call.argumentsError) return null;
  return parseRunningSummary(call.arguments);
}

function checklist(call: ToolCall) {
  const items = call.name === "update_plan" ? call.arguments.plan : call.name === "update_todos" ? call.arguments.todos : undefined;
  if (!Array.isArray(items)) return;
  const active = items.find(item => item && typeof item === "object" && "status" in item && item.status === "in_progress");
  return { multiple: items.length > 1, step: active && typeof active === "object" && "step" in active && typeof active.step === "string" ? active.step : undefined };
}

/** Work is partitioned in assistant-content order. Receipts from parallel tools cannot open a new stage. */
async function checkBatch(message: AssistantMessage, phase: Phase, correct?: Correct): Promise<AssistantMessage> {
  const work = message.content.filter((part): part is ToolCall => part.type === "toolCall" && part.name !== runningSummaryToolName && !interactionTools.has(part.name));
  if (work.length > 1) phase.multiStep = true;
  let realIndex = 0;
  const fallbacks: number[] = [];
  const duplicates: string[] = [];
  const onlyMarkers = message.content.every(part => part.type !== "toolCall" || part.name === runningSummaryToolName);
  const content: Content = [];
  let pending: Content = [];
  let calls: ToolCall[] = [];
  const flush = async () => {
    if (calls.length) {
      if (phase.mode === "probe") phase.multiStep = true;
      if (phase.multiStep && (phase.mode === "new" || phase.mode === "probe") && correct) {
        phase.corrected = true;
        const marker = await correct(calls, phase.narration);
        if (marker) {
          const first = pending.indexOf(calls[0]!);
          pending.splice(first, 0, marker);
          phase.mode = "marked";
          phase.markerId = marker.id;
          phase.label = JSON.stringify(validMarker(marker));
        } else {
          phase.mode = "fallback";
          if (phase.needsFallbackBoundary) fallbacks.push(realIndex - calls.length);
        }
      } else if (phase.mode === "new") phase.mode = "probe";
      phase.hadWork = true;
    }
    content.push(...pending);
    pending = [];
    calls = [];
  };
  for (const part of message.content) {
    if (part.type === "thinking") {
      pending.push(part);
      continue;
    }
    if (part.type === "text" || interactionTools.has(part.name)) {
      if (part.type !== "text" || part.text.trim()) {
        await flush();
        newPhase(phase);
        if (part.type === "text") {
          phase.narration = part.text;
          phase.multiStep ||= explicitSteps(part.text);
        }
      }
      pending.push(part);
      if (part.type === "toolCall") realIndex++;
      continue;
    }
    if (part.name === runningSummaryToolName) {
      if (!correct && unavailableRunningSummary(message)) continue;
      await flush();
      const summary = validMarker(part);
      if (!summary) {
        if (phase.corrected) {
          if (onlyMarkers) { duplicates.push(part.id); content.push(part); }
          continue;
        }
        const boundary = phase.mode === "marked" || phase.needsFallbackBoundary;
        newPhase(phase, boundary);
        phase.multiStep = true;
        // Keep a standalone malformed request so Pi can deliver its validation result
        // and continue. In a batch with real work its single correction replaces it.
        if (onlyMarkers) content.push(part);
      } else {
        const label = JSON.stringify(summary);
        if (phase.mode === "marked" && phase.label === label) {
          // Pi requests another response only when a tool actually receives a result.
          if (onlyMarkers) { duplicates.push(part.id); content.push(part); }
          continue;
        }
        phase.corrected = false;
        phase.mode = "marked";
        phase.markerId = part.id;
        phase.label = label;
        phase.hadWork = false;
        phase.multiStep = true;
        phase.needsFallbackBoundary = false;
        content.push(part);
      }
      continue;
    }
    const plan = checklist(part);
    if (plan) {
      phase.multiStep ||= plan.multiple;
      if (plan.step && phase.checklistStep && phase.checklistStep !== plan.step) {
        await flush();
        if (phase.hadWork) newPhase(phase, phase.mode === "marked");
      }
      if (plan.step) phase.checklistStep = plan.step;
    }
    pending.push(part);
    calls.push(part);
    realIndex++;
  }
  await flush();
  if (message.content.length === content.length && message.content.every((part, i) => part === content[i]) && !fallbacks.length && !duplicates.length) return message;
  return { ...message, content, ...(fallbacks.length ? { runningSummaryFallbacks: fallbacks } : {}),
    ...(duplicates.length ? { runningSummaryDuplicates: duplicates } : {}) };
}

async function requestMarker(stream: StreamFn, model: Model<Api>, options: SimpleStreamOptions | undefined, tool: Tool,
  goal: string, narration: string, calls: ToolCall[], onUsage?: (message: AssistantMessage) => void): Promise<ToolCall | undefined> {
  const timeout = Math.min(correctionTimeoutMs, options?.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : correctionTimeoutMs);
  const controller = new AbortController();
  const signal = options?.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal;
  if (signal.aborted) return;
  const timer = setTimeout(() => controller.abort(), timeout);
  const sessionId = randomUUID();
  const cancelled = new Promise<undefined>(resolve => {
    signal.addEventListener("abort", () => resolve(undefined), { once: true });
  });
  try {
    const operations = calls.slice(0, 16).map(call => {
      const target = call.arguments.command ?? call.arguments.path ?? call.arguments.file_path;
      return { name: call.name, ...(typeof target === "string" ? { target: target.slice(0, 240) } : {}) };
    });
    const prompt = "Supply the missing running summary for the following planned stage, in the user's language. " +
      "Return exactly one update_running_summary call. Use short, specific in-progress and completed titles for these operations. " +
      "Do not execute the work, add other calls, or claim later work.\n" +
      JSON.stringify({ goal: goal.slice(0, 1600), narration: narration.slice(-500), operations });
    const context = normalizeContext({ tools: [tool], messages: [{ role: "user", content: prompt, timestamp: Date.now() }] });
    const routing = auxiliaryRequestOptions(model, sessionId);
    const reply = await Promise.race([cancelled, Promise.resolve(stream(model, context, {
      ...options, ...routing, headers: { ...options?.headers, ...routing.headers }, signal, sessionId, maxRetries: 0,
      timeoutMs: timeout, deferred: false, toolChoice: "auto", reasoning: "minimal", maxTokens: Math.min(512, model.maxTokens),
    })).then(response => response.result())]);
    if (!reply || signal.aborted) return;
    try { onUsage?.(reply); } catch { /* Optional accounting must not discard a valid marker. */ }
    if (reply.provider !== model.provider || reply.model !== model.id || (reply.stopReason !== "toolUse" && reply.stopReason !== "stop")) return;
    const proposed = reply.content.filter(part => part.type !== "thinking" && !(part.type === "text" && !part.text.trim()));
    const marker = proposed[0];
    return proposed.length === 1 && marker?.type === "toolCall" && validMarker(marker) ? marker : undefined;
  } catch {
    return;
  } finally {
    clearTimeout(timer);
    controller.abort();
    try { cleanupSessionResources(sessionId); } catch { /* The foreground provider session stays independent. */ }
  }
}

/** Wrap only the foreground agent stream. Pi reads the terminal assistant message before
 * dispatching any tools. The isolated correction contributes only its validated marker. */
export function withRunningSummaryEnforcement(stream: StreamFn, enabled: () => boolean, onUsage?: (message: AssistantMessage) => void,
  latestUser?: () => Extract<AgentMessage, { role: "user" }> | undefined): StreamFn {
  let turn: { source: string; timestamp?: number; goal: string; phase: Phase } | undefined;
  return async (model, context, options) => {
    const tool = enabled() && supportsRunningSummary(model.id, model.name) && getCurrentTools(context.messages).find(item => item.name === runningSummaryToolName);
    if (!tool) {
      turn = undefined;
      return stream(model, context, options);
    }
    const user = latestUser ? latestUser() : context.messages.findLast(message => message.role === "user");
    const goal = user ? userMessageText(user) : "";
    const userIndex = user ? context.messages.findLastIndex(message => message.role === "user" &&
      message.timestamp === user.timestamp && userMessageText(message) === goal) : -1;
    const source = JSON.stringify([model.provider, model.id]);
    if (!turn || turn.source !== source || turn.timestamp !== user?.timestamp || turn.goal !== goal || userIndex === context.messages.length - 1) {
      let phase = freshPhase(explicitSteps(goal));
      // When compaction removed the actual user, do not borrow an unrelated turn.
      if (userIndex >= 0) for (const prior of context.messages.slice(userIndex + 1)) {
        if (prior.role !== "assistant") continue;
        if (prior.provider !== model.provider || prior.model !== model.id) phase = freshPhase(explicitSteps(goal));
        else {
          try { await checkBatch(prior, phase); }
          catch { phase = freshPhase(explicitSteps(goal)); }
        }
      }
      turn = { source, timestamp: user?.timestamp, goal, phase };
    }
    const phase = turn.phase;
    if (phase.markerId) {
      const receipt = context.messages.findLast(message => message.role === "toolResult" &&
        message.toolName === runningSummaryToolName && message.toolCallId === phase.markerId);
      if (receipt?.role === "toolResult" && receipt.isError) { phase.mode = "fallback"; phase.corrected = true; }
    }
    const requiredTool = { ...tool, description: tool.description + "\n" + requiredGuidance };
    const guided = normalizeContext({ messages: context.messages.map(message => message.role === "system" && message.toolsAdded?.includes(tool)
      ? { ...message, toolsAdded: message.toolsAdded.map(item => item === tool ? requiredTool : item) } : message) });
    const original = await stream(model, guided, options);
    const checked = createAssistantMessageEventStream();
    void (async () => {
      let lastPartial: AssistantMessage | undefined;
      try {
        for await (const event of original) {
          if (event.type === "done" || event.type === "error") break;
          lastPartial = event.partial;
          // Vela's edit/write argument previews create a tool card. Execution starts
          // after validation, and the accepted original arguments arrive in full then.
          if (!event.type.startsWith("toolcall_")) checked.push(event);
        }
        let message = await original.result();
        const sameSource = message.provider === model.provider && message.model === model.id;
        if (!sameSource) turn = undefined;
        if (enabled() && sameSource &&
            (message.stopReason === "toolUse" || message.stopReason === "stop")) {
          const next = { ...phase };
          try {
            const ids = new Set(message.content.flatMap(part => part.type === "toolCall" ? [part.id.split("|")[0]] : []));
            const accepted = await checkBatch(message, next, async (calls, narration) => {
              if (!enabled()) return;
              const marker = await requestMarker(stream, model, options, tool, goal, narration, calls, onUsage);
              if (!marker) return;
              // The correction uses a separate provider session. Its locally assigned
              // call ID must also be unambiguous when replayed in this conversation.
              const id = marker.id.split("|")[0];
              if (ids.has(id) || context.messages.some(previous => previous.role === "assistant" && previous.content.some(
                part => part.type === "toolCall" && typeof part.id === "string" && part.id.split("|")[0] === id,
              ))) return;
              ids.add(id);
              return marker;
            });
            if (enabled()) { message = accepted; Object.assign(phase, next); }
          } catch {
            // Malformed third-party metadata must never cancel or replace the original work.
            phase.mode = "fallback";
            phase.corrected = true;
          }
          // Pi dispatches a successful terminal message even if its signal became
          // aborted while the correction was pending. Preserve ordinary cancellation.
          if (options?.signal?.aborted) message = { ...message, stopReason: "aborted", errorMessage: "Aborted" };
        }
        if (message.stopReason === "error" || message.stopReason === "aborted") checked.push({ type: "error", reason: message.stopReason, error: message });
        else checked.push({ type: "done", reason: message.stopReason === "pending" ? "stop" : message.stopReason, message });
      } catch (error) {
        // A third-party stream may violate its contract by throwing on iteration.
        const reason = options?.signal?.aborted ? "aborted" : "error";
        const message: AssistantMessage = { role: "assistant", api: model.api, provider: model.provider, model: model.id,
          timestamp: Date.now(), content: [], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, ...lastPartial,
          stopReason: reason, errorMessage: error instanceof Error ? error.message : String(error) };
        checked.push({ type: "error", reason, error: message });
      } finally {
        checked.end();
      }
    })();
    return checked;
  };
}

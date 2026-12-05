import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { SessionEntry, SessionManager, SessionProjection } from "@earendil-works/pi-coding-agent";
import { parseRunningSummary, runningSummaryToolName, supportsRunningSummary, type ProposedPlanItem, type RunningSummaryMarker, type ToolCallRecord, type TranscriptMessage, type TranscriptTool } from "@vela/shared";
import { assistantOutcome, assistantTextPositions, hiddenRunningSummary, resultRunningSummary, runningSummaryFallbackAt, runningSummaryUnavailableReason, savedModelName, unavailableRunningSummary } from "./running-summary";
import { randomUUID } from "node:crypto";
import { userMessageText } from "./context-usage";
import { isPlanExecutionPrompt, extractProposedPlans, normalizePlanMarkdown, sortPlans } from "./plan";
import { activityFromCall, activityFromExecution, toolResultIsError } from "./tool-activity";
import type { TurnTiming } from "./turn-timing";

/** 一条界面消息,以及它在 Pi 会话文件里的来源条目和时间。 */
export interface TranscriptSource {
  message: AgentMessage;
  /** 持久化会话里拥有这条消息的条目 id;仅内存消息为 null。 */
  entryId: string | null;
  /** 条目写入时间(毫秒);取不到时为 null。 */
  timestamp: number | null;
}

// Pi formatDimensionNote 的完整格式；不要用宽泛的 [Image: ...] 匹配吞掉用户正文。
const imageDimensionNote = /^\[Image: original \d+x\d+, displayed at \d+x\d+\. Multiply coordinates by \d+\.\d{2} to map to original image\.\]$/;

export function inputAttribution(message: AgentMessage): { inputSender?: string; rootToolCallId?: string } {
  if (message.role !== "user") return {};
  return {
    ...("inputSender" in message && typeof message.inputSender === "string" ? { inputSender: message.inputSender } : {}),
    ...("rootToolCallId" in message && typeof message.rootToolCallId === "string" ? { rootToolCallId: message.rootToolCallId } : {}),
  };
}

/** 仅清理展示副本；SDK 追加的坐标提示仍保留在模型消息和持久化会话里。 */
export function userMessageDisplayText(message: AgentMessage): string {
  const text = userMessageText(message);
  if (message.role !== "user" || typeof message.content === "string") return text;
  const imageCount = message.content.filter(part => part.type === "image").length;
  if (imageCount === 0) return text;
  // SDK 用两个换行分隔原始 prompt 与提示，一张图片至多追加一条缩放说明。
  const start = text.lastIndexOf("\n\n");
  if (start < 0) return text;
  const notes = text.slice(start + 2).split("\n");
  return notes.length <= imageCount && notes.every(note => imageDimensionNote.test(note))
    ? text.slice(0, start)
    : text;
}

/** 界面会渲染的消息:跳过系统代发的计划执行提示和空消息,工具结果不单独成条。 */
export function isVisibleTranscriptMessage(message: AgentMessage): boolean {
  if (message.role === "user") {
    const text = userMessageText(message);
    const hasImage = typeof message.content !== "string" && message.content.some((part) => part.type === "image");
    return Boolean(text.trim() || hasImage) && !isPlanExecutionPrompt(text);
  }
  if (message.role === "assistant") {
    return message.content.some((part) => {
      if (part.type === "text") return part.text.length > 0;
      if (part.type === "thinking") return part.thinking.length > 0;
      return part.type === "toolCall" && (part.name !== runningSummaryToolName || !unavailableRunningSummary(message));
    });
  }
  return false;
}

/** 主对话:按会话投影展开条目,为每条模型可见消息保留来源条目和时间戳。 */
export function transcriptSourcesFromProjection(projection: SessionProjection): TranscriptSource[] {
  const sources: TranscriptSource[] = [];
  for (const entry of projection.entries) {
    const time = Date.parse(entry.sourceEntry.timestamp);
    const timestamp = Number.isFinite(time) ? time : null;
    for (const message of entry.messages) {
      sources.push({ message, entryId: entry.sourceEntry.id, timestamp });
    }
  }
  return sources;
}

/** 把投影重建成界面消息;时间戳随消息带给「回复时间」。plans 用来把 <proposed_plan> 对应回 revision id。 */
export function transcriptFromProjection(
  projection: SessionProjection,
  plans: readonly ProposedPlanItem[] = [],
  timings: ReadonlyMap<string, TurnTiming> = new Map(),
): TranscriptMessage[] {
  return transcriptFromSources(transcriptSourcesFromProjection(projection), plans, timings);
}

/** 实时会话消息按消息顺序重建；磁盘历史使用 transcriptFromProjection。 */
export function transcriptFromMessages(messages: AgentMessage[]): TranscriptMessage[] {
  return transcriptFromSources(messages.map((message) => ({ message, entryId: null, timestamp: null })), []);
}

/** 分支会话开始时沿用来源历史的计数,避免上下文面板显示成新对话。 */
export function countTranscriptActivity(sources: TranscriptSource[]): { messageCount: number; toolCallCount: number } {
  let messageCount = 0;
  let toolCallCount = 0;
  for (const source of sources) {
    if (source.message.role === "user") {
      messageCount += 1;
      continue;
    }
    if (source.message.role === "assistant") {
      for (const part of source.message.content) {
        if (part.type === "toolCall" && part.name !== runningSummaryToolName) toolCallCount += 1;
      }
    }
  }
  return { messageCount, toolCallCount };
}

/**
 * 找到第 turnIndex 轮（从 0 数起的可见用户消息）最后一条可见 assistant 回复对应的会话条目 id,供分支会话使用。
 * 用轮次而不是消息下标定位,空 assistant 块和失败消息不会把分支点算错。
 * 分支点落在该消息之后,因此把紧随其后的工具结果一并纳入,避免模型看到没有结果的工具调用。
 */
export function branchLeafForTurn(sources: TranscriptSource[], turnIndex: number): string | null {
  let turn = -1;
  let target = -1;
  for (let position = 0; position < sources.length; position += 1) {
    const source = sources[position];
    if (!source || !isVisibleTranscriptMessage(source.message)) continue;
    if (source.message.role === "user") {
      turn += 1;
      if (turn > turnIndex) break;
      continue;
    }
    if (turn === turnIndex && source.message.role === "assistant" && source.entryId) target = position;
  }
  if (target < 0) return null;
  let leaf = sources[target]?.entryId ?? null;
  if (!leaf) return null;
  for (let next = target + 1; next < sources.length; next += 1) {
    const candidate = sources[next];
    if (!candidate || candidate.message.role === "user") break;
    const message = candidate.message;
    if (message.role === "toolResult" || (message.role === "custom" && ["vela_agent_result", "vela_agent_message"].includes(message.customType))) {
      leaf = candidate.entryId ?? leaf;
    }
  }
  return leaf;
}

/** createChildSession writes fork messages, then names the session with its path,
 * then starts its first prompt. Forks copy messages, never session_info entries.
 * Read actual message entries (not compacted context), even across later restores
 * that append the same name again. Without the boundary, ownership is unknown. */
function ownedAgentBranch(branch: readonly SessionEntry[], agentPath: string): readonly SessionEntry[] {
  const start = branch.findIndex(entry => entry.type === "session_info" && entry.name === agentPath);
  return start < 0 ? [] : branch.slice(start + 1);
}

export function ownedAgentTranscript(branch: readonly SessionEntry[], agentPath: string): TranscriptMessage[] {
  const sources = ownedAgentBranch(branch, agentPath).flatMap(entry => {
    if (entry.type !== "message") return [];
    const time = Date.parse(entry.timestamp);
    return [{ message: entry.message, entryId: entry.id, timestamp: Number.isFinite(time) ? time : null }];
  });
  return transcriptFromSources(sources, [], new Map(), true);
}

/** Pi persists the assistant before starting its tools. Later starts in a batch can
 * have results or metadata at the tip of the branch instead of the assistant itself. */
export function liveToolSource(manager: SessionManager | null | undefined, toolCallId: string): { entryId: string; fallback?: RunningSummaryMarker } | undefined {
  if (!manager) return;
  for (let entry = manager.getLeafEntry(); entry; entry = entry.parentId ? manager.getEntry(entry.parentId) : undefined) {
    if (entry.type !== "message") continue;
    if (entry.message.role === "user") return;
    if (entry.message.role === "assistant") {
      let index = 0;
      for (const part of entry.message.content) {
        if (part.type !== "toolCall" || part.name === runningSummaryToolName) continue;
        if (part.id === toolCallId) return { entryId: entry.id, fallback: runningSummaryFallbackAt(entry.message, index, part.id) };
        index++;
      }
      return;
    }
  }
}

/** Look up a single raw call on the active branch. A missing result is distinct from an
 * empty or failed result. Child sessions may start with a copy of the parent's messages. */
export function toolCallRecord(branch: readonly SessionEntry[], toolCallId: string, agentPath?: string, sourceEntryId?: string): ToolCallRecord | null {
  const entries = agentPath === undefined ? branch : ownedAgentBranch(branch, agentPath);
  let record: ToolCallRecord | null = null;
  for (const entry of entries) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role === "assistant") {
      for (const part of message.content) {
        if (part.type !== "toolCall" || part.id !== toolCallId) continue;
        // A later declaration of the same ID begins a different invocation. Only an
        // exact assistant entry identifies the earlier receipt unambiguously.
        if (record) return sourceEntryId && sourceEntryId !== entry.id ? record : null;
        if (sourceEntryId && sourceEntryId !== entry.id) continue;
        record = { arguments: part.arguments };
      }
    } else if (record && message.role === "toolResult" && message.toolCallId === toolCallId) {
      record.result = message;
    }
  }
  return record;
}

function transcriptFromSources(sources: TranscriptSource[], plans: readonly ProposedPlanItem[], timings: ReadonlyMap<string, TurnTiming> = new Map(), owned = false): TranscriptMessage[] {
  const result: TranscriptMessage[] = [];
  const toolsByCall = new Map<string, { tool: TranscriptTool; args: unknown }>();
  type Assistant = Extract<AgentMessage, { role: "assistant" }>;
  const markersByCall = new Map<string, { marker: RunningSummaryMarker; source: Assistant; validInput: boolean }>();
  const unavailableMarkers = new Map<RunningSummaryMarker, Assistant>();
  // plan 正文已从 assistant 文本里剥离，这里按 markdown 内容把它对应回 revision id。
  const planQueue = sortPlans(plans);
  const claimedPlans = new Set<string>();
  const claimPlanId = (markdown: string): string | null => {
    const normalized = normalizePlanMarkdown(markdown);
    const exact = planQueue.find(
      (plan) => !claimedPlans.has(plan.id) && normalizePlanMarkdown(plan.markdown) === normalized,
    );
    const plan = exact ?? planQueue.find((item) => !claimedPlans.has(item.id)) ?? null;
    if (!plan) return null;
    claimedPlans.add(plan.id);
    return plan.id;
  };
  for (const source of sources) {
    const message = source.message;
    const identity = () => ({ id: owned && source.entryId ? source.entryId : randomUUID(),
      ...(source.entryId ? { entryId: source.entryId } : {}),
      ...(owned && "timestamp" in message && Number.isFinite(message.timestamp) ? { sourceTimestamp: message.timestamp } : {}) });
    if (message.role === "user") {
      const parts = typeof message.content === "string"
        ? [{ type: "text" as const, text: message.content }]
        : message.content;
      const text = userMessageDisplayText(message);
      const images = parts
        .filter((part) => part.type === "image")
        .map((part) => ({ type: "image" as const, data: part.data, mimeType: part.mimeType }));
      if ((!text.trim() && images.length === 0) || isPlanExecutionPrompt(text)) continue;
      result.push({ ...identity(), role: "user", ...inputAttribution(message), text, images, thinking: "", tools: [], timestamp: source.timestamp });
      continue;
    }

    if (message.role === "assistant") {
      let text = "";
      let thinking = "";
      const tools: TranscriptTool[] = [];
      const runningSummaries: RunningSummaryMarker[] = [];
      const modelName = savedModelName(message);
      for (const part of message.content) {
        if (part.type === "text") text += part.text;
        else if (part.type === "thinking") thinking += part.thinking;
        else if (part.type === "toolCall") {
          if (part.name === runningSummaryToolName) {
            markersByCall.delete(part.id);
            if (supportsRunningSummary(message.model, modelName) && !hiddenRunningSummary(message, part.id)) {
              const marker = { id: part.id, toolIndex: tools.length, summary: null };
              markersByCall.set(part.id, { marker, source: message, validInput: !part.argumentsError && !!parseRunningSummary(part.arguments) });
              runningSummaries.push(marker);
            }
            continue;
          }
          const fallback = runningSummaryFallbackAt(message, tools.length, part.id);
          if (fallback) runningSummaries.push(fallback);
          const tool: TranscriptTool = {
            id: part.id,
            name: part.name,
            status: "done",
            resultRecorded: false,
            activity: activityFromCall(part.name, part.arguments),
          };
          tools.push(tool);
          toolsByCall.set(part.id, { tool, args: part.arguments });
        }
      }
      // <proposed_plan> 已作为 ProposedPlanItem 持久化，不再在正文里重复展示。
      const extracted = extractProposedPlans(text);
      text = extracted.text;
      const planIds = extracted.plans
        .map(claimPlanId)
        .filter((id): id is string => Boolean(id));
      const outcome = assistantOutcome(message);
      if (!text && !thinking && !tools.length && !planIds.length && !runningSummaries.length && !outcome.turnFailed && !outcome.turnStopped) continue;
      const timing = source.entryId ? timings.get(source.entryId) : undefined;
      result.push({
        ...identity(),
        role: "assistant",
        ...outcome,
        ...assistantTextPositions(message, "history"),
        ...(modelName ? { modelName } : {}),
        ...(runningSummaries.length ? { runningSummaries } : {}),
        ...(typeof message.model === "string" ? { model: message.model } : {}),
        ...(typeof message.provider === "string" ? { provider: message.provider } : {}),
        text,
        thinking,
        tools,
        ...(planIds.length > 0 ? { planIds } : {}),
        timestamp: source.timestamp,
        ...(timing ? { turnStartedAt: timing.startedAt, turnCompletedAt: timing.completedAt, ...(timing.stopped ? { turnStopped: true } : {}) } : {}),
      });
      continue;
    }

    if (message.role === "toolResult") {
      if (message.toolName === runningSummaryToolName) {
        const call = markersByCall.get(message.toolCallId);
        if (call) {
          if (message.isError && message.content.some(part => part.type === "text" &&
              (part.text === runningSummaryUnavailableReason || part.text === `Tool ${runningSummaryToolName} not found`))) {
            unavailableMarkers.set(call.marker, call.source);
          } else if (call.validInput) call.marker.summary = resultRunningSummary(message, message.isError);
        }
        continue;
      }
      const call = toolsByCall.get(message.toolCallId);
      if (!call) continue;
      const name = message.toolName || call.tool.name;
      const isError = toolResultIsError(name, message, message.isError);
      call.tool.resultRecorded = true;
      call.tool.status = isError ? "error" : "done";
      call.tool.activity = activityFromExecution(name, call.args, message, isError);
    }
  }
  if (unavailableMarkers.size) return result.filter(message => {
    const refused = message.runningSummaries?.filter(marker => unavailableMarkers.has(marker));
    if (!refused?.length) return true;
    const source = unavailableMarkers.get(refused[0]!)!;
    Object.assign(message, assistantTextPositions(source, "history", new Set(refused.map(marker => marker.id))));
    const kept = message.runningSummaries!.filter(marker => !unavailableMarkers.has(marker));
    if (kept.length) { message.runningSummaries = kept; return true; }
    delete message.runningSummaries;
    return Boolean(message.text || message.thinking || message.tools.length || message.planIds?.length || message.turnFailed || message.turnStopped);
  });
  return result;
}

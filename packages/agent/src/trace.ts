import { isPlanExecutionPrompt } from "./plan";
import { isGoalContinuePrompt } from "./interaction";
import type { AgentMessage, StreamFn } from "@earendil-works/pi-agent-core";
import type {
  AgentSessionEvent,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import {
  getCurrentSystemMessage,
  getSystemMessageText,
  getCurrentTools,
  type AssistantMessage,
} from "@earendil-works/pi-ai";
import type {
  TraceContextSnapshot,
  TraceDetails,
  TraceKind,
  TraceNode,
  TraceRequest,
  TraceSnapshot,
  TraceStatus,
  TraceSummaryRequest,
  TraceAgentRequest,
  TraceUpdate,
  TraceUsage,
} from "@vela/shared";
import { TraceLog, type RecordEntry, type StoredNode, type StoredRequest, type TraceSpan, type TraceWrite } from "./trace-storage";

type PayloadType = "node" | "request" | "context";
type Payload<Type extends PayloadType> = {
  node: StoredNode;
  request: StoredRequest;
  context: TraceContextSnapshot;
}[Type];
interface Indexed<Meta, Value> {
  meta: Meta;
  span?: TraceSpan;
  pending?: Value;
}

/** Keeps only compact metadata and a byte range once a payload is persisted. */
class PayloadIndex<Type extends PayloadType, Meta extends object> {
  readonly entries = new Map<string, Indexed<Meta, Payload<Type>>>();

  constructor(readonly type: Type, private readonly metadata: (value: Payload<Type>) => Meta) {}

  get size() { return this.entries.size; }
  set(id: string, value: Payload<Type>, span?: TraceSpan) {
    this.entries.set(id, span ? { meta: this.metadata(value), span } : { meta: this.metadata(value), pending: value });
  }
  get(id: string): Payload<Type> | undefined {
    const entry = this.entries.get(id);
    return entry && this.load(entry);
  }
  load(entry: Indexed<Meta, Payload<Type>>): Payload<Type> {
    if (entry.pending) return { ...entry.pending, ...entry.meta };
    if (!entry.span) throw new Error("Missing trace payload");
    const record = entry.span.log.read(entry.span);
    if (record?.type !== this.type) throw new Error("Trace payload no longer matches its index");
    return { ...record.value, ...entry.meta } as Payload<Type>;
  }
  write(entry: Indexed<Meta, Payload<Type>>, copy = false): TraceWrite {
    const data = copy && !entry.pending && entry.span
      ? entry.span : { type: this.type, value: this.load(entry) } as RecordEntry;
    return { data, commit: span => { entry.span = span; delete entry.pending; } };
  }
}
const clone = <T>(value: T): T =>
  value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
const summary = (value: string) => value.replace(/\s+/g, " ").slice(0, 220);
const printable = (value: unknown): string =>
  typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");
function outputText(value: unknown): string {
  if (typeof value === "string") return value;
  if (
    value &&
    typeof value === "object" &&
    "content" in value &&
    typeof value.content === "string"
  )
    return value.content;
  if (
    value &&
    typeof value === "object" &&
    "content" in value &&
    Array.isArray(value.content)
  ) {
    return value.content
      .map((p: { type?: string; text?: string }) =>
        p.type === "text" ? (p.text ?? "") : `[${p.type ?? "content"}]`,
      )
      .join("\n");
  }
  return printable(value);
}
function usageOf(message: AssistantMessage): TraceUsage | null {
  if (!message.usage) return null;
  const u = message.usage;
  return {
    input: u.input,
    output: u.output,
    cacheRead: u.cacheRead,
    cacheWrite: u.cacheWrite,
    totalTokens: u.totalTokens,
  };
}

/** Owns raw trace data independently of chat truncation and context compaction. */
export class TraceRecorder {
  private readonly log: TraceLog;
  private nodes = new PayloadIndex("node", ({ node, contextId }) => ({ node, contextId }));
  private requests = new PayloadIndex("request", ({ request }) => ({ request }));
  private contexts = new PayloadIndex("context", ({ id }) => ({ id }));
  private summaries = new Map<string, TraceSummaryRequest>();
  private agentRequests = new Map<string, TraceAgentRequest>();
  private dirtyNodes = new Set<string>();
  private dirtyRequests = new Set<string>();
  private dirtySummaries = new Set<string>();
  private dirtyAgentRequests = new Set<string>();
  private dirtyContexts = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private version = 0;
  private sequence = 0;
  private turn = 0;
  private currentRequest: string | null = null;
  private requestClock = new Map<
    string,
    { start: number; first: number | null }
  >();
  private requestPending = false;
  private operation: { id: string; start: number } | null = null;
  private calls = new Map<string, string>();
  private requestsPerTurn = new Map<number, number>();
  private nodesPerRequest = new Map<string, Set<string>>();
  private toolClock = new Map<string, number>();
  private lastContext: string | null = null;
  private captureWarning: string | null = null;
  private readWarning: string | null = null;
  private writeWarning: string | null = null;
  private hasReset = false;
  private scanFailed = false;
  private retired = false;
  private flushing = false;

  constructor(
    readonly conversationId: string,
    file: string,
    private emit: (event: TraceUpdate) => void,
    private clock = { wall: () => Date.now(), mono: () => performance.now() },
  ) {
    this.log = new TraceLog(file);
    try {
      this.log.scan((record, span) => {
        switch (record.type) {
          case "node": this.nodes.set(record.value.node.id, record.value, span); break;
          case "request": this.requests.set(record.value.request.id, record.value, span); break;
          case "context": this.contexts.set(record.value.id, record.value, span); break;
          case "summary": this.summaries.set(record.value.id, record.value); break;
          case "agentRequest": this.agentRequests.set(record.value.id, record.value); break;
          case "reset":
            this.hasReset = true;
            this.version = record.value.version;
            this.turn = record.value.turn;
            this.sequence = record.value.sequence;
        }
      }, () => { this.readWarning = "轨迹文件部分记录无法读取；已保留可恢复内容。"; });
    } catch (error) {
      this.scanFailed = true;
      this.readWarning = `轨迹读取失败：${String(error)}`;
    }
    this.rebuildLinks();
    for (const { meta: { node } } of this.nodes.entries.values()) {
      this.sequence = Math.max(this.sequence, node.sequence);
      this.turn = Math.max(this.turn, node.turn);
      this.version = Math.max(this.version, node.version);
    }
    for (const { meta: { node } } of this.nodes.entries.values()) {
      if (node.status !== "Running") continue;
      node.status = "Interrupted";
      node.version = ++this.version;
      this.dirtyNodes.add(node.id);
    }
    for (const { meta: { request } } of this.requests.entries.values()) {
      if (request.status !== "Running") continue;
      request.status = "Interrupted";
      this.dirtyRequests.add(request.id);
    }
    this.flush();
  }

  get needsHistory(): boolean {
    return !this.scanFailed && !this.hasReset && this.nodes.size === 0 && this.requests.size === 0;
  }
  get saveWarning(): string | null {
    return this.writeWarning ?? (this.flushing && this.hasDirtyRecords ? "轨迹保存失败：仍有轨迹待写入。" : null);
  }
  private get warning(): string | null { return this.writeWarning ?? this.readWarning ?? this.captureWarning; }

  usageSnapshot(): TraceSnapshot {
    return {
      version: this.version,
      nodes: [],
      requests: Array.from(this.requests.entries.values(), ({ meta }) => clone(meta.request)),
      summaries: Array.from(this.summaries.values(), clone),
      agentRequests: Array.from(this.agentRequests.values(), clone),
      warning: this.warning,
    };
  }
  snapshot(): TraceSnapshot {
    return {
      ...this.usageSnapshot(),
      nodes: Array.from(this.nodes.entries.values(), ({ meta }) => clone(meta.node))
        .sort((a, b) => a.sequence - b.sequence),
    };
  }
  details(id: string): TraceDetails | null {
    const s = this.nodes.get(id);
    if (!s) return null;
    const r = s.node.requestId ? this.requests.get(s.node.requestId) : null;
    const contextId = r?.request.contextId ?? s.contextId;
    const callId = s.node.toolCallId ? this.calls.get(s.node.toolCallId) : null;
    const call = callId === id ? s : callId ? this.nodes.get(callId) : null;
    const node =
      s.node.kind === "tool-result" && call
        ? {
            ...s.node,
            executionStartedAt: call.node.executionStartedAt,
            durationMs: call.node.durationMs,
          }
        : s.node;
    return clone({
      node,
      content: s.content,
      raw: s.raw,
      source: s.source,
      arguments: call?.arguments ?? s.arguments,
      result: call?.result ?? s.result,
      context: contextId ? (this.contexts.get(contextId) ?? null) : null,
      request: r?.request ?? null,
      responseBlocks: r?.blocks ?? [],
    });
  }
  /** Records a standalone model request (for example a thinking summary) in this conversation. */
  recordSummary(entry: Omit<TraceSummaryRequest, "id">, id = `summary-${this.summaries.size + 1}`): void {
    this.assertWritable();
    this.summaries.set(id, { id, ...entry });
    this.dirtySummaries.add(id);
    this.version++;
    this.flush();
  }
  /** Counts actual subagent requests, excluding messages copied into a fork as context. */
  get subagentTokens(): number {
    let total = 0;
    for (const request of this.agentRequests.values()) {
      const tokens = request.usage?.totalTokens;
      if (typeof tokens === "number" && Number.isFinite(tokens) && tokens > 0) total += tokens;
    }
    return total;
  }

  /** Records a model request made by a subagent so its tokens and cost count toward usage. */
  recordAgentRequest(agentPath: string, message: AssistantMessage, agentId?: string): void {
    this.assertWritable();
    const id = `agent-${this.agentRequests.size + 1}`;
    this.agentRequests.set(id, {
      id,
      agentPath,
      ...(agentId ? { agentId } : {}),
      model: `${message.provider}/${message.model}`,
      status: message.stopReason === "error" || message.stopReason === "aborted" ? "Failed" : "Completed",
      startedAt: Number.isFinite(message.timestamp) ? message.timestamp : null,
      completedAt: Date.now(),
      durationMs: null,
      usage: usageOf(message),
    });
    this.dirtyAgentRequests.add(id);
    this.version++;
    this.flush();
  }
  private create(
    kind: TraceKind,
    id: string,
    text: string,
    time: number | null,
    requestId: string | null = this.currentRequest,
  ): StoredNode {
    const request = requestId ? this.requests.entries.get(requestId)?.meta.request : null;
    const s: StoredNode = {
      node: {
        id,
        sequence: ++this.sequence,
        kind,
        turn: this.turn,
        step: request
          ? (this.requestsPerTurn.get(this.turn) ?? 0)
          : 0,
        requestId,
        toolCallId: null,
        toolName: null,
        status: "Running",
        summary: summary(text),
        startedAt: time,
        completedAt: null,
        executionStartedAt: null,
        durationMs: null,
        version: 0,
        historical: false,
      },
      content: text,
      raw: null,
      source: null,
      arguments: null,
      result: null,
      contextId: null,
    };
    this.linkNode(s.node);
    this.touch(s);
    return s;
  }
  private touch(s: StoredNode) {
    s.node.summary = summary(s.content);
    this.nodes.set(s.node.id, s);
    this.touchMetadata(s.node);
  }
  private touchMetadata(node: TraceNode) {
    node.version = ++this.version;
    this.dirtyNodes.add(node.id);
    this.schedule();
  }
  private countRequest(request: TraceRequest) {
    this.requestsPerTurn.set(request.turn, (this.requestsPerTurn.get(request.turn) ?? 0) + 1);
  }
  private setRequest(id: string, value: StoredRequest) {
    if (!this.requests.entries.has(id)) this.countRequest(value.request);
    this.requests.set(id, value);
    this.dirtyRequests.add(id);
  }
  private linkNode(node: TraceNode) {
    if (node.kind === "tool-call" && node.toolCallId) this.calls.set(node.toolCallId, node.id);
    if (!node.requestId) return;
    let ids = this.nodesPerRequest.get(node.requestId);
    if (!ids) this.nodesPerRequest.set(node.requestId, ids = new Set());
    ids.add(node.id);
  }
  private rebuildLinks() {
    this.calls.clear();
    this.nodesPerRequest.clear();
    this.requestsPerTurn.clear();
    for (const { meta: { node } } of this.nodes.entries.values()) this.linkNode(node);
    for (const { meta: { request } } of this.requests.entries.values()) this.countRequest(request);
    this.lastContext = null;
    for (const id of this.contexts.entries.keys()) this.lastContext = id;
  }
  private assertWritable() {
    if (this.retired) throw new Error("Trace recorder is retired");
  }
  private schedule() {
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 100);
  }
  private findCall(id: string) {
    const nodeId = this.calls.get(id);
    return nodeId ? this.nodes.get(nodeId) : undefined;
  }
  capture(action: () => void) {
    if (this.retired) return;
    try {
      action();
    } catch (error) {
      this.captureWarning = `轨迹采集异常：${String(error)}`;
      this.emit({
        type: "trace",
        conversationId: this.conversationId,
        version: ++this.version,
        nodes: [],
        requests: [],
        summaries: [],
        agentRequests: [],
        warning: this.warning,
      });
    }
  }
  private context(messages: AgentMessage[], recorded: boolean): string {
    const system = getCurrentSystemMessage(messages);
    const tools = getCurrentTools(messages);
    const prompt = system ? getSystemMessageText(system) : null;
    const previous = this.lastContext
      ? this.contexts.get(this.lastContext)
      : null;
    if (
      previous &&
      previous.systemPrompt === prompt &&
      JSON.stringify(previous.tools) === JSON.stringify(tools)
    )
      return previous.id;
    const id = `context-${this.contexts.size + 1}`;
    const c: TraceContextSnapshot = {
      id,
      systemPrompt: prompt,
      tools: tools.map((t) => ({ ...t })),
      recorded,
    };
    this.contexts.set(id, clone(c));
    this.lastContext = id;
    this.dirtyContexts.add(id);
    const node = this.create(
      "system",
      `system-${id}`,
      this.contexts.size === 1 ? "初始系统提示词" : "系统提示词 / 工具定义变更",
      recorded ? this.clock.wall() : null,
      null,
    );
    node.contextId = id;
    node.node.status = "Completed";
    this.touch(node);
    return id;
  }

  /** Called immediately before the real stream function, after final context conversion. */
  wrapStream(original: StreamFn): StreamFn {
    return (model, context, options) => {
      if (this.retired || !this.requestPending) return original(model, context, options);
      this.requestPending = false;
      let id: string | null = null;
      this.capture(() => {
        id = this.beginRequest(
          context.messages as AgentMessage[],
          `${model.provider}/${model.id}`,
        );
      });
      try {
        return original(model, context, options);
      } catch (error) {
        this.fail(error instanceof Error ? error.message : String(error));
        if (id) this.finishRequest(id, "Failed");
        throw error;
      }
    };
  }
  beginRequest(messages: AgentMessage[], model: string): string {
    this.assertWritable();
    const contextId = this.context(messages, true);
    const id = `request-${this.requests.size + 1}`;
    const request: TraceRequest = {
      id,
      number: this.requests.size + 1,
      turn: this.turn,
      model,
      status: "Running",
      contextId,
      startedAt: this.clock.wall(),
      completedAt: null,
      durationMs: null,
      firstTokenMs: null,
      generationMs: null,
      usage: null,
    };
    this.setRequest(id, { request, blocks: [] });
    this.currentRequest = id;
    this.requestClock.set(id, { start: this.clock.mono(), first: null });
    this.create(
      "assistant",
      `${id}-block-0`,
      "等待模型响应…",
      request.startedAt,
      id,
    );
    return id;
  }
  private finishRequest(
    id: string,
    status: TraceStatus,
    message?: AssistantMessage,
  ) {
    const r = this.requests.get(id);
    if (!r) return;
    const t = this.requestClock.get(id);
    const now = this.clock.mono();
    r.request.status = status;
    r.request.completedAt = this.clock.wall();
    if (t) {
      r.request.durationMs = Math.max(0, now - t.start);
      r.request.firstTokenMs =
        t.first === null ? null : Math.max(0, t.first - t.start);
      r.request.generationMs =
        t.first === null ? null : Math.max(0, now - t.first);
    }
    if (message) {
      r.blocks = clone(message.content);
      r.request.usage = usageOf(message);
    }
    for (const nodeId of this.nodesPerRequest.get(id) ?? []) {
      const { meta: { node } } = this.nodes.entries.get(nodeId)!;
      if (node.kind !== "tool-call" || status !== "Completed") {
        if (node.status === "Running") node.status = status;
        if (node.completedAt === null) node.completedAt = r.request.completedAt;
        if (node.id.endsWith("-block-0")) node.durationMs = r.request.durationMs;
        else if (node.startedAt !== null && node.completedAt !== null)
          node.durationMs = Math.max(0, node.completedAt - node.startedAt);
      }
      this.touchMetadata(node);
    }
    this.setRequest(id, r);
    this.requestClock.delete(id);
    this.flush();
  }
  handle(event: AgentSessionEvent): void {
    this.assertWritable();
    if (event.type === "turn_start") this.requestPending = true;
    if (
      event.type === "compaction_start" ||
      event.type === "auto_retry_start"
    ) {
      const text =
        event.type === "compaction_start"
          ? `上下文压缩 · ${event.reason}`
          : `模型请求重试 ${event.attempt}/${event.maxAttempts} · 等待 ${event.delayMs} ms · ${event.errorMessage}`;
      const node = this.create(
        "state",
        `state-${this.sequence + 1}`,
        text,
        this.clock.wall(),
        this.currentRequest,
      );
      node.raw = clone(event);
      this.operation = { id: node.node.id, start: this.clock.mono() };
      this.flush();
    }
    if (
      (event.type === "compaction_end" || event.type === "auto_retry_end") &&
      this.operation
    ) {
      const node = this.nodes.get(this.operation.id)!;
      node.node.status =
        event.type === "compaction_end"
          ? event.aborted
            ? "Interrupted"
            : event.errorMessage
              ? "Failed"
              : "Completed"
          : event.success
            ? "Completed"
            : "Failed";
      node.node.durationMs = Math.max(
        0,
        this.clock.mono() - this.operation.start,
      );
      node.node.completedAt = this.clock.wall();
      node.raw = clone(event);
      this.touch(node);
      this.operation = null;
      this.flush();
    }
    if (event.type === "message_start" && event.message.role === "user") {
      const text = outputText(event.message);
      const synthetic =
        isPlanExecutionPrompt(text) || isGoalContinuePrompt(text);
      if (!synthetic) this.turn++;
      const s = this.create(
        synthetic ? "state" : "user",
        `user-${this.sequence + 1}`,
        outputText(event.message),
        this.clock.wall(),
        null,
      );
      s.raw = clone(event.message);
      s.source = {
        kind: synthetic ? "system" : "user",
        timestamp: event.message.timestamp,
      };
      s.node.status = "Completed";
      s.node.completedAt = s.node.startedAt;
      s.node.durationMs = 0;
      this.touch(s);
      this.flush();
    }
    if (event.type === "message_update" && this.currentRequest) {
      const u = event.assistantMessageEvent;
      if (!("contentIndex" in u)) return;
      const r = this.requests.get(this.currentRequest)!;
      if ("delta" in u && typeof u.delta === "string" && u.delta.length) {
        const t = this.requestClock.get(this.currentRequest);
        if (t && t.first === null) {
          t.first = this.clock.mono();
          r.request.firstTokenMs = Math.max(0, t.first - t.start);
        }
      }
      const part = u.partial.content[u.contentIndex];
      if (!part) return;
      const id = `${this.currentRequest}-block-${u.contentIndex}`;
      const kind: TraceKind =
        part.type === "thinking"
          ? "thinking"
          : part.type === "toolCall"
            ? "tool-call"
            : "assistant";
      const s =
        this.nodes.get(id) ?? this.create(kind, id, "", this.clock.wall());
      const wasPlaceholder = s.content === "等待模型响应…";
      s.node.kind = kind;
      if (wasPlaceholder) s.node.startedAt = this.clock.wall();
      if (part.type === "toolCall") {
        s.node.toolCallId = part.id || null;
        s.node.toolName = part.name || null;
        if (part.id) this.calls.set(part.id, s.node.id);
        if (u.type === "toolcall_start") s.content = "";
        if (u.type === "toolcall_delta")
          s.content = (wasPlaceholder ? "" : s.content) + u.delta;
        if (u.type === "toolcall_end") {
          s.arguments = clone(u.toolCall.arguments);
          s.content = printable(s.arguments);
        }
      } else s.content = part.type === "thinking" ? part.thinking : part.text;
      s.raw = clone(part);
      r.blocks[u.contentIndex] = clone(part);
      this.setRequest(r.request.id, r);
      if (u.type === "text_end" || u.type === "thinking_end") {
        s.node.status = "Completed";
        s.node.completedAt = this.clock.wall();
      }
      this.touch(s);
    }
    if (
      event.type === "message_end" &&
      event.message.role === "assistant" &&
      this.currentRequest
    ) {
      const message = event.message;
      // Non-streaming providers and redacted blocks may produce only a final message.
      message.content.forEach((part, index) => {
        const id = `${this.currentRequest}-block-${index}`;
        const s =
          this.nodes.get(id) ??
          this.create(
            part.type === "toolCall"
              ? "tool-call"
              : part.type === "thinking"
                ? "thinking"
                : "assistant",
            id,
            "",
            this.clock.wall(),
          );
        s.node.kind =
          part.type === "toolCall"
            ? "tool-call"
            : part.type === "thinking"
              ? "thinking"
              : "assistant";
        s.content =
          part.type === "toolCall"
            ? printable(part.arguments)
            : part.type === "thinking"
              ? part.thinking
              : part.text;
        s.raw = clone(part);
        if (part.type === "toolCall") {
          s.node.toolCallId = part.id;
          s.node.toolName = part.name;
          s.arguments = clone(part.arguments);
          this.calls.set(part.id, s.node.id);
        }
        this.touch(s);
      });
      const status =
        message.stopReason === "aborted"
          ? "Interrupted"
          : message.stopReason === "error"
            ? "Failed"
            : "Completed";
      this.finishRequest(this.currentRequest, status, message);
      if (message.errorMessage) this.fail(message.errorMessage);
    }
    if (event.type === "tool_execution_start") {
      const s =
        this.findCall(event.toolCallId) ??
        this.create(
          "tool-call",
          `call-${event.toolCallId}`,
          printable(event.args),
          this.clock.wall(),
        );
      s.node.toolCallId = event.toolCallId;
      s.node.toolName = event.toolName;
      s.arguments = clone(event.args);
      this.calls.set(event.toolCallId, s.node.id);
      s.node.executionStartedAt = this.clock.wall();
      s.node.status = "Running";
      this.toolClock.set(event.toolCallId, this.clock.mono());
      this.touch(s);
      this.flush();
    }
    if (event.type === "tool_execution_update") {
      const s = this.findCall(event.toolCallId);
      if (s) {
        s.result = clone(event.partialResult);
        this.touch(s);
      }
    }
    if (event.type === "tool_execution_end") {
      const call = this.findCall(event.toolCallId);
      const start = this.toolClock.get(event.toolCallId);
      if (call) {
        call.node.status = event.isError ? "Failed" : "Completed";
        call.node.completedAt = this.clock.wall();
        call.node.durationMs =
          start === undefined ? null : Math.max(0, this.clock.mono() - start);
        call.result = clone(event.result);
        this.touch(call);
      }
      const s = this.create(
        "tool-result",
        `result-${event.toolCallId}`,
        outputText(event.result),
        this.clock.wall(),
        call?.node.requestId ?? null,
      );
      s.node.toolCallId = event.toolCallId;
      s.node.toolName = event.toolName;
      s.node.status = event.isError ? "Failed" : "Completed";
      s.node.completedAt = s.node.startedAt;
      s.node.durationMs = 0;
      s.raw = clone(event.result);
      s.result = clone(event.result);
      this.touch(s);
      this.toolClock.delete(event.toolCallId);
      this.flush();
    }
  }
  recordCompactionJob(jobId: string, phase: "running" | "ready" | "applied" | "discarded" | "cancelled" | "failed", startedAt: number): void {
    this.assertWritable();
    const id = `async-compaction-${jobId}`;
    const text = `Async compaction · ${phase}`;
    const stored = this.nodes.get(id) ?? this.create("state", id, text, startedAt, null);
    const previous = stored.raw as { generatedAt?: number } | null;
    const generatedAt = previous?.generatedAt ?? (phase === "ready" ? this.clock.wall() : undefined);
    stored.content = text;
    stored.raw = { jobId, phase, generatedAt };
    stored.node.status = phase === "running" ? "Running" : phase === "failed" ? "Failed" :
      phase === "cancelled" || phase === "discarded" ? "Interrupted" : "Completed";
    stored.node.completedAt = phase === "running" ? null : this.clock.wall();
    stored.node.durationMs = stored.node.completedAt === null ? null : Math.max(0, stored.node.completedAt - startedAt);
    this.touch(stored);
    this.flush();
  }

  /** Metadata only: hook stdin, commands and arbitrary output never enter the trace. */
  recordHook(record: import("../../shared/src/hooks").HookRunRecord): void {
    this.assertWritable();
    const id = `hook-${record.id}`;
    const text = `Hook · ${record.event} · ${record.scope}/${record.hookId}${record.agentId ? ` · ${record.agentId}` : ""} · ${record.code}`;
    const stored = this.nodes.get(id) ?? this.create("state", id, text, record.startedAt, null);
    stored.content = text;
    stored.node.status = record.status === "running" ? "Running" : record.status === "error" || record.status === "denied" ? "Failed" : "Completed";
    stored.node.completedAt = record.status === "running" ? null : record.startedAt + record.durationMs;
    stored.node.durationMs = record.durationMs;
    this.touch(stored);
    this.flush();
  }

  fail(message: string) {
    this.assertWritable();
    const previous = Array.from(this.nodes.entries.values()).at(-1);
    if (previous?.meta.node.summary === summary(message) && this.nodes.load(previous).content === message) return;
    const s = this.create(
      "error",
      `error-${this.sequence + 1}`,
      message,
      this.clock.wall(),
    );
    s.node.status = "Failed";
    this.touch(s);
    this.flush();
  }
  settle(status: TraceStatus) {
    this.assertWritable();
    for (const { meta: { request } } of this.requests.entries.values())
      if (request.status === "Running") this.finishRequest(request.id, status);
    for (const { meta: { node } } of this.nodes.entries.values())
      if (node.status === "Running" && !node.id.startsWith("async-compaction-")) {
        node.status = status === "Completed" ? "Interrupted" : status;
        node.completedAt = this.clock.wall();
        this.touchMetadata(node);
      }
    this.flush();
  }
  /** Raw branch entries preserve pre-compaction history and historical content order. */
  restoreHistory(entries: SessionEntry[]) {
    this.assertWritable();
    if (!this.needsHistory) return;
    const messages: AgentMessage[] = [];
    let requestId: string | null = null;
    let batched = false;
    for (const entry of entries) {
      if (this.dirtyNodes.size >= 16 && !this.writeWarning) {
        this.flush(false);
        batched = true;
      }
      if (entry.type !== "message") continue;
      const message = entry.message;
      messages.push(message as AgentMessage);
      const time = Date.parse(entry.timestamp);
      const at = Number.isFinite(time) ? time : null;
      if (message.role === "system") {
        this.context(messages, false);
        continue;
      }
      if (message.role === "user") {
        const text = outputText(message);
        const synthetic =
          isPlanExecutionPrompt(text) || isGoalContinuePrompt(text);
        if (!synthetic) this.turn++;
        const s = this.create(
          synthetic ? "state" : "user",
          `history-${entry.id}`,
          outputText(message),
          at,
          null,
        );
        s.raw = clone(message);
        s.source = {
          kind: "user",
          entryId: entry.id,
          timestamp: entry.timestamp,
        };
        s.node.status = "Completed";
        s.node.historical = true;
        this.touch(s);
      } else if (message.role === "assistant") {
        const contextId = this.lastContext ?? this.context(messages, false);
        requestId = `request-${this.requests.size + 1}`;
        const status: TraceStatus =
          message.stopReason === "error"
            ? "Failed"
            : message.stopReason === "aborted"
              ? "Interrupted"
              : "Completed";
        this.setRequest(requestId, {
          request: {
            id: requestId,
            number: this.requests.size + 1,
            turn: this.turn,
            model: `${message.provider}/${message.model}`,
            status,
            contextId,
            startedAt: null,
            completedAt: at,
            durationMs: null,
            firstTokenMs: null,
            generationMs: null,
            usage: usageOf(message),
          },
          blocks: clone(message.content),
        });
        message.content.forEach((part, index) => {
          const s = this.create(
            part.type === "toolCall"
              ? "tool-call"
              : part.type === "thinking"
                ? "thinking"
                : "assistant",
            `history-${entry.id}-${index}`,
            part.type === "toolCall"
              ? printable(part.arguments)
              : part.type === "thinking"
                ? part.thinking
                : part.text,
            at,
            requestId,
          );
          s.raw = clone(part);
          s.source = { entryId: entry.id, timestamp: entry.timestamp };
          s.node.status = status;
          s.node.historical = true;
          if (part.type === "toolCall") {
            s.node.toolCallId = part.id;
            s.node.toolName = part.name;
            s.arguments = clone(part.arguments);
            this.calls.set(part.id, s.node.id);
          }
          this.touch(s);
        });
      } else if (message.role === "toolResult") {
        const call = this.findCall(message.toolCallId);
        if (call) {
          call.result = clone(message);
          call.node.status = message.isError ? "Failed" : "Completed";
          this.touch(call);
        }
        const s = this.create(
          "tool-result",
          `history-${entry.id}`,
          outputText(message),
          at,
          call?.node.requestId ?? requestId,
        );
        s.node.toolCallId = message.toolCallId;
        s.node.toolName = message.toolName;
        s.node.status = message.isError ? "Failed" : "Completed";
        s.node.historical = true;
        s.raw = clone(message);
        s.result = clone(message);
        s.source = { entryId: entry.id, timestamp: entry.timestamp };
        this.touch(s);
      }
    }
    this.flush(!batched);
    if (batched) this.emitReplacement();
  }
  /** Remove abandoned turns only after the replacement file is committed. */
  rewindTo(turnIndex: number) {
    this.assertWritable();
    const nodes = new PayloadIndex("node", ({ node, contextId }) => ({ node, contextId }));
    const requests = new PayloadIndex("request", ({ request }) => ({ request }));
    const contexts = new PayloadIndex("context", ({ id }) => ({ id }));
    const needed = new Set<string>();
    for (const [id, entry] of this.nodes.entries) {
      if (entry.meta.node.turn > turnIndex) continue;
      nodes.entries.set(id, entry);
      if (entry.meta.contextId) needed.add(entry.meta.contextId);
    }
    for (const [id, entry] of this.requests.entries) {
      if (entry.meta.request.turn > turnIndex) continue;
      requests.entries.set(id, entry);
      needed.add(entry.meta.request.contextId);
    }
    for (const [id, entry] of this.contexts.entries) if (needed.has(id)) contexts.entries.set(id, entry);
    this.replaceTrace(nodes, requests, contexts, this.dirtyNodes, this.dirtyRequests, {
      turn: turnIndex, version: this.version + 1, sequence: this.sequence,
    });
  }

  forkTo(target: TraceRecorder, turnIndex: number) {
    target.assertWritable();
    const nodes = new PayloadIndex("node", ({ node, contextId }) => ({ node, contextId }));
    const requests = new PayloadIndex("request", ({ request }) => ({ request }));
    const contexts = new PayloadIndex("context", ({ id }) => ({ id }));
    for (const [id, entry] of target.nodes.entries) nodes.entries.set(id, entry);
    for (const [id, entry] of target.requests.entries) requests.entries.set(id, entry);
    for (const [id, entry] of target.contexts.entries) contexts.entries.set(id, entry);
    const dirtyNodes = new Set(target.dirtyNodes);
    const dirtyRequests = new Set(target.dirtyRequests);
    let { turn, sequence, version } = target;
    for (const [id, entry] of this.nodes.entries) {
      const { node } = entry.meta;
      if (node.turn > turnIndex + 1) continue;
      nodes.entries.set(id, { ...entry, meta: clone(entry.meta) });
      if (this.dirtyNodes.has(id)) dirtyNodes.add(id);
      turn = Math.max(turn, node.turn);
      sequence = Math.max(sequence, node.sequence);
      version = Math.max(version, node.version);
    }
    for (const [id, entry] of this.requests.entries) {
      if (entry.meta.request.turn > turnIndex + 1) continue;
      requests.entries.set(id, { ...entry, meta: clone(entry.meta) });
      if (this.dirtyRequests.has(id)) dirtyRequests.add(id);
    }
    const needed = new Set(Array.from(requests.entries.values(), ({ meta }) => meta.request.contextId));
    for (const { meta } of nodes.entries.values()) if (meta.contextId) needed.add(meta.contextId);
    for (const [id, entry] of this.contexts.entries) if (needed.has(id)) contexts.entries.set(id, { ...entry });
    target.replaceTrace(nodes, requests, contexts, dirtyNodes, dirtyRequests, { turn, sequence, version: version + 1 });
  }

  private replaceTrace(
    nodes: TraceRecorder["nodes"],
    requests: TraceRecorder["requests"],
    contexts: TraceRecorder["contexts"],
    dirtyNodes: ReadonlySet<string>,
    dirtyRequests: ReadonlySet<string>,
    counters: Extract<RecordEntry, { type: "reset" }>["value"],
  ) {
    const recorder = this;
    function* records(): IterableIterator<TraceWrite> {
      yield { data: { type: "reset", value: counters } };
      for (const entry of contexts.entries.values()) yield contexts.write(entry, true);
      for (const [id, entry] of nodes.entries) yield nodes.write(entry, !dirtyNodes.has(id));
      for (const [id, entry] of requests.entries) yield requests.write(entry, !dirtyRequests.has(id));
      for (const value of recorder.summaries.values()) yield { data: { type: "summary", value } };
      for (const value of recorder.agentRequests.values()) yield { data: { type: "agentRequest", value } };
    }
    try { this.log.replace(records()); }
    catch (error) { this.setWriteWarning(error); throw error; }
    this.nodes = nodes;
    this.requests = requests;
    this.contexts = contexts;
    this.version = counters.version;
    this.sequence = counters.sequence;
    this.turn = counters.turn;
    this.hasReset = true;
    this.currentRequest = null;
    this.requestClock.clear();
    this.toolClock.clear();
    this.requestPending = false;
    this.operation = null;
    this.rebuildLinks();
    this.dirtyNodes.clear();
    this.dirtyRequests.clear();
    this.dirtyContexts.clear();
    this.dirtySummaries.clear();
    this.dirtyAgentRequests.clear();
    this.clearTimer();
    this.writeWarning = null;
    this.emitReplacement();
  }

  private emitReplacement() {
    this.emit({ type: "trace", conversationId: this.conversationId, ...this.snapshot(), reset: true });
  }
  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
  private setWriteWarning(error: unknown) {
    this.writeWarning = `轨迹保存失败：${error instanceof Error ? error.message : String(error)}`;
  }
  private get hasDirtyRecords() {
    return Boolean(this.dirtyNodes.size || this.dirtyRequests.size || this.dirtyContexts.size ||
      this.dirtySummaries.size || this.dirtyAgentRequests.size);
  }
  private *pendingRecords(): IterableIterator<TraceWrite> {
    const indexed = <Type extends PayloadType, Meta extends object>(index: PayloadIndex<Type, Meta>, id: string, dirty: Set<string>): TraceWrite => {
      const { data, commit } = index.write(index.entries.get(id)!);
      return { data, commit: span => { commit?.(span); dirty.delete(id); } };
    };
    for (const id of this.dirtyContexts) yield indexed(this.contexts, id, this.dirtyContexts);
    for (const id of this.dirtyNodes) yield indexed(this.nodes, id, this.dirtyNodes);
    for (const id of this.dirtyRequests) yield indexed(this.requests, id, this.dirtyRequests);
    for (const id of this.dirtySummaries) yield {
      data: { type: "summary", value: this.summaries.get(id)! }, commit: () => { this.dirtySummaries.delete(id); },
    };
    for (const id of this.dirtyAgentRequests) yield {
      data: { type: "agentRequest", value: this.agentRequests.get(id)! }, commit: () => { this.dirtyAgentRequests.delete(id); },
    };
  }
  flush(notify = true) {
    if (this.flushing || this.retired) return;
    this.clearTimer();
    if (!this.hasDirtyRecords) return;
    this.flushing = true;
    const version = this.version;
    try {
      const changed = notify ? Array.from(this.dirtyNodes, id => this.nodes.entries.get(id)!.meta.node) : [];
      const requests = notify ? Array.from(this.dirtyRequests, id => this.requests.entries.get(id)!.meta.request) : [];
      const summaries = notify ? Array.from(this.dirtySummaries, id => this.summaries.get(id)!) : [];
      const agentRequests = notify ? Array.from(this.dirtyAgentRequests, id => this.agentRequests.get(id)!) : [];
      try {
        this.log.append(this.pendingRecords());
        this.writeWarning = null;
      } catch (error) { this.setWriteWarning(error); }
      if (notify) this.emit({
        type: "trace",
        conversationId: this.conversationId,
        version: this.version,
        nodes: changed.map(clone),
        requests: requests.map(clone),
        summaries: summaries.map(clone),
        agentRequests: agentRequests.map(clone),
        warning: this.warning,
      });
    } finally {
      this.flushing = false;
      if (this.hasDirtyRecords && (!this.writeWarning || this.version !== version)) this.schedule();
    }
  }
  /** Dirty data stays owned until it is saved; once retired, this instance cannot write again. */
  tryEvict(canRetire = () => true): boolean {
    if (this.flushing) return false;
    this.flush();
    if (this.hasDirtyRecords || this.writeWarning || !canRetire()) return false;
    this.retired = true;
    return true;
  }
  dispose() {
    this.flush();
  }
}

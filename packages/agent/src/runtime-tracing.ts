import type { AgentSession, AgentSessionEvent, SessionManager } from "@earendil-works/pi-coding-agent";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import type { Usage } from "@earendil-works/pi-ai";
import type { TraceUpdate } from "@vela/shared";
import { statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { TraceRecorder } from "./trace";
import type { TraceFileIndex } from "./trace-storage";

// The single-file headless CLI embeds this module as a data URL.
declare const VELA_TRACE_INDEX_WORKER_URL: string;

function scanInWorker(file: string, signal: AbortSignal): Promise<TraceFileIndex> {
  signal.throwIfAborted();
  const modulePath = import.meta.url.endsWith(".ts") ? "./trace-index-worker.ts" : "./trace-index-worker.mjs";
  const url = typeof VELA_TRACE_INDEX_WORKER_URL === "string"
    ? new URL(VELA_TRACE_INDEX_WORKER_URL) : new URL(modulePath, import.meta.url);
  return new Promise((resolve, reject) => {
    const worker = new Worker(url, { workerData: file });
    const stop = () => { void worker.terminate(); };
    signal.addEventListener("abort", stop, { once: true });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", code => {
      signal.removeEventListener("abort", stop);
      reject(new Error(`Trace index worker exited before returning an index (${code})`));
    });
  });
}

export interface ConversationTracesOptions {
  agentDir: string;
  emit: (event: TraceUpdate) => void;
  /** 懒创建的记录器从这个会话历史恢复已有轨迹；没有历史时返回 null。 */
  history: (conversationId: string) => SessionManager | null;
  coldLimit?: number;
}

interface RecorderEntry {
  recorder: TraceRecorder;
  leases: number;
}

export interface TraceLease {
  recorder: TraceRecorder;
  release: () => void;
}

/** 已挂接的会话持有租约，其余记录器仅保留在有界 LRU 中。写盘失败的记录器留待重试。 */
export class ConversationTraces {
  private readonly recorders = new Map<string, RecorderEntry>();
  private readonly cold = new Map<string, RecorderEntry>();
  private readonly coldLimit: number;
  private readonly opening = new Map<string, { index: Promise<TraceFileIndex | undefined>; readers: number }>();
  private readonly shutdown = new AbortController();
  private scanQueue: Promise<void> = Promise.resolve();
  private trimming = false;
  private trimQueued = false;
  private closed = false;

  constructor(private readonly options: ConversationTracesOptions) {
    this.coldLimit = options.coldLimit ?? 8;
  }

  file(conversationId: string): string {
    return join(this.options.agentDir, "traces", `${conversationId}.jsonl`);
  }

  has(conversationId: string): boolean {
    return this.recorders.has(conversationId);
  }

  /** Disk cleanup must also protect a file that is still being indexed. */
  inUse(conversationId: string): boolean {
    return this.has(conversationId) || this.opening.has(conversationId);
  }

  private async loadIndex(conversationId: string): Promise<TraceFileIndex | undefined> {
    const file = this.file(conversationId);
    const info = await stat(file).catch(() => null);
    // Small logs cost less to open in place than to start a worker.
    if (!info?.isFile() || info.size <= 256 * 1024) return undefined;
    // Bound memory use when several conversations open large traces at once.
    const scan = this.scanQueue.then(() => this.has(conversationId) ? undefined : scanInWorker(file, this.shutdown.signal));
    this.scanQueue = scan.then(() => {}, () => {});
    return scan;
  }

  /** Concurrent readers share a scan. A writer opened during the scan always wins. */
  async acquireAsync(conversationId: string): Promise<TraceLease> {
    if (this.closed || this.has(conversationId)) return this.acquire(conversationId);
    let opening = this.opening.get(conversationId);
    if (!opening) {
      opening = { index: this.loadIndex(conversationId), readers: 0 };
      this.opening.set(conversationId, opening);
    }
    opening.readers++;
    try {
      const index = await opening.index.catch(error => {
        if (!this.has(conversationId)) throw error;
        return undefined;
      });
      return this.acquire(conversationId, true, index);
    } finally {
      if (--opening.readers === 0) {
        this.opening.delete(conversationId);
        this.trimCold();
      }
    }
  }

  get(conversationId: string): TraceRecorder {
    const entry = this.pin(conversationId, true);
    this.release(conversationId, entry, conversationId);
    if (this.coldLimit === 0 && this.cold.has(conversationId) && !this.trimQueued) {
      this.trimQueued = true;
      queueMicrotask(() => {
        this.trimQueued = false;
        this.trimCold();
      });
    }
    return entry.recorder;
  }

  acquire(conversationId: string, restoreHistory = true, index?: TraceFileIndex): TraceLease {
    let entry: RecorderEntry | null = this.pin(conversationId, restoreHistory, index);
    return {
      recorder: entry.recorder,
      release: () => {
        if (!entry) return;
        const pinned = entry;
        entry = null;
        this.release(conversationId, pinned);
      },
    };
  }

  withRecorder<T>(conversationId: string, action: (recorder: TraceRecorder) => T): T {
    const lease = this.acquire(conversationId);
    try { return action(lease.recorder); }
    finally { lease.release(); }
  }

  fork(sourceId: string, targetId: string, turnIndex: number): void {
    this.withRecorder(sourceId, source => {
      const target = this.acquire(targetId, false);
      try { source.forkTo(target.recorder, turnIndex); }
      finally { target.release(); }
    });
  }

  private pin(conversationId: string, restoreHistory: boolean, index?: TraceFileIndex): RecorderEntry {
    if (this.closed) throw new Error("Conversation traces are closed");
    const loaded = this.recorders.get(conversationId);
    if (loaded) {
      loaded.leases++;
      this.cold.delete(conversationId);
      return loaded;
    }
    const file = this.file(conversationId);
    if (index?.source) {
      // A cleanup or import may have replaced the file while the worker was scanning it.
      const current = statSync(file, { throwIfNoEntry: false });
      const { dev, ino, size, mtimeMs } = index.source;
      if (!current || current.dev !== dev || current.ino !== ino || current.size !== size || current.mtimeMs !== mtimeMs) {
        throw new Error("Trace file changed while indexed");
      }
    }
    let openingEvents: TraceUpdate[] | null = [];
    const recorder = new TraceRecorder(conversationId, file, event => {
      if (openingEvents) openingEvents.push(event);
      else this.options.emit(event);
    }, undefined, index);
    const entry = { recorder, leases: 1 };
    this.recorders.set(conversationId, entry);
    const events = openingEvents;
    openingEvents = null;
    try {
      for (const event of events) this.options.emit(event);
      if (restoreHistory && recorder.needsHistory) {
        const manager = this.options.history(conversationId);
        if (manager) recorder.restoreHistory(manager.getBranch());
      }
      return entry;
    } catch (error) {
      this.release(conversationId, entry);
      throw error;
    }
  }

  private release(conversationId: string, entry: RecorderEntry, keep?: string): void {
    if (--entry.leases === 0) this.cold.set(conversationId, entry);
    this.trimCold(keep);
  }

  private trimCold(keep?: string): void {
    const limit = this.closed ? 0 : this.coldLimit;
    if (this.trimming || this.cold.size <= limit) return;
    this.trimming = true;
    try {
      for (const [id, entry] of [...this.cold]) {
        if (this.cold.size <= limit) break;
        if (id === keep || entry.leases > 0 || this.opening.has(id)) continue;
        if (!entry.recorder.tryEvict(() => entry.leases === 0 && this.recorders.get(id) === entry)) continue;
        this.cold.delete(id);
        this.recorders.delete(id);
      }
    } finally {
      this.trimming = false;
    }
  }

  dispose(): void {
    this.closed = true;
    this.shutdown.abort();
    for (const entry of this.recorders.values()) {
      if (entry.leases > 0) entry.recorder.dispose();
    }
    this.trimCold();
  }

  /** 严格写盘不需要构造完整轨迹快照。 */
  flushStrict(): void {
    let warning: string | null = null;
    for (const { recorder } of [...this.recorders.values()]) {
      recorder.flush();
      warning ??= recorder.saveWarning;
    }
    if (warning) throw new Error(warning);
    this.trimCold();
  }
}

export function meteredSummaryStream(stream: StreamFn, record: (usage: Usage) => void): StreamFn {
  return async (model, context, options) => {
    const response = await stream(model, context, options);
    const message = await response.result();
    if (message.usage) record(message.usage);
    return response;
  };
}

/** Compaction 使用原始 stream function 引用判断认证方式，结束后恢复主代理追踪。 */
export function subscribeTracedSession(
  session: AgentSession,
  { recorder, release }: TraceLease,
  onEvent: (event: AgentSessionEvent) => void,
  wrapForeground?: (stream: StreamFn) => StreamFn,
): () => void {
  const originalStream = session.agent.streamFunction;
  let activeStream: typeof originalStream | null = recorder.wrapStream(wrapForeground?.(originalStream) ?? originalStream);
  const tracedStream: typeof originalStream = (model, context, options) => (activeStream ?? originalStream)(model, context, options);
  session.agent.streamFunction = tracedStream;
  let unsubscribe: (() => void) | null = null;
  const detach = () => {
    if (!activeStream) return;
    activeStream = null;
    if (session.agent.streamFunction === tracedStream) session.agent.streamFunction = originalStream;
    try { unsubscribe?.(); }
    finally {
      unsubscribe = null;
      release();
    }
  };
  try {
    unsubscribe = session.subscribe(event => {
      if (!activeStream) return;
      if (event.type === "compaction_start") session.agent.streamFunction = originalStream;
      if (event.type === "compaction_end") session.agent.streamFunction = tracedStream;
      onEvent(event);
    });
  } catch (error) {
    detach();
    throw error;
  }
  return detach;
}

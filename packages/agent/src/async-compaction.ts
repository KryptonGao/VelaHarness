import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { getCurrentSystemMessage, type Usage } from "@earendil-works/pi-ai";
import {
  buildSessionProjection,
  convertToLlm,
  estimateTokens,
  prepareCompaction,
  type CompactionEntryDraft,
  type CompactionPreparation,
  type CompactionResult,
  type SessionBoundaryDraft,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";

export interface AsyncCompactionView {
  readonly sessionInstanceId: string;
  readonly historyEpoch: number;
  readonly requestContextKey: string;
  readonly entries: readonly SessionEntry[];
  readonly contextWindow: number;
  readonly reserveTokens: number;
  readonly contextOverheadTokens?: number;
}

export interface AsyncCompactionStart extends AsyncCompactionView {
  readonly taskId?: string;
  readonly settings: CompactionPreparation["settings"];
}

export interface AsyncCompactionJob {
  readonly jobId: string;
  readonly sessionInstanceId: string;
  readonly taskId: string | undefined;
  readonly historyEpoch: number;
  readonly cutoffEntryId: string;
  readonly firstKeptEntryId: string;
  readonly prefixFingerprint: string;
  readonly requestContextKey: string;
  readonly startedAt: number;
}

export interface AsyncCompactionSnapshot extends AsyncCompactionJob {
  readonly preparation: CompactionPreparation;
}

export type AsyncCompactionRequestResult =
  | { status: "completed"; result: CompactionResult }
  | { status: "failed" | "cancelled"; usage?: Usage; error?: unknown };

export interface AsyncCompactionSettlement extends AsyncCompactionJob {
  readonly status: "completed" | "failed" | "cancelled" | "discarded";
  readonly requestStatus: AsyncCompactionRequestResult["status"];
  readonly settledAt: number;
  readonly usage?: Usage;
  readonly error?: unknown;
}

export type AsyncCompactionState =
  | { readonly status: "idle" }
  | {
      readonly status: "running" | "ready" | "applied" | "discarded" | "failed" | "cancelled";
      readonly job: AsyncCompactionJob;
      readonly reason?: string;
    };

export interface AsyncCompactionOptions {
  request(snapshot: AsyncCompactionSnapshot, signal: AbortSignal): Promise<AsyncCompactionRequestResult>;
  onStateChange?(state: AsyncCompactionState): void;
  onSettled?(settlement: AsyncCompactionSettlement): void;
}

export interface AsyncCompactionDraft extends CompactionResult<Record<string, unknown>> {
  type: "compaction";
  preservePiDetails: true;
  asyncCompactionJobId: string;
  details: Record<string, unknown> & { velaAsyncCompactionJobId: string };
  usage?: never;
}

export interface AsyncCompactionWaitOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  customInstructions?: string;
}

type Projection = ReturnType<typeof buildSessionProjection>;
type ActiveJob = {
  job: AsyncCompactionJob;
  controller: AbortController;
  candidate?: AsyncCompactionDraft;
  retired?: "discarded" | "cancelled";
  completion: Promise<void>;
};

const DEFAULT_WAIT_MS = 1500;
const DRAFT_ORIGIN = Symbol("vela async compaction draft origin");

/** Start no higher than 65% of the effective window, at least 5% of that window below foreground compaction. */
export function asyncCompactThreshold(contextWindow: number, reserveTokens: number): number | null {
  if (!Number.isFinite(contextWindow) || !Number.isFinite(reserveTokens) || reserveTokens < 0) return null;
  const foregroundAt = contextWindow - reserveTokens;
  const growthMargin = Math.max(1, Math.ceil(contextWindow * 0.05));
  const threshold = Math.floor(Math.min(contextWindow * 0.65, foregroundAt - growthMargin));
  return threshold > 0 ? threshold : null;
}

function fingerprint(entries: readonly SessionEntry[], cutoff: number, projection: Projection): string {
  const prefixIds = new Set(entries.slice(0, cutoff + 1).map(entry => entry.id));
  const hash = createHash("sha256");
  for (const { sourceEntry, messages } of projection.entries) {
    if (!prefixIds.has(sourceEntry.id)) continue;
    const visible = convertToLlm(messages).map(message => {
      switch (message.role) {
        case "system":
          return { role: message.role, content: message.content, sections: message.sections, toolsAdded: message.toolsAdded, toolsRemoved: message.toolsRemoved };
        case "assistant":
          return { role: message.role, content: message.content, provider: message.provider, model: message.model, api: message.api };
        case "toolResult":
          return { role: message.role, content: message.content, toolCallId: message.toolCallId, toolName: message.toolName, isError: message.isError };
        default:
          return { role: message.role, content: message.content };
      }
    });
    if (visible.length) hash.update(JSON.stringify([sourceEntry.id, visible]));
  }
  return hash.digest("hex");
}

function compatibleProjection(job: AsyncCompactionJob, view: AsyncCompactionView): Projection | undefined {
  if (view.sessionInstanceId !== job.sessionInstanceId || view.historyEpoch !== job.historyEpoch ||
    view.requestContextKey !== job.requestContextKey) return undefined;
  const entries = view.entries;
  const cutoff = entries.findIndex(entry => entry.id === job.cutoffEntryId);
  const firstKept = entries.findIndex(entry => entry.id === job.firstKeptEntryId);
  if (firstKept < 0 || cutoff < firstKept || entries.slice(cutoff + 1).some(entry => entry.type === "compaction")) return undefined;
  const projection = buildSessionProjection([...entries]);
  if (!projection.entries.some(entry => entry.sourceEntry.id === job.firstKeptEntryId) ||
    fingerprint(entries, cutoff, projection) !== job.prefixFingerprint) return undefined;
  return projection;
}

function projectDrafts(entries: readonly SessionEntry[], drafts: readonly SessionBoundaryDraft[]): SessionEntry[] {
  const path = [...entries];
  const entryIds = new Set(path.map(entry => entry.id));
  let nextId = 0;
  for (const draft of drafts) {
    let id: string;
    do id = `__vela_async_compaction_preview_${nextId++}`;
    while (entryIds.has(id));
    entryIds.add(id);
    const base = { id, parentId: path.at(-1)?.id ?? null, timestamp: new Date(0).toISOString() };
    if (draft.type === "compaction") {
      const systemMessage = getCurrentSystemMessage(buildSessionProjection(path).messages);
      path.push({ ...draft, ...base, firstKeptEntryId: draft.firstKeptEntryId ?? id, tokensBefore: 0, systemMessage });
    } else {
      path.push({ ...draft, ...base });
    }
  }
  return path;
}

function fits(view: AsyncCompactionView, finalDrafts: readonly SessionBoundaryDraft[]): boolean {
  const limit = view.contextWindow - view.reserveTokens;
  if (!Number.isFinite(limit) || limit <= 0) return false;
  const projection = buildSessionProjection(projectDrafts(view.entries, finalDrafts));
  const tokens = convertToLlm(projection.messages).reduce((total, message) => total + estimateTokens(message), 0);
  return tokens + Math.max(0, view.contextOverheadTokens ?? 0) <= limit;
}

function detailsJobId(details: unknown): unknown {
  return details && typeof details === "object" && "velaAsyncCompactionJobId" in details
    ? details.velaAsyncCompactionJobId
    : undefined;
}

function tagged(draft: SessionBoundaryDraft): boolean {
  return draft.type === "compaction" &&
    (DRAFT_ORIGIN in draft || "asyncCompactionJobId" in draft || detailsJobId(draft.details) !== undefined);
}

function belongsTo(draft: SessionBoundaryDraft, candidate: AsyncCompactionDraft | undefined, jobId: string): boolean {
  if (draft.type !== "compaction") return false;
  if (DRAFT_ORIGIN in draft) return draft[DRAFT_ORIGIN] === jobId;
  if (tagged(draft)) return detailsJobId(draft.details) === jobId ||
    ("asyncCompactionJobId" in draft && draft.asyncCompactionJobId === jobId);
  return !!candidate && draft.summary === candidate.summary && draft.firstKeptEntryId === candidate.firstKeptEntryId;
}

function matches(candidate: AsyncCompactionDraft, entry: Pick<CompactionEntryDraft, "summary" | "firstKeptEntryId" | "details" | "usage">): boolean {
  return entry.usage === undefined && candidate.summary === entry.summary && candidate.firstKeptEntryId === entry.firstKeptEntryId &&
    isDeepStrictEqual(candidate.details, entry.details);
}

function waitForJob(job: ActiveJob, signal: AbortSignal | undefined, timeoutMs: number): Promise<boolean> {
  return new Promise(resolve => {
    const jobSignal = job.controller.signal;
    const finish = (completed: boolean) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancelled);
      jobSignal.removeEventListener("abort", cancelled);
      resolve(completed);
    };
    const cancelled = () => finish(false);
    const timer = setTimeout(cancelled, timeoutMs);
    if (signal?.aborted || jobSignal.aborted) {
      cancelled();
      return;
    }
    signal?.addEventListener("abort", cancelled, { once: true });
    jobSignal.addEventListener("abort", cancelled, { once: true });
    void job.completion.then(() => finish(true), cancelled);
  });
}

export class AsyncCompactionController {
  private currentState: AsyncCompactionState = Object.freeze({ status: "idle" });
  private active?: ActiveJob;
  private closed = false;

  constructor(private readonly options: AsyncCompactionOptions) {}

  get state(): AsyncCompactionState {
    return this.currentState;
  }

  start(input: AsyncCompactionStart): AsyncCompactionSnapshot | undefined {
    if (this.closed || this.active || !input.settings.enabled) return undefined;
    const cutoffEntryId = input.entries.at(-1)?.id;
    if (!cutoffEntryId) return undefined;
    const entries = [...input.entries];
    const preparation = prepareCompaction(entries, { ...input.settings });
    if (!preparation) return undefined;
    const captured = structuredClone(preparation);
    const job: AsyncCompactionJob = Object.freeze({
      jobId: randomUUID(),
      sessionInstanceId: input.sessionInstanceId,
      taskId: input.taskId,
      historyEpoch: input.historyEpoch,
      cutoffEntryId,
      firstKeptEntryId: captured.firstKeptEntryId,
      prefixFingerprint: fingerprint(entries, entries.length - 1, buildSessionProjection(entries)),
      requestContextKey: input.requestContextKey,
      startedAt: Date.now(),
    });
    const snapshot: AsyncCompactionSnapshot = Object.freeze({ ...job, get preparation() { return structuredClone(captured); } });
    const active: ActiveJob = {
      job,
      controller: new AbortController(),
      completion: Promise.resolve().then(() => this.run(active, snapshot)),
    };
    this.active = active;
    this.setState("running", job);
    return snapshot;
  }

  invalidate(view: AsyncCompactionView): void {
    const active = this.active;
    if (active && !compatibleProjection(active.job, view)) this.retire(active, "discarded", "incompatible snapshot");
  }

  cancel(reason = "cancelled"): void {
    if (this.active) this.retire(this.active, "cancelled", reason);
  }

  close(reason = "closed"): void {
    this.closed = true;
    this.cancel(reason);
  }

  candidateFor(view: AsyncCompactionView): AsyncCompactionDraft | undefined {
    this.invalidate(view);
    const active = this.active;
    if (!active?.candidate) return undefined;
    if (!fits(view, [active.candidate])) {
      this.retire(active, "discarded", "candidate does not fit");
      return undefined;
    }
    const offered = { ...structuredClone(active.candidate), [DRAFT_ORIGIN]: active.job.jobId };
    return offered;
  }

  async waitForCandidate(getView: () => AsyncCompactionView | undefined, options: AsyncCompactionWaitOptions = {}): Promise<AsyncCompactionDraft | undefined> {
    const { signal, customInstructions, timeoutMs = DEFAULT_WAIT_MS } = options;
    if (signal?.aborted || customInstructions?.trim()) return undefined;
    const initialView = getView();
    if (!initialView) return undefined;
    this.invalidate(initialView);
    const active = this.active;
    if (!active) return undefined;
    if (active.candidate) return this.candidateFor(initialView);
    if (!(timeoutMs > 0) || !await waitForJob(active, signal, Math.min(timeoutMs, 2_147_483_647)) ||
      signal?.aborted || this.active !== active) return undefined;
    const currentView = getView();
    return currentView && this.candidateFor(currentView);
  }

  guard(view: AsyncCompactionView | undefined, finalDrafts: readonly SessionBoundaryDraft[]): SessionBoundaryDraft[] {
    const active = this.active;
    const candidate = active?.candidate;
    const isAsyncDraft = (draft: SessionBoundaryDraft) => tagged(draft) ||
      (active !== undefined && belongsTo(draft, candidate, active.job.jobId));
    const taggedDrafts = finalDrafts.filter(isAsyncDraft);
    if (taggedDrafts.length === 0) return [...finalDrafts];
    const remaining = finalDrafts.filter(draft => !isAsyncDraft(draft));
    const draft = taggedDrafts[0];
    const valid = active && candidate && view && taggedDrafts.length === 1 && draft?.type === "compaction" &&
      belongsTo(draft, candidate, active.job.jobId) && matches(candidate, draft) &&
      draft.preservePiDetails === true &&
      "asyncCompactionJobId" in draft && draft.asyncCompactionJobId === active.job.jobId &&
      "tokensBefore" in draft && draft.tokensBefore === candidate.tokensBefore &&
      !remaining.some(other => other.type === "compaction") &&
      compatibleProjection(active.job, { ...view, entries: projectDrafts(view.entries, remaining) }) &&
      fits(view, finalDrafts);
    if (valid) return [...finalDrafts];
    if (active && taggedDrafts.some(item => belongsTo(item, candidate, active.job.jobId))) {
      this.retire(active, "discarded", "final draft rejected");
    }
    return remaining;
  }

  acknowledge(entry: SessionEntry): boolean {
    const active = this.active;
    if (!active?.candidate || entry.type !== "compaction" || entry.fromHook !== false || !matches(active.candidate, entry)) return false;
    this.active = undefined;
    this.setState("applied", active.job);
    return true;
  }

  private setState(status: Exclude<AsyncCompactionState["status"], "idle">, job: AsyncCompactionJob, reason?: string): void {
    this.currentState = Object.freeze({ status, job, reason });
    this.options.onStateChange?.(this.currentState);
  }

  private retire(active: ActiveJob, status: "discarded" | "cancelled", reason: string): void {
    this.active = undefined;
    active.retired = status;
    try {
      this.setState(status, active.job, reason);
    } finally {
      active.controller.abort(reason);
    }
  }

  private async run(active: ActiveJob, snapshot: AsyncCompactionSnapshot): Promise<void> {
    const { job, controller } = active;
    const signal = controller.signal;
    let outcome: AsyncCompactionRequestResult;
    try {
      outcome = signal.aborted ? { status: "cancelled" } : await this.options.request(snapshot, signal);
    } catch (error) {
      outcome = { status: signal.aborted ? "cancelled" : "failed", error };
    }
    const usage = outcome.status === "completed" ? outcome.result.usage : outcome.usage;
    let status: AsyncCompactionSettlement["status"] = active.retired ?? outcome.status;
    let error = outcome.status === "completed" ? undefined : outcome.error;
    if (this.active === active && outcome.status === "completed") {
      const result = outcome.result;
      try {
        if (!result.summary.trim() || result.firstKeptEntryId !== job.firstKeptEntryId ||
          !Number.isFinite(result.tokensBefore) || result.tokensBefore < 0) throw new Error("Invalid compaction result");
        const resultDetails = result.details === undefined ? {} :
          result.details && typeof result.details === "object" && !Array.isArray(result.details) ? result.details : { resultDetails: result.details };
        active.candidate = structuredClone({
          type: "compaction",
          preservePiDetails: true,
          asyncCompactionJobId: job.jobId,
          summary: result.summary,
          firstKeptEntryId: result.firstKeptEntryId,
          tokensBefore: result.tokensBefore,
          details: { ...resultDetails, velaAsyncCompactionJobId: job.jobId },
        });
      } catch (cause) {
        error = cause;
        status = "failed";
      }
    }
    try {
      if (this.active === active) {
        if (active.candidate) {
          this.setState("ready", job);
        } else {
          this.active = undefined;
          this.setState(status === "cancelled" ? "cancelled" : "failed", job, error instanceof Error ? error.message : undefined);
        }
      }
    } finally {
      this.options.onSettled?.({ ...job, status, requestStatus: outcome.status, settledAt: Date.now(), usage, error });
    }
  }
}

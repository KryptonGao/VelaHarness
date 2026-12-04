import { createHash, randomUUID } from "node:crypto";
import type { Api, Model } from "@earendil-works/pi-ai";
import { estimateTokens, type AgentSession, type AgentSessionEvent, type ExtensionAPI, type ExtensionFactory, type SessionBeforeCompactEvent } from "@earendil-works/pi-coding-agent";
import type { AsyncCompactionMetrics, AsyncCompactionUpdate, ProjectInstructionSettings } from "@vela/shared";
import { AsyncCompactionController, asyncCompactThreshold, type AsyncCompactionJob, type AsyncCompactionSettlement, type AsyncCompactionState, type AsyncCompactionView } from "./async-compaction";
import { requestAsyncCompaction } from "./async-compaction-request";
import { projectInstructionUsage } from "./project-instructions";

interface Host {
  allowed(): boolean;
  projectInstructions(): ProjectInstructionSettings;
  taskId(): string | undefined;
  track(job: AsyncCompactionJob, model: Model<Api>): (result: AsyncCompactionSettlement) => void;
  trace(state: Exclude<AsyncCompactionState, { status: "idle" }>): void;
  publish(update: AsyncCompactionUpdate | null): void;
}

export class RootAsyncCompaction {
  private readonly instanceId = randomUUID();
  private historyEpoch = 0;
  private session?: AgentSession;
  private api?: ExtensionAPI;
  private enabled = false;
  private closed = false;
  private unsubscribers: (() => void)[] = [];
  private foregroundAt?: number;
  private waiting = false;
  private generationMs = 0;
  private lastCompaction?: AsyncCompactionMetrics;
  private readonly jobs = new Map<string, {
    model: Model<Api>; thinking: AgentSession["thinkingLevel"]; settle(result: AsyncCompactionSettlement): void;
    done: Promise<void>; resolve(): void;
  }>();
  private readonly controller = new AsyncCompactionController({
    request: async (snapshot, signal) => {
      const job = this.jobs.get(snapshot.jobId);
      if (!job || !this.session || this.closed) return { status: "cancelled" };
      return requestAsyncCompaction(this.session, job.model, job.thinking, snapshot, signal);
    },
    onStateChange: state => this.stateChanged(state),
    onSettled: result => {
      const job = this.jobs.get(result.jobId);
      if (!job) return;
      try { job.settle(result); }
      finally { this.jobs.delete(result.jobId); job.resolve(); }
    },
  });

  constructor(private readonly host: Host) {}

  readonly extension: ExtensionFactory = api => {
    this.removeHandlers();
    this.api = api;
    this.installHandlers();
  };

  attach(session: AgentSession, enabled: boolean): void {
    this.session = session;
    this.setEnabled(enabled);
  }

  setEnabled(enabled: boolean): void {
    if (this.closed || enabled === this.enabled) return;
    this.enabled = enabled;
    if (enabled) {
      this.session?.setCompactionCommitGuard((draft, context) => {
        const checkpoint = context.source === "turn_end" || (context.source === "session_before_compact" && !context.customInstructions?.trim());
        const accepted = this.controller.guard(checkpoint ? this.view() : undefined, context.drafts).includes(draft);
        if (!accepted && context.source === "session_before_compact" && this.available()) {
          this.waiting = true;
          this.publish();
        }
        return accepted;
      });
      this.installHandlers();
    } else {
      this.removeHandlers();
      this.cancel("experiment disabled");
      this.foregroundAt = undefined;
      this.waiting = false;
    }
    this.publish();
  }

  private installHandlers(): void {
    if (!this.enabled || !this.api || this.closed) return;
    const api = this.api;
    this.unsubscribers.push(
      api.on("turn_start", () => { this.schedule(); }),
      api.on("turn_end", event => {
        if (event.outcome !== "completed") return;
        if (this.controller.state.status === "ready") {
          const view = this.view();
          const candidate = view && this.controller.candidateFor(view);
          if (candidate) return { entries: [...event.entries, candidate] };
        }
        this.schedule();
      }),
      api.on("session_before_compact", event => this.beforeCompact(event)),
      api.on("session_before_tree", () => this.historyChanged()),
      api.on("session_before_fork", () => this.historyChanged()),
      api.on("session_before_switch", () => this.historyChanged()),
      api.on("model_select", () => this.revalidate()),
      api.on("thinking_level_select", () => this.revalidate()),
    );
  }

  private removeHandlers(): void { for (const remove of this.unsubscribers.splice(0)) remove(); }

  private available(): boolean {
    const session = this.session;
    return Boolean(this.enabled && !this.closed && session?.model && session.model.api !== "pi-virtual" &&
      session.settingsManager.getCompactionSettings(session.model).enabled && this.host.allowed());
  }

  get threshold(): number | null {
    const session = this.session;
    if (!this.enabled || this.closed || !session?.model || session.model.api === "pi-virtual") return null;
    const settings = session.settingsManager.getCompactionSettings(session.model);
    return settings.enabled ? asyncCompactThreshold(session.model.contextWindow, settings.reserveTokens) : null;
  }

  private view(): AsyncCompactionView | undefined {
    const session = this.session;
    const model = session?.model;
    if (!session || !model || !this.available()) return undefined;
    const settings = session.settingsManager.getCompactionSettings(model);
    const requestContextKey = createHash("sha256").update(JSON.stringify([model, session.thinkingLevel, settings])).digest("hex");
    return { sessionInstanceId: this.instanceId, historyEpoch: this.historyEpoch, requestContextKey,
      entries: session.sessionManager.getBranch(), contextWindow: model.contextWindow, reserveTokens: settings.reserveTokens,
      contextOverheadTokens: projectInstructionUsage(session.sessionManager, this.host.projectInstructions()).compacted };
  }

  private schedule(): void {
    if (!this.available() || this.controller.state.status === "running" || this.controller.state.status === "ready") return;
    const session = this.session!;
    const start = this.threshold;
    const tokens = session.getContextUsage()?.tokens;
    const settings = session.settingsManager.getCompactionSettings(session.model);
    if (start === null || tokens == null || tokens < start || tokens >= session.model!.contextWindow - settings.reserveTokens) return;
    const view = this.view();
    if (view) this.controller.start({ ...view, settings, taskId: this.host.taskId() });
  }

  private async beforeCompact(event: SessionBeforeCompactEvent) {
    if (!this.available()) return;
    if (!event.customInstructions?.trim() && !event.signal.aborted) {
      if (this.controller.state.status === "running" && event.reason !== "manual") {
        this.waiting = true;
        this.publish();
      }
      const candidate = await this.controller.waitForCandidate(() => this.view(), {
        signal: event.signal, ...(event.reason === "manual" ? { timeoutMs: 0 } : {}),
      });
      if (candidate && !event.signal.aborted) return { compaction: candidate };
    }
    if (this.closed || event.signal.aborted) return { cancel: true };
    this.cancel("foreground compaction");
    if (!event.signal.aborted && this.available()) { this.waiting = true; this.publish(); }
  }

  private projectedTokens(estimate?: number): number {
    const manager = this.session!.sessionManager;
    const conversation = estimate ?? manager.buildSessionProjection().messages.reduce((tokens, message) => tokens + estimateTokens(message), 0);
    return conversation + projectInstructionUsage(manager, this.host.projectInstructions()).visible;
  }

  handle(event: AgentSessionEvent): void {
    if (!this.enabled || this.closed) return;
    if (event.type === "entry_appended") {
      if (event.entry.type === "context_edit") queueMicrotask(() => this.revalidate());
      if (event.entry.type !== "compaction") return;
      this.historyEpoch++;
      if (this.controller.acknowledge(event.entry)) {
        this.lastCompaction = { beforeTokens: event.entry.tokensBefore,
          afterTokens: this.projectedTokens(),
          durationMs: this.generationMs };
        this.foregroundAt = undefined;
        this.waiting = false;
        this.publish();
      } else this.revalidate();
    } else if (event.type === "compaction_start") {
      this.foregroundAt = Date.now();
    } else if (event.type === "compaction_end") {
      if (event.result && this.foregroundAt !== undefined) this.lastCompaction = {
        beforeTokens: event.result.tokensBefore, afterTokens: this.projectedTokens(event.result.estimatedTokensAfter),
        durationMs: Math.max(0, Date.now() - this.foregroundAt),
      };
      this.foregroundAt = undefined;
      this.waiting = false;
      this.publish();
    }
  }

  cancel(reason: string): void { this.controller.cancel(reason); }
  historyChanged(): void { this.historyEpoch++; this.revalidate(); }
  revalidate(): void {
    if (this.controller.state.status !== "ready" && this.controller.state.status !== "running") return;
    const view = this.view();
    if (view) this.controller.invalidate(view); else this.cancel("no longer available");
  }

  get update(): AsyncCompactionUpdate | null {
    if (!this.enabled || this.closed) return null;
    const { status } = this.controller.state;
    return { status: this.waiting ? "waiting" : status === "running" || status === "ready" ? status : "idle",
      ...(this.lastCompaction ? { lastCompaction: this.lastCompaction } : {}) };
  }
  private publish(): void { this.host.publish(this.update); }

  private stateChanged(state: AsyncCompactionState): void {
    if (state.status === "idle") return;
    if (state.status === "running") {
      const model = this.session!.model!;
      let resolve!: () => void;
      const done = new Promise<void>(finish => { resolve = finish; });
      this.jobs.set(state.job.jobId, { model: structuredClone(model), thinking: this.session!.thinkingLevel,
        settle: this.host.track(state.job, model), done, resolve });
    }
    if (state.status === "ready") this.generationMs = Math.max(0, Date.now() - state.job.startedAt);
    this.host.trace(state);
    if (state.status !== "applied") this.publish();
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.foregroundAt !== undefined) this.session?.abortCompaction();
    this.removeHandlers();
    this.controller.close();
    await Promise.all(Array.from(this.jobs.values(), job => job.done));
  }
}

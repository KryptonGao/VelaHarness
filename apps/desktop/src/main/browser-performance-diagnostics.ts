/// <reference lib="dom" />
import { randomUUID } from "node:crypto";
import { BrowserCdpError } from "./browser-cdp-error";

const MAX_FRAMES = 300;
const MAX_LONG_FRAMES = 100;
const MAX_SCRIPTS_PER_FRAME = 5;
const MAX_SCRIPTS_TO_INSPECT = 64;
const TRACE_WORLD = "vela-performance-trace";

type FrameSample = { atMs: number; intervalMs: number };
type ScriptSample = { durationMs: number; sourceUrl?: string; functionName?: string };
type LongFrame = { atMs: number; durationMs: number; blockingDurationMs?: number; scripts: ScriptSample[]; scriptsTruncated: boolean };
type TraceCoverage = {
  visibility: "visible" | "hidden" | "mixed" | "unknown";
  frameSampling: "sampled" | "insufficient-samples" | "no-samples" | "unavailable";
  longAnimationFrames: "observed" | "unsupported" | "unavailable";
};
type TraceResult = { durationMs: number; frames: FrameSample[]; longAnimationFrames: LongFrame[]; truncated: boolean; coverage: TraceCoverage };
type ScriptTiming = { duration: number; windowAttribution?: string; sourceURL?: string; sourceFunctionName?: string };
type LongFrameTiming = PerformanceEntry & { blockingDuration?: number; scripts?: readonly ScriptTiming[] };
type TraceSlot = { token: string; cancel: () => void };
type TraceContext = typeof globalThis & { __velaPerformanceTrace?: TraceSlot };
type TraceCommand = (method: "Page.createIsolatedWorld" | "Runtime.evaluate", params: Record<string, unknown>, signal: AbortSignal) => Promise<any>;
type CleanupCommand = (params: Record<string, unknown>) => Promise<any>;

function describeScript(durationMs: number, rawUrl: unknown, rawName: unknown): ScriptSample {
  if (typeof rawUrl !== "string" || rawUrl.length > 4096 || !/^https?:\/\//i.test(rawUrl)) return { durationMs };
  try {
    const url = new URL(rawUrl);
    const sourceUrl = `${url.origin}${url.pathname}`;
    if (sourceUrl.length > 256) return { durationMs };
    const functionName = typeof rawName === "string" && /^[A-Za-z_$][A-Za-z0-9_$.]{0,79}$/.test(rawName) ? rawName : undefined;
    return { durationMs, sourceUrl, ...(functionName === undefined ? {} : { functionName }) };
  } catch { return { durationMs }; }
}

function sampleDocument(token: string, durationMs: number, maxFrames: number, maxLongFrames: number, maxScripts: number,
                        maxScriptsToInspect: number, redactScript: typeof describeScript): Promise<TraceResult | null> {
  const scope = globalThis as TraceContext;
  scope.__velaPerformanceTrace?.cancel();
  return new Promise(resolve => {
    const startedAt = performance.now();
    const frames: FrameSample[] = [], longAnimationFrames: LongFrame[] = [];
    let previousAt = 0, truncated = false;
    let seenVisible = false, seenHidden = false;
    const markVisibility = () => {
      seenVisible ||= document.visibilityState === "visible";
      seenHidden ||= document.visibilityState === "hidden";
    };
    let frame: number | undefined;
    let canSampleFrames = typeof requestAnimationFrame === "function" && typeof cancelAnimationFrame === "function";
    let observer: PerformanceObserver | undefined;
    let longFrameCoverage: TraceCoverage["longAnimationFrames"] = "unsupported";
    const recordLongFrames = (entries: PerformanceEntry[]) => {
      for (const entry of entries as LongFrameTiming[]) {
        const atMs = entry.startTime - startedAt;
        if (atMs < 0 || atMs + entry.duration > durationMs) continue;
        if (longAnimationFrames.length >= maxLongFrames) { truncated = true; return; }
        const candidates = entry.scripts;
        const ownScripts: ScriptTiming[] = [];
        for (let index = 0; candidates && index < Math.min(candidates.length, maxScriptsToInspect); index++) {
          const script = candidates[index];
          if (script?.windowAttribution === "self" && Number.isFinite(script.duration) && script.duration > 0 && script.duration <= durationMs) {
            ownScripts.push(script);
          }
        }
        ownScripts.sort((left, right) => right.duration - left.duration);
        const scripts = ownScripts.slice(0, maxScripts).map(script => redactScript(script.duration, script.sourceURL, script.sourceFunctionName));
        const scriptsTruncated = ownScripts.length > maxScripts || (candidates?.length ?? 0) > maxScriptsToInspect;
        truncated ||= scriptsTruncated;
        longAnimationFrames.push({ atMs, durationMs: entry.duration, blockingDurationMs: entry.blockingDuration, scripts, scriptsTruncated });
      }
    };
    const finish = (cancelled: boolean) => {
      clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", markVisibility);
      if (observer) {
        if (!cancelled) recordLongFrames(observer.takeRecords());
        observer.disconnect();
      }
      if (scope.__velaPerformanceTrace?.token === token) delete scope.__velaPerformanceTrace;
      if (cancelled) { resolve(null); return; }
      markVisibility();
      const coverage: TraceCoverage = {
        visibility: seenVisible ? (seenHidden ? "mixed" : "visible") : (seenHidden ? "hidden" : "unknown"),
        frameSampling: !canSampleFrames ? "unavailable" : frames.length >= 2 ? "sampled" : frames.length === 1 ? "insufficient-samples" : "no-samples",
        longAnimationFrames: longFrameCoverage,
      };
      resolve({ durationMs, frames, longAnimationFrames, truncated, coverage });
    };
    const scheduleFrame = () => {
      try { frame = requestAnimationFrame(recordFrame); }
      catch { canSampleFrames = false; }
    };
    const recordFrame = (timestamp: number) => {
      frame = undefined;
      const atMs = timestamp - startedAt;
      if (atMs > durationMs) return;
      if (atMs >= previousAt) {
        if (frames.length >= maxFrames) { truncated = true; return; }
        frames.push({ atMs, intervalMs: atMs - previousAt });
        previousAt = atMs;
      }
      scheduleFrame();
    };
    const timer = setTimeout(() => finish(false), durationMs);
    scope.__velaPerformanceTrace = { token, cancel: () => finish(true) };
    markVisibility();
    document.addEventListener("visibilitychange", markVisibility);
    if (canSampleFrames) scheduleFrame();
    try {
      if (typeof PerformanceObserver === "function" && PerformanceObserver.supportedEntryTypes?.includes("long-animation-frame")) {
        observer = new PerformanceObserver(list => recordLongFrames(list.getEntries()));
        observer.observe({ type: "long-animation-frame" });
        longFrameCoverage = "observed";
      }
    } catch {
      observer?.disconnect();
      observer = undefined;
      longFrameCoverage = "unavailable";
    }
  });
}

function cancelDocument(token: string): void {
  const slot = (globalThis as TraceContext).__velaPerformanceTrace;
  if (slot?.token === token) slot.cancel();
}

function requireTopLevel(method: string, frameId?: string) {
  if (frameId !== undefined) throw new BrowserCdpError("INVALID_ARGUMENT", `${method} applies only to a top-level tab`);
}

function finite(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value); }

function numericFields<T extends string>(source: any, fields: readonly T[]): Record<T, number> {
  const result = {} as Record<T, number>;
  for (const field of fields) {
    const value: unknown = source?.[field];
    if (!finite(value)) throw new BrowserCdpError("DIAGNOSTIC_FAILED", "Browser did not return CSS layout metrics");
    result[field] = value;
  }
  return result;
}

export async function getLayoutDiagnostic(args: unknown[], frameId: string | undefined, read: () => Promise<any>) {
  requireTopLevel("diagnostics.layout", frameId);
  if (args.length) throw new BrowserCdpError("INVALID_ARGUMENT", "diagnostics.layout takes no arguments");
  const data = await read();
  return {
    layoutViewport: numericFields(data?.cssLayoutViewport, ["pageX", "pageY", "clientWidth", "clientHeight"]),
    visualViewport: numericFields(data?.cssVisualViewport, ["offsetX", "offsetY", "pageX", "pageY", "clientWidth", "clientHeight", "scale"]),
    contentSize: numericFields(data?.cssContentSize, ["x", "y", "width", "height"]),
  };
}

function parseDuration(args: unknown[]): number {
  const options = args[0];
  if (args.length === 0 || args.length === 1 && options === undefined) return 1000;
  if (args.length === 1 && options && typeof options === "object" && !Array.isArray(options) &&
      Object.keys(options).every(key => key === "durationMs")) {
    const { durationMs } = options as { durationMs?: unknown };
    if (durationMs === undefined) return 1000;
    if (typeof durationMs === "number" && Number.isInteger(durationMs) && durationMs >= 100 && durationMs <= 5000) return durationMs;
  }
  throw new BrowserCdpError("INVALID_ARGUMENT", "performance.trace expects {durationMs?: integer from 100 to 5000}");
}

function decodeTrace(result: any, durationMs: number): TraceResult {
  const data = result?.result?.value;
  const { visibility, frameSampling, longAnimationFrames: longFrameCoverage } = data?.coverage ?? {};
  if (result?.exceptionDetails || data?.durationMs !== durationMs || typeof data.truncated !== "boolean" ||
      !Array.isArray(data.frames) || data.frames.length > MAX_FRAMES ||
      !Array.isArray(data.longAnimationFrames) || data.longAnimationFrames.length > MAX_LONG_FRAMES ||
      !["visible", "hidden", "mixed", "unknown"].includes(visibility) ||
      !["sampled", "insufficient-samples", "no-samples", "unavailable"].includes(frameSampling) ||
      !["observed", "unsupported", "unavailable"].includes(longFrameCoverage)) {
    throw new BrowserCdpError("DIAGNOSTIC_FAILED", "Browser did not return a valid performance trace");
  }
  const inWindow = (value: unknown): value is number => finite(value) && value >= 0 && value <= durationMs;
  const frames = data.frames.map((sample: any) => {
    if (!inWindow(sample?.atMs) || !inWindow(sample.intervalMs)) throw new BrowserCdpError("DIAGNOSTIC_FAILED", "Invalid performance frame sample");
    return { atMs: sample.atMs, intervalMs: sample.intervalMs };
  });
  const longAnimationFrames = data.longAnimationFrames.map((sample: any) => {
    if (!inWindow(sample?.atMs) || !inWindow(sample.durationMs) ||
        (sample.blockingDurationMs !== undefined && !inWindow(sample.blockingDurationMs)) ||
        !Array.isArray(sample.scripts) || sample.scripts.length > MAX_SCRIPTS_PER_FRAME || typeof sample.scriptsTruncated !== "boolean") {
      throw new BrowserCdpError("DIAGNOSTIC_FAILED", "Invalid long animation frame sample");
    }
    const scripts = sample.scripts.map((script: any) => {
      if (!inWindow(script?.durationMs) || script.durationMs <= 0) throw new BrowserCdpError("DIAGNOSTIC_FAILED", "Invalid script sample");
      return describeScript(script.durationMs, script.sourceUrl, script.functionName);
    });
    const { atMs, durationMs: elapsed, blockingDurationMs, scriptsTruncated } = sample;
    return { atMs, durationMs: elapsed, ...(blockingDurationMs === undefined ? {} : { blockingDurationMs }), scripts, scriptsTruncated };
  });
  return { durationMs, frames, longAnimationFrames, truncated: data.truncated, coverage: { visibility, frameSampling, longAnimationFrames: longFrameCoverage } };
}

type Capture = { abort: AbortController; error?: Error; contextId?: number; cancelInPage?: () => void };

export class BrowserPerformanceTrace {
  private active?: Capture;
  private context?: { id: number; uniqueId: string; frameId: string };

  contextCreated(context: any) {
    if (context?.name !== TRACE_WORLD || context.auxData?.type !== "isolated" ||
        !Number.isSafeInteger(context.id) || typeof context.uniqueId !== "string" || !context.uniqueId ||
        typeof context.auxData.frameId !== "string") return;
    this.context = { id: context.id, uniqueId: context.uniqueId, frameId: context.auxData.frameId };
  }

  async capture(args: unknown[], frameId: string | undefined, getRootFrame: () => string, send: TraceCommand, clean: CleanupCommand): Promise<TraceResult> {
    requireTopLevel("performance.trace", frameId);
    const durationMs = parseDuration(args);
    if (this.active) throw new BrowserCdpError("TRACE_BUSY", "A performance trace is already running in this tab");
    const capture: Capture = { abort: new AbortController() };
    this.active = capture;
    try {
      const rootFrame = getRootFrame();
      const world = await send("Page.createIsolatedWorld", { frameId: rootFrame, worldName: TRACE_WORLD }, capture.abort.signal);
      const context = this.context;
      if (!context || context.id !== world?.executionContextId || context.frameId !== rootFrame) {
        throw new BrowserCdpError("DIAGNOSTIC_FAILED", "Browser did not provide a trace context");
      }
      capture.contextId = context.id;
      const { uniqueId: uniqueContextId } = context;
      const token = JSON.stringify(randomUUID());
      capture.cancelInPage = () => {
        capture.cancelInPage = undefined;
        void clean({ expression: `(${cancelDocument.toString()})(${token})`, uniqueContextId, silent: true }).catch(() => {});
      };
      const response = await send("Runtime.evaluate", {
        expression: `(${sampleDocument.toString()})(${token},${durationMs},${MAX_FRAMES},${MAX_LONG_FRAMES},${MAX_SCRIPTS_PER_FRAME},${MAX_SCRIPTS_TO_INSPECT},(${describeScript.toString()}))`,
        uniqueContextId, awaitPromise: true, returnByValue: true, silent: true,
      }, capture.abort.signal);
      const result = decodeTrace(response, durationMs);
      capture.cancelInPage = undefined;
      return result;
    } catch (error) {
      throw capture.error ?? error;
    } finally {
      capture.cancelInPage?.();
      this.active = undefined;
    }
  }

  invalidate(contextId?: number) {
    if (contextId === undefined || contextId === this.context?.id) this.context = undefined;
    const capture = this.active;
    if (!capture || (contextId !== undefined && capture.contextId !== contextId)) return;
    capture.error = new BrowserCdpError("STALE_PAGE", "Page changed during the performance trace");
    capture.abort.abort();
  }

  close(tryCleanup: boolean) {
    if (tryCleanup) this.active?.cancelInPage?.();
    else if (this.active) this.active.cancelInPage = undefined;
    this.context = undefined;
  }
}

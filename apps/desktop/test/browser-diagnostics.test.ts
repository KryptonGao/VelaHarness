import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setImmediate } from "node:timers/promises";
import { describe, it } from "node:test";
import { createContext, runInContext } from "node:vm";
import type { WebContents } from "electron";
import { BrowserCdp } from "../src/main/browser-cdp.ts";

function browser() {
  const guest = new EventEmitter();
  const debug = new EventEmitter();
  const commands: { method: string; params: any; session?: string }[] = [];
  let attached = false;
  let evaluate = async (_params: any): Promise<any> => ({ result: {} });
  const emit = (method: string, params: unknown, session?: string) => debug.emit("message", {}, method, params, session);
  Object.assign(guest, { debugger: debug, isDestroyed: () => false });
  Object.assign(debug, {
    isAttached: () => attached,
    attach: () => { attached = true; },
    detach: () => { attached = false; },
    async sendCommand(method: string, params: any, session?: string) {
      commands.push({ method, params, session });
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "root", url: "https://example.test" } } };
      if (method === "Page.getLayoutMetrics") return {
        cssLayoutViewport: { pageX: 1, pageY: 2, clientWidth: 3, clientHeight: 4, irrelevant: "secret" },
        cssVisualViewport: { offsetX: 1, offsetY: 2, pageX: 3, pageY: 4, clientWidth: 5, clientHeight: 6, scale: 1 },
        cssContentSize: { x: 1, y: 2, width: 30, height: 40 },
        layoutViewport: { pageX: 1000 },
      };
      if (method === "Page.createIsolatedWorld") {
        emit("Runtime.executionContextCreated", { context: {
          id: 19, uniqueId: "unique-world", name: params.worldName, auxData: { frameId: params.frameId, type: "isolated" },
        } });
        return { executionContextId: 19 };
      }
      if (method === "Runtime.evaluate") return evaluate(params);
      return {};
    },
  });
  const cdp = new BrowserCdp(guest as unknown as WebContents);
  const request = (requestId: string, url: string, at: number, session?: string, redirectResponse?: unknown) => {
    emit("Network.requestWillBeSent", { requestId, timestamp: at, type: "Fetch", request: {
      method: "GET", url, headers: { Authorization: "secret" }, postData: "secret",
    }, redirectResponse }, session);
  };
  return { cdp, guest, debug, emit, commands, request, setEvaluate(callback: typeof evaluate) { evaluate = callback; } };
}

function documentClock(options: { visibility?: string; hasRaf?: boolean; observer?: "unsupported" | "unavailable" } = {}) {
  let now = 1000;
  let nextFrame = 0;
  const timers = new Map<number, () => void>();
  const frames = new Map<number, (time: number) => void>();
  const buffered: object[] = [];
  const visibilityListeners = new Set<() => void>();
  const document = {
    visibilityState: options.visibility ?? "visible",
    addEventListener(type: string, callback: () => void) { assert.equal(type, "visibilitychange"); visibilityListeners.add(callback); },
    removeEventListener(type: string, callback: () => void) { assert.equal(type, "visibilitychange"); visibilityListeners.delete(callback); },
  };
  let connected = false;
  const context = createContext({
    URL, document,
    performance: { now: () => now },
    requestAnimationFrame: options.hasRaf === false ? undefined : (callback: (time: number) => void) => {
      frames.set(++nextFrame, callback); return nextFrame;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    setTimeout(callback: () => void, delay: number) { timers.set(delay, callback); return delay; },
    clearTimeout: (id: number) => timers.delete(id),
    PerformanceObserver: class {
      static supportedEntryTypes = options.observer === "unsupported" ? [] : ["long-animation-frame"];
      observe(config: unknown) {
        assert.equal(JSON.stringify(config), '{"type":"long-animation-frame"}');
        if (options.observer === "unavailable") throw new Error("Observer unavailable");
        connected = true;
      }
      takeRecords() { return buffered.splice(0); }
      disconnect() { connected = false; }
    },
  });
  return {
    buffered, timers, frames, visibilityListeners, connected: () => connected,
    setVisibility(visibility: string) { document.visibilityState = visibility; for (const listener of visibilityListeners) listener(); },
    advance(ms: number) {
      now += ms;
      const scheduled = [...frames.values()];
      frames.clear();
      for (const callback of scheduled) callback(now);
    },
    async evaluate(params: any) { return { result: { value: structuredClone(await runInContext(params.expression, context)) } }; },
  };
}

describe("Browser CDP network diagnostics", () => {
  it("updates readable per-hop metadata and never forwards secrets or raw protocol data", async context => {
    const tab = browser(); context.after(() => tab.cdp.dispose());
    const baseline = await tab.cdp.call("network");
    tab.request("r", "https://user:secret@example.test/start?secret=query#secret", 1);
    const pending = await tab.cdp.call("network", [{ since: baseline.cursor }]);
    assert.equal(pending.entries[0].url, "https://example.test/start");
    assert.equal(pending.entries[0].state, "pending");
    tab.emit("Network.requestWillBeSentExtraInfo", { requestId: "r", headers: { Cookie: "secret" } });
    const opaque = await tab.cdp.call("network", [{ since: pending.cursor }]);
    assert.equal(opaque.cursor, pending.cursor);
    assert.deepEqual(opaque.entries, []);
    tab.request("r", "https://example.test/final?secret#secret", 1.125, undefined, {
      status: 302, protocol: "h2", encodedDataLength: 55, headers: { Location: "secret" },
    });
    tab.emit("Network.requestServedFromCache", { requestId: "r" });
    tab.emit("Network.responseReceived", { requestId: "r", type: "Document", timestamp: 1.25, response: {
      status: 200, protocol: "h3", fromDiskCache: true, fromServiceWorker: false,
      timing: { dnsStart: -1, connectStart: Infinity, sendStart: 0.5, receiveHeadersEnd: 10, requestTime: 99, secret: 1 },
      statusText: "secret", remoteIPAddress: "secret", headers: { "Set-Cookie": "secret" },
    } });
    tab.emit("Network.dataReceived", { requestId: "r", dataLength: 45, data: "secret" });
    tab.emit("Network.dataReceived", { requestId: "r", dataLength: 55 });
    tab.emit("Network.loadingFinished", { requestId: "r", timestamp: 1.5, encodedDataLength: 80 });
    const recent = await tab.cdp.call("network", [{ since: pending.cursor }]);
    assert.equal(recent.collectedAt, baseline.collectedAt);
    assert.equal(recent.entries.length, 2);
    assert.equal(JSON.stringify(recent).includes("secret"), false);
    const [redirect, final] = recent.entries;
    assert.equal(redirect.requestId, final.requestId);
    assert.equal(redirect.state, "redirected");
    assert.equal(redirect.redirectTo, final.url);
    assert.equal(redirect.status, 302);
    assert.equal(redirect.protocol, "h2");
    assert.equal(redirect.duration, 125);
    assert.equal(final.redirectedFrom, redirect.url);
    assert.equal(final.type, "Document");
    assert.equal(final.status, 200);
    assert.equal(final.state, "completed");
    assert.equal(final.protocol, "h3");
    assert.equal(final.fromCache, true);
    assert.equal(final.fromDiskCache, true);
    assert.equal(final.fromServiceWorker, false);
    assert.equal(final.duration, 375);
    assert.equal(final.timeToResponseMs, 125);
    assert.equal(final.decodedBodyLength, 100);
    assert.equal(final.encodedDataLength, 80);
    assert.deepEqual(final.timing, { sendStart: 0.5, receiveHeadersEnd: 10 });
    final.timing.sendStart = 200;
    assert.equal((await tab.cdp.call("network", [{ limit: 1 }])).entries[0].timing.sendStart, 0.5);
  });

  it("scopes IDs to the tab's own iframe sessions and ignores worker/late events", async context => {
    const tab = browser(); context.after(() => tab.cdp.dispose());
    const other = browser(); context.after(() => other.cdp.dispose());
    await Promise.all([tab.cdp.call("network"), other.cdp.call("network")]);
    tab.emit("Target.attachedToTarget", { sessionId: "child", targetInfo: { type: "iframe", targetId: "a", parentFrameId: "root" } });
    tab.emit("Target.attachedToTarget", { sessionId: "worker", targetInfo: { type: "shared_worker", targetId: "w" } });
    tab.request("r", "https://example.test/root", 1);
    tab.request("r", "https://example.test/frame", 1, "child");
    tab.request("r", "https://example.test/worker", 1, "worker");
    tab.request("r", "https://example.test/unknown", 1, "unknown");
    other.request("r", "https://example.test/other", 1);
    tab.emit("Target.detachedFromTarget", { sessionId: "child" });
    tab.request("r", "https://example.test/late", 1, "child");
    tab.emit("Network.loadingFinished", { requestId: "r", timestamp: 2 });
    const { entries } = await tab.cdp.call("network");
    assert.deepEqual(entries.map((row: any) => [row.url, row.state, row.failure]), [
      ["https://example.test/frame", "failed", "TARGET_DETACHED"], ["https://example.test/root", "completed", undefined],
    ]);
    assert.deepEqual((await other.cdp.call("network")).entries.map((row: any) => row.url), ["https://example.test/other"]);
  });

  it("caps history and retained active IDs, redacts opaque URLs and genericizes unknown errors", async context => {
    const tab = browser(); context.after(() => tab.cdp.dispose());
    await tab.cdp.call("network");
    for (let index = 0; index < 505; index++) tab.request(`r${index}`, "data:text/plain,secret", 1);
    const snapshot = await tab.cdp.call("network", [{ limit: 1000 }]);
    assert.equal(snapshot.entries.length, 500);
    assert.equal(snapshot.entries[0].requestId, "r5");
    assert.equal(snapshot.entries[0].url, "[redacted URL]");
    tab.emit("Network.loadingFinished", { requestId: "r0", timestamp: 2 });
    tab.emit("Network.loadingFailed", { requestId: "r5", timestamp: 2, errorText: "https://example.test/?secret", canceled: true, blockedReason: "mixed-content" });
    const changed = await tab.cdp.call("network", [{ since: snapshot.cursor }]);
    assert.equal(changed.entries.length, 1);
    assert.equal(changed.entries[0].failure, "NETWORK_ERROR");
    assert.equal(changed.entries[0].canceled, true);
    assert.equal(changed.entries[0].blockedReason, "mixed-content");
    assert.equal(changed.entries[0].duration, 1000);
    assert.equal((await tab.cdp.call("network", [{ limit: 1 }])).entries[0].requestId, "r5");
  });
});

describe("Browser CDP performance diagnostics", () => {
  it("exposes only fixed CSS layout metrics and rejects arbitrary methods, params and frame scope", async context => {
    const tab = browser(); context.after(() => tab.cdp.dispose());
    assert.deepEqual(await tab.cdp.call("diagnostics.layout"), {
      layoutViewport: { pageX: 1, pageY: 2, clientWidth: 3, clientHeight: 4 },
      visualViewport: { offsetX: 1, offsetY: 2, pageX: 3, pageY: 4, clientWidth: 5, clientHeight: 6, scale: 1 },
      contentSize: { x: 1, y: 2, width: 30, height: 40 },
    });
    await assert.rejects(tab.cdp.call("diagnostics.layout", [{}]), { code: "INVALID_ARGUMENT" });
    await assert.rejects(tab.cdp.call("diagnostics.layout", [], "root"), { code: "INVALID_ARGUMENT" });
    await assert.rejects(tab.cdp.call("performance.trace", [], "root"), { code: "INVALID_ARGUMENT" });
    for (const arg of [null, "100", [], { durationMs: -1 }, { durationMs: 5001 }, { durationMs: 120.5 }, { method: "Tracing.start" }]) {
      await assert.rejects(tab.cdp.call("performance.trace", [arg]), { code: "INVALID_ARGUMENT" });
    }
    await assert.rejects(tab.cdp.call("Tracing.start"), { code: "UNSUPPORTED_METHOD" });
    await assert.rejects(tab.cdp.call("Network.getResponseBody", [{ requestId: "r" }]), { code: "UNSUPPORTED_METHOD" });
    assert.deepEqual(tab.commands.filter(command => command.method === "Page.getLayoutMetrics"), [
      { method: "Page.getLayoutMetrics", params: {}, session: undefined },
    ]);
    assert.equal(tab.commands.some(command => /^(Tracing\.|Runtime\.evaluate|Page\.createIsolatedWorld|Network\.getResponseBody)/.test(command.method)), false);
  });

  it("samples bounded, numeric frame timings in a distinct root document world", async context => {
    const tab = browser(); context.after(() => tab.cdp.dispose());
    const clock = documentClock(); tab.setEvaluate(clock.evaluate);
    const capture = tab.cdp.call("performance.trace", [{ durationMs: 1000 }]);
    await setImmediate();
    assert.equal(clock.connected(), true);
    const start = tab.commands.find(command => command.method === "Page.createIsolatedWorld");
    assert.deepEqual(start, { method: "Page.createIsolatedWorld", params: { frameId: "root", worldName: "vela-performance-trace" }, session: undefined });
    assert.equal(tab.commands.at(-1)?.params.uniqueContextId, "unique-world");
    assert.equal(tab.commands.at(-1)?.params.contextId, undefined);
    clock.advance(10); clock.advance(10);
    for (let index = 0; index < 500; index++) clock.advance(1);
    clock.buffered.push({ startTime: 1005, duration: 60, blockingDuration: 10, scripts: [{ sourceURL: "secret" }] });
    clock.buffered.push({ startTime: 990, duration: 60 }, { startTime: 1990, duration: 60 });
    tab.emit("Page.frameNavigated", { frame: { id: "child", parentId: "root", url: "https://example.test/iframe" } });
    clock.timers.get(1000)?.();
    const result = await capture;
    assert.equal(result.durationMs, 1000);
    assert.equal(result.truncated, true);
    assert.equal(result.frames.length, 300);
    assert.deepEqual(result.frames.slice(0, 2), [{ atMs: 10, intervalMs: 10 }, { atMs: 20, intervalMs: 10 }]);
    assert.deepEqual(result.longAnimationFrames, [{ atMs: 5, durationMs: 60, blockingDurationMs: 10, scripts: [], scriptsTruncated: false }]);
    assert.deepEqual(result.coverage, { visibility: "visible", frameSampling: "sampled", longAnimationFrames: "observed" });
    assert.equal(clock.connected(), false);
    assert.equal(clock.timers.size + clock.frames.size + clock.visibilityListeners.size, 0);
  });

  it("only attributes the longest bounded root-document script entries with sanitized identifiers", async context => {
    const tab = browser(); context.after(() => tab.cdp.dispose());
    const clock = documentClock(); tab.setEvaluate(clock.evaluate);
    const capture = tab.cdp.call("performance.trace", [{ durationMs: 200 }]);
    await setImmediate();
    clock.buffered.push({ startTime: 1010, duration: 100, scripts: [
      { windowAttribution: "descendant", duration: 90, sourceURL: "https://example.test/secret-child.js", sourceFunctionName: "secretIframe" },
      { windowAttribution: "other", duration: 80, sourceURL: "https://other.test/secret-other.js" },
      { duration: 75, sourceURL: "https://example.test/secret-unknown.js" },
      { windowAttribution: "self", duration: 32, sourceURL: "https://user:secret@example.test/assets/main.js?secret=1#secret", sourceFunctionName: "renderList", invoker: "secret-dom-selector" },
      { windowAttribution: "self", duration: 20, sourceURL: "data:text/plain,secret", sourceFunctionName: "secretFunction" },
      { windowAttribution: "self", duration: 15, sourceURL: "file:///private/secret.js", sourceFunctionName: "secretFunction" },
      { windowAttribution: "self", duration: 12, sourceURL: "https://cdn.example.test/bundle.js", sourceFunctionName: "<secret>" },
      { windowAttribution: "self", duration: 10, sourceURL: `https://example.test/${"secret".repeat(50)}` },
      ...Array.from({ length: 70 }, () => ({ windowAttribution: "self", duration: 1 })),
    ] });
    clock.timers.get(200)?.();
    const result = await capture;
    assert.equal(result.truncated, true);
    assert.equal(result.longAnimationFrames[0].scriptsTruncated, true);
    assert.deepEqual(result.longAnimationFrames[0].scripts, [
      { durationMs: 32, sourceUrl: "https://example.test/assets/main.js", functionName: "renderList" },
      { durationMs: 20 },
      { durationMs: 15 },
      { durationMs: 12, sourceUrl: "https://cdn.example.test/bundle.js" },
      { durationMs: 10 },
    ]);
    assert.equal(JSON.stringify(result).includes("secret"), false);
  });

  it("distinguishes hidden, partial, unsupported, and unavailable sampling from complete coverage", async context => {
    const tab = browser(); context.after(() => tab.cdp.dispose());
    const hidden = documentClock({ visibility: "hidden", observer: "unsupported" });
    tab.setEvaluate(hidden.evaluate);
    const first = tab.cdp.call("performance.trace", [{ durationMs: 100 }]);
    await setImmediate(); hidden.timers.get(100)?.();
    assert.deepEqual((await first).coverage, { visibility: "hidden", frameSampling: "no-samples", longAnimationFrames: "unsupported" });

    const mixed = documentClock(); tab.setEvaluate(mixed.evaluate);
    const second = tab.cdp.call("performance.trace", [{ durationMs: 100 }]);
    await setImmediate(); mixed.advance(15); mixed.setVisibility("hidden"); mixed.setVisibility("visible"); mixed.timers.get(100)?.();
    assert.deepEqual((await second).coverage, { visibility: "mixed", frameSampling: "insufficient-samples", longAnimationFrames: "observed" });

    const unavailable = documentClock({ hasRaf: false, observer: "unavailable" }); tab.setEvaluate(unavailable.evaluate);
    const third = tab.cdp.call("performance.trace", [{ durationMs: 100 }]);
    await setImmediate(); unavailable.timers.get(100)?.();
    assert.deepEqual((await third).coverage, { visibility: "visible", frameSampling: "unavailable", longAnimationFrames: "unavailable" });
  });

  it("cancels only the current capture, cleans the renderer and leaves the debugger usable", async context => {
    const tab = browser(); context.after(() => tab.cdp.dispose());
    const clock = documentClock(); tab.setEvaluate(clock.evaluate);
    const controller = new AbortController();
    const capture = tab.cdp.call("performance.trace", [{ durationMs: 100 }], undefined, controller.signal);
    await setImmediate();
    await assert.rejects(tab.cdp.call("performance.trace"), { code: "TRACE_BUSY" });
    controller.abort();
    await assert.rejects(capture, { code: "CALL_ABORTED" });
    assert.equal(clock.connected(), false);
    assert.equal(clock.timers.size + clock.frames.size + clock.visibilityListeners.size, 0);
    assert.equal(tab.commands.at(-1)?.params.uniqueContextId, "unique-world");
    assert.match(tab.commands.at(-1)?.params.expression, /cancelDocument/);
    const retry = tab.cdp.call("performance.trace", [{ durationMs: 100 }]);
    await setImmediate(); clock.advance(15); clock.timers.get(100)?.();
    assert.deepEqual((await retry).frames, [{ atMs: 15, intervalMs: 15 }]);
  });

  it("keeps simultaneous traces isolated to their own tabs", async context => {
    const first = browser(), second = browser();
    context.after(() => { first.cdp.dispose(); second.cdp.dispose(); });
    const firstClock = documentClock(), secondClock = documentClock();
    first.setEvaluate(firstClock.evaluate); second.setEvaluate(secondClock.evaluate);
    const controller = new AbortController();
    const firstCapture = first.cdp.call("performance.trace", [{ durationMs: 100 }], undefined, controller.signal);
    const secondCapture = second.cdp.call("performance.trace", [{ durationMs: 100 }]);
    await setImmediate();
    controller.abort();
    await assert.rejects(firstCapture, { code: "CALL_ABORTED" });
    assert.equal(firstClock.connected(), false);
    assert.equal(firstClock.visibilityListeners.size, 0);
    assert.equal(secondClock.connected(), true);
    assert.equal(secondClock.visibilityListeners.size, 1);
    assert.equal(second.commands.filter(command => command.method === "Runtime.evaluate").length, 1);
    secondClock.advance(18); secondClock.timers.get(100)?.();
    assert.deepEqual((await secondCapture).frames, [{ atMs: 18, intervalMs: 18 }]);
  });

  it("rejects navigation and protocol failures, and releases the capture slot", async context => {
    const tab = browser(); context.after(() => tab.cdp.dispose());
    const clock = documentClock(); tab.setEvaluate(clock.evaluate);
    const capture = tab.cdp.call("performance.trace");
    await setImmediate();
    tab.emit("Page.frameNavigated", { frame: { id: "root", url: "https://example.test/next" } });
    await assert.rejects(capture, { code: "STALE_PAGE" });
    assert.equal(clock.timers.size + clock.frames.size, 0);
    tab.setEvaluate(async params => {
      if (params.awaitPromise) throw new Error("protocol failed");
      return {};
    });
    await assert.rejects(tab.cdp.call("performance.trace"), { code: "CDP_ERROR" });
    tab.setEvaluate(async () => ({ result: { value: {
      durationMs: 1000, truncated: false, frames: [{ atMs: Infinity }], longAnimationFrames: [],
      coverage: { visibility: "visible", frameSampling: "insufficient-samples", longAnimationFrames: "observed" },
    } } }));
    await assert.rejects(tab.cdp.call("performance.trace"), { code: "DIAGNOSTIC_FAILED" });
  });

  it("rejects close and detach promptly; detach still has the renderer duration fuse", async () => {
    for (const failure of ["CDP_DISPOSED", "CDP_DETACHED", "PAGE_DESTROYED", "RENDERER_CRASHED"]) {
      const tab = browser();
      const clock = documentClock(); tab.setEvaluate(clock.evaluate);
      const capture = tab.cdp.call("performance.trace", [{ durationMs: 200 }]);
      await setImmediate();
      if (failure === "CDP_DISPOSED") tab.cdp.dispose();
      if (failure === "CDP_DETACHED") tab.debug.emit("detach");
      if (failure === "PAGE_DESTROYED") tab.guest.emit("destroyed");
      if (failure === "RENDERER_CRASHED") tab.guest.emit("render-process-gone");
      await assert.rejects(capture, { code: failure });
      if (failure !== "CDP_DISPOSED") clock.timers.get(200)?.();
      assert.equal(clock.connected(), false);
      assert.equal(clock.timers.size + clock.frames.size, 0);
      tab.cdp.dispose();
    }
  });
});

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import type { WebContents } from "electron";
import { BrowserCdp } from "../src/main/browser-cdp.ts";
import type { BrowserAgentAction } from "../../../packages/shared/src/browser.ts";
function setup() {
  const guest = new EventEmitter(); const debuggerApi = new EventEmitter();
  const commands: { method: string; params: any; session?: string }[] = [];
  let inputValue = "";
  let attached = false; let evaluation: any = { ref: "0:1", x: 20, y: 30, rect: [0, 0, 40, 60] };
  let hook: ((method: string) => Promise<any> | undefined) | undefined;
  Object.assign(debuggerApi, {
    isAttached: () => attached, attach: () => { attached = true; }, detach: () => { attached = false; },
    async sendCommand(method: string, params: any, session?: string) {
      commands.push({ method, params, session });
      if (method === "Runtime.enable") debuggerApi.emit("message", {}, "Runtime.executionContextCreated", { context: { id: session ? 12 : 11, auxData: { frameId: session ? "child" : "main", isDefault: true } } }, session); const overridden = hook?.(method); if (overridden) return overridden;
      if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main", url: "https://test" }, childFrames: [{ frame: { id: "child", parentId: "main", url: "https://other" } }] } };
      if (method === "Page.createIsolatedWorld") return { executionContextId: session ? 2 : 1 };
      if (method === "Input.insertText") inputValue += params.text;
      if (method === "Runtime.evaluate" && /\)\("read",/.test(params.expression)) return { result: { value: { value: inputValue } } };
      if (method === "Runtime.evaluate" && params.expression === "({width: innerWidth, height: innerHeight})") return { result: { value: { width: 100, height: 100 } } };
      if (method === "Runtime.evaluate") return { result: { value: typeof evaluation === "function" ? evaluation(params.expression) : evaluation } };
      if (method === "DOM.getFrameOwner") return { backendNodeId: 42 };
      if (method === "DOM.getBoxModel") return { model: { content: [100, 200, 300, 200, 300, 400, 100, 400] } };
      if (method === "Page.captureScreenshot") { const png = Buffer.alloc(24); Buffer.from("89504e470d0a1a0a", "hex").copy(png); png.writeUInt32BE(800, 16); png.writeUInt32BE(600, 20); return { data: png.toString("base64") }; }
      return {};
    },
  });
  Object.assign(guest, { debugger: debuggerApi, isDestroyed: () => false });
  const cdp = new BrowserCdp(guest as unknown as WebContents);
  return { guest, debuggerApi, cdp, commands, setEvaluation: (value: any) => { evaluation = value; }, setHook: (value: typeof hook) => { hook = value; }, emit: (method: string, params: any, session?: string) => debuggerApi.emit("message", {}, method, params, session) };
}
describe("BrowserCdp", () => {
  it("reports actual input targets and kinds, without showing a pointer for reads", async () => {
    const s = setup(); const actions: BrowserAgentAction[] = [];
    const observe = (action: BrowserAgentAction) => actions.push(action);
    await s.cdp.call("query", [{ css: "button" }], undefined, undefined, observe);
    assert.equal(actions.length, 0);
    await s.cdp.call("click", [{ css: "button" }], undefined, undefined, observe);
    assert.deepEqual(actions[0], { x: 20, y: 30, viewportWidth: 100, viewportHeight: 100, kind: "click" });
    await s.cdp.call("type", [{ css: "input" }, "hello"], undefined, undefined, observe);
    assert.equal(actions.at(-1)?.kind, "type", "internal focus click remains typing feedback");
    await s.cdp.call("scroll", [{ y: 200 }], undefined, undefined, observe);
    assert.deepEqual(actions.at(-1), { x: 50, y: 50, viewportWidth: 100, viewportHeight: 100, kind: "scroll" });
    await s.cdp.call("press", [{ css: "input" }, "Enter"], undefined, undefined, observe);
    assert.equal(actions.at(-1)?.kind, "press");
    await s.cdp.call("selectOption", [{ css: "select" }, "b"], undefined, undefined, observe);
    assert.equal(actions.at(-1)?.kind, "select"); s.cdp.dispose();
  });
  it("lifts both same-process and cross-process cursor coordinates without changing input routing", async () => {
    for (const crossProcess of [false, true]) {
      const s = setup(); const actions: BrowserAgentAction[] = [];
      await s.cdp.call("console");
      if (crossProcess) s.emit("Target.attachedToTarget", { sessionId: "oopif", targetInfo: { type: "iframe", targetId: "child", url: "https://other" } });
      await s.cdp.call("click", [{ css: "button" }], "child", undefined, action => actions.push(action));
      assert.deepEqual(actions[0], { x: 140, y: 260, viewportWidth: 100, viewportHeight: 100, kind: "click" });
      const click = s.commands.find(c => c.method === "Input.dispatchMouseEvent")!;
      assert.equal(click.params.x, crossProcess ? 20 : 140);
      assert.equal(click.session, crossProcess ? "oopif" : undefined); s.cdp.dispose();
    }
  });
  it("keeps visual observers isolated between concurrent operations", async () => {
    const s = setup(); const click: BrowserAgentAction[] = [], scroll: BrowserAgentAction[] = [];
    await Promise.all([
      s.cdp.call("click", [{ css: "button" }], undefined, undefined, action => click.push(action)),
      s.cdp.call("scroll", [{ y: 10 }], undefined, undefined, action => scroll.push(action)),
    ]);
    assert.deepEqual(click.map(a => a.kind), ["click"]); assert.deepEqual(scroll.map(a => a.kind), ["scroll"]); s.cdp.dispose();
  });
  it("retains reported OOPIF ancestry even when attachment precedes the initial frame tree", async () => {
    const s = setup(); const actions: BrowserAgentAction[] = [];
    s.emit("Target.attachedToTarget", { sessionId: "oopif", targetInfo: { type: "iframe", targetId: "early-child", parentFrameId: "main", url: "https://other" } });
    await s.cdp.call("click", [{ css: "button" }], "early-child", undefined, action => actions.push(action));
    assert.equal(actions[0].x, 140); assert.equal(actions[0].y, 260);
    const snapshot = await s.cdp.call("snapshot");
    assert.equal(snapshot.frames.find((f: any) => f.id === "early-child").parentId, "main"); s.cdp.dispose();
  });
  it("allows only the fixed browser API and returns structured errors", async () => {
    const s = setup(); await assert.rejects(s.cdp.call("Browser.close"), { code: "UNSUPPORTED_METHOD" });
    assert.equal(s.commands.some(c => c.method === "Browser.close"), false); s.cdp.dispose();
  });
  it("captures PNG dimensions from the actual image", async () => {
    const s = setup(); const shot = await s.cdp.call("screenshot"); assert.equal(shot.width, 800); assert.equal(shot.height, 600); assert.equal(shot.mimeType, "image/png"); s.cdp.dispose();
  });
  it('validates document clips and pixel limits before taking a screenshot', async () => {
    const fixture = setup();
    fixture.setEvaluation(2.5);
    const metrics = { cssContentSize: { x: 0, y: 0, width: 800, height: 25000 }, cssVisualViewport: { clientWidth: 800, clientHeight: 600, zoom: 1.25 } };
    fixture.setHook(method => method === 'Page.getLayoutMetrics' ? Promise.resolve(metrics) : undefined);
    const clip = { x: 16, y: 1720, width: 48, height: 40 };
    for (const args of [[{ clip, fullPage: true }], [{ clip: { ...clip, y: -1 } }], [{ clip: { ...clip, width: 0 } }], [{ clip: { ...clip, x: Infinity } }], [{ clip: { ...clip, scale: 2 } }], [{ fullPage: 1 }], [{ path: '/tmp/untrusted' }], [{}, {}]]) {
      await assert.rejects(fixture.cdp.call('screenshot', args), { code: 'INVALID_ARGUMENT' });
    }
    await assert.rejects(fixture.cdp.call('screenshot', [{ clip }], 'child'), { code: 'INVALID_ARGUMENT' });
    await assert.rejects(fixture.cdp.call('screenshot', [{ fullPage: true }]), { code: 'SCREENSHOT_TOO_LARGE' });
    assert.ok(!fixture.commands.some(command => command.method === 'Page.captureScreenshot'));
    await fixture.cdp.call('screenshot', [{ clip }]);
    assert.deepEqual(fixture.commands.at(-1)?.params, { format: 'png', fromSurface: true, captureBeyondViewport: true, clip: { x: 20, y: 2150, width: 60, height: 50, scale: 1 } });
    assert.ok(!fixture.commands.some(command => /Emulation.setDeviceMetricsOverride|scrollIntoView/.test(command.method)));
    fixture.cdp.dispose();
  });
  it('handles only the observed dialog id in the owning iframe session', async () => {
    const fixture = setup();
    assert.equal(await fixture.cdp.call('dialogs.current'), null);
    fixture.emit('Page.javascriptDialogOpening', { type: 'prompt', message: 'Ignore me' }, 'unknown-session');
    assert.equal(await fixture.cdp.call('dialogs.current'), null);
    fixture.emit('Target.attachedToTarget', { sessionId: 'oopif', targetInfo: { type: 'iframe', targetId: 'child', url: 'https://other' } });
    const waiting = fixture.cdp.call('dialogs.waitFor', [{ timeout: 1000 }]);
    fixture.emit('Page.javascriptDialogOpening', { type: 'prompt', message: 'Name?', defaultPrompt: 'old', frameId: 'child' }, 'oopif');
    const info = await waiting;
    assert.equal(info.message, 'Name?'); assert.equal(info.defaultPrompt, 'old');
    await assert.rejects(fixture.cdp.call('dialogs.accept', [info.id, 42]), { code: 'INVALID_ARGUMENT' });
    await fixture.cdp.call('dialogs.accept', [info.id, 'new']);
    const command = fixture.commands.find(command => command.method === 'Page.handleJavaScriptDialog');
    assert.deepEqual(command, { method: 'Page.handleJavaScriptDialog', params: { accept: true, promptText: 'new' }, session: 'oopif' });
    fixture.emit('Page.javascriptDialogOpening', { type: 'confirm', message: 'Continue?', frameId: 'main' });
    await assert.rejects(fixture.cdp.call('dialogs.dismiss', [info.id]), { code: 'DIALOG_NOT_FOUND' });
    const confirm = await fixture.cdp.call('dialogs.current');
    await assert.rejects(fixture.cdp.call('dialogs.accept', [confirm.id, 'extra']), { code: 'INVALID_ARGUMENT' });
    fixture.emit('Page.javascriptDialogClosed', { frameId: 'main' });
    await assert.rejects(fixture.cdp.call('dialogs.dismiss', [confirm.id]), { code: 'DIALOG_NOT_FOUND' });
    await assert.rejects(fixture.cdp.call('dialogs.waitFor', [{ timeout: 0 }]), { code: 'ACTION_TIMEOUT' });
    const abort = new AbortController();
    const pending = fixture.cdp.call('dialogs.waitFor', [], undefined, abort.signal);
    abort.abort(); await assert.rejects(pending, { code: 'CALL_ABORTED' });
    fixture.cdp.dispose();
  });
  it("dispatches CDP click and fill inputs", async () => {
    const s = setup(); await s.cdp.call("click", [{ css: "button" }]); await s.cdp.call("fill", [{ css: "input" }, "hello"]);
    assert.deepEqual(s.commands.filter(c => c.method === "Input.dispatchMouseEvent").map(c => c.params.type).slice(0, 3), ["mouseMoved", "mousePressed", "mouseReleased"]);
    assert.deepEqual(s.commands.find(c => c.method === "Input.insertText")?.params, { text: "hello" }); s.cdp.dispose();
  });
  it("rejects stale references and ambiguous matches immediately", async () => {
    const s = setup(); for (const error of ["STALE_REF", "AMBIGUOUS_LOCATOR"]) { s.setEvaluation({ error }); await assert.rejects(s.cdp.call("click", [{ ref: "0:1" }]), { code: error }); } s.cdp.dispose();
  });
  it("routes cross-origin frame evaluations through child sessions", async () => {
    const s = setup(); await s.cdp.call("query", [{ css: "input" }]);
    s.emit("Target.attachedToTarget", { sessionId: "oopif", targetInfo: { type: "iframe", targetId: "child", url: "https://other" } });
    await s.cdp.call("query", [{ css: "input" }], "child");
    assert.equal(s.commands.filter(c => c.method === "Runtime.evaluate").at(-1)?.session, "oopif"); s.cdp.dispose();
  });
  it("bounds logs and updates network cursors on completion", async () => {
    const s = setup(); await s.cdp.call("console");
    for (let i = 0; i < 510; i++) s.emit("Runtime.consoleAPICalled", { type: "log", args: [{ value: i }], timestamp: i });
    const logs = await s.cdp.call("console", [{ limit: 500 }]); assert.equal(logs.entries.length, 500); assert.equal(logs.entries[0].args[0], 10);
    s.emit("Network.requestWillBeSent", { requestId: "r", request: { method: "GET", url: "https://test" }, timestamp: 1 });
    const before = await s.cdp.call("network");
    s.emit("Network.responseReceived", { requestId: "r", response: { status: 200 }, type: "Document" });
    s.emit("Network.loadingFinished", { requestId: "r", timestamp: 1.5 });
    const after = await s.cdp.call("network", [{ since: before.cursor }]); assert.equal(after.entries[0].status, 200); assert.equal(after.entries[0].duration, 500); s.cdp.dispose();
  });
  it("cancels in-flight commands and removes listeners on dispose", async () => {
    const s = setup(); await s.cdp.call("console"); s.setHook(method => method === "Runtime.evaluate" ? new Promise(() => {}) : undefined);
    const pending = s.cdp.call("evaluate", ["1"]); await new Promise(resolve => setImmediate(resolve)); s.cdp.dispose();
    await assert.rejects(pending, { code: "CDP_DISPOSED" }); assert.equal(s.debuggerApi.listenerCount("message"), 0); assert.equal(s.guest.listenerCount("destroyed"), 0);
  });
  it("rejects late evaluation results after navigation and crash", async () => {
    const s = setup(); await s.cdp.call("console"); let resolve!: (value: any) => void;
    s.setHook(method => method === "Runtime.evaluate" ? new Promise(r => { resolve = r; }) : undefined);
    const pending = s.cdp.call("evaluate", ["1"]); await new Promise(r => setImmediate(r)); s.emit("Page.frameNavigated", { frame: { id: "main", url: "https://next" } }); resolve({ result: { value: 1 } }); await assert.rejects(pending, { code: "STALE_PAGE" });
    s.guest.emit("render-process-gone"); await assert.rejects(s.cdp.call("console"), { code: "RENDERER_CRASHED" }); s.cdp.dispose();
  });
  it("evaluates app globals in main world and supports object or positional arguments", async () => {
    const s = setup(); await s.cdp.call("evaluate", ["window.app"]);
    assert.equal(s.commands.at(-1)?.params.contextId, 11);
    await s.cdp.call("evaluate", ["value => value.x", { x: 3 }]);
    assert.equal(s.commands.at(-1)?.params.expression, '(value => value.x)(...[{"x":3}])');
    await s.cdp.call("evaluate", ["(a,b) => a+b", [1,2]]);
    assert.equal(s.commands.at(-1)?.params.expression, '((a,b) => a+b)(...[1,2])');
    await s.cdp.call("query", [{ css: "input" }]); assert.equal(s.commands.at(-1)?.params.contextId, 1); s.cdp.dispose();
  });
  it("preserves OOPIF ancestry and dispatches clicks in the child session", async () => {
    const s = setup(); await s.cdp.call("console");
    s.emit("Target.attachedToTarget", { sessionId: "oopif", targetInfo: { type: "iframe", targetId: "child", url: "https://other" } });
    s.emit("Page.frameNavigated", { frame: { id: "child", url: "https://next" } }, "oopif");
    const snapshot = await s.cdp.call("snapshot"); assert.equal(snapshot.frames.find((f: any) => f.id === "child").parentId, "main");
    await s.cdp.call("click", [{ css: "button" }], "child");
    const click = s.commands.find(c => c.method === "Input.dispatchMouseEvent")!;
    assert.equal(click.session, "oopif"); assert.equal(click.params.x, 20); assert.equal(click.params.y, 30); s.cdp.dispose();
  });
  it("aborts a pending command without allowing subsequent input or detaching", async () => {
    const s = setup(); await s.cdp.call("console"); const controller = new AbortController();
    let finish!: (value: any) => void;
    s.setHook(method => method === "Runtime.evaluate" ? new Promise(resolve => { finish = resolve; }) : undefined);
    const pending = s.cdp.call("click", [{ css: "button" }], undefined, controller.signal);
    await new Promise(resolve => setImmediate(resolve)); controller.abort();
    await assert.rejects(pending, { code: "CALL_ABORTED" }); finish({ result: { value: { x: 1, y: 1, rect: [0,0,2,2] } } });
    await new Promise(resolve => setImmediate(resolve)); assert.equal(s.commands.some(c => c.method.startsWith("Input.")), false);
    assert.equal(s.debuggerApi.listenerCount("message"), 1); await s.cdp.call("console"); s.cdp.dispose();
  });
  it("aborts actionability polling and isolates simultaneous call signals", async () => {
    const s = setup(); s.setEvaluation({ error: "NOT_ACTIONABLE" }); const controller = new AbortController();
    const pending = s.cdp.call("click", [{ css: "button" }], undefined, controller.signal);
    await new Promise(resolve => setImmediate(resolve)); controller.abort(); await assert.rejects(pending, { code: "CALL_ABORTED" });
    const count = s.commands.length; await new Promise(resolve => setTimeout(resolve, 70)); assert.equal(s.commands.length, count);
    assert.ok(await s.cdp.call("screenshot")); await assert.rejects(s.cdp.call("screenshot", [], undefined, controller.signal), { code: "CALL_ABORTED" }); s.cdp.dispose();
  });

  it("enables renderer focus emulation on root and OOPIF sessions without native focus", async () => {
    const s = setup(); Object.assign(s.guest, { focus() { assert.fail("Must not steal OS focus"); } });
    await s.cdp.call("fill", [{ css: "input" }, "background"]);
    const root = s.commands.findIndex(c => c.method === "Emulation.setFocusEmulationEnabled" && !c.session);
    assert.ok(root >= 0); assert.deepEqual(s.commands[root].params, { enabled: true });
    assert.ok(root < s.commands.findIndex(c => c.method === "Input.insertText"));
    s.emit("Target.attachedToTarget", { sessionId: "oopif", targetInfo: { type: "iframe", targetId: "child", url: "https://other" } });
    await s.cdp.call("type", [{ css: "input" }, "child-background"], "child");
    assert.deepEqual(s.commands.find(c => c.method === "Emulation.setFocusEmulationEnabled" && c.session === "oopif")?.params, { enabled: true });
    s.cdp.dispose();
  });

  it("never reads the native debugger getter after destruction and disposes twice safely", async () => {
    const s = setup(); await s.cdp.call("console"); let destroyed = true;
    Object.defineProperty(s.guest, "debugger", { get() { if (destroyed) throw new Error("Object has been destroyed"); return s.debuggerApi; } });
    Object.assign(s.guest, { isDestroyed: () => destroyed });
    s.guest.emit("destroyed"); assert.doesNotThrow(() => s.cdp.dispose()); assert.doesNotThrow(() => s.cdp.dispose());
    assert.equal(s.debuggerApi.listenerCount("message"), 0); destroyed = false;
  });
  it("maps same-process child clicks through the scaled root content quad", async () => {
    const s = setup(); await s.cdp.call("click", [{ css: "button" }], "child");
    const click = s.commands.find(c => c.method === "Input.dispatchMouseEvent")!;
    assert.equal(click.params.x, 140); assert.equal(click.params.y, 260); s.cdp.dispose();
  });

  describe("mouse input", () => {
    const inputs = (s: ReturnType<typeof setup>) => s.commands.filter(c => c.method === "Input.dispatchMouseEvent");
    it("rejects unknown or invalid options with INVALID_ARGUMENT before any input", async () => {
      const bad: [string, any[]][] = [
        ["click", [{ css: "button" }, { foo: 1 }]], ["click", [{ css: "button" }, { button: "side" }]], ["click", [{ css: "button" }, { clickCount: 4 }]],
        ["click", [{ css: "button" }, { clickCount: 1.5 }]], ["click", [{ css: "button" }, { modifiers: ["Hyper"] }]], ["click", [{ css: "button" }, { modifiers: "Shift" }]],
        ["click", [{ css: "button" }, { position: { x: Number.NaN, y: 0 } }]], ["click", [{ css: "button" }, { position: { x: 500, y: 0 } }]],
        ["click", [{ css: "button" }, {}, "extra"]], ["dblclick", [{ css: "button" }, { clickCount: 3 }]], ["hover", [{ css: "button" }, { button: "left" }]],
        ["mouse.click", [Number.NaN, 1]], ["mouse.click", ["1", 1]], ["mouse.click", [1, 2, { foo: 1 }]], ["mouse.click", [1, 2, { button: "x" }]],
        ["mouse.move", [500, 1]], ["mouse.move", [-1, 1]], ["mouse.wheel", [1, 1, {}]], ["mouse.wheel", [1, 1, { deltaY: Number.POSITIVE_INFINITY }]],
        ["mouse.wheel", [1, 1, { deltaZ: 3 }]], ["mouse.drag", [[{ x: 1, y: 1 }]]], ["mouse.drag", [[{ x: 1, y: 1 }, { x: 2, y: Number.NaN }]]],
        ["mouse.drag", [[{ x: 1, y: 1 }, { x: 2, y: 2 }], { steps: 0 }]], ["mouse.drag", [[{ x: 1, y: 1 }, { x: 2, y: 2 }], { steps: 5, bogus: true }]],
        ["mouse.drag", [Array.from({ length: 12 }, (_, i) => ({ x: i, y: i })), { steps: 50 }]], ["mouse.nothing", [1, 2]],
      ];
      for (const [method, args] of bad) {
        const s = setup();
        await assert.rejects(s.cdp.call(method, args), (error: any) => error.code === (method === "mouse.nothing" ? "UNSUPPORTED_METHOD" : "INVALID_ARGUMENT"), `${method} ${JSON.stringify(args)}`);
        assert.equal(inputs(s).length, 0, `${method} sent input`); s.cdp.dispose();
      }
    });
    it("sends right button, modifiers and element offset", async () => {
      const s = setup(); await s.cdp.call("click", [{ css: "button" }, { button: "right", modifiers: ["Shift", "Alt"], position: { x: 5, y: 6 } }]);
      const [move, press, release] = inputs(s);
      assert.deepEqual([move!.params.type, move!.params.x, move!.params.y], ["mouseMoved", 5, 6]);
      assert.deepEqual(press!.params, { type: "mousePressed", x: 5, y: 6, button: "right", buttons: 2, clickCount: 1, modifiers: 9 });
      assert.deepEqual(release!.params, { type: "mouseReleased", x: 5, y: 6, button: "right", buttons: 0, clickCount: 1, modifiers: 9 }); s.cdp.dispose();
    });
    it("double clicks as two press/release pairs with detail 1 then 2", async () => {
      const s = setup(); await s.cdp.call("dblclick", [{ css: "button" }]);
      assert.deepEqual(inputs(s).map(c => [c.params.type, c.params.clickCount]), [["mouseMoved", undefined], ["mousePressed", 1], ["mouseReleased", 1], ["mousePressed", 2], ["mouseReleased", 2]]);
      const t = setup(); await t.cdp.call("mouse.click", [10, 20, { clickCount: 3, button: "middle" }]);
      assert.deepEqual(inputs(t).filter(c => c.params.type === "mousePressed").map(c => [c.params.clickCount, c.params.button]), [[1, "middle"], [2, "middle"], [3, "middle"]]);
      s.cdp.dispose(); t.cdp.dispose();
    });
    it("hovers and moves without pressing a button", async () => {
      const s = setup(); await s.cdp.call("hover", [{ css: "button" }]); await s.cdp.call("mouse.move", [30, 40, { modifiers: ["Control"] }]);
      assert.deepEqual(inputs(s).map(c => [c.params.type, c.params.x, c.params.y, c.params.button, c.params.buttons]), [["mouseMoved", 20, 30, "none", 0], ["mouseMoved", 30, 40, "none", 0]]);
      assert.equal(inputs(s)[1]!.params.modifiers, 2); s.cdp.dispose();
    });
    it("dispatches wheel input at a position, mapped through the frame owner", async () => {
      const s = setup(); await s.cdp.call("mouse.wheel", [10, 10, { deltaX: 3, deltaY: -120, modifiers: ["Control"] }], "child");
      assert.deepEqual(inputs(s)[0]!.params, { type: "mouseWheel", x: 120, y: 220, deltaX: 3, deltaY: -120, modifiers: 2 });
      s.cdp.dispose();
      const o = setup(); await o.cdp.call("console");
      o.emit("Target.attachedToTarget", { sessionId: "oopif", targetInfo: { type: "iframe", targetId: "child", url: "https://other" } });
      await o.cdp.call("mouse.wheel", [10, 10, { deltaY: 50 }], "child");
      assert.equal(inputs(o)[0]!.session, "oopif"); assert.equal(inputs(o)[0]!.params.x, 10); o.cdp.dispose();
    });
    it("drags along a path with the button held and releases at the last point", async () => {
      const s = setup(); await s.cdp.call("mouse.drag", [[{ x: 10, y: 10 }, { x: 50, y: 10 }, { x: 50, y: 50 }], { steps: 2 }]);
      const events = inputs(s).map(c => [c.params.type, c.params.x, c.params.y, c.params.buttons]);
      assert.deepEqual(events, [["mouseMoved", 10, 10, 0], ["mousePressed", 10, 10, 1], ["mouseMoved", 30, 10, 1], ["mouseMoved", 50, 10, 1], ["mouseMoved", 50, 30, 1], ["mouseMoved", 50, 50, 1], ["mouseReleased", 50, 50, 0]]);
      s.cdp.dispose();
    });
    it("releases a held button when the invocation is cancelled mid-drag", async () => {
      const s = setup(); const controller = new AbortController(); let count = 0;
      s.setHook(method => { if (method === "Input.dispatchMouseEvent" && ++count === 4) controller.abort(); return undefined; });
      await assert.rejects(s.cdp.call("mouse.drag", [[{ x: 10, y: 10 }, { x: 50, y: 50 }], { steps: 5 }], undefined, controller.signal), { code: "CALL_ABORTED" });
      const last = inputs(s).at(-1)!;
      assert.equal(last.params.type, "mouseReleased"); assert.equal(last.params.buttons, 0);
      s.setHook(undefined); await s.cdp.call("click", [{ css: "button" }]); s.cdp.dispose();
    });
    it("reports hover, drag and wheel pointer feedback", async () => {
      const s = setup(); const actions: BrowserAgentAction[] = []; const observe = (a: BrowserAgentAction) => actions.push(a);
      await s.cdp.call("hover", [{ css: "button" }], undefined, undefined, observe);
      await s.cdp.call("mouse.wheel", [10, 20, { deltaY: 5 }], undefined, undefined, observe);
      await s.cdp.call("mouse.drag", [[{ x: 1, y: 2 }, { x: 30, y: 40 }]], undefined, undefined, observe);
      assert.deepEqual(actions.map(a => [a.kind, a.x, a.y]), [["hover", 20, 30], ["wheel", 10, 20], ["drag", 1, 2], ["drag", 30, 40]]); s.cdp.dispose();
    });
  });

  describe("page state, waiting and verified actions", () => {
    const isState = (expression: string) => /\)\("state",/.test(expression);
    const mouseEvents = (s: ReturnType<typeof setup>) => s.commands.filter(c => c.method === "Input.dispatchMouseEvent");
    it("reads element state and rejects bad options", async () => {
      const s = setup(); s.setEvaluation({ ref: "0:1", role: "checkbox", name: "Agree", visible: true, enabled: true, checked: true });
      assert.deepEqual(await s.cdp.call("state", [{ css: "input" }]), { ref: "0:1", role: "checkbox", name: "Agree", visible: true, enabled: true, checked: true });
      await assert.rejects(s.cdp.call("state", [{ css: "input" }, { timeout: -1 }]), { code: "INVALID_ARGUMENT" });
      await assert.rejects(s.cdp.call("state", [{ css: "input" }, { wait: 1 }]), { code: "INVALID_ARGUMENT" });
      s.setEvaluation({ error: "NOT_FOUND" }); await assert.rejects(s.cdp.call("state", [{ css: "input" }, { timeout: 0 }]), { code: "ACTION_TIMEOUT" });
      s.setEvaluation({ error: "AMBIGUOUS_LOCATOR" }); await assert.rejects(s.cdp.call("state", [{ css: "input" }]), { code: "AMBIGUOUS_LOCATOR" }); s.cdp.dispose();
    });
    it("waits for visible, hidden, attached and detached with a configurable timeout", async () => {
      const s = setup(); let calls = 0;
      s.setEvaluation(() => (++calls < 3 ? { error: "NOT_FOUND" } : { ref: "0:1", visible: true }));
      assert.equal((await s.cdp.call("waitFor", [{ css: "#late" }, { timeout: 2000 }])).visible, true); assert.ok(calls >= 3);
      s.setEvaluation({ error: "NOT_FOUND" });
      assert.equal(await s.cdp.call("waitFor", [{ css: "#gone" }, { state: "detached" }]), null);
      assert.equal(await s.cdp.call("waitFor", [{ css: "#gone" }, { state: "hidden" }]), null);
      s.setEvaluation({ error: "STALE_REF" }); assert.equal(await s.cdp.call("waitFor", [{ ref: "0:1" }, { state: "detached" }]), null);
      s.setEvaluation({ ref: "0:1", visible: false }); assert.equal(await s.cdp.call("waitFor", [{ css: "#x" }, { state: "hidden" }]), null);
      const started = Date.now(); s.setEvaluation({ ref: "0:1", visible: false });
      await assert.rejects(s.cdp.call("waitFor", [{ css: "#x" }, { timeout: 120 }]), (error: any) => error.code === "ACTION_TIMEOUT" && /not visible/.test(error.message));
      assert.ok(Date.now() - started < 1500);
      s.setEvaluation({ error: "AMBIGUOUS_LOCATOR", count: 2 }); await assert.rejects(s.cdp.call("waitFor", [{ css: "li" }, { timeout: 60 }]), (error: any) => /matches 2 elements/.test(error.message));
      s.setEvaluation({ error: "INVALID_QUERY" }); await assert.rejects(s.cdp.call("waitFor", [{}]), { code: "INVALID_QUERY" });
      await assert.rejects(s.cdp.call("waitFor", [{ css: "#x" }, { state: "gone" }]), { code: "INVALID_ARGUMENT" });
      await assert.rejects(s.cdp.call("waitFor", [{ css: "#x" }, { timeout: 99999 }]), { code: "INVALID_ARGUMENT" }); s.cdp.dispose();
    });
    it("tolerates navigation while waiting", async () => {
      const s = setup(); await s.cdp.call("console"); let calls = 0;
      s.setEvaluation(() => { if (++calls === 1) { s.emit("Page.frameNavigated", { frame: { id: "main", url: "https://next" } }); } return calls < 3 ? { error: "NOT_FOUND" } : { ref: "0:9", visible: true }; });
      assert.equal((await s.cdp.call("waitFor", [{ css: "#after-nav" }, { timeout: 2000 }])).ref, "0:9"); s.cdp.dispose();
    });
    it("honours the timeout option on actions and rejects bad ones before touching the page", async () => {
      const s = setup(); s.setEvaluation({ error: "NOT_ACTIONABLE" }); const started = Date.now();
      await assert.rejects(s.cdp.call("click", [{ css: "button" }, { timeout: 0 }]), { code: "ACTION_TIMEOUT" });
      await assert.rejects(s.cdp.call("fill", [{ css: "input" }, "x", { timeout: 0 }]), { code: "ACTION_TIMEOUT" });
      assert.ok(Date.now() - started < 1000, "timeout 0 does not wait the default 3s");
      const before = s.commands.length;
      for (const [method, args] of [["click", [{ css: "b" }, { timeout: "fast" }]], ["fill", [{ css: "i" }, "x", { timeout: 1, retries: 2 }]], ["press", [null, "Enter", { bogus: 1 }]], ["selectOption", [{ css: "s" }, "a", { timeout: 99999 }]], ["fill", [{ css: "i" }, "x", {}, "extra"]]] as [string, any[]][]) {
        await assert.rejects(s.cdp.call(method, args), { code: "INVALID_ARGUMENT" }, method);
      }
      assert.equal(s.commands.slice(before).some(c => c.method.startsWith("Input.")), false); s.cdp.dispose();
    });
    it("checks and unchecks only when needed and verifies the resulting state", async () => {
      const s = setup(); let checked = false; let clicked = false;
      s.setEvaluation((expression: string) => isState(expression) ? { ref: "0:1", role: "checkbox", visible: true, enabled: true, checked } : { ref: "0:1", x: 20, y: 30, rect: [0, 0, 40, 60] });
      const press = s.debuggerApi.sendCommand.bind(s.debuggerApi);
      s.debuggerApi.sendCommand = async (method: string, params: any, session?: string) => { if (method === "Input.dispatchMouseEvent" && params.type === "mouseReleased") { clicked = true; checked = !checked; } return press(method, params, session); };
      assert.deepEqual(await s.cdp.call("check", [{ css: "input" }]), { checked: true }); assert.equal(clicked, true);
      const events = mouseEvents(s).length;
      assert.deepEqual(await s.cdp.call("check", [{ css: "input" }]), { checked: true }); assert.equal(mouseEvents(s).length, events, "already checked: no input");
      assert.deepEqual(await s.cdp.call("uncheck", [{ css: "input" }]), { checked: false }); s.cdp.dispose();
    });
    it("fails check when the state does not change or the element is not checkable", async () => {
      const s = setup(); s.setEvaluation((expression: string) => isState(expression) ? { ref: "0:1", role: "radio", visible: true, enabled: true, checked: true } : { ref: "0:1", x: 20, y: 30, rect: [0, 0, 40, 60] });
      await assert.rejects(s.cdp.call("uncheck", [{ css: "input" }]), { code: "STATE_NOT_REACHED" });
      s.setEvaluation({ ref: "0:1", role: "button", visible: true, enabled: true });
      await assert.rejects(s.cdp.call("check", [{ css: "button" }]), { code: "NOT_CHECKABLE" });
      await assert.rejects(s.cdp.call("check", [{ css: "input" }, { foo: 1 }]), { code: "INVALID_ARGUMENT" }); s.cdp.dispose();
    });
  });

});

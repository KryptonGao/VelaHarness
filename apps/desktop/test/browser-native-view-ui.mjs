import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const self = fileURLToPath(import.meta.url);
if (!process.versions.electron) {
  const require = createRequire(import.meta.url);
  const temporary = mkdtempSync(join(tmpdir(), "vela-native-view-renderer-"));
  try {
    const { build } = await import("esbuild");
    await build({ stdin: { resolveDir: dirname(self), loader: "tsx", contents: `
      import { flushSync } from "react-dom";
      import { createRoot } from "react-dom/client";
      import { useBrowserTabs } from "../src/renderer/browser/useBrowserTabs";
      import { BrowserPanel } from "../src/renderer/components/browser/BrowserPanel";
      import { BrowserViewHost } from "../src/renderer/components/browser/BrowserViewHost";
      const root = createRoot(document.getElementById("root"));
      const commands = [];
      const subscribers = new Set();
      const createTab = (id, nativeView = false) => ({ id, conversationId: "owner", nativeView, url: "about:blank", title: "", loading: false,
        ready: true, canGoBack: false, canGoForward: false, error: null, width: 600, height: 400 });
      let snapshot = { tabs: [createTab("native", true), createTab("other", true), createTab("dom")], selected: {},
        activeConversationId: "previous", operating: [], focusRequest: null };
      window.vela = { browser: {
        command: async request => { commands.push(request); return snapshot; },
        subscribe: listener => { subscribers.add(listener); return () => subscribers.delete(listener); },
      } };
      const publish = patch => flushSync(() => {
        snapshot = { ...snapshot, ...patch };
        for (const listener of subscribers) listener(snapshot);
      });
      function Fixture({ id, visible }) {
        const browser = useBrowserTabs("owner");
        return <>
          <BrowserViewHost tabs={browser.allTabs} activeTabId={null} visibleTabIds={id ? [id] : []} visible={visible} hosted command={browser.command} />
          {browser.allTabs.map(tab => <div key={tab.id} id={tab.id}><BrowserPanel tabId={tab.id} controller={tab.controller} nativeView={tab.nativeView} /></div>)}
        </>;
      }
      globalThis.fixture = { commands,
        confirmOwner: activeConversationId => publish({ activeConversationId }),
        setViewport: viewportOverride => publish({ tabs: snapshot.tabs.map(tab => tab.id === "native" ? { ...tab, viewportOverride } : tab) }),
        setError: error => publish({ tabs: snapshot.tabs.map(tab => tab.id === "native" ? { ...tab, error } : tab) }),
        render: (id = "native", visible = true) => flushSync(() => root.render(<Fixture id={id} visible={visible} />)),
        unmount: () => flushSync(() => root.unmount()) };
      fixture.render();
    ` }, bundle: true, platform: "browser", format: "iife", jsx: "automatic", outfile: join(temporary, "renderer.js"),
    define: { "process.env.NODE_ENV": '"development"', "import.meta.env.DEV": "false" }, logLevel: "error" });
    writeFileSync(join(temporary, "index.html"), `<!doctype html><meta charset="utf-8"><style>
      [data-browser-viewport] { position: absolute; left: 20.25px; top: 60.25px; width: 600.5px; height: 400.5px; }
      #overlay { position: absolute; left: 260px; top: 350px; width: 350px; height: 100px; }
    </style><div id="root"></div><script src="renderer.js"></script>`);
    const env = { ...process.env, VELA_NATIVE_VIEW_TEST: temporary }; delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require("electron"), [self, `--user-data-dir=${join(temporary, "profile")}`], { env, stdio: "inherit" });
    const timer = setTimeout(() => child.kill("SIGKILL"), 30000);
    try {
      const { code, signal } = await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code, signal) => resolve({ code, signal }));
      });
      assert.equal(code, 0, `Renderer placement check failed${signal ? ` (${signal})` : ""}`);
    }
    finally { clearTimeout(timer); }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
} else {
  const { app, BrowserWindow } = await import("electron");
  const temporary = process.env.VELA_NATIVE_VIEW_TEST;
  app.setPath("userData", join(temporary, "profile"));
  app.setPath("sessionData", join(temporary, "profile"));
  void app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, width: 800, height: 650, webPreferences: { backgroundThrottling: false, offscreen: true } });
    win.webContents.on("console-message", event => { if (event.level === "error") console.error(event.message); });
    await win.loadFile(join(temporary, "index.html"));
    const js = source => win.webContents.executeJavaScript(source);
    const frames = () => js(`new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("No renderer frames; visibility: " + document.visibilityState)), 3500);
      requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); }));
    })`);
    const placements = () => js('fixture.commands.filter(request => request.type === "place-native")');
    const nativeBounds = { x: 21, y: 61, width: 599, height: 399 };
    const expected = (tabId, bounds) => ({ type: "place-native", tabId, bounds });
    const last = async (bounds, tabId = "native") => {
      await frames();
      assert.deepEqual((await placements()).findLast(request => request.tabId === tabId), expected(tabId, bounds));
    };

    await last(null);
    assert.equal(await js('fixture.commands.some(request => request.type === "activate" && request.conversationId === "owner")'), true);
    assert.ok((await placements()).every(request => request.bounds === null));
    await js('fixture.confirmOwner("owner")');
    await last(nativeBounds);
    await last(null, "other");
    await js('fixture.setViewport({width:1200,height:900})');
    assert.match(await js('document.querySelector(".browser-guest-frame[role=status]").textContent'), /1200 × 900/);
    await js('fixture.setViewport({width:200,height:300})');
    assert.equal(await js('document.querySelector(".browser-guest-frame[role=status]")'), null);
    await js('fixture.setViewport(undefined)');
    assert.equal(await js('document.querySelectorAll("webview").length'), 1);
    assert.equal(await js('document.querySelector("#native .browser-empty, #native .browser-annotate") === null'), true);
    assert.equal(await js('!!document.querySelector("#dom .browser-empty") && !!document.querySelector("#dom .browser-annotate")'), true);
    await js('globalThis.originalWebview = document.querySelector("webview"); document.querySelector("#native .browser-viewport").style.width = "600.6px"');
    await frames();
    assert.equal((await placements()).filter(request => request.tabId === "native" && request.bounds !== null).length, 1);
    await js('document.querySelector("#native .browser-viewport").style.width = "580.5px"');
    const smaller = { ...nativeBounds, width: 579 };
    await last(smaller);
    await js('fixture.confirmOwner("previous")');
    await last(null);
    await js('fixture.confirmOwner("owner")');
    await last(smaller);
    assert.equal((await placements()).filter(request => request.tabId === "native" && request.bounds?.width === smaller.width).length, 2);

    await js('const overlay = document.createElement("div"); overlay.id = "overlay"; overlay.dataset.floatingChat = "collapsed"; document.body.append(overlay)');
    await last({ ...smaller, height: 281 });
    await js('document.querySelector("#overlay").className = "window-toast"; delete document.querySelector("#overlay").dataset.floatingChat');
    await last({ ...smaller, height: 281 });
    await js('document.querySelector("#overlay").className = "dock-popover"');
    await last(null);
    await js('document.querySelector("#overlay").style.left = "610px"');
    await last(smaller);
    await js('document.querySelector("#overlay").remove(); const modal = document.createElement("dialog"); modal.textContent = "Modal"; document.body.append(modal); modal.showModal()');
    await last(null);
    await js('document.querySelector("dialog").remove()');
    await last(smaller);

    for (const attribute of ["data-workbench-dragging", "data-view-transition", "data-resizing"]) {
      await js(`document.documentElement.setAttribute(${JSON.stringify(attribute)}, "true")`);
      await last(null);
      await js(`document.documentElement.removeAttribute(${JSON.stringify(attribute)})`);
      await last(smaller);
    }
    await js('document.querySelector("#native").inert = true');
    await last(null);
    await js('document.querySelector("#native").inert = false');
    await last(smaller);
    await js('fixture.setError({ code: "load-failed" })');
    await last(null);
    assert.equal(await js('!!document.querySelector("#native .browser-error")'), true);
    await js('fixture.setError(null)');
    await last(smaller);
    await js('fixture.render("native", false)');
    await last(null);
    await js('fixture.render()');
    await last(smaller);
    await js('fixture.render("other")');
    await last(nativeBounds, "other");
    assert.deepEqual((await placements()).at(-2), expected("native", null));
    assert.equal(await js('document.querySelector("webview") === originalWebview'), true);
    await js('fixture.unmount()');
    await last(null, "other");
    assert.ok((await placements()).every(request => request.tabId !== "dom"));
    win.destroy();
    app.exit(0);
  }).catch(error => {
    console.error(error);
    app.exit(1);
  });
}

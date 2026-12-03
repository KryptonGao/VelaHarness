import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readStyles } from "./read-styles.mjs";

const desktop = fileURLToPath(new URL("..", import.meta.url));
const require = createRequire(join(desktop, "package.json"));
const temporaryKey = "VELA_CONTEXT_COMPACTION_UI_TEMP";

if (!process.versions.electron) {
  const temporary = mkdtempSync(join(tmpdir(), "vela-context-compaction-ui-"));
  try {
    const { build } = await import("esbuild");
    await build({
      entryPoints: [join(desktop, "test/context-compaction-fixture.tsx")],
      bundle: true, platform: "browser", format: "iife", jsx: "automatic",
      outfile: join(temporary, "ui.js"), loader: { ".svg": "dataurl" },
      define: { "process.env.NODE_ENV": '"development"', "import.meta.env.DEV": "false" },
      logLevel: "error",
    });
    writeFileSync(join(temporary, "index.html"), '<!doctype html><html data-scheme="light"><head><meta charset="utf-8"><style>' +
      readStyles(join(desktop, "src/renderer/styles.css")) +
      '\n#root { display: flex; height: 100vh; }</style></head><body><div id="root"></div><script src="ui.js"></script></body></html>');
    const env = { ...process.env, [temporaryKey]: temporary };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require("electron"), [fileURLToPath(import.meta.url)], { env, stdio: "inherit" });
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    try {
      const code = await new Promise((done, reject) => { child.once("error", reject); child.once("exit", done); });
      assert.equal(code, 0, "Context compaction Electron checks failed");
    } finally { clearTimeout(timer); }
  } finally {
    assert.ok(resolve(temporary).startsWith(resolve(tmpdir()) + "/vela-context-compaction-ui-"));
    rmSync(resolve(temporary), { recursive: true, force: true });
  }
} else {
  const { app, BrowserWindow } = await import("electron");
  const temporary = process.env[temporaryKey];
  app.setPath("userData", join(temporary, "profile"));
  void app.whenReady().then(async () => {
    const win = new BrowserWindow({ width: 360, height: 750, useContentSize: true, show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const errors = [];
    win.webContents.on("console-message", event => { if (event.level === "error") errors.push(event.message); });
    const evaluate = code => win.webContents.executeJavaScript(code);
    const until = async code => {
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline) {
        if (await evaluate(code)) return;
        await new Promise(done => setTimeout(done, 20));
      }
      throw new Error(`Timed out waiting for ${code}`);
    };
    const emit = (asyncCompaction, conversationId = "chat-a") => evaluate(`emit(${JSON.stringify({
      type: "async_compaction", conversationId, asyncCompaction,
    })})`);
    const status = () => evaluate(`document.querySelector('.ctx-compaction-status')?.textContent ?? null`);
    const markerCount = () => evaluate(`document.querySelectorAll('.ctx-track .ctx-marker').length`);
    const running = "Organizing context in the background…";
    try {
      await win.loadFile(join(temporary, "index.html"));
      await until(`document.querySelector('.ctx-marker')`);
      assert.equal(await markerCount(), 1, "Opt-out keeps only the existing marker");
      assert.match(await evaluate(`document.querySelector('.ctx-legend-note').textContent`), /where auto-compaction starts/);
      assert.equal(await status(), null);
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('.ctx-track')).height`), "8px");

      await evaluate(`setContext({ asyncCompactAt: 47_950, asyncCompaction: { status: 'running' } })`);
      assert.equal(await status(), running, "Snapshots hydrate in-flight background work");
      assert.equal(await evaluate(`document.querySelector('.ctx-compaction-waiting')`), null);
      for (const localeCase of [
        ["zh-CN", "正在后台整理上下文…"], ["zh-TW", "正在背景整理上下文…"],
        ["ja", "バックグラウンドでコンテキストを整理中…"], ["ko", "백그라운드에서 컨텍스트 정리 중…"], ["en", running],
      ]) {
        await evaluate(`setLocale(${JSON.stringify(localeCase[0])})`);
        assert.equal(await status(), localeCase[1]);
      }
      const colors = [];
      for (const scheme of ["light", "dark"]) {
        await evaluate(`document.documentElement.dataset.scheme = ${JSON.stringify(scheme)}`);
        const geometry = await evaluate(`(() => {
          const track = document.querySelector('.ctx-track');
          const background = track.querySelector('.ctx-marker-background');
          const foreground = track.querySelector('.ctx-marker-foreground');
          const first = background.getBoundingClientRect();
          const second = foreground.getBoundingClientRect();
          const bar = track.getBoundingClientRect();
          return {
            width: innerWidth,
            separation: second.top - first.bottom,
            horizontalOverlap: first.right - second.left,
            markersInside: first.top >= bar.top && second.bottom <= bar.bottom,
            foregroundColor: getComputedStyle(foreground).backgroundColor,
            backgroundColor: getComputedStyle(background).backgroundColor,
            legendFits: Array.from(document.querySelectorAll('.ctx-legend-note')).every(note => note.scrollWidth <= note.clientWidth),
          };
        })()`);
        assert.ok(geometry.width <= 390, `${scheme}: fixture must have a narrow viewport`);
        assert.ok(geometry.horizontalOverlap > 0, `${scheme}: markers exercise nearly identical x positions`);
        assert.ok(geometry.separation >= 1 && geometry.markersInside, `${scheme}: both markers fit without overlapping`);
        assert.notEqual(geometry.foregroundColor, geometry.backgroundColor, `${scheme}: markers have distinct theme colors`);
        assert.ok(geometry.legendFits, `${scheme}: threshold labels fit the card`);
        colors.push([geometry.foregroundColor, geometry.backgroundColor]);
      }
      assert.notDeepEqual(colors[0], colors[1], "Marker colors follow the theme");

      await emit({ status: "waiting" }, "chat-b");
      assert.equal(await status(), running, "Another conversation's progress never replaces the visible status");
      await emit({ status: "ready" });
      assert.equal(await status(), "Background summary ready");
      assert.equal(await evaluate(`document.querySelector('.ctx-compaction-waiting')`), null);
      await emit({ status: "waiting" });
      assert.equal(await status(), "Waiting for context compaction…");
      assert.equal(await evaluate(`document.querySelector('.ctx-compaction-waiting')?.getAttribute('role')`), "status");

      await emit({ status: "idle", lastCompaction: { beforeTokens: 48_120, afterTokens: 19_042, durationMs: 1_560 } });
      assert.equal(await status(), null);
      const metrics = () => evaluate(`Array.from(document.querySelectorAll('.ctx-row')).find(row => row.textContent.includes('Last compaction'))?.textContent ?? null`);
      assert.match(await metrics(), /48,120 → 19,042 tokens · 1\.6 sec/);
      await emit(null);
      assert.equal(await markerCount(), 1);
      assert.equal(await metrics(), null);
      assert.deepEqual(errors, []);
      console.log("Context compaction: legacy opt-out, narrow dual markers in light/dark, five locales, scoped stream status, metrics and disable passed");
    } finally { win.destroy(); }
  }).then(() => app.exit(0), error => { console.error(error); app.exit(1); });
}

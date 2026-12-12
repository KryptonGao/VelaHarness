/** Renderer behavior checks for the update settings page and restart notice: node apps/desktop/test/updates-ui.mjs */
import { readStyles } from "./read-styles.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(resolve(here, "../package.json"));
const releaseNotes = [
  "## Startup improvements",
  "",
  "- Faster **startup**",
  "- See the [upgrade guide](https://example.test/upgrade).",
  "",
  "| Area | Change |",
  "| --- | --- |",
  "| Startup | Less waiting |",
  "",
  ...Array.from({ length: 24 }, (_, index) => `Note ${index + 1}: Your workspace opens where you left off.\n`),
].join("\n");

const mockScript = String.raw`
(() => {
  const listeners = new Set();
  const fixture = window.fixture = {
    calls: [],
    state: { status: "idle", currentVersion: "1.0.5", autoUpdate: true, installable: true },
    set(patch) {
      fixture.state = { ...fixture.state, ...patch };
      for (const listener of listeners) listener({ ...fixture.state });
    },
  };
  const record = (method, ...args) => { fixture.calls.push({ method, args }); };
  window.vela = {
    updates: {
      getState: async () => ({ ...fixture.state }),
      subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
      check: async () => {
        record("check");
        fixture.set({ status: "checking" });
        await new Promise((resolve) => setTimeout(resolve, 30));
        fixture.set({ status: "up-to-date", checkedAt: Date.UTC(2026, 9, 10, 8, 30) });
        return { ...fixture.state };
      },
      download: async () => { record("download"); fixture.set({ status: "downloading", progress: { receivedBytes: 42, totalBytes: 100 } }); return { ...fixture.state }; },
      restart: async () => { record("restart"); },
      setAutoUpdate: async (enabled) => { record("setAutoUpdate", enabled); fixture.set({ autoUpdate: enabled }); return { ...fixture.state }; },
      openReleasePage: async () => { record("openReleasePage"); },
    },
  };
})();
`;

if (!process.versions.electron) {
  const temp = mkdtempSync(join(tmpdir(), "vela-updates-ui-"));
  try {
    const { build } = await import("esbuild");
    await build({
      stdin: {
        contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { UpdatesPage } from './apps/desktop/src/renderer/components/settings/UpdatesPage';
      import { UpdateNotice } from './apps/desktop/src/renderer/components/UpdateNotice';
      import { settingsCopy } from './apps/desktop/src/renderer/components/settings-copy';
      import { AppLocaleProvider, setActiveLocale } from './apps/desktop/src/renderer/locale';
      const root = createRoot(document.getElementById('root'));
      window.renderUpdates = (locale) => {
        setActiveLocale(locale);
        document.documentElement.lang = locale;
        root.render(<AppLocaleProvider locale={locale}>
          <div className="settings-content"><UpdatesPage copy={settingsCopy(locale)} locale={locale} /></div>
          <UpdateNotice key={locale} locale={locale} />
        </AppLocaleProvider>);
      };
      window.renderUpdates('en');
    `,
        resolveDir: resolve(here, "../../.."),
        loader: "tsx",
      },
      loader: { ".svg": "dataurl", ".png": "dataurl" },
      bundle: true,
      outfile: join(temp, "ui.js"),
      platform: "browser",
      format: "iife",
      jsx: "automatic",
      define: { "process.env.NODE_ENV": '"development"' },
    });
    writeFileSync(
      join(temp, "index.html"),
      '<!doctype html><html><head><meta charset="utf-8"><style>' +
        readStyles(resolve(here, "../src/renderer/styles.css")) +
        '</style><link rel="stylesheet" href="ui.css"></head><body><div id="root" style="padding:24px;max-width:800px;height:100vh"></div><script>' +
        mockScript +
        '</script><script src="ui.js"></script></body></html>',
    );
    const env = { ...process.env, VELA_UPDATES_UI_TEMP: temp };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require("electron"), [fileURLToPath(import.meta.url)], { env, stdio: "inherit" });
    const timer = setTimeout(() => child.kill("SIGKILL"), 45000);
    const code = await new Promise((res, rej) => { child.once("error", rej); child.once("exit", res); });
    clearTimeout(timer);
    assert.equal(code, 0, "Update renderer behavior checks failed");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
} else {
  const { app, BrowserWindow } = await import("electron");
  app.setPath("userData", join(process.env.VELA_UPDATES_UI_TEMP, "profile"));
  void app.whenReady().then(async () => {
    const win = new BrowserWindow({
      show: false, width: 1000, height: 760,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    try {
      const errors = [];
      win.webContents.on("console-message", (event) => { if (event.level === "error") errors.push(event.message); });
      await win.loadFile(join(process.env.VELA_UPDATES_UI_TEMP, "index.html"));
      const evaluate = (code) => win.webContents.executeJavaScript(code);
      const until = async (code) => {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          if (await evaluate(code)) return;
          await new Promise((res) => setTimeout(res, 20));
        }
        throw new Error("Timed out: " + code);
      };
      const page = () => evaluate("document.querySelector('.update-card').textContent");
      const buttons = () => evaluate("Array.from(document.querySelectorAll('.update-card button')).map(node => node.textContent)");
      const noticeText = () => evaluate("document.querySelector('.update-notice')?.textContent ?? null");
      const click = (selector, label) => evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(node => node.textContent === ${JSON.stringify(label)}).click()`);
      const capture = async (name) => {
        if (!process.env.VELA_UPDATES_UI_CAPTURE) return;
        await new Promise((res) => setTimeout(res, 250));
        writeFileSync(join(process.env.VELA_UPDATES_UI_CAPTURE, name + ".png"), (await win.webContents.capturePage()).toPNG());
      };

      const notesTrigger = `document.querySelector('.update-card button[aria-haspopup="dialog"]')`;
      const dialog = "dialog.modal:modal";
      const notesBody = `${dialog} .modal-body`;
      const notesClosed = "![...document.querySelectorAll('.modal')].some(node => node.matches('[open]') || node.checkVisibility())";
      const assertNotesUnavailable = async (reason) => {
        assert.equal(await evaluate(`!${notesTrigger}`), true, `${reason}: no release-notes button`);
        assert.equal(await evaluate(notesClosed), true, `${reason}: no visible release-notes dialog`);
      };
      const openNotes = async (label) => {
        assert.equal(await evaluate(notesClosed), true, "release notes do not open on their own");
        assert.deepEqual(await evaluate(`(() => {
          const button = ${notesTrigger};
          return button && [button.textContent, button.classList.contains('settings-secondary'), button.disabled];
        })()`), [label, true, false]);
        await evaluate(`(() => { const button = ${notesTrigger}; button.focus(); button.click(); })()`);
        await until(`!!document.querySelector('${dialog}')`);
        assert.ok(await evaluate(`document.querySelector('${dialog}').contains(document.activeElement)`), "focus enters the dialog");
      };
      const assertNotesDismissed = async () => {
        await until(notesClosed);
        await until(`document.activeElement === ${notesTrigger}`);
      };

      await until("!!document.querySelector('.update-card')");
      assert.match(await page(), /Vela 1\.0\.5/);
      assert.match(await page(), /Choose “Check for updates”/);
      assert.equal(await noticeText(), null, "nothing to announce yet");
      assert.equal(await evaluate("document.querySelector('[role=switch]').getAttribute('aria-checked')"), "true");
      console.log("PASS idle state shows the version and a manual check");

      await click(".update-card button", "Check for updates");
      await until("document.querySelector('.update-status')?.textContent === 'Checking for updates…'");
      await until("document.querySelector('.update-status')?.textContent === \"You're up to date.\"");
      assert.match(await page(), /Last checked:/);
      assert.deepEqual(await evaluate("fixture.calls.map(call => call.method)"), ["check"]);
      console.log("PASS manual check walks through checking to up to date");

      for (const [reason, version, notes] of [
        ["missing notes", "1.0.6-rc.1"],
        ["empty notes", "1.0.6-rc.2", ""],
        ["whitespace-only notes", "1.0.6-rc.3", " \t\n "],
      ]) {
        await evaluate(`fixture.set(${JSON.stringify({ status: "available", version, autoUpdate: false, notes })})`);
        await until(`document.querySelector('.update-status')?.textContent.includes(${JSON.stringify(version)})`);
        await assertNotesUnavailable(reason);
      }
      await evaluate(`fixture.set({ version: undefined, notes: ${JSON.stringify(releaseNotes)} })`);
      await until("!document.querySelector('.update-status').textContent.includes('1.0.6-rc.3')");
      await assertNotesUnavailable("missing version");
      console.log("PASS release notes require nonblank notes and a version");

      await evaluate("fixture.set({ version: '1.0.6' })");
      await until("document.querySelector('.update-status')?.textContent.includes('1.0.6')");
      assert.match(await page(), /Version 1\.0\.6 is available to download\./);
      assert.equal(await noticeText(), null, "installable updates wait for consent without a popup");
      assert.equal(await evaluate("!!document.querySelector('.update-card details')"), false, "no inline release-notes disclosure");
      win.show();
      win.focus();
      win.webContents.focus();
      await until("document.hasFocus()");
      await openNotes("View release notes");
      assert.equal(await evaluate(`document.querySelector('${dialog} .modal-head h2').textContent`), "What's new");
      assert.ok(await evaluate(`!!document.querySelector('${dialog} .modal-close')`));
      assert.equal(await evaluate(`document.querySelector('${dialog} .modal-foot button').textContent`), "Done");
      assert.deepEqual(await evaluate(`(() => {
        const body = document.querySelector('${notesBody}');
        const markdown = body.querySelector('.md-content');
        const texts = (selector) => Array.from(markdown.querySelectorAll(selector), node => node.textContent);
        return {
          lang: body.getAttribute('lang'),
          heading: texts('h2'), list: texts('ul li'), emphasis: texts('li strong'),
          link: markdown.querySelector('li a')?.getAttribute('href'),
          columns: texts('table thead th'), cells: texts('table tbody td'),
        };
      })()`), {
        lang: "en",
        heading: ["Startup improvements"], list: ["Faster startup", "See the upgrade guide."], emphasis: ["startup"],
        link: "https://example.test/upgrade", columns: ["Area", "Change"], cells: ["Startup", "Less waiting"],
      });
      const englishNotes = await evaluate(`document.querySelector('${notesBody}').textContent`);
      win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
      win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
      await assertNotesDismissed();

      await openNotes("View release notes");
      await evaluate(`document.querySelector('${dialog} .modal-close').click()`);
      await assertNotesDismissed();

      await evaluate("window.renderUpdates('zh-CN')");
      await until(`${notesTrigger}?.textContent === '查看更新内容'`);
      const moveOverAuthor = async (part) => {
        const target = `document.querySelector('.about-author-row ${part}')`;
        const point = await evaluate(`(() => { const rect = ${target}.getBoundingClientRect(); return { x: Math.floor(rect.left + rect.width / 2), y: Math.floor(rect.top + rect.height / 2) }; })()`);
        win.webContents.sendInputEvent({ type: "mouseMove", ...point });
        await until(`${target}.matches(':hover')`);
      };
      const [normal, accent] = await evaluate(`(() => {
        const row = document.querySelector('.about-author-row');
        const sample = row.appendChild(document.createElement('span'));
        sample.style.color = 'var(--accent-blue)';
        const colors = [getComputedStyle(row).color, getComputedStyle(sample).color];
        sample.remove(); return colors;
      })()`);
      const platformColors = () => evaluate("Array.from(document.querySelectorAll('.about-author-row a > span'), label => getComputedStyle(label).color)");
      await moveOverAuthor('h3');
      assert.deepEqual(await platformColors(), [normal, normal]);
      await capture("about-author-zh");
      await moveOverAuthor('a:first-of-type > span');
      assert.deepEqual(await platformColors(), [accent, normal]);
      await moveOverAuthor('a:last-of-type > span');
      assert.deepEqual(await platformColors(), [normal, accent]);
      await capture("about-author-hover-zh");
      await moveOverAuthor('a:last-of-type > svg');
      assert.deepEqual(await platformColors(), [normal, normal], "only the name, not its icon, triggers the hover color");
      await openNotes("查看更新内容");
      assert.equal(await evaluate(`document.querySelector('${dialog} .modal-head h2').textContent`), "更新内容");
      assert.match(await evaluate(`document.querySelector('${dialog} .modal-foot').textContent`), /英文原文/);
      assert.equal(await evaluate(`document.querySelector('${notesBody}').getAttribute('lang')`), "en");
      assert.equal(await evaluate(`document.querySelector('${notesBody}').textContent`), englishNotes, "release notes stay verbatim in Chinese UI");
      await capture("release-notes-zh");

      const scroll = await evaluate(`(() => {
        const modal = document.querySelector('${dialog}');
        const body = modal.querySelector('.modal-body');
        const bounds = () => ['.modal-head', '.modal-foot'].map(selector => {
          const { top, bottom } = modal.querySelector(selector).getBoundingClientRect();
          return { top, bottom };
        });
        const before = bounds();
        const start = body.scrollTop;
        body.scrollBy({ top: 200, behavior: 'instant' });
        return { overflow: getComputedStyle(body).overflowY, moved: body.scrollTop > start,
          before, after: bounds(), viewport: innerHeight };
      })()`);
      assert.match(scroll.overflow, /^(auto|scroll)$/);
      assert.ok(scroll.moved, "long notes scroll within the dialog body");
      assert.ok(scroll.before.every(({ top, bottom }) => top >= 0 && bottom > top && bottom <= scroll.viewport), "header and footer fit in the viewport");
      assert.deepEqual(scroll.after, scroll.before, "scrolling leaves the header and footer in place");
      await click(`${dialog} .modal-foot button`, "完成");
      await assertNotesDismissed();
      assert.deepEqual(await evaluate("fixture.calls.map(call => call.method)"), ["check"], "release-notes controls do not invoke update actions");
      console.log("PASS release-notes Markdown, localization, scrolling, and dismissal with focus return");

      await evaluate("window.renderUpdates('en')");
      await until(`${notesTrigger}?.textContent === 'View release notes'`);
      await click(".update-card button", "Download update");
      await until("document.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow') === '42'");
      assert.equal(await evaluate("document.querySelector('[role=progressbar] span').style.width"), "42%");
      assert.deepEqual((await buttons()).sort(), ["Check for updates", "View release notes"]);
      assert.equal(await evaluate(`${notesTrigger}.disabled`), false, "notes remain available during download");
      assert.equal(await evaluate("[...document.querySelectorAll('.update-card button')].find(node => node.textContent === 'Check for updates').disabled"), true);
      assert.equal(await evaluate("fixture.calls.at(-1).method"), "download");
      console.log("PASS download button and progress bar");
      await capture("downloading");

      await evaluate("fixture.set({ status: 'ready', progress: undefined, autoUpdate: true })");
      await until("!!document.querySelector('.update-notice')");
      assert.match(await noticeText(), /Vela 1\.0\.6 has been downloaded/);
      assert.match(await page(), /downloaded and its signature verified/);
      assert.match(await page(), /installs automatically when you quit/);
      assert.equal(await evaluate(`${notesTrigger}?.disabled`), false, "notes remain available when ready");
      assert.equal(await evaluate(notesClosed), true, "update state changes do not open release notes");
      await capture("ready");
      await click(".update-notice button", "Later");
      await until("!document.querySelector('.update-notice')");
      await evaluate("fixture.set({ status: 'ready' })");
      await new Promise((res) => setTimeout(res, 100));
      assert.equal(await noticeText(), null, "dismissed for this version");
      await click(".update-card button", "Restart now");
      assert.equal(await evaluate("fixture.calls.at(-1).method"), "restart");
      await evaluate("fixture.set({ version: '1.0.7' })");
      await until("!!document.querySelector('.update-notice')");
      await click(".update-notice button", "Restart now");
      assert.equal(await evaluate("fixture.calls.filter(call => call.method === 'restart').length"), 2);
      console.log("PASS ready state prompts for restart, can be dismissed per version");

      await evaluate("fixture.set({ status: 'available', version: '1.0.8', installable: false })");
      await until("document.querySelector('.update-notice button')?.textContent === 'Open release page'");
      assert.match(await noticeText(), /Vela 1\.0\.8 is available/);
      assert.match(await page(), /can't update itself/);
      await click(".update-card button", "Open release page");
      assert.equal(await evaluate("fixture.calls.at(-1).method"), "openReleasePage");
      await capture("manual");
      console.log("PASS installations that cannot replace themselves point to the release page");

      await evaluate("fixture.set({ status: 'error', installable: true, error: { code: 'signature', message: 'SHA256SUMS.txt signature does not match' } })");
      await until("!document.querySelector('.update-notice') && document.querySelector('.update-status').classList.contains('error')");
      await assertNotesUnavailable("error status with stale version and notes");
      assert.match(await page(), /signature could not be verified/);
      assert.match(await page(), /SHA256SUMS\.txt signature does not match/);
      assert.equal(await evaluate("document.querySelector('.update-status').classList.contains('error')"), true);
      await capture("error");
      console.log("PASS errors are explained without a popup");

      await evaluate("fixture.set({ status: 'idle', error: undefined })");
      await evaluate("document.querySelector('[role=switch]').click()");
      await until("document.querySelector('[role=switch]').getAttribute('aria-checked') === 'false'");
      assert.deepEqual(await evaluate("fixture.calls.at(-1)"), { method: "setAutoUpdate", args: [false] });
      console.log("PASS automatic update switch persists through the API");

      await evaluate("fixture.set({ status: 'ready', version: '1.0.9' }); window.renderUpdates('zh-CN')");
      await until("document.querySelector('.update-notice')?.textContent.includes('已下载')");
      assert.match(await noticeText(), /Vela 1\.0\.9 已下载/);
      assert.match(await page(), /已下载并通过签名校验/);
      await capture("ready-zh");
      for (const [locale, title, button] of [["zh-TW", "Vela 1.0.9 已下載", "立即重新啟動"], ["ja", "Vela 1.0.9 をダウンロードしました", "今すぐ再起動"], ["ko", "Vela 1.0.9 다운로드 완료", "지금 다시 시작"]]) {
        await evaluate(`window.renderUpdates(${JSON.stringify(locale)})`);
        await until(`document.querySelector('.update-notice')?.textContent.includes(${JSON.stringify(title)})`);
        assert.ok((await noticeText()).includes(button), `${locale}: ${await noticeText()}`);
        assert.ok(!/[简发进检]/.test(await page()), `${locale} leaks Simplified Chinese: ${await page()}`);
      }
      console.log("PASS notice and page are localized in every language");

      await evaluate("delete window.vela.updates; window.renderUpdates('zh-CN')");
      await until("document.querySelector('.settings-note')?.textContent === '更新功能暂不可用。'");
      const source = `document.querySelector('[data-setting-id="about-exchange-rate"]')`;
      assert.equal(await evaluate(`${source}.querySelector('h3').textContent`), "汇率来源");
      assert.equal(await evaluate(`${source}.querySelector('a').href`), "https://frankfurter.dev/");
      assert.match(await evaluate(`${source}.querySelector('a').textContent`), /Frankfurter/);
      const authorRow = '[data-setting-id="about-author"]';
      assert.equal(await evaluate(`document.querySelector('${authorRow} h3').textContent`), "作者");
      assert.equal(await evaluate(`document.querySelector('${authorRow} .settings-hint').textContent`), "KryptonGao");
      assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('${authorRow} a'), link =>
        [link.firstElementChild.dataset.icon, link.textContent])`), [["social-x", "X"], ["github", "GitHub"]]);
      for (const width of [1000, 480]) {
        win.setContentSize(width, 700);
        await until(`innerWidth === ${width}`);
        assert.ok(await evaluate(`(() => {
          const row = document.querySelector('${authorRow}');
          const boxes = Array.from(row.querySelectorAll('h3, .settings-hint, a svg, a span'), element => element.getBoundingClientRect());
          return row.scrollWidth <= row.clientWidth && boxes.every((box, index) => box.width > 0 && (!index || box.left >= boxes[index - 1].right))
            && Math.max(...boxes.map(box => box.top)) < Math.min(...boxes.map(box => box.bottom));
        })()`), `author, brand icons and names fit on one line at ${width}px`);
      }
      const opened = [];
      win.webContents.setWindowOpenHandler(({ url }) => { opened.push(url); return { action: "deny" }; });
      for (const label of ["X", "GitHub"]) await click(`${authorRow} a span`, label);
      assert.deepEqual(opened, ["https://x.com/KryptonGao", "https://github.com/KryptonGao"]);

      await evaluate(`document.querySelector('${authorRow} a').focus()`);
      const press = keyCode => {
        win.webContents.sendInputEvent({ type: "keyDown", keyCode });
        win.webContents.sendInputEvent({ type: "keyUp", keyCode });
      };
      press("Tab");
      await until(`document.activeElement === document.querySelector('${authorRow} a:last-child')`);
      const keyboardOpen = new Promise(resolve => win.webContents.setWindowOpenHandler(({ url }) => { resolve(url); return { action: "deny" }; }));
      press("Return");
      assert.equal(await keyboardOpen, "https://github.com/KryptonGao");
      console.log("PASS single-row author profile links open from their names and the keyboard, even without the update API");

      const project = `document.querySelector('[data-setting-id="about-opentype"]')`;
      assert.equal(await evaluate(`${project}.querySelector('h3').textContent`), "作者的其他项目");
      assert.equal(await evaluate(`${project}.querySelector('h4').textContent`), "OpenType");
      assert.match(await evaluate(`${project}.querySelector('p').textContent`), /语音输入/);
      await until(`${project}.querySelector('img').naturalWidth > 0`);
      assert.ok(await evaluate(`${project}.scrollWidth <= ${project}.clientWidth`), "project fits the narrow settings pane");
      press("Tab");
      await until(`document.activeElement === ${project}.querySelector('a')`);
      const projectOpen = new Promise(resolve => win.webContents.setWindowOpenHandler(({ url }) => { resolve(url); return { action: "deny" }; }));
      press("Return");
      assert.equal(await projectOpen, "https://kryptongao.github.io/OpenType/");
      console.log("PASS OpenType shows its bundled icon and description and opens the project website from the keyboard");

      press("Tab");
      await until(`document.activeElement === ${source}.querySelector('a')`);
      const rateOpen = new Promise(resolve => win.webContents.setWindowOpenHandler(({ url }) => { resolve(url); return { action: "deny" }; }));
      press("Return");
      assert.equal(await rateOpen, "https://frankfurter.dev/");
      console.log("PASS exchange rate credit opens Frankfurter from the keyboard");

      assert.deepEqual(errors, [], "no renderer console errors");
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
}

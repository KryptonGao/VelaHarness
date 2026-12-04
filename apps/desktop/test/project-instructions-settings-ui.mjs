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

if (!process.versions.electron) {
  const temporary = mkdtempSync(join(tmpdir(), "vela-project-instructions-ui-"));
  try {
    const { build } = await import("esbuild");
    await build({
      stdin: {
        contents: `
          import { useRef, useState } from 'react';
          import { createRoot } from 'react-dom/client';
          import { AppLocaleProvider, setActiveLocale } from './src/renderer/locale';
          import { PageColumns } from './src/renderer/components/PageNavigation';
          import { settingsCopy } from './src/renderer/components/settings-copy';
          import { AgentDefaultsPage } from './src/renderer/components/settings/AgentDefaultsPage';
          import { SettingsNav } from './src/renderer/components/settings/SettingsNav';
          import { resolveSettingsEntries, searchSettings } from './src/renderer/components/settings/settings-search';
          import { useSettingsJump } from './src/renderer/components/settings/useSettingsJump';

          let stored = { provider: null, modelId: null, thinkingLevel: 'high', instructions: 'Keep replies concise.' };
          let releaseLoad;
          let failNextSave = false;
          const writes = [];
          const ready = new Promise(resolve => { releaseLoad = resolve; });
          window.fixture = {
            releaseLoad,
            getStored: () => stored,
            getWrites: () => writes,
            disableExternally: () => { stored = { ...stored, projectInstructions: { enabled: false, files: 'both' } }; },
            rejectSave: () => { failNextSave = true; },
          };
          window.vela = {
            getAgentSettings: async () => { await ready; return structuredClone(stored); },
            saveAgentSettings: async next => {
              writes.push(structuredClone(next));
              if (failNextSave) {
                failNextSave = false;
                throw new Error('Simulated save failure');
              }
              stored = { ...stored, ...structuredClone(next) };
              return structuredClone(stored);
            },
            getContextLimit: async () => ({ limitTokens: null }),
            getTaskBudget: async () => ({ enabled: false }),
          };
          const pages = ['appearance', 'defaults'];
          const project = { sandboxMode: 'ask' };
          function Fixture() {
            const [locale, setLocale] = useState('en');
            const [page, setPage] = useState('appearance');
            const [query, setQuery] = useState('');
            const [jump, setJump] = useState(null);
            const searchRef = useRef(null);
            const contentRef = useRef(null);
            const copy = settingsCopy(locale);
            const entries = resolveSettingsEntries(copy).filter(entry => pages.includes(entry.page));
            window.fixture.setLocale = setLocale;
            setActiveLocale(locale);
            useSettingsJump(contentRef, jump, page);
            return <AppLocaleProvider locale={locale}>
              <main className="page-view settings-view">
                <header className="page-header settings-header" />
                <PageColumns className="settings-body" navigation={
                  <SettingsNav copy={copy} page={page} pages={pages} searchRef={searchRef} query={query}
                    onQuery={setQuery} results={searchSettings(query, entries)}
                    onPage={next => { setJump(null); setPage(next); }}
                    onPick={({entry}) => {
                      setPage(entry.page);
                      setQuery('');
                      setJump(current => ({ id: entry.id, nonce: (current?.nonce ?? 0) + 1 }));
                    }} />
                }>
                  <div className="page-content settings-content" ref={contentRef}>
                    <header className="settings-page-header"><h2>{copy.pages[page].label}</h2></header>
                    {page === 'defaults' && <AgentDefaultsPage copy={copy} catalog={null} project={project} />}
                  </div>
                </PageColumns>
              </main>
            </AppLocaleProvider>;
          }
          createRoot(document.getElementById('root')).render(<Fixture />);
        `,
        loader: "tsx",
        resolveDir: desktop,
      },
      alias: { "@vela/shared": resolve(desktop, "../../packages/shared/src/index.ts") },
      loader: { ".svg": "dataurl" },
      bundle: true,
      platform: "browser",
      format: "iife",
      jsx: "automatic",
      outfile: join(temporary, "ui.js"),
      define: { "process.env.NODE_ENV": '"development"', "import.meta.env.DEV": "false" },
      logLevel: "error",
    });
    writeFileSync(join(temporary, "index.html"), '<!doctype html><html data-theme="light" lang="en"><meta charset="utf-8"><style>' +
      readStyles(join(desktop, "src/renderer/styles.css")) +
      '#root { height: 100vh; display: flex; }</style><div id="root"></div><script src="ui.js"></script></html>');
    const env = { ...process.env, VELA_PROJECT_INSTRUCTIONS_UI_TEMP: temporary };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require("electron"), [fileURLToPath(import.meta.url)], { env, stdio: "inherit" });
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    try {
      const { code, signal } = await new Promise((done, reject) => {
        child.once("error", reject);
        child.once("exit", (code, signal) => done({ code, signal }));
      });
      assert.equal(code, 0, `Project instruction settings Electron check failed (${signal ?? code})`);
    } finally { clearTimeout(timer); }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
} else {
  const { app, BrowserWindow } = await import("electron");
  const temporary = process.env.VELA_PROJECT_INSTRUCTIONS_UI_TEMP;
  app.setPath("userData", join(temporary, "profile"));
  app.commandLine.appendSwitch("force-prefers-reduced-motion");
  void app.whenReady().then(() => runElectron(app, BrowserWindow, temporary)).catch(error => {
    console.error(error);
    app.exit(1);
  });
}

async function runElectron(app, BrowserWindow, temporary) {
  const win = new BrowserWindow({ show: false, width: 1040, height: 800,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  const errors = [];
  win.webContents.on("console-message", event => { if (event.level === "error") errors.push(event.message); });
  const evaluate = code => win.webContents.executeJavaScript(code, true);
  const query = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const click = node => evaluate(`${node}.click()`);
  const key = (node, value) => evaluate(`${node}.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(value)}, bubbles: true, cancelable: true }))`);
  const until = async code => {
    const deadline = Date.now() + 6_000;
    while (Date.now() < deadline) {
      if (await evaluate(code)) return;
      await new Promise(done => setTimeout(done, 20));
    }
    throw new Error(`Timed out: ${code}`);
  };
  const toggle = query('[data-setting-id="project-instructions"] [role=switch]');
  const files = query('[data-setting-id="project-instruction-files"] [role=combobox]');
  const menu = query('body > [role=listbox]');
  const search = query('.settings-nav input[role=combobox]');
  const content = query('.settings-content');
  const openSearchResult = async (term, title) => {
    await evaluate(`(() => {
      const input = ${search};
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(term)});
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    })()`);
    await until(`${query('.settings-search-result-title')}?.textContent === ${JSON.stringify(title)}`);
    await key(search, "Enter");
    const flashed = query('[data-setting-id="project-instruction-files"].setting-flash');
    await until(`(() => {
      if (!${flashed}) return false;
      const pane = ${content};
      const row = ${flashed}.getBoundingClientRect();
      const viewport = pane.getBoundingClientRect();
      return row.top >= viewport.top && row.bottom <= viewport.bottom
        && Math.abs(row.top + row.height / 2 - (viewport.top + pane.clientHeight / 2)) < 2;
    })()`);
  };
  const expectFiles = async label => until(`${files}?.textContent === ${JSON.stringify(label)}`);
  const expectSaved = async (filesMode, enabled = true) => {
    await until(`window.fixture.getStored().projectInstructions?.files === ${JSON.stringify(filesMode)}
      && window.fixture.getStored().projectInstructions?.enabled === ${enabled}`);
    const saved = await evaluate("window.fixture.getWrites().at(-1)");
    assert.deepEqual(saved.projectInstructions, { enabled, files: filesMode });
    assert.equal(saved.instructions, "Keep replies concise.");
    assert.equal(saved.thinkingLevel, "high");
  };
  const choose = async (label, mode) => {
    await click(files);
    const option = `[...${menu}.querySelectorAll('[role=option]')].find(option => option.textContent.trim() === ${JSON.stringify(label)})`;
    await until(`!!${menu} && !!${option}`);
    await click(option);
    await expectFiles(label);
    await expectSaved(mode);
  };
  try {
    await win.loadFile(join(temporary, "index.html"));
    await until(`!!${search}`);
    await openSearchResult("agents.md", "Project instruction files");
    assert.equal(await evaluate(`${toggle}.getAttribute('aria-label')`), "Load project instructions");
    assert.equal(await evaluate(`${files}.getAttribute('aria-label')`), "Project instruction files");
    assert.equal(await evaluate(`${toggle}.disabled && ${files}.disabled`), true);
    await click(toggle);
    await click(files);
    assert.equal(await evaluate("window.fixture.getWrites().length"), 0);
    assert.equal(await evaluate(`!!${menu}`), false);

    await evaluate("window.fixture.releaseLoad()");
    await until(`!${toggle}.disabled && !${files}.disabled && ${toggle}.getAttribute('aria-checked') === 'true'`);
    await expectFiles("Auto (default)");
    assert.equal(await evaluate("window.fixture.getWrites().length"), 0, "legacy settings use defaults without writing on load");
    await evaluate(`${files}.focus({ preventScroll: true })`);
    await key(files, "ArrowDown");
    await until(`!!${menu} && getComputedStyle(${menu}).visibility === 'visible'`);
    assert.deepEqual(await evaluate(`[...${menu}.querySelectorAll('[role=option]')].map(option => option.textContent.trim())`),
      ["Auto (default)", "AGENTS.md only", "CLAUDE.md only", "Both files"]);
    assert.equal(await evaluate(`${menu}.querySelector('[aria-selected=true]').textContent.trim()`), "Auto (default)");
    await key(menu, "ArrowDown");
    await until(`document.getElementById(${menu}.getAttribute('aria-activedescendant'))?.textContent.trim() === 'AGENTS.md only'`);
    await key(menu, "Enter");
    await expectFiles("AGENTS.md only");
    await expectSaved("agents");
    assert.equal(await evaluate(`document.activeElement === ${files}`), true);
    await choose("Both files", "both");
    await choose("Auto (default)", "auto");
    await choose("CLAUDE.md only", "claude");

    await click(toggle);
    await expectSaved("claude", false);
    await until(`${files}.disabled && ${toggle}.getAttribute('aria-checked') === 'false'`);
    await click(files);
    assert.equal(await evaluate(`!!${menu}`), false);
    await expectFiles("CLAUDE.md only");
    await click(query('.settings-nav-item:not(.active)'));
    await until(`!${toggle}`);
    await openSearchResult("CLAUDE.md", "Project instruction files");
    await until(`!${toggle}.disabled && ${files}.disabled && ${toggle}.getAttribute('aria-checked') === 'false'`);
    await expectFiles("CLAUDE.md only");
    await click(toggle);
    await expectSaved("claude");
    await until(`!${files}.disabled`);
    await expectFiles("CLAUDE.md only");

    await evaluate("window.fixture.rejectSave()");
    await click(toggle);
    await until(`${query('.settings-autosave[role=alert]')}?.textContent === 'Simulated save failure'`);
    assert.equal(await evaluate(`${toggle}.getAttribute('aria-checked')`), "true");
    assert.equal(await evaluate(`${files}.disabled`), false);
    await expectFiles("CLAUDE.md only");
    assert.deepEqual(await evaluate("window.fixture.getStored().projectInstructions"), { enabled: true, files: "claude" });

    await evaluate("window.fixture.setLocale('zh-TW')");
    await openSearchResult("CLAUDE.md", "專案指令檔案");
    await until(`${toggle}.getAttribute('aria-label') === '載入專案指令' && ${files}.getAttribute('aria-label') === '專案指令檔案'`);
    await expectFiles("僅 CLAUDE.md");
    await click(files);
    await until(`!!${menu} && getComputedStyle(${menu}).visibility === 'visible'`);
    assert.deepEqual(await evaluate(`[...${menu}.querySelectorAll('[role=option]')].map(option => option.textContent.trim())`),
      ["自動（預設）", "僅 AGENTS.md", "僅 CLAUDE.md", "使用兩種檔案"]);

    if (process.env.VELA_PROJECT_INSTRUCTIONS_UI_SCREENSHOT) {
      await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
      writeFileSync(process.env.VELA_PROJECT_INSTRUCTIONS_UI_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
    }
    await key(menu, "Escape");
    const extraInstructions = query('[data-setting-id="instructions"] textarea');
    await evaluate(`(() => {
      window.fixture.disableExternally();
      const field = ${extraInstructions};
      field.focus();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, 'Give concise examples.');
      field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    })()`);
    assert.equal(await evaluate(`${toggle}.getAttribute('aria-checked')`), "true", "Settings still has the stale snapshot");
    await evaluate(`${extraInstructions}.blur()`);
    await until("window.fixture.getStored().instructions === 'Give concise examples.'");
    assert.equal(await evaluate("Object.hasOwn(window.fixture.getWrites().at(-1), 'projectInstructions')"), false);
    assert.deepEqual(await evaluate("window.fixture.getStored().projectInstructions"), { enabled: false, files: "both" });
    await until(`${files}.disabled && ${toggle}.getAttribute('aria-checked') === 'false'`);
    await expectFiles("使用兩種檔案");

    assert.deepEqual(errors, [], "No renderer console errors");
    console.log("Project instruction settings UI passed: loading, search and jump, modes, toggle persistence, save rollback, localization, and stale snapshot protection.");
    app.exit(0);
  } catch (error) {
    console.error(error);
    if (errors.length) console.error(errors);
    app.exit(1);
  }
}

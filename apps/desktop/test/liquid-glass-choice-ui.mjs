import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.versions.electron) {
  const { build } = await import("esbuild");
  const outdir = await mkdtemp(join(tmpdir(), "vela-glass-choice-"));
  const { outputFiles } = await build({
    stdin: { loader: "tsx", resolveDir: fileURLToPath(new URL("..", import.meta.url)), contents: `
      import { useState } from "react";
      import { flushSync } from "react-dom";
      import { createRoot } from "react-dom/client";
      import { LiquidGlassContext } from "./src/renderer/components/liquid-glass";
      import { Seg } from "./src/renderer/components/onboarding-ui";
      import { Segmented, SettingsBlock, SettingsGroup } from "./src/renderer/components/settings/primitives";
      import { SettingsSelect } from "./src/renderer/components/settings/SettingsSelect";
      import { installFocusModality } from "./src/renderer/focus-modality";
      import "./src/renderer/styles/01-tokens-themes.css";
      import "./src/renderer/styles/02-base.css";
      import "./src/renderer/styles/overflow-fade.css";
      import "./src/renderer/styles/14-settings.css";
      import "./src/renderer/onboarding.css";

      const short = [{ id: "a", label: "First" }, { id: "b", label: "Second" }, { id: "c", label: "Third" }];
      const long = [{ id: "a", label: "アプリケーションの詳しい説明がここに表示されます" }, ...short.slice(1)];
      function Fixture({ scheme, disabled }) {
        const [value, setValue] = useState("a");
        const [plain, setPlain] = useState("a");
        const [multi, setMulti] = useState(["a"]);
        return <LiquidGlassContext.Provider value={scheme}>
          <main id="layout" data-theme={scheme === "dark" ? "midnight" : "daylight"} style={{ width: 580, margin: 24 }}>
            <button id="outside">Before choices</button>
            <SettingsGroup><SettingsBlock title="Compact choices" layout="inline">
              <Segmented label="Settings choices" options={short} value={value}
                onChange={next => { window.changes.push(next); setValue(next); }} onPreview={next => window.previews.push(next)} />
            </SettingsBlock></SettingsGroup>
            <div id="long"><Segmented label="Long choices" value={value} options={long} onChange={setValue} /></div>
            <section className="ob-root" style={{ position: "static", padding: 8 }}>
              <Seg label="Onboarding choices" value={value} options={short} disabled={disabled}
                onChange={next => { window.changes.push(next); setValue(next); }} />
            </section>
            <Segmented menu label="Plain menu" value={plain} options={short} onChange={setPlain} />
            <SettingsSelect label="Rich menu" multiple value={multi} onToggle={next => setMulti(multi.includes(next) ? multi.filter(option => option !== next) : [...multi, next])}
              options={[{ value: "a", label: "Alpha", description: "Detail", group: "Group one" },
                { value: "b", label: "Beta", group: "Group one", disabled: true }, { value: "c", label: "Gamma", group: "Group two" }]} />
          </main>
        </LiquidGlassContext.Provider>;
      }
      installFocusModality();
      const root = createRoot(document.getElementById("root"));
      window.previews = [];
      window.changes = [];
      window.mount = (scheme, disabled = false) => flushSync(() => root.render(<Fixture scheme={scheme} disabled={disabled} />));
    ` },
    bundle: true, jsx: "automatic", platform: "browser", format: "esm", splitting: true, write: false, outdir,
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env.DEV": "false" }, logLevel: "error",
  });
  const files = new Map(outputFiles.map(file => [`/${basename(file.path)}`, file.contents]));
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const server = createServer(async (request, response) => {
    const path = request.url;
    if (path === "/") {
      response.setHeader("Content-Type", "text/html");
      return response.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="stdin.css"><div id="root"></div><script type="module" src="stdin.js"></script>');
    }
    if (path === "/release-glisse") { release(); return response.end(); }
    const file = files.get(path);
    if (!file) { response.writeHead(404); return response.end(); }
    if (path.startsWith("/dist-")) await pending;
    response.setHeader("Content-Type", path.endsWith(".css") ? "text/css" : "text/javascript");
    response.end(file);
  });
  try {
    assert.ok([...files.keys()].some(path => path.startsWith("/dist-")), "Glisse is in a separately loadable chunk");
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const electron = createRequire(import.meta.url)("electron");
    const env = { ...process.env, VELA_GLASS_CHOICE_URL: `http://127.0.0.1:${server.address().port}`, VELA_GLASS_CHOICE_PROFILE: outdir };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(electron, [fileURLToPath(import.meta.url)], { env, stdio: "inherit" });
    const timeout = setTimeout(() => child.kill("SIGKILL"), 60_000);
    try {
      const [code, signal] = await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (...status) => resolve(status));
      });
      assert.equal(code, 0, `Liquid Glass choice Electron checks${signal ? ` (${signal})` : ""}`);
    } finally { clearTimeout(timeout); }
  } finally {
    release();
    server.close();
    await rm(outdir, { recursive: true, force: true });
  }
} else {
  const { app, BrowserWindow } = await import("electron");
  app.setPath("userData", process.env.VELA_GLASS_CHOICE_PROFILE);
  void app.whenReady().then(() => checkChoices(BrowserWindow)).then(() => app.exit(0), error => {
    console.error(error);
    app.exit(1);
  });
}

async function checkChoices(BrowserWindow) {
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, backgroundThrottling: false } });
  const contents = window.webContents;
  const run = source => contents.executeJavaScript(source);
  const until = async source => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await run(source)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${source}`);
  };
  const key = async (key, windowsVirtualKeyCode) => {
    for (const type of ["rawKeyDown", "keyUp"]) await contents.debugger.sendCommand("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
  };
  const move = point => contents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  try {
    await window.loadURL(process.env.VELA_GLASS_CHOICE_URL);
    contents.debugger.attach();
    await contents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
    await contents.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await until("typeof mount === 'function'");
    await run(`
      window.radios = label => [...document.querySelectorAll('[role="radiogroup"][aria-label="' + label + '"] [role="radio"]')];
      window.setting = () => radios("Settings choices");
      window.onboarding = () => radios("Onboarding choices");
      window.nativeGroups = () => [setting()[0].parentElement.outerHTML, onboarding()[0].parentElement.outerHTML];
      window.selected = () => setting().find(button => button.getAttribute('aria-checked') === 'true').textContent;
      mount(null, true);
    `);
    const native = await run("nativeGroups()");
    assert.equal(await run("Boolean(document.querySelector('.lg-segmented') || performance.getEntries().find(entry => entry.name.includes('/dist-')))"), false);
    assert.deepEqual(await run("onboarding().map(button => button.disabled)"), [true, true, true]);
    await run("setting()[1].focus(); mount('light', true)");
    assert.deepEqual(await run("nativeGroups()"), native, "the exact native controls remain while the glass chunk is pending");
    assert.equal(await run("document.activeElement === setting()[1]"), true);
    assert.equal(await run("previews.at(-1)"), "b");
    await run("fetch('/release-glisse')");
    await until("document.querySelectorAll('.vela-glass-choice > .lg-segmented[data-ready]').length === 3");
    assert.equal(await run("document.activeElement === setting()[1]"), true, "focus follows the same radio, not merely the checked one");
    assert.deepEqual(await run("setting().map(button => button.tabIndex)"), [0, -1, -1]);
    assert.deepEqual(await run("onboarding().map(button => button.matches(':disabled'))"), [true, true, true]);
    await run("onboarding()[1].click(); document.querySelector('#outside').focus()");
    assert.deepEqual(await run("changes"), [], "disabled choices cannot be selected");
    assert.equal(await run("previews.at(-1)"), null);
    await key("Tab", 9);
    assert.equal(await run("document.activeElement === setting()[0] && getComputedStyle(setting()[0]).outlineStyle === 'solid'"), true);
    await key("ArrowRight", 39);
    assert.equal(await run("selected()"), "Second");
    await key("ArrowDown", 40);
    assert.equal(await run("selected()"), "Third");
    await key("Home", 36);
    assert.equal(await run("selected()"), "First");
    assert.equal(await run("document.activeElement === setting()[0] && previews.at(-1) === 'a'"), true);

    const point = await run(`(() => { const box = setting()[2].getBoundingClientRect(); return { x: box.left + 3, y: box.top + 6 }; })()`);
    await move(point);
    await until("previews.at(-1) === 'c'");
    assert.equal(await run("selected()"), "First", "hover previews without committing");
    await move({ x: 10, y: 10 });
    await until("previews.at(-1) === null");
    await move(point);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await contents.debugger.sendCommand("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
    }
    assert.equal(await run("selected()"), "Third");
    assert.equal(await run("getComputedStyle(setting()[2]).outlineStyle"), "none", "pointer press hides the keyboard outline");

    const lightThumb = await run("getComputedStyle(setting()[0]).getPropertyValue('--lg-segment-thumb')");
    await run("mount('dark'); document.querySelector('#long').style.width = '180px'");
    assert.equal(await run("document.querySelector('.ob-seg-glass').dataset.theme"), "dark");
    assert.notEqual(await run("getComputedStyle(setting()[0]).getPropertyValue('--lg-segment-thumb')"), lightThumb);
    assert.equal(await run("onboarding().every(button => !button.matches(':disabled'))"), true);
    await run("onboarding()[1].click()");
    assert.equal(await run("selected()"), "Second");
    await until(`(() => {
      const buttons = radios('Long choices');
      const thumb = document.querySelector('#long .lg-segmented-thumb');
      return Math.abs(thumb.getBoundingClientRect().left - buttons[1].getBoundingClientRect().left - 2) < 1;
    })()`);
    assert.deepEqual(await run(`(() => {
      const buttons = radios('Long choices');
      const container = document.querySelector('#long').getBoundingClientRect();
      const label = buttons[0].querySelector('[title]');
      const glyphs = document.createRange();
      glyphs.selectNodeContents(label);
      const ink = glyphs.getBoundingClientRect();
      const clip = label.getBoundingClientRect();
      return {
        fitsVertically: ink.top >= clip.top && ink.bottom <= clip.bottom,
        overflow: buttons[2].getBoundingClientRect().right - container.right,
        truncated: label.scrollWidth > label.clientWidth,
        fades: getComputedStyle(label).maskImage !== 'none',
        title: label.title === label.textContent,
      };
    })()`), { fitsVertically: true, overflow: 0, truncated: true, fades: true, title: true }, "long labels remain accessible and the track and thumb fit a narrow row");

    await run("document.querySelector('[aria-label=\"Plain menu\"]').focus()");
    await key("ArrowDown", 40);
    await until("document.activeElement.matches('.settings-menu[aria-label=\"Plain menu\"]')");
    await key("ArrowDown", 40);
    await key("Escape", 27);
    assert.equal(await run("document.activeElement.textContent"), "First", "keyboard cancel in the simple custom menu does not change its choice");
    await run("document.querySelector('[aria-label=\"Rich menu\"]').focus()");
    await key("ArrowDown", 40);
    await until("document.activeElement.matches('.settings-menu[aria-label=\"Rich menu\"]')");
    assert.deepEqual(await run("[...document.querySelectorAll('.settings-menu-group, .settings-menu-desc')].map(node => node.textContent)"), ["Group one", "Detail", "Group two"]);
    await key("ArrowDown", 40);
    await key("Enter", 13);
    assert.deepEqual(await run("[...document.querySelectorAll('.settings-menu [aria-selected=true] .settings-menu-label')].map(node => node.textContent)"), ["Alpha", "Gamma"], "multi-select skips the disabled option and remains open");
    await key("Escape", 27);

    await run("setting()[2].focus(); mount(null)");
    assert.equal(await run("!document.querySelector('.lg-segmented') && document.activeElement === setting()[2]"), true);
    console.log("PASS: opt-in loading, settings and onboarding radios, preview and keyboard, disabled choices, themes, narrow labels, and unchanged custom menus");
  } finally { window.destroy(); }
}

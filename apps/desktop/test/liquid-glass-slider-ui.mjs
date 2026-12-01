import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.versions.electron) {
  const temporary = await mkdtemp(join(tmpdir(), "vela-glass-slider-"));
  try {
    const { build } = await import("esbuild");
    await build({
      stdin: { loader: "tsx", resolveDir: fileURLToPath(new URL("..", import.meta.url)), contents: `
        import { useState } from "react";
        import { flushSync } from "react-dom";
        import { createRoot } from "react-dom/client";
        import { LiquidGlassContext } from "./src/renderer/components/liquid-glass";
        import { TaskBudgetSlider } from "./src/renderer/components/settings/TaskBudgetSlider";
        import { NodeView } from "./src/renderer/components/intelligent-ui/components";
        import { UiRuntimeProvider } from "./src/renderer/components/intelligent-ui/UiRuntime";

        const artifact = { stateDefinitions: [{ name: "distance", min: 1.25, max: 4.25, step: 0.25 }] };
        const node = { type: "slider", props: { bind: "distance", label: "Distance", description: "Travel distance", unit: "km" } };
        function Fixture() {
          const [budget, setBudget] = useState(2);
          const [distance, setDistance] = useState(2.5);
          return <>
            <TaskBudgetSlider label="Budget" valueText={budget + " minutes"} max={10} value={budget} disabled={false}
              onChange={next => { window.previews.push(next); setBudget(next); }} onCommit={next => window.commits.push(next ?? budget)} />
            <TaskBudgetSlider label="Single" valueText="Only option" max={0} value={0} disabled onChange={() => {}} onCommit={() => {}} />
            <UiRuntimeProvider value={{ artifact, env: {}, values: { distance }, setValue: (_name, next) => setDistance(next) }}>
              <NodeView node={node} />
            </UiRuntimeProvider>
          </>;
        }
        const root = createRoot(document.getElementById("root"));
        window.previews = [];
        window.commits = [];
        window.mount = enabled => flushSync(() => root.render(<LiquidGlassContext.Provider value={enabled ? "dark" : null}><Fixture /></LiquidGlassContext.Provider>));
      ` },
      bundle: true, jsx: "automatic", platform: "browser", format: "iife", outfile: join(temporary, "slider.js"),
      define: { "process.env.NODE_ENV": '"production"', "import.meta.env.DEV": "false" }, logLevel: "error",
    });
    await writeFile(join(temporary, "index.html"), '<!doctype html><meta charset="utf-8"><div id="root" style="width: 400px; padding: 24px"></div><script src="slider.js"></script>');
    const env = { ...process.env, VELA_GLASS_SLIDER_TEST: temporary };
    delete env.ELECTRON_RUN_AS_NODE;
    const electron = createRequire(import.meta.url)("electron");
    const child = spawn(electron, [fileURLToPath(import.meta.url)], { env, stdio: "inherit" });
    const timeout = setTimeout(() => child.kill("SIGKILL"), 60_000);
    try {
      const [code, signal] = await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (...status) => resolve(status));
      });
      assert.equal(code, 0, `Liquid Glass slider Electron checks${signal ? ` (${signal})` : ""}`);
    } finally { clearTimeout(timeout); }
  } finally { await rm(temporary, { recursive: true, force: true }); }
} else {
  const { app, BrowserWindow } = await import("electron");
  const fixture = process.env.VELA_GLASS_SLIDER_TEST;
  app.setPath("userData", join(fixture, "profile"));
  void app.whenReady().then(() => checkSliders(BrowserWindow, fixture)).then(() => app.exit(0), error => {
    console.error(error);
    app.exit(1);
  });
}

async function checkSliders(BrowserWindow, fixture) {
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
  const mouse = (type, clientX, clientY, held) => contents.debugger.sendCommand("Input.dispatchMouseEvent", {
    type, x: clientX, y: clientY, button: type === "mouseMoved" && !held ? "none" : "left", buttons: held ? 1 : 0, clickCount: 1,
  });
  const key = (type, key, windowsVirtualKeyCode) => contents.debugger.sendCommand("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode });
  try {
    await window.loadFile(join(fixture, "index.html"));
    contents.debugger.attach();
    await run("mount(false)");
    assert.ok(await run("Boolean(document.querySelector('.tb-slider[role=slider]') && document.querySelector('input.iui-slider') && !document.querySelector('.lg-slider'))"));
    await run("document.querySelector('[aria-label=Budget]').focus()");
    await key("rawKeyDown", "PageUp", 33);
    await until("previews.at(-1) === 5");
    assert.deepEqual(await run("commits"), [], "native slider also previews three stops before keyup");
    await key("keyUp", "PageUp", 33);
    await until("commits.at(-1) === 5");
    await run("previews.length = 0; commits.length = 0; mount(true)");
    await until("Boolean(document.querySelector('.tb-slider-glass input[type=range]')) && Boolean(document.querySelector('.lg-slider.iui-slider input'))");
    assert.equal(await run("document.activeElement === document.querySelector('.tb-slider-glass input')"), true, "focus follows the lazy slider swap");
    assert.deepEqual(await run(`(() => {
      const input = document.querySelector('[aria-label=Single]');
      return [input.disabled, input.min, input.max, input.getAttribute('aria-valuetext')];
    })()`), [true, "0", "0", "Only option"]);

    const { left, top, width, height } = await run("document.querySelector('[aria-label=Budget]').getBoundingClientRect().toJSON()");
    const sliderCenter = Math.round(top + height / 2);
    const thumbCenter = Math.round(left + width / 2);
    const dragPoint = Math.round(left + width * 0.8);
    const outside = sliderCenter + height;
    await mouse("mouseMoved", thumbCenter, sliderCenter, false);
    await mouse("mousePressed", thumbCenter, sliderCenter, true);
    await mouse("mouseMoved", dragPoint, outside, true);
    await until("previews.at(-1) >= 7");
    assert.deepEqual(await run("commits"), [], "dragging outside the slider only previews");
    assert.equal(await run("document.activeElement.getAttribute('aria-label')"), "Budget");
    await mouse("mouseReleased", dragPoint, outside, false);
    await until("commits.length === 1");
    assert.equal(await run("commits[0] === previews.at(-1)"), true);

    await run(`window.addEventListener('pointerup', () => {
      const input = document.querySelector('[aria-label=Budget]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '2');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }, { once: true })`);
    await mouse("mousePressed", thumbCenter, sliderCenter, true);
    await mouse("mouseReleased", thumbCenter, sliderCenter, false);
    await until("commits.length === 2");
    assert.equal(await run("commits.at(-1)"), 2, "commit includes an input update from a later window pointerup handler");
    await key("rawKeyDown", "PageUp", 33);
    await until("previews.at(-1) === 5");
    assert.equal(await run("commits.length"), 2, "page jump previews three stops without committing");
    await key("keyUp", "PageUp", 33);
    await until("commits.length === 3");
    assert.equal(await run("commits.at(-1)"), 5);

    assert.deepEqual(await run(`(() => {
      const input = document.querySelector('.lg-slider.iui-slider input');
      input.labels[0].click();
      const output = document.querySelector('output');
      return [input.min, input.max, input.step, input.labels[0].textContent, input === document.activeElement,
        document.getElementById(input.getAttribute('aria-describedby')).textContent, output.htmlFor.contains(input.id), input.getAttribute('aria-valuetext')];
    })()`), ["1.25", "4.25", "0.25", "Distance", true, "Travel distance", true, "2.5 km"]);
    await key("rawKeyDown", "ArrowRight", 39);
    await until("document.querySelector('output').textContent === '2.75 km'");
    await key("keyUp", "ArrowRight", 39);
    await run("mount(false)");
    await until("!document.querySelector('.lg-slider') && Boolean(document.querySelector('input.iui-slider'))");
    assert.equal(await run("document.activeElement === document.querySelector('input.iui-slider')"), true, "focus returns to the native field");
    console.log("PASS: native fallbacks and focus transfer, slider pointer and key commit timing, disabled single option, fractional value and label wiring");
  } finally { window.destroy(); }
}

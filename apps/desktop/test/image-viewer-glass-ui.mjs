import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const image = `<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="1000"><rect width="1400" height="1000" fill="white"/><path d="M0 930H1400 M680 0V1000" stroke="red" stroke-width="16"/></svg>`;

if (!process.versions.electron) {
  const directory = await mkdtemp(join(tmpdir(), "vela-image-viewer-"));
  try {
    const { build } = await import("esbuild");
    const { metafile } = await build({
      stdin: { loader: "tsx", resolveDir: fileURLToPath(new URL("..", import.meta.url)), sourcefile: "viewer.tsx", contents: `
        import { useState } from "react";
        import { flushSync } from "react-dom";
        import { createRoot } from "react-dom/client";
        import { ContentTable } from "./src/renderer/components/ContentTable";
        import { ImageViewer } from "./src/renderer/components/ImageViewer";
        import { LiquidGlassContext } from "./src/renderer/components/liquid-glass";
        import { installFocusModality } from "./src/renderer/focus-modality";
        import { setActiveLocale } from "./src/renderer/locale";
        import "./src/renderer/styles/01-tokens-themes.css";
        import "./src/renderer/styles/02-base.css";
        import "./src/renderer/styles/18-image-viewer.css";
        import "./src/renderer/styles/content-table.css";
        setActiveLocale("en");
        installFocusModality();
        function Fixture() {
          const [scheme, setScheme] = useState(null);
          const [request, setRequest] = useState(null);
          window.setScheme = (theme, enabled) => {
            document.documentElement.dataset.scheme = theme;
            document.documentElement.dataset.theme = theme === "dark" ? "midnight" : "daylight";
            flushSync(() => setScheme(enabled ? theme : null));
          };
          return <LiquidGlassContext.Provider value={scheme}>
            <button id="open" onClick={event => setRequest({ images: window.images, index: 0, origin: null, focusTarget: event.currentTarget })}>Open</button>
            <ContentTable>
              <thead><tr><th>Item</th><th>Value</th></tr></thead>
              <tbody>{Array.from({ length: 160 }, (_, n) => <tr key={n}><td>Row {n}</td><td>{n}</td></tr>)}</tbody>
            </ContentTable>
            {request && <ImageViewer request={request} onClose={() => setRequest(null)} />}
          </LiquidGlassContext.Provider>;
        }
        const root = createRoot(document.getElementById("root"));
        flushSync(() => root.render(<Fixture />));
      ` },
      bundle: true, splitting: true, format: "esm", platform: "browser", jsx: "automatic", metafile: true, outdir: directory,
      define: { "process.env.NODE_ENV": '"production"', "import.meta.env.DEV": "false" },
    });
    const glassChunk = Object.entries(metafile.outputs).find(([, output]) => output.entryPoint?.endsWith("glisse/dist/index.js"))?.[0];
    assert.ok(glassChunk, "Glisse has its own lazy chunk");
    const entry = Object.entries(metafile.outputs).find(([, output]) => output.entryPoint?.endsWith("viewer.tsx"));
    assert.ok(entry?.[1].cssBundle, "Fixture entry includes real viewer CSS");
    await writeFile(join(directory, "index.html"), `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="${basename(entry[1].cssBundle)}"><div id="root"></div><script type="module" src="${basename(entry[0])}"></script>`);
    const env = { ...process.env, VELA_IMAGE_VIEWER_TEST: directory, VELA_IMAGE_VIEWER_GLISSE: basename(glassChunk) };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(createRequire(import.meta.url)("electron"), [fileURLToPath(import.meta.url)], { env, stdio: "inherit" });
    const timeout = setTimeout(() => child.kill("SIGKILL"), 45_000);
    try {
      const [code, signal] = await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (...status) => resolve(status));
      });
      assert.equal(code, 0, `Image Viewer Electron checks${signal ? ` (${signal})` : ""}`);
    } finally { clearTimeout(timeout); }
  } finally { await rm(directory, { recursive: true, force: true }); }
} else {
  const { app, BrowserWindow } = await import("electron");
  const directory = process.env.VELA_IMAGE_VIEWER_TEST;
  app.setPath("userData", join(directory, "profile"));
  void app.whenReady().then(() => checkViewer(BrowserWindow, directory)).then(() => app.exit(0), error => {
    console.error(error);
    app.exit(1);
  });
}

async function localServer(handler) {
  const server = createServer(handler);
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", resolve).once("error", reject));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

async function checkViewer(BrowserWindow, directory) {
  const requests = [];
  const assets = await localServer((request, response) => {
    requests.push([request.url, request.headers["sec-fetch-mode"]]);
    response.writeHead(200, { "Content-Type": "image/svg+xml" }).end(image);
  });
  const glassDownload = Promise.withResolvers();
  const pendingImage = Promise.withResolvers();
  let glassRequests = 0;
  const fixture = await localServer(async (request, response) => {
    const file = request.url.slice(1) || "index.html";
    if (file === process.env.VELA_IMAGE_VIEWER_GLISSE) {
      glassRequests++;
      await glassDownload.promise;
    }
    if (file === "redirect.svg") return response.writeHead(302, { Location: `${assets.url}/redirected.svg` }).end();
    if (file === "local.svg") return response.writeHead(200, { "Content-Type": "image/svg+xml" }).end(image);
    if (file === "broken.svg") await pendingImage.promise;
    if (file !== basename(file)) return response.writeHead(404).end();
    try {
      const contents = await readFile(join(directory, file));
      response.writeHead(200, { "Content-Type": file.endsWith(".css") ? "text/css" : file.endsWith(".js") ? "text/javascript" : "text/html" }).end(contents);
    } catch {
      response.writeHead(404).end();
    }
  });
  const window = new BrowserWindow({ show: false, useContentSize: true, width: 800, height: 600, webPreferences: { sandbox: true, backgroundThrottling: false } });
  const contents = window.webContents;
  contents.on("console-message", (event) => {
    if (event.level === "error") console.error(event.message);
  });
  const run = async source => {
    try {
      return await contents.executeJavaScript(source);
    } catch (error) {
      throw new Error(`Renderer check failed: ${source.slice(0, 200)}`, { cause: error });
    }
  };
  const until = async source => {
    for (let attempt = 0; attempt < 160; attempt++) {
      if (await run(source)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for ${source}`);
  };
  const key = async (value, code, modifiers = 0) => {
    for (const type of ["rawKeyDown", "keyUp"]) await contents.debugger.sendCommand("Input.dispatchKeyEvent", { type, key: value, windowsVirtualKeyCode: code, modifiers });
  };
  const click = async label => {
    const { x, y } = await run(`(() => { const {left, top, width, height} = button(${JSON.stringify(label)}).getBoundingClientRect(); return {x: left + width / 2, y: top + height / 2}; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await contents.debugger.sendCommand("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  };
  try {
    await window.loadURL(fixture.url);
    contents.debugger.attach();
    await run(`window.button = label => document.querySelector('.image-viewer button[aria-label="' + label + '"]:not([inert])');
      window.viewerImage = () => document.querySelector('.image-viewer-image');
      window.glassGroup = () => document.querySelector('.image-viewer .lg-toolbar-group');
      window.marked = () => viewerImage()?.hasAttribute('data-glisse-backdrop');
      window.images = ${JSON.stringify([
        { src: `data:image/svg+xml,${encodeURIComponent(image)}`, alt: "Data" },
        { src: "/local.svg", alt: "Local" },
        { src: `${assets.url}/external.svg`, alt: "External" },
        { src: "/redirect.svg", alt: "Redirect" },
        { src: "/broken.svg", alt: "Broken" },
      ])};
      setScheme('light', false); document.querySelector('#open').click();`);
    await until("viewerImage()?.classList.contains('is-ready') && button('Zoom out').disabled");
    assert.equal(glassRequests, 0);
    assert.equal(await run("!glassGroup() && !marked() && Boolean(document.querySelector('.image-viewer-controls'))"), true);
    await key("Tab", 9, 8);
    assert.equal(await run("document.activeElement === button('Zoom in')"), true, "backward Tab stays in the modal from initial dialog focus");
    await key("Tab", 9);
    assert.equal(await run("document.activeElement === button('Previous image')"), true, "forward Tab wraps");
    await run("button('Zoom in').focus(); setScheme('light', true)");
    assert.equal(await run("!glassGroup() && document.activeElement === button('Zoom in')"), true, "the pending chunk keeps live native controls");
    glassDownload.resolve();
    await until("glassGroup()?.hasAttribute('data-rim') && marked()");
    assert.equal(await run("document.activeElement === button('Zoom in')"), true, "focus survives the lazy swap");
    assert.deepEqual(await run(`['Zoom out', 'Reset to fit', 'Zoom in', 'Close viewer'].map(label => button(label).title)`), ["Zoom out (−)", "Reset to fit (0)", "Zoom in (+)", "Close (Esc)"]);
    assert.deepEqual(await run("Array.from(document.querySelectorAll('.image-viewer button.lg-button:not([inert])'), button => button.getAttribute('aria-label'))"), ["Previous image", "Next image", "Close viewer"]);
    assert.equal(await run("glassGroup().closest('[data-theme]').dataset.theme"), "dark");
    assert.equal(await run("glassGroup().querySelector('button').disabled"), true);
    await key("Tab", 9);
    assert.equal(await run("document.activeElement === button('Previous image')"), true, "Tab skips Glisse's inert measurement clones");
    await key("Tab", 9, 8);
    assert.equal(await run("document.activeElement === button('Zoom in')"), true, "reverse Tab stays in the viewer");
    const fit = await run("button('Reset to fit').textContent");
    await key(" ", 32);
    await until(`Number.parseInt(button('Reset to fit').textContent) > ${Number.parseInt(fit)} + 5`);
    await until("glassGroup().getAttribute('data-drawn') === 'whole' || viewerImage().style.filter.includes('glisse-lens')");
    const lightChrome = await run("[getComputedStyle(glassGroup()).color, getComputedStyle(glassGroup()).backgroundColor]");
    assert.equal(lightChrome[0], "rgb(255, 255, 255)");
    await run("setScheme('dark', true)");
    assert.deepEqual(await run("[getComputedStyle(glassGroup()).color, getComputedStyle(glassGroup()).backgroundColor]"), lightChrome);
    for (let notch = 0; notch < 4; notch++) {
      await contents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseWheel", x: 400, y: 300, deltaX: 0, deltaY: -550 });
    }
    await until("button('Zoom in').disabled && !button('Zoom out').disabled");
    await key("0", 48);
    await until(`button('Reset to fit').textContent === ${JSON.stringify(fit)} && button('Zoom out').disabled`);
    await click("Zoom in");
    await until(`Number.parseInt(button('Reset to fit').textContent) > ${Number.parseInt(fit)} + 5`);
    await click("Reset to fit");
    await until(`button('Reset to fit').textContent === ${JSON.stringify(fit)} && button('Zoom out').disabled`);
    await click("Next image");
    await until("viewerImage()?.alt === 'Local' && marked()");
    assert.equal(await run("document.querySelector('.image-viewer-glass-counter').textContent"), "2 / 5");
    await key("ArrowRight", 39);
    await until("viewerImage()?.alt === 'External' && viewerImage().classList.contains('is-ready')");
    assert.equal(await run("!marked() && viewerImage().crossOrigin === null"), true);
    await click("Next image");
    await until("viewerImage()?.alt === 'Redirect' && viewerImage().classList.contains('is-ready')");
    assert.equal(await run("!marked() && viewerImage().crossOrigin === null"), true);
    assert.deepEqual(requests, [["/external.svg", "no-cors"], ["/redirected.svg", "no-cors"]]);
    await click("Next image");
    await until("viewerImage()?.alt === 'Broken' && !viewerImage().complete && !marked()");
    pendingImage.resolve();
    await until("Boolean(document.querySelector('.image-viewer-error'))");
    assert.equal(await run("!marked() && !button('Next image') && Boolean(button('Close viewer'))"), true);
    await key("ArrowRight", 39);
    await until("viewerImage()?.alt === 'Data' && marked()");
    await run("button('Reset to fit').focus(); setScheme('dark', false)");
    assert.equal(await run("!glassGroup() && !marked() && document.activeElement === button('Reset to fit')"), true);
    await run("setScheme('dark', true)");
    await until("Boolean(glassGroup())");
    await key("Escape", 27);
    await until("!document.querySelector('.image-viewer') && document.activeElement.id === 'open'");
    console.log("PASS: native and lazy Glisse chrome, fit and keyboard focus, safe image sampling, load failure, and dismissal");

    await run(`window.tableTrigger = document.querySelector('.content-table button[aria-haspopup="dialog"]');
      window.inlineTable = document.querySelector('.content-table-scroll table');
      tableTrigger.click();`);
    await until("document.querySelector('.image-viewer-table.is-ready table') && button('Zoom in') && !button('Zoom in').disabled");
    await until("button('Reset to fit').textContent === '100%' && Math.abs(viewerImage().getBoundingClientRect().top) < 1");
    assert.equal(await run("document.fullscreenElement === null && viewerImage().querySelectorAll('tbody tr').length === 160"), true);
    await contents.debugger.sendCommand("Input.dispatchMouseEvent", { type: "mouseWheel", x: 400, y: 180, deltaX: 0, deltaY: -160 });
    await until("parseInt(button('Reset to fit').textContent) > 125");
    await key("0", 48);
    await until("button('Zoom out').disabled");
    assert.equal(await run("inlineTable.isConnected && inlineTable.closest('.content-table').inert"), true);
    await key("Escape", 27);
    assert.equal(await run("document.querySelector('.content-table-scroll table') === inlineTable && inlineTable.checkVisibility({ opacityProperty: true, visibilityProperty: true })"), true);
    await until("!document.querySelector('.image-viewer') && document.activeElement === tableTrigger");
    assert.equal(await run("inlineTable.isConnected && !inlineTable.closest('.content-table').inert"), true);
    console.log("PASS: long tables open at reading size, zoom around the pointer, fit every row, and return to the trigger");
  } finally {
    glassDownload.resolve();
    pendingImage.resolve();
    window.destroy();
    fixture.close();
    assets.close();
  }
}

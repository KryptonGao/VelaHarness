/** 真实工作面板：拖动分屏、稳定内容、多个文件/网页同时显示及内外调宽。 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(resolve(here, "../package.json"));
if (!process.versions.electron) {
  const temporary = mkdtempSync(join(tmpdir(), "vela-workbench-split-"));
  const { build } = await import("esbuild");
  await build({ entryPoints: [join(here, "workbench-split-preview.tsx")], bundle: true, platform: "browser", format: "iife", jsx: "automatic",
    outfile: join(temporary, "ui.js"), loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
    define: { "process.env.NODE_ENV": '"development"', "import.meta.env.DEV": "false" }, logLevel: "error" });
  writeFileSync(join(temporary, "index.html"), '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="ui.css"></head><body><div id="root"></div><script src="ui.js"></script></body></html>');
  const env = { ...process.env, VELA_WORKBENCH_SPLIT_TEMP: temporary }; delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(require("electron"), [fileURLToPath(import.meta.url)], { env, stdio: "inherit" });
  const timer = setTimeout(() => child.kill("SIGKILL"), 100000);
  try { assert.equal(await new Promise((done, reject) => { child.once("error", reject); child.once("exit", done); }), 0, "工作面板分屏检查失败"); }
  finally { clearTimeout(timer); }
} else {
  const { app, BrowserWindow, webContents } = await import("electron");
  const temporary = process.env.VELA_WORKBENCH_SPLIT_TEMP;
  app.setPath("userData", join(temporary, "profile"));
  void app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, width: 1600, height: 1000, webPreferences: { webviewTag: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const errors = [];
    win.webContents.on("console-message", event => { if (event.level === "error") errors.push(event.message); });
    win.webContents.session.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, (_, callback) => callback({ cancel: true }));
    const js = code => win.webContents.executeJavaScript(code);
    const pause = () => new Promise(done => setTimeout(done, 150));
    const captureSplit = async (name, rect) => {
      if (!process.env.VELA_WORKBENCH_SPLIT_CAPTURE) return;
      writeFileSync(`${process.env.VELA_WORKBENCH_SPLIT_CAPTURE}-${name}.png`, (await win.webContents.capturePage(rect)).toPNG());
    };
    const until = async code => { const deadline = Date.now() + 7000; while (Date.now() < deadline) { if (await js(code)) return; await new Promise(done => setTimeout(done, 25)); } throw new Error(`Timed out: ${code}\n${errors.join("\n")}`); };
    const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const tabExpr = name => `Array.from(document.querySelectorAll('.workbench-tab')).find(t=>t.textContent.trim()===${JSON.stringify(name)})`;
    const paneExpr = name => `${tabExpr(name)}.closest('.workbench-group')`;
    const key = (selector, name, extra = {}) => js(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(name)},bubbles:true,...${JSON.stringify(extra)}}))`);
    const count = () => js("document.querySelectorAll('.workbench-group').length");
    const names = () => js("[...document.querySelectorAll('.workbench-tab')].map(t=>t.textContent.trim()).sort()");
    async function checkLayoutControls(expectedCount) {
      const controls = await js(`(() => {
        const root = document.querySelector('.panel-layout-actions'), stage = root.parentElement.getBoundingClientRect();
        return [...root.children].map(button => { const r = button.getBoundingClientRect(); return {
          right: stage.right - r.right, centerY: r.top + r.height / 2 - stage.top,
          workbench: button.matches('.workbench-collapse,.workbench-expand'),
          icon: button.querySelector('svg')?.dataset.icon, expanded: button.ariaExpanded === 'true',
          hit: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button') === button,
          insidePanel: !!button.closest('.workbench-panel,.sidebar-right')
        }; });
      })()`);
      assert.equal(controls.length, expectedCount);
      controls.forEach((control, i) => {
        assert.ok(Math.abs(control.right - (12 + (expectedCount - i - 1) * 28)) < 1, '布局按钮保持在窗口右上角的固定槽位');
        assert.equal(control.centerY, 26);
        assert.equal(control.hit, true, '按钮不被其他顶栏遮挡');
        assert.equal(control.insidePanel, false, '按钮不随面板内容移动');
      });
      assert.equal(controls[0].workbench, true, '信息栏按钮位于工作面板按钮右侧');
      assert.equal(controls[0].icon, expectedCount === 2 ? 'panel-columns' : 'panel-right', '无右侧信息栏按钮时工作面板按钮使用两栏图标');
      if (expectedCount === 2) assert.equal(controls[1].icon, controls[1].expanded ? 'sidebar-expanded' : 'sidebar-collapsed', '信息栏图标反映展开状态');
    }
    const reset = async (kind = "chat") => { await js(`splitFixture.reset(${JSON.stringify(kind)})`); await until("document.querySelectorAll('.workbench-group').length===1"); await pause(); };
    const box = name => js(`(()=>{const r=${paneExpr(name)}.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})()`);
    const setPanelWidth = async px => { await js(`document.documentElement.style.setProperty('--workbench-width','${px}px')`); let last = -1; for (let i = 0; i < 40; i++) { await new Promise(done => setTimeout(done, 50)); const w = await js("document.querySelector('.workbench-panel').getBoundingClientRect().width"); if (w === last) return; last = w; } };
    let heldPoint = null;
    async function hover(name, target, edge) {
      await js(`${tabExpr(name)}.scrollIntoView({block:'nearest',inline:'nearest'})`); await pause();
      const start = await js(`(()=>{const r=${tabExpr(name)}.getBoundingClientRect();return {x:Math.round(r.left+Math.min(20,r.width/3)),y:Math.round(r.top+r.height/2)}})()`);
      win.webContents.sendInputEvent({ type: 'mouseMove', ...start });
      win.webContents.sendInputEvent({ type: 'mouseDown', ...start, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseMove', x: start.x+10, y: start.y, button: 'left' });
      await until("document.querySelector('.workbench-drag-surface')");
      const point = await js(`(()=>{const r=${paneExpr(target)}.getBoundingClientRect();return {x:Math.round(${JSON.stringify(edge)}==='left'?r.left+16:${JSON.stringify(edge)}==='right'?r.right-16:r.left+r.width/2),y:Math.round(${JSON.stringify(edge)}==='tabbar'?r.top+26:${JSON.stringify(edge)}==='top'?r.top+64:${JSON.stringify(edge)}==='bottom'?r.bottom-12:r.top+r.height/2)}})()`);
      heldPoint = point;
      win.webContents.sendInputEvent({ type: 'mouseMove', ...point, button: 'left' });
      await pause(); return point;
    }
    async function releasePointer(point=heldPoint) {
      if (!point) return;
      win.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 }); heldPoint=null; await pause();
    }
    async function drop(name, target, edge) {
      const targetBarBefore = edge === 'tabbar' ? await box(target) : null;
      const before = await names(), p = await hover(name, target, edge);
      assert.ok(await js("Boolean(document.querySelector('.workbench-drop-preview'))"), `落点应可用：${name}/${edge}`);
      const preview = await js("(()=>{const e=document.querySelector('.workbench-drop-preview'),r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,text:e.textContent}})()");
      assert.equal(preview.text, "");
      await releasePointer(p);
      await until("!document.querySelector('.workbench-drag-surface')"); await pause();
      const actual = targetBarBefore ?? await box(name);
      if (edge === 'tabbar') actual.height=Math.min(52,actual.height);
      for (const k of ["x", "y"]) assert.ok(Math.abs(preview[k] - actual[k] - 5) < 1, "预览位置应等于落点");
      for (const k of ["width", "height"]) assert.ok(Math.abs(preview[k] - actual[k] + 10) < 1, "预览尺寸应等于落点");
      assert.deepEqual(await names(), before);
    }
    const tabPoint = (name, offset) => js(`(()=>{const r=${tabExpr(name)}.getBoundingClientRect();return {x:Math.round(r.left+${offset}),y:Math.round(r.top+r.height/2)}})()`);
    const stripOrder = () => js("[...document.querySelectorAll('.workbench-tab')].map(t=>t.textContent.trim())");
    async function sortTab(name, target, cancel = false) {
      const from = await tabPoint(name, 22), to = await tabPoint(target, 22);
      to.x += from.x > to.x ? 10 : -10;
      win.webContents.sendInputEvent({ type: 'mouseMove', ...from });
      win.webContents.sendInputEvent({ type: 'mouseDown', ...from, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseMove', ...to, button: 'left' });
      await until("document.querySelector('.workbench-tablist[data-sorting]')");
      const held = await tabPoint(name, 22);
      assert.ok(Math.abs(held.x - to.x) < 2, 'grab point tracks the pointer');
      if (cancel) await key('body', 'Escape');
      win.webContents.sendInputEvent({ type: 'mouseUp', ...to, button: 'left', clickCount: 1 });
      if (!cancel) await until("document.getAnimations().some(a => a.id === 'workbench-tab-settle')");
      await until("!document.querySelector('[data-sorting], [data-settling]')");
    }
    async function pointerDrag(selector, deltaX, deltaY = 0) {
      const point = await js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+Math.min(80,r.height/2))}})()`);
      win.webContents.sendInputEvent({ type: "mouseMove", ...point });
      win.webContents.sendInputEvent({ type: "mouseDown", ...point, button: "left", clickCount: 1 });
      win.webContents.sendInputEvent({ type: "mouseMove", x: point.x + deltaX, y: point.y + deltaY, button: "left" });
      win.webContents.sendInputEvent({ type: "mouseUp", x: point.x + deltaX, y: point.y + deltaY, button: "left", clickCount: 1 }); await pause();
    }
    try {
      await win.loadFile(join(temporary, "index.html")); await until("document.querySelectorAll('.workbench-tab').length===4"); await pause();
      await setPanelWidth(1000);
      await js('splitFixture.setFullscreen(true)');
      for (const kind of ['background', 'chat']) { // One tab, then four.
        await js(`splitFixture.reset('${kind}', true)`);
        await until(`(() => {
          const bar = document.querySelector('.workbench-fullscreen .workbench-tabbar');
          const last = bar.querySelector('.workbench-tab:last-child').getBoundingClientRect();
          const add = bar.querySelector('.workbench-new-tab').getBoundingClientRect();
          return Math.abs(add.left - last.right - parseFloat(getComputedStyle(bar).columnGap)) < 1;
        })()`);
      }
      for (const fullscreen of [true, false]) {
        await js(`splitFixture.setFullscreen(${fullscreen}); splitFixture.reset('chat', true)`);
        await until("document.querySelectorAll('.workbench-tab-close').length === 4 && !document.querySelector('.workbench-tab:last-child').getAnimations().length");
        const point = await js(`(() => { const r = document.querySelectorAll('.workbench-tab-close')[1].getBoundingClientRect();
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
        win.webContents.sendInputEvent({ type: 'mouseMove', ...point }); await pause();
        const frames = await js(`(async () => {
          const bar = document.querySelector('.workbench-tabbar'), last = bar.querySelector('.workbench-tab:last-child');
          const add = bar.querySelector('.workbench-new-tab'), gap = parseFloat(getComputedStyle(bar).columnGap);
          const before = last.getBoundingClientRect().right, frames = [];
          bar.querySelectorAll('.workbench-tab-close')[1].click();
          do {
            await new Promise(requestAnimationFrame);
            const right = last.getBoundingClientRect().right;
            frames.push({ shift: before - right, error: add.getBoundingClientRect().left - right - gap });
          } while (bar.querySelector('.workbench-tab-outgoing') && frames.length < 120);
          return frames;
        })()`);
        const distance = frames.at(-1).shift;
        assert.ok(frames.some(f => f.shift > 1 && f.shift < distance - 1), 'Sample the tab while it is moving');
        assert.ok(frames.every(f => Math.abs(f.error) <= 1), `New tab must track each frame (fullscreen=${fullscreen}): ${JSON.stringify(frames)}`);
      }
      console.log('PASS New tab follows the last tab throughout close in split view and fullscreen');
      for (const [borderless, scheme] of [[false, 'light'], [true, 'dark']]) {
        await js(`document.documentElement.dataset.scheme = '${scheme}'; splitFixture.reset('background', ${borderless})`);
        await until("document.querySelectorAll('.bg-task').length === 36 && !document.querySelector('.workbench-tabpanel').getAnimations().length");
        const bar = await js(`(() => {
          const list = document.querySelector('.bg-tasks'), header = list.querySelector('.bg-tasks-bar');
          const section = list.querySelector('.bg-section'), clear = header.querySelector('button');
          const h = header.getBoundingClientRect(), first = section.getBoundingClientRect().top;
          list.scrollTop = first - h.top - h.height / 2;
          const top = section.getBoundingClientRect().top, b = clear.getBoundingClientRect();
          const hit = document.elementFromPoint(h.left + h.width / 2, top + 1);
          const fade = getComputedStyle(header, '::before');
          return { firstClear: first >= h.bottom, under: top >= h.top && top < h.bottom,
            pinned: header.getBoundingClientRect().top === h.top && h.top === document.querySelector('.workbench-tabbar').getBoundingClientRect().bottom,
            gradient: fade.backgroundImage, inertFade: fade.pointerEvents === 'none' && list.contains(hit) && !header.contains(hit),
            clearHit: clear.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)) };
        })()`);
        assert.ok(bar.firstClear && bar.under && bar.pinned, 'Task rows start clear and scroll beneath the pinned bar');
        assert.match(bar.gradient, /linear-gradient/);
        assert.ok(bar.inertFade && bar.clearHit, 'The fade passes through input except on the clear button');
        await js("document.querySelectorAll('.bg-task-toggle')[15].scrollIntoView({ block: 'start', behavior: 'instant' })");
        assert.ok(await js("document.querySelectorAll('.bg-task-toggle')[15].getBoundingClientRect().top >= document.querySelector('.bg-tasks-bar').getBoundingClientRect().bottom"));
        await click('.bg-tasks-clear');
        await until("document.querySelector('.bg-tasks-empty') && document.querySelector('.bg-tasks-clear').disabled");
      }
      console.log('PASS background task header scrolling, hit testing, focus clearance and empty state in both layouts');
      await js("delete document.documentElement.dataset.scheme"); await reset();
      await checkLayoutControls(1);
      assert.equal(await count(), 1);
      assert.equal(await js("document.querySelectorAll('.layout-switch,.layout-button,.count-badge').length"), 0);
      await js("document.querySelector('textarea[aria-label=\"Draft B\"]').value='保留草稿'; window.originalDraft=document.querySelector('textarea[aria-label=\"Draft B\"]');");
      const mounts = await js("({...splitFixture.mounts})");
      await hover("B", "A", "right"); assert.equal(await count(), 1); await key("body", "Escape"); await releasePointer(); assert.equal(await count(), 1);
      await drop("C", "A", "bottom"); await drop("B", "A", "right"); assert.equal(await count(), 3);
      let a = await box("A"), b = await box("B"), c = await box("C"); assert.equal(a.y, b.y); assert.ok(c.y > a.y && c.width > a.width * 1.9);
      assert.equal(await js("document.querySelector('textarea[aria-label=\"Draft B\"]')===window.originalDraft && window.originalDraft.value==='保留草稿'"), true);
      assert.deepEqual(await js("({...splitFixture.mounts})"), mounts);
      await reset(); await drop("C", "A", "top"); await drop("B", "A", "right"); a = await box("A"); b = await box("B"); c = await box("C"); assert.equal(a.y, b.y); assert.ok(c.y < a.y && c.width > a.width * 1.9);
      await reset(); await drop("B", "A", "right"); await drop("C", "B", "bottom"); a = await box("A"); b = await box("B"); assert.ok(a.height > b.height * 1.9);
      await drop("D", "A", "bottom"); assert.equal(await count(), 4);
      await js("splitFixture.add()"); await until("document.querySelectorAll('.workbench-tab').length===5");
      await hover("new-1", "D", "left"); assert.equal(await js("Boolean(document.querySelector('.workbench-drop-preview'))"), false);
      assert.match(await js("document.querySelector('.workbench-drop-hint').textContent"), /4/);
      await key("body", "Escape"); await releasePointer();
      await drop("B", "C", "left"); assert.equal(await count(), 4);
      const oldAPane = await js(`${paneExpr("A")}.dataset.workbenchPane`), oldCPane = await js(`${paneExpr("C")}.dataset.workbenchPane`);
      const windowRects = await js("[...document.querySelectorAll('.workbench-group')].map(e=>{const r=e.getBoundingClientRect();return {id:e.dataset.workbenchPane,x:r.x,y:r.y,w:r.width,h:r.height}})");
      await js("window.savedSwapDrafts=[...document.querySelectorAll('.split-test-draft textarea')]");
      await drop("A", "C", "center"); assert.equal(await count(), 4);
      assert.equal(await js(`${paneExpr("A")}.dataset.workbenchPane`), oldCPane);
      assert.equal(await js(`${paneExpr("C")}.dataset.workbenchPane`), oldAPane);
      assert.equal(await js(`${tabExpr("A")}.getAttribute('aria-selected')`), 'true');
      assert.equal(await js(`${tabExpr("C")}.getAttribute('aria-selected')`), 'true');
      assert.deepEqual(await js("[...document.querySelectorAll('.workbench-group')].map(e=>{const r=e.getBoundingClientRect();return {id:e.dataset.workbenchPane,x:r.x,y:r.y,w:r.width,h:r.height}})"), windowRects);
      assert.equal(await js("window.savedSwapDrafts.every(e=>e.isConnected)"),true);
      const topBars = await js("[...document.querySelectorAll('.workbench-group[data-top-row=\"true\"] .workbench-tabbar')].map(e=>({height:e.getBoundingClientRect().height,background:getComputedStyle(e).backgroundColor,paddingLeft:getComputedStyle(e).paddingLeft,tabHeight:e.querySelector('.workbench-tab').getBoundingClientRect().height}))");
      assert.ok(topBars.length); topBars.forEach(bar=>{assert.equal(bar.height,52);assert.equal(bar.background,'rgba(0, 0, 0, 0)');assert.equal(bar.paddingLeft,'16px');assert.equal(bar.tabHeight,28);});
      assert.equal(await js("getComputedStyle(document.querySelector('.workbench-canvas')).backgroundColor"),'rgba(0, 0, 0, 0)');
      // 标签放得下时，关闭按钮不能套上“被裁切”的白底描边（窗格宽度为小数像素时曾被误判）。
      for (const step of [0, 1, 3, 7]) {
        for (let i = 0; i < step; i++) await key('.workbench-split-handle.axis-x', 'ArrowRight'); await pause();
        const clippedFit = await js("[...document.querySelectorAll('.workbench-group')].filter(g=>{const l=g.querySelector('.workbench-tablist');return l.scrollWidth<=l.clientWidth+1&&g.querySelector('.workbench-tab-close.is-clipped')}).length");
        assert.equal(clippedFit, 0, '标签放得下却显示了被裁切样式的关闭按钮');
      }
      // 分屏窗格不画蓝色焦点边框（聚焦窗格只靠选中标签区分）。
      assert.deepEqual(await js("[...document.querySelectorAll('.workbench-group')].map(g=>getComputedStyle(g).boxShadow).filter(v=>v!=='none')"), []);
      // 分隔条悬停/聚焦只亮一条线，不涂整条命中区、不画焦点框。
      await js("document.querySelector('.workbench-split-handle').focus()"); await pause();
      assert.deepEqual(await js("(()=>{const h=document.querySelector('.workbench-split-handle');return [getComputedStyle(h).backgroundColor,getComputedStyle(h).outlineStyle]})()"), ['rgba(0, 0, 0, 0)', 'none']);
      // 拖动分屏分隔条时，面板边缘的侧栏手柄不能被连带点亮；侧栏自己拖动时仍要亮。
      const edge = () => js("getComputedStyle(document.querySelector('.workbench-panel > .sidebar-resize-handle'),'::after').backgroundColor");
      const idle = await edge();
      const settle = async () => { let last = await edge(); for (let i = 0; i < 20; i++) { await new Promise(done => setTimeout(done, 50)); const now = await edge(); if (now === last) return now; last = now; } return last; };
      await js("document.documentElement.dataset.resizing='true'");
      assert.notEqual(await settle(), idle, '侧栏拖动时手柄应点亮');
      await js("document.documentElement.dataset.paneResizing='true'");
      assert.equal(await settle(), idle, '分屏拖动时侧栏手柄不应点亮');
      await js("delete document.documentElement.dataset.resizing;delete document.documentElement.dataset.paneResizing"); await settle();
      // 起始页内容比窗格高时必须能滚回顶部（居中不能把顶部裁掉）。
      assert.equal(await js(`(()=>{const host=document.createElement('div');host.style.cssText='position:fixed;left:0;top:0;width:300px;height:200px;display:flex;flex-direction:column';
        host.innerHTML='<div class="start-view"><div class="start-view-inner"><div style="height:600px"></div></div></div>';document.body.append(host);
        const view=host.firstChild,inner=view.firstChild;view.scrollTop=0;const ok=inner.getBoundingClientRect().top>=view.getBoundingClientRect().top;host.remove();return ok})()`), true);
      console.log("PASS Split panes via real mouse down/move/up, accent-colored drop target, every three-pane direction, four-pane limit, and stable draft DOM");
      console.log("PASS Transparent title bar, original 52px height, capsule size, and spacing");
      await click('.workbench-group .workbench-group-action[aria-label="放大此窗格"]'); await pause();
      assert.equal(await js("document.querySelectorAll('.workbench-group:not([hidden])').length"), 1);
      const headerAndBody = await js("(()=>{const g=document.querySelector('.workbench-group:not([hidden])'),id=g.dataset.workbenchPane;return {bar:g.querySelector('.workbench-tabbar').getBoundingClientRect().bottom,body:[...document.querySelectorAll('[data-workbench-content-pane]')].find(e=>e.dataset.workbenchContentPane===id&&!e.classList.contains('is-inactive')).getBoundingClientRect().top}})()");
      assert.ok(Math.abs(headerAndBody.bar - headerAndBody.body) < 1);
      await key("body", "Escape"); await pause(); assert.equal(await js("document.querySelectorAll('.workbench-group:not([hidden])').length"), 4);
      const beforeMerge = await names(); await click('.workbench-group-action[aria-label="关闭此窗格，保留标签"]'); await pause(); assert.equal(await count(), 3); assert.deepEqual(await names(), beforeMerge);
      await pointerDrag(".workbench-split-handle", 40, 35); assert.equal(await js("document.documentElement.dataset.resizing"), undefined);
      const minmax = await js("Number(document.querySelector('.workbench-split-handle').getAttribute('aria-valuenow'))"); assert.ok(minmax >= 25 && minmax <= 75);
      await key(".workbench-split-handle", "Home"); await pause(); assert.equal(await js("document.querySelector('.workbench-split-handle').getAttribute('aria-valuenow')"), "50");
      const ratio = await js("document.querySelector('.workbench-split-handle').getAttribute('aria-valuenow')");
      const oldWidth = await js("document.querySelector('.workbench-panel').getBoundingClientRect().width");
      await pointerDrag('.workbench-panel > .sidebar-resize-handle', -110);
      assert.ok(await js("document.querySelector('.workbench-panel').getBoundingClientRect().width") > oldWidth + 80);
      assert.equal(await js("document.querySelector('.workbench-split-handle').getAttribute('aria-valuenow')"), ratio);
      console.log("PASS Maximize/restore, retaining tabs when closing panes, internal ratio adjustment, and existing outer resize");
      await reset(); await drop("C", "A", "bottom");
      const inactiveSource = await js(`${paneExpr("B")}.dataset.workbenchPane`), inactiveTarget = await js(`${paneExpr("C")}.dataset.workbenchPane`);
      await drop("B", "C", "center");
      assert.equal(await count(),2);
      assert.equal(await js(`${paneExpr("B")}.dataset.workbenchPane`),inactiveTarget);
      assert.equal(await js(`${paneExpr("C")}.dataset.workbenchPane`),inactiveSource);
      assert.equal(await js(`${tabExpr("A")}.getAttribute('aria-selected')`),'true');
      assert.equal(await js(`${tabExpr("C")}.getAttribute('aria-selected')`),'false');
      console.log("PASS Dragging an inactive tab swaps only slots without interrupting the source pane's active page");
      await reset(); await drop("B", "A", "right");
      const restoreNames=await names();
      await js("window.restoredDraft=document.querySelector('textarea[aria-label=\"Draft B\"]'); window.restoredDraft.value='收回草稿'");
      await drop("B", "A", "tabbar"); assert.equal(await count(),1); assert.deepEqual(await names(),restoreNames);
      assert.equal(await js(`${paneExpr("B")}.dataset.workbenchPane===${paneExpr("A")}.dataset.workbenchPane`),true);
      assert.equal(await js(`${tabExpr("B")}.getAttribute('aria-selected')`),'true');
      assert.equal(await js("window.restoredDraft.isConnected && window.restoredDraft.value==='收回草稿'"),true);
      await drop("B", "A", "right"); await drop("D", "B", "tabbar");
      assert.equal(await count(),2);
      await drop("B", "A", "tabbar"); assert.equal(await count(),2);
      assert.equal(await js(`${tabExpr("D")}.getAttribute('aria-selected')`),'true');
      assert.equal(await js(`${paneExpr("B")}.dataset.workbenchPane===${paneExpr("A")}.dataset.workbenchPane`),true);
      await reset(); await drop("B", "A", "bottom"); await drop("C", "B", "tabbar");
      assert.equal(await count(),2);
      assert.equal(await js(`${paneExpr("C")}.dataset.workbenchPane===${paneExpr("B")}.dataset.workbenchPane`),true);
      assert.equal(await js(`${tabExpr("A")}.getAttribute('aria-selected')`),'true');
      console.log("PASS Real drag back to the tab bar collapses an empty source pane, preserves a multi-tab source pane, and targets the lower tab row correctly");
      await reset(); await js(`${tabExpr("B")}.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',altKey:true,shiftKey:true,bubbles:true}))`); await pause(); assert.equal(await count(), 2);
      await js(`${paneExpr("A")}.querySelector('.workbench-new-tab').click()`); await until("document.querySelectorAll('.workbench-tab').length===5");
      assert.equal(await js(`${paneExpr("new-2")}.dataset.workbenchPane===${paneExpr("A")}.dataset.workbenchPane`), true);
      await js(`${tabExpr("D")}.click()`); await until(`${tabExpr("D")}.getAttribute('aria-selected')==='true'`); await pause();
      await js(`${paneExpr("D")}.querySelector('.workbench-group-action[aria-label="窗格操作"]').click()`); await until("document.querySelector('.workbench-pane-menu')");
      await js("Array.from(document.querySelectorAll('.workbench-pane-menu button')).find(b=>b.textContent==='移动当前标签').click()"); await until("document.querySelector('[data-placing]')");
      const oldDPane = await js(`${paneExpr("D")}.dataset.workbenchPane`), oldBPane = await js(`${paneExpr("B")}.dataset.workbenchPane`);
      const point = await js(`(()=>{const r=${paneExpr("B")}.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
      await js(`document.querySelector('[data-placing]').dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:${point.x},clientY:${point.y}}))`); await pause();
      assert.equal(await js(`${paneExpr("D")}.dataset.workbenchPane`), oldBPane);
      assert.equal(await js(`${paneExpr("B")}.dataset.workbenchPane`), oldDPane);
      console.log("PASS Keyboard splitting, new-tab group ownership, and click-to-place alternative to dragging");
      await reset(); await js("splitFixture.requestLateTab()");
      await until(`${tabExpr("late-tab")}?.getAttribute('aria-selected')==='true'`);
      console.log("PASS A requested inactive tab displays correctly after asynchronous mounting");
      await reset(); await js("splitFixture.openFile('one.ts')"); await until("document.querySelector('.code-line-content') || document.querySelector('.panel-file-preview-view')");
      await js("splitFixture.openFile('two.ts')"); await pause(); await drop("two.ts", "one.ts", "right");
      await until("[...document.querySelectorAll('.workbench-tabpanel:not(.is-inactive) .panel-file-preview-view')].length===2");
      await until("[...document.querySelectorAll('.workbench-tabpanel:not(.is-inactive) .panel-file-preview-view')].some(e=>e.textContent.includes('one.ts line 0')) && [...document.querySelectorAll('.workbench-tabpanel:not(.is-inactive) .panel-file-preview-view')].some(e=>e.textContent.includes('two.ts line 0'))");
      await js("splitFixture.reload()"); await until("[...document.querySelectorAll('.workbench-tabpanel:not(.is-inactive) .panel-file-preview-view')].every(e=>e.textContent.includes('revision 1'))");
      const firstFilePane = await js(`${paneExpr("one.ts")}.dataset.workbenchPane`), secondFilePane = await js(`${paneExpr("two.ts")}.dataset.workbenchPane`);
      await js("window.savedFileNodes=[...document.querySelectorAll('.panel-file-preview-view')]");
      await drop("two.ts", "one.ts", "center");
      assert.equal(await count(),2);
      assert.equal(await js(`${paneExpr("one.ts")}.dataset.workbenchPane`), secondFilePane);
      assert.equal(await js(`${paneExpr("two.ts")}.dataset.workbenchPane`), firstFilePane);
      assert.equal(await js("window.savedFileNodes.every(e=>e.isConnected)"),true);
      console.log("PASS Two files display independently, in-place swaps preserve DOM, and Git refresh updates both");
      await reset("browser"); await until("Object.keys(splitFixture.binds).length===2");
      const ids = await js("({...splitFixture.binds})");
      const guests = [webContents.fromId(ids['browser-1']), webContents.fromId(ids['browser-2'])];
      for (let i = 0; i < guests.length; i++) {
        await guests[i].loadURL('data:text/html,' + encodeURIComponent(`<html><body><input id="draft" value="guest-${i}"><div style="height:1800px">Browser ${i}</div></body></html>`));
        await guests[i].executeJavaScript(`document.querySelector('#draft').value='saved-${i}';scrollTo(0,150)`);
      }
      await drop("Browser 2", "Browser 1", "right");
      await until("document.querySelectorAll('.browser-guest-frame[aria-hidden=\"false\"]').length===2");
      await click(".workbench-fullscreen-button");
      await until("document.querySelector('.workbench-restore') && [...document.querySelectorAll('.browser-guest-frame[aria-hidden=false]')].filter(g=>g.clientWidth>600).length===2");
      await click(".workbench-pinned-chat");
      await until("!document.querySelector('.browser-guest-frame[aria-hidden=false]')");
      await js(`${tabExpr("Browser 2")}.click()`);
      await until("document.querySelectorAll('.browser-guest-frame[aria-hidden=false]').length===2");
      await click(".workbench-restore"); await pause();
      await js(`${tabExpr("A")}.click()`); await pause();
      assert.equal(await js("document.querySelectorAll('.browser-guest-frame[aria-hidden=\"false\"]').length"), 1);
      await js(`${tabExpr("Browser 1")}.click()`); await until("document.querySelectorAll('.browser-guest-frame[aria-hidden=\"false\"]').length===2");
      await pointerDrag('.workbench-panel > .sidebar-resize-handle', -60);
      for (let i = 0; i < guests.length; i++) assert.equal(await guests[i].executeJavaScript("document.querySelector('#draft').value"), `saved-${i}`);
      assert.deepEqual(await js("({...splitFixture.binds})"), ids);
      const firstBrowserPane = await js(`${paneExpr("Browser 1")}.dataset.workbenchPane`), secondBrowserPane = await js(`${paneExpr("Browser 2")}.dataset.workbenchPane`);
      await drop("Browser 2", "Browser 1", "center"); await until("document.querySelectorAll('.browser-guest-frame[aria-hidden=\"false\"]').length===2");
      assert.equal(await count(),2);
      assert.equal(await js(`${paneExpr("Browser 1")}.dataset.workbenchPane`), secondBrowserPane);
      assert.equal(await js(`${paneExpr("Browser 2")}.dataset.workbenchPane`), firstBrowserPane);
      for (let i = 0; i < guests.length; i++) assert.equal(await guests[i].executeJavaScript("document.querySelector('#draft').value"), `saved-${i}`);
      console.log("PASS Two real webviews remain visible after an in-place swap while preserving page and input state");
      await drop("Browser 1", "Browser 2", "tabbar"); assert.equal(await count(),1);
      await until("document.querySelectorAll('.browser-guest-frame[aria-hidden=\"false\"]').length===1");
      assert.equal(await js(`${paneExpr("Browser 1")}.dataset.workbenchPane===${paneExpr("Browser 2")}.dataset.workbenchPane`),true);
      assert.deepEqual(await js("({...splitFixture.binds})"),ids);
      for (let i=0;i<guests.length;i++) assert.equal(await guests[i].executeJavaScript("document.querySelector('#draft').value"),`saved-${i}`);
      console.log("PASS Dragging a web page back to the tab bar does not recreate its guest, preserving input and authenticated host-page state");
      // Keep local actions together. Only fold them where global controls leave too little room for a tab.
      await setPanelWidth(640); await reset();
      assert.equal(await js("document.querySelector('.workbench-pane-controls')"), null);
      await drop("B", "A", "right");
      const paneControls = () => js(`[...document.querySelectorAll('.workbench-group')].map(g => {
        const capsule = g.querySelector('.workbench-pane-controls[role="group"]');
        const visible = [...capsule.children].filter(b => b.offsetWidth);
        return {
          list: g.querySelector('.workbench-tablist').clientWidth, height: capsule.offsetHeight,
          labels: visible.map(b => b.ariaLabel),
          hit: visible.every(b => {
            const r = b.getBoundingClientRect();
            return document.elementFromPoint(r.left + r.width/2, r.top + r.height/2)?.closest('button') === b;
          })
        };
      })`);
      const actions = ["放大此窗格", "窗格操作", "关闭此窗格，保留标签"];
      const regular = await paneControls();
      assert.deepEqual(regular.map(p => p.labels), [actions, actions]);
      assert.ok(regular.every(p => p.hit && p.height === 28 && p.list >= 72));
      const moveToControl = async selector => {
        const point = await js(`(() => {
          const r = ${paneExpr("B")}.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
          return { x: Math.round(r.left + r.width/2), y: Math.round(r.top + r.height/2) };
        })()`);
        win.webContents.sendInputEvent({ type: 'mouseMove', ...point });
      };
      const highlightedBars = `[...document.querySelectorAll('.workbench-tabbar')].filter(bar =>
        Number(getComputedStyle(bar, '::after').opacity) > 0)`;
      await setPanelWidth(800);
      await moveToControl('.workbench-pane-controls [aria-pressed]');
      await until(`${highlightedBars}.length === 1 && ${highlightedBars}[0].contains(${tabExpr('B')})`);
      await pause();
      await captureSplit('pane-controls', {x: Math.round((await box('A')).x), y: 0, width: 800, height: 52});
      await moveToControl('.workbench-fullscreen-button');
      await until(`${highlightedBars}.length === 0`);
      await setPanelWidth(560);
      const narrow = await paneControls();
      assert.deepEqual(narrow.map(p => p.labels), [actions, ["窗格操作"]]);
      assert.ok(narrow.every(p => p.hit && p.list >= 72));
      await js(`${paneExpr('B')}.querySelector('.workbench-pane-actions').click()`);
      await until("document.querySelector('.workbench-pane-menu')");
      const menuItems = await js("[...document.querySelectorAll('.workbench-pane-menu button')].map(b => b.textContent)");
      assert.ok(menuItems.includes(actions[0]) && menuItems.includes(actions[2]));
      await key('body', 'Escape'); await until("!document.querySelector('.workbench-pane-menu')");
      console.log("PASS Pane capsules group only local actions and adapt independently to available tab space");
      // 最小窗格尺寸：再向右拆会让窗格窄于下限，不给落点；窗格仍可正常重排布局。
      await hover("C", "B", "right"); assert.equal(await js("Boolean(document.querySelector('.workbench-drop-preview'))"), false, "拆分后窗格过窄时不应给出落点");
      assert.match(await js("document.querySelector('.workbench-drop-hint').textContent"), /空间不足/);
      await key("body", "Escape"); await releasePointer();
      assert.equal(await count(), 2);
      await setPanelWidth(1000);
      // Same-strip sorting previews the gap before committing the DOM order.
      await reset(); await drop("B", "A", "right"); await drop("C", "B", "tabbar");
      const order = () => js(`[...${paneExpr("B")}.querySelectorAll('.workbench-tab')].map(t=>t.textContent.trim())`);
      assert.deepEqual(await order(), ["B", "C"]);
      const from = await js(`(()=>{const r=${tabExpr("C")}.getBoundingClientRect();return {x:Math.round(r.left+30),y:Math.round(r.top+14)}})()`);
      const to = await js(`(()=>{const r=${tabExpr("B")}.getBoundingClientRect();return {x:Math.round(r.left+8),y:Math.round(r.top+14)}})()`);
      win.webContents.sendInputEvent({ type: "mouseMove", ...from }); win.webContents.sendInputEvent({ type: "mouseDown", ...from, button: "left", clickCount: 1 });
      win.webContents.sendInputEvent({ type: "mouseMove", x: from.x - 12, y: from.y, button: "left" }); await until("document.querySelector('.workbench-drag-surface')");
      win.webContents.sendInputEvent({ type: "mouseMove", ...to, button: "left" }); await pause();
      assert.equal(await js(`${tabExpr("C")}.hasAttribute('data-dragging')`), true);
      assert.ok(await js(`parseFloat(getComputedStyle(${tabExpr("B")}).translate)`) > 0, 'neighbour makes room before release');
      assert.deepEqual(await order(), ["B", "C"]);
      assert.equal(await js("getComputedStyle(document.querySelector('.workbench-drag-surface')).cursor"), "grabbing");
      win.webContents.sendInputEvent({ type: "mouseUp", ...to, button: "left", clickCount: 1 }); await until("!document.querySelector('.workbench-drag-surface')"); await pause();
      assert.deepEqual(await order(), ["C", "B"]); assert.equal(await js(`${tabExpr("C")}.getAttribute('aria-selected')`), "true");
      assert.equal(await js("document.querySelectorAll('[data-dragging]').length"), 0);
      // macOS 上 Option+数字的 key 是 ™，要按物理键位 code 生效；聚焦窗口之外的选中标签降一级。
      await js(`${tabExpr("A")}.click()`); await pause();
      const focusedTab = () => js("document.querySelector('.workbench-group.is-focused [aria-selected=true]').textContent.trim()");
      assert.equal(await focusedTab(), "A");
      const colors = await js("[...document.querySelectorAll('.workbench-group')].map(g=>({focused:g.classList.contains('is-focused'),color:getComputedStyle(g.querySelector('[aria-selected=true]')).color}))");
      assert.notEqual(colors.find(c => c.focused).color, colors.find(c => !c.focused).color, "聚焦窗口应可辨认");
      await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'™',code:'Digit2',altKey:true,bubbles:true,cancelable:true}))"); await pause();
      assert.equal(await focusedTab(), "C");
      // 放大后输入框里的 Esc 不还原此窗格，其他地方的 Esc 照常还原。
      await click('.workbench-group-action[aria-pressed]'); await pause();
      assert.equal(await js("document.querySelectorAll('.workbench-group:not([hidden])').length"), 1);
      await js("document.querySelector('textarea').focus();document.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))"); await pause();
      assert.equal(await js("document.querySelectorAll('.workbench-group:not([hidden])').length"), 1, "输入框里的 Esc 不应还原此窗格");
      await js("document.activeElement.blur()"); await key("body", "Escape"); await pause();
      assert.equal(await js("document.querySelectorAll('.workbench-group:not([hidden])').length"), 2);
      // 分隔条命中区只压住相邻窗格各 1px，不盖住内容滚动条。
      assert.equal(await js("(()=>{const h=document.querySelector('.workbench-split-handle').getBoundingClientRect(),p=[...document.querySelectorAll('.workbench-tabpanel')].filter(e=>!e.hidden).map(e=>e.getBoundingClientRect());return Math.round(h.width)===6&&Math.round(Math.min(...p.map(r=>Math.abs(r.right-h.left))))<=1})()"), true);
      console.log("PASS In-pane tab reordering, drag feedback, Option+number shortcuts, Esc in inputs, focused-pane hint, and divider hit area");
      // 拖自己窗口里的标签：窗口中部不留死区，下半部分都能拆出下方窗口。
      await reset();
      { const canvas = await js("(()=>{const r=document.querySelector('.workbench-canvas').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()");
        const begin = await js(`(()=>{const r=${tabExpr("B")}.getBoundingClientRect();return {x:Math.round(r.left+20),y:Math.round(r.top+14)}})()`);
        win.webContents.sendInputEvent({ type: "mouseMove", ...begin }); win.webContents.sendInputEvent({ type: "mouseDown", ...begin, button: "left", clickCount: 1 });
        win.webContents.sendInputEvent({ type: "mouseMove", x: begin.x + 10, y: begin.y + 10, button: "left" }); await until("document.querySelector('.workbench-drag-surface')");
        for (const fy of [0.62, 0.75, 0.9]) {
          win.webContents.sendInputEvent({ type: "mouseMove", x: Math.round(canvas.x + canvas.w * 0.5), y: Math.round(canvas.y + canvas.h * fy), button: "left" }); await pause();
          assert.equal(await js("document.querySelector('.workbench-drop-preview')?.dataset.edge"), "bottom", `高度 ${fy} 处应能拆出下方窗口`);
        }
        win.webContents.sendInputEvent({ type: "mouseUp", x: Math.round(canvas.x + canvas.w * 0.5), y: Math.round(canvas.y + canvas.h * 0.62), button: "left", clickCount: 1 });
        await until("!document.querySelector('.workbench-drag-surface')"); await pause(); assert.equal(await count(), 2); }
      // Turning off splitting still permits sorting, but not layout drops.
      await reset(); await drop("B", "A", "right"); await drop("C", "B", "bottom"); assert.equal(await count(), 3);
      await js("splitFixture.setSplit(false)"); await until("document.querySelectorAll('.workbench-group').length===1"); await pause();
      assert.deepEqual(await names(), ["A", "B", "C", "D"]);
      assert.equal(await js("document.querySelectorAll('button[aria-label=\"窗格操作\"],.workbench-group-action[aria-pressed],.workbench-split-handle').length"), 0);
      {
        const begin = await js(`(()=>{const r=${tabExpr("B")}.getBoundingClientRect();return {x:Math.round(r.left+20),y:Math.round(r.top+14)}})()`);
        win.webContents.sendInputEvent({ type: "mouseMove", ...begin }); win.webContents.sendInputEvent({ type: "mouseDown", ...begin, button: "left", clickCount: 1 });
        win.webContents.sendInputEvent({ type: "mouseMove", x: begin.x - 40, y: begin.y + 300, button: "left" }); await pause();
        assert.equal(await js("Boolean(document.querySelector('.workbench-drag-surface'))"), false, "关闭分屏后不应进入拖动");
        win.webContents.sendInputEvent({ type: "mouseUp", x: begin.x - 40, y: begin.y + 300, button: "left", clickCount: 1 }); await pause();
      }
      await js(`${tabExpr("A")}.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',altKey:true,shiftKey:true,bubbles:true,cancelable:true}))`); await pause(); assert.equal(await count(), 1);
      await reset(); await sortTab('C', 'A', true); assert.deepEqual(await stripOrder(), ['A','B','C','D']);
      await sortTab('C', 'A'); assert.deepEqual(await stripOrder(), ['C','A','B','D']);
      await js('splitFixture.setFullscreen(true)'); await pause(); assert.deepEqual(await stripOrder(), ['C','A','B','D']);
      const chatX = () => js("document.querySelector('.workbench-pinned-chat').getBoundingClientRect().x");
      const pinned = await chatX(); await sortTab('A', 'D'); assert.deepEqual(await stripOrder(), ['C','B','D','A']); assert.equal(await chatX(), pinned);
      await js('splitFixture.setFullscreen(false)'); await pause(); assert.deepEqual(await stripOrder(), ['C','B','D','A']);
      await js("splitFixture.setSplit(true)"); await pause(); await drop("B", "A", "right"); assert.equal(await count(), 2);
      console.log('PASS animated sidebar and fullscreen tab sorting, Escape, pinned chat and shared order');
      await reset(); await drop('B', 'A', 'right');
      await js("window.liveDraft=document.querySelector('textarea[aria-label=\"Draft B\"]'); liveDraft.value='keep me'");
      const snapshot = () => js(`({
        panes:[...document.querySelectorAll('.workbench-group')].map(g=>[g.dataset.workbenchPane, ...[...g.querySelectorAll('.workbench-tab')].map(t=>t.textContent)]),
        ratios:[...document.querySelectorAll('.workbench-split-handle')].map(h=>h.ariaValueNow)
      })`);
      const checkFullscreen = async n => {
        await until(`document.querySelectorAll('.workbench-group:not([hidden])').length===${n} && splitFixture.visible.length===${n}`);
        assert.equal(await js("document.querySelectorAll('.workbench-pinned-chat').length"), 1);
        assert.equal(await js("document.querySelectorAll('.workbench-restore').length"), 1);
        assert.equal(await js("document.querySelectorAll('.workbench-panel > .sidebar-resize-handle, .workbench-fullscreen-button').length"), 0);
        assert.equal(await js("document.querySelector('.workbench-group:not([hidden])').contains(document.querySelector('.workbench-restore'))"), true);
        assert.equal(await js("document.querySelectorAll('.workbench-group:not([hidden]) .workbench-pane-controls:has(> .workbench-pane-actions)').length"), n);
        assert.equal(await js("document.querySelector('.workbench-pane-controls .workbench-restore')"), null);
      };
      const beforeFull = await snapshot();
      await click('.workbench-fullscreen-button'); await checkFullscreen(2);
      assert.deepEqual(await snapshot(), beforeFull);
      await hover('D', 'B', 'bottom');
      assert.equal(await js("document.querySelector('.workbench-drop-hint').textContent"), "向下分屏");
      await captureSplit('fullscreen-drop');
      await key('body', 'Escape'); await releasePointer();
      assert.deepEqual(await snapshot(), beforeFull);
      await drop('D', 'B', 'bottom'); await checkFullscreen(3);
      await drop('C', 'B', 'center'); await checkFullscreen(3);
      await drop('B', 'C', 'tabbar'); await checkFullscreen(3);
      await sortTab('B', 'C'); await checkFullscreen(3);
      await key('.workbench-split-handle.axis-y', 'ArrowDown'); await pause();
      const fullTree = await snapshot();
      assert.deepEqual(fullTree.ratios, ['50', '52']);
      await key("body", "¡", {code:"Digit1",altKey:true}); await pause();
      assert.equal(await focusedTab(), 'A');
      const selectedBeforeChat = await js("[...document.querySelectorAll('.workbench-tab[aria-selected=true]')].map(t=>t.textContent)");
      await key("body", "1", {code:"Digit1",metaKey:true});
      await until("document.querySelector('.showing-pinned-chat') && !document.querySelector('.workbench-split-handle') && splitFixture.visible.length===0");
      assert.equal(await count(), 1); assert.deepEqual(await stripOrder(), selectedBeforeChat);
      assert.equal(await js("document.querySelector('.workbench-preview-more').textContent"), '+1');
      await key("body", "5", {code:"Digit5",metaKey:true}); await checkFullscreen(3);
      assert.equal(await focusedTab(), 'D');
      assert.deepEqual(await snapshot(), fullTree);
      await js(`${paneExpr('D')}.querySelector('[aria-pressed]').click()`); await checkFullscreen(1);
      assert.equal(await js(`${paneExpr('D')}.querySelector('.workbench-pane-controls [aria-pressed="true"]').title`), '还原此窗格');
      await click('.workbench-pinned-chat'); await until("document.querySelector('.workbench-split-preview')");
      assert.deepEqual(await stripOrder(), ['D']);
      assert.equal(await js("document.querySelector('.workbench-preview-more').textContent"), '+3');
      await click('.workbench-split-preview .workbench-tab'); await checkFullscreen(1);
      await js(`${paneExpr('D')}.querySelector('.workbench-pane-actions').click()`);
      await until("document.querySelector('.workbench-pane-menu')");
      await js("Array.from(document.querySelectorAll('.workbench-pane-menu button')).find(b=>b.textContent==='移动当前标签').click()");
      await until("document.querySelector('.workbench-drag-surface[data-placing]')");
      await checkFullscreen(3);
      await key('body', 'Escape'); await checkFullscreen(1);
      assert.equal(await focusedTab(), 'D');
      await key('body', 'Escape'); await checkFullscreen(3);
      await click('.workbench-restore'); await pause();
      assert.deepEqual(await snapshot(), fullTree);
      await setPanelWidth(420);
      assert.equal(await count(), 1); assert.deepEqual(await names(), ['A','B','C','D']);
      await click('.workbench-fullscreen-button'); await checkFullscreen(3);
      assert.deepEqual(await snapshot(), fullTree);
      assert.equal(await js("window.liveDraft===document.querySelector('textarea[aria-label=\"Draft B\"]') && liveDraft.value==='keep me'"), true);
      win.setSize(720, 940);
      await until("innerWidth <= 720 && document.querySelector('.workbench-pinned-chat > svg')?.checkVisibility()");
      await checkFullscreen(3);
      assert.equal(await js(`[...document.querySelectorAll('.workbench-tablist')].every(list=>list.clientWidth>=72)`), true);
      assert.equal(await js(`[...document.querySelectorAll('.workbench-group')].slice(1).every(g=>getComputedStyle(g.querySelector('.workbench-tabbar')).paddingLeft==='16px')`), true);
      win.setSize(1600, 1000); await pause();
      await js("document.documentElement.dataset.scheme='dark'");
      await js(`${paneExpr('D')}.querySelector('.workbench-pane-actions').click()`);
      await until("document.activeElement?.matches('.workbench-pane-menu button')");
      await key('body','ArrowDown'); await pause();
      assert.match(await js("document.activeElement.textContent"), /向下分屏/);
      assert.equal(await js(`${highlightedBars}.length === 1 && ${highlightedBars}[0].contains(${tabExpr('D')})`), true);
      await captureSplit('fullscreen-menu');
      await js("document.activeElement.click()"); await checkFullscreen(4);
      assert.equal(await js(`${paneExpr("D")}.querySelectorAll('.workbench-tab').length`), 1);
      assert.match(await focusedTab(), /^new-/);
      await js("delete document.documentElement.dataset.scheme; document.documentElement.dataset.theme='paper'"); await pause();
      await captureSplit('fullscreen-four');
      await js("delete document.documentElement.dataset.theme");
      await click('.workbench-restore'); await until("document.querySelector('.workbench-pane-actions[title*=暂时]')");
      assert.equal(await js("document.querySelector('.workbench-pane-controls')"), null);
      const compactNames = await stripOrder();
      await click('.workbench-pane-actions'); await until("document.querySelector('.workbench-pane-menu')");
      await click('.workbench-pane-menu button'); await setPanelWidth(1000);
      assert.equal(await count(), 1);
      assert.deepEqual(await stripOrder(), compactNames);
      console.log('PASS Fullscreen splits, placement hints, sorting, pane actions, shortcuts, Chat, maximize, narrow fallback and stable draft');
      await reset('preview'); await click('.workbench-fullscreen-button'); await pause();
      await click('.workbench-pinned-chat'); await until("document.querySelector('.showing-pinned-chat')");
      assert.equal(await js("document.querySelector('.workbench-split-preview')"), null);
      assert.equal((await names()).length, 5);
      await js(`${tabExpr('轨迹')}.click()`); await pause();
      await drop('新标签页', '轨迹', 'left'); await checkFullscreen(2);
      const previewTree = await snapshot();
      await click('.workbench-pinned-chat'); await until("document.querySelector('.workbench-split-preview[role=group]')");
      assert.deepEqual(await stripOrder(), ['新标签页', '轨迹']);
      assert.equal(await js("document.querySelector('.workbench-preview-more').textContent"), '+3');
      assert.equal(await js("document.querySelectorAll('.workbench-tab-close, .workbench-pane-controls').length"), 0);
      assert.equal(await js("document.querySelectorAll('.workbench-tabpanel').length"), 5);
      await pause();
      await captureSplit('chat-preview', { x: 0, y: 0, width: 700, height: 52 });
      await click('.workbench-preview-more'); await until("document.activeElement?.matches('.workbench-pane-menu button')");
      assert.deepEqual(await js("[...document.querySelectorAll('.workbench-pane-menu button')].map(b=>b.textContent)"), ['使用统计','上下文','上限设置']);
      await key('body', 'Escape'); await until("document.activeElement?.matches('.workbench-preview-more')");
      await click('.workbench-preview-more'); await until("document.activeElement?.matches('.workbench-pane-menu button')");
      await key('body','ArrowDown'); await js("document.activeElement.click()"); await checkFullscreen(2);
      assert.equal(await focusedTab(), '上下文');
      assert.deepEqual(await snapshot(), previewTree);
      await click('.workbench-pinned-chat'); await until("document.querySelector('.workbench-split-preview')");
      assert.deepEqual(await stripOrder(), ['新标签页', '上下文']);
      await click('.workbench-split-preview .workbench-tab'); await checkFullscreen(2);
      assert.equal(await focusedTab(), '新标签页');
      assert.deepEqual(await snapshot(), previewTree);
      await click('.workbench-restore'); await pause();
      console.log('PASS Chat groups selected tabs in pane order, with keyboard access to omitted tabs and stable pane membership');
      await reset(); await drop("C", "A", "bottom"); await drop("B", "A", "right");
      await checkLayoutControls(1);
      const preferredFoldWidth = await js("document.documentElement.style.getPropertyValue('--workbench-width')");
      await js("window.foldDraft=document.querySelector('textarea[aria-label=\"Draft B\"]'); foldDraft.value='folded draft'; window.foldMounts={...splitFixture.mounts}");
      const foldFrames = await js(`new Promise(resolve => {
        const panel = document.querySelector('.workbench-panel'), frames = [], start = performance.now();
        document.querySelector('.workbench-collapse').click();
        const sample = () => {
          const style = getComputedStyle(panel), rect = panel.getBoundingClientRect();
          const toggle = document.querySelector('.panel-layout-actions > button').getBoundingClientRect();
          frames.push({ hidden: style.display === 'none', margin: parseFloat(style.marginRight), width: rect.width, toggleX: toggle.x,
            chatWidth: document.querySelector('.main-chat-view').getBoundingClientRect().width, inert: panel.inert });
          if (style.display === 'none' || performance.now() - start > 1000) resolve(frames);
          else requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      })`);
      const slidingFrames = foldFrames.filter(frame => !frame.hidden);
      assert.ok(slidingFrames.some(frame => frame.margin < -2 && frame.margin > -frame.width + 2), '折叠应经过滑出动画的中间帧');
      assert.ok(slidingFrames.every(frame => frame.inert), '折叠开始后立即禁止面板交互');
      assert.ok(slidingFrames.every(frame => Math.abs(frame.width - slidingFrames[0].width) < 1), '滑出时内容宽度保持不变');
      assert.ok(foldFrames.at(-1).hidden, '动画结束后才隐藏面板');
      assert.ok(foldFrames.every(frame => frame.toggleX === foldFrames[0].toggleX), '收起途中和收起后按钮位置不变');
      await checkLayoutControls(1);
      assert.ok(foldFrames.at(-1).chatWidth > slidingFrames[0].chatWidth + 20, '主对话应接回面板空间');
      const openingFrames = await js(`new Promise(resolve => {
        const frames = [], start = performance.now();
        splitFixture.expand();
        const sample = () => {
          frames.push({ shell: document.querySelector('.workbench-panel').getBoundingClientRect().width,
            content: document.querySelector('.workbench-canvas').getBoundingClientRect().width,
            panes: [...document.querySelectorAll('.workbench-tabpanel')].filter(e => !e.hidden).map(e => e.getBoundingClientRect().width) });
          if (performance.now() - start > 350) resolve(frames); else requestAnimationFrame(sample);
        }; requestAnimationFrame(sample);
      })`);
      const finalWidth = openingFrames.at(-1).shell;
      assert.ok(openingFrames.some(frame => frame.shell < finalWidth - 2), '展开外层仍有过渡动画');
      assert.ok(openingFrames.every(frame => Math.abs(frame.content - finalWidth) < 1), '展开第一帧起内容就采用最终宽度');
      assert.ok(openingFrames.every(frame => frame.panes.every((width, i) => Math.abs(width - openingFrames.at(-1).panes[i]) < 1)), '分屏内容不随展开动画逐帧排版');
      assert.equal(await js("document.documentElement.style.getPropertyValue('--workbench-width')"), preferredFoldWidth, '展开保留拖动后的宽度');
      assert.equal(await count(), 3);
      await checkLayoutControls(1);
      assert.equal(await js("document.querySelector('textarea[aria-label=\"Draft B\"]')===foldDraft && foldDraft.value==='folded draft'"), true);
      assert.deepEqual(await js("({...splitFixture.mounts})"), await js("foldMounts"));
      // Reopening during the exit must cancel the delayed hide.
      await js(`new Promise(resolve => {
        document.querySelector('.workbench-collapse').click();
        requestAnimationFrame(() => { splitFixture.expand(); resolve(); });
      })`);
      await new Promise(done => setTimeout(done, 350));
      await checkLayoutControls(1);
      assert.equal(await js("(()=>{const p=document.querySelector('.workbench-panel');return !p.inert && getComputedStyle(p).display!=='none' && Math.abs(parseFloat(getComputedStyle(p).marginRight))<1})()"), true);
      // Reduced motion skips the slide, retaining the same mounted content.
      win.webContents.debugger.attach('1.3');
      try {
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
        await until("matchMedia('(prefers-reduced-motion: reduce)').matches");
        await click('.workbench-collapse');
        await until("getComputedStyle(document.querySelector('.workbench-panel')).display==='none'");
        assert.equal(await js("document.querySelector('textarea[aria-label=\"Draft B\"]')===foldDraft"), true);
        await js("splitFixture.expand()");
      } finally {
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
        win.webContents.debugger.detach();
      }
      await pause();
      for (const scheme of ["light", "dark"]) {
        await js(`document.documentElement.dataset.scheme=${JSON.stringify(scheme)}`);
        assert.equal(await js("document.querySelectorAll('.layout-switch,.layout-button').length"), 0);
        if (process.env.VELA_WORKBENCH_SPLIT_CAPTURE) { await pause(); writeFileSync(`${process.env.VELA_WORKBENCH_SPLIT_CAPTURE}-${scheme}.png`, (await win.webContents.capturePage()).toPNG()); }
      }
      console.log("PASS Collapse slide-out animation, rapid re-expansion, reduced motion, preserved layout and drafts, and light/dark themes");
      await reset("terminal"); await drop("Terminal", "A", "right");
      const closeTerminal = () => js(`(()=>{const b=document.querySelector('.workbench-tab-close[aria-label="关闭 Terminal"]');b.focus();b.click()})()`);
      const prompt = async () => { await closeTerminal(); await js("splitFixture.resolveTerminalClose('busy')"); await until("document.querySelector('.terminal-close-dialog[open]')"); };
      const press = async keyCode => {
        win.webContents.sendInputEvent({ type: "keyDown", keyCode });
        if (keyCode === "Enter") win.webContents.sendInputEvent({ type: "char", keyCode: "\r" });
        win.webContents.sendInputEvent({ type: "keyUp", keyCode }); await pause();
      };
      await js("splitFixture.terminalCloseChecks=[];splitFixture.terminalCloses=[];splitFixture.closeRequests=[];window.savedTerminal=document.querySelector('.terminal-xterm')");
      await closeTerminal(); await closeTerminal(); await pause();
      assert.deepEqual(await js("splitFixture.terminalCloseChecks"), ["session-1"], "重复关闭不能重复检查");
      assert.deepEqual(await js("splitFixture.closeRequests"), []);
      assert.deepEqual(await js("splitFixture.terminalCloses"), []);
      assert.equal(await count(), 2);
      assert.equal(await js("document.querySelector('.workbench-panel').classList.contains('is-closing')"), false);
      await js("splitFixture.resolveTerminalClose('busy')"); await until("document.querySelector('.terminal-close-dialog[open]')");
      await closeTerminal();
      assert.equal(await js("document.querySelectorAll('.terminal-close-dialog').length"), 1);
      const cancelSelector = ".terminal-close-dialog .modal-foot > .modal-btn:not(.modal-btn-danger)";
      const confirmSelector = ".terminal-close-dialog .modal-foot > .modal-btn-danger";
      const cancelFocused = () => js(`document.activeElement.matches(${JSON.stringify(cancelSelector)})`);
      assert.equal(await cancelFocused(), true);
      assert.equal(await js("document.querySelector('.terminal-close-dialog').getAttribute('role')"), "alertdialog");
      assert.equal(await js("document.querySelector('.terminal-close-dialog').querySelectorAll('button').length"), 2);
      win.webContents.sendInputEvent({ type: "mouseMove", x: 10, y: 100 });
      const dialogBackgrounds = [];
      for (const scheme of ["light", "dark"]) {
        await js(`document.documentElement.dataset.scheme=${JSON.stringify(scheme)}`);
        const style = await js(`(() => {
          const dialog = document.querySelector('.terminal-close-dialog.modal.modal-sm[open]');
          const style = getComputedStyle(dialog);
          return {
            width: dialog.getBoundingClientRect().width,
            radius: style.borderRadius, modalRadius: style.getPropertyValue('--modal-radius').trim(),
            shadow: style.boxShadow, scrim: getComputedStyle(dialog, '::backdrop').backgroundColor,
            background: style.backgroundColor,
            footerAlignment: getComputedStyle(dialog.querySelector('.modal-foot')).justifyContent,
            cancel: getComputedStyle(document.querySelector(${JSON.stringify(cancelSelector)})).backgroundColor,
            confirm: getComputedStyle(document.querySelector(${JSON.stringify(confirmSelector)})).backgroundColor
          };
        })()`);
        assert.equal(style.width, 420);
        assert.equal(style.radius, style.modalRadius);
        assert.notEqual(style.shadow, "none");
        assert.equal(style.scrim, "rgba(0, 0, 0, 0.35)");
        assert.equal(style.footerAlignment, "flex-end");
        assert.equal(style.cancel, "rgba(0, 0, 0, 0)");
        assert.notEqual(style.confirm, style.cancel);
        dialogBackgrounds.push(style.background);
      }
      assert.notEqual(dialogBackgrounds[0], dialogBackgrounds[1], "弹窗随深浅主题切换");
      if (process.env.VELA_TERMINAL_CLOSE_CAPTURE) {
        await js("splitFixture.setLocale('zh-TW');document.documentElement.dataset.replyFontCjk='serif'"); await pause();
        const rect = await js("(()=>{const r=document.querySelector('.terminal-close-dialog').getBoundingClientRect();return {x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()");
        writeFileSync(process.env.VELA_TERMINAL_CLOSE_CAPTURE, (await win.webContents.capturePage(rect)).toPNG());
        await js("splitFixture.setLocale('zh-CN');delete document.documentElement.dataset.replyFontCjk");
      }
      win.setSize(420, 700); await pause();
      assert.equal(await js(`(() => {
        const rect = document.querySelector('.terminal-close-dialog').getBoundingClientRect();
        return rect.left >= 20 && rect.right <= innerWidth - 20 && rect.width === innerWidth - 40;
      })()`), true, "窄窗口仍完整显示弹窗");
      win.setSize(1600, 1000); await pause();
      await press("Tab"); assert.equal(await js("document.activeElement.textContent"), "终止命令并关闭");
      await press("Tab"); assert.equal(await cancelFocused(), true, "焦点不能离开弹窗");
      await press("Enter"); await until("!document.querySelector('.terminal-close-dialog')");
      assert.equal(await js("document.activeElement.getAttribute('aria-label')"), "关闭 Terminal", "取消后恢复焦点");
      assert.equal(await js("window.savedTerminal.isConnected && document.querySelector('.terminal-xterm')===window.savedTerminal"), true);
      assert.deepEqual(await names(), ["A", "Terminal"]);
      assert.deepEqual(await js("splitFixture.terminalCloses"), []);
      await prompt(); await press("Escape"); await until("!document.querySelector('.terminal-close-dialog')");
      assert.deepEqual(await js("splitFixture.terminalCloses"), []);
      await closeTerminal(); await js("splitFixture.rejectTerminalClose()"); await pause();
      assert.deepEqual(await names(), ["A", "Terminal"], "检查失败不能关闭命令");
      assert.equal(await js("Boolean(document.querySelector('.terminal-close-dialog'))"), false);
      await closeTerminal(); await js("splitFixture.resolveTerminalClose('unavailable')"); await pause();
      assert.deepEqual(await names(), ["A", "Terminal"]);
      await prompt(); await click(confirmSelector);
      await until("splitFixture.terminalCloses.length===1");
      assert.deepEqual(await names(), ["A"]); assert.equal(await count(), 1);
      assert.deepEqual(await js("splitFixture.closeRequests"), ["terminal-1"]);
      assert.deepEqual(await js("splitFixture.terminalCloses"), ["session-1"]);
      // Last-tab animation starts only after explicit approval.
      await reset("terminal-only"); await js("splitFixture.terminalCloses=[];splitFixture.closeRequests=[]");
      await prompt(); await pause();
      assert.equal(await js("document.querySelector('.workbench-panel').classList.contains('is-closing')"), false);
      await click(cancelSelector); await pause();
      assert.deepEqual(await js("splitFixture.terminalCloses"), []);
      await prompt(); await click(confirmSelector);
      await until("!document.querySelector('.workbench-panel')");
      assert.deepEqual(await js("splitFixture.terminalCloses"), ["session-1"]);
      // Idle/exited terminals close without a prompt.
      await reset("terminal-only"); await js("splitFixture.terminalCloses=[]");
      await closeTerminal(); await js("splitFixture.resolveTerminalClose('idle')");
      await until("!document.querySelector('.workbench-panel')");
      assert.deepEqual(await js("splitFixture.terminalCloses"), ["session-1"]);
      await checkLayoutControls(1);
      assert.equal(await js("document.querySelector('.panel-layout-actions > button').getAttribute('aria-expanded')"), 'false');
      await click('.workbench-expand');
      await until("document.querySelectorAll('.workbench-tab').length===1");
      await checkLayoutControls(1);
      assert.equal(await js("document.querySelector('.panel-layout-actions > button').getAttribute('aria-expanded')"), 'true');
      // Late inspection results and open prompts cannot leak across workspace scopes.
      await reset("terminal-only"); await closeTerminal(); await reset("terminal-only");
      await js("splitFixture.terminalCloses=[];splitFixture.closeRequests=[];splitFixture.resolveTerminalClose('busy')"); await pause();
      assert.deepEqual(await names(), ["Terminal"]);
      assert.equal(await js("Boolean(document.querySelector('.terminal-close-dialog'))"), false);
      await prompt(); await reset("terminal-only"); await pause();
      assert.equal(await js("Boolean(document.querySelector('.terminal-close-dialog'))"), false);
      console.log("PASS In-app terminal close dialog: shared modal styling in both themes, narrow layout, cancel by default, Enter/Escape, focus cycling/restoration, cancellation preserving process and DOM, confirmed close, direct idle close, and stale-request isolation");
      await reset();
      await js("document.documentElement.style.setProperty('--sidebar-right-width','340px'); splitFixture.setContext(true)");
      await new Promise(done => setTimeout(done, 350));
      await checkLayoutControls(2);
      const contextFrames = async open => js(`new Promise(resolve => {
        const frames = [], start = performance.now(); splitFixture.setContext(${open});
        const sample = () => {
          const sidebar = document.querySelector('.sidebar-right'), bounds = sidebar.getBoundingClientRect();
          const panel = document.querySelector('.workbench-panel').getBoundingClientRect();
          const overlapRight = Math.min(bounds.right, panel.right);
          const overlap = !sidebar.inert && overlapRight - bounds.left > 2;
          const sidebarOnTop = !overlap || [100, 400].every(y => document.elementFromPoint((bounds.left + overlapRight) / 2, bounds.top + y)?.closest('.sidebar-right'));
          frames.push({ shell: bounds.width, overlap, sidebarOnTop,
            widths: ['.sidebar-right-header','.sidebar-right-scroll','.sidebar-right > .context-usage'].map(s => document.querySelector(s).getBoundingClientRect().width) });
          if (performance.now() - start > 350) resolve(frames); else requestAnimationFrame(sample);
        }; requestAnimationFrame(sample);
      })`);
      for (const open of [false, true]) {
        const frames = await contextFrames(open);
        assert.ok(frames.every(frame => frame.widths.every((width, i) => Math.abs(width - [340, 340, 308][i]) < 1)), '右侧信息内容在收起和展开期间保持最终宽度');
        assert.ok(frames.some(frame => frame.shell > 2 && frame.shell < 338), '信息栏外层保留收展动画');
        assert.ok(frames.every(frame => frame.sidebarOnTop), '信息栏展开途中始终位于工作面板正文之上');
        await checkLayoutControls(2);
      }
      // Real drag resizing remains responsive after separating content and shell widths.
      await pointerDrag('.sidebar-right > .sidebar-resize-handle', -40);
      const resizedContextWidth = await js("document.querySelector('.sidebar-right').getBoundingClientRect().width");
      assert.ok(resizedContextWidth > 370);
      assert.ok(await js("Math.abs(document.querySelector('.sidebar-right-scroll').getBoundingClientRect().width-document.querySelector('.sidebar-right').getBoundingClientRect().width)<1"));
      for (const [width, floating] of [[980, false], [980, true], [1600, false]]) {
        win.setSize(width, 1000);
        await js(`document.querySelector('.vela-window').classList.toggle('layout-floating', ${floating})`);
        await new Promise(done => setTimeout(done, 350));
        await contextFrames(false);
        const frames = await contextFrames(true);
        assert.ok(frames.every(frame => Math.abs(frame.widths[1] - resizedContextWidth) < 1), '窄窗口浮层和并排布局均保留信息内容宽度');
        assert.ok(frames.every(frame => frame.sidebarOnTop), '窄窗口和普通窗口的信息栏均覆盖重叠的工作面板');
        await until("Math.abs(document.querySelector('.workbench-canvas').getBoundingClientRect().width-document.querySelector('.workbench-panel').getBoundingClientRect().width)<1");
        await checkLayoutControls(2);
      }
      // Exercise the full workbench layer, including handles and hosted browser guests,
      // against the translucent sidebar while leaving popovers above both.
      const overlapLayers = await js(`(() => {
        const sidebar = document.querySelector('.sidebar-right'), r = sidebar.getBoundingClientRect();
        const probes = [20, 26, 30].map(zIndex => {
          const probe = document.createElement('div');
          Object.assign(probe.style, { position: 'fixed', left: r.left + 30 + 'px', top: r.top + 400 + 'px', width: '40px', height: '40px', zIndex: String(zIndex) });
          document.querySelector('.main-stage-pane').append(probe);
          const top = document.elementFromPoint(r.left + 50, r.top + 420);
          const result = { sidebarOnTop: !!top?.closest('.sidebar-right'), probeOnTop: top === probe };
          probe.remove(); return result;
        }); return probes;
      })()`);
      assert.deepEqual(overlapLayers, [
        { sidebarOnTop: true, probeOnTop: false },
        { sidebarOnTop: true, probeOnTop: false },
        { sidebarOnTop: false, probeOnTop: true },
      ], '信息栏覆盖网页和分隔条，同时允许弹层正常显示');
      const clickLayoutToggle = async () => {
        const point = await js("(()=>{const r=document.querySelector('.panel-layout-actions > button').getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}})()");
        win.webContents.sendInputEvent({ type: 'mouseMove', ...point });
        win.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
        win.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
      };
      await clickLayoutToggle();
      await until("getComputedStyle(document.querySelector('.workbench-panel')).display==='none'");
      await checkLayoutControls(2);
      assert.equal(await js("document.activeElement===document.querySelector('.workbench-expand')"), true, '收起后焦点留在同一个固定按钮');
      await clickLayoutToggle(); await new Promise(done => setTimeout(done, 350));
      await checkLayoutControls(2);
      assert.equal(await js("document.querySelector('.panel-layout-actions > button').getAttribute('aria-expanded')"), 'true');
      if (process.env.VELA_WORKBENCH_SPLIT_CAPTURE) writeFileSync(`${process.env.VELA_WORKBENCH_SPLIT_CAPTURE}-context.png`, (await win.webContents.capturePage()).toPNG());
      console.log("PASS Info panel expands/collapses without reordering, preserves manual width, and supports narrow overlay and side-by-side layouts");
      assert.deepEqual(errors, []); console.log("PASS No console errors"); app.exit(0);
    } catch (error) { console.error(error); console.error(errors.join("\n")); app.exit(1); }
  });
}

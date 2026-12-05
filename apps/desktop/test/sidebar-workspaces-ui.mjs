/** Focused workspace folder and overflow checks: node apps/desktop/test/sidebar-workspaces-ui.mjs */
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
if (!process.versions.electron) {
  const temporary = mkdtempSync(join(tmpdir(), "vela-sidebar-workspaces-"));
  try {
    const { build } = await import("esbuild");
    await build({
      stdin: { contents: `
        import React, { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { Sidebar } from './apps/desktop/src/renderer/components/Sidebar';
        import { AppLocaleProvider, setActiveLocale } from './apps/desktop/src/renderer/locale';
        localStorage.setItem('vela.sidebarView', JSON.stringify('workspaces'));
        const now = Date.now();
        const titles = ['Respond to greeting', '增加变更分类筛选', '统一界面设计', '构思 Vela 新功能', '发布 Vela 1.2.6', '检查历史记录', '优化工作区'];
        const conversations = titles.map((title, index) => ({id: 'a' + index, title, cwd: '/projects/VelaHarness', updatedAt: now - index, archivedAt: null, status: 'ready'}));
        conversations.push(...Array.from({length: 6}, (_, index) => ({id: 'b' + index, title: '项目笔记 ' + index, cwd: '/projects/Notes', updatedAt: now - 100 - index, archivedAt: null, status: 'ready'})));
        const root = createRoot(document.getElementById('root'));
        function Fixture({locale}) {
          const [items, setItems] = useState(conversations);
          const [active, setActive] = useState('a0');
          window.selectChat = setActive;
          window.setChats = setItems;
          return <AppLocaleProvider locale={locale}><div className="vela-window platform-darwin right-collapsed" style={{height:'100vh'}}>
            <Sidebar collapsed={false} platform="darwin" resize={{widths:{left:248,right:300,workbench:500},startResize(){},nudge(){},reset(){}}}
              conversations={items} activeConversationId={active} settingsOpen={false} settingsLabel="设置"
              workspaces={[{path:'/projects/VelaHarness',name:'VelaHarness',lastUsedAt:now,folders:['/projects/shared-lib']}]} onEditWorkspace={cwd=>{window.edited=cwd;}}
              onOpenSettings={()=>{}} onNewChat={()=>{}} onSwitchConversation={setActive}
              onArchiveConversation={id=>setItems(items=>items.map(item=>item.id===id?{...item,archivedAt:now}:item))}
              onOpenPrInbox={()=>{}} prInboxOpen={false} onOpenAgentInbox={()=>{}} agentInboxOpen={false} agentInboxBadge={0}
              onOpenRecipes={()=>{}} recipesOpen={false} onOpenScheduledTasks={()=>{}} scheduledTasksOpen={false}/>
          </div></AppLocaleProvider>;
        }
        window.renderLocale = locale => {setActiveLocale(locale); root.render(<Fixture locale={locale}/>);};
        window.renderLocale('zh-CN');
      `, resolveDir: resolve(here, "../../.."), loader: "tsx" },
      bundle: true, platform: "browser", format: "iife", jsx: "automatic",
      outfile: join(temporary, "ui.js"), loader: { ".svg": "dataurl" },
      define: { "process.env.NODE_ENV": '"development"', "import.meta.env.DEV": "false" },
    });
    writeFileSync(join(temporary, "index.html"), '<!doctype html><html data-scheme="light"><head><meta charset="utf-8"><style>' +
      readStyles(join(here, "../src/renderer/styles.css")) +
      '</style></head><body><div id="root"></div><script src="ui.js"></script></body></html>');
    const env = { ...process.env, VELA_SIDEBAR_TEMP: temporary };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require("electron"), [fileURLToPath(import.meta.url)], { env, stdio: "inherit" });
    const timer = setTimeout(() => child.kill("SIGKILL"), 45000);
    try {
      const code = await new Promise((done, reject) => { child.once("error", reject); child.once("exit", done); });
      assert.equal(code, 0, "Sidebar workspace interaction checks failed");
    } finally { clearTimeout(timer); }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
} else {
  const { app, BrowserWindow } = await import("electron");
  app.setPath("userData", join(process.env.VELA_SIDEBAR_TEMP, "profile"));
  void app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 800, height: 820, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  try {
    win.webContents.debugger.attach("1.3");
    const reducedMotion = value => win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value }],
    });
    await win.loadFile(join(process.env.VELA_SIDEBAR_TEMP, "index.html"));
    await reducedMotion("no-preference");
    const evaluate = code => win.webContents.executeJavaScript(code);
    const until = async code => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (await evaluate(code)) return;
        await new Promise(done => setTimeout(done, 20));
      }
      throw new Error(`Timed out: ${code}`);
    };
    const group = "document.querySelector('.session-group')";
    const rows = `${group}.querySelectorAll('.subchat-row:not([inert] .subchat-row)')`;
    const more = `${group}.querySelector('.session-group-show-more')`;
    await until(`${rows}.length === 5`);
    assert.equal(await evaluate(`${more}.textContent`), "展开显示");
    assert.equal(await evaluate(`${group}.querySelectorAll('.session-group-folder svg').length`), 1);
    const titleRow = `${rows}[2]`;
    const title = `${titleRow}.querySelector('.subchat-title')`;
    const mask = `getComputedStyle(${title}.firstElementChild).maskImage`;
    await evaluate(`${titleRow}.style.width = '64px'`);
    await until(`${title}.scrollWidth > ${title}.clientWidth && ${mask}.includes('linear-gradient')`);
    assert.equal(await evaluate(`getComputedStyle(${title}).textOverflow`), 'clip');
    assert.equal(await evaluate(`${titleRow}.querySelector('.subchat-item').title`), '统一界面设计');
    // The action buttons narrow this otherwise fitting title on hover.
    await evaluate(`${titleRow}.style.width = '120px'`);
    const pointOnTitle = await evaluate(`(() => { const r = ${title}.getBoundingClientRect(); return { x: r.left + 4, y: r.top + r.height / 2 }; })()`);
    const movePointer = point => win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    const text = `${title}.firstElementChild`;
    const scrolling = `getComputedStyle(${text}).animationName === 'subchat-title-scroll'`;
    await movePointer(pointOnTitle);
    await until(`${title}.matches(':hover') && ${title}.scrollWidth > ${title}.clientWidth`);
    await until(scrolling);
    assert.equal(await evaluate(`${group}.querySelector('.subchat-item.active').title`), 'Respond to greeting', 'Hover preserves the selected chat');
    await until(`${text}.getBoundingClientRect().left < ${title}.getBoundingClientRect().left - 1`);
    const viewportMask = `getComputedStyle(${title}).maskImage`;
    assert.match(await evaluate(viewportMask), /to right, rgba\(0, 0, 0, 0\).+rgba\(0, 0, 0, 0\)\)$/, 'Both viewport edges fade while the text moves');
    await until(`Math.abs(${text}.getBoundingClientRect().right - ${title}.getBoundingClientRect().right) < 1`);
    const renameTitle = value => evaluate(`window.setChats(items => items.map(item => item.id === 'a2' ? { ...item, title: ${JSON.stringify(value)} } : item))`);
    for (const value of ['统一界面设计', '统一界面设计'.repeat(6)]) {
      await renameTitle(value);
      await until(`${text}.textContent === ${JSON.stringify(value)}`);
      const displacement = await evaluate(`(async () => {
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const label = ${text}, animation = label.getAnimations()[0];
        animation.pause();
        const timing = animation.effect.getTiming();
        animation.currentTime = timing.delay + timing.duration / 2 - 50;
        const start = label.getBoundingClientRect().left;
        animation.currentTime += 100;
        const delta = start - label.getBoundingClientRect().left;
        animation.play();
        return delta;
      })()`);
      assert.ok(Math.abs(displacement - 4) < 0.1, `Expected 4px in 100ms for ${value}, got ${displacement}`);
    }
    await renameTitle('统一界面设计');
    await evaluate(`${titleRow}.querySelector('.subchat-item').click()`);
    await until(`${titleRow}.querySelector('.subchat-item.active') && ${scrolling}`);
    await reducedMotion('reduce');
    await until(`!(${scrolling}) && ${mask}.includes('linear-gradient')`);
    await reducedMotion('no-preference');
    await until(scrolling);
    await movePointer({ x: 700, y: 20 });
    await until(`getComputedStyle(${text}).transform === 'none' && !(${scrolling})`);
    await evaluate(`${titleRow}.style.removeProperty('width')`);
    await movePointer(pointOnTitle);
    await until(`${title}.matches(':hover') && ${title}.scrollWidth === ${title}.clientWidth`);
    assert.equal(await evaluate(scrolling), false, 'Fitting title stays still');
    assert.equal(await evaluate(viewportMask), 'none', 'Fitting title has no edge fades');
    await movePointer({ x: 700, y: 20 });
    await evaluate("window.selectChat('a0')");
    await until(`${title}.scrollWidth === ${title}.clientWidth && ${mask} === 'none'`);
    assert.equal(await evaluate(`document.getElementById(${more}.getAttribute('aria-controls')).contains(${rows}[0])`), true);
    await evaluate(`${more}.focus()`);
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Space" });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Space" });
    await until(`${rows}.length === 7`);
    assert.equal(await evaluate(`${more}.textContent`), "收起");
    assert.equal(await evaluate("document.querySelectorAll('.session-group')[1].querySelectorAll('.subchat-item').length"), 5, "Expanding one workspace leaves others capped");
    await evaluate("window.selectChat('a6')");
    await until(`${group}.querySelector('.subchat-item.active')?.textContent === '优化工作区'`);
    await evaluate(`${more}.click()`);
    await until(`${rows}.length === 5 && ${group}.querySelectorAll('.is-closing').length === 0`);
    assert.equal(await evaluate(`${group}.querySelector('.subchat-item.active')?.textContent`), "优化工作区", "Older selected chat stays visible after shrinking");
    await evaluate(`${more}.click()`);
    await until(`${rows}.length === 7`);
    await evaluate(`${group}.querySelector('.session-group-header').click()`);
    await until(`${group}.querySelector('.session-group-header').getAttribute('aria-expanded') === 'false'`);
    assert.equal(await evaluate(`${rows}.length`), 0, "Closing content is immediately inert");
    await until(`${group}.querySelector('.session-group-content').getBoundingClientRect().height === 0`);
    const closedIcon = await evaluate(`${group}.querySelector('.session-group-folder').innerHTML`);
    await evaluate(`${group}.querySelector('.session-group-header').click()`);
    await until(`${rows}.length === 5`);
    assert.notEqual(await evaluate(`${group}.querySelector('.session-group-folder').innerHTML`), closedIcon, "Folder reflects group expansion");
    assert.equal(await evaluate(`${more}.getAttribute('aria-expanded')`), 'false', "Reopening a workspace resets show more");
    assert.equal(await evaluate(`${more}.textContent`), "展开显示");
    assert.equal(await evaluate(`${group}.querySelector('.subchat-item.active')?.textContent`), "优化工作区", "Reset keeps the selected older chat visible");
    for (const [locale, label] of [['en', 'Show more'], ['zh-TW', '展開顯示'], ['ja', 'もっと見る'], ['ko', '더 보기'], ['zh-CN', '展开显示']]) {
      await evaluate(`window.renderLocale(${JSON.stringify(locale)})`);
      await until(`${more}.textContent === ${JSON.stringify(label)}`);
    }
    await evaluate("window.selectChat('a0')");
    await until(`${group}.querySelector('.subchat-item.active')?.textContent === 'Respond to greeting'`);
    await evaluate("document.querySelectorAll('.session-group')[1].querySelector('.session-group-header').click()");
    await until("document.querySelectorAll('.session-group')[1].classList.contains('collapsed')");
    await until("document.querySelectorAll('.session-group .is-closing').length === 0");
    await evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))");
    assert.equal(await evaluate(`${group}.querySelector('.subchat-item.active')?.textContent`), "Respond to greeting");
    // Inspect real animation frames, including both directions and interrupted transitions.
    const content = `${group}.querySelector('.session-group-content')`;
    const settle = () => evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))");
    const sampleHeightTransition = async (target, trigger, expanding) => {
      const before = await evaluate(`${target}.getBoundingClientRect().height`);
      await evaluate(trigger);
      await until(`${target}.getAnimations().some(animation => animation.transitionProperty === 'grid-template-rows')`);
      const frames = await evaluate(`(() => {
        const node = ${target};
        const animation = node.getAnimations().find(animation => animation.transitionProperty === 'grid-template-rows');
        animation.pause();
        const duration = animation.effect.getTiming().duration;
        animation.currentTime = duration * 0.5;
        const middle = node.getBoundingClientRect().height;
        animation.currentTime = duration;
        const after = node.getBoundingClientRect().height;
        animation.finish();
        return {middle, after};
      })()`);
      assert.ok(expanding ? before < frames.middle && frames.middle < frames.after : before > frames.middle && frames.middle > frames.after,
        `Continuous ${expanding ? 'expansion' : 'collapse'}: ${JSON.stringify({before, ...frames})}`);
      await settle();
    };
    await sampleHeightTransition(content, `${group}.querySelector('.session-group-header').click()`, false);
    await sampleHeightTransition(content, `${group}.querySelector('.session-group-header').click()`, true);
    // Overflow rows must grow into place rather than reserving their full height immediately.
    await evaluate(`${more}.click()`);
    await until(`${group}.querySelector('.workspace-chat-list > [data-motion-key="a5"]')?.getAnimations().some(animation => animation.transitionProperty === 'grid-template-rows')`);
    const entryFrames = await evaluate(`(() => {
      const row = ${group}.querySelector('.workspace-chat-list > [data-motion-key="a5"]');
      const animation = row.getAnimations().find(animation => animation.transitionProperty === 'grid-template-rows');
      if (!animation) return null;
      animation.pause();
      const duration = animation.effect.getTiming().duration;
      animation.currentTime = 0;
      const start = row.getBoundingClientRect().height;
      animation.currentTime = duration * 0.5;
      const middle = row.getBoundingClientRect().height;
      animation.currentTime = duration;
      const end = row.getBoundingClientRect().height;
      animation.finish();
      return {start, middle, end};
    })()`);
    assert.ok(entryFrames && entryFrames.start < entryFrames.middle && entryFrames.middle < entryFrames.end,
      `Overflow expansion has intermediate heights: ${JSON.stringify(entryFrames)}`);
    await evaluate(`${more}.click()`);
    await until(`${rows}.length === 5 && ${group}.querySelectorAll('.is-closing').length === 0`);
    await evaluate(`(async () => {
      const header = ${group}.querySelector('.session-group-header');
      header.click();
      await new Promise(done => requestAnimationFrame(done));
      header.click();
    })()`);
    await until(`${content}.getAnimations().length === 0 && ${content}.getBoundingClientRect().height > 0`);
    assert.equal(await evaluate(`${rows}.length`), 5, "Rapid close/reopen preserves accessible chats");
    await reducedMotion("reduce");
    await until("matchMedia('(prefers-reduced-motion: reduce)').matches");
    await evaluate(`${group}.querySelector('.session-group-header').click()`);
    await until(`${content}.getBoundingClientRect().height === 0`);
    assert.equal(await evaluate(`${content}.getAnimations().length`), 0);
    await evaluate(`${group}.querySelector('.session-group-header').click()`);
    await until(`${content}.getBoundingClientRect().height > 0`);
    assert.equal(await evaluate(`${content}.getAnimations().length`), 0);
    await evaluate(`${more}.click()`);
    await until(`${rows}.length === 7`);
    assert.equal(await evaluate(`${group}.querySelector('.workspace-chat-list > .is-entering').getAnimations().length`), 0);
    await evaluate(`${more}.click()`);
    await until(`${rows}.length === 5 && ${group}.querySelectorAll('.is-closing').length === 0`);
    await reducedMotion("no-preference");
    await settle();
    const screenshot = process.env.VELA_SIDEBAR_SCREENSHOT;
    if (screenshot) writeFileSync(screenshot, (await win.webContents.capturePage()).toPNG());
    // Workspace hover card and pinning.
    const rowCenter = async index => evaluate(`(() => { const r = document.querySelectorAll('.session-group-header')[${index}].getBoundingClientRect(); return {x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), right: r.right}; })()`);
    const hoverRow = async index => {
      const point = await rowCenter(index);
      win.webContents.sendInputEvent({ type: "mouseMove", x: point.x, y: point.y });
      return point;
    };
    const card = "document.querySelector('.workspace-hover-card')";
    const point = await hoverRow(0);
    await until(`${card}?.matches(':popover-open')`);
    assert.ok(await evaluate(`${card}.getBoundingClientRect().left >= ${point.right}`), "Card opens to the right of the row");
    const cardText = await evaluate(`${card}.textContent`);
    assert.ok(cardText.includes("7 次聊天") && cardText.includes("/projects/VelaHarness") && cardText.includes("/projects/shared-lib"), cardText);
    const cardScreenshot = process.env.VELA_SIDEBAR_CARD_SCREENSHOT;
    if (cardScreenshot) await new Promise(done => setTimeout(done, 300));
    if (cardScreenshot) writeFileSync(cardScreenshot, (await win.webContents.capturePage()).toPNG());
    win.webContents.sendInputEvent({ type: "mouseMove", x: 700, y: 700 });
    await until(`!${card}`);
    await hoverRow(0);
    await until(`${card}`);
    await evaluate(`${card}.querySelector('.workspace-hover-card-edit').click()`);
    assert.equal(await evaluate("window.edited"), "/projects/VelaHarness");
    await until(`!${card}`);
    // Pinning moves the workspace into the Pinned section and persists.
    await hoverRow(1);
    await until(`${card}?.textContent.includes('6 次聊天')`);
    await evaluate(`${card}.querySelector('.workspace-hover-card-pin').click()`);
    await until("document.querySelectorAll('.sidebar-pinned-workspaces .session-group').length === 1");
    assert.equal(await evaluate("document.querySelector('.sidebar-pinned-workspaces .session-group-name').textContent"), "Notes");
    assert.equal(await evaluate("document.querySelector('.sidebar-pinned-workspaces .sidebar-section-toggle').textContent"), "置顶");
    assert.equal(await evaluate("localStorage.getItem('vela.pinnedWorkspaces')"), JSON.stringify({ '/projects/Notes': true }));
    assert.equal(await evaluate("document.querySelector('.sidebar-workspaces-title').textContent"), "工作区");
    await until("document.querySelectorAll('.session-group').length === 2");
    await evaluate("document.querySelector('.sidebar-pinned-workspaces .sidebar-section-toggle').click()");
    const pinnedContent = "document.querySelector('.sidebar-pinned-workspaces > .session-group-content')";
    await until(`${pinnedContent}.inert && ${pinnedContent}.getBoundingClientRect().height === 0`);
    await evaluate("document.querySelector('.sidebar-pinned-workspaces .sidebar-section-toggle').click()");
    await until(`!${pinnedContent}.inert && ${pinnedContent}.getBoundingClientRect().height > 0 && !${pinnedContent}.getAnimations({subtree: true}).some(a => a.timeline === document.timeline)`);
    // The pointer last rested on the unmounted card; a fresh hover must still open the next one.
    await hoverRow(0);
    await until(`${card}?.querySelector('.workspace-hover-card-pin[aria-pressed="true"]')`);
    await evaluate(`${card}.querySelector('.workspace-hover-card-pin').click()`);
    await until("!document.querySelector('.sidebar-pinned-workspaces') && !document.querySelector('.sidebar-workspaces-title')");
    win.webContents.sendInputEvent({ type: "mouseMove", x: 700, y: 700 });
    await until(`!${card}`);
    const header = `${group}.querySelector('.session-group-header')`;
    const visibleIds = `[...${rows}].map(row => row.closest('[data-motion-key]').dataset.motionKey).join(',')`;
    const setStatuses = statuses => evaluate(`window.setChats(items => items.map(item => ({ ...item, status: (${JSON.stringify(statuses)})[item.id] ?? 'ready' })))`);
    await setStatuses({ a1: 'starting', a2: 'streaming', a3: 'streaming', a4: 'streaming', a5: 'streaming', a6: 'streaming' });
    await evaluate(`${header}.click()`);
    await until(`${header}.getAttribute('aria-expanded') === 'false' && ${visibleIds} === 'a1,a2,a3,a4,a5,a6'`);
    assert.equal(await evaluate(`!${more} && !${content}.hasAttribute('aria-hidden') && ${content}.getBoundingClientRect().height > 0`), true, 'Only running chats remain visible, even beyond the five-chat limit');
    const lastChat = `${rows}[5].querySelector('.subchat-item')`;
    await evaluate(`${lastChat}.focus(); ${lastChat}.click()`);
    await until(`${lastChat} === document.activeElement && ${lastChat}.getAttribute('aria-current') === 'page'`);
    await setStatuses({ a1: 'streaming', a6: 'error' });
    await until(`${visibleIds} === 'a1'`);
    await setStatuses({});
    await until(`${rows}.length === 0 && ${content}.inert && ${content}.getBoundingClientRect().height === 0`);
    await setStatuses({ a5: 'starting' });
    await until(`${visibleIds} === 'a5' && ${header}.getAttribute('aria-expanded') === 'false'`);
    await evaluate(`${header}.click()`);
    await until(`${rows}.length === 5 && ${more}.getAttribute('aria-expanded') === 'false'`);
    // Boundary and live updates: the control disappears as the group drops to five.
    await evaluate("window.setChats(items => items.filter(item => !['a5','a6'].includes(item.id)))");
    await until(`${rows}.length === 5 && !${more}`);
    await evaluate("window.setChats(items => items.filter(item => item.id === 'a0' || item.cwd !== '/projects/VelaHarness'))");
    await until(`${rows}.length === 1`);
    await evaluate("window.setChats([])");
    await until("document.querySelectorAll('.session-group').length === 0 && document.querySelector('.sidebar-empty-hint')");
    await reducedMotion('reduce');
    const chat = (name, createdAt, updatedAt) => ({ id: name, title: name, cwd: `/order/${name}`, createdAt, updatedAt, archivedAt: null, status: 'ready' });
    const atlas = chat('Atlas', 10, 90), birch = chat('Birch', 20, 30), cedar = chat('Cedar', 40, 50);
    const loadChats = items => evaluate(`window.setChats(${JSON.stringify(items)})`);
    const workspaceOrder = `[...document.querySelectorAll('[data-workspace-cwd]')].filter(row => !row.closest('[inert]')).map(row => row.querySelector('.session-group-name').textContent).join(',')`;
    const expectOrder = names => until(`${workspaceOrder} === ${JSON.stringify(names)}`);
    const workspaceRow = name => `document.querySelector('[data-workspace-cwd="/order/${name}"]')`;
    const workspaceHeader = name => `${workspaceRow(name)}.querySelector('.session-group-header')`;
    const pointAt = (element, fraction = 0.5) => evaluate(`(() => { const rect = ${element}.getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height * ${fraction} }; })()`);
    const mouse = (type, position) => win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', {
      type, ...position, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
    });
    const key = (key, code, modifiers = 0) => win.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key, code, modifiers });
    const workspaceDragUI = '[data-workspace-dragging], [data-workspace-drop], [data-workspace-destination]';
    const startWorkspaceDrag = async source => {
      const start = await pointAt(`${workspaceHeader(source)}.querySelector('.session-group-name')`);
      await movePointer(start);
      await mouse('mousePressed', start);
      await mouse('mouseMoved', { ...start, x: start.x + 8 });
      await until(`${workspaceRow(source)}.hasAttribute('data-workspace-dragging')`);
      await settle();
    };
    const finishWorkspaceDrag = async (source, release) => {
      await mouse('mouseReleased', release);
      await until(`!document.querySelector('${workspaceDragUI}')`);
      assert.equal(await evaluate(`${workspaceHeader(source)}.ariaExpanded`), 'true', 'Dragging must not fold the source');
    };
    const drag = async (source, destination, placement, cancel) => {
      const before = await evaluate(workspaceOrder);
      const target = workspaceRow(destination);
      const sameSection = await evaluate(`${workspaceRow(source)}.dataset.workspaceSection === ${target}.dataset.workspaceSection`);
      await startWorkspaceDrag(source);
      const end = await pointAt(workspaceHeader(destination), placement === 'after' ? 0.75 : 0.25);
      await mouse('mouseMoved', end);
      const marker = `${target}.querySelector('[data-workspace-drop]')`;
      await until(`${marker}?.dataset.workspaceDrop === ${JSON.stringify(placement)}`);
      let release = end;
      if (placement === 'after') {
        assert.ok(await evaluate(`${marker}.getBoundingClientRect().top >= ${target}.querySelector('.session-group-content').getBoundingClientRect().bottom`),
          'The insertion line sits below the entire workspace, including its visible chats');
        if (sameSection && process.env.VELA_SIDEBAR_DROP_SCREENSHOT && await evaluate(`${target}.dataset.workspaceSection === 'pinned'`)) {
          writeFileSync(process.env.VELA_SIDEBAR_DROP_SCREENSHOT, (await win.webContents.capturePage()).toPNG());
        }
        if (sameSection) {
          release = await pointAt(marker);
          await mouse('mouseMoved', release);
          await until(`${marker}?.dataset.workspaceDrop === 'after'`);
        }
      } else {
        assert.equal(await evaluate(`${marker}.getBoundingClientRect().top === ${target}.getBoundingClientRect().top`), true);
      }
      assert.equal(await evaluate(workspaceOrder), before);
      if (cancel === 'escape') {
        await key('Escape', 'Escape');
        await until(`!document.querySelector('${workspaceDragUI}')`);
      } else if (cancel === 'outside') {
        release = { x: 700, y: 700 };
        await mouse('mouseMoved', release);
        await until("!document.querySelector('[data-workspace-drop], [data-workspace-destination]')");
      }
      await finishWorkspaceDrag(source, release);
    };
    await loadChats([atlas, birch]);
    await expectOrder('Birch,Atlas');
    await evaluate(`window.selectChat('Atlas'); window.setChats(items => items.map(item => item.id === 'Atlas' ? {...item, updatedAt: 100} : item))`);
    await expectOrder('Birch,Atlas');
    await loadChats([atlas, birch, cedar]);
    await expectOrder('Cedar,Birch,Atlas');
    await drag('Cedar', 'Atlas', 'after');
    await expectOrder('Birch,Atlas,Cedar');
    await evaluate(`${workspaceHeader('Atlas')}.click()`);
    await until(`${workspaceRow('Atlas')}.querySelector('.session-group-content').getBoundingClientRect().height === 0`);
    await drag('Birch', 'Atlas', 'after', 'escape');
    await evaluate(`${workspaceHeader('Atlas')}.click()`);
    await drag('Atlas', 'Birch', 'before');
    await expectOrder('Atlas,Birch,Cedar');
    await drag('Cedar', 'Atlas', 'before', 'escape');
    await expectOrder('Atlas,Birch,Cedar');

    await win.loadFile(join(process.env.VELA_SIDEBAR_TEMP, 'index.html'));
    await until(`typeof window.setChats === 'function' && document.querySelector('.session-group-row')`);
    await loadChats([cedar, { ...birch, updatedAt: 200 }, atlas]);
    await expectOrder('Atlas,Birch,Cedar');
    const dogwood = chat('Dogwood', 250, 250);
    await loadChats([atlas, birch, cedar, dogwood]);
    await expectOrder('Dogwood,Atlas,Birch,Cedar');
    const nextChat = { ...cedar, id: 'cedar-next', title: 'Follow-up', createdAt: 300, updatedAt: 300 };
    await loadChats([atlas, birch, cedar, dogwood, nextChat]);
    await until(`${workspaceRow('Cedar')}.closest('.session-group').querySelector('.subchat-title').textContent === 'Follow-up'`);
    await expectOrder('Dogwood,Atlas,Birch,Cedar');

    const pin = async name => {
      await movePointer(await pointAt(workspaceHeader(name)));
      const button = `${workspaceRow(name)}.querySelector('.workspace-hover-card-pin')`;
      await until(button);
      await evaluate(`${button}.click()`);
      await until(`${workspaceRow(name)}.dataset.workspaceSection === 'pinned'`);
    };
    await pin('Cedar');
    await expectOrder('Cedar,Dogwood,Atlas,Birch');
    await drag('Birch', 'Cedar', 'before');
    await until(`${workspaceRow('Birch')}.dataset.workspaceSection === 'pinned'`);
    await expectOrder('Birch,Cedar,Dogwood,Atlas');
    await drag('Birch', 'Cedar', 'after');
    await expectOrder('Cedar,Birch,Dogwood,Atlas');
    await evaluate(`${workspaceHeader('Birch')}.focus()`);
    await key('ArrowUp', 'ArrowUp', 8);
    await expectOrder('Birch,Cedar,Dogwood,Atlas');
    const moveDown = `${workspaceRow('Birch')}.querySelector('[data-workspace-move="down"]')`;
    await until(moveDown);
    const buttonPoint = await pointAt(moveDown);
    await movePointer(buttonPoint);
    await mouse('mousePressed', buttonPoint);
    await mouse('mouseReleased', buttonPoint);
    await expectOrder('Cedar,Birch,Dogwood,Atlas');
    console.log('Passed sidebar workspace checks: folders, overflow, focus, live updates, locales, motion, hover cards, pinning, creation order, drag and keyboard reordering, cancellation, reload persistence.');

    await evaluate('localStorage.clear()');
    const reloadSectionFixture = async (items = [atlas, birch, cedar, dogwood]) => {
      await win.loadFile(join(process.env.VELA_SIDEBAR_TEMP, 'index.html'));
      await until(`typeof window.setChats === 'function' && document.querySelector('.session-group-row')`);
      await loadChats(items);
      await until(workspaceRow(items.at(-1).id));
    };
    await reloadSectionFixture();
    const sectionSelector = 'section[data-sidebar-section]';
    const section = label => `document.querySelector(${JSON.stringify(sectionSelector +
      (label === 'pinned' || label === 'other' ? `[data-sidebar-section="${label}"]` : `[aria-label="${label}"]`))})`;
    const sectionTitle = label => `${section(label)}.querySelector('.sidebar-section-toggle')`;
    const sectionOrder = `[...document.querySelectorAll('${sectionSelector}')]
      .filter(node => node.querySelector('.sidebar-section-toggle')?.getClientRects().length)
      .map(node => ['pinned', 'other'].includes(node.dataset.sidebarSection) ? node.dataset.sidebarSection : node.ariaLabel).join(',')`;
    const expectSections = names => until(`(${sectionOrder}) === ${JSON.stringify(names)}`);
    const expectSection = (name, label) => until(`${section(label)} && ${workspaceRow(name)}?.closest('${sectionSelector}') === ${section(label)}`);
    const control = (name, selector) => `${workspaceRow(name)}?.querySelector(${JSON.stringify(`.workspace-hover-card:popover-open ${selector}`)})`;
    const picker = name => control(name, 'select.workspace-hover-card-section-select');
    const newButton = name => control(name, 'button.workspace-hover-card-section-new');
    const sectionName = name => control(name, 'input.workspace-hover-card-section-name');
    const createButton = name => control(name, 'button.workspace-hover-card-section-create');
    const sectionError = name => control(name, '.workspace-hover-card-section-error');
    const openSectionForm = async (name, value) => {
      await movePointer(await pointAt(workspaceHeader(name)));
      await until(newButton(name));
      await evaluate(`${newButton(name)}.click()`);
      await until(`${sectionName(name)} === document.activeElement`);
      await win.webContents.debugger.sendCommand('Input.insertText', { text: value });
      await until(`${sectionName(name)}?.value === ${JSON.stringify(value)}`);
    };
    const selectSection = async (name, sectionId) => {
      await movePointer(await pointAt(workspaceHeader(name)));
      await until(`${picker(name)}?.querySelector(${JSON.stringify(`option[value="${sectionId}"]`)})`);
      await evaluate(`(() => {
        const select = ${picker(name)};
        select.value = ${JSON.stringify(sectionId)};
        select.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
    };

    await openSectionForm('Atlas', ' iOS ');
    await evaluate(`${createButton('Atlas')}.click()`);
    await expectSection('Atlas', 'iOS');
    await expectSection('Birch', 'other');
    await openSectionForm('Birch', ' IOS ');
    await evaluate(`${createButton('Birch')}.click()`);
    await until(`${sectionError('Birch')}?.getAttribute('role') === 'alert' && ${sectionName('Birch')} === document.activeElement`);
    await expectSection('Birch', 'other');
    await expectSections('iOS,other');
    await key('Escape', 'Escape');
    await until(`!(${sectionName('Birch')}) && ${newButton('Birch')} === document.activeElement`);
    await openSectionForm('Birch', 'Android');
    await evaluate(`${createButton('Birch')}.click()`);
    await expectSection('Birch', 'Android');
    await expectSections('iOS,Android,other');

    const iosId = await evaluate(`${section('iOS')}.dataset.sidebarSection`);
    await selectSection('Cedar', iosId);
    await expectSection('Cedar', 'iOS');
    await selectSection('Cedar', 'other');
    await expectSection('Cedar', 'other');
    await expectSection('Dogwood', 'other');
    await pin('Atlas');
    await expectSection('Atlas', 'pinned');
    await expectSections('pinned,iOS,Android,other');

    await settle();
    const sectionStart = await pointAt(sectionTitle('other'));
    await movePointer(sectionStart);
    await until(`${sectionTitle('other')}.matches(':hover')`);
    assert.equal(await evaluate(`${section('other')}.querySelectorAll('.sidebar-section-heading button').length`), 1,
      'Hovering the section title offers no reorder buttons');
    await mouse('mousePressed', sectionStart);
    await mouse('mouseMoved', { ...sectionStart, x: sectionStart.x + 8 });
    await until(`${section('other')}.hasAttribute('data-section-dragging')`);
    await settle();
    const sectionEnd = await pointAt(sectionTitle('Android'), 0.25);
    await mouse('mouseMoved', sectionEnd);
    await until(`${section('Android')}.querySelector('[data-section-drop="before"]')`);
    assert.equal(await evaluate(`!!document.querySelector('${workspaceDragUI}')`), false, 'Dragging a section does not target workspaces');
    await expectSections('pinned,iOS,Android,other');
    await mouse('mouseReleased', sectionEnd);
    await until(`!document.querySelector('[data-section-drop]')`);
    await expectSections('pinned,iOS,other,Android');
    assert.equal(await evaluate(`${sectionTitle('other')}.ariaExpanded`), 'true', 'Dragging a section leaves it open');

    const otherTitle = sectionTitle('other');
    const togglePoint = await pointAt(otherTitle);
    await movePointer(togglePoint);
    await mouse('mousePressed', togglePoint);
    await mouse('mouseReleased', togglePoint);
    await until(`${otherTitle}.ariaExpanded === 'false'`);
    await evaluate(`${otherTitle}.focus()`);
    await key('ArrowDown', 'ArrowDown', 8);
    await expectSections('pinned,iOS,other,Android');
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
    await until(`${otherTitle}.ariaExpanded === 'true'`);

    const unpin = async name => {
      await movePointer(await pointAt(workspaceHeader(name)));
      const button = control(name, 'button.workspace-hover-card-pin[aria-pressed="true"]');
      await until(button);
      await evaluate(`${button}.click()`);
    };
    await unpin('Atlas');
    await expectSection('Atlas', 'iOS');
    await pin('Cedar');
    await expectSections('pinned,iOS,other,Android');

    await reloadSectionFixture();
    await expectSections('pinned,iOS,other,Android');
    await expectSection('Atlas', 'iOS');
    await expectSection('Birch', 'Android');
    await expectSection('Cedar', 'pinned');
    await expectSection('Dogwood', 'other');
    const sectionsScreenshot = process.env.VELA_SIDEBAR_SECTIONS_SCREENSHOT;
    if (sectionsScreenshot) {
      await settle();
      writeFileSync(sectionsScreenshot, (await win.webContents.capturePage()).toPNG());
    }
    console.log('Passed sidebar custom section checks: creation, duplicate and Escape, assignment, pin return, drag-only section ordering, title disclosure, reload persistence.');

    const expectSectionWorkspaces = (label, names) => until(`${section(label)} &&
      [...${section(label)}.querySelectorAll('[data-workspace-cwd]')]
        .map(row => row.querySelector('.session-group-name').textContent).join(',') === ${JSON.stringify(names)}`);
    const dragToSection = async (source, destination) => {
      await startWorkspaceDrag(source);
      const end = await pointAt(sectionTitle(destination));
      await mouse('mouseMoved', end);
      await until(`${section(destination)}.hasAttribute('data-workspace-destination')`);
      assert.equal(await evaluate("!!document.querySelector('[data-workspace-drop], [data-section-dragging], [data-section-drop]')"), false,
        'A workspace over a section title only marks the section as a destination');
      await finishWorkspaceDrag(source, end);
    };
    const storedPlacement = () => evaluate("['vela.workspaceSections', 'vela.workspaceOrder', 'vela.pinnedWorkspaces'].map(key => localStorage.getItem(key))");
    const savedPlacement = await storedPlacement();
    for (const cancel of ['escape', 'outside']) {
      await drag('Birch', 'Atlas', 'before', cancel);
      await expectOrder('Cedar,Atlas,Dogwood,Birch');
      await expectSection('Birch', 'Android');
      assert.deepEqual(await storedPlacement(), savedPlacement, `${cancel} leaves stored workspace placement unchanged`);
    }

    await drag('Birch', 'Atlas', 'after');
    await expectSectionWorkspaces('iOS', 'Atlas,Birch');
    await expectSectionWorkspaces('Android', '');
    await dragToSection('Birch', 'Android');
    await expectSectionWorkspaces('Android', 'Birch');

    await drag('Atlas', 'Cedar', 'before');
    await expectSectionWorkspaces('pinned', 'Atlas,Cedar');
    await unpin('Atlas');
    await expectSection('Atlas', 'iOS');
    await drag('Cedar', 'Dogwood', 'before');
    await expectSectionWorkspaces('other', 'Cedar,Dogwood');
    await drag('Dogwood', 'Atlas', 'before');
    await expectSectionWorkspaces('iOS', 'Dogwood,Atlas');

    const androidTitle = sectionTitle('Android');
    await evaluate(`${androidTitle}.click()`);
    await until(`${androidTitle}.ariaExpanded === 'false'`);
    await dragToSection('Atlas', 'Android');
    await expectSectionWorkspaces('Android', 'Atlas,Birch');
    assert.equal(await evaluate(`${androidTitle}.ariaExpanded`), 'false', 'Dropping into a collapsed section leaves it closed');
    await expectSections('iOS,other,Android');

    await reloadSectionFixture();
    await expectSections('iOS,other,Android');
    await expectSectionWorkspaces('iOS', 'Dogwood');
    await expectSectionWorkspaces('other', 'Cedar');
    await expectSectionWorkspaces('Android', 'Atlas,Birch');
    assert.equal(await evaluate(`${androidTitle}.ariaExpanded`), 'false', 'The section remains collapsed after reloading');
    console.log('Passed sidebar cross-section drag checks: row insertion, empty and collapsed titles, pin and unpin, canceled drops, reload persistence.');

    await evaluate('localStorage.clear()');
    await reloadSectionFixture([atlas]);
    await expectSection('Atlas', 'other');
    const emptyTarget = '.sidebar-empty-section-target';
    const atlasHeader = workspaceHeader('Atlas');
    const atlasBounds = `${atlasHeader}.closest('.session-group-row').getBoundingClientRect().toJSON()`;
    const atlasChats = `${workspaceRow('Atlas')}.querySelector('.session-group-content')`;
    for (const [source, destination] of [['other', 'pinned'], ['pinned', 'other']]) {
      assert.equal(await evaluate(`!${section(destination)} && !document.querySelector('${emptyTarget}')`), true,
        `Empty ${destination} stays hidden before dragging`);
      const before = await evaluate(atlasBounds);
      await startWorkspaceDrag('Atlas');
      const target = `document.querySelector('${emptyTarget}[data-sidebar-section="${destination}"]')`;
      await until(`${target}?.getClientRects().length`);
      assert.equal(await evaluate(`${target}.hasAttribute('data-workspace-destination')`), false);
      const end = await pointAt(target);
      assert.ok(end.y > before.bottom, 'The temporary target appears below the workspace');
      await mouse('mouseMoved', end);
      await until(`${target}.hasAttribute('data-workspace-destination')`);
      assert.deepEqual(await evaluate(atlasBounds), before, 'The temporary target does not shift the workspace row');
      await finishWorkspaceDrag('Atlas', end);
      await expectSection('Atlas', destination);
      assert.equal(await evaluate(`!${section(source)} && !document.querySelector('${emptyTarget}')`), true,
        'Releasing hides the temporary target and the newly empty section');
      for (const expanded of [false, true]) {
        const point = await pointAt(atlasHeader);
        await movePointer(point);
        await mouse('mousePressed', point);
        await mouse('mouseReleased', point);
        await until(`${atlasHeader}.ariaExpanded === '${expanded}' && ${atlasChats}.inert === ${!expanded} && !document.querySelector('${emptyTarget}')`);
      }
    }
    console.log('Passed sidebar temporary drop target checks: round trip between empty built-in sections, hover markers, stable layout, normal row clicks.');
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
  });
}

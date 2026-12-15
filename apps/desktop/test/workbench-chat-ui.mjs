/** 真实 App 的聊天标签与会话隔离：node apps/desktop/test/workbench-chat-ui.mjs */
import assert from "node:assert/strict";
import { providerIconsPlugin } from "./provider-icons-plugin.mjs";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkHomePickers } from "./workbench-chat-picker-checks.mjs";

const homePickersOnly = process.argv.includes("--home-pickers");
const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(resolve(here, "../package.json"));
if (!process.versions.electron) {
  const temporary = mkdtempSync(join(tmpdir(), "vela-workbench-chat-"));
  try {
    const { build } = await import("esbuild");
    const embeddedChatFixture = { name: 'embedded-chat-fixture', setup(build) {
      build.onResolve({ filter: /^\.\/StartView$/ }, () => ({ path: join(here, 'workbench-chat-start-fixture.tsx') }));
    } };
    await build({ plugins: [providerIconsPlugin, embeddedChatFixture], entryPoints: [join(here, "workbench-chat-preview.tsx")], bundle: true, platform: "browser", format: "iife", jsx: "automatic",
      outfile: join(temporary, "ui.js"), loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
      define: { "process.env.NODE_ENV": '"development"' }, logLevel: "error" });
    writeFileSync(join(temporary, "index.html"), '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="ui.css"></head><body><div id="root"></div><script src="ui.js"></script></body></html>');
    const env = { ...process.env, VELA_WORKBENCH_CHAT_TEMP: temporary };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require("electron"), [fileURLToPath(import.meta.url), ...(homePickersOnly ? ["--home-pickers"] : [])], { env, stdio: "inherit" });
    const timer = setTimeout(() => child.kill("SIGKILL"), 55000);
    try {
      const code = await new Promise((done, reject) => { child.once("error", reject); child.once("exit", done); });
      assert.equal(code, 0, "Workbench chat UI checks failed");
    } finally { clearTimeout(timer); }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
} else {
  const { app, BrowserWindow, session } = await import("electron");
  const temporary = process.env.VELA_WORKBENCH_CHAT_TEMP;
  app.setPath("userData", join(temporary, "profile"));
  void app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, width: 1440, height: 900,
      webPreferences: { webviewTag: true, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const errors = [];
    win.webContents.on("console-message", event => { if (event.level === "error" || event.level >= 3) errors.push(event.message); });
    const evaluate = async code => {
      try { return await win.webContents.executeJavaScript(code); }
      catch (error) { console.error(`Renderer check failed: ${code}\n${errors.join("\n")}`); throw error; }
    };
    const until = async code => {
      const deadline = Date.now() + 6000;
      while (Date.now() < deadline) { if (await evaluate(code)) return; await new Promise(done => setTimeout(done, 20)); }
      throw new Error(`Timed out: ${code}\n${errors.join("\n")}`);
    };
    const click = async selector => {
      await until(`document.querySelector(${JSON.stringify(selector)})`);
      const result = await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
      // Fullscreen <-> split runs a view transition during which the page is not hit-testable.
      await until("!document.documentElement.hasAttribute('data-view-transition')");
      return result;
    };
    const input = (selector, value) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (el.isContentEditable) el.textContent = ${JSON.stringify(value)}; else Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', {bubbles:true})); })()`);
    const capture = async name => {
      if (!process.env.VELA_WORKBENCH_CHAT_CAPTURE) return;
      mkdirSync(process.env.VELA_WORKBENCH_CHAT_CAPTURE, { recursive: true });
      await evaluate("new Promise(done => setTimeout(done, 250))");
      writeFileSync(join(process.env.VELA_WORKBENCH_CHAT_CAPTURE, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    };
    const panel = '.workbench-tabpanel:not(.is-inactive) .panel-chat-view';
    const newTab = async () => {
      await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', {code:'KeyT', key:'t', metaKey:true, bubbles:true}))");
      await until("document.querySelector('.workbench-tabpanel:not(.is-inactive) .start-view')");
    };
    const directoryOption = ".workbench-tabpanel:not(.is-inactive) .start-options:not(.start-conversation-options) > .start-option:first-child";
    const chatOption = ".workbench-tabpanel:not(.is-inactive) [data-fixture-create-chat]";
    const runHomePickers = () => checkHomePickers({ win, evaluate, until, click, capture,
      load: query => win.loadFile(join(temporary, 'index.html'), { query }) });
    try {
      if (homePickersOnly) {
        await runHomePickers();
        assert.equal(errors.length, 0, errors.join("\n"));
        win.destroy(); app.exit(0);
        return;
      }
      await win.loadFile(join(temporary, 'index.html'));
      await until("document.querySelector('.chat-active-title')?.textContent === '主聊天'");
      // A failed branch is one action, not a persistent composer error. Even identical failures stack independently.
      await evaluate(`window.vela.branchConversation = async () => { throw new Error("Error invoking remote method 'session:branch': Error: 回复进行中，不能分支到新聊天"); };
        document.querySelector('#prompt').focus()`);
      const branchAction = '.main-chat-view .reply-action[aria-label="分支到新聊天"]';
      await click(branchAction); await click(branchAction);
      await until("document.querySelectorAll('.window-toast-message[role=alert]').length === 2");
      assert.equal(await evaluate(`document.activeElement.id`), 'prompt');
      assert.equal(await evaluate(`Array.from(document.querySelectorAll('.window-toast-message')).every(el => el.textContent === '回复进行中，不能分支到新聊天')`), true);
      assert.equal(await evaluate(`(() => {const [a,b] = [...document.querySelectorAll('.window-toast')].map(el => el.getBoundingClientRect());
        return Math.abs((a.left+a.right)/2 - innerWidth/2) < 1 && a.top >= 40 && a.top < 80 && b.top >= a.bottom + 6 && !document.querySelector('.composer-status-notice');})()`), true);
      await until("getComputedStyle(document.querySelector('.window-toast')).opacity === '1'");
      assert.equal(await evaluate(`(async () => {
        const toast = document.querySelector('.window-toast');
        toast.querySelector('.window-toast-close').click();
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
        while (toast.isConnected) {
          const opacity = Number(getComputedStyle(toast).opacity);
          if (opacity > 0 && opacity < 1) return toast.inert && document.querySelectorAll('.window-toast').length === 2;
          await new Promise(requestAnimationFrame);
        }
        return false;
      })()`), true, 'Toast must fade in place before releasing its stack slot');
      await until("document.querySelectorAll('.window-toast').length === 1");
      await capture('window-toast-error');
      await click('.window-toast-close');
      // Make consecutive archive shortcuts operate on different conversations; undo must keep the original ID.
      await evaluate(`window.vela.archiveConversation = async id => { chatFixture.calls.push({name:'archive', id}); chatFixture.changeMain(); return chatFixture.state(); };
        window.vela.unarchiveConversation = async id => { chatFixture.calls.push({name:'unarchive', id}); return chatFixture.state(); }; void 0;`);
      const archive = () => evaluate("window.dispatchEvent(new KeyboardEvent('keydown', {code:'KeyA',key:'a',metaKey:true,shiftKey:true,bubbles:true}))");
      await archive(); await until("document.querySelector('.window-toast-action')"); await archive();
      await until("document.querySelectorAll('.window-toast-action[data-primary]').length === 2");
      await capture('window-toast-archive');
      await click('.window-toast-action[data-primary]');
      await until("chatFixture.calls.some(c => c.name === 'unarchive' && c.id === 'main-chat') && document.querySelectorAll('.window-toast-action[data-primary]').length === 1");
      await click('.window-toast-action:not([data-primary])');
      await until("document.querySelector('.settings-view [data-setting-id=archived]')?.checkVisibility()");
      // Native modals make body content inert. Keep the remaining confirmation visible and interactive across open/close.
      await evaluate("window.toastDialog = document.body.appendChild(document.createElement('dialog')); toastDialog.showModal()");
      await until("!!toastDialog.querySelector('.window-toast-stack:popover-open')");
      await evaluate("toastDialog.close(); toastDialog.remove()");
      await until("!!document.querySelector('body > .window-toast-stack:popover-open')");
      await until("!document.querySelector('.window-toast')");
      console.log('PASS centered stacked errors, focus, close, archive actions, settings navigation, modal handoff and automatic dismissal');
      await win.loadFile(join(temporary, 'index.html'), { query: { liveChanges: '1' } });
      await until("document.querySelector('.run-todo') && document.querySelector('.run-status') && document.querySelector('.composer-change-summary')");
      const gapBetween = (above, below) => `Math.round(document.querySelector('${below}').getBoundingClientRect().top - document.querySelector('${above}').getBoundingClientRect().bottom)`;
      const rowGap = await evaluate("Math.round(parseFloat(getComputedStyle(document.querySelector('.chat-message-surface')).rowGap))");
      assert.equal(await evaluate(gapBetween('.assistant-live-turn', '.run-todo')), rowGap, 'The checklist follows a short reply at the normal message spacing');
      assert.equal(await evaluate("document.querySelector('.chat-scroll-area').scrollTop"), 0);
      await capture('short-live-run');
      const compactRunGap = `Math.abs(${gapBetween('.run-status', '.composer-change-summary')} - 8) <= 1`;
      await evaluate("document.querySelector('.assistant-live-turn').style.minHeight = '1200px'");
      await until(`document.querySelector('.chat-scroll-area').scrollTop > 0 && (${compactRunGap})`);
      const dockHeight = await evaluate("document.querySelector('.chat-dock-wrapper').offsetHeight");
      await input('#prompt', 'a long draft '.repeat(90));
      await until(`document.querySelector('.chat-dock-wrapper').offsetHeight > ${dockHeight} && (${compactRunGap})`);
      console.log('PASS live change summary spacing: short transcript, scrolling transcript and growing composer');
      await input('#prompt', '');
      await newTab();
      await click('.workbench-fullscreen-button');
      await until("document.querySelector('[data-floating-chat=expanded] .composer-change-summary')");
      assert.ok(await evaluate(`(() => {
        const dock = document.querySelector('[data-floating-chat] .chat-dock-wrapper');
        const pill = dock.querySelector('.composer-change-summary'), form = dock.querySelector('form');
        return getComputedStyle(dock).borderTopWidth === '0px' && getComputedStyle(form).borderTopWidth === '1px'
          && pill.getBoundingClientRect().bottom < form.getBoundingClientRect().top;
      })()`), 'Floating chat change summary sits above the composer divider');
      await capture('fullscreen-change-summary');
      await win.loadFile(join(temporary, 'index.html'));
      await until("document.querySelector('.chat-active-title')?.textContent === '主聊天'");
      // Hold the create IPC with the previous chat still active underneath the draft.
      await input('#prompt', 'old chat draft');
      await evaluate(`chatFixture.deferCreate = true; window.dispatchEvent(new KeyboardEvent('keydown', {code:'KeyN', key:'n', metaKey:true, bubbles:true}))`);
      await until("chatFixture.calls.some(c => c.name === 'create') && document.activeElement?.id === 'prompt'");
      assert.equal(await evaluate("document.querySelector('#prompt').textContent"), '');
      await win.webContents.insertText('typed during startup');
      const enterDraft = () => evaluate("document.querySelector('#prompt').dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}))");
      const sendDraft = "document.querySelector('#prompt').closest('form').querySelector('button[type=submit]')";
      assert.equal(await evaluate(`${sendDraft}.disabled`), true);
      await enterDraft();
      assert.equal(await evaluate("chatFixture.calls.some(c => c.name === 'prompt')"), false);
      await evaluate('chatFixture.releaseCreate()');
      await until(`!${sendDraft}.disabled`);
      assert.equal(await evaluate("document.activeElement?.textContent"), 'typed during startup');
      await enterDraft();
      await until("chatFixture.calls.some(c => c.name === 'prompt' && c.id === 'panel-1' && c.text === 'typed during startup')");
      await evaluate("window.vela.switchConversation('main-chat')");
      await until("document.querySelector('#prompt').textContent === 'old chat draft'");
      console.log('PASS new-chat draft focus, early typing, submit guard and conversation isolation');
      await win.loadFile(join(temporary, 'index.html'));
      await until("document.querySelector('.chat-active-title')?.textContent === '主聊天'");
      const publishAgents = (conversationId, entries) => evaluate(`chatFixture.emit({type: 'agents', conversationId: ${JSON.stringify(conversationId)}, agents: ${JSON.stringify(entries.map(([name, status]) => ({ id: name, path: '/root/' + name, name, kind: 'general', status, task: name + ' task', updatedAt: Date.now() })))} })`);
      const openSubagentDirectory = async scope => {
        const header = `${scope} .chat-header-actions`;
        await click(`${header} .chat-actions-anchor > button`);
        const item = `Array.from(document.querySelectorAll('${header} [role=menuitem]')).find(button => button.textContent === '子代理目录')`;
        await until(`!!(${item})`);
        assert.equal(await evaluate(`document.querySelector('${header} > button[aria-label="子代理目录"]') !== null`), false);
        await evaluate(`(${item}).click()`);
      };
      await publishAgents('main-chat', [['review', 'running'], ['research', 'completed']]);
      await openSubagentDirectory('.main-chat-view:not(.panel-chat-view)');
      const visiblePanel = '.workbench-tabpanel:not(.is-inactive)';
      const runningRow = `${visiblePanel} .agent-directory-group[aria-label="运行中"] .agent-directory-row`;
      const completedRow = `${visiblePanel} .agent-directory-group[aria-label="已完成"] .agent-directory-row`;
      await until(`document.querySelector('${completedRow}')?.innerText.includes('research')`);
      await click(runningRow);
      await until(`document.querySelector('${visiblePanel} .agent-pane')?.ariaLabel.endsWith('review')`);
      await publishAgents('main-chat', [['review', 'failed'], ['research', 'completed']]);
      await click(`${visiblePanel} .agent-directory-back`);
      await until(`document.querySelectorAll('${completedRow}').length === 2 && !document.querySelector('${runningRow}')`);
      assert.equal(await evaluate(`document.querySelector('${visiblePanel} .agent-state.is-failed').textContent`), '失败');
      assert.equal(await evaluate("document.querySelectorAll('.workbench-tab[data-kind=agent-directory]').length"), 1);
      await capture('subagent-directory');
      await newTab();
      assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('${visiblePanel} .start-options'), group =>
        Array.from(group.querySelectorAll('.start-option-title'), el => el.textContent))`), [
        ['轨迹', '使用统计', '上下文', '上限设置'], ['子代理目录', '聊天', '变更', '终端', '后台任务', '文件预览'],
      ]);
      await click(directoryOption);
      await until(`document.querySelectorAll('${completedRow}').length === 2 && !document.querySelector('.start-view')`);
      assert.equal(await evaluate("document.querySelectorAll('.workbench-tab[data-kind=agent-directory]').length"), 1);
      assert.equal(await evaluate("chatFixture.calls.some(c => c.name === 'create')"), false);
      await newTab(); await click(chatOption);
      await until("document.querySelector('.panel-chat-view')");
      await publishAgents('panel-1', [['nested', 'paused']]);
      await openSubagentDirectory('.panel-chat-view');
      await click(runningRow);
      await until(`document.querySelector('${visiblePanel} .agent-pane')?.ariaLabel.endsWith('nested')`);
      await click(`${visiblePanel} .agent-directory-back`);
      assert.equal(await evaluate(`document.querySelector('${runningRow} strong').textContent`), 'nested');
      assert.equal(await evaluate('chatFixture.active()'), 'main-chat');
      await evaluate('chatFixture.changeMain()');
      await until("!document.querySelector('.workbench-tab[data-kind=agent-directory]') && !document.querySelector('.workbench-tab[data-kind=agent]')");
      console.log('PASS subagent directory groups, live updates, round-trip navigation and conversation isolation');
      await win.loadFile(join(temporary, "index.html"), { query: { microApp: "1" } });
      await until("document.querySelector('.main-chat-view iframe.iui-app-frame')");
      const appDocument = () => win.webContents.mainFrame.frames.find(frame => frame.url === 'about:srcdoc');
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && !(await appDocument()?.executeJavaScript("!!document.querySelector('#note')"))) {
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      const appFrame = appDocument();
      assert.ok(appFrame, 'the sandboxed app document loaded');
      await appFrame.executeJavaScript("document.querySelector('#note').value = 'kept'");
      await click('.iui-open-in-workbench');
      await until("document.querySelector('.workbench-tab[data-kind=\"micro-app\"][aria-selected=true] [data-icon=clock]') && document.querySelector('.iui-workbench-panel iframe')");
      assert.equal(await evaluate("document.querySelector('.workbench-tab[data-kind=\"micro-app\"]').textContent"), '计时器');
      assert.equal(await evaluate("document.querySelector('.iui-workbench-panel iframe').getAttribute('sandbox')"), 'allow-scripts');
      await newTab();
      await click('.iui-docked-link');
      await until("document.querySelector('.workbench-tab[data-kind=\"micro-app\"][aria-selected=true]')");
      assert.equal(await evaluate("document.querySelectorAll('.workbench-tab[data-kind=\"micro-app\"]').length"), 1);
      assert.equal(await evaluate("document.querySelectorAll('iframe.iui-app-frame').length"), 1);
      assert.equal(await appFrame.executeJavaScript("document.querySelector('#note').value"), 'kept');
      await capture('micro-app-workbench');
      await appFrame.executeJavaScript("void (window.copyResult = window.vela.copy('copy request').catch(e => e.message))");
      await until("document.querySelector('.iui-workbench-panel [role=alertdialog]')?.textContent.includes('copy request')");
      await click('.iui-workbench-panel [role=alertdialog] .iui-button-secondary');
      assert.equal(await appFrame.executeJavaScript('window.copyResult'), 'denied');
      await click('.workbench-tab-close[aria-label="关闭 计时器"]');
      await until("document.querySelector('.main-chat-view iframe.iui-app-frame') && !document.querySelector('.iui-docked-link')");
      assert.equal(await appFrame.executeJavaScript("document.querySelector('#note').value"), 'kept');
      await click('.iui-open-in-workbench');
      await until("document.querySelector('.iui-workbench-panel iframe')");
      await evaluate("chatFixture.changeMain()");
      await until("!document.querySelector('.workbench-tab[data-kind=\"micro-app\"]') && !document.querySelector('iframe.iui-app-frame')");
      console.log('PASS live micro-app dock, tab icon, reuse, undock and conversation cleanup');
      await win.loadFile(join(temporary, "index.html"));
      await until("document.querySelector('.chat-active-title')?.textContent === '主聊天'");
      // Exercise the rail layout with a loaded guest; a blank tab doesn't cover the float.
      session.fromPartition('persist:vela-ui-browser').protocol.handle('https', () =>
        new Response('<title>Browser fixture</title><input>', { headers: { 'Content-Type': 'text/html' } }));
      await newTab();
      const startAddress = `document.querySelector('${visiblePanel} .start-address')`;
      await evaluate(`${startAddress}.value = 'file:///blocked'; ${startAddress}.form.requestSubmit()`);
      await until(`${startAddress}?.getAttribute('aria-invalid') === 'true'`);
      await evaluate(`${startAddress}.value = 'x.com'; ${startAddress}.focus()`);
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
      await until("document.querySelector('.browser-page-title')?.textContent === 'Browser fixture'");
      assert.equal(await evaluate("document.querySelector('.browser-address').value"), 'https://x.com/');
      console.log('PASS new tab validates the displayed address on Enter without waiting for an input event');
      const morph = await evaluate(`(async () => {
        const original = document.startViewTransition.bind(document); let transition;
        document.startViewTransition = callback => (transition = original(callback));
        document.querySelector('.workbench-fullscreen-button').click();
        await transition.ready;
        const groups = document.getAnimations().map(animation => animation.effect?.pseudoElement).filter(name => name?.startsWith('::view-transition-group'));
        document.startViewTransition = original;
        const guestsHidden = [...document.querySelectorAll('.browser-guest-frame')].every(frame => getComputedStyle(frame).visibility === 'hidden');
        await transition.finished;
        return { groups, guestsHidden, cleared: !document.documentElement.hasAttribute('data-view-transition') };
      })()`);
      assert.ok(morph.groups.includes('::view-transition-group(workbench-panel)'), `Panel must morph into fullscreen: ${JSON.stringify(morph)}`);
      assert.ok(morph.groups.includes('::view-transition-group(workbench-chat)'), `Main chat must morph with the panel: ${JSON.stringify(morph)}`);
      assert.ok(morph.guestsHidden, 'Native webview layers must stay hidden while the morph plays instead of covering it');
      assert.ok(morph.cleared, 'Transition names must be removed once the animation ends');
      await until("document.querySelector('.nav-rail-layout.workbench-fullscreen [data-floating-chat] .rich-input')");
      const hitCenter = selector => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
        const { x, y, width, height } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(x + width / 2, y + height / 2)); })()`);
      await until(`(() => { const r = document.querySelector('.browser-webview').getBoundingClientRect();
        const p = document.querySelector('[data-floating-chat] .rich-input').getBoundingClientRect();
        return r.left < p.left && r.bottom >= p.bottom && document.elementFromPoint(r.left + 16, r.top + 16)?.matches('webview'); })()`);
      await until("document.querySelector('.app-screen-main').getAnimations().length === 0");
      assert.ok(await hitCenter('[data-floating-chat] .rich-input'), 'Main chat composer must be above the loaded webview');
      await click('.floating-chat-hide');
      assert.ok(await hitCenter('.floating-chat-restore'), 'Restore button must be above the loaded webview');
      await click('.floating-chat-restore');
      assert.ok(await hitCenter('[data-floating-chat] .rich-input'));
      console.log('PASS fullscreen browser hit testing for page, main chat and restore button');
      await win.loadFile(join(temporary, 'index.html'));
      await until("document.querySelector('.chat-active-title')?.textContent === '主聊天'");
      // A wrapped draft should grow the capsule upward, not scroll its first few lines.
      await evaluate("Promise.allSettled(document.getAnimations().filter(a => a.effect?.getComputedTiming().endTime < Infinity).map(a => a.finished))");
      const measureInput = () => evaluate(`(() => {
        const el = document.querySelector('#prompt');
        const {top, bottom} = el.closest('.composer-capsule').getBoundingClientRect();
        return {top, bottom, height: el.clientHeight, content: el.scrollHeight, cap: parseFloat(getComputedStyle(el).maxHeight)};
      })()`);
      await input('#prompt', '单行');
      const oneLine = await measureInput();
      for (const text of ['这是一段用来检查输入框自动折行的中文。'.repeat(6), '第一行\n第二行\n第三行']) {
        await input('#prompt', text);
        const wrapped = await measureInput();
        assert.ok(wrapped.top < oneLine.top && Math.abs(wrapped.bottom - oneLine.bottom) <= 1 && wrapped.content <= wrapped.height + 1, JSON.stringify({oneLine, wrapped}));
      }
      // A font-size change reflows the same draft without an input or width change.
      await evaluate("document.querySelector('#prompt').style.fontSize = '22px'");
      const scaled = await measureInput();
      assert.ok(scaled.height > oneLine.height && scaled.content <= scaled.height + 1, JSON.stringify(scaled));
      await evaluate("document.querySelector('#prompt').style.removeProperty('font-size')");
      await input('#prompt', Array(60).fill('较长的草稿').join('\n'));
      const capped = await measureInput();
      assert.ok(Math.abs(capped.height - capped.cap) <= 1 && capped.content > capped.height, JSON.stringify(capped));
      await input('#prompt', '');
      assert.equal((await measureInput()).height, oneLine.height);
      console.log('PASS: multiline composer growth, cap and shrink');
      // Keep the picker pending across a switch; inspect the actual conversation prompt arguments.
      const logPath = join(temporary, 'build.log');
      writeFileSync(logPath, 'fixture log');
      const image = {type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/6xkAAAAASUVORK5CYII='};
      const pickedFile = {kind: 'file', name: 'build.log', path: logPath, image: null};
      const pickedImage = {kind: 'image', name: 'a.png', path: '/tmp/a.png', image};
      const sidebarChat = id => `.subchat-item[data-conversation-id="${id}"]`;
      const mainBadge = `document.querySelector('${sidebarChat("main-chat")} .subchat-draft')`;
      await evaluate(`window.vela.pickAttachments = async () => [${JSON.stringify(pickedImage)}]; void 0`);
      await click('.attach-btn'); await click('.attach-menu-row');
      await until("document.querySelector('.attachment-chip.attachment-image')");
      await until(`${mainBadge}?.querySelector('[data-icon="document"]') && ${mainBadge}.textContent === ''`);
      await input('#prompt', '查看日志');
      await evaluate(`window.vela.pickAttachments = () => new Promise(resolve => { window.finishPick = () => resolve([${JSON.stringify(pickedFile)}]); }); void 0`);
      await click('.attach-btn'); await click('.attach-menu-row');
      await until('typeof window.finishPick === "function"');
      await evaluate('chatFixture.changeMain()');
      await until("document.querySelector('.chat-active-title')?.textContent === '另一条主聊天'");
      await evaluate('window.finishPick()');
      await input('#prompt', 'B 的独立消息'); await click('.main-chat-view .send');
      await until("chatFixture.calls.some(c => c.name === 'prompt' && c.id === 'other-main')");
      assert.deepEqual(await evaluate("chatFixture.calls.find(c => c.name === 'prompt')"),
        {name: 'prompt', id: 'other-main', text: 'B 的独立消息'});
      await click('button[aria-label="展开侧边栏"]');
      await until(`${mainBadge}?.closest('button').getAttribute('aria-label').includes('有未发送的内容') && !${mainBadge}.closest('.active')`);
      await until(`document.querySelector('${sidebarChat("other-main")}.active') && !document.querySelector('${sidebarChat("other-main")} .subchat-draft')`);
      await capture("sidebar-draft-activity");
      await click('.sidebar-activity-trigger');
      await until(`document.querySelector('.session-group .subchat-draft') === ${mainBadge} && ${mainBadge}`);
      await capture("sidebar-draft-workspace");
      await click(sidebarChat("main-chat"));
      await until("document.querySelector('#prompt')?.textContent === '查看日志' && document.querySelectorAll('.attachment-chip').length === 2");
      await click('.main-chat-view .send');
      await until("chatFixture.calls.some(c => c.name === 'prompt' && c.id === 'main-chat')");
      const sent = await evaluate("chatFixture.calls.find(c => c.name === 'prompt' && c.id === 'main-chat')");
      assert.deepEqual(sent.images, [image]);
      assert.equal(sent.text, `查看日志\n\n- ${logPath}`);
      assert.equal(readFileSync(sent.text.split('\n- ').at(-1), 'utf8'), 'fixture log');
      await until("!document.querySelector('.attachment-chip')");
      await until(`!${mainBadge}`);
      await click('.sidebar-activity-trigger');
      console.log('PASS: file path delivery and cross-chat attachment drafts');
      await win.loadFile(join(temporary, 'index.html'));
      await until("document.querySelector('.chat-active-title')?.textContent === '主聊天'");
      await evaluate("window.vela.prompt('first turn'); chatFixture.setOverlaps(['a.ts'])");
      await until("!!document.querySelector('.chat-dock-wrapper > .conflict-banner + .floating-input-card')");
      assert.ok(await evaluate(`(() => {
        const banner = document.querySelector('.conflict-banner');
        const gap = banner.nextElementSibling.getBoundingClientRect().top - banner.getBoundingClientRect().bottom;
        return gap >= 0 && gap <= 10;
      })()`));
      await evaluate("document.querySelector('.conflict-banner button[aria-label]').click()");
      await until("!document.querySelector('.conflict-banner')");
      await evaluate("chatFixture.setOverlaps(['b.ts', 'a.ts']); new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))");
      assert.equal(await evaluate("!!document.querySelector('.conflict-banner')"), false);
      await evaluate("chatFixture.finish('main-chat'); window.vela.prompt('next turn')");
      await until("document.querySelector('.conflict-banner-files')?.textContent.includes('b.ts')");
      // Exercise the separate model and effort controls in the panel-isolation scenario.
      await evaluate("localStorage.setItem('vela.combinedModelPicker', 'false')");
      await win.loadFile(join(temporary, "index.html"));
      await until("document.querySelector('.chat-active-title')?.textContent === '主聊天'");
      // The inner capsule carries the shadow on both the start page and the conversation.
      assert.deepEqual(await evaluate(`(() => {
        const root = document.documentElement;
        const previous = { scheme: root.dataset.scheme, theme: root.dataset.theme };
        const fixture = document.createElement('div');
        fixture.className = 'chat-conversation-pane';
        fixture.innerHTML = '<form class="floating-input-card layout-capsule"><div class="composer-capsule"></div></form>';
        document.body.append(fixture);
        try {
          return ['light', 'dark'].map(scheme => {
            root.dataset.scheme = scheme;
            root.dataset.theme = scheme === 'dark' ? 'midnight' : 'default';
            fixture.dataset.home = '';
            const card = fixture.firstElementChild;
            const capsule = card.firstElementChild;
            const homeShadow = getComputedStyle(capsule).boxShadow;
            const flat = getComputedStyle(card).boxShadow === 'none' && homeShadow !== 'none';
            const bordered = getComputedStyle(capsule).borderTopWidth === '1px';
            delete fixture.dataset.home;
            const dockShadow = getComputedStyle(capsule).boxShadow;
            const floating = dockShadow !== 'none' && dockShadow !== homeShadow;
            return { flat, bordered, floating };
          });
        } finally {
          fixture.remove();
          for (const [key, value] of Object.entries(previous)) {
            if (value === undefined) delete root.dataset[key]; else root.dataset[key] = value;
          }
        }
      })()`), Array.from({ length: 2 }, () => ({ flat: true, bordered: true, floating: true })));
      // Verify the actual overlap, not just the dock's z-index: the scrollport must run
      // behind the input, and the lower shield must start inside the rounded surface.
      const overlapChecks = await evaluate(`(() => {
        const pane = document.createElement('section');
        pane.className = 'chat-conversation-pane';
        pane.style.cssText = 'position:fixed;inset:0 auto auto 0;height:480px;display:flex;flex-direction:column;--composer-clearance:160px';
        pane.innerHTML = '<div class="chat-scroll-area"><div class="chat-message-surface"><article class="assistant-block" style="min-height:1200px">Reply</article></div></div><div class="chat-dock-wrapper"><form class="floating-input-card layout-capsule"><div class="composer-capsule" style="min-height:64px"></div></form></div>';
        document.body.append(pane);
        try {
          const list = pane.querySelector('.chat-scroll-area'), reply = pane.querySelector('article');
          const form = pane.querySelector('form'), dock = form.parentElement, checks = [];
          for (const width of [400, 1000]) {
            pane.style.width = width + 'px';
            const surface = form.firstElementChild.getBoundingClientRect();
            const shield = dock.getBoundingClientRect().top + parseFloat(getComputedStyle(dock, '::after').top);
            list.scrollTop = 0;
            const row = reply.getBoundingClientRect();
            const overlap = row.left > surface.left && row.right < surface.right && row.bottom > surface.bottom && list.getBoundingClientRect().bottom >= surface.bottom;
            list.scrollTop = list.scrollHeight;
            checks.push({width, overlap, shieldInside: shield > surface.top && shield < surface.bottom, lastVisible: reply.getBoundingClientRect().bottom <= surface.top});
          }
          return checks;
        } finally { pane.remove(); }
      })()`);
      for (const c of overlapChecks) assert.ok(c.overlap && c.shieldInside && c.lastVisible, JSON.stringify(c));
      const expandSidebar = 'button[aria-label="展开侧边栏"]';
      const collapseSidebar = 'button[aria-label="收起侧边栏"]';
      const fillsWorkspace = "document.querySelector('.workbench-canvas').clientWidth === document.querySelector('.main-stage-pane').clientWidth";
      const sidebarUsable = `(() => {
        const item = document.querySelector('.sidebar-left .subchat-item');
        const rect = item.getBoundingClientRect();
        const panel = document.querySelector('.workbench-canvas').getBoundingClientRect();
        return item.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)) && panel.left >= rect.right;
      })()`;
      await click(expandSidebar);
      await newTab(); await capture("start-light");
      const panelWidth = () => evaluate("document.querySelector('.workbench-panel').getBoundingClientRect().width");
      await until("document.querySelector('.workbench-panel').getAnimations().length === 0");
      const splitWidth = await panelWidth();
      await click(".workbench-fullscreen-button");
      await until(fillsWorkspace);
      await until(sidebarUsable);
      const collapsedFloat = '.main-chat-view[data-floating-chat="collapsed"]';
      const expandedFloat = '.main-chat-view[data-floating-chat="expanded"]';
      const doubleClickHeader = () => evaluate("document.querySelector('.floating-chat-header').dispatchEvent(new MouseEvent('dblclick', {bubbles:true}))");
      const checkSettingsResize = async () => {
        const result = await evaluate(`(async () => {
          const chat = document.querySelector("[data-floating-chat]");
          const button = chat.querySelector(".floating-composer-options");
          const dock = chat.querySelector(".chat-dock-wrapper");
          const measure = () => [chat.offsetHeight, dock.offsetHeight];
          await new Promise(requestAnimationFrame);
          await Promise.allSettled(chat.getAnimations({ subtree: true }).filter(a => a instanceof CSSTransition).map(a => a.finished));
          const before = measure();
          async function toggle() {
            button.click();
            const frames = [];
            do {
              await new Promise(requestAnimationFrame);
              frames.push(measure());
            } while (chat.querySelector(".floating-composer-settings").getAnimations().length);
            return frames;
          }
          const opening = await toggle(), closing = await toggle();
          return { before, opening, closing, reduced: matchMedia("(prefers-reduced-motion: reduce)").matches };
        })()`);
        const { before, opening, closing } = result;
        const opened = opening.at(-1);
        assert.ok(opened[1] > before[1] && Math.abs((opened[0] - before[0]) - (opened[1] - before[1])) <= 1, JSON.stringify(result));
        assert.deepEqual(closing.at(-1), before);
        for (const frames of [opening, closing]) {
          assert.ok(frames.every(([height, dock]) => Math.abs((height - before[0]) - (dock - before[1])) <= 1), JSON.stringify(result));
          if (!result.reduced) assert.ok(frames.some(([height]) => height > before[0] && height < opened[0]), JSON.stringify(result));
        }
      };
      const checkContextUsage = async () => {
        const trigger = "[data-floating-chat] .context-usage-trigger";
        await until(`(() => {
          const button = document.querySelector('${trigger}');
          const rect = button?.getBoundingClientRect();
          return rect?.width > 0 && button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        })()`);
        await evaluate(`(() => {
          const rect = document.querySelector('${trigger}').getBoundingClientRect();
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2).click();
        })()`);
        await until(`(() => {
          const button = document.querySelector('${trigger}[aria-expanded=true]');
          const dialog = button && document.getElementById(button.getAttribute("aria-controls"));
          const rect = dialog?.getBoundingClientRect();
          return rect?.height > 0 && dialog.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        })()`);
        await click(".context-popover-close");
        await until(`document.activeElement.matches('${trigger}[aria-expanded=false]') && !document.querySelector('.context-usage-popover')`);
      };
      const checkCollapsed = () => until(`(() => {
        const chat = document.querySelector(${JSON.stringify(collapsedFloat)});
        if (!chat || chat.offsetHeight > 100 || chat.querySelector(".chat-scroll-area").offsetHeight) return false;
        const input = chat.querySelector(".rich-input"), rect = input.getBoundingClientRect();
        return rect.width > 50 && rect.height > 20 && input.contains(document.elementFromPoint(rect.x + 10, rect.y + 10));
      })()`);
      await checkCollapsed();
      await capture("fullscreen-panel");
      const floatRect = "document.querySelector('[data-floating-chat]').getBoundingClientRect()";
      const origin = await evaluate(`${floatRect}.toJSON()`);
      const start = { x: Math.round(origin.x + 35), y: Math.round(origin.y + 20) };
      function dragPointer(from, to) {
        win.webContents.sendInputEvent({ type: "mouseMove", ...from });
        win.webContents.sendInputEvent({ type: "mouseDown", ...from, button: "left", clickCount: 1 });
        win.webContents.sendInputEvent({ type: "mouseMove", ...to, button: "left" });
        win.webContents.sendInputEvent({ type: "mouseUp", ...to, button: "left", clickCount: 1 });
      }
      dragPointer(start, { x: start.x - 64, y: start.y - 96 });
      await until(`Math.abs(${floatRect}.x - ${origin.x - 64}) < 1 && Math.abs(${floatRect}.bottom - ${origin.bottom - 96}) < 1`);
      await input(collapsedFloat + " .rich-input", "浮窗草稿");
      const toggleFloat = async selector => {
        const result = await evaluate(`(async () => {
          const chat = document.querySelector('[data-floating-chat]');
          document.querySelector(${JSON.stringify(selector)}).click();
          await Promise.resolve();
          const animations = chat.getAnimations();
          const fade = animations.find(a => a.transitionProperty === 'opacity');
          if (fade) fade.currentTime = fade.effect.getTiming().duration / 2;
          const opacity = Number(getComputedStyle(chat).opacity);
          await Promise.all(animations.map(a => a.finished));
          return { opacity, animated: !!fade, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches };
        })()`);
        assert.equal(result.animated, !result.reduced, JSON.stringify(result));
        if (result.animated) assert.ok(result.opacity > 0 && result.opacity < 1, JSON.stringify(result));
      };
      await toggleFloat('.floating-chat-hide');
      await until(`${floatRect}.width === 0 && document.activeElement.matches('.floating-chat-restore')`);
      assert.ok(await evaluate(`(() => {
        const button = document.activeElement, rect = button.getBoundingClientRect(), stage = button.offsetParent.getBoundingClientRect();
        return stage.right - rect.right === 12 && stage.bottom - rect.bottom === 12;
      })()`), 'Restore stays in the workspace corner even after dragging the chat');
      await capture('fullscreen-floating-hidden');
      await toggleFloat('.floating-chat-restore');
      await checkCollapsed();
      assert.equal(await evaluate("document.activeElement.textContent"), "浮窗草稿");
      assert.ok(await evaluate(`Math.abs(${floatRect}.x - ${origin.x - 64}) < 1 && Math.abs(${floatRect}.bottom - ${origin.bottom - 96}) < 1`));
      await input(collapsedFloat + " .rich-input", "");
      const edgePoint = () => evaluate(`(() => {
        const rect = document.querySelector('.floating-chat-resize').getBoundingClientRect();
        return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + 3) };
      })()`);
      const beforeResize = await evaluate(`${floatRect}.toJSON()`);
      const edge = await edgePoint();
      dragPointer(edge, { x: edge.x + 15, y: edge.y - 180 });
      const resized = (delta) => `Math.abs(${floatRect}.height - ${beforeResize.height + delta}) <= 1 &&
        Math.abs(${floatRect}.bottom - ${beforeResize.bottom}) <= 1 && Math.abs(${floatRect}.left - ${beforeResize.left}) <= 1`;
      await until(resized(180));
      const raised = await edgePoint();
      dragPointer(raised, { x: raised.x, y: raised.y + 60 });
      await until(resized(120));
      await click(".floating-chat-hide");
      await click(".floating-chat-restore");
      await until(resized(120));
      const lowered = await edgePoint();
      dragPointer(lowered, { x: lowered.x, y: 1 });
      await until(`Math.abs(${floatRect}.top - document.querySelector('.workbench-tabbar').getBoundingClientRect().bottom - 12) <= 1 &&
        Math.abs(${floatRect}.bottom - ${beforeResize.bottom}) <= 1`);
      const ceiling = await edgePoint();
      dragPointer(ceiling, { x: ceiling.x, y: Math.round(beforeResize.bottom) });
      await checkCollapsed();
      await until(resized(0));
      await checkSettingsResize();
      // Sample both directions and reverse an in-flight close. Reduced motion settles immediately.
      for (const [surface, toggle] of [
        ["[data-floating-chat] .chat-scroll-area", ".floating-chat-header button[aria-expanded]"],
        [".floating-composer-settings", ".floating-composer-options"],
      ]) {
        const sizes = await evaluate(`(async () => {
          const el = document.querySelector(${JSON.stringify(surface)}), button = document.querySelector(${JSON.stringify(toggle)});
          const height = () => el.getBoundingClientRect().height;
          const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
          async function toggleAndMeasure(finish) {
            button.click();
            await Promise.resolve();
            height();
            const animation = el.getAnimations().find(a => a.transitionProperty === "height");
            if (reduced) {
              if (animation) throw new Error("Unexpected disclosure animation with reduced motion");
            } else {
              if (!animation) throw new Error("Missing height transition for " + el.className);
              animation.pause();
              animation.currentTime = animation.effect.getTiming().duration / 3;
            }
            const mid = height();
            if (finish) animation?.finish();
            return mid;
          }
          const closed = height(), opening = await toggleAndMeasure(true), opened = height();
          const closing = await toggleAndMeasure(false);
          await toggleAndMeasure(true);
          const reopened = height();
          await toggleAndMeasure(true);
          return { reduced, closed, opening, opened, closing, reopened, final: height() };
        })()`);
        assert.ok(sizes.opened > sizes.closed && Math.abs(sizes.final - sizes.closed) <= 1 && Math.abs(sizes.reopened - sizes.opened) <= 1, JSON.stringify(sizes));
        if (!sizes.reduced) for (const mid of [sizes.opening, sizes.closing]) {
          assert.ok(mid > sizes.closed && mid < sizes.opened, JSON.stringify(sizes));
        }
      }
      await doubleClickHeader();
      await until(`document.querySelector('${expandedFloat} .chat-scroll-area')?.clientHeight > 100`);
      await capture("fullscreen-floating-history");
      await checkSettingsResize();
      await click(".floating-chat-header button[aria-expanded]");
      await checkCollapsed();
      await click(".floating-composer-options");
      await until("document.querySelector('[data-floating-chat] .mode-pill')?.clientWidth > 0");
      await checkContextUsage();
      await click(".floating-composer-options");
      const parked = await evaluate(`${floatRect}.toJSON()`);
      dragPointer({ x: Math.round(parked.x + 35), y: Math.round(parked.y + 20) }, { x: 1, y: 1 });
      const atWorkspaceCorner = `(() => {
        const chat = document.querySelector('[data-floating-chat]'), rect = chat.getBoundingClientRect();
        const stage = chat.offsetParent.getBoundingClientRect(), tabs = document.querySelector('.workbench-tabbar').getBoundingClientRect();
        return Math.abs(rect.left - stage.left - 12) <= 1 && Math.abs(rect.top - tabs.bottom - 12) <= 2;
      })()`;
      await until(atWorkspaceCorner);
      await input(collapsedFloat + " .rich-input", "检查浮窗");
      await click(collapsedFloat + " .send");
      await until(`document.querySelector('${expandedFloat} .stop')?.disabled === false`);
      await until(`${floatRect}.height > 400 && ${atWorkspaceCorner}`);
      const floatToggle = '.floating-chat-header button[aria-expanded]';
      await click(`${floatToggle}[aria-expanded="true"]`);
      await until(`document.querySelector('${collapsedFloat} .chat-scroll-area')?.offsetHeight === 0`);
      await evaluate("chatFixture.emit({type:'text_delta', conversationId:'main-chat', delta:'浮窗收起后收到的回复'})");
      await until(`document.querySelector('${collapsedFloat} .chat-scroll-area')?.textContent.includes('浮窗收起后收到的回复')`);
      assert.equal(await evaluate(`document.querySelector('${collapsedFloat} .stop')?.disabled`), false);
      await click(`${floatToggle}[aria-expanded="false"]`);
      await until(`document.querySelector('${expandedFloat} .chat-scroll-area')?.clientHeight > 100`);
      await click(".floating-chat-hide");
      await evaluate("chatFixture.finish('main-chat')");
      await until(`document.querySelector('${collapsedFloat}')?.hidden && ${floatRect}.width === 0`);
      await click(".floating-chat-restore");
      await checkCollapsed();
      const mainInput = ".main-stage-pane > .main-chat-view .rich-input";
      await click(".sidebar-left .subchat-item");
      await until("document.querySelector('.workbench-pinned-chat[aria-pressed=true]') && document.querySelector('.main-stage-pane > .main-chat-view').clientHeight > 100");
      await input(mainInput, "全屏聊天草稿");
      await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit2', metaKey: true, bubbles: true }))");
      await until("!document.querySelector('.showing-pinned-chat') && document.querySelector('.workbench-tabpanel:not(.is-inactive) .start-view')");
      await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1', metaKey: true, bubbles: true }))");
      await until("document.querySelector('.showing-pinned-chat')");
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(mainInput)}).textContent`), "全屏聊天草稿");
      await capture("fullscreen-chat");
      await click(".workbench-restore");
      await until("!document.querySelector('.workbench-fullscreen') && document.querySelector('.workbench-panel').getAnimations().length === 0");
      assert.equal(await panelWidth(), splitWidth);
      await until(sidebarUsable);
      await click(collapseSidebar);
      await input(mainInput, "");

      await click(chatOption);
      await until(`document.querySelector(${JSON.stringify(panel + ' .rich-input')}) && !document.querySelector(${JSON.stringify(panel + ' .rich-input')}).disabled`);
      assert.equal(await evaluate("chatFixture.active()"), "main-chat");
      assert.deepEqual(await evaluate("chatFixture.calls.find(c => c.name === 'create').options"), { activate: false });
      await input(panel + " .rich-input", "第一条独立聊天");
      await click(panel + " .send");
      await until("chatFixture.calls.some(c => c.name === 'prompt' && c.id === 'panel-1')");
      await evaluate("chatFixture.emit({type:'text_delta', conversationId:'panel-1', delta:'独立回复只在右侧出现。'})");
      await until(`document.querySelector(${JSON.stringify(panel)})?.textContent.includes('独立回复只在右侧出现。')`);
      assert.equal(await evaluate("document.querySelector('.main-stage-pane > .main-chat-view').textContent.includes('独立回复只在右侧出现。')"), false);
      await click(panel + " .stop");
      await until("chatFixture.calls.some(c => c.name === 'abort' && c.id === 'panel-1')");
      await input(panel + " .rich-input", "保留这段草稿");
      await until(`document.querySelector('${sidebarChat("panel-1")} .subchat-draft')?.title === '工作面板中有未发送的内容'`);
      await capture("chat-light");
      await newTab(); await click(chatOption);
      await until("document.querySelectorAll('.panel-chat-view').length === 2");
      assert.equal(await evaluate("(() => {const ids = [...document.querySelectorAll('div.input-textarea')].map(el => el.id); return new Set(ids).size === ids.length;})()"), true);
      const first = await evaluate("document.querySelectorAll('.workbench-tab')[0].id");
      await click(`#${first}`);
      await until(`document.querySelector(${JSON.stringify(panel + ' .rich-input')})?.textContent === '保留这段草稿'`);
      // 模式、模型和思考强度都必须使用该标签绑定的 ID。
      await click(panel + " .mode-pill"); await click(panel + " .mode-option:nth-of-type(4)");
      await until("chatFixture.state('panel-1').session.mode === 'plan'");
      assert.equal(await evaluate("chatFixture.state('main-chat').session.mode"), "agent");
      await click(panel + " .model-pill");
      await until(`Array.from(document.querySelectorAll(${JSON.stringify(panel + ' button')})).some(b => b.textContent.includes('Model Two'))`);
      await evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(panel + ' button')})).find(b => b.textContent.includes('Model Two')).click()`);
      await until("chatFixture.state('panel-1').session.modelId === 'two'");
      assert.equal(await evaluate("chatFixture.state('main-chat').session.modelId"), "one");
      await click(panel + " .model-choice-pill:not(.model-pill)");
      await until(`document.querySelector(${JSON.stringify(panel + ' .thinking-slider-input')})`);
      await evaluate(`(() => {const el = document.querySelector(${JSON.stringify(panel + ' .thinking-slider-input')}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '3'); el.dispatchEvent(new Event('input', {bubbles:true}));})()`);
      await until("chatFixture.state('panel-1').session.thinkingLevel === 'high'");
      assert.equal(await evaluate("chatFixture.state('main-chat').session.thinkingLevel"), "medium");
      // Ultra 提示只由滑杆切入触发：到期后、尚未到期时重新打开都不能重播。
      const thinkingValue = `document.querySelector(${JSON.stringify(panel + ' .thinking-level-value')})?.textContent`;
      const setThinkingSlider = value => evaluate(`(() => {const el = document.querySelector(${JSON.stringify(panel + ' .thinking-slider-input')}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(String(value))}); el.dispatchEvent(new Event('input', {bubbles:true}));})()`);
      await setThinkingSlider(4);
      await until(`${thinkingValue} === '更快使用算力'`);
      await until(`${thinkingValue} === 'Ultra'`);
      await click(panel + " .model-choice-pill:not(.model-pill)");
      await until(`!document.querySelector(${JSON.stringify(panel + ' .thinking-popover')})`);
      await click(panel + " .model-choice-pill:not(.model-pill)");
      await until(`document.querySelector(${JSON.stringify(panel + ' .thinking-popover')})`);
      assert.equal(await evaluate(thinkingValue), "Ultra");
      await setThinkingSlider(3);
      await until(`${thinkingValue} === '高'`);
      await setThinkingSlider(4);
      await until(`${thinkingValue} === '更快使用算力'`);
      await click(panel + " .model-choice-pill:not(.model-pill)");
      await until(`!document.querySelector(${JSON.stringify(panel + ' .thinking-popover')})`);
      await click(panel + " .model-choice-pill:not(.model-pill)");
      await until(`document.querySelector(${JSON.stringify(panel + ' .thinking-popover')})`);
      assert.equal(await evaluate(thinkingValue), "Ultra");
      await setThinkingSlider(3);
      await until(`${thinkingValue} === '高'`);
      await click(panel + " .model-choice-pill:not(.model-pill)");
      await evaluate("chatFixture.changeMain()");
      await until("document.querySelector('.main-stage-pane > .main-chat-view .chat-active-title')?.textContent === '另一条主聊天'");
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(panel + ' .rich-input')}).textContent`), "保留这段草稿");
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(panel + ' .chat-active-title')}).textContent`), "第一条独立聊天");
      await evaluate("document.documentElement.dataset.scheme = 'dark'; document.documentElement.dataset.theme = 'midnight'");
      await capture("chat-dark");
      await evaluate("document.documentElement.style.setProperty('--workbench-width', '360px')");
      await evaluate("new Promise(done => setTimeout(done, 300))");
      assert.equal(await evaluate(`(() => {const el = document.querySelector(${JSON.stringify(panel)}); return el.scrollWidth <= el.clientWidth;})()`), true);
      assert.equal(await evaluate(`Math.round(document.querySelector(${JSON.stringify(panel)}).getBoundingClientRect().width)`), 360);
      assert.equal(await evaluate(`(() => {const view = document.querySelector(${JSON.stringify(panel)}).getBoundingClientRect(); const send = document.querySelector(${JSON.stringify(panel + ' .send')}).getBoundingClientRect(); return send.left >= view.left && send.right <= view.right && send.bottom <= view.bottom;})()`), true);
      await capture("chat-narrow");
      if (process.env.VELA_WORKBENCH_CHAT_CAPTURE) {
        win.setContentSize(2880, 1800);
        win.webContents.setZoomFactor(2);
        await capture("chat-zoom-200");
        win.webContents.setZoomFactor(1);
        win.setContentSize(1440, 900);
      }
      // 同一对话在主区与 Panel 同时打开时，重新发送会同步替换两处历史。
      await evaluate("document.documentElement.style.removeProperty('--workbench-width'); window.vela.switchConversation('panel-1')");
      const main = '.main-stage-pane > .main-chat-view';
      await until(`document.querySelector(${JSON.stringify(main)})?.textContent.includes('第一条独立聊天')`);
      assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(main + ' .user-msg-container')}).length`), 1);
      assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(panel + ' .user-msg-container')}).length`), 1);
      // 时间、复制和编辑默认隐藏；消息、间隙和操作栏悬停都保持显示，且只影响当前消息。
      const actions = view => `getComputedStyle(document.querySelector(${JSON.stringify(view + ' .user-message-actions')}))`;
      const movePointer = async (selector, atGap = false) => {
        const point = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.right - 12), y: Math.round(${atGap ? 'r.bottom + 4' : 'r.top + r.height / 2'}) }; })()`);
        win.webContents.sendInputEvent({ type: 'mouseMove', ...point });
      };
      await evaluate("document.activeElement?.blur()");
      win.webContents.sendInputEvent({ type: 'mouseMove', x: 0, y: 0 });
      for (const view of [main, panel]) {
        await until(`${actions(view)}.opacity === '0'`);
        assert.equal(await evaluate(`${actions(view)}.pointerEvents`), 'none');
      }
      // Switching the main conversation can restore a collapsed workbench. Hover only once it is on screen.
      await evaluate("document.querySelector('.main-stage-pane > .main-chat-view .workbench-expand')?.click()");
      await until(`document.querySelector(${JSON.stringify(panel + ' .user-bubble')}).getBoundingClientRect().right <= innerWidth && !document.querySelector('.workbench-clip.is-animating')`);
      await movePointer(panel + ' .user-bubble');
      await until(`${actions(panel)}.opacity === '1'`);
      assert.equal(await evaluate(`${actions(main)}.opacity`), '0');
      await movePointer(panel + ' .user-bubble', true);
      assert.equal(await evaluate(`${actions(panel)}.opacity`), '1');
      await movePointer(panel + ' .user-message-actions');
      assert.equal(await evaluate(`${actions(panel)}.pointerEvents`), 'auto');
      await capture('user-actions-hover');
      win.webContents.sendInputEvent({ type: 'mouseMove', x: 0, y: 0 });
      await until(`${actions(panel)}.opacity === '0'`);
      // 隐藏的按钮仍在 Tab 顺序里，键盘聚焦后整排显示。
      await evaluate(`document.querySelector(${JSON.stringify(panel + " .user-message-action[aria-label='复制消息']")}).focus()`);
      await until(`${actions(panel)}.opacity === '1'`);
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
      await until(`document.activeElement === document.querySelector(${JSON.stringify(panel + " .user-message-action[aria-label='修改消息']")})`);
      await evaluate("document.activeElement.blur()");
      await until(`${actions(panel)}.opacity === '0'`);
      await movePointer(main + ' .user-bubble');
      await until(`${actions(main)}.opacity === '1'`);
      assert.equal(await evaluate(`${actions(panel)}.opacity`), '0');
      await click(panel + " .user-message-action[aria-label='修改消息']");
      await until(`document.querySelector(${JSON.stringify(panel + ' .user-message-editor textarea')})`);
      await input(panel + " .user-message-editor textarea", "修改后的独立聊天");
      await click(panel + " .user-edit-submit");
      await until(`document.querySelector(${JSON.stringify(main)})?.textContent.includes('修改后的独立聊天')`);
      await until(`!document.querySelector(${JSON.stringify(main)})?.textContent.includes('第一条独立聊天')`);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(panel)}).textContent.includes('独立回复只在右侧出现。')`), false);
      await evaluate("chatFixture.finish('panel-1')");
      await click(main + " .user-message-action[aria-label='修改消息']");
      await until(`document.querySelector(${JSON.stringify(main + ' .user-message-editor textarea')})`);
      await input(main + " .user-message-editor textarea", "从主区再次修改");
      await click(main + " .user-edit-submit");
      await until(`document.querySelector(${JSON.stringify(panel)})?.textContent.includes('从主区再次修改')`);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(panel)}).textContent.includes('修改后的独立聊天')`), false);
      await evaluate("chatFixture.finish('panel-1'); chatFixture.changeMain()");
      // 方向键切换标签保留标准 tablist 语义。
      await evaluate(`document.getElementById(${JSON.stringify(first)}).dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight', bubbles:true}))`);
      await until("document.activeElement.matches('.workbench-tab[aria-selected=true]')");
      assert.equal(await evaluate("document.querySelectorAll('.workbench-tab[aria-selected=true]').length"), 1);
      // 创建失败可重试，关闭待创建标签不会在请求完成后重新出现。
      await newTab(); await evaluate("chatFixture.failCreate = true"); await click(chatOption);
      await until("[...document.querySelectorAll('.window-toast-message[role=alert]')].some(el => el.textContent === '新建对话失败')");
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(chatOption)}).disabled`), false);
      await evaluate("chatFixture.failCreate = false; chatFixture.deferCreate = true"); await click(chatOption);
      await until("document.querySelector('.start-options[aria-busy=true]')");
      await click(".workbench-tab-close:last-child");
      await evaluate("chatFixture.releaseCreate()");
      await until("chatFixture.calls.filter(c => c.name === 'create').length === 4");
      await evaluate("new Promise(done => setTimeout(done, 200))");
      assert.equal(await evaluate("document.querySelectorAll('.panel-chat-view').length"), 2);
      assert.equal(await evaluate("chatFixture.calls.filter(c => c.name === 'abort').length"), 1);
      // 关闭已创建标签只移除视图，仍保留历史与另一条聊天。
      await click(".workbench-tab-close:first-child");
      await until("document.querySelectorAll('.panel-chat-view').length === 1");
      assert.equal(await evaluate("chatFixture.state().conversations.some(c => c.id === 'panel-1')"), true);
      await input(panel + " .rich-input", "关闭标签后继续运行"); await click(panel + " .send");
      await until("chatFixture.state('panel-2').session.status === 'streaming'");
      await click(".workbench-tab-close");
      await until("!document.querySelector('.workbench-panel')");
      assert.equal(await evaluate("chatFixture.state('panel-2').session.status"), "streaming");
      assert.equal(await evaluate("chatFixture.calls.filter(c => c.name === 'abort').length"), 1);
      // 最后一个入口在退出动画中完成创建，也不能重新打开面板。
      await newTab(); await click(chatOption);
      await until("document.querySelector('.start-options[aria-busy=true]')");
      await click(".workbench-tab-close");
      await evaluate("chatFixture.releaseCreate()");
      await until("!document.querySelector('.workbench-panel')");
      await evaluate("new Promise(done => setTimeout(done, 220))");
      assert.equal(await evaluate("document.querySelector('.workbench-panel') === null"), true);
      for (const [locale, label] of [["en", "Subagent directory"], ["zh-TW", "子代理目錄"], ["ja", "サブエージェント一覧"], ["ko", "하위 에이전트 목록"]]) {
        await win.loadFile(join(temporary, "index.html"), { query: { locale } });
        await until("document.querySelector('.main-chat-view')"); await newTab();
        assert.equal(await evaluate(`document.querySelector(${JSON.stringify(directoryOption + ' .start-option-title')}).textContent`), label);
      }
      // The default combined picker shares the panel's choices and keeps both pages within the narrow pane.
      await evaluate("localStorage.removeItem('vela.combinedModelPicker')");
      await win.loadFile(join(temporary, "index.html"));
      await until("document.querySelector('.chat-active-title')?.textContent === '主聊天'");
      await newTab(); await click(chatOption);
      await until(`document.querySelector(${JSON.stringify(panel + ' .combined-model-pill')})?.textContent.includes('Model One')`);
      await evaluate("document.documentElement.style.setProperty('--workbench-width', '360px'); document.documentElement.dataset.scheme = 'dark'; document.documentElement.dataset.theme = 'midnight'");
      const combinedPill = panel + " .combined-model-pill";
      const combinedPopover = panel + " .combined-model-popover";
      const openInterface = async () => {
        await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key:',', code:'Comma', metaKey:true }))");
        await until("document.querySelector('.settings-nav-item')");
        await evaluate("[...document.querySelectorAll('.settings-nav-item')].find(n => n.textContent === '界面').click()");
        await until("document.querySelector('[data-setting-id=\"info-layout\"]')");
      };
      await openInterface();
      assert.equal(await evaluate('document.querySelector(\'[data-setting-id="combined-model-picker"]\')'), null);
      await click(".nav-history-buttons button:first-child");
      await until("!document.querySelector('.settings-view')");
      await click(combinedPill);
      await until(`${thinkingValue} === '中'`);
      assert.equal(await evaluate(`document.querySelectorAll(${JSON.stringify(panel + ' .model-choice-pill')}).length`), 1);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(panel + ' .thinking-model-label')}).textContent`), "Model One");
      await capture("combined-reasoning");
      await setThinkingSlider(1);
      await until("chatFixture.state('panel-1').session.thinkingLevel === 'low'");
      const motion = await evaluate(`(() => {
        const frame = window.openPickerPanel = document.querySelector(${JSON.stringify(combinedPopover)});
        frame.querySelector('.combined-thinking-heading').click();
        return new Promise(done => requestAnimationFrame(() => {
          const properties = ['height', 'transform'];
          const animated = [frame, frame.firstElementChild].flatMap((el, index) => el.getAnimations()
            .filter(animation => animation.effect.getKeyframes().some(keyframe => properties[index] in keyframe && !(animation instanceof CSSTransition))));
          if (${Boolean(process.env.VELA_WORKBENCH_CHAT_CAPTURE)}) {
            animated.forEach(animation => { animation.pause(); animation.currentTime = 65; });
          }
          done({ active: animated.length, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches });
        }));
      })()`);
      assert.equal(motion.active, motion.reduced ? 0 : 2);
      if (motion.active && process.env.VELA_WORKBENCH_CHAT_CAPTURE) {
        await capture("combined-transition");
        await evaluate("window.openPickerPanel.getAnimations({subtree:true}).filter(a => a.playState === 'paused').forEach(a => a.finish())");
      }
      await until(`document.querySelector(${JSON.stringify(combinedPopover + ' .menu-row[aria-current=true]')})?.textContent.includes('Model One')`);
      assert.equal(await evaluate(`window.openPickerPanel === document.querySelector(${JSON.stringify(combinedPopover)})`), true);
      assert.deepEqual(await evaluate(`Array.from(window.openPickerPanel.querySelectorAll('.menu-row'), n => n.textContent)`), ["Model One", "Model Two", "unnamed"]);
      assert.equal(await evaluate("window.openPickerPanel.querySelectorAll('input, .menu-footer-btn').length"), 0);
      await capture("combined-models");
      assert.equal(await evaluate(`(() => { const frame = document.querySelector(${JSON.stringify(panel)}).getBoundingClientRect(); const popover = window.openPickerPanel.getBoundingClientRect(); return popover.left >= frame.left && popover.right <= frame.right; })()`), true);
      await click(panel + " .combined-model-back");
      await until(`${thinkingValue} === '低'`);
      await click(panel + " .combined-thinking-heading");
      await until(`document.activeElement === document.querySelector(${JSON.stringify(combinedPopover + ' .combined-model-back')})`);
      await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
      await until(`${thinkingValue} === '低'`);
      await click(panel + " .combined-thinking-heading");
      await click(combinedPopover + " .menu-row:not([aria-current])");
      await until("chatFixture.state('panel-1').session.modelId === 'two'");
      await until(`document.querySelector(${JSON.stringify(combinedPopover + ' .thinking-model-label')})?.textContent === 'Model Two'`);
      assert.equal(await evaluate(`window.openPickerPanel === document.querySelector(${JSON.stringify(combinedPopover)})`), true);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(combinedPill)}).getAttribute('aria-expanded')`), "true");
      assert.equal(await evaluate(thinkingValue), "中");
      assert.match(await evaluate(`document.querySelector(${JSON.stringify(combinedPill)}).textContent`), /Model Two/);
      await setThinkingSlider(1);
      await until("chatFixture.state('panel-1').session.thinkingLevel === 'minimal'");
      await evaluate("localStorage.setItem('vela.combinedModelPicker', 'false')");
      await win.loadFile(join(temporary, "index.html"));
      await until(`document.querySelectorAll(${JSON.stringify(main + ' .model-choice-pill')}).length === 2`);
      await evaluate("localStorage.removeItem('vela.combinedModelPicker')");
      console.log("PASS combined picker adjusts effort, navigates to configured models, stays hidden in Settings, and honors config override to separate controls");
      await evaluate("localStorage.setItem('vela.workbenchSplit', 'true'); localStorage.setItem('vela.navLayout', JSON.stringify('rail'))");
      await win.loadFile(join(temporary, "index.html"));
      await until("document.querySelector('.main-chat-view')");
      await newTab();
      await newTab();
      await until("document.querySelectorAll('.workbench-tab').length === 2");
      await evaluate("document.querySelector('.workbench-tab[aria-selected=true]').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown', altKey:true, shiftKey:true, bubbles:true}))");
      await until("document.querySelectorAll('.workbench-group').length === 2");
      await evaluate("document.querySelector('.workbench-split-handle').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))");
      const groups = () => evaluate("({tabs: Array.from(document.querySelectorAll('.workbench-group'), g => [g.dataset.workbenchPane, g.querySelector('.workbench-tab').id]), ratio: document.querySelector('.workbench-split-handle').ariaValueNow})");
      const splitGroups = await groups();
      // Reload rather than starting a fresh fixture: verify real pane membership and a non-default divider.
      const savedPanes = `Array.from(document.querySelectorAll('.workbench-group'), g => [g.dataset.workbenchPane, ...Array.from(g.querySelectorAll('.workbench-tab'), t => t.id.split('-tab-').at(-1))])`;
      const savedGroups = await evaluate(savedPanes);
      await evaluate('location.reload()');
      await until(`document.querySelector('.workbench-split-handle')?.ariaValueNow === ${JSON.stringify(splitGroups.ratio)} && JSON.stringify(${savedPanes}) === ${JSON.stringify(JSON.stringify(savedGroups))}`);
      const reloadedGroups = await groups();
      await click(".workbench-fullscreen-button");
      await until("document.querySelectorAll('.workbench-tabpanel:not(.is-inactive)').length === 2 && document.querySelector('.workbench-restore')");
      assert.deepEqual(await groups(), reloadedGroups);
      assert.equal(await evaluate("document.querySelectorAll('.workbench-pinned-chat, .workbench-restore').length"), 2);
      await capture("fullscreen-split");
      await evaluate("document.querySelector('.workbench-split-handle').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))");
      await until("document.querySelector('.workbench-split-handle').ariaValueNow === '50'");
      const fullscreenGroups = await groups();
      // The real start-tab host must create a fresh sibling when the pane has only one tab.
      await click(".workbench-group.is-focused .workbench-pane-actions");
      await click(".workbench-pane-menu button:first-child");
      await until("document.querySelectorAll('.workbench-tabpanel:not(.is-inactive) .start-view').length === 3");
      await capture("fullscreen-three-panes");
      await click(".workbench-group.is-focused .workbench-tab-close");
      await until("document.querySelectorAll('.workbench-group').length === 2");
      assert.deepEqual(await groups(), fullscreenGroups);
      win.setSize(900, 900);
      await until(`innerWidth <= 900 && ${fillsWorkspace}`);
      await until("document.querySelector('.workbench-fullscreen.nav-rail-layout.left-collapsed .nav-rail').clientWidth > 0");
      await click(expandSidebar);
      await until(sidebarUsable);
      await click(".workbench-pinned-chat");
      await until("document.querySelector('.showing-pinned-chat .workbench-chat-actions') && !document.querySelector('.workbench-split-handle')");
      assert.equal(await evaluate("document.querySelectorAll('.workbench-split-preview .workbench-tab').length"), 2);
      assert.equal(await evaluate("document.querySelector('.workbench-preview-more')"), null);
      win.setContentSize(1280, 840);
      await evaluate(`(async () => {
        await window.vela.prompt("长表格");
        const rows = Array.from({length: 48}, (_, i) => "| Item " + i + " | " + i + " |");
        chatFixture.emit({type:"text_delta", conversationId:"main-chat", delta:["", "", "| Item | Value |", "| --- | --- |", ...rows, "", "End of table"].join("\\n")});
      })()`);
      const pinned = ".showing-pinned-chat > .main-chat-view";
      await until(`document.querySelector(${JSON.stringify(pinned + " table")})?.rows.length >= 48`);
      const composerLayout = await evaluate(`(() => {
        const chat = document.querySelector(${JSON.stringify(pinned)});
        const scroll = chat.querySelector(".chat-scroll-area");
        return { composerBottom: chat.querySelector(".floating-input-card").getBoundingClientRect().bottom,
          viewportBottom: innerHeight, scrollable: scroll.scrollHeight > scroll.clientHeight };
      })()`);
      assert.ok(composerLayout.composerBottom <= composerLayout.viewportBottom && composerLayout.scrollable, JSON.stringify(composerLayout));
      const pinnedTitle = "document.querySelector('.workbench-pinned-chat')?.textContent";
      await until(`${pinnedTitle} === '长表格'`);
      assert.equal(await evaluate(`document.querySelector('${pinned} .chat-title-group')`), null);
      await click('.workbench-pinned-rename');
      await until("document.activeElement.matches('.rename-conversation-dialog input') && document.activeElement.value === '长表格'");
      await win.webContents.insertText('统一深色模式预览区背景');
      await click('.rename-conversation-save');
      await until(`${pinnedTitle} === '统一深色模式预览区背景' && !document.querySelector('.rename-conversation-dialog')`);
      await capture("fullscreen-chat-long-table");
      await click(".workbench-restore");
      await until("document.querySelectorAll('.workbench-group').length === 2");
      assert.deepEqual(await groups(), fullscreenGroups);
      await until("document.querySelector('.main-stage-pane > .main-chat-view .chat-title-rename')?.textContent === '统一深色模式预览区背景' && !document.querySelector('.workbench-pinned-chat')");
      await click(".workbench-fullscreen-button");
      await until(`document.querySelector('${expandedFloat} table')?.rows.length >= 48`);
      await checkSettingsResize();
      await click(".floating-composer-options");
      await checkContextUsage();
      await click(".floating-composer-options");
      assert.ok(await evaluate(`(() => {
        const chat = document.querySelector('${expandedFloat}'), scroll = chat.querySelector(".chat-scroll-area");
        return scroll.scrollHeight > scroll.clientHeight && scroll.getBoundingClientRect().bottom <= chat.querySelector(".rich-input").getBoundingClientRect().top;
      })()`));
      await evaluate("chatFixture.finish('main-chat')");
      await checkCollapsed();
      await doubleClickHeader();
      await evaluate("chatFixture.changeMain()");
      await until("document.querySelector('.floating-chat-header .chat-active-title')?.textContent === '另一条主聊天'");
      await checkCollapsed();
      await click(".workbench-tab-close");
      await until("document.querySelectorAll('.workbench-tab').length === 1");
      await click(".workbench-tab-close");
      await until("!document.querySelector('.workbench-panel') && !document.querySelector('.workbench-fullscreen') && document.querySelector('.main-chat-view').clientWidth > 0");
      console.log("PASS workbench fullscreen, pinned chat, numbered shortcuts, draft retention, split restoration and last-tab close");
      const frame = () => evaluate("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))");
      const titleSelectors = scope => ({
        scroller: JSON.stringify(`${scope} .chat-scroll-area`),
        header: JSON.stringify(`${scope} > .main-chat-header`),
        fade: JSON.stringify(`${scope} > .chat-transcript-title-fade.pane-info-header`),
      });
      const checkTitleLayout = async (scope, label, hasTabs) => {
        const { scroller, header, fade } = titleSelectors(scope);
        await until(`document.querySelector(${JSON.stringify(scope + ' .agent-reply-prose a')})`);
        await until("[...document.querySelectorAll('.app-screen-main, .workbench-panel, .workbench-tabpanel:not(.is-inactive)')].every(el => el.getAnimations().length === 0)");
        await evaluate(`document.querySelector(${scroller}).scrollTop = 0`);
        await frame();
        const layout = await evaluate(`(() => {
          const scroll = document.querySelector(${scroller}), header = document.querySelector(${header});
          const tabs = header.parentElement.querySelector(':scope > .conversation-view-tabs');
          const first = scroll.querySelector('.user-msg-container').getBoundingClientRect();
          const shade = document.querySelector(${fade});
          return { top: header.getBoundingClientRect().top, bottom: (tabs ?? header).getBoundingClientRect().bottom,
            scrollTop: scroll.getBoundingClientRect().top, first: first.top, hasTabs: Boolean(tabs),
            divider: tabs ? getComputedStyle(tabs).borderBottomWidth : null,
            indicator: tabs?.querySelector('.tab-indicator').getBoundingClientRect().width,
            scrollPaddingTop: parseFloat(getComputedStyle(scroll).scrollPaddingTop),
            legacyFade: getComputedStyle(header, '::before').content,
            tail: parseFloat(getComputedStyle(shade, '::before').height) - shade.offsetHeight };
        })()`);
        assert.ok(Math.abs(layout.top - layout.scrollTop) <= 1 && layout.first >= layout.bottom + layout.tail - 1 && layout.tail > 0,
          `${label}: viewport and first message should straddle the fixed heading (${JSON.stringify(layout)})`);
        assert.equal(layout.hasTabs, hasTabs, `${label}: correct inner heading structure`);
        if (hasTabs) {
          assert.equal(layout.divider, '0px', `${label}: the floating tabs have no full-width divider`);
          assert.ok(layout.indicator > 0, `${label}: the selection underline remains visible`);
        }
        assert.ok(Math.abs(layout.scrollPaddingTop - (layout.bottom - layout.top + layout.tail)) <= 1,
          `${label}: scroll padding includes the title, optional tabs, and fade tail (${JSON.stringify(layout)})`);
        assert.equal(layout.legacyFade, 'none', `${label}: the shared fade must not stack with the window-title fade`);
        return layout;
      };
      const checkInnerTitle = async (scope, mode, hasTabs) => {
        const query = suffix => JSON.stringify(`${scope} ${suffix}`);
        const { scroller, header, fade } = titleSelectors(scope);
        const label = `${mode}: ${scope}`;
        const layout = await checkTitleLayout(scope, label, hasTabs);
        const actions = `${scope} .chat-actions-anchor > button`;
        assert.ok(await hitCenter(actions), `${label}: title action accepts pointer hits`);
        const rename = scope === pinned ? '.workbench-pinned-rename' : `${scope} .chat-title-rename`;
        assert.ok(await hitCenter(rename), `${label}: rename is above the fade`);

        const point = await evaluate(`(() => {
          const r = document.querySelector(${header}).getBoundingClientRect();
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 4) };
        })()`);
        assert.ok(await evaluate(`document.querySelector(${scroller}).contains(document.elementFromPoint(${point.x}, ${point.y}))`),
          `${label}: unoccupied heading area passes pointer hits to the transcript`);
        await evaluate(`document.querySelector(${scroller}).addEventListener('scrollend', event => { event.target.dataset.wheelSettled = 'true'; }, { once: true })`);
        win.webContents.sendInputEvent({ type: 'mouseWheel', ...point, deltaX: 0, deltaY: -120, canScroll: true });
        await until(`(() => { const scroll = document.querySelector(${scroller}); return scroll.scrollTop > 0 && scroll.dataset.wheelSettled; })()`);
        assert.equal(await evaluate(`document.querySelector(${header}).getBoundingClientRect().top`), layout.top, label);

        // Paint a solid probe behind the title. The captured Electron pixels must be
        // closer to paper at the top, partially blended in the middle, and untouched below.
        const reply = query('.agent-reply-prose');
        const probe = await evaluate(`(() => {
          const scroll = document.querySelector(${scroller}), reply = document.querySelector(${reply});
          reply.style.backgroundColor = 'rgb(240, 32, 120)';
          const top = scroll.getBoundingClientRect().top;
          scroll.scrollTop += reply.getBoundingClientRect().top - top + 12;
          const r = reply.getBoundingClientRect();
          return { x: Math.round(r.left + r.width * .7), y: Math.round(top) };
        })()`);
        const sample = async () => {
          const height = Math.ceil(layout.bottom - probe.y + layout.tail + 8);
          const pixels = (await win.webContents.capturePage({ x: probe.x, y: probe.y, width: 1, height })).toBitmap({ scaleFactor: 1 });
          // The outer workbench tab strip has its own tail in borderless mode.
          const rows = [Math.ceil(layout.tail + 4), Math.round((layout.bottom - probe.y) * .65), height - 2];
          return rows.map(y => pixels.subarray(y * 4, y * 4 + 3));
        };
        await frame();
        const withFade = await sample();
        await evaluate(`document.querySelector(${fade}).style.visibility = 'hidden'`);
        await frame();
        const noFade = await sample();
        await evaluate(`document.querySelector(${fade}).style.removeProperty('visibility'); document.querySelector(${reply}).style.removeProperty('background-color')`);
        const [near, middle, far] = withFade.map((pixel, i) => [0, 1, 2].reduce((n, c) => n + Math.abs(pixel[c] - noFade[i][c]), 0));
        assert.ok(near > middle + 10 && middle > far + 10 && far < 5,
          `${label}: pixel fade ${[near, middle, far]}, with ${withFade.map(p => [...p].join('/'))}, without ${noFade.map(p => [...p].join('/'))}`);

        await evaluate(`document.querySelector(${JSON.stringify(actions)}).focus({ preventScroll: true })`);
        const key = keyCode => {
          win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
          win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
        };
        key('Down');
        const menuItem = `${scope} .chat-actions-menu [role=menuitem]:first-child`;
        await until(`document.activeElement.matches(${JSON.stringify(menuItem)})`);
        await until(`document.querySelector(${JSON.stringify(menuItem)})?.getAnimations().length === 0`);
        assert.ok(await hitCenter(menuItem), `${label}: menu is above tabs and transcript`);
        key('Escape');
        await until(`document.activeElement.matches(${JSON.stringify(actions)})`);

        const before = query('a[href="https://example.test/before"]');
        const target = query('a[href="https://example.test/target"]');
        await evaluate(`(() => {
          const scroll = document.querySelector(${scroller}), target = document.querySelector(${target});
          scroll.scrollTop += target.getBoundingClientRect().top - ${layout.top + 10};
          document.querySelector(${before}).focus({ preventScroll: true });
        })()`);
        key('Tab');
        await until(`document.activeElement === document.querySelector(${target})`);
        assert.ok(await evaluate(`document.activeElement.getBoundingClientRect().top >= ${layout.bottom + layout.tail - 1}`),
          `${label}: Tab brings transcript focus below the opaque and fading area`);
        assert.ok(await hitCenter(`${scope} .rich-input`), `${label}: composer stays accessible`);
      };
      for (const mode of ['ordinary', 'borderless', 'ordinary-classic']) {
        win.setContentSize(1440, 900);
        await win.loadFile(join(temporary, 'index.html'), { query: { titlebar: mode } });
        const main = '.main-stage-pane > .main-chat-view';
        await until(`document.querySelector(${JSON.stringify(main + ' .agent-reply-prose a')})`);
        assert.equal(await evaluate("Boolean(document.querySelector('.vela-window.borderless-interface'))"), mode === 'borderless');
        const mainLayout = await evaluate(`(() => {
          const chat = document.querySelector(${JSON.stringify(main)});
          const heading = chat.querySelector(':scope > .main-chat-header');
          return {
            overlap: heading.getBoundingClientRect().bottom - chat.querySelector('.chat-scroll-area').getBoundingClientRect().top,
            windowFade: getComputedStyle(heading, '::before').content !== 'none',
            innerFade: getComputedStyle(chat.querySelector(':scope > .chat-transcript-title-fade')).display !== 'none',
            divider: chat.querySelector(':scope > .conversation-view-tabs') ? getComputedStyle(chat.querySelector(':scope > .conversation-view-tabs')).borderBottomWidth : null,
          };
        })()`);
        assert.equal(mainLayout.overlap > 1, mode === 'borderless', 'main window keeps its existing layout');
        assert.equal(mainLayout.windowFade, mode === 'borderless', 'main window keeps its existing title fade');
        assert.equal(mainLayout.innerFade, false, 'the inner fade does not paint in the main window');
        if (mode === 'ordinary-classic') assert.equal(mainLayout.divider, '1px', 'the regular main tab row retains its divider');
        await newTab();
        await click(chatOption);
        await until(`document.querySelector(${JSON.stringify(panel + ' .rich-input')})`);
        assert.equal(await evaluate(`document.querySelector(${JSON.stringify(panel + ' .chat-transcript-title-fade')})`), null,
          'empty chats do not run under the title');
        await evaluate("chatFixture.loadTitlebarHistory('panel-1')");
        await checkInnerTitle(panel, mode, true);
        await click(`${panel} [data-tab-key="trace"]`);
        await until(`document.querySelector(${JSON.stringify(panel + ' .trace-view')})`);
        assert.equal(await evaluate(`document.querySelector(${JSON.stringify(panel + ' .chat-transcript-title-fade')})`), null,
          'trace retains its own layout');
        assert.equal(await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(panel + ' > .conversation-view-tabs')})).borderBottomWidth`), '1px',
          'the detail tab row retains its divider');
        await click(`${panel} [data-tab-key="chat"]`);

        await click('.workbench-fullscreen-button');
        await until("document.querySelector('[data-floating-chat] .rich-input')");
        assert.equal(await evaluate("document.querySelector('[data-floating-chat] .chat-transcript-title-fade')"), null);
        await click('.workbench-pinned-chat');
        // Fullscreen hosts the chat actions in the tab bar: no inner heading row, no project-folder link.
        const bar = '.workbench-tabbar .workbench-chat-actions';
        assert.equal(await evaluate(`document.querySelector(${JSON.stringify(pinned + ' > .main-chat-header')})`), null, `${mode}: pinned chat has no heading row`);
        assert.equal(await evaluate(`document.querySelector(${JSON.stringify(pinned + ' > .chat-transcript-title-fade')})`), null, `${mode}: pinned chat has no title fade`);
        assert.equal(await evaluate(`document.querySelector(${JSON.stringify(bar + ' .chat-project-context')})`), null, `${mode}: the folder button is hidden in the tab bar`);
        assert.ok(await hitCenter(`${bar} .chat-actions-anchor > button`), `${mode}: tab-bar action accepts pointer hits`);
        await click(`${bar} .chat-actions-anchor > button`);
        await until(`document.querySelector(${JSON.stringify(bar + ' .chat-actions-menu')})`);
        const menuBelowBar = await evaluate(`(() => { const items = document.querySelectorAll(${JSON.stringify(bar + ' .chat-actions-menu button')}), menu = items[items.length - 1];
          const { x, y, width, height } = menu.getBoundingClientRect();
          return { below: y + height > document.querySelector('.workbench-tabbar').getBoundingClientRect().bottom + 1, hit: menu.contains(document.elementFromPoint(x + width / 2, y + height / 2)) }; })()`);
        assert.deepEqual(menuBelowBar, { below: true, hit: true }, `${mode}: the actions menu escapes the tab bar and stays clickable`);
        await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
        await click(`${bar} .chat-header-actions button[aria-label="展开信息卡片"]`);
        const card = `${pinned} .info-card-stack:not([data-concealed]) .info-card-title`;
        await until(`document.querySelector(${JSON.stringify(card)})`);
        await until(`parseFloat(getComputedStyle(document.querySelector(${JSON.stringify(card)})).getPropertyValue('--info-drawer-open')) >= .99`);
        assert.ok(await evaluate(`document.querySelector(${JSON.stringify(card)}).getBoundingClientRect().top > document.querySelector('.workbench-tabbar').getBoundingClientRect().bottom`));
        assert.ok(await hitCenter(card), `${mode}: pinned info cards stay interactive below the tab bar`);
        console.log(`PASS ${mode} workbench and pinned-chat title fade, scroll, menus, keyboard focus and information cards`);
      }
      win.setContentSize(1440, 900);
      await runHomePickers();
      assert.equal(errors.length, 0, errors.join("\n"));
      console.log("PASS chat creation, isolated streams/controls, shared rewind history, retained drafts, keyboard tabs, failure/retry and close races");
      win.destroy(); app.exit(0);
    } catch (error) {
      console.error(error);
      console.error(await evaluate("JSON.stringify({titles: [...document.querySelectorAll('.chat-active-title')].map(el => el.textContent), main: document.querySelector('.main-stage-pane')?.className, text: document.body.textContent.slice(-1800)})"));
      await capture("failure"); win.destroy(); app.exit(1);
    }
  });
}

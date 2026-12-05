/** Bottts 头像：真实 Electron 加载、跨界面同图、状态与面板切换，完全离线。 */
import { readStyles } from "./read-styles.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(resolve(here, "../package.json"));
const firstId = "1612940d-b11d-41b0-a34c-9a6b8de2b863";
const secondId = "f9482896-3d88-490f-99b6-95472ebfbbfa";

if (!process.versions.electron) {
  const temporary = mkdtempSync(join(tmpdir(), "vela-agent-avatar-"));
  try {
    const { build } = await import("esbuild");
    await build({
      stdin: { contents: `
        import React, { useState } from 'react';
        import { createRoot } from 'react-dom/client';
        import { flushSync } from 'react-dom';
        import { AgentWorkspaceProvider } from './apps/desktop/src/renderer/components/AgentPanel';
        import { WorkbenchPanel } from './apps/desktop/src/renderer/components/WorkbenchPanel';
        import { ToolCard } from './apps/desktop/src/renderer/components/ToolCard';
        import { infoCardDefinitions } from './apps/desktop/src/renderer/components/info-cards/InfoCardContents';
        import { AppLocaleProvider, setActiveLocale } from './apps/desktop/src/renderer/locale';
        import { useTurnReview } from './apps/desktop/src/renderer/hooks/useTurnReview';
        import { createMessageStore, messageScope } from './apps/desktop/src/renderer/hooks/message-store';
        const root = createRoot(document.getElementById('root'));
        const noop = () => {};
        const firstId = ${JSON.stringify(firstId)};
        const secondId = ${JSON.stringify(secondId)};
        const initial = [
          {id: firstId, path: '/root/review', name: 'review', kind: 'general', status: 'running',
            model: {provider: 'test', modelId: 'Test model'}, effectiveThinkingLevel: 'high', outputSpeed: 48},
          {id: secondId, path: '/root/research', name: 'research', kind: 'explore', status: 'paused'},
        ].map((agent, index) => ({
          ...agent, parentId: 'root', depth: 1, task: '检查头像与运行状态', steps: [], mutated: false,
          finalText: Array(24).fill('检查完成').join('\\n\\n'), error: null,
          usage: {input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2},
          activeMs: 1000, runningSince: agent.status === 'running' ? Date.now() : null,
          pauseRequested: false, createdAt: index + 1, updatedAt: index + 1,
        }));
        const tools = initial.map(agent => ({id: 'spawn-' + agent.id, name: 'spawn_agent', status: 'done',
          activity: {agentId: agent.id, agentPath: agent.path, agent: agent.kind, agentPrompt: agent.task}}));
        window.renderCalls = (display) => {
          setActiveLocale('en');
          const agent = {...initial[0], status: 'completed', effectiveThinkingLevel: 'high'};
          const calls = [
            ['spawn_agent', 'Create\\n  with indentation', 'Spawn receipt'],
            ['send_message', 'Follow-up message', 'Send receipt'],
            ['send_message', 'Progress report', 'Send receipt', '/root'],
            ['followup_task', 'Wait for agent', 'Archived result'],
          ];
          window.openedAgents = [];
          flushSync(() => root.render(<AppLocaleProvider locale="en"><AgentWorkspaceProvider key={display} agents={[agent]} activeAgentId={null} openAgent={id => window.openedAgents.push(id)} closeAgent={noop}>
            {calls.map(([name, agentPrompt, body, agentPath]) => <ToolCard key={agentPrompt} compact={display === 'compact'} tool={{id: agentPrompt, name, status: 'done',
              activity: {agentId: agentPath ? 'main-conversation-id' : agent.id, agentPath, agentPrompt, body, ...(name === 'send_message' && {thinkingLevel: 'low'})}}} />)}
          </AgentWorkspaceProvider></AppLocaleProvider>));
        };
        const chat = 'avatar-fixture', store = createMessageStore();
        const fileEdit = (id, path, diff, status = 'done') => ({id, name: 'edit', status, activity: {path, diff}});
        const reply = (id, tools) => ({id, role: 'assistant', text: '', thinking: '', tools});
        const owned = reply('owned', [fileEdit('a', '/repo/child.ts', '-1 old\\n+1 new')]);
        const inherited = {...reply('fork', [fileEdit('root', 'parent.ts', '+1 parent')]), historical: true};
        const second = reply('second', [fileEdit('b', 'child.ts', '+2 more'), fileEdit('fail', 'failed.ts', '+1 bad', 'error')]);
        window.diffStep = step => {
          store.publish(messageScope(chat, firstId), [inherited, owned, second,
            ...(step >= 2 ? [reply('c', [fileEdit('c', 'next.ts', '+1 another')])] : []),
            ...(step >= 3 ? [{id: 'u2', role: 'user', text: 'next turn', thinking: '', tools: []}] : [])]);
          store.flush();
        };
        function Fixture({display, diff = false}) {
          const [agents, setAgents] = useState(initial);
          const [activeId, setActiveId] = useState(firstId);
          const changeStatus = (id, status) => setAgents(previous => previous.map(agent => agent.id === id
            ? {...agent, status, runningSince: status === 'running' ? Date.now() : null, updatedAt: Date.now()} : agent));
          window.setAgentStatus = (id, status) => flushSync(() => changeStatus(id, status));
          window.activeAgentId = activeId;
          const onControl = (id, action) => {
            window.lastAgentControl = {id, action};
            changeStatus(id, action === 'pause' ? 'paused' : action === 'resume' ? 'running' : 'aborted');
          };
          const tabs = agents.map(agent => ({id: agent.id, kind: 'agent', label: agent.name, title: agent.name, agent}));
          const review = useTurnReview('/repo', chat);
          const [showSummary, setShowSummary] = useState(true);
          window.setSummary = setShowSummary;
          if (review.review) tabs.push({id: review.tabId, kind: 'turn-review', label: '审查', review: review.review});
          const Body = infoCardDefinitions.agents.Body;
          return <AppLocaleProvider locale="zh-CN">
            <AgentWorkspaceProvider agents={agents} activeAgentId={activeId} openAgent={setActiveId} closeAgent={noop}>
              <section id="tools" data-tool-display={display} className="main-chat-view">
                {tools.map(tool => <ToolCard key={tool.id} tool={tool} compact={display === 'compact'} />)}
              </section>
              <section id="info"><Body ctx={{agents, onOpenAgent: setActiveId, onOpenAgentDirectory: noop}} /></section>
              <section id="pane" className={display === 'compact' ? 'borderless-interface' : ''} style={{height: 300, display: 'flex'}}> <WorkbenchPanel
                tabs={tabs} activeTabId={activeId} contextOpen={false} leftOpen={false}
                resize={{widths: {left: 220, right: 260, workbench: 640}, workbenchDocked: false, startResize: noop, reset: noop, nudge: noop}}
                project={{workspace: {current: '/repo'}}} busy={false} execution={null} onRevise={noop} onExecutePlan={noop}
                initialDiffPath={null} initialDiffPathRequestKey={0}
                agents={agents} conversationId={chat} messageStore={diff ? store : undefined}
                showChangeSummary={showSummary} onRefreshReview={review.refresh}
                onReviewTurn={diff ? request => { review.open(request); setActiveId(review.tabId); } : undefined}
                ensureAgentMessages={noop} onControlAgent={onControl} onOpenAgent={setActiveId}
                onNewTab={noop} onStartAction={noop} gitAvailable={false}
                onActivateTab={tab => setActiveId(tab.id)} onCloseTab={noop} /></section>
            </AgentWorkspaceProvider>
          </AppLocaleProvider>;
        }
        window.renderDiff = () => {
          setActiveLocale('zh-CN');
          window.vela = {getAgentMessages: async (conversation, agent, scope) => {
            if (conversation !== chat || scope !== 'owned') return [];
            if (agent === firstId) return [owned, ...(window.finalSaved ? [reply('final', [fileEdit('final', 'final.ts', '+1 saved')])] : [])];
            if (agent === 'writer') return [reply('w', [{...fileEdit('w', 'new.ts', '+1 new'), name: 'write'}])];
            if (agent === 'cleaner') return [reply('d', [fileEdit('d', 'old.ts', '-1 obsolete')])];
            return [];
          }};
          window.diffStep(1);
          flushSync(() => root.render(<Fixture key="diff" display="compact" diff />));
        };
        window.renderAgentCard = () => {
          const Body = infoCardDefinitions.agents.Body;
          const agents = [...initial.map(agent => ({...agent, status: 'running'})), ...['writer', 'cleaner'].map(name =>
            ({...initial[0], id: name, name, path: '/root/' + name}))];
          flushSync(() => root.render(<section id="info" style={{width: 300}}><Body ctx={{
            agents, state: {activeConversationId: chat}, messageStore: store, onOpenAgent: noop,
          }} /></section>));
        };
        let revision = 0;
        window.renderCase = (scheme, display) => {
          setActiveLocale('zh-CN');
          document.documentElement.dataset.scheme = scheme;
          window.lastAgentControl = null;
          flushSync(() => root.render(<Fixture key={++revision} display={display} />));
        };
      `, resolveDir: resolve(here, "../../.."), loader: "tsx" },
      bundle: true, platform: "browser", format: "iife", jsx: "automatic",
      outfile: join(temporary, "ui.js"), loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
      define: { "process.env.NODE_ENV": '"development"', "import.meta.env.DEV": "false" },
      logLevel: "error",
    });
    const css = readStyles(join(here, "../src/renderer/styles.css")) + "\n" +
      readFileSync(join(here, "../src/renderer/info-cards.css"), "utf8");
    writeFileSync(join(temporary, "index.html"), '<!doctype html><html><head><meta charset="utf-8"><style>' + css +
      '</style></head><body><div id="root" style="padding:20px"></div><script src="ui.js"></script></body></html>');
    const env = { ...process.env, VELA_AGENT_AVATAR_TEMP: temporary };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require("electron"), [fileURLToPath(import.meta.url)], { env, stdio: "inherit" });
    const timer = setTimeout(() => child.kill("SIGKILL"), 60000);
    try {
      const code = await new Promise((done, reject) => { child.once("error", reject); child.once("exit", done); });
      assert.equal(code, 0, "Bottts 头像 Electron 检查失败");
    } finally { clearTimeout(timer); }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
} else {
  const { app, BrowserWindow } = await import("electron");
  app.setPath("userData", join(process.env.VELA_AGENT_AVATAR_TEMP, "profile"));
  void app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, width: 1440, height: 850,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
    const external = [];
    const errors = [];
    win.webContents.session.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] }, (details, callback) => {
      external.push(details.url);
      callback({ cancel: true });
    });
    win.webContents.on("console-message", (details) => {
      if (details.level === "error" && !details.message.includes("Electron Security Warning")) errors.push(details.message);
    });
    const evaluate = code => win.webContents.executeJavaScript(code);
    let currentCase = "启动";
    const until = async code => {
      const deadline = Date.now() + 7000;
      while (Date.now() < deadline) {
        if (await evaluate(code)) return;
        await new Promise(done => setTimeout(done, 20));
      }
      throw new Error(`Timed out (${currentCase}): ${code}\n${await evaluate('document.body.innerText.slice(-1600)')}`);
    };
    const imagesReady = "document.querySelectorAll('img.agent-avatar').length >= 5 && [...document.querySelectorAll('img.agent-avatar')].every(img => img.complete && img.naturalWidth > 0 && img.naturalHeight > 0)";
    const menu = "#pane button[aria-haspopup='listbox']";
    const runningRow = "#info .info-card-agent-row";
    const groupedRow = "#info .info-card-agent-directory";
    const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const snapshot = () => evaluate(`(() => {
      const imgs = selector => [...document.querySelectorAll(selector)].map(img => ({
        src: img.src, width: img.getBoundingClientRect().width, height: img.getBoundingClientRect().height,
        alt: img.alt, hidden: img.getAttribute('aria-hidden'),
      }));
      return {tools: imgs('#tools img.agent-avatar'), info: imgs('#info img.agent-avatar'), pane: imgs('#pane .agent-pane-title img.agent-avatar'), tabs: imgs('#pane .workbench-tab img.agent-avatar')};
    })()`);
    try {
      await win.loadFile(join(process.env.VELA_AGENT_AVATAR_TEMP, "index.html"));
      let canonical;
      for (const scheme of ["light", "dark"]) {
        for (const display of ["compact", "card"]) {
          currentCase = `${scheme}/${display}`;
          await evaluate(`window.renderCase(${JSON.stringify(scheme)}, ${JSON.stringify(display)})`);
          await until(imagesReady);
          const header = await evaluate(`(() => {
            const header = document.querySelector('#pane .agent-pane-header');
            const scroll = document.querySelector('#pane .agent-pane-scroll');
            const stream = scroll.querySelector('.agent-stream');
            const menuButton = header.querySelector('button[aria-haspopup="listbox"]');
            const rect = menuButton.getBoundingClientRect();
            scroll.scrollTop = 0;
            const bounds = header.getBoundingClientRect();
            const firstClear = stream.getBoundingClientRect().top >= bounds.bottom;
            scroll.scrollTop = bounds.height;
            const streamTop = stream.getBoundingClientRect().top;
            return {
              firstClear, underHeader: bounds.top <= streamTop && streamTop < bounds.bottom,
              fixed: header.getBoundingClientRect().top === bounds.top,
              border: getComputedStyle(header).borderBottomWidth,
              fade: getComputedStyle(header, '::before').backgroundImage,
              menuClickable: menuButton.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
            };
          })()`);
          assert.ok(header.firstClear && header.underHeader && header.fixed, `${currentCase}: 消息从悬浮栏下方开始，滚动时经过栏后`);
          assert.equal(header.border, '0px');
          assert.match(header.fade, /linear-gradient/);
          assert.ok(header.menuClickable, `${currentCase}: 渐隐层不遮挡代理列表按钮`);
          const nameSelector = display === "compact" ? ".agent-compact-name" : ".tool-card-name";
          assert.deepEqual(await evaluate(`[...document.querySelectorAll('#tools ${nameSelector}')].map(el => el.textContent)`), ["review", "research"]);
          const metric = '#pane .agent-header-metric';
          const value = `document.querySelector('${metric}').innerText.trim()`;
          assert.doesNotMatch(await evaluate("document.querySelector('#pane .agent-pane-header').innerText"), /review|research/);
          // Freeze rotation on focus, then step through a full cycle without moving the roster.
          await evaluate(`document.querySelector('${metric}').focus()`);
          const rosterX = await evaluate(`document.querySelector(${JSON.stringify(menu)}).getBoundingClientRect().right`);
          const fixedLabels = `['.agent-model-name','.agent-model-effort','.agent-kind'].map(s => document.querySelector('#pane .agent-pane-title ' + s).innerText.trim())`;
          for (const expected of ['2 tok', '48 tok/s']) {
            assert.deepEqual(await evaluate(fixedLabels), ['Test model', '· 高', '执行']);
            assert.equal(await evaluate(value), expected);
            assert.equal(await evaluate(`document.querySelector(${JSON.stringify(menu)}).getBoundingClientRect().right`), rosterX);
            await click(metric);
          }
          assert.equal(await evaluate(value), '2 tok');
          await evaluate(`document.querySelector('${metric}').blur()`);
          if (scheme === 'light' && display === 'compact' && !await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches")) {
            await until(`${value} === '48 tok/s'`);
            assert.deepEqual(await evaluate(fixedLabels), ['Test model', '· 高', '执行']);
          }
          const before = await snapshot();
          assert.equal(before.tools.length, 2, `${currentCase}: 两张工具卡都有头像`);
          assert.equal(before.info.length, 2, `${currentCase}: 信息卡的运行行和目录入口都保留头像`);
          assert.equal(before.pane.length, 1, `${currentCase}: 面板标题保留头像`);
          const sources = before.tools.map(img => img.src);
          assert.notEqual(sources[0], sources[1], `${currentCase}: 不同代理具有不同外观`);
          assert.deepEqual(before.info.map(img => img.src), sources, `${currentCase}: 信息卡与工具卡同图`);
          assert.equal(before.pane[0].src, sources[0], `${currentCase}: 面板标题与工具卡同图`);
          assert.deepEqual(before.tabs.map(img => img.src), sources, `${currentCase}: 工作面板标签与工具卡同图`);
          for (const img of before.tabs) {
            assert.equal(img.width, 18, `${currentCase}: 标签头像18px`);
            assert.equal(img.height, 18, `${currentCase}: 标签头像保持方形`);
          }
          assert.ok(await evaluate("Boolean(document.querySelector('.workbench-tab .tool-activity-loader') && document.querySelector('.workbench-tab .agent-status-dot.is-paused'))"), `${currentCase}: 标签头像没有取代独立状态标记`);
          if (canonical) assert.deepEqual(sources, canonical, `${currentCase}: 主题或展示模式变化不改变身份`);
          canonical = sources;
          for (const img of [...before.tools, ...before.info, ...before.pane]) {
            assert.ok(img.src.startsWith("data:image/svg+xml;utf8,"), `${currentCase}: 本地内嵌 SVG`);
            assert.ok(img.width >= 16 && img.height >= 16, `${currentCase}: 小头像没有被布局压扁`);
            assert.equal(img.width, img.height, `${currentCase}: 头像保持方形`);
            assert.equal(img.alt, "");
            assert.equal(img.hidden, "true");
          }
          assert.ok(await evaluate("Boolean(document.querySelector('#tools .tool-activity-loader'))"), `${currentCase}: 工具卡仍显示运行状态`);
          assert.ok(await evaluate("Boolean(document.querySelector('#tools .agent-status-dot.is-paused'))"), `${currentCase}: 工具卡暂停状态独立于头像`);
          assert.match(await evaluate(`document.querySelector('${runningRow}').textContent`), /review.*运行中/);

          assert.equal(await evaluate("document.querySelectorAll('#pane .agent-pane-header .agent-control-btn').length"), 0);
          await click(menu);
          const activeRow = '#pane .agent-roster-row.is-active';
          await click(`${activeRow} button[aria-label^="暂停"]`);
          await until(`document.querySelector('${activeRow} button[aria-label="继续"]')`);
          assert.deepEqual(await evaluate("window.lastAgentControl"), { id: firstId, action: "pause" });
          assert.equal((await snapshot()).pane[0].src, sources[0]);
          await click(`${activeRow} button[aria-label="继续"]`);
          await until(`document.querySelector('${activeRow} button[aria-label^="暂停"]')`);
          assert.deepEqual(await evaluate("window.lastAgentControl"), { id: firstId, action: "resume" });

          await until("document.querySelectorAll('.agent-roster-menu-item img.agent-avatar').length === 2");
          await until(imagesReady);
          assert.deepEqual(await evaluate("[...document.querySelectorAll('.agent-roster-menu-item img.agent-avatar')].map(img => img.src)"), sources, `${currentCase}: roster 同图`);
          assert.ok(await evaluate("Boolean(document.querySelector('.agent-roster-menu-item .tool-activity-loader') && document.querySelector('.agent-roster-menu-item .agent-status-dot.is-paused'))"), `${currentCase}: roster 保留各自状态`);
          await evaluate("document.querySelectorAll('.agent-roster-menu-item')[1].click()");
          await until(`window.activeAgentId === ${JSON.stringify(secondId)} && !document.querySelector('.agent-roster-menu') && document.querySelectorAll('#pane .agent-pane-title img.agent-avatar').length === 1`);
          assert.equal((await snapshot()).pane[0].src, sources[1], `${currentCase}: roster 切换面板使用所选身份`);
          assert.deepEqual(await evaluate(fixedLabels), ['—', '· —', '查阅']);
          assert.equal(await evaluate(value), '2 tok');
          await click(metric);
          assert.equal(await evaluate(value), '— tok/s', `${currentCase}: 不复用上一子代理的速度`);
          await click(menu);
          await until("document.querySelector('.agent-roster-menu')");
          await click(menu);
          await until("!document.querySelector('.agent-roster-menu')");

          // 点击标签页本身切回另一个代理，再切回来；不只验证 roster 的间接切换。
          await evaluate("document.querySelectorAll('.workbench-tab')[0].click()");
          await until(`window.activeAgentId === ${JSON.stringify(firstId)} && document.querySelectorAll('#pane .agent-pane-title img.agent-avatar').length === 1`);
          assert.equal((await snapshot()).pane[0].src, sources[0], `${currentCase}: 标签切换到第一个代理`);
          await evaluate("document.querySelectorAll('.workbench-tab')[1].click()");
          await until(`window.activeAgentId === ${JSON.stringify(secondId)} && document.querySelectorAll('#pane .agent-pane-title img.agent-avatar').length === 1`);
          assert.equal((await snapshot()).pane[0].src, sources[1], `${currentCase}: 标签切回第二个代理`);

          for (const status of ["idle", "paused", "completed", "failed", "aborted", "running"]) {
            await evaluate(`window.setAgentStatus(${JSON.stringify(secondId)}, ${JSON.stringify(status)})`);
            const expectedRow = status === "running" ? runningRow : groupedRow;
            assert.ok(await evaluate(`[...document.querySelectorAll('${expectedRow} img.agent-avatar')]
              .some(img => img.src === ${JSON.stringify(sources[1])})`), `${currentCase}/${status}: 信息卡头像随状态切换行`);
            assert.equal(await evaluate("document.querySelectorAll('#pane .agent-pane-title .agent-state').length"), 0, `${currentCase}/${status}: 顶栏不重复显示状态文字`);
            const updated = await snapshot();
            assert.equal(updated.pane[0].src, sources[1], `${currentCase}/${status}: 状态更新不改变头像`);
            assert.deepEqual(updated.tabs.map(img => img.src), sources, `${currentCase}/${status}: 标签头像不跟随状态变化`);
            const marker = status === "running" ? ".tool-activity-loader" : `.agent-status-dot.is-${status}`;
            assert.ok(await evaluate("!document.querySelector('#pane .agent-pane-header :is(.tool-activity-loader,.agent-status-dot,.agent-pane-name)')"), `${currentCase}/${status}: 顶栏不显示状态标记或名称`);
            assert.ok(await evaluate(`Boolean(document.querySelectorAll('.workbench-tab')[1].querySelector(${JSON.stringify(marker)}))`), `${currentCase}/${status}: 标签状态标记仍可见`);
          }
          await evaluate(`[...document.querySelectorAll('${runningRow}')].find(row => row.textContent.includes('review')).click()`);
          await until(`window.activeAgentId === ${JSON.stringify(firstId)} && document.querySelectorAll('#pane .agent-pane-title img.agent-avatar').length === 1`);
          assert.equal((await snapshot()).pane[0].src, sources[0], `${currentCase}: 点击运行行切换到所选代理`);
          await until(imagesReady);
        }
      }
      for (const display of ['card', 'compact']) {
        currentCase = `call details/${display}`;
        await evaluate(`window.renderCalls('${display}')`);
        const names = display === 'compact' ? '.agent-compact-name' : '.tool-card-name';
        assert.deepEqual(await evaluate(`[...document.querySelectorAll('${names}')].map(el => el.textContent)`),
          ['review', 'Send message to review', 'Send message to Main agent', 'review']);
        const labels = display === 'compact' ? '.agent-compact-name .overflow-fade-text' : '.tool-card-name';
        const typography = await evaluate(`(() => {
          const host = document.getElementById('root');
          const settings = document.documentElement.dataset;
          const titles = [...document.querySelectorAll('${labels}')];
          const font = element => { const {fontFamily, fontSize} = getComputedStyle(element); return [fontFamily, fontSize]; };
          settings.uiFontLatin = 'serif';
          settings.replyFontCjk = 'serif';
          host.style.setProperty('--ui-scale', '0.8');
          host.style.setProperty('--code-scale', '1.2');
          const samples = ${display === 'compact' ? '[false, true]' : '[false]'}.map(grouped => {
            host.classList.toggle('thinking-block', grouped);
            host.classList.toggle('is-coherent', grouped);
            return {row: font(titles[1].closest('.tool-compact-line, .tool-card-head')), messages: titles.slice(1, 3).map(font), name: font(titles[0])};
          });
          host.classList.remove('thinking-block', 'is-coherent');
          host.style.removeProperty('--ui-scale');
          host.style.removeProperty('--code-scale');
          delete settings.uiFontLatin;
          delete settings.replyFontCjk;
          return samples;
        })()`);
        for (const {row, messages} of typography) {
          assert.equal(row[1], '12px', `${currentCase}: tool text uses the UI size`);
          assert.deepEqual(messages, [row, row], `${currentCase}: both recipients inherit the surrounding font and size`);
        }
        if (display === 'compact') {
          assert.notEqual(typography[0].row[0], typography[1].row[0], 'grouped steps use the separate reply font');
          assert.match(typography[0].name[0], /monospace/);
          assert.equal(typography[0].name[1], '18px', 'standalone agent identifiers still use the code size');
        }
        const mainLabel = `document.querySelectorAll('${labels}')[2]`;
        const childLabel = `document.querySelectorAll('${labels}')[1]`;
        const mainButton = `${mainLabel}.closest('button')`;
        await evaluate(`${mainLabel}.click()`);
        assert.equal(await evaluate(`${mainButton}.ariaExpanded`), 'true', `${currentCase}: clicking the main-agent title expands its message`);
        await until(`document.querySelector('.agent-call-prompt')?.textContent === 'Progress report'`);
        await evaluate(`${mainLabel}.click()`);
        assert.equal(await evaluate(`${mainButton}.ariaExpanded`), 'false', `${currentCase}: clicking the title again collapses its message`);
        await evaluate(`${childLabel}.click()`);
        assert.deepEqual(await evaluate('window.openedAgents'), [firstId], `${currentCase}: only the subagent title opens a pane`);
        const buttons = display === 'compact' ? '.agent-compact-toggle.is-tail' : '.tool-card-open[aria-expanded]';
        assert.equal(await evaluate(`document.querySelectorAll('${buttons}')[1].ariaExpanded`), 'false', `${currentCase}: opening a pane does not toggle its details`);
        await evaluate(`[...document.querySelectorAll('${buttons}')].forEach(button => button.click())`);
        await until(`document.querySelectorAll('.agent-call-details').length === 4 && document.body.innerText.includes('Archived result')`);
        const rows = await evaluate(`[...document.querySelectorAll('.agent-call-details')].map(row => [row.querySelector('strong').textContent, row.querySelector('dt').textContent, row.querySelector('dd').textContent.trim()])`);
        assert.deepEqual(rows, [['High', 'Prompt', 'Create\n  with indentation'], ['Low', 'Message', 'Follow-up message'], ['Low', 'Message', 'Progress report'], ['High', 'Result', 'Archived result']], currentCase);
        assert.doesNotMatch(await evaluate('document.body.innerText'), /Spawn receipt|Send receipt|Wait for agent|检查完成/);
      }
      currentCase = '子代理 diff 胶囊';
      await evaluate('window.renderDiff()');
      const badge = '.agent-pane .chat-dock-wrapper > .composer-change-summary';
      await until(`document.querySelector('${badge}')?.textContent === '1 个文件已更改+2−1'`);
      await evaluate('window.setSummary(false)');
      await until(`!document.querySelector('${badge}')`);
      await evaluate('window.setSummary(true)');
      await until(`document.querySelector('${badge}')`);
      await click(badge);
      await until("document.querySelector('.turn-review-view')?.textContent.includes('child.ts') && !document.querySelector('.agent-pane')");
      assert.doesNotMatch(await evaluate("document.querySelector('.turn-review-view').textContent"), /parent\.ts|failed\.ts/);
      await evaluate('window.diffStep(2)');
      await until("document.querySelectorAll('.turn-review-file').length === 2 && document.querySelector('.turn-review-view').textContent.includes('next.ts')");
      await evaluate(`window.finalSaved = true; window.setAgentStatus(${JSON.stringify(firstId)}, 'completed')`);
      await until("document.querySelectorAll('.turn-review-file').length === 3 && document.querySelector('.turn-review-view').textContent.includes('final.ts')");
      await evaluate('window.diffStep(3)');
      await evaluate(`window.setAgentStatus(${JSON.stringify(firstId)}, 'running')`);
      await evaluate("document.querySelectorAll('.workbench-tab')[0].click()");
      await until(`document.querySelector('.agent-pane') && !document.querySelector('${badge}')`);
      console.log('PASS Subagent diff ownership isolation, line-count deduplication, visibility toggle, live review, and new-turn reset.');
      currentCase = '子代理信息卡 Diff 行数';
      await evaluate('window.finalSaved = false; window.diffStep(1); window.renderAgentCard()');
      const cardCounts = `[...document.querySelectorAll('${runningRow}')].map(row => row.querySelector('.info-card-agent-diff')?.textContent ?? null)`;
      await until(`JSON.stringify(${cardCounts}) === '${JSON.stringify(['+2−1', '+0−0', '+1−0', '+0−1'])}'`);
      await evaluate('window.diffStep(3)');
      await until(`(${cardCounts})[0] === '+3−1'`);
      assert.deepEqual(await evaluate(cardCounts), ['+3−1', '+0−0', '+1−0', '+0−1'], '卡片按子代理累计跨回合变更');
      for (const selector of ['.info-card-chip', '.info-card-agent-diff']) {
        const edges = await evaluate(`[...document.querySelectorAll('${runningRow} ${selector}')]
          .filter(cell => cell.checkVisibility({visibilityProperty: true})).map(cell => cell.getBoundingClientRect().right)`);
        assert.equal(edges.length, 4, `${selector} 应在每个运行行中可见`);
        assert.ok(Math.max(...edges) - Math.min(...edges) < 1, `${selector} 应在运行行中右对齐`);
      }
      assert.deepEqual(external, [], "头像加载不依赖任何外部网络请求");
      assert.deepEqual(errors, [], "组件加载与交互不产生控制台错误");
      console.log("PASS Bottts avatar UI: light/dark × compact/card; image loading, cross-surface consistency, six states, pause/resume, and roster/workbench tab switching.");
      app.exit(0);
    } catch (error) {
      console.error(error);
      if (errors.length) console.error("Renderer errors:", errors);
      app.exit(1);
    }
  });
}

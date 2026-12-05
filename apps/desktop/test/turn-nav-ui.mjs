/** 自打包真实 ChatView 验证左侧轮次导航：node apps/desktop/test/turn-nav-ui.mjs */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(resolve(here, "../package.json"));

if (!process.versions.electron) {
  const temporary = mkdtempSync(join(tmpdir(), "vela-turn-nav-"));
  try {
    const { build } = await import("esbuild");
    await build({
      entryPoints: [join(here, "turn-nav-preview.tsx")],
      bundle: true,
      platform: "browser",
      format: "iife",
      jsx: "automatic",
      outfile: join(temporary, "ui.js"),
      loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "dataurl", ".ttf": "dataurl" },
      define: { "process.env.NODE_ENV": '"development"' },
      logLevel: "error",
    });
    writeFileSync(
      join(temporary, "index.html"),
      '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="ui.css"></head><body><div id="root"></div><script src="ui.js"></script></body></html>',
    );
    const env = { ...process.env, VELA_TURN_NAV_TEMP: temporary };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require("electron"), [fileURLToPath(import.meta.url)], { env, stdio: "inherit" });
    const timer = setTimeout(() => child.kill("SIGKILL"), 45000);
    try {
      const code = await new Promise((done, reject) => {
        child.once("error", reject);
        child.once("exit", done);
      });
      assert.equal(code, 0, "Turn navigation UI checks failed");
    } finally {
      clearTimeout(timer);
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
} else {
  const { app, BrowserWindow } = await import("electron");
  const temporary = process.env.VELA_TURN_NAV_TEMP;
  app.setPath("userData", join(temporary, "profile"));
  void app.whenReady().then(async () => {
    const win = new BrowserWindow({
      show: false,
      width: 1120,
      height: 760,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    const errors = [];
    win.webContents.on("console-message", (event) => {
      if (event.level >= 3) errors.push(event.message);
    });
    const evaluate = (code) => win.webContents.executeJavaScript(code);
    const until = async (code) => {
      const deadline = Date.now() + 7000;
      while (Date.now() < deadline) {
        if (await evaluate(code)) return;
        await new Promise((done) => setTimeout(done, 20));
      }
      const debug = await evaluate(`(() => {
        const scroller = document.querySelector('.chat-scroll-area');
        return { scroll: scroller?.scrollTop, height: scroller?.scrollHeight, active: document.querySelector('.turn-nav-item[data-active]')?.dataset.turnIndex,
          rows: [...document.querySelectorAll('[data-chat-turn-row]')].map(row => [row.dataset.chatTurnRow, row.getBoundingClientRect().top - scroller.getBoundingClientRect().top, row.offsetHeight]) };
      })()`);
      throw new Error(`Timed out: ${code}\n${JSON.stringify(debug)}\n${errors.join("\n")}`);
    };
    const capture = async (name) => {
      if (!process.env.VELA_TURN_NAV_CAPTURE) return;
      mkdirSync(process.env.VELA_TURN_NAV_CAPTURE, { recursive: true });
      await evaluate("new Promise(done => setTimeout(done, 180))");
      writeFileSync(join(process.env.VELA_TURN_NAV_CAPTURE, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    };

    try {
      await win.loadFile(join(temporary, "index.html"));
      await until("document.querySelectorAll('.turn-nav-item').length === 16");

      // 默认未悬停在左侧附近时隐藏圆点导航且不可点击
      assert.equal(await evaluate("document.querySelector('.turn-nav')?.hasAttribute('data-visible')"), false);
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.turn-nav')).opacity"), "0");
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.turn-nav-rail')).pointerEvents"), "none");

      // 初始贴底时最后一轮（第 16 轮）处于激活状态
      assert.equal(
        await evaluate("document.querySelector('.turn-nav-item[data-active=\"true\"]')?.getAttribute('data-turn-index')"),
        "15",
      );

      // 计算第 3 个圆点坐标；鼠标移近左侧边缘才显示导航栏
      const dot3Box = await evaluate(`(() => {
        const r = document.querySelectorAll('.turn-nav-item')[2].getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`);
      win.webContents.sendInputEvent({ type: "mouseMove", x: 36, y: dot3Box.y });
      await until("document.querySelector('.turn-nav')?.getAttribute('data-visible') === 'true'");
      await until("getComputedStyle(document.querySelector('.turn-nav')).opacity === '1'");
      await capture("turn-nav-bottom");

      // 悬停第 3 个圆点显示悬浮预览卡片，包含本轮要求、回复摘要、轮次计数与时间，且不触发全局 ButtonTooltip
      win.webContents.sendInputEvent({ type: "mouseMove", x: dot3Box.x, y: dot3Box.y });
      await until("Boolean(document.querySelector('.turn-nav-popover'))");
      const popoverState = await evaluate(`(() => {
        const pop = document.querySelector('.turn-nav-popover');
        const pane = document.querySelector('.chat-conversation-pane').getBoundingClientRect();
        const box = pop.getBoundingClientRect();
        return {
          prompt: pop.querySelector('.turn-nav-popover-prompt')?.textContent,
          reply: pop.querySelector('.turn-nav-popover-reply')?.textContent,
          meta: pop.querySelector('.turn-nav-popover-meta')?.textContent,
          insidePane: box.top >= pane.top && box.bottom <= pane.bottom && box.right <= pane.right,
          hasButtonTooltip: Boolean(document.querySelector('.button-tooltip')),
        };
      })()`);
      assert.ok(popoverState.prompt.includes("没展开的时候不显示旗帜"));
      assert.ok(popoverState.reply.includes("已调整 footer 的语言选择器样式与显示逻辑"));
      assert.ok(popoverState.meta.includes("3 / 16"));
      assert.equal(popoverState.insidePane, true);
      assert.equal(popoverState.hasButtonTooltip, false);
      await capture("turn-nav-hover");

      // 点击第 3 个圆点快速跳转到第 3 轮，第 3 轮进入视口顶部且圆点高亮切换为 index 2
      await evaluate("document.querySelectorAll('.turn-nav-item')[2].click()");
      await until(`(() => {
        const scroller = document.querySelector('.chat-scroll-area').getBoundingClientRect();
        const turn3 = document.querySelector('[data-turn-id="u3"]').getBoundingClientRect();
        const active = document.querySelector('.turn-nav-item[data-active="true"]')?.getAttribute('data-turn-index');
        return active === '2' && Math.abs(turn3.top - (scroller.top + 20)) < 48;
      })()`);
      await capture("turn-nav-jumped");

      // 滚回顶部时自动切回第 1 轮激活
      await evaluate("document.querySelector('.chat-scroll-area').scrollTop = 0; void 0");
      await until("document.querySelector('.turn-nav-item[data-active=\"true\"]')?.getAttribute('data-turn-index') === '0'");

      // 窄容器（<= 560px）自动隐藏圆点导航
      await evaluate("window.__turnNavFixture.setPaneWidth(500); void 0");
      await until("getComputedStyle(document.querySelector('.turn-nav')).display === 'none'");
      await evaluate("window.__turnNavFixture.setPaneWidth(null); void 0");
      await until("getComputedStyle(document.querySelector('.turn-nav')).display !== 'none'");

      // 鼠标移回主对话区后隐藏导航栏与悬浮卡片
      win.webContents.sendInputEvent({ type: "mouseMove", x: dot3Box.x, y: dot3Box.y });
      await until("Boolean(document.querySelector('.turn-nav-popover'))");
      win.webContents.sendInputEvent({ type: "mouseMove", x: 420, y: 300 });
      await until("!document.querySelector('.turn-nav')?.hasAttribute('data-visible')");
      await until("getComputedStyle(document.querySelector('.turn-nav')).opacity === '0'");
      assert.equal(await evaluate("Boolean(document.querySelector('.turn-nav-popover'))"), false);

      const dots = "document.querySelectorAll('.turn-nav-item').length";
      const turnCount = "document.querySelectorAll('[data-turn-id]').length";
      const fixture = "window.__turnNavFixture";
      const scroller = "document.querySelector('.chat-scroll-area')";
      await evaluate(`${scroller}.style.flex = '0 0 auto'; ${scroller}.style.height = '1200px'; ${fixture}.setCount(4)`);
      await until(`${turnCount} === 4 && ${dots} === 0`);
      await evaluate(`${fixture}.setCount(2)`);
      await until(`${turnCount} === 2 && ${dots} === 0`);

      // Resize just the reading pane across the threshold with the same two turns.
      await evaluate(`${scroller}.style.height = '240px'`);
      await until(`${dots} === 2`);
      await evaluate(`${scroller}.style.removeProperty('height'); ${scroller}.style.removeProperty('flex')`);
      await until(`${dots} === 0`);

      // Expanding a historical process must not make a short conversation eligible.
      const processForTurn = turn => `document.querySelector('[data-turn-id="u${turn}"] + .assistant-turn .time-spent-collapsible')`;
      await evaluate(`${fixture}.setProcessTurn(1)`);
      await until(`${processForTurn(1)}?.querySelector('button[aria-expanded]')`);
      await evaluate(`${processForTurn(1)}.querySelector('button').click()`);
      await until(`${processForTurn(1)}.offsetHeight > 960`);
      assert.equal(await evaluate(dots), 0);

      // The latest process counts at full height even while its disclosure is closed.
      await evaluate(`${fixture}.setProcessTurn(2)`);
      await until(`${processForTurn(2)}?.querySelector('button')?.ariaExpanded === 'false' && ${dots} === 2`);
      await evaluate(`${processForTurn(2)}.querySelector('button').click()`);
      await until(`${processForTurn(2)}.offsetHeight > 960 && ${dots} === 2`);
      await evaluate(`${processForTurn(2)}.querySelector('button').click()`);
      await until(`${processForTurn(2)}.offsetHeight < 100 && ${dots} === 2`);
      await evaluate(`${fixture}.setCount(3)`);
      await until(`${turnCount} === 3 && ${dots} === 0`);

      // Streaming past the threshold enables navigation only from the second turn.
      await evaluate(`${fixture}.setProcessTurn(0); ${fixture}.setCount(1); ${fixture}.setStreamLines(80)`);
      await until(`${turnCount} === 1 && document.querySelector('.assistant-live-turn')?.offsetHeight > 960 && ${dots} === 0`);
      await evaluate(`${fixture}.setCount(2); ${fixture}.setStreamLines(1)`);
      await until(`${turnCount} === 2 && document.querySelector('.assistant-live-turn') && ${dots} === 0`);
      await evaluate(`${fixture}.setStreamLines(80)`);
      await until(`${dots} === 2`);
      await evaluate(`${fixture}.setStreamLines(0)`);
      await until(`${turnCount} === 2 && ${dots} === 0`);

      const row = turn => `document.querySelector('[data-chat-turn-row="u${turn}"]')`;
      const dot = index => `document.querySelector('.turn-nav-item[data-turn-index="${index}"]')`;
      const active = index => `${dot(index)}?.dataset.active === 'true'`;
      const atBottom = `${scroller}.scrollHeight - ${scroller}.scrollTop - ${scroller}.clientHeight <= 1`;
      const aligned = turn => `Math.abs(${row(turn)}?.getBoundingClientRect().top - ${scroller}.getBoundingClientRect().top - parseFloat(getComputedStyle(${scroller}).paddingTop)) <= 2`;
      await evaluate(`window.sampleMaxima = [0, 0];
        new MutationObserver(() => {
          for (const [index, selector] of ['[data-turn-id]', '.turn-nav-item'].entries()) {
            sampleMaxima[index] = Math.max(sampleMaxima[index], document.querySelectorAll(selector).length);
          }
        }).observe(document.querySelector('.main-chat-view'), {childList: true, subtree: true});
        window.__turnNavFixture.setCount(1600); void 0`);
      await until(`${row(1600)} && (${atBottom}) && ${active(1599)}`);
      assert.equal(await evaluate(`${row(1)} === null && ${row(800)} === null`), true);

      await evaluate(`${dot(1599)}.focus({preventScroll: true});
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key: 'Home', bubbles: true})); void 0`);
      await until(`document.activeElement === ${dot(0)}`);
      assert.equal(await evaluate(`${row(1)} === null`), true);
      await evaluate("document.activeElement.click(); void 0");
      await until(`${aligned(1)} && ${active(0)}`);
      await evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key: 'End', bubbles: true})); void 0");
      await until(`document.activeElement === ${dot(1599)} && ${active(0)}`);

      await evaluate(`(() => { const rail = document.querySelector('.turn-nav-rail'); rail.scrollTop = rail.scrollHeight / 2; })()`);
      await until(`document.querySelector('.turn-nav-item[data-turn-index="800"]')`);
      await evaluate(`${dot(800)}.click(); void 0`);
      await until(`${aligned(801)} && ${active(800)}`);
      assert.equal(await evaluate(`${row(1)} === null && ${row(1600)} !== null`), true);
      const pageScroll = `${row(801)}.offsetHeight`;
      await evaluate(`window.pageScroll = ${pageScroll}; ${scroller}.scrollTop += pageScroll; void 0`);
      await until(`Number(document.querySelector('.turn-nav-item[data-active]')?.dataset.turnIndex) > 800`);
      await evaluate(`${scroller}.scrollTop -= pageScroll; void 0`);
      await until(`${active(800)}`);

      const readingTop = await evaluate(`${row(801)}.getBoundingClientRect().top`);
      await evaluate("window.__turnNavFixture.setStreamLines(30); void 0");
      await until(`document.querySelector('.run-status') && ${row(1600)}?.textContent.includes('Streaming update.')`);
      assert.ok(Math.abs(await evaluate(`${row(801)}.getBoundingClientRect().top`) - readingTop) <= 2, "streaming must not pull a reader off the current turn");
      await evaluate("document.querySelector('.chat-jump-latest[data-visible=\"true\"]').click(); void 0");
      await until(`${atBottom} && ${active(1599)}`);
      const beforeGrowth = await evaluate(`${scroller}.scrollHeight`);
      await evaluate("window.__turnNavFixture.setStreamLines(65); void 0");
      await until(`${scroller}.scrollHeight > ${beforeGrowth} && (${atBottom})`);

      await evaluate(`${scroller}.scrollTop = ${scroller}.scrollHeight / 4; void 0`);
      await until(`(() => {
        const viewTop = ${scroller}.getBoundingClientRect().top + 40;
        const active = Number(document.querySelector('.turn-nav-item[data-active]')?.dataset.turnIndex);
        return active > 250 && active < 550 && [...document.querySelectorAll('[data-chat-turn-row]')].some(row => {
          const box = row.getBoundingClientRect();
          return box.top <= viewTop && box.bottom > viewTop;
        });
      })()`);

      const tab = key => `document.querySelector('.chat-view-tabs [data-tab-key="${key}"]')`;
      await evaluate(`${tab("context")}.click(); void 0`);
      await until("document.querySelector('.chat-conversation-pane').hidden");
      await evaluate("window.__turnNavFixture.jumpAcross(1500, 23); void 0");
      await until(`(() => {
        const match = CSS.highlights.get('search-hit')?.values().next().value;
        if (!match || !match.toString().includes('Searchable reply 23.')) return false;
        const y = match.getBoundingClientRect().top - ${scroller}.getBoundingClientRect().top;
        return ${row(23)}?.contains(match.startContainer) && y >= 0 && y < ${scroller}.clientHeight;
      })()`);
      await evaluate("window.__turnNavFixture.jumpAcross(1600, 147); void 0");
      await until(`${tab("chat")}.ariaSelected === 'true' && ${row(147)}?.contains(CSS.highlights.get('search-hit')?.values().next().value?.startContainer ?? null)`);
      const [turnsMax, dotsMax] = await evaluate("window.sampleMaxima");
      assert.ok(turnsMax > 0 && turnsMax <= 50, `mounted ${turnsMax} turns`);
      assert.ok(dotsMax > 0 && dotsMax <= 80, `mounted ${dotsMax} turn dots`);

      assert.deepEqual(errors, []);
      console.log("PASS turn-nav UI checks");
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
}

/** 真实 Electron 信息卡片响应式/动画检查：node apps/desktop/test/info-cards-ui.mjs */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, "..");
const require = createRequire(join(desktop, "package.json"));
const pause = ms => new Promise(done => setTimeout(done, ms));

if (!process.versions.electron) {
  const temporary = mkdtempSync(join(resolve(tmpdir()), "vela-info-cards-ui-"));
  let server;
  try {
    const { createServer } = await import("vite");
    const { default: react } = await import("@vitejs/plugin-react");
    server = await createServer({
      root: desktop,
      configFile: false,
      cacheDir: join(temporary, "node_modules/.vite"),
      plugins: [react(), {
        name: "info-cards-ui-memory-ipc",
        transform(code, id) {
          if (!id.split("?")[0].endsWith("/test/info-cards-preview.tsx")) return;
          // 预览 fixture 较早创建,补齐后来新增的无关只读 IPC;只改内存响应,不写 fixture 文件。
          return `${code}\nwindow.vela.estimateTaskCost = async () => null;`;
        },
      }],
      resolve: { alias: { "@vela/shared": resolve(desktop, "../../packages/shared/src/index.ts") } },
      optimizeDeps: { entries: ["test/info-cards-preview.html"] },
      server: { port: 0, host: "127.0.0.1" },
      logLevel: "warn",
    });
    await server.listen();
    const address = server.httpServer.address();
    assert.ok(address && typeof address !== "string");
    const env = { ...process.env, VELA_INFO_CARDS_PROFILE: temporary, VELA_INFO_CARDS_URL: `http://127.0.0.1:${address.port}/test/info-cards-preview.html` };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require("electron"), [fileURLToPath(import.meta.url), ...process.argv.slice(2)], { env, stdio: "inherit" });
    const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
    try {
      const result = await new Promise((done, reject) => { child.once("error", reject); child.once("exit", (code, signal) => done({ code, signal })); });
      assert.equal(result.code, 0, `信息卡片 Electron UI 检查失败：${JSON.stringify(result)}`);
    } finally { clearTimeout(timer); }
  } finally {
    await server?.close();
    // 只删除本次创建的绝对临时路径,不碰工作区和已有 Electron 用户资料。
    assert.ok(isAbsolute(temporary) && dirname(temporary) === resolve(tmpdir()) && basename(temporary).startsWith("vela-info-cards-ui-"));
    console.log(`Removed confirmed temporary directory: ${temporary}`);
    rmSync(temporary, { recursive: true, force: true });
  }
} else {
  const { app, BrowserWindow } = await import("electron");
  app.setPath("userData", join(process.env.VELA_INFO_CARDS_PROFILE, "profile"));
  void app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1550, height: 1000,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const diagnostics = [];
  win.webContents.on("console-message", event => { if (event.level === "error") diagnostics.push(event.message); });
  win.webContents.on("render-process-gone", (_event, details) => diagnostics.push(JSON.stringify(details)));
  const evaluate = code => win.webContents.executeJavaScript(code, true);
  const until = async (code, label = code) => {
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      if (await evaluate(code)) return;
      await pause(15);
    }
    throw new Error(`Timed out waiting for: ${label}`);
  };
  const metricsCode = `(() => {
    const root = document.querySelector('.info-drawer');
    const pane = root?.parentElement;
    const surface = pane?.querySelector('.chat-message-surface');
    const scroller = pane?.querySelector('.chat-scroll-area');
    if (!root || !surface || !scroller) return null;
    const style = getComputedStyle(root), paneStyle = getComputedStyle(pane);
    const gap = surface.getBoundingClientRect().left - pane.getBoundingClientRect().left;
    const cardWidth = root.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const region = root.offsetLeft + parseFloat(style.paddingLeft);
    const natural = Math.min(surface.getBoundingClientRect().width, parseFloat(paneStyle.getPropertyValue('--chat-lane-max')) || 760);
    const x = style.transform === 'none' ? 0 : new DOMMatrixReadOnly(style.transform).m41;
    const message = pane.querySelector('.user-msg-container');
    const { left: messageLeft, width: messageWidth } = message.getBoundingClientRect();
    const reply = pane.querySelector('.assistant-block').getBoundingClientRect();
    const composer = pane.querySelector('.floating-input-card').getBoundingClientRect();
    return { paneWidth: pane.getBoundingClientRect().width, rootWidth: root.offsetWidth, cardWidth, gap, region, natural,
      textWidth: Math.min(natural, region - gap * 2), threshold: cardWidth * 1.25,
      concealed: root.dataset.concealed === 'true', inert: root.inert, ariaHidden: root.getAttribute('aria-hidden'),
      shift: parseFloat(getComputedStyle(message).marginRight) / 2, shrink: natural - messageWidth,
      messageWidth, messageCenter: messageLeft + messageWidth / 2, replyRight: reply.right, replyWidth: reply.width,
      composerCenter: composer.left + composer.width / 2, composerWidth: composer.width,
      x, opacity: parseFloat(style.opacity), visibility: style.visibility, transition: style.transitionDuration,
      sameRoot: window.__infoRoot === root };
  })()`;
  const metrics = () => evaluate(metricsCode);
  const cardsToggle = '.main-chat-header button[aria-label*="信息卡片"]';
  const hitTarget = (selector, across = 0.5) => `(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    const point = { x: rect.left + rect.width * ${across}, y: rect.top + rect.height / 2 };
    return element.contains(document.elementFromPoint(point.x, point.y)) ? point : null;
  })()`;
  const settled = async concealed => {
    await until(`(() => { const m = ${metricsCode}; return m && m.concealed === ${concealed} && m.opacity === ${concealed ? 0 : 1} && m.visibility === '${concealed ? "hidden" : "visible"}' && ${concealed ? "m.x > m.rootWidth" : "Math.abs(m.x) < 0.01"}; })()`, `卡片${concealed ? "隐藏" : "显示"}动画完成`);
  };
  const settledCards = async concealed => {
    await settled(concealed);
    const state = await evaluate(`(() => {
      const button = document.querySelector(${JSON.stringify(cardsToggle)});
      return [button?.getAttribute('aria-label'), button?.getAttribute('aria-pressed')];
    })()`);
    assert.deepEqual(state, concealed ? ['展开信息卡片', 'false'] : ['收起信息卡片', 'true'],
      'The toggle label and pressed state reflect effective card visibility');
  };
  const resize = async (width, height = 1000) => {
    win.setContentSize(Math.round(width), height);
    await until(`window.innerWidth === ${Math.round(width)} && window.innerHeight === ${height}`, "窗口尺寸更新");
    await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
  };
  const setPaneWidth = async width => {
    await evaluate(`window.__infoRoot.parentElement.style.width = ${JSON.stringify(width === null ? "" : `${width}px`)}; true`);
    await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
  };
  // 在渲染帧中取样,不靠任意睡眠碰运气读取某一个中间帧。
  const capture = async (action, sample = metricsCode) => {
    await evaluate(`window.__infoCapture = new Promise(resolve => {
      const frames = [], start = performance.now();
      const tick = () => {
        frames.push({ ...${sample}, time: performance.now() - start });
        if (performance.now() - start < 550) requestAnimationFrame(tick); else resolve(frames);
      };
      requestAnimationFrame(tick);
    }); true`);
    await action();
    return evaluate("window.__infoCapture");
  };
  const assertSlide = (frames, concealed, label) => {
    const moving = frames.filter(frame => frame.concealed === concealed && frame.x > 0.5 && frame.x < frame.rootWidth + 23.5);
    assert.ok(moving.length >= 2, `${label}必须有真实位移中间帧：${JSON.stringify(frames)}`);
    assert.ok(moving.some(frame => frame.opacity > 0 && frame.opacity < 1), `${label}必须有透明度中间帧`);
    assert.ok(concealed ? moving.at(-1).x > moving[0].x : moving.at(-1).x < moving[0].x, `${label}方向错误`);
    assert.ok(frames.every(frame => frame.sameRoot), `${label}不应卸载卡片栈`);
  };
  const checkToggle = async (action, concealed, label) => {
    const before = await metrics();
    const frames = await capture(action);
    assertSlide(frames, concealed, label);
    await settled(concealed);
    const after = await metrics();
    const moving = frames.filter(frame => frame.opacity > 0.05 && frame.opacity < 0.95);
    assert.ok(moving.length >= 2, `${label}应有可测的联动中间帧`);
    for (const key of ['messageWidth', 'replyRight', 'composerCenter']) {
      assert.ok(Math.abs(after[key] - before[key]) > 2, `${label}: ${key} 应随卡片移动`);
      for (const frame of moving) {
        const progress = concealed ? 1 - frame.opacity : frame.opacity;
        const expected = before[key] + progress * (after[key] - before[key]);
        assert.ok(Math.abs(frame[key] - expected) < 1, `${label}: ${key} 未同步 (${frame[key]} vs ${expected})`);
      }
    }
  };
  const checkSubagentCards = async () => {
    win.setContentSize(1550, 1000);
    const directory = 'section[aria-label="子代理目录"]';
    const visible = selector => `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(el =>
      el.checkVisibility({ visibilityProperty: true }) && !el.closest('[inert]'))`;
    const avatars = `button => [...button.querySelectorAll('img.agent-avatar')].map(img => img.getAttribute('src'))`;
    const waitForPane = (layout, name) => until(`!!(${visible(`section[aria-label="子代理 ${name}"]`)})`, `${layout}: open ${name}`);
    const setRoster = phase => evaluate(`window.setSubagentRoster(${JSON.stringify(phase)})`);
    const original = ["No edits", "Nested editor"];
    for (const [layout, surface] of [
      ["floating", ".floating-environment"],
      ["cards", '.info-card-stack [data-id="agents"]'],
    ]) {
      await win.loadURL(`${process.env.VELA_INFO_CARDS_URL}?layout=${layout}&reset=1&subagents`);
      const section = `${surface} .info-card-agent-rows`;
      const buttons = `${section} button`;
      const snapshot = `Array.from(document.querySelectorAll(${JSON.stringify(buttons)}), button => ({
        text: button.textContent.trim(), avatars: (${avatars})(button),
      }))`;
      const groupedPortraits = [];
      const inspectRows = async (individual, grouped, total) => {
        const groupLabel = `查看所有子代理（${total}）`;
        const labels = grouped.length ? [...individual, groupLabel] : individual;
        await until(`(rows => ${JSON.stringify(labels)}.every(label => rows.some(row => row.text.includes(label))))(${snapshot})`,
          `${layout}: rows for ${labels.join(", ")}`);
        const rows = await evaluate(snapshot);
        assert.equal(rows.length, labels.length, `${layout}: one row per individual agent and at most one grouped button`);
        for (const name of individual) {
          assert.ok(rows.slice(0, individual.length).some(row => row.text.includes(name)), `${layout}: individual row for ${name}`);
        }
        if (grouped.length) {
          const group = rows.at(-1);
          assert.equal(group.text, groupLabel, `${layout}: grouped button is last and has the exact label without a +N badge`);
          assert.equal(group.avatars.length, grouped.length, `${layout}: grouped avatar count`);
          groupedPortraits.push([grouped, group.avatars]);
        }
      };
      await inspectRows(original, ["Idle", "Paused", "Completed", "Failed"], 7);
      await until(`(${snapshot}).some(row => row.text.includes('Nested editor') && /\\+2\\s*−1/.test(row.text))`,
        `${layout}: nested row reads owned edit history`);
      assert.ok(await evaluate(`Array.from(document.querySelectorAll('${section} .info-card-agent-row')).every(row => {
        const diff = row.querySelector('.info-card-agent-diff').getBoundingClientRect();
        const status = row.querySelector('.info-card-chip').getBoundingClientRect();
        return diff.width > 0 && status.width > 0 && diff.right <= status.left;
      })`), `${layout}: status appears to the right of the diff counts`);
      await setRoster("transitioned");
      await inspectRows(["No edits", "Paused"], ["Idle", "Nested editor", "Completed", "Failed"], 7);
      await setRoster("grouped-only");
      await inspectRows([], ["Idle", "Aborted"], 2);
      await setRoster("single-completed");
      await inspectRows(["Completed"], [], 1);
      const single = `${section} .info-card-agent-row`;
      assert.equal(await evaluate(`document.querySelector('${single} .info-card-agent-diff + .info-card-chip.is-completed')?.textContent`), "已完成");
      await setRoster("running-only");
      await inspectRows(original, [], 2);
      await setRoster("root-only");
      await until(`!document.querySelector(${JSON.stringify(layout === "cards" ? surface : section)})`, `${layout}: root alone has no subagent section`);
      await setRoster("mixed");
      await until(`!!(${visible(`${section} .info-card-agent-directory`)})`, `${layout}: restored grouped row`);

      const click = (selector, text) => evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(selector)}))
        .find(button => button.textContent.includes(${JSON.stringify(text)})).click()`);
      await click(buttons, "查看所有子代理（7）");
      await until(`!!(${visible(directory)})`, `${layout}: grouped button opens the subagent directory`);
      const entries = await evaluate(`Array.from((${visible(directory)}).querySelectorAll('button'), button =>
        [button.querySelector('strong').textContent, (${avatars})(button)[0]])`);
      const portraits = new Map(entries);
      assert.deepEqual(entries.map(([name]) => name).sort(), ["Aborted", "Completed", "Failed", "Idle", "Nested editor", "No edits", "Paused"],
        `${layout}: directory includes all nonroot agents, including the clipped avatar and running rows`);
      for (const [names, sources] of groupedPortraits) {
        assert.ok(sources.every(Boolean), `${layout}: avatars have an image source`);
        assert.ok(names.every((name, index) => portraits.get(name) === sources[index]), `${layout}: avatars match ${names.join(", ")} in order`);
      }
      await click(`${directory} button`, "Aborted");
      await waitForPane(layout, "Aborted");
      const back = 'button[aria-label="返回子代理目录"]';
      await evaluate(`(${visible(back)}).click()`);
      await until(`!!(${visible(directory)})`, `${layout}: return from the clipped agent to the directory`);
      console.log(`PASS layout=${layout}: running rows, owned diff counts, live grouping, and directory navigation`);
    }
  };
  try {
    if (process.argv.includes("--subagents")) {
      await checkSubagentCards();
      assert.deepEqual(diagnostics, [], "The preview page must not produce renderer errors");
      app.exit(0);
      return;
    }
    await win.loadURL(`${process.env.VELA_INFO_CARDS_URL}?reset=1&agents`);
    await until("!!document.querySelector('.info-card-stack .info-card')", "全 App 内存 IPC fixture 挂载");
    await evaluate("window.__infoRoot = document.querySelector('.info-card-stack'); true");
    await settled(false);
    assert.equal(await evaluate(`!!window.__infoRoot.querySelector('[data-id="outputs"], [data-id="tools"], [data-id="env"]')`), false);
    await evaluate(`window.__infoRoot.querySelector('.info-card-add').click()`);
    assert.deepEqual(await evaluate(`Array.from(window.__infoRoot.querySelectorAll('.info-card-tray-chip'), el => el.textContent.trim())`), ['环境']);
    await evaluate(`window.__infoRoot.querySelector('.info-card-tray-chip').click()`);
    await until(`!!window.__infoRoot.querySelector('[data-id="env"]')`, 'Manually add Environment');
    // Expand Context so the following scroll/fade checks still exercise an overflowing stack.
    await evaluate(`window.__infoRoot.querySelector('[data-id="context"] .info-card-title').click()`);
    await until(`!window.__infoRoot.querySelector('[data-entering]')`, 'Restored card is settled');
    const initial = await metrics();
    console.log(`Initial card geometry: ${JSON.stringify(initial)}`);
    assert.equal(initial.inert, false);
    assert.equal(initial.ariaHidden, null);

    // 以实测留白和实体宽推导边界,不依赖侧栏宽、滚动条或主题密度的硬编码。
    const outerExtra = (await evaluate("window.innerWidth")) - initial.paneWidth;
    const cardInset = initial.paneWidth - initial.region;
    const boundary = outerExtra + cardInset + initial.gap * 2 + initial.threshold;
    const wide = Math.round(boundary + 130);
    // 真实窗口缩放使用远离边界的尺寸,避免系统窗口约束/布局断点带来的误差。
    const narrow = Math.round(boundary - 80);
    await resize(wide, 680);
    await settled(false);
    const squeezed = await metrics();
    assert.ok(squeezed.textWidth >= squeezed.threshold);
    assert.ok((squeezed.natural - squeezed.region) / squeezed.natural > 0.1, "新规则应允许超过旧 10% 收窄预算仍显示");
    assert.ok(squeezed.shrink > squeezed.natural * 0.1);
    assert.ok(Math.abs(squeezed.messageWidth - squeezed.textWidth) < 1, "可见文字列应正确避让卡片");

    const stackBounds = `(() => {
      const root = window.__infoRoot, pane = root.parentElement;
      const dock = pane.querySelector('.chat-dock-wrapper');
      const composer = dock.querySelector('.floating-input-card').getBoundingClientRect();
      const stack = root.getBoundingClientRect(), card = root.querySelector('.info-card').getBoundingClientRect();
      const divider = pane.closest('.main-chat-view').getBoundingClientRect().right;
      const hit = x => root.contains(document.elementFromPoint(x, card.top + 24));
      const message = pane.querySelector('.user-msg-container').getBoundingClientRect();
      return { left: card.left, right: card.right, divider,
        messageWidth: message.width, messageCenter: message.left + message.width / 2, composerCenter: composer.left + composer.width / 2,
        replyWidth: pane.querySelector('.assistant-block').getBoundingClientRect().width, composerWidth: composer.width,
        coveredHit: divider < card.right - 2 && hit(Math.max(card.left + 1, divider + 1)),
        exposedHit: divider > card.left + 2 && hit(card.left + 1),
        inShadow: composer.right > stack.left, overlaps: composer.right > card.left,
        scrollable: root.scrollHeight > root.clientHeight, bottom: stack.bottom,
        paneBottom: pane.getBoundingClientRect().bottom, dockTop: dock.getBoundingClientRect().top };
    })()`;
    await until(`(${stackBounds}).scrollable`, 'Expanded cards fill the scroll area');
    const beside = await evaluate(stackBounds);
    assert.ok(beside.scrollable && beside.inShadow && !beside.overlaps, `输入框只进入阴影留白：${JSON.stringify(beside)}`);
    assert.ok(beside.paneBottom - beside.bottom <= 16, `并排时卡片应使用面板全高：${JSON.stringify(beside)}`);
    // Scroll a real card behind the title. Sampling the change between black and white
    // at its inside edge measures how much card is visible, independent of theme.
    const probe = await evaluate(`(() => {
      const root = window.__infoRoot, header = root.closest('main').querySelector('.main-chat-header');
      const title = header.getBoundingClientRect(), first = root.querySelector('.info-card');
      const height = Math.ceil(parseFloat(getComputedStyle(header, '::before').height)) + 8;
      const card = [...root.querySelectorAll('.info-card')].find(el => el.offsetHeight > height + 24);
      const firstGap = first.getBoundingClientRect().top - title.bottom;
      root.scrollTop += card.getBoundingClientRect().top - title.top + 12;
      card.dataset.fadeProbe = '';
      return { firstGap, rect: { x: Math.ceil(card.getBoundingClientRect().left) + 6,
        y: Math.round(title.top), width: 1, height } };
    })()`);
    assert.equal(probe.firstGap, 12, 'First card keeps its inset below the title');
    const checkTitleFade = async () => {
      const sample = async color => {
        await evaluate(`document.querySelector('[data-fade-probe]').style.backgroundColor = '${color}';
          new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`);
        const pixels = (await win.webContents.capturePage(probe.rect)).toBitmap({ scaleFactor: 1 });
        return [5, Math.round(probe.rect.height * .65), probe.rect.height - 2].map(y => pixels[y * 4]);
      };
      const dark = await sample('black'), light = await sample('white');
      const [top, middle, below] = light.map((v, i) => v - dark[i]);
      assert.ok(top < 15 && middle > top + 20 && middle < below - 20 && below > 245,
        `Card fades continuously beneath the title: ${[top, middle, below]}`);
      assert.ok(await evaluate(hitTarget(cardsToggle)), 'Scrolled cards must not intercept titlebar controls');
    };
    await checkTitleFade();
    // Compare the painted fade, not hit testing: the opaque dock backing ignores pointer events.
    const fadeRect = await evaluate(`(() => {
      const card = window.__infoRoot.querySelector('.info-card').getBoundingClientRect();
      return { x: Math.ceil(card.left), y: Math.floor(${beside.bottom}) - 30, width: Math.floor(card.width), height: 30 };
    })()`);
    const fadePixels = async () => (await win.webContents.capturePage(fadeRect)).toBitmap();
    const baseline = await fadePixels();
    assert.ok(baseline.length > 0, 'Expected a painted card stack');
    for (const [trigger, menu] of [
      ['.model-pill', '.model-popover, .combined-model-popover'],
      ['.mode-combined', '.mode-popover'],
    ]) {
      const click = () => evaluate(`document.querySelector('.chat-dock-wrapper ${trigger}').click(); true`);
      await click();
      await until(hitTarget(menu), `Visible and interactive ${menu}`);
      await checkTitleFade();
      assert.ok(baseline.equals(await fadePixels()), `${menu} must not cover the info card fade`);
      await click();
      await until(`!document.querySelector('${menu}')`, `Dismiss ${menu}`);
    }
    await evaluate(`document.querySelector('[data-fade-probe]').style.removeProperty('background-color');
      window.__infoRoot.scrollTop = 0; true`);
    console.log('PASS Scrolled cards share the title fade; composer menus preserve both card fades');
    await evaluate(`window.__infoRoot.parentElement.querySelector('.chat-dock-wrapper').style.setProperty('--composer-overhang', '48px'); true`);
    await until(`(() => { const b = ${stackBounds}; return b.overlaps && b.bottom <= b.dockTop; })()`, "输入框实际压到卡片时才预留底部空间");
    await evaluate(`window.__infoRoot.parentElement.querySelector('.chat-dock-wrapper').style.removeProperty('--composer-overhang'); true`);
    await until(`(() => { const b = ${stackBounds}; return !b.overlaps && b.bottom === ${beside.bottom}; })()`, "输入框不再重叠时恢复卡片高度");

    const assertLaneMotion = (frames, full, split) => {
      const progress = f => (full.divider - f.divider) / (full.divider - split.divider);
      assert.ok(frames.filter(f => progress(f) > 0.05 && progress(f) < 0.95).length >= 2, 'Exercise intermediate panel widths');
      for (const key of ['messageWidth', 'replyWidth', 'composerWidth', 'messageCenter', 'composerCenter']) {
        assert.ok(Math.abs(full[key] - split[key]) > 2, `Exercise a visible change in ${key}`);
        for (const frame of frames) {
          const expected = full[key] + progress(frame) * (split[key] - full[key]);
          assert.ok(Math.abs(frame[key] - expected) < 1, `${key}: expected ${expected} at ${frame.divider}, got ${frame[key]}`);
        }
      }
    };
    const panelToggle = '.panel-layout-actions > button';
    for (const close of [panelToggle, '.workbench-tab-close']) {
      const opening = await capture(() => evaluate(`document.querySelector('${panelToggle}').click()`),
        `({ ...${stackBounds}, opacity: Number(getComputedStyle(window.__infoRoot).opacity), visibility: getComputedStyle(window.__infoRoot).visibility })`);
      const partial = opening.filter(f => f.divider < beside.right - 1 && f.divider > beside.left + 1);
      assert.ok(partial.length >= 2, 'The advancing divider must cross the stationary card');
      const pushed = opening.find(f => f.divider > beside.left + 1 && (Math.abs(f.left - beside.left) > 0.5 || f.opacity !== 1 || f.visibility !== 'visible' || f.coveredHit));
      assert.ok(!pushed, `Opening moved a visible card from ${beside.left}: ${JSON.stringify(pushed)}`);
      await settled(true);
      const split = await evaluate(stackBounds);
      assert.ok(Math.abs(split.composerCenter - split.messageCenter) < 1, 'The split transcript and composer share a center');
      assert.ok(Math.abs(split.composerWidth - split.replyWidth - 24) < 1, 'Replies sit 12px inside each composer edge');
      assertLaneMotion(opening, beside, split);
      if (close === panelToggle) {
        const toggle = () => evaluate(`document.querySelector('${panelToggle}').click()`);
        const reversed = await capture(async () => {
          await toggle();
          await until(`(${stackBounds}).divider > ${(split.divider + beside.divider) / 2} && !!document.querySelector('.workbench-panel.is-closing')`, 'Reverse a moving panel');
          await toggle();
        }, stackBounds);
        assertLaneMotion(reversed, beside, split);
        await settled(true);
      }
      const frames = await capture(() => evaluate(`document.querySelector('${close}').click()`),
        `({ ...${stackBounds}, closing: !!document.querySelector('.workbench-panel.is-closing'), opacity: Number(getComputedStyle(window.__infoRoot).opacity) })`);
      const closing = frames.filter(f => f.closing);
      assert.ok(closing.some(f => f.divider <= beside.left), `${close}: start behind the workbench`);
      assert.ok(closing.some(f => f.divider > beside.left && f.divider < beside.right && f.exposedHit), `${close}: reveal a slice of the card: ${JSON.stringify(closing.map(({ divider, left, exposedHit, opacity }) => [divider, left, exposedHit, opacity]))}`);
      const moved = frames.slice(frames.indexOf(closing[0])).find(f => f.opacity !== 1 || Math.abs(f.left - beside.left) > 0.5 || Math.abs(f.right - beside.right) > 0.5 || f.coveredHit);
      assert.ok(!moved, `${close}: cards must stay at rest behind the moving divider: ${JSON.stringify(moved)}`);
      assertLaneMotion(frames, beside, split);
      const shifted = closing.find(f => !f.overlaps && f.bottom !== beside.bottom);
      assert.ok(!shifted, `Closing the workbench moved the bottom fade despite no overlap: ${JSON.stringify(shifted)}`);
      await settled(false);
    }
    console.log('PASS Opening and reopening cover stationary cards; folding or closing the last tab uncovers them');

    await resize(1550, 680);
    const previousWidth = await evaluate(`document.documentElement.style.getPropertyValue('--workbench-width')`);
    await evaluate(`document.documentElement.style.setProperty('--workbench-width', '320px')`);
    const room = await capture(() => evaluate(`document.querySelector('${panelToggle}').click()`));
    assert.ok(room.every(f => !f.concealed && !f.inert && f.opacity === 1), 'Keep cards alongside the workbench when both fit');
    assert.ok(room[0].paneWidth - room.at(-1).paneWidth > 300, 'Exercise a real split and not just the closed layout');
    await capture(() => evaluate(`document.querySelector('.workbench-tab-close').click()`));
    await evaluate(`document.documentElement.style.setProperty('--workbench-width', ${JSON.stringify(previousWidth)})`);
    await resize(wide, 680);
    await settled(false);

    const checkNoReveal = async label => {
      await evaluate(`document.querySelector('${panelToggle}').click()`);
      await until(`!!document.querySelector('.workbench-tab-close')`, 'Workbench opened');
      const frames = await capture(() => evaluate(`document.querySelector('.workbench-tab-close').click()`));
      assert.ok(frames.every(f => f.concealed && f.inert && f.opacity === 0), `${label}: keep the cards hidden throughout the close`);
    };
    const toggleCards = () => evaluate(`document.querySelector(${JSON.stringify(cardsToggle)}).click()`);
    await toggleCards();
    await settledCards(true);
    await checkNoReveal('Manually hidden');
    await toggleCards();
    await settledCards(false);
    await resize(narrow);
    await settledCards(true);
    await checkNoReveal('Too narrow even without the workbench');
    assert.ok((await metrics()).textWidth < (await metrics()).threshold);
    await resize(wide);
    await settledCards(false);
    console.log("PASS Real Electron window automatically hides and restores cards across wide → narrow → wide transitions");

    // 精确边界单独用 pane 的 CSS 宽度测试,无需窗口系统支持恰好某个整数尺寸。
    const beforeExact = await metrics();
    const paneBoundary = beforeExact.paneWidth - beforeExact.region + beforeExact.gap * 2 + beforeExact.threshold;
    await setPaneWidth(paneBoundary);
    await settled(false);
    const exact = await metrics();
    console.log(`Exact boundary geometry: ${JSON.stringify(exact)}`);
    assert.equal(exact.textWidth, exact.threshold, "精确测到 1.25 倍边界");
    assert.equal(exact.concealed, false, "恰好 1.25 倍时显示");
    const exitFrames = await capture(() => setPaneWidth(paneBoundary - 1));
    assertSlide(exitFrames, true, "自动向右退出");
    await settled(true);
    const hidden = await metrics();
    assert.ok(hidden.textWidth < hidden.threshold);
    assert.equal(hidden.shift, 0, "隐藏时应释放左移");
    assert.equal(hidden.shrink, 0, "隐藏时应释放收窄");
    assert.ok(Math.abs(hidden.messageWidth - hidden.natural) < 1, "隐藏后文字恢复自然宽度");
    assert.equal(hidden.inert, true);
    assert.equal(hidden.ariaHidden, "true");
    assert.equal(await evaluate(`(() => {
      const button = window.__infoRoot.querySelector('button'); button.focus();
      return window.__infoRoot.contains(document.activeElement);
    })()`), false, "隐藏卡片不能获得键盘焦点");
    const enterFrames = await capture(() => setPaneWidth(null));
    assertSlide(enterFrames, false, "自动从右进入");
    await settled(false);
    assert.equal((await metrics()).inert, false);
    console.log("PASS Wide → narrow → wide transitions, 10% budget replacement, exact 1.25× boundary, released text width, inert/a11y state, and bidirectional animation");

    // 动画进行中反转,同一个栈从当前位置返回;稳定宽度不产生显隐振荡。
    await evaluate(`window.__infoChanges = []; window.__infoObserver = new MutationObserver(() => {
      window.__infoChanges.push(window.__infoRoot.dataset.concealed === 'true');
    }); window.__infoObserver.observe(window.__infoRoot, { attributes: true, attributeFilter: ['data-concealed'] }); true`);
    await resize(narrow);
    await until(`(() => { const m = ${metricsCode}; return m.concealed && m.x > 2 && m.x < m.rootWidth - 2; })()`, "反转前退出动画已开始");
    const beforeReverse = await metrics();
    await resize(wide);
    await until("!window.__infoRoot.hasAttribute('data-concealed')", "动画中途改为显示");
    const afterReverse = await metrics();
    assert.ok(afterReverse.x > 0 && afterReverse.x < afterReverse.rootWidth + 24, "反转不应瞬间跳到起点/终点");
    assert.ok(afterReverse.opacity > 0, "反转不应闪成全透明");
    assert.ok(beforeReverse.sameRoot && afterReverse.sameRoot);
    await settled(false);
    await pause(450);
    assert.deepEqual(await evaluate("window.__infoChanges"), [true, false], "快速反转之后不应自动振荡");
    await evaluate("window.__infoObserver.disconnect(); true");
    console.log("PASS Rapid mid-animation reversal stays continuous; the card stack remains mounted and does not oscillate after settling");

    // 手动切换同样滑动,且卡片折叠状态与 DOM 节点都保留。
    await evaluate(`window.__stateCard = window.__infoRoot.querySelector('.info-card');
      window.__stateCard.querySelector('.info-card-title').click(); true`);
    await until("window.__stateCard.hasAttribute('data-collapsed')", "卡片内部折叠状态");
    await evaluate("window.__cardState = localStorage.getItem('vela.infoCards'); true");
    await checkToggle(toggleCards, true, "手动向右退出");
    assert.equal((await metrics()).inert, true);
    await checkToggle(toggleCards, false, "手动从右进入");
    assert.equal(await evaluate("window.__stateCard === window.__infoRoot.querySelector('.info-card') && window.__stateCard.hasAttribute('data-collapsed')"), true);
    assert.equal(await evaluate("localStorage.getItem('vela.infoCards') === window.__cardState"), true);
    console.log("PASS Manual collapse/expand button animates both ways and preserves card state");

    win.webContents.debugger.attach("1.3");
    await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await until("matchMedia('(prefers-reduced-motion: reduce)').matches", "减少动态效果媒体查询");
    await resize(narrow);
    await until("window.__infoRoot.dataset.concealed === 'true'", "减少动态效果模式隐藏");
    const reducedHidden = await metrics();
    assert.equal(reducedHidden.x, 0);
    assert.equal(reducedHidden.opacity, 0);
    assert.equal(reducedHidden.visibility, "hidden");
    // 全局 reduced-motion 的 !important 可能把 none 统一为 0.01ms,仍应小于一个可见帧。
    assert.ok(reducedHidden.transition.split(",").every(value => parseFloat(value) <= 0.00001));
    await resize(wide);
    await until("!window.__infoRoot.hasAttribute('data-concealed')", "减少动态效果模式显示");
    const reducedShown = await metrics();
    assert.equal(reducedShown.x, 0);
    assert.equal(reducedShown.opacity, 1);
    assert.equal(reducedShown.inert, false);
    assert.ok(reducedShown.transition.split(",").every(value => parseFloat(value) <= 0.00001));
    const instantOpen = await capture(() => evaluate(`document.querySelector('${panelToggle}').click()`), stackBounds);
    const instantClose = await capture(() => evaluate(`document.querySelector('.workbench-tab-close').click()`), stackBounds);
    for (const key of ['messageWidth', 'replyWidth', 'composerWidth']) {
      const from = instantOpen.at(-1)[key], to = instantClose.at(-1)[key];
      assert.ok(Math.abs(from - to) > 2);
      const intermediate = [...instantOpen, ...instantClose].find(f => Math.min(Math.abs(f[key] - from), Math.abs(f[key] - to)) >= 1);
      assert.ok(!intermediate, `Reduced motion: unexpected ${key} ${intermediate?.[key]} between ${from} and ${to}`);
    }
    await win.webContents.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    win.webContents.debugger.detach();
    console.log("PASS prefers-reduced-motion has no displacement or visible transition, with correct visibility and interaction state");

    await evaluate(`document.querySelector('${panelToggle}').click()`);
    await until(`!!document.querySelector('.workbench-fullscreen-button')`);
    await evaluate(`document.querySelector('.workbench-fullscreen-button').click()`);
    const returnToChat = async (width, concealed) => {
      await until(`!!document.querySelector('[data-floating-chat]') && !document.documentElement.hasAttribute('data-view-transition')`);
      await resize(width);
      const frames = await capture(() => evaluate(`document.querySelector('.workbench-pinned-chat').click()`));
      const pinned = frames.filter(f => f.rootWidth > 0);
      assert.ok(pinned.length, 'Sample the restored pinned chat');
      const wrong = pinned.find(f => f.concealed !== concealed || f.inert !== concealed || f.opacity !== Number(!concealed) ||
        f.visibility !== (concealed ? 'hidden' : 'visible') || (!concealed && Math.abs(f.x) > .01));
      assert.ok(!wrong, `Fullscreen tab return must show the final card layout from the first frame: ${JSON.stringify(wrong)}`);
    };
    const leaveChat = () => evaluate(`document.querySelector('.workbench-tab').click()`);
    await returnToChat(1440, false);
    await leaveChat();
    await returnToChat(640, true);
    await leaveChat();
    await returnToChat(1440, false);
    await evaluate(`window.__infoRoot = document.querySelector('.info-card-stack'); true`);
    const collapse = await capture(() => evaluate(`document.querySelector('.workbench-chat-actions button[aria-label="收起信息卡片"]').click()`));
    assertSlide(collapse, true, '全屏主代理手动收起');
    await settled(true);
    await leaveChat();
    await returnToChat(1440, true);
    await evaluate(`document.querySelector('.workbench-tab-close').click()`);
    await until(`!document.querySelector('.workbench-fullscreen')`);
    console.log('PASS Fullscreen tab returns respect the current width and manual collapse without a drawer transition');

    await evaluate(`document.querySelector('.main-chat-header button[aria-label="展开信息卡片"]').click()`);
    await settled(false);
    const closeSample = `(() => {
      const panel = document.querySelector('.workbench-panel');
      const stack = document.querySelector('.info-card-stack');
      const card = stack?.querySelector('.info-card').getBoundingClientRect();
      return { closing: !!panel?.classList.contains('is-closing'), edge: panel?.getBoundingClientRect().left,
        left: card?.left, right: card?.right, top: card?.top, opacity: stack && Number(getComputedStyle(stack).opacity) };
    })()`;
    const resting = await evaluate(closeSample);
    await evaluate(`document.querySelector('${panelToggle}').click()`);
    await until(`!!document.querySelector('[data-floating-chat]') && !document.querySelector('.info-card-stack')`);
    const reveal = await capture(() => evaluate(`document.querySelector('.workbench-tab-close').click()`), closeSample);
    assert.ok(reveal.some(f => f.closing && f.edge < resting.left), 'Lay out the cards before the fullscreen panel uncovers them');
    assert.ok(reveal.some(f => f.closing && f.edge > resting.left && f.edge < resting.right), 'Only the fullscreen panel moves across the cards');
    for (const f of reveal.slice(reveal.findIndex(f => f.closing))) {
      assert.ok(f.opacity === 1 && f.left === resting.left && f.right === resting.right && f.top === resting.top,
        `Fullscreen close must not move or fade the cards: ${JSON.stringify({ f, resting })}`);
    }
    console.log('PASS Closing the last fullscreen tab reveals stationary, fully opaque cards');

    const input = win.webContents.debugger;
    const clickTarget = async (selector, across) => {
      const point = await evaluate(hitTarget(selector, across));
      assert.ok(point, `Expected an unobstructed click target: ${selector}`);
      for (const type of ['mousePressed', 'mouseReleased']) {
        await input.sendCommand('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount: 1 });
      }
      return point;
    };
    const transcript = '.main-chat-view .chat-scroll-area';
    const cardTitle = '.info-card-stack .info-card-title';
    const clickCards = () => clickTarget(cardsToggle);
    const clickTranscript = () => clickTarget(transcript, 0.25);
    const pressCardsShortcut = async () => {
      for (const type of ['rawKeyDown', 'keyUp']) {
        await input.sendCommand('Input.dispatchKeyEvent', { type, key: 'j', code: 'KeyJ', modifiers: 4, windowsVirtualKeyCode: 74 });
      }
    };
    const checkNarrowToggle = async (action, concealed, label) => {
      const before = await metrics();
      assert.ok(before.textWidth < before.threshold, `${label}: the cards must not fit beside chat`);
      const frames = await capture(action);
      await settledCards(concealed);
      const laneKeys = ['messageWidth', 'messageCenter', 'replyWidth', 'replyRight', 'composerWidth', 'composerCenter'];
      const moved = [before, ...frames, await metrics()].find(frame => frame.shift !== 0 || Math.abs(frame.shrink) >= 0.1 ||
        laneKeys.some(key => Math.abs(frame[key] - before[key]) >= 0.1));
      assert.ok(!moved, `${label}: the transcript and composer must stay at their natural widths and positions: ${JSON.stringify({ before, moved })}`);
    };
    input.attach('1.3');
    try {
      await settledCards(false);
      await resize(narrow);
      await settledCards(true);
      await checkNarrowToggle(clickCards, false, 'One button press opens auto-hidden cards');
      const expanded = await evaluate(`document.querySelector('${cardTitle}').getAttribute('aria-expanded') === 'true'`);
      let cardPoint;
      const interaction = await capture(async () => { cardPoint = await clickTarget(cardTitle); });
      await until(`document.querySelector('${cardTitle}').getAttribute('aria-expanded') === '${!expanded}'`, 'The overlaid card responds to a click');
      assert.ok(interaction.every(frame => !frame.concealed && frame.opacity === 1), 'Clicking inside a card must not dismiss it');
      await settledCards(false);
      await checkNarrowToggle(clickTranscript, true, 'An exposed transcript click dismisses the cards');
      assert.ok(await evaluate(`document.querySelector('${transcript}').contains(document.elementFromPoint(${cardPoint.x}, ${cardPoint.y}))`),
        'The visible card covered part of the transcript without moving the lane');
      await checkNarrowToggle(clickCards, false, 'The button reopens the cards without a resize');
      await checkNarrowToggle(() => clickTarget('.chat-dock-wrapper [role="textbox"]'), true, 'A composer click also dismisses the reopened cards');

      await resize(wide);
      await settledCards(false);
      const wideLane = await metrics();
      assert.ok(wideLane.textWidth >= wideLane.threshold && wideLane.shrink > 1, 'Cards are docked beside chat again');
      const docked = await capture(clickTranscript);
      assert.ok(docked.every(frame => !frame.concealed && frame.opacity === 1), 'The same chat click must not dismiss docked cards');
      await settledCards(false);

      await resize(narrow);
      await settledCards(true);
      await checkNarrowToggle(pressCardsShortcut, false, 'The shortcut opens auto-hidden cards');
      await checkNarrowToggle(pressCardsShortcut, true, 'The shortcut closes the cards');
      await checkNarrowToggle(clickCards, false, 'The button reopens the cards after toggle-info');
      await checkNarrowToggle(clickCards, true, 'The button also closes the overlay');

      await resize(wide);
      await settledCards(false);
      await clickCards();
      await settledCards(true);
      await evaluate(`document.querySelector('${panelToggle}').click()`);
      await until(`!!document.querySelector('.workbench-restore')`, 'Return to the saved fullscreen workbench');
      await capture(() => evaluate(`document.querySelector('.workbench-restore').click()`));
      await settledCards(true);
      await checkNarrowToggle(clickCards, false, 'The narrow split can overlay cards even when normally folded');
      await checkNarrowToggle(() => clickTarget('.chat-dock-wrapper [role="textbox"]'), true, 'A split-chat click dismisses only the overlay');
      await capture(() => evaluate(`document.querySelector('.workbench-tab-close').click()`));
      await settledCards(true);
    } finally { input.detach(); }
    console.log('PASS Narrow cards overlay the transcript without shifting or shrinking chat, respond to clicks, and dismiss independently of docked cards');

    // Match the reported layout: 52px navigation rail, 6px inset and 264px sidebar.
    await evaluate(`localStorage.setItem('vela.navLayout', JSON.stringify('rail'));
      localStorage.setItem('vela.sidebar.widths', JSON.stringify({ left: 264 })); true`);
    win.setContentSize(1280, 800);
    await win.loadURL(`${process.env.VELA_INFO_CARDS_URL}?layout=floating&table`);
    await until(`!!document.querySelector('.nav-rail-layout .floating-environment')
      && !!document.querySelector('.assistant-block .md-table-scroll table')
      && document.querySelector('.chat-conversation-pane').getBoundingClientRect().left === 322`, "截图中的导航、侧栏和表格");
    await evaluate("window.__infoRoot = document.querySelector('.floating-environment'); true");
    await settled(false);
    const geometry = await evaluate(`(() => {
      const pane = document.querySelector('.chat-conversation-pane');
      const card = pane.querySelector('.floating-environment').getBoundingClientRect();
      const gap = parseFloat(getComputedStyle(pane.querySelector('.chat-scroll-area')).paddingLeft);
      const selectors = ['.user-msg-container', '.assistant-block', '.md-table-scroll'];
      const gaps = selectors.map(selector => card.left - pane.querySelector(selector).getBoundingClientRect().right);
      return { gap, gaps, width: window.innerWidth, height: window.innerHeight };
    })()`);
    assert.deepEqual([geometry.width, geometry.height], [1280, 800]);
    assert.ok(geometry.gap > 0 && geometry.gaps.every(gap => gap >= geometry.gap - 1),
      `Floating information must clear messages and the table: ${JSON.stringify(geometry)}`);
    console.log(`PASS 1280 × 800 floating information gaps: ${geometry.gaps.join(", ")} px`);
    const toggleEnvironment = () => evaluate(`document.querySelector('.main-chat-header button[aria-label*="环境卡片"]').click(); true`);
    await checkToggle(toggleEnvironment, true, "单张环境卡向右退出");
    assert.equal((await metrics()).inert, true);
    await checkToggle(toggleEnvironment, false, "单张环境卡从右进入");
    console.log("PASS Messages, replies, and the composer stay frame-synchronized while individual cards and stacks enter or exit");
    await resize(narrow);
    await until(`(() => {
      const m = ${metricsCode};
      return !document.querySelector('.info-card-stack') && m.shift === 0 && m.shrink === 0;
    })()`, "单张环境卡达到收窄上限");
    const legacy = await evaluate(`(() => {
      const card = document.querySelector('.floating-environment'), pane = card.parentElement;
      const natural = Math.min(pane.querySelector('.chat-message-surface').getBoundingClientRect().width, 760);
      const region = card.getBoundingClientRect().left - pane.getBoundingClientRect().left;
      return { cardShrink: Math.max(0, natural - region), natural, concealed: card.hasAttribute('data-concealed') };
    })()`);
    assert.ok(legacy.cardShrink >= legacy.natural * 0.4, "窄面板达到 40% 收窄上限时应保留文字宽度");
    assert.equal(legacy.concealed, false);
    console.log("PASS layout=floating preserves text width in a narrow panel");
    await checkSubagentCards();
    assert.deepEqual(diagnostics, [], "The preview page must not produce renderer errors");
    app.exit(0);
  } catch (error) {
    console.error(error);
    try { console.error(`Geometry at failure: ${JSON.stringify(await metrics())}`); } catch { /* The renderer may already have exited. */ }
    if (diagnostics.length) console.error(`Renderer diagnostics:\n${diagnostics.join("\n")}`);
    app.exit(1);
  }
  });
}

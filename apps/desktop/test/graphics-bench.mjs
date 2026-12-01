import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { app, BrowserWindow, safeStorage } from "electron";

const variant = process.argv[2] ?? "baseline";
const variants = ["baseline", "no-blur", "no-vibrancy", "reduced-motion", "no-css-motion", "no-text-motion", "header-only"];
assert.equal(process.platform, "darwin", "This manual benchmark uses macOS footprint. Run pnpm build first.");
assert.ok(variants.includes(variant), `Expected one of ${variants.join(", ")}`);
const temporary = realpathSync(mkdtempSync(join(tmpdir(), "vela-graphics-bench-")));
const home = join(temporary, "profile"), workspace = join(temporary, "workspace");
mkdirSync(home); mkdirSync(workspace);
Object.assign(process.env, { HOME: temporary, VELA_USER_DATA: home, VELA_CWD: workspace, VELA_PRODUCTION_HOME: join(temporary, "production"), PI_OFFLINE: "1", CODEX_HOME: join(temporary, "codex") });
delete process.env.ELECTRON_RENDERER_URL;
delete process.env.VELA_CAPTURE;
app.commandLine.appendSwitch("use-mock-keychain");
safeStorage.isEncryptionAvailable = () => false;
app.setPath("home", temporary);
app.setPath("userData", home);
app.on("browser-window-created", (_event, window) => window.setFocusable(false));
const runFile = promisify(execFile);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const median = values => [...values].sort((first, second) => first - second)[Math.floor(values.length / 2)];
const round = value => Number(value.toFixed(1));
const writeJson = (name, value) => writeFileSync(join(home, name), JSON.stringify(value));

async function seed() {
  const { SessionManager } = await import("@earendil-works/pi-coding-agent");
  const manager = SessionManager.create(workspace, join(home, "sessions"));
  for (let turn = 0; turn < 20; turn++) {
    manager.appendMessage({ role: "user", content: `Review sample ${turn}.`, timestamp: 1000 + turn * 2 });
    manager.appendMessage({ role: "assistant", content: [{ type: "text", text: `## Result ${turn}\n\nThis is a synthetic conversation.\n\n- Validated input\n- Checked output\n\n\`\`\`js\nconst result = ${turn};\n\`\`\`` }], stopReason: "stop", timestamp: 1001 + turn * 2 });
  }
  const id = manager.getSessionId();
  writeJson("conversations.json", { version: 2, conversations: [{ id, cwd: workspace, hasWorkspace: true, title: "Graphics benchmark", createdAt: 1000, updatedAt: 2000, messageCount: 40, toolCallCount: 0, sessionFile: manager.getSessionFile(), mode: "agent", instructions: "", plans: [], executionPlans: [], latestProposedPlanId: null, activeExecutionPlanId: null, goal: null, archivedAt: null }] });
  writeJson("ui-state.json", { "vela.onboarding.complete": "true", "vela.whatsNew.seen": JSON.parse(readFileSync(new URL("../package.json", import.meta.url))).version, "vela.locale": "en", "vela.appearance": "light", "vela.navLayout": '"classic"', "vela.infoLayout": "sidebar", "vela.conversationWorkbenchTabs": "false", "vela.borderlessInterface": "false", "vela.unfocusedGlassMode": '"unchanged"', "vela.runView": "true" });
  return id;
}

async function until(check, label) {
  const deadline = Date.now() + 12000;
  do { if (await check()) return; await delay(60); } while (Date.now() < deadline);
  throw new Error(`Timed out: ${label}`);
}

async function measure(gpuPid, js) {
  const gpu = () => app.getAppMetrics().find(process => process.pid === gpuPid)?.cpu.cumulativeCPUUsage;
  const start = performance.now(), cpuStart = gpu(), memory = [], surfaces = [];
  for (let sample = 0; sample < 5; sample++) {
    await delay(430);
    const { stdout } = await runFile("/usr/bin/footprint", ["-f", "bytes", "-p", String(gpuPid)]);
    const physical = stdout.match(/phys_footprint:\s+(\d+) B/);
    assert.ok(physical, "Missing GPU physical footprint");
    memory.push(Number(physical[1]) / 1048576);
    const surface = stdout.match(/^\s*(\d+) B[^\n]*\sIOSurface\s*$/m);
    surfaces.push(Number(surface?.[1] ?? 0) / 1048576);
  }
  const cpuEnd = gpu();
  assert.ok(Number.isFinite(cpuStart) && Number.isFinite(cpuEnd), "GPU process or its CPU clock is unavailable");
  return { footprintMiB: round(median(memory)), dirtyIOSurfaceMiB: round(median(surfaces)), gpuProcessCpuPercent: round((cpuEnd - cpuStart) * 100000 / (performance.now() - start)), runningAnimations: await js("document.getAnimations().filter(animation => animation.playState === 'running').reduce((counts, animation) => { const name = animation.animationName ?? animation.constructor.name; counts[name] = (counts[name] ?? 0) + 1; return counts; }, {})") };
}

async function run() {
  const conversationId = await seed();
  await import("../out/main/index.mjs");
  await until(() => BrowserWindow.getAllWindows().length, "main window");
  const window = BrowserWindow.getAllWindows()[0];
  window.setContentSize(1200, 800);
  const contents = window.webContents;
  const js = code => contents.executeJavaScript(code, true);
  await until(() => js("Boolean(window.vela && document.querySelector('.main-chat-view'))"), "renderer");
  if (variant === "no-vibrancy") window.setVibrancy(null);
  if (variant === "no-blur") await contents.insertCSS(":root { --glass-blur: none !important; }");
  if (variant === "header-only") await contents.insertCSS(".main-chat-view::before, .workbench-panel::before { bottom: auto; height: var(--header-height); }");
  if (variant === "no-text-motion") await contents.insertCSS(".fade-reply .md-fresh, .fade-thinking .md-fresh { animation: none !important; }");
  if (variant === "reduced-motion") {
    contents.debugger.attach();
    await contents.debugger.sendCommand("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  }
  if (variant === "reduced-motion" || variant === "no-css-motion") await contents.insertCSS("*, ::before, ::after { animation: none !important; transition: none !important; }");
  const state = await js(`window.vela.switchConversation(${JSON.stringify(conversationId)})`);
  await until(() => js("document.querySelectorAll('.user-msg-container').length === 20 && document.visibilityState === 'visible'"), "visible synthetic chat");
  const shell = await js(`(() => { const panel = getComputedStyle(document.querySelector('.main-chat-view'), '::before'); return { dpr: devicePixelRatio, size: [innerWidth, innerHeight], panelBlur: panel.backdropFilter, panelFilterHeight: panel.height }; })()`);
  assert.equal(shell.panelBlur === "none", variant === "no-blur");
  const gpuPid = app.getAppMetrics().find(process => process.type === "GPU")?.pid;
  assert.ok(gpuPid, "GPU process unavailable");
  await delay(900);
  const idle = await measure(gpuPid, js);
  const send = event => contents.send("session:event", event);
  send({ type: "state", state: { ...state, session: { ...state.session, status: "streaming", turnStartedAt: Date.now() } } });
  send({ type: "user_message", conversationId, text: "Report the results." });
  let deltas = 0;
  const timer = setInterval(() => send({ type: "text_delta", conversationId, delta: `word${++deltas} ` }), 50);
  try {
    await until(() => js("document.querySelector('.chat-message-surface')?.textContent.includes('word3 ')"), "stream delivery");
    await delay(750);
    const stream = await measure(gpuPid, js);
    console.log("GRAPHICS " + JSON.stringify({ variant, ...shell, idle, stream, deltas }));
  } finally { clearInterval(timer); }
}

const watchdog = setTimeout(() => { console.error("Graphics benchmark timed out"); app.exit(1); }, 45000);
app.on("quit", () => { clearTimeout(watchdog); rmSync(temporary, { recursive: true, force: true }); });
run().then(() => app.quit(), error => { console.error(error); app.exit(1); });

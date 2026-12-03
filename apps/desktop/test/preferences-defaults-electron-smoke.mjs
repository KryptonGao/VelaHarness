import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow } from "electron";
import { checkAtelierGlisse } from "./atelier-glisse-electron.mjs";

const temporary = mkdtempSync(join(tmpdir(), "vela-preference-defaults-"));
const home = join(temporary, "data");
mkdirSync(home);
process.env.VELA_USER_DATA = home;
process.env.VELA_CWD = temporary;
process.env.PI_OFFLINE = "1";
delete process.env.ELECTRON_RENDERER_URL;
delete process.env.VELA_CAPTURE;
writeFileSync(join(home, "ui-state.json"), JSON.stringify({ "vela.onboarding.complete": "true" }));
app.on("will-quit", () => rmSync(temporary, { recursive: true, force: true }));

async function until(check, label) {
  const deadline = Date.now() + 10_000;
  do {
    const result = await check();
    if (result) return result;
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error("Timed out waiting for " + label);
}

async function run() {
  await import("../out/main/index.mjs");
  const window = await until(() => BrowserWindow.getAllWindows()[0], "app window");
  const evaluate = (fn, arg) => window.webContents.executeJavaScript("(" + fn + ")(" + (arg === undefined ? "" : JSON.stringify(arg)) + ")");
  const readPreferences = expected => evaluate(keys => Object.fromEntries(
    keys.map(key => [key, window.vela.uiStorage.getItem("vela." + key)]),
  ), Object.keys(expected));

  const defaults = {
    appearance: "system", locale: "zh-TW", "theme.light": "daylight", "theme.dark": "midnight",
    "theme.custom": "[]", "font.code.size": "15", glassTint: "neutral", sidebarCardGlass: "true",
    unfocusedGlassMode: "absolute", unfocusedGlassIncrease: "40",
    infoLayout: "floating", environmentCollapsed: "true", conversationWorkbenchTabs: "true",
    borderlessInterface: "true", soundEffects: "false", raceEnabled: "false", liquidGlassEnabled: "false",
    toolDisplay: "compact", toolFold: "none", toolIconColor: "gray", filePath: "false",
    runView: "true", thinkingGroupMode: "codex", thinkingTitleStyle: "normal-muted",
    thinkingGroupHeight: "280", commandDetailHeight: "240", toolDetailHeight: "240",
    thinkingGroupHeightGrow: "true", replyPop: "false", thinkingPop: "false",
    thinkingSummaryStyle: "prose", thinkingSummaryModel: "null", inputPredictionModel: "null",
  };

  await until(() => evaluate(() => Boolean(document.querySelector(".nav-rail-layout.layout-floating.borderless-interface"))), "default layout");
  assert.deepEqual(await readPreferences(defaults), defaults);
  assert.equal(await evaluate(() => window.vela.uiStorage.getItem("vela.asyncCompaction.enabled")), undefined);
  assert.equal(await evaluate(() => document.querySelector('.atelier-mode-rail [aria-pressed="true"]')?.textContent), "Build");
  assert.equal(await evaluate(() => Boolean(document.getElementById("glisse-styles"))), false, "the default rail does not load Glisse");
  const sendIcon = () => evaluate(() => document.querySelector(".composer-action-stack .send svg")?.getAttribute("data-icon"));
  const hasCapsuleComposer = () => evaluate(() => Boolean(document.querySelector(".floating-input-card > .composer-capsule:has([role=textbox]) + .composer-tray")));
  assert.equal(await sendIcon(), "arrow-up");
  assert.ok(await hasCapsuleComposer(), "the default start page uses the capsule composer");
  assert.deepEqual(await evaluate(() => {
    const root = document.documentElement;
    return {
      lang: root.lang,
      startPage: document.querySelector("[data-home-style]")?.dataset.homeStyle,
      codeScale: Number(root.style.getPropertyValue("--code-scale")),
      focusedGlass: getComputedStyle(root).getPropertyValue("--focused-glass-fill").trim(),
    };
  }), {
    lang: "zh-TW", startPage: "atelier", codeScale: 15 / 14,
    focusedGlass: await evaluate(() => document.documentElement.dataset.scheme === "dark")
      ? "rgb(0 0 0 / 0.15)" : "rgb(255 255 255 / 0.15)",
  });
  await evaluate(() => document.querySelector(".nav-rail-footer .nav-rail-item:last-child").click());
  await until(() => evaluate(() => Boolean(document.querySelector('[data-setting-id="theme"]'))), "appearance settings");
  assert.deepEqual(await evaluate(() => ({
    glassTint: Boolean(document.querySelector('[data-setting-id="glass-tint"]')),
    glassOpacity: Boolean(document.querySelector('[data-setting-id="glass-opacity"]')),
    unfocusedGlass: Boolean(document.querySelector('[data-setting-id="unfocused-glass"]')),
    sidebarCardGlass: Boolean(document.querySelector('[data-setting-id="sidebar-card-glass"]')),
    unifiedIcons: Boolean(document.querySelector('[data-setting-id="unified-icons"]')),
  })), { glassTint: false, glassOpacity: false, unfocusedGlass: false, sidebarCardGlass: false, unifiedIcons: false });
  await evaluate(() => [...document.querySelectorAll(".settings-nav-item")][1].click());
  await until(() => evaluate(() => Boolean(document.querySelector('[data-setting-id="info-layout"]'))), "interface settings");
  const raceSwitch = '[data-setting-id="race"] [role="switch"]';
  const raceChecked = () => evaluate(selector => document.querySelector(selector)?.getAttribute("aria-checked"), raceSwitch);
  assert.equal(await raceChecked(), "false");
  assert.equal(await evaluate(selector => document.querySelector(selector).closest(".settings-group").querySelector("h3").textContent, raceSwitch), "實驗性功能");
  const startRace = () => evaluate(() => window.vela.races.start({}));
  await assert.rejects(startRace, /实验性功能/);
  await evaluate(selector => document.querySelector(selector).focus(), raceSwitch);
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Space" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Space" });
  await until(async () => await raceChecked() === "true", "Race enabled with the keyboard");
  assert.deepEqual(await evaluate(() => window.vela.races.list()), { races: [], error: null });
  const liquidGlassSwitch = '[data-setting-id="liquid-glass"] [role="switch"]';
  const liquidGlassChecked = () => evaluate(selector => document.querySelector(selector)?.getAttribute("aria-checked"), liquidGlassSwitch);
  const liquidGlassStored = () => evaluate(() => window.vela.uiStorage.getItem("vela.liquidGlassEnabled"));
  assert.equal(await liquidGlassChecked(), "false");
  assert.equal(await evaluate(selector => document.querySelector(selector).closest(".settings-group").querySelector("h3").textContent, liquidGlassSwitch), "實驗性功能");
  assert.equal(await evaluate(() => !!document.querySelector(".lg-switch, .lg-slider, #glisse-styles")), false);
  await evaluate(selector => document.querySelector(selector).focus(), liquidGlassSwitch);
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Space" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Space" });
  await until(async () => await liquidGlassChecked() === "true" && await liquidGlassStored() === "true", "Liquid Glass enabled and saved");
  await until(() => evaluate(selector => document.activeElement === document.querySelector(selector) &&
    [...document.querySelectorAll('.settings-content [role="switch"]')].every(control => control.matches(".lg-switch")), liquidGlassSwitch),
  "settings switches become glass without losing keyboard focus");
  const glassSearch = '.settings-nav .lg-input input[role="combobox"]';
  await until(() => evaluate(selector => document.querySelector(selector) &&
    !!document.querySelector('[data-setting-id="conversation-link-target"] .lg-segmented [aria-checked="true"]'), glassSearch), "glass search and settings choices");
  await evaluate(selector => document.querySelector(selector).focus(), glassSearch);
  await window.webContents.insertText("glass toolbar");
  await until(() => evaluate(selector => {
    const field = document.querySelector(selector);
    const result = document.getElementById(field.getAttribute("aria-activedescendant"));
    return result?.textContent.includes("液態玻璃") && document.getElementById(field.getAttribute("aria-controls"))?.contains(result);
  }, glassSearch), "glass settings search links to the localized result");
  await evaluate(() => document.querySelector(".settings-nav .vela-glass-search-clear").click());
  assert.ok(await evaluate(selector => document.activeElement === document.querySelector(selector) && !document.activeElement.value, glassSearch));
  assert.deepEqual(await evaluate(() => ({
    sendButtonIcon: Boolean(document.querySelector('[data-setting-id="send-button-icon"]')),
    composerLayout: Boolean(document.querySelector('[data-setting-id="composer-layout"]')),
    navLayout: Boolean(document.querySelector('[data-setting-id="nav-layout"]')),
    borderlessInterface: Boolean(document.querySelector('[data-setting-id="borderless-interface"]')),
    conversationWorkbenchTabs: Boolean(document.querySelector('[data-setting-id="conversation-workbench-tabs"]')),
    usageRingThreshold: Boolean(document.querySelector('[data-setting-id="usage-ring-threshold"]')),
    combinedModelPicker: Boolean(document.querySelector('[data-setting-id="combined-model-picker"]')),
    infoLayout: Boolean(document.querySelector('[data-setting-id="info-layout"]')),
    startPageStyle: Boolean(document.querySelector('[data-setting-id="start-page-style"]')),
    workbenchSplit: Boolean(document.querySelector('[data-setting-id="workbench-split"]')),
    elasticScroll: Boolean(document.querySelector('[data-setting-id="elastic-scroll"]')),
  })), {
    sendButtonIcon: false, composerLayout: false, navLayout: false, borderlessInterface: false,
    conversationWorkbenchTabs: false, usageRingThreshold: false, combinedModelPicker: false,
    infoLayout: true, startPageStyle: true, workbenchSplit: true, elasticScroll: true,
  });
  console.log("PASS default appearance, interface and conversation preferences on a fresh profile");

  await evaluate(() => document.querySelector(".settings-nav-item").click());
  const codeSizeSlider = '[data-setting-id="code-font-size"] .lg-slider > input';
  await until(() => evaluate(selector => !!document.querySelector(selector), codeSizeSlider), "glass font-size slider");
  await evaluate(selector => document.querySelector(selector).focus(), codeSizeSlider);
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Home" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Home" });
  await until(() => evaluate(() => window.vela.uiStorage.getItem("vela.font.code.size") === "8"), "glass slider saves minimum size");
  assert.equal(await evaluate(selector => document.querySelector(selector).getAttribute("aria-valuetext"), codeSizeSlider), "8 px");
  await evaluate(() => document.querySelectorAll(".settings-nav-item")[1].click());
  await until(async () => await liquidGlassChecked() === "true", "interface settings restored");
  await evaluate(() => document.querySelector('.nav-rail-group [data-icon="home"]').closest("button").click());
  await checkAtelierGlisse({ evaluate, until, webContents: window.webContents });

  const overrides = {
    locale: "en", navLayout: '"classic"', startPageStyle: '"deck"', "font.code.size": "14",
    infoLayout: "sidebar", toolFold: "message", toolIconColor: "true", soundEffects: "true",
    conversationWorkbenchTabs: "false", borderlessInterface: "false", runView: "false",
    glassTint: "theme", glassOpacity: "42", toolDetailHeight: "320", combinedModelPicker: "false",
    versionControlLayout: '"review"', unifiedIcons: "true", "ui.inspector": "1", "asyncCompaction.enabled": "true",
    usageRing: JSON.stringify({ enabled: false, plusWindow: "1w", threshold: 30, showCodexLogo: false, future: "keep" }),
    "composerDrafts.keep": "draft text", "ui.metrics": "{}", "thinkingSummaries.v1": "{}",
  };
  await evaluate(entries => {
    for (const [key, value] of Object.entries(entries)) window.vela.uiStorage.setItem("vela." + key, value);
    window.vela.uiStorage.setItem("vela.sendButtonIcon", "paper-plane");
    window.vela.uiStorage.setItem("vela.composerLayout", JSON.stringify("calm"));
    window.vela.uiStorage.removeItem("vela.commandDetailHeight");
  }, overrides);
  window.webContents.reload();
  await until(() => evaluate(() => Boolean(document.querySelector(".sidebar-user-pill"))), "saved classic layout");
  await until(() => evaluate(() => Boolean(document.querySelector('.composer-action-stack .lg-button.send[data-variant="filled"]') &&
    document.querySelector('.lg-button.composer-attach-action'))), "saved glass composer after reload");
  assert.equal(await sendIcon(), "arrow-up");
  assert.equal(await evaluate(() => document.querySelector("[data-home-style]")?.dataset.homeStyle), "deck");
  assert.equal(await evaluate(() => Boolean(document.querySelector(".atelier-mode-glass"))), false, "the Atelier mode rail is not added to Deck");
  assert.ok(await hasCapsuleComposer(), "a saved Calm layout still opens the capsule composer");
  assert.deepEqual(await readPreferences({ ...overrides, commandDetailHeight: "320" }), {
    ...overrides, toolIconColor: "color", commandDetailHeight: "320",
  });
  assert.equal(await evaluate(() => document.documentElement.style.getPropertyValue("--code-scale")), "1");
  await evaluate(() => document.querySelector(".sidebar-search-trigger").click());
  await until(() => evaluate(() => document.activeElement.matches('.conversation-search-header .lg-input input[role="combobox"]')), "glass conversation search keeps initial focus");
  await window.webContents.insertText("draft query");
  await until(() => evaluate(() => !!document.querySelector('.conversation-search-header button[aria-label="Clear search"]')), "localized conversation search clear button");
  await evaluate(() => document.querySelector('.conversation-search-header button[aria-label="Clear search"]').click());
  assert.ok(await evaluate(() => document.activeElement.matches('.conversation-search-header input[type="search"]') && !document.activeElement.value));
  await window.webContents.insertText("second query");
  window.webContents.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  window.webContents.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
  await until(() => evaluate(() => !document.querySelector(".conversation-search-dialog[open]")), "dismiss glass conversation search");
  await evaluate(() => document.querySelector(".sidebar-user-pill").click());
  await until(async () => await raceChecked() === "true", "saved Race switch after reload");
  await evaluate(selector => document.querySelector(selector).click(), raceSwitch);
  await until(async () => await raceChecked() === "false", "Race switched off again");
  await assert.rejects(startRace, /实验性功能/);
  console.log("PASS experimental Race defaults off, follows the switch immediately and persists across reloads");
  assert.equal(await liquidGlassChecked(), "true", "saved Liquid Glass switch after reload");
  await evaluate(selector => document.querySelector(selector).click(), liquidGlassSwitch);
  await until(async () => await liquidGlassChecked() === "false" && await liquidGlassStored() === "false", "Liquid Glass disabled and saved");
  assert.equal(await evaluate(() => !!document.querySelector(".settings-view :is(.lg-switch, .lg-slider, .lg-input, .lg-segmented), .composer-action-stack .lg-button")), false);
  console.log("PASS experimental Liquid Glass defaults off and persists across reloads");
  console.log("PASS saved choices and legacy preferences win over new defaults");

  const reset = () => evaluate(() => document.querySelector('[data-setting-id="reset-hidden-settings"] button').click());
  const restored = {
    ...overrides, navLayout: '"rail"', toolFold: "none", toolIconColor: "gray", conversationWorkbenchTabs: "true",
    borderlessInterface: "true", glassTint: "neutral", glassOpacity: "", toolDetailHeight: "240", commandDetailHeight: "240",
    combinedModelPicker: "true", versionControlLayout: '"classic"', unifiedIcons: "false", "ui.inspector": null,
    composerLayout: null, sendButtonIcon: null, "asyncCompaction.enabled": null,
    usageRing: JSON.stringify({ enabled: false, plusWindow: "1w", future: "keep" }),
  };
  const previous = await readPreferences(restored);
  await reset();
  await until(() => evaluate(() => Boolean(document.querySelector(".nav-rail-layout.borderless-interface"))), "live layout reset");
  assert.deepEqual(await readPreferences(restored), restored);
  assert.equal(await evaluate(() => document.documentElement.style.getPropertyValue("--glass-opacity")), "");
  await evaluate(() => [...document.querySelectorAll(".window-toast-action")].find(button => button.textContent === "Undo").click());
  await until(() => evaluate(() => !document.querySelector(".nav-rail-layout")), "classic layout after Undo");
  const afterUndo = await readPreferences(restored);
  assert.deepEqual({ ...afterUndo, usageRing: JSON.parse(afterUndo.usageRing) },
    { ...previous, usageRing: JSON.parse(previous.usageRing) });
  await reset();
  await reset();
  assert.ok(await evaluate(() => [...document.querySelectorAll(".window-toast-message")].some(node => node.textContent === "Hidden settings are already at their defaults.")));
  window.webContents.reload();
  await until(() => evaluate(() => Boolean(document.querySelector(".nav-rail-layout.borderless-interface"))), "persisted reset");
  assert.deepEqual(await readPreferences(restored), restored);
  console.log("PASS scoped reset, undo, no-op and reload preserve visible settings and unrelated UI data");
}

const watchdog = setTimeout(() => app.exit(1), 40_000);
app.whenReady().then(run).then(() => {
  clearTimeout(watchdog);
  app.quit();
}, error => {
  console.error(error);
  clearTimeout(watchdog);
  app.exit(1);
});

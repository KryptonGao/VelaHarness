import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { settingsCopy } from "../src/renderer/components/settings-copy.ts";
import {
  groupOfPage,
  isSettingsPageId,
  settingsEntries,
  settingsGroups,
  settingsPageIds,
} from "../src/renderer/components/settings/settings-registry.ts";
import { normalizeSearchText, resolveSettingsEntries, searchSettings } from "../src/renderer/components/settings/settings-search.ts";

const componentsDir = join(import.meta.dirname, "../src/renderer/components");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((item) =>
    item.isDirectory() ? sourceFiles(join(dir, item.name)) : item.name.endsWith(".tsx") ? [join(dir, item.name)] : []);
}

test("page ids are unique and every page belongs to exactly one group", () => {
  assert.equal(new Set(settingsPageIds).size, settingsPageIds.length);
  for (const id of settingsPageIds) {
    assert.equal(settingsGroups.filter((group) => group.pages.includes(id)).length, 1, id);
    assert.ok(isSettingsPageId(id));
  }
  assert.equal(isSettingsPageId("agent"), false);
  assert.equal(groupOfPage("display"), "agent");
});

test("copy exists for every group and page in both locales", () => {
  for (const locale of ["zh-CN", "en"] as const) {
    const copy = settingsCopy(locale);
    for (const group of settingsGroups) assert.ok(copy.groups[group.id], `${locale} group ${group.id}`);
    for (const id of settingsPageIds) {
      assert.ok(copy.pages[id].label, `${locale} label ${id}`);
      assert.ok(copy.pages[id].description, `${locale} description ${id}`);
    }
  }
  for (const locale of ["zh-CN", "en", "zh-TW", "ja", "ko"] as const) {
    const naming = settingsCopy(locale).subagentNamingStyle;
    assert.ok(naming.title, `${locale} naming title`);
    assert.ok(naming.hint, `${locale} naming hint`);
    assert.match(naming.artisticExample, /Curie/);
    assert.match(naming.artisticExample, /Turing/);
  }
});

test("search entries are unique, reference real pages and resolve to non-empty titles", () => {
  assert.equal(new Set(settingsEntries.map((entry) => entry.id)).size, settingsEntries.length);
  for (const locale of ["zh-CN", "en"] as const) {
    const copy = settingsCopy(locale);
    for (const entry of resolveSettingsEntries(copy)) {
      assert.ok(settingsPageIds.includes(entry.page), entry.id);
      assert.ok(entry.title.trim(), `${locale} title ${entry.id}`);
    }
  }
});

test("every page has at least one searchable entry", () => {
  for (const id of settingsPageIds) {
    assert.ok(settingsEntries.some((entry) => entry.page === id), `page ${id} has no entries`);
  }
});

test("registry and rendered data-setting-id anchors stay in sync", () => {
  const anchors = new Set<string>();
  for (const file of sourceFiles(componentsDir)) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/<SettingsBlock\s+id="([a-z0-9-]+)"/g)) anchors.add(match[1]);
    for (const match of source.matchAll(/data-setting-id="([a-z0-9-]+)"/g)) anchors.add(match[1]);
  }
  const registered = new Set(settingsEntries.map((entry) => entry.id));
  assert.deepEqual([...anchors].filter((id) => !registered.has(id)).sort(), [], "anchors missing from the registry");
  assert.deepEqual([...registered].filter((id) => !anchors.has(id)).sort(), [], "registry entries without an anchor");
});

test("search matches titles in the interface language", () => {
  const zh = resolveSettingsEntries(settingsCopy("zh-CN"));
  const en = resolveSettingsEntries(settingsCopy("en"));
  assert.equal(searchSettings("思考总结", zh)[0]?.entry.id, "thinking-summary");
  assert.equal(searchSettings("thinking summaries", en)[0]?.entry.id, "thinking-summary");
  assert.equal(searchSettings("MCP", zh)[0]?.entry.page, "mcp");
});

test("search finds settings across languages through keywords", () => {
  const zh = resolveSettingsEntries(settingsCopy("zh-CN"));
  const en = resolveSettingsEntries(settingsCopy("en"));
  assert.ok(searchSettings("theme", zh).some((result) => result.entry.id === "theme"));
  assert.ok(searchSettings("主题", en).some((result) => result.entry.id === "theme"));
  assert.ok(searchSettings("sandbox", zh).some((result) => result.entry.id === "permissions"));
  assert.equal(searchSettings("global prompt", zh)[0]?.entry.id, "global-prompt");
  assert.equal(searchSettings("个性化", en)[0]?.entry.id, "global-prompt");
  assert.equal(searchSettings("实验性功能 赛马", zh)[0]?.entry.id, "race");
  assert.equal(searchSettings("experimental /race", en)[0]?.entry.id, "race");
  assert.equal(searchSettings("命名风格", en)[0]?.entry.id, "subagent-naming-style");
  assert.equal(searchSettings("naming style", resolveSettingsEntries(settingsCopy("zh-CN")))[0]?.entry.id, "subagent-naming-style");
  for (const locale of ["zh-CN", "en", "zh-TW", "ja", "ko"] as const) {
    const copy = settingsCopy(locale);
    const entries = resolveSettingsEntries(copy);
    assert.equal(searchSettings(`${copy.sections.experimental} ${copy.appearance.race}`, entries)[0]?.entry.id, "race", locale);
    assert.equal(searchSettings("Catppuccin", entries)[0]?.entry.id, "file-icon-theme", locale);
    assert.equal(copy.appearance.catppuccinIconTheme, "Catppuccin");
  }
});

test("Liquid Glass is searchable as a localized Interface experiment", () => {
  const english = settingsCopy("en");
  for (const locale of ["en", "zh-CN", "zh-TW", "ja", "ko"] as const) {
    const copy = settingsCopy(locale);
    if (locale !== "en") {
      assert.notEqual(copy.appearance.liquidGlass, english.appearance.liquidGlass, locale);
      assert.notEqual(copy.appearance.liquidGlassHint, english.appearance.liquidGlassHint, locale);
    }
    assert.match(copy.appearance.liquidGlassHint, /Build \/ Plan \/ Goal/, locale);
    const entries = resolveSettingsEntries(copy);
    const result = searchSettings(`${copy.sections.experimental} ${copy.appearance.liquidGlass}`, entries)[0]?.entry;
    assert.equal(result?.id, "liquid-glass", locale);
    assert.equal(result.page, "interface", locale);
    for (const query of ["liquid glass mode selector", "glass sliders", "glass switches", "液态玻璃 滑块"]) {
      assert.ok(searchSettings(query, entries).some(({ entry }) => entry.id === "liquid-glass"), `${locale}: ${query}`);
    }
  }
});

test("hidden UI settings stay out of the registry while explicitly kept layout settings remain searchable", () => {
  const hiddenIds = [
    "glass-tint", "glass-opacity", "unfocused-glass", "sidebar-card-glass", "unified-icons",
    "nav-layout", "version-control-layout", "preview-breadcrumb-mode", "conversation-workbench-tabs",
    "borderless-interface", "usage-ring-logo", "usage-ring-threshold", "combined-mode-picker",
    "combined-model-picker", "composer-capsules",
    "tool-display", "tool-fold", "tool-icon-color", "tool-process-details", "change-summary",
    "minimal-mode", "file-path", "thinking-summary-style", "thinking-group-mode",
    "thinking-activity-delay", "thinking-title-style", "thinking-group-height",
    "reply-animation", "thinking-animation", "intelligent-ui-metrics",
  ];
  const keptIds = ["info-layout", "start-page-style", "workbench-split", "elastic-scroll"];
  const registered = new Set(settingsEntries.map((entry) => entry.id));
  for (const id of hiddenIds) assert.equal(registered.has(id), false, `${id} should stay hidden from Settings`);
  for (const id of keptIds) assert.equal(registered.has(id), true, `${id} should remain in Settings`);
  const zh = resolveSettingsEntries(settingsCopy("zh-CN"));
  const en = resolveSettingsEntries(settingsCopy("en"));
  assert.ok(searchSettings("右侧信息布局", zh).some((result) => result.entry.id === "info-layout"));
  assert.ok(searchSettings("start page", en).some((result) => result.entry.id === "start-page-style"));
  assert.ok(searchSettings("分屏", zh).some((result) => result.entry.id === "workbench-split"));
  assert.ok(searchSettings("elastic scroll", en).some((result) => result.entry.id === "elastic-scroll"));
});

test("search requires every word, normalizes case and width, and ranks title hits first", () => {
  const en = resolveSettingsEntries(settingsCopy("en"));
  assert.deepEqual(searchSettings("   ", en), []);
  assert.deepEqual(searchSettings("zzzz-no-such-setting", en), []);
  assert.equal(normalizeSearchText("ＴＨＥＭＥ  Dark"), "theme dark");
  const ranked = searchSettings("theme", en);
  assert.equal(ranked[0].entry.id, "palette", "exact page/title prefix should outrank keyword-only hits");
  assert.ok(searchSettings("DARK mode", en).some((result) => result.entry.id === "theme"));
  assert.equal(searchSettings("theme zzzz", en).length, 0);
});

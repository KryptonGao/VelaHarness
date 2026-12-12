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
});

test("artistic naming describes a real person with a direct task connection in every locale", () => {
  for (const [locale, person, taskLink, breadth] of [
    ["zh-CN", /真实人物/, /成果、思想或方法须与任务直接相关/, /不限领域、文化或时代/],
    ["en", /real person/, /work, ideas, or methods directly relate to the task/, /regardless of field, culture, or era/],
    ["zh-TW", /真實人物/, /成果、思想或方法須與任務直接相關/, /不限領域、文化或時代/],
    ["ja", /実在の人物/, /業績や考え方、手法がタスクに直接関係/, /分野や文化、時代を問わず/],
    ["ko", /실존 인물/, /업적이나 생각, 방법이 작업과 직접 관련/, /분야, 문화, 시대에 관계없이/],
  ] as const) {
    const naming = settingsCopy(locale).subagentNamingStyle;
    assert.ok(naming.title, `${locale} naming title`);
    assert.ok(naming.hint, `${locale} naming hint`);
    assert.match(naming.artisticHint, person, `${locale} real person`);
    assert.match(naming.artisticHint, taskLink, `${locale} task connection`);
    assert.match(naming.artisticHint, breadth, `${locale} fields, cultures, and eras`);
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

test("both catalog modes are searchable in each interface language", () => {
  for (const locale of ["zh-CN", "en", "zh-TW", "ja", "ko"] as const) {
    const copy = settingsCopy(locale);
    const entries = resolveSettingsEntries(copy);
    for (const label of [copy.models.catalogLatest, copy.models.catalogMerged]) {
      assert.equal(searchSettings(label, entries)[0]?.entry.id, "model-catalog-mode", label);
    }
  }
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
  for (const locale of ["zh-CN", "en", "zh-TW", "ja", "ko"] as const) {
    const copy = settingsCopy(locale);
    const entries = resolveSettingsEntries(copy);
    assert.equal(searchSettings(`${copy.sections.experimental} ${copy.appearance.race}`, entries)[0]?.entry.id, "race", locale);
    assert.equal(searchSettings("Catppuccin", entries)[0]?.entry.id, "file-icon-theme", locale);
    assert.equal(copy.appearance.catppuccinIconTheme, "Catppuccin");
  }
});

test("the author row is localized and searchable by name and platform", () => {
  for (const [locale, title] of [["en", "Author"], ["zh-CN", "作者"], ["zh-TW", "作者"], ["ja", "作成者"], ["ko", "작성자"]] as const) {
    const entries = resolveSettingsEntries(settingsCopy(locale));
    for (const query of [title, "KryptonGao", "KryptonGao X", "KryptonGao GitHub"]) {
      const entry = searchSettings(query, entries)[0]?.entry;
      assert.equal(entry?.id, "about-author", `${locale}: ${query}`);
      assert.equal(entry.title, title);
    }
  }
});

test("OpenType is localized and searchable by name and description", () => {
  const english = settingsCopy("en").updates;
  for (const [locale, descriptionQuery] of [
    ["en", "dictate or translate"],
    ["zh-CN", "听写或翻译"],
    ["zh-TW", "聽寫或翻譯"],
    ["ja", "音声を文字起こし"],
    ["ko", "받아쓰거나 번역"],
  ] as const) {
    const copy = settingsCopy(locale);
    for (const key of ["otherProjects", "openTypeDescription", "openTypeWebsite"] as const) {
      assert.ok(copy.updates[key].trim(), `${locale}: ${key}`);
      if (locale !== "en") assert.notEqual(copy.updates[key], english[key], `${locale}: ${key}`);
    }
    const entries = resolveSettingsEntries(copy);
    const entry = searchSettings("OpenType", entries)[0]?.entry;
    assert.equal(entry?.id, "about-opentype", locale);
    assert.equal(entry.page, "updates", locale);
    assert.equal(entry.hint, copy.updates.openTypeDescription, locale);
    assert.ok(searchSettings(descriptionQuery, entries).some((result) => result.entry.id === entry.id), locale);
  }
});

test("project instruction controls and file modes are localized in all five locales", () => {
  const english = settingsCopy("en").agent.projectInstructions;
  for (const [locale, title, files, modes] of [
    ["en", "Load project instructions", "Project instruction files", ["Auto (default)", "AGENTS.md only", "CLAUDE.md only", "Both files"]],
    ["zh-CN", "载入项目指令", "项目指令文件", ["自动（默认）", "仅 AGENTS.md", "仅 CLAUDE.md", "使用两种文件"]],
    ["zh-TW", "載入專案指令", "專案指令檔案", ["自動（預設）", "僅 AGENTS.md", "僅 CLAUDE.md", "使用兩種檔案"]],
    ["ja", "プロジェクトの指示を読み込む", "プロジェクトの指示ファイル", ["自動（既定）", "AGENTS.md のみ", "CLAUDE.md のみ", "両方のファイルを使う"]],
    ["ko", "프로젝트 지침 불러오기", "프로젝트 지침 파일", ["자동(기본값)", "AGENTS.md만 사용", "CLAUDE.md만 사용", "두 파일 모두 사용"]],
  ] as const) {
    const copy = settingsCopy(locale).agent.projectInstructions;
    assert.equal(copy.title, title, locale);
    assert.equal(copy.files, files, locale);
    assert.deepEqual([copy.fileModes.auto, copy.fileModes.agents, copy.fileModes.claude, copy.fileModes.both], modes, locale);
    assert.match(copy.filesHint, /AGENTS\.md.*CLAUDE\.md/, locale);
    if (locale !== "en") {
      assert.notEqual(copy.hint, english.hint, locale);
      assert.notEqual(copy.filesHint, english.filesHint, locale);
    }
  }
  assert.match(english.hint, /next model request, even in existing conversations\. No restart needed/);
  assert.match(english.filesHint, /one file per directory: AGENTS\.md first, or CLAUDE\.md if AGENTS\.md is missing/);
});

test("project instruction controls are searchable by localized titles and filenames", () => {
  for (const locale of ["en", "zh-CN", "zh-TW", "ja", "ko"] as const) {
    const copy = settingsCopy(locale);
    const entries = resolveSettingsEntries(copy);
    for (const [query, id] of [
      [copy.agent.projectInstructions.title, "project-instructions"],
      [copy.agent.projectInstructions.files, "project-instruction-files"],
      ["agents.md", "project-instruction-files"],
      ["ＣＬＡＵＤＥ．ＭＤ", "project-instruction-files"],
    ]) {
      const result = searchSettings(query, entries)[0]?.entry;
      assert.equal(result?.id, id, `${locale}: ${query}`);
      assert.equal(result.page, "defaults", `${locale}: ${query}`);
    }
  }
});

test("subagent naming is searchable by style and namesake in every interface language", () => {
  for (const locale of ["zh-CN", "en", "zh-TW", "ja", "ko"] as const) {
    const entries = resolveSettingsEntries(settingsCopy(locale));
    for (const query of ["命名风格", "naming style", "practical", "实干类", "artistic namesake", "real person", "艺术类 真实人物"]) {
      const result = searchSettings(query, entries)[0]?.entry;
      assert.equal(result?.id, "subagent-naming-style", `${locale}: ${query}`);
      assert.equal(result.page, "subagents", `${locale}: ${query}`);
    }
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
    for (const query of ["liquid glass mode selector", "glass sliders", "glass switches", "液态玻璃 滑块",
      "glass composer", "glass segmented", "glass search", "glass image toolbar", "液态玻璃 分段选择", "液态玻璃 会话搜索"]) {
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
    "minimal-mode", "file-path", "thinking-summary-style",
    "thinking-activity-delay", "thinking-title-style", "thinking-group-height",
    "reply-animation", "thinking-animation", "intelligent-ui-metrics",
  ];
  const keptIds = ["thinking-group-mode", "info-layout", "start-page-style", "workbench-split", "elastic-scroll"];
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

test("the experimental running summary modes are searchable by localized title and from conversation display", () => {
  for (const locale of ["zh-CN", "zh-TW", "en", "ja", "ko"] as const) {
    const copy = settingsCopy(locale);
    const entries = resolveSettingsEntries(copy);
    const entry = searchSettings(`${copy.sections.experimental} ${copy.appearance.runningSummaryMode}`, entries)[0]?.entry;
    assert.equal(entry?.id, "running-summary-mode", locale);
    assert.equal(entry.page, "interface", locale);
    for (const query of ["stage markers", "对话显示 分组", "conversation display GPT"]) {
      assert.ok(searchSettings(query, entries).some(result => result.entry.id === entry.id), locale + " " + query);
    }
  }
});

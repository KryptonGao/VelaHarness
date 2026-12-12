import type { SettingsCopy } from "../settings-copy";
import { uiCopy } from "../intelligent-ui/copy";
import { aboutAuthor, openTypeProject } from "./about-author";

export type SettingsPageId =
  | "appearance" | "interface" | "notifications" | "shortcuts" | "updates"
  | "defaults" | "approvals" | "subagents" | "display" | "skills"
  | "models" | "integrations" | "mcp" | "hooks" | "web" | "memory"
  | "workspace" | "archived" | "usage" | "storage" | "logs"
  | "development";

export type SettingsGroupId = "general" | "agent" | "extensions" | "data" | "development";

export interface SettingsGroup {
  id: SettingsGroupId;
  pages: readonly SettingsPageId[];
}

/** 导航顺序:先按使用意图分组,同组内由常用到少用。 */
export const settingsGroups: readonly SettingsGroup[] = [
  { id: "general", pages: ["appearance", "interface", "notifications", "shortcuts", "updates"] },
  { id: "agent", pages: ["defaults", "approvals", "subagents", "display", "skills"] },
  { id: "extensions", pages: ["models", "integrations", "mcp", "hooks", "web", "memory"] },
  { id: "data", pages: ["workspace", "archived", "usage", "storage", "logs"] },
  { id: "development", pages: ["development"] },
];

export const settingsPageIds: readonly SettingsPageId[] = settingsGroups.flatMap((group) => group.pages);

export function isSettingsPageId(value: unknown): value is SettingsPageId {
  return typeof value === "string" && (settingsPageIds as readonly string[]).includes(value);
}

export function groupOfPage(page: SettingsPageId): SettingsGroupId {
  return settingsGroups.find((group) => group.pages.includes(page))?.id ?? "general";
}

/** 这些页面自带标题栏(含刷新/添加等操作),外壳不再重复画页标题。 */
export const pagesWithOwnHeader: ReadonlySet<SettingsPageId> = new Set(["models"]);

export interface SettingsEntry {
  /** 与页面里 data-setting-id 一一对应;单测会校验两边一致。 */
  id: string;
  page: SettingsPageId;
  title: (copy: SettingsCopy) => string;
  hint?: (copy: SettingsCopy) => string;
  /** 同义词与另一种语言的叫法,让中文用户搜 "theme"、英文用户搜「主题」都能命中。 */
  keywords?: { zh?: readonly string[]; en?: readonly string[] };
}

export const settingsEntries: readonly SettingsEntry[] = [
  { id: "theme", page: "appearance", title: (c) => c.appearance.theme, keywords: { zh: ["主题", "明暗", "深色模式", "浅色模式", "暗色", "跟随系统"], en: ["theme", "dark mode", "light mode", "appearance", "system"] } },
  { id: "palette", page: "appearance", title: (c) => c.appearance.palette, hint: (c) => c.appearance.paletteHint, keywords: { zh: ["配色", "颜色", "主题色", "晴空", "宣纸", "青瓷", "丁香", "海棠", "深色", "石墨", "余烬", "森林", "潮汐", "自定义主题", "自订主题", "自定义配色"], en: ["palette", "color", "colour", "daylight", "paper", "celadon", "lilac", "blossom", "midnight", "dark", "graphite", "ember", "forest", "tide", "custom theme", "custom colors", "create theme"] } },
  { id: "code-theme", page: "appearance", title: c => c.appearance.codeTheme, keywords: { zh: ["代码高亮", "语法高亮", "主题", "代码预览"], en: ["syntax highlighting", "code theme", "code preview", "github", "vitesse", "minimal", "github hc"] } },
  { id: "file-icon-theme", page: "appearance", title: (c) => c.appearance.fileIconTheme, hint: (c) => c.appearance.fileIconThemeHint, keywords: { zh: ["文件图标", "图标主题"], en: ["file icon", "icon theme", "devicon", "material", "catppuccin", "pierre"] } },
  { id: "ui-font", page: "appearance", title: (c) => c.appearance.uiFont, hint: (c) => c.appearance.uiFontHint, keywords: { zh: ["字体", "界面字体", "明体", "衬线", "宋体", "黑体", "西文", "中文字体"], en: ["font", "typeface", "serif", "sans-serif", "mincho", "latin", "cjk", "interface font"] } },
  { id: "reply-font", page: "appearance", title: (c) => c.appearance.replyFont, hint: (c) => c.appearance.replyFontHint, keywords: { zh: ["字体", "回复字体", "明体", "衬线", "宋体", "黑体", "西文", "正文"], en: ["font", "typeface", "serif", "sans-serif", "mincho", "latin", "cjk", "reply font", "message"] } },
  { id: "ui-font-size", page: "appearance", title: (c) => c.appearance.uiFontSize, hint: (c) => c.appearance.uiFontSizeHint, keywords: { zh: ["字号", "字体大小", "界面字号", "文字大小", "放大", "缩小"], en: ["font size", "text size", "interface", "zoom", "larger", "smaller"] } },
  { id: "code-font-size", page: "appearance", title: (c) => c.appearance.codeFontSize, hint: (c) => c.appearance.codeFontSizeHint, keywords: { zh: ["字号", "代码字号", "字体大小", "等宽", "diff", "命令", "终端"], en: ["font size", "code", "monospace", "diff", "terminal", "command"] } },
  { id: "native-font-smoothing", page: "appearance", title: (c) => c.appearance.nativeFontSmoothing, hint: (c) => c.appearance.nativeFontSmoothingHint, keywords: { zh: ["字体平滑", "抗锯齿", "灰度", "字重", "笔画", "清晰", "原生"], en: ["font smoothing", "antialiasing", "anti-aliasing", "grayscale", "text rendering", "crisp", "native"] } },

  { id: "language", page: "interface", title: (c) => c.appearance.language, keywords: { zh: ["语言", "中文", "英文"], en: ["language", "locale", "english", "chinese", "i18n"] } },
  { id: "reset-hidden-settings", page: "interface", title: c => c.appearance.hiddenSettings, hint: c => c.appearance.hiddenSettingsHint, keywords: { zh: ["重置", "清除", "精简", "隐藏设置", "恢复默认"], en: ["reset", "clear", "hidden settings", "defaults", "legacy"] } },
  { id: "system-notifications", page: "notifications", title: c => c.pages.notifications.label, hint: c => c.pages.notifications.description,
    keywords: { zh: ["系统通知", "任务完成", "审批", "提问", "静默时段", "隐藏内容"], en: ["system notifications", "task completion", "approval", "question", "quiet hours", "preview"] } },
  { id: "sound-effects", page: "interface", title: (c) => c.appearance.soundEffects, hint: (c) => c.appearance.soundEffectsHint, keywords: { zh: ["音效", "提示音", "声音", "通知"], en: ["sound", "audio", "notification", "chime"] } },
  { id: "info-layout", page: "interface", title: (c) => c.appearance.infoLayout, hint: (c) => c.appearance.infoLayoutHint, keywords: { zh: ["信息布局", "边栏", "悬浮", "环境卡片", "上下文圆环"], en: ["layout", "floating", "sidebar", "info", "context ring"] } },
  { id: "conversation-link-target", page: "interface", title: (c) => c.appearance.conversationLinkTarget, hint: (c) => c.appearance.conversationLinkHint, keywords: { zh: ["链接", "浏览器", "内置浏览器", "系统浏览器"], en: ["link", "browser", "url", "external", "embedded"] } },
  { id: "chrome-site-data", page: "interface", title: c => c.chromeImport.title, hint: c => c.chromeImport.hint, keywords: { zh: ["导入", "网站", "浏览器", "本地存储"], en: ["import", "chrome", "cookies", "localStorage", "storageState", "browser"] } },
  { id: "sidebar-items", page: "interface", title: (c) => c.appearance.sidebarItems, hint: (c) => c.appearance.sidebarItemsHint, keywords: { zh: ["侧边栏", "选项卡", "定时任务", "任务配方", "新对话", "Pull Requests", "Agent 收件箱", "收件箱"], en: ["sidebar", "tabs", "pull requests", "scheduled tasks", "recipes", "new chat", "agent inbox", "inbox"] } },
  { id: "home-prompts", page: "interface", title: (c) => c.appearance.homePrompts, hint: (c) => c.appearance.homePromptsHint, keywords: { zh: ["预设", "提示词", "卡片", "起始页", "首页", "新对话"], en: ["suggested prompts", "prompt cards", "start page", "home", "new chat"] } },
  { id: "usage-ring", page: "interface", title: (c) => c.appearance.usageRing, hint: (c) => c.appearance.usageRingHint, keywords: { zh: ["额度", "圆环", "剩余额度", "Codex", "导航栏", "用量"], en: ["usage", "quota", "ring", "limit", "codex", "navigation rail"] } },
  { id: "usage-ring-plus-window", page: "interface", title: (c) => c.appearance.usageRingPlusWindow, keywords: { zh: ["Codex", "5 小时", "每周", "剩余", "圆环"], en: ["Codex", "Plus", "quota", "5h", "1w", "weekly", "lowest"] } },
  { id: "start-page-style", page: "interface", title: (c) => c.appearance.startPageStyle, hint: (c) => c.appearance.startPageStyleHint, keywords: { zh: ["起始页", "首页", "新对话", "静纸", "稿台", "星航", "指挥舱", "经典", "极简", "问候", "预设"], en: ["start page", "home", "new chat", "atelier", "command deck", "deck", "classic", "minimal", "greeting", "prompts"] } },
  {
    id: "running-summary-mode", page: "interface", title: c => c.appearance.runningSummaryMode,
    hint: c => `${c.sections.experimental} · ${c.appearance.runningSummaryModeHint}`,
    keywords: { zh: ["阶段标记", "智能分组", "强制分组", "运行日志", "对话显示", "對話顯示"], en: ["stage markers", "smart grouping", "forced grouping", "running summary", "GPT", "conversation display"] },
  },
  {
    id: "race", page: "interface", title: (c) => c.appearance.race,
    hint: (c) => `${c.sections.experimental} · ${c.appearance.raceHint}`,
    keywords: { zh: ["赛马", "竞速", "多模型", "实验性功能"], en: ["race", "/race", "parallel", "experimental features"] },
  },
  {
    id: "liquid-glass", page: "interface", title: (copy) => copy.appearance.liquidGlass,
    hint: (copy) => `${copy.sections.experimental} · ${copy.appearance.liquidGlassHint}`,
    keywords: {
      zh: ["液态玻璃", "开关", "滑块", "分段选择", "模式选择器", "新对话", "输入框按钮", "会话搜索", "设置搜索", "图片工具栏", "实验性功能"],
      en: ["liquid glass", "switches", "toggles", "sliders", "segmented controls", "new chat", "mode selector", "composer buttons", "search fields", "image viewer toolbar", "experimental features"],
    },
  },
  { id: "workbench-split", page: "interface", title: (c) => c.appearance.workbenchSplit, hint: (c) => c.appearance.workbenchSplitHint, keywords: { zh: ["分屏", "实验性", "拆分", "窗口", "工作面板", "标签"], en: ["split", "experimental", "panes", "workbench", "tabs", "drag"] } },
  { id: "elastic-scroll", page: "interface", title: (c) => c.appearance.elasticScroll, hint: (c) => c.appearance.elasticScrollHint, keywords: { zh: ["弹性", "滚动", "皮筋", "回弹", "实验性", "嵌套", "外层"], en: ["elastic", "scroll", "rubber band", "bounce", "experimental", "nested", "overscroll"] } },
  { id: "file-preview-open-mode", page: "interface", title: (c) => c.appearance.filePreviewOpenMode, hint: (c) => c.appearance.filePreviewOpenModeHint, keywords: { zh: ["文件打开方式", "文件预览", "新标签页", "当前标签页", "文件树", "复用"], en: ["file opening", "file preview", "new tab", "current tab", "file tree", "reuse"] } },

  { id: "update-status", page: "updates", title: (c) => c.updates.title, hint: (c) => c.pages.updates.description, keywords: { zh: ["更新", "版本", "升级", "检查更新", "重启", "发布页"], en: ["update", "upgrade", "version", "check for updates", "release", "restart", "about"] } },
  { id: "update-auto", page: "updates", title: (c) => c.updates.autoTitle, hint: (c) => c.updates.autoHint, keywords: { zh: ["自动更新", "自动下载", "后台"], en: ["automatic updates", "auto update", "download", "background"] } },
  { id: "update-intro", page: "updates", title: (c) => c.updates.replayTitle, hint: (c) => c.updates.replayHint, keywords: { zh: ["介绍", "引导", "新功能", "新到港", "重看"], en: ["intro", "tour", "onboarding", "what's new", "replay"] } },

  { id: "update-onboarding", page: "updates", title: (c) => c.updates.onboardingTitle, hint: (c) => c.updates.onboardingHint, keywords: { zh: ["引导", "重新引导", "OnBoarding", "新手引导", "重新设置", "初始设置"], en: ["onboarding", "setup", "welcome", "first run", "restart", "redo"] } },

  { id: "about-author", page: "updates", title: (copy) => copy.updates.author, hint: () => aboutAuthor.name, keywords: { zh: ["作者"], en: ["author", ...aboutAuthor.profiles.map(({ platform }) => platform)] } },
  { id: "about-opentype", page: "updates", title: () => openTypeProject.name, hint: (copy) => copy.updates.openTypeDescription },
  { id: "about-exchange-rate", page: "updates", title: (copy) => copy.updates.exchangeRateSource, hint: () => "Frankfurter" },

  { id: "shortcuts", page: "shortcuts", title: (c) => c.appearance.shortcuts, hint: (c) => c.appearance.shortcutsHint, keywords: { zh: ["快捷键", "热键", "按键"], en: ["shortcut", "hotkey", "keyboard", "keybinding"] } },

  { id: "default-model", page: "defaults", title: (c) => c.agent.model, hint: (c) => c.agent.modelHint, keywords: { zh: ["模型", "默认模型"], en: ["model", "default model"] } },
  { id: "default-thinking", page: "defaults", title: (c) => c.agent.thinking, hint: (c) => c.agent.thinkingHint, keywords: { zh: ["思考", "推理", "强度"], en: ["thinking", "reasoning", "effort"] } },
  { id: "new-conversation", page: "defaults", title: (c) => c.agent.newConversation, hint: (c) => c.agent.newConversationHint, keywords: { zh: ["新对话", "上次使用"], en: ["new conversation", "last used", "new chat"] } },
  { id: "system-prompt", page: "defaults", title: (c) => c.agent.systemPrompt, hint: (c) => c.agent.systemPromptHint, keywords: { zh: ["系统提示词", "v1", "v2", "v2-visual", "codex"], en: ["system prompt", "v1", "v2", "v2-visual", "codex"] } },
  { id: "prompt-assembly", page: "defaults", title: (c) => c.agent.promptAssembly, hint: (c) => c.agent.promptAssemblyHint, keywords: { zh: ["提示词组装", "锁定", "提示缓存", "系统提示词"], en: ["prompt assembly", "lock", "prompt cache", "system prompt"] } },
  { id: "global-prompt", page: "defaults", title: (c) => c.agent.globalPrompt, hint: (c) => c.agent.globalPromptHint, keywords: { zh: ["全局提示词", "全局 Prompt", "个性化", "自定义提示词"], en: ["global prompt", "personalization", "personal prompt"] } },
  { id: "instructions", page: "defaults", title: (c) => c.agent.instructions, hint: (c) => c.agent.instructionsHint, keywords: { zh: ["指令", "提示词", "偏好"], en: ["instructions", "prompt", "preferences", "custom instructions"] } },
  { id: "project-instructions", page: "defaults", title: (copy) => copy.agent.projectInstructions.title, hint: (copy) => copy.agent.projectInstructions.hint, keywords: { zh: ["项目指令", "工作区指令", "注入"], en: ["project instructions", "workspace instructions", "instruction injection"] } },
  { id: "project-instruction-files", page: "defaults", title: (copy) => copy.agent.projectInstructions.files, hint: (copy) => copy.agent.projectInstructions.filesHint, keywords: { zh: ["项目指令文件", "工作区指令文件"], en: ["project instruction files", "workspace instruction files", "AGENTS.md", "CLAUDE.md"] } },
  { id: "context-limit", page: "defaults", title: (c) => c.agent.contextLimit, hint: (c) => c.agent.contextLimitHint, keywords: { zh: ["上下文", "长度", "窗口", "压缩", "token", "K"], en: ["context", "window", "length", "compact", "compaction", "token", "limit"] } },
  { id: "task-budget", page: "defaults", title: (c) => c.agent.taskBudget, hint: (c) => c.agent.taskBudgetHint, keywords: { zh: ["用量", "上限", "预算", "额度", "时间限制", "子代理"], en: ["budget", "limit", "usage", "quota", "token limit", "time limit", "subagent"] } },
  { id: "permissions", page: "defaults", title: (c) => c.permissions.title, hint: (c) => c.permissions.note, keywords: { zh: ["权限", "沙箱", "批准", "审批", "完全访问", "每次询问", "帮我批准"], en: ["permission", "sandbox", "approval", "approve", "full access", "ask", "smart"] } },

  { id: "approval-records", page: "approvals", title: (c) => c.approvalRecords.title, hint: (c) => c.approvalRecords.hint, keywords: { zh: ["审批", "批准", "始终允许", "永远拒绝", "记录", "权限", "规则", "撤销"], en: ["approval", "approve", "always allow", "always deny", "records", "permission", "rules", "revoke", "remembered"] } },

  { id: "custom-subagents", page: "subagents", title: c => c.customSubagents.title, hint: c => c.customSubagents.hint, keywords: { zh: ["自定义子代理", "权限", "角色", "系统提示词", "图标"], en: ["custom subagents", "profiles", "roles", "permissions", "system prompt", "icon", "general", "explore"] } },
  { id: "subagent-naming-style", page: "subagents", title: c => c.subagentNamingStyle.title, hint: c => c.subagentNamingStyle.hint, keywords: { zh: ["子代理命名", "命名风格", "名称风格", "实干类", "艺术类", "真实人物", "人物命名"], en: ["subagent naming", "naming style", "name style", "practical", "artistic", "real person", "namesake", "new subagents"] } },
  { id: "subagent-models", page: "subagents", title: (c) => c.subagentModels.title, hint: (c) => c.subagentModels.hint, keywords: { zh: ["子代理", "子agent", "模型池", "模型", "SubAgent", "派生", "允许的模型"], en: ["subagent", "sub-agent", "model pool", "models", "spawn", "allowed models", "delegate"] } },

  { id: "thinking-group-mode", page: "display", title: (c) => c.appearance.thinkingGroupMode, hint: (c) => c.appearance.thinkingGroupModeHint, keywords: { zh: ["阶段", "运行日志", "回退样式"], en: ["Codex", "Codex Modern", "GPT", "run log", "fallback"] } },
  { id: "run-view", page: "display", title: (c) => c.appearance.runView, hint: (c) => c.appearance.runViewHint, keywords: { zh: ["运行视图", "待办", "待办清单", "Todo", "状态条", "步骤"], en: ["run view", "todo", "todo list", "status", "progress", "steps"] } },
  { id: "recommended-actions", page: "display", title: (c) => c.appearance.recommendedActions, hint: (c) => c.appearance.recommendedActionsHint, keywords: { zh: ["推荐操作", "建议操作", "下一步", "后续操作", "卡片"], en: ["recommended actions", "suggested actions", "next step", "follow-up", "card"] } },
  { id: "thinking-summary", page: "display", title: (c) => c.appearance.thinkingSummary, hint: (c) => c.appearance.thinkingSummaryHint, keywords: { zh: ["思考摘要", "思考总结", "总结"], en: ["thinking summary", "summary", "summarize"] } },
  { id: "thinking-summary-model", page: "display", title: (c) => c.appearance.thinkingSummaryModel, hint: (c) => c.appearance.thinkingSummaryModelHint, keywords: { zh: ["总结模型", "摘要模型"], en: ["summary model"] } },
  { id: "input-prediction", page: "display", title: (c) => c.appearance.inputPrediction, hint: (c) => c.appearance.inputPredictionHint, keywords: { zh: ["输入预测", "预测输入", "灰色", "自动补全", "联想"], en: ["input prediction", "predict", "suggestion", "autocomplete", "ghost text"] } },
  { id: "input-prediction-model", page: "display", title: (c) => c.appearance.inputPredictionModel, hint: (c) => c.appearance.inputPredictionModelHint, keywords: { zh: ["预测模型"], en: ["prediction model"] } },

  { id: "intelligent-ui", page: "display", title: () => uiCopy.setting.title(), hint: () => uiCopy.setting.description(), keywords: { zh: ["交互界面", "计算器", "对比表", "原生界面", "动态界面", "生成式界面"], en: ["intelligent ui", "interactive", "generative ui", "calculator", "interface", "visual"] } },
  { id: "intelligent-ui-apps", page: "display", title: () => uiCopy.setting.microAppsTitle(), hint: () => uiCopy.setting.microAppsDescription(), keywords: { zh: ["微应用", "小游戏", "隔离", "iframe"], en: ["micro-app", "iframe", "mini game", "isolated"] } },

  { id: "skills", page: "skills", title: (c) => c.agent.skills, hint: (c) => c.agent.skillsHint, keywords: { zh: ["技能", "迁移", "Codex", "Claude Code", "SKILL.md"], en: ["skill", "migrate", "codex", "claude code", "SKILL.md"] } },

  { id: "providers", page: "models", title: (c) => c.models.connected, keywords: { zh: ["提供方", "登录", "账号", "密钥", "API Key", "退出登录"], en: ["provider", "login", "account", "api key", "oauth", "logout"] } },
  { id: "model-visibility", page: "models", title: (c) => c.models.visibility, hint: (c) => c.models.visibilityHint, keywords: { zh: ["隐藏模型", "显示模型", "模型列表", "输入框中的模型"], en: ["hide model", "show model", "model list", "visibility", "composer models"] } },
  { id: "model-catalog-mode", page: "models", title: c => c.models.catalogMode, hint: c => [c.models.catalogLatest, c.models.catalogMerged].join(" · "), keywords: { zh: ["合并模型目录", "优先使用最新目录", "内置模型", "远程目录"], en: ["merge catalogs", "latest catalog", "built-in models", "remote catalog", "Pi"] } },
  { id: "add-model", page: "models", title: (c) => c.models.add, keywords: { zh: ["添加供应商", "自定义供应商", "自定义模型", "接口地址", "Ollama", "base url"], en: ["add provider", "custom provider", "custom model", "endpoint", "ollama", "base url", "openai compatible"] } },

  { id: "integrations", page: "integrations", title: (c) => c.pages.integrations.label, hint: (c) => c.pages.integrations.description, keywords: { zh: ["集成", "插件", "连接", "Notion"], en: ["integration", "plugin", "connect", "notion"] } },

  { id: "hooks-config", page: "hooks", title: c => c.pages.hooks.label, hint: c => c.pages.hooks.description, keywords: { zh: ["钩子", "自动化", "生命周期", "命令", "工具前后"], en: ["hooks", "lifecycle", "automation", "PreToolUse", "PostToolUse", "Stop", "PreCommit"] } },
  { id: "hooks-trust", page: "hooks", title: c => c.mcp.trustTitle, keywords: { zh: ["Hooks", "授权", "信任"], en: ["hooks", "authorize", "trust"] } },
  { id: "hooks-history", page: "hooks", title: c => c.pages.hooks.label, keywords: { zh: ["Hooks", "运行记录", "耗时"], en: ["hooks", "history", "duration"] } },
  { id: "mcp-servers", page: "mcp", title: (c) => c.mcp.title, hint: (c) => c.mcp.hint, keywords: { zh: ["MCP", "服务器", "添加服务器", "工具"], en: ["mcp", "server", "model context protocol", "tools", "add server"] } },
  { id: "mcp-trust", page: "mcp", title: (c) => c.mcp.trustTitle, hint: (c) => c.mcp.trustHint, keywords: { zh: ["信任", "项目信任"], en: ["trust", "project trust"] } },
  { id: "mcp-import", page: "mcp", title: (c) => c.mcp.importTitle, hint: (c) => c.mcp.importHint, keywords: { zh: ["导入", "JSON", "mcpServers"], en: ["import", "json", "mcpServers"] } },

  { id: "web-tools-enabled", page: "web", title: (c) => c.webTools.enabledLabel, hint: (c) => c.webTools.hint, keywords: { zh: ["网页", "搜索", "抓取", "联网", "web_search", "web_fetch", "DeepSeek"], en: ["web", "search", "fetch", "browse", "internet", "web_search", "web_fetch", "deepseek"] } },
  { id: "web-tools-providers", page: "web", title: (c) => c.webTools.providersTitle, hint: (c) => c.webTools.keyHint, keywords: { zh: ["提供商", "密钥", "自定义接口", "API 密钥", "Tavily", "搜索接口"], en: ["provider", "api key", "custom endpoint", "tavily", "search api"] } },
  { id: "memory-enabled", page: "memory", title: (c) => c.memory.enabledLabel, hint: (c) => c.memory.enabledHint, keywords: { zh: ["记忆", "全局记忆", "项目记忆", "MEMORY.md"], en: ["memory", "global memory", "project memory", "MEMORY.md"] } },

  { id: "workspace-current", page: "workspace", title: (c) => c.workspace.current, keywords: { zh: ["工作区", "文件夹", "打开文件夹", "关闭工作区"], en: ["workspace", "folder", "project", "open folder"] } },
  { id: "workspace-recent", page: "workspace", title: (c) => c.workspace.recent, keywords: { zh: ["最近使用", "最近"], en: ["recent", "history"] } },
  { id: "workspace-environment", page: "workspace", title: (c) => c.workspace.environment, keywords: { zh: ["执行环境", "本地", "工作树", "沙箱", "远程"], en: ["environment", "local", "worktree", "sandbox", "remote"] } },

  { id: "archived", page: "archived", title: (c) => c.archived.title, hint: (c) => c.archived.hint, keywords: { zh: ["归档", "取消归档", "恢复对话"], en: ["archive", "unarchive", "restore chat"] } },

  { id: "usage", page: "usage", title: (c) => c.pages.usage.label, hint: (c) => c.pages.usage.description, keywords: { zh: ["用量", "Token", "统计", "请求"], en: ["usage", "tokens", "statistics", "requests", "cost"] } },
  { id: "cost-currency", page: "usage", title: (c) => c.modelPricing.displayCurrency, keywords: { zh: ["换算", "汇率", "人民币", "美元", "费用"], en: ["currency", "conversion", "exchange rate", "CNY", "USD", "cost"] } },
  { id: "model-pricing", page: "usage", title: (c) => c.modelPricing.title, hint: (c) => c.modelPricing.hint, keywords: { zh: ["价格", "费用", "成本", "计价", "人民币", "美元", "缓存写入", "缓存读取"], en: ["price", "pricing", "cost", "billing", "cny", "usd", "cache write", "cache read", "per million"] } },

  { id: "storage-overview", page: "storage", title: (c) => c.storage.overviewTitle, hint: (c) => c.storage.overviewHint, keywords: { zh: ["存储", "磁盘", "空间", "占用", "清理", "缓存", "日志", "轨迹", "更新包", "工作树", "删除文件"], en: ["storage", "disk", "space", "size", "clean", "cleanup", "cache", "logs", "trace", "worktree", "delete files"] } },
  { id: "storage-conversations", page: "storage", title: (c) => c.storage.conversationsTitle, hint: (c) => c.storage.conversationsHint, keywords: { zh: ["最大的对话", "删除轨迹", "运行轨迹", "占用最多"], en: ["largest conversations", "delete trace", "run trace", "biggest"] } },
  { id: "checkpoint-storage", page: "storage", title: (c) => c.storage.checkpointsTitle, hint: (c) => c.storage.checkpointsHint, keywords: { zh: ["检查点", "磁盘", "空间", "占用", "清理", "缓存", "存储"], en: ["checkpoint", "disk", "space", "storage", "clean", "cleanup", "cache", "size"] } },

  { id: "log-level", page: "logs", title: (c) => c.logs.levelTitle, hint: (c) => c.logs.levelHint, keywords: { zh: ["日志", "调试", "级别"], en: ["log", "debug", "level", "verbose"] } },
  { id: "log-folder", page: "logs", title: (c) => c.logs.folderTitle, hint: (c) => c.logs.folderHint, keywords: { zh: ["日志位置", "日志文件夹"], en: ["log folder", "log location"] } },
  { id: "log-export", page: "logs", title: (c) => c.logs.exportTitle, hint: (c) => c.logs.exportHint, keywords: { zh: ["诊断", "导出", "反馈", "Trace"], en: ["diagnostics", "export", "bug report", "trace", "zip"] } },

  { id: "dev-sync", page: "development", title: (c) => c.development.title, hint: (c) => c.development.hint, keywords: { zh: ["同步", "正式版", "会话", "模型", "技能", "记忆", "预览"], en: ["sync", "production", "conversations", "models", "skills", "mcp", "memory", "preview"] } },
  { id: "dev-sync-history", page: "development", title: (c) => c.development.historyTitle, hint: (c) => c.development.historyHint, keywords: { zh: ["撤销", "回滚", "批次", "同步记录"], en: ["undo", "rollback", "batch", "history"] } },
  { id: "dev-tools", page: "development", title: (c) => c.development.toolsTitle, hint: (c) => c.development.toolsHint, keywords: { zh: ["DevTools", "开发者工具", "重新加载", "重启", "main process", "主进程", "引导", "OnBoarding", "新手引导"], en: ["devtools", "developer tools", "reload", "restart", "main process", "onboarding", "welcome", "first run"] } },
  { id: "dev-info", page: "development", title: (c) => c.development.infoTitle, hint: (c) => c.development.infoHint, keywords: { zh: ["版本", "提交", "commit", "Electron", "Node", "issue"], en: ["version", "commit", "hash", "electron", "node", "issue"] } },
];

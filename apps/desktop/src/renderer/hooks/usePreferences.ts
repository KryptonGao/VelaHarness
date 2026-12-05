import {
  clampHeight,
  defaultThinkingGroupHeight,
  commandDetailHeightStops,
  defaultCommandDetailHeight,
  defaultToolDetailHeight,
  thinkingGroupHeightStops,
  toolDetailHeightStops,
} from "../thinking-group-height";
import { codeThemes, isCodeThemeFamily } from "../code-themes";
import { uiStorage } from "../ui-storage";
import { clampThinkingActivityDelayMs, defaultThinkingActivityDelayMs } from "../thinking-activity-delay";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  customThemeVars,
  defaultDarkTheme,
  defaultLightTheme,
  isCustomThemeId,
  isDarkTheme,
  isLightTheme,
  maxCustomThemes,
  parseCustomThemes,
  type ColorScheme,
  type CustomTheme,
  type CustomThemeId,
  type DarkTheme,
  type LightTheme,
  type SelectedThemeId,
} from "../themes";
import { isAppLocale, raceEnabledStorageKey, type AppLocale, type ThinkingSummaryModel } from "@vela/shared";
import { isConversationLinkTarget, type ConversationLinkTarget } from "../browser/conversation-link-policy";
import { defaultDesktopLocale } from "../../desktop-locale";
import { soundEffectsKey } from "../notification-sounds";
import {
  applyFontSizes,
  clampFontSize,
  codeFontSizeRange,
  parseFontSize,
  uiFontSizeRange,
} from "../font-size";
import { applyGlassOpacity, clampGlassOpacity, defaultUnfocusedGlassIncrease, isUnfocusedGlassMode, parseGlassOpacity } from "../glass-opacity";

export type InfoLayout = "sidebar" | "floating" | "cards";
export type Appearance = "system" | "light" | "dark";
export type { AppLocale };

/** 对话里工具调用的展示方式:卡片可逐个展开,紧凑每行一个、多次调用折叠成摘要。 */
export type ToolDisplay = "card" | "compact";
/** 工具折叠的分组范围:按 Assistant 消息、按界面上的位置关系跨消息合并,或完全不折叠。 */
export type ToolFold = "message" | "position" | "none";
/** 紧凑工具图标的配色:按类型彩色、全部使用主题强调色、或统一灰色。 */
export type ToolIconColor = "color" | "theme" | "gray";
/** 思考总结的展示方式:跟在“思考”后面、替换“思考”作为标题、或跟随回复正文样式。 */
export type ThinkingSummaryStyle = "inline" | "headline" | "prose";
/** 思考分组方式:single 按总结分组,其余以回复为界;Codex 隐藏总结正文,新版带分层引导线且不限制整组高度。 */
export type ThinkingGroupMode = "single" | "coherent" | "codex" | "codex-modern";
/** 思考总结标题的字重与颜色:黑色跟随主题正文色,灰色是默认的弱化色。 */
export type ThinkingTitleStyle = "bold-dark" | "bold-muted" | "normal-dark" | "normal-muted";
/** 半透明玻璃上叠的颜色:当前主题色、按明暗固定的白/黑、或不叠色。 */
export type GlassTint = "theme" | "neutral" | "none";
export type FileIconTheme = "devicon" | "material" | "catppuccin" | "pierre";
/** 字体风格:sans 为无衬线,serif 为明体(衬线);回复字体另有 inherit,表示沿用界面字体。 */
export type UiFontFace = "sans" | "serif";
export type ReplyFontFace = UiFontFace | "inherit";

const infoLayoutKey = "vela.infoLayout";
const conversationLinkTargetKey = "vela.conversationLinkTarget";
const appearanceKey = "vela.appearance";
const lightThemeKey = "vela.theme.light";
const darkThemeKey = "vela.theme.dark";
const lightCodeThemeKey = "vela.codeTheme.light";
const darkCodeThemeKey = "vela.codeTheme.dark";
const customThemesKey = "vela.theme.custom";
/** 各自定义主题推导出的变量缓存:index.html 首帧前读它上色,避免先闪一下默认主题。 */
const customThemeVarsKey = "vela.theme.customVars";
const localeKey = "vela.locale";
const toolDisplayKey = "vela.toolDisplay";
const toolFoldKey = "vela.toolFold";
const toolProcessDetailsKey = "vela.toolProcessDetails";
const runViewKey = "vela.runView";
const changeSummaryKey = "vela.showChangeSummary";
const filePathKey = "vela.filePath";
const minimalModeKey = "vela.minimalMode";
const recommendedActionsKey = "vela.recommendedActions";
const toolIconColorKey = "vela.toolIconColor";
const thinkingGroupModeKey = "vela.thinkingGroupMode";
const thinkingActivityDelayEnabledKey = "vela.thinkingActivityDelayEnabled";
const thinkingActivityDelayMsKey = "vela.thinkingActivityDelayMs";
const thinkingGroupHeightKey = "vela.thinkingGroupHeight";
const toolDetailHeightKey = "vela.toolDetailHeight";
const commandDetailHeightKey = "vela.commandDetailHeight";
const toolDetailHeightScaleKey = "vela.toolDetailHeightScale";
const thinkingGroupHeightGrowKey = "vela.thinkingGroupHeightGrow";
const replyFadeKey = "vela.replyFade";
const replyPopKey = "vela.replyPop";
const thinkingTitleStyleKey = "vela.thinkingTitleStyle";
const thinkingFadeKey = "vela.thinkingFade";
const thinkingPopKey = "vela.thinkingPop";
const thinkingSummaryKey = "vela.thinkingSummary";
const thinkingSummaryStyleKey = "vela.thinkingSummaryStyle";
const thinkingSummaryModelKey = "vela.thinkingSummaryModel";
const inputPredictionKey = "vela.inputPrediction";
const conversationWorkbenchTabsKey = "vela.conversationWorkbenchTabs";
const borderlessInterfaceKey = "vela.borderlessInterface";
const liquidGlassEnabledKey = "vela.liquidGlassEnabled";
const workbenchSplitKey = "vela.workbenchSplit";
const elasticScrollKey = "vela.elasticScroll";
const inputPredictionModelKey = "vela.inputPredictionModel";
const fileIconThemeKey = "vela.fileIconTheme";
const composerCapsulesKey = "vela.composerCapsules";
const glassTintKey = "vela.glassTint";
const sidebarCardGlassKey = "vela.sidebarCardGlass";
const glassOpacityKey = "vela.glassOpacity";
const unfocusedGlassModeKey = "vela.unfocusedGlassMode";
const unfocusedGlassIncreaseKey = "vela.unfocusedGlassIncrease";
const uiFontLatinKey = "vela.font.ui.latin";
const uiFontCjkKey = "vela.font.ui.cjk";
const replyFontLatinKey = "vela.font.reply.latin";
const replyFontCjkKey = "vela.font.reply.cjk";
const uiFontSizeKey = "vela.font.ui.size";
const codeFontSizeKey = "vela.font.code.size";
const nativeFontSmoothingKey = "vela.font.nativeSmoothing";
const hiddenModelsKey = "vela.hiddenModels";
const darkQuery = "(prefers-color-scheme: dark)";

/** 输入框模型列表里隐藏哪些模型，用 `provider/id` 作为唯一标识。 */
export function modelKey(provider: string, id: string): string {
  return `${provider}/${id}`;
}

function readStored<T>(key: string, accept: (value: unknown) => value is T, fallback: T): T {
  try {
    const value = uiStorage.getItem(key);
    if (accept(value)) return value;
  } catch {
    // 隐私模式无法读取本地存储时使用默认值。
  }
  return fallback;
}

/** 读取高度设置:不是整数或超出档位范围时用默认值。 */
function readStoredHeight(key: string, stops: readonly number[], fallback: number): number {
  const value = Number(readStored(key, (raw): raw is string => typeof raw === "string" && /^\d+$/.test(raw), String(fallback)));
  return clampHeight(stops, value);
}

function readStoredFlag(key: string, fallback: boolean): boolean {
  return readStored(key, (value): value is string => value === "true" || value === "false", String(fallback)) === "true";
}

function writeStored(key: string, value: string) {
  try {
    uiStorage.setItem(key, value);
  } catch {
    // 写不进去时仍保留本次会话的选择。
  }
}

function readStoredJson<T>(key: string, accept: (value: unknown) => value is T, fallback: T): T {
  try {
    const raw = uiStorage.getItem(key);
    if (raw === null) return fallback;
    const value: unknown = JSON.parse(raw);
    if (accept(value)) return value;
  } catch {
    // 解析失败时使用默认值。
  }
  return fallback;
}

function isHiddenModelList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isAppearance(value: unknown): value is Appearance {
  return value === "light" || value === "dark" || value === "system";
}

function isLocale(value: unknown): value is AppLocale {
  return isAppLocale(value);
}

function isToolDisplay(value: unknown): value is ToolDisplay {
  return value === "card" || value === "compact";
}

/** 旧版本把配色存成 "true" / "false",读取时映射到新的三档。 */
function readToolIconColor(): ToolIconColor {
  const stored = readStored(
    toolIconColorKey,
    (value): value is string => ["color", "theme", "gray", "true", "false"].includes(value as string),
    "gray",
  );
  return stored === "true" ? "color" : stored === "false" ? "gray" : (stored as ToolIconColor);
}

function isToolFold(value: unknown): value is ToolFold {
  return value === "message" || value === "position" || value === "none";
}

function isThinkingGroupMode(value: unknown): value is ThinkingGroupMode {
  return value === "single" || value === "coherent" || value === "codex" || value === "codex-modern";
}

function isThinkingTitleStyle(value: unknown): value is ThinkingTitleStyle {
  return value === "bold-dark" || value === "bold-muted" || value === "normal-dark" || value === "normal-muted";
}

function isThinkingSummaryStyle(value: unknown): value is ThinkingSummaryStyle {
  return value === "inline" || value === "headline" || value === "prose";
}

function isThinkingSummaryModel(value: unknown): value is ThinkingSummaryModel | null {
  if (value === null) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const model = value as Record<string, unknown>;
  return typeof model.provider === "string" && Boolean(model.provider.trim()) && model.provider.length <= 200 &&
    typeof model.id === "string" && Boolean(model.id.trim()) && model.id.length <= 500;
}

function isGlassTint(value: unknown): value is GlassTint {
  return value === "theme" || value === "neutral" || value === "none";
}

function isFileIconTheme(value: unknown): value is FileIconTheme {
  return value === "devicon" || value === "material" || value === "catppuccin" || value === "pierre";
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isUiFontFace(value: unknown): value is UiFontFace {
  return value === "sans" || value === "serif";
}

function isReplyFontFace(value: unknown): value is ReplyFontFace {
  return value === "inherit" || isUiFontFace(value);
}

function systemScheme(): ColorScheme {
  return window.matchMedia(darkQuery).matches ? "dark" : "light";
}

export function usePreferences() {
  const [soundEffects, setSoundEffects] = useState(() =>
    readStoredFlag(soundEffectsKey, false),
  );
  const [conversationLinkTarget, setConversationLinkTarget] = useState<ConversationLinkTarget>(() =>
    readStored(conversationLinkTargetKey, isConversationLinkTarget, "embedded"),
  );
  const [infoLayout, setInfoLayout] = useState<InfoLayout>(() =>
    readStored(infoLayoutKey, (value): value is InfoLayout => value === "sidebar" || value === "floating" || value === "cards", "floating"),
  );
  const [appearance, setAppearance] = useState<Appearance>(() => readStored(appearanceKey, isAppearance, "system"));
  const [lightCodeTheme, setLightCodeTheme] = useState(() => readStored(lightCodeThemeKey, isCodeThemeFamily, "GitHub"));
  const [darkCodeTheme, setDarkCodeTheme] = useState(() => readStored(darkCodeThemeKey, isCodeThemeFamily, "GitHub"));
  const [customThemes, setCustomThemes] = useState<CustomTheme[]>(() =>
    parseCustomThemes(readStoredJson(customThemesKey, (value): value is unknown[] => Array.isArray(value), [])),
  );
  const [lightTheme, setLightTheme] = useState<LightTheme | CustomThemeId>(() => {
    const saved = readStored(lightThemeKey, (value): value is string => typeof value === "string", "");
    if (isLightTheme(saved)) return saved;
    return customThemes.some((item) => item.id === saved && item.scheme === "light") && isCustomThemeId(saved)
      ? saved
      : defaultLightTheme;
  });
  const [darkTheme, setDarkTheme] = useState<DarkTheme | CustomThemeId>(() => {
    const saved = readStored(darkThemeKey, (value): value is string => typeof value === "string", "");
    if (isDarkTheme(saved)) return saved;
    return customThemes.some((item) => item.id === saved && item.scheme === "dark") && isCustomThemeId(saved)
      ? saved
      : defaultDarkTheme;
  });
  const [system, setSystem] = useState<ColorScheme>(systemScheme);
  const [locale, setLocale] = useState<AppLocale>(() => {
    const value = readStored(localeKey, isLocale, defaultDesktopLocale);
    document.documentElement.lang = value;
    return value;
  });
  const [toolDisplay, setToolDisplay] = useState<ToolDisplay>(() =>
    readStored(toolDisplayKey, isToolDisplay, "compact"),
  );
  const [toolFold, setToolFold] = useState<ToolFold>(() =>
    readStored(toolFoldKey, isToolFold, "none"),
  );
  /** 紧凑过程行的耗时标签与折叠记忆:默认关闭,与开启前的行为一致。 */
  const [toolProcessDetails, setToolProcessDetails] = useState(() =>
    readStored(toolProcessDetailsKey, (value): value is string => value === "true", "false") === "true",
  );
  /** 运行视图:运行中在本轮过程末尾显示待办清单与当前步骤状态,并要求模型提交待办清单。默认开启。 */
  const [runView, setRunView] = useState(() =>
    readStoredFlag(runViewKey, true),
  );
  const [showChangeSummary, setShowChangeSummary] = useState(() =>
    readStored(changeSummaryKey, (value): value is string => value === "true" || value === "false", "true") === "true",
  );
  /** 读取/编辑/创建文件行是否显示所在目录路径。默认隐藏。 */
  const [filePath, setFilePath] = useState(() =>
    readStoredFlag(filePathKey, false),
  );
  /** 极简模式:紧凑工具调用显示独有,文件行不显示图标和路径,文件名灰色虚线下划线。默认关闭。 */
  const [minimalMode, setMinimalMode] = useState(() =>
    readStored(minimalModeKey, (value): value is string => value === "true" || value === "false", "false") === "true",
  );
  /** 推荐操作：模型完成任务后可给出后续操作卡片。默认开启，不额外调用模型。 */
  const [recommendedActions, setRecommendedActions] = useState(() =>
    readStored(recommendedActionsKey, (value): value is string => value === "true" || value === "false", "true") === "true",
  );
  const [thinkingSummary, setThinkingSummary] = useState(() =>
    readStored(thinkingSummaryKey, (value): value is string => value === "true", "false") === "true",
  );
  const [thinkingSummaryStyle, setThinkingSummaryStyle] = useState<ThinkingSummaryStyle>(() =>
    readStored(thinkingSummaryStyleKey, isThinkingSummaryStyle, "prose"),
  );
  const [thinkingSummaryModel, setThinkingSummaryModel] = useState<ThinkingSummaryModel | null>(() =>
    readStoredJson(thinkingSummaryModelKey, isThinkingSummaryModel, null),
  );
  const [conversationWorkbenchTabs, setConversationWorkbenchTabs] = useState(() => readStoredFlag(conversationWorkbenchTabsKey, true));
  const [borderlessInterface, setBorderlessInterface] = useState(() => readStoredFlag(borderlessInterfaceKey, true));
  const [raceEnabled, setRaceEnabled] = useState(() => readStoredFlag(raceEnabledStorageKey, false));
  const [liquidGlassEnabled, setLiquidGlassEnabled] = useState(() => readStoredFlag(liquidGlassEnabledKey, false));
  /** 工作面板分屏（实验性）：默认关闭，关闭时工作面板只有一个窗口，也不能拖动标签。 */
  const [workbenchSplit, setWorkbenchSplit] = useState(() => readStoredFlag(workbenchSplitKey, false));
  /** 弹性滚动（实验性）：默认关闭。开启后 diff 等内层滚动区滚到头可以越界拉出皮筋，并在满足条件时带动外层容器；关闭时内层滚动永远不会带动外层。 */
  const [elasticScroll, setElasticScroll] = useState(() => readStoredFlag(elasticScrollKey, false));
  /** 输入预测：默认关闭，开启后每轮回复结束会额外请求一次模型。 */
  const [inputPrediction, setInputPrediction] = useState(() =>
    readStored(inputPredictionKey, (value): value is string => value === "true", "false") === "true",
  );
  const [inputPredictionModel, setInputPredictionModel] = useState<ThinkingSummaryModel | null>(() =>
    readStoredJson(inputPredictionModelKey, isThinkingSummaryModel, null),
  );
  const [fileIconTheme, setFileIconTheme] = useState<FileIconTheme>(() =>
    readStored(fileIconThemeKey, isFileIconTheme, "pierre"),
  );
  const [hiddenModels, setHiddenModels] = useState<string[]>(() =>
    readStoredJson(hiddenModelsKey, isHiddenModelList, []),
  );
  const [toolIconColor, setToolIconColor] = useState<ToolIconColor>(readToolIconColor);
  /** 思考分组展开区、以及其中命令/编辑详情的最大高度(px),通过根节点 CSS 变量作用到界面。 */
  const [thinkingGroupMode, setThinkingGroupMode] = useState<ThinkingGroupMode>(() =>
    readStored(thinkingGroupModeKey, isThinkingGroupMode, "codex"),
  );
  const [thinkingActivityDelayEnabled, setThinkingActivityDelayEnabled] = useState(() => readStoredFlag(thinkingActivityDelayEnabledKey, true));
  const [thinkingActivityDelayMs, setThinkingActivityDelayMsState] = useState(() => clampThinkingActivityDelayMs(Number(
    readStored(thinkingActivityDelayMsKey, (raw): raw is string => typeof raw === "string" && /^\d+$/.test(raw), String(defaultThinkingActivityDelayMs)),
  )));
  const setThinkingActivityDelayMs = useCallback((value: number) => setThinkingActivityDelayMsState(clampThinkingActivityDelayMs(value)), []);
  const [thinkingGroupHeight, setThinkingGroupHeightState] = useState(() =>
    readStoredHeight(thinkingGroupHeightKey, thinkingGroupHeightStops, defaultThinkingGroupHeight),
  );
  const [toolDetailHeight, setToolDetailHeightState] = useState(() =>
    readStoredHeight(toolDetailHeightKey, toolDetailHeightStops, defaultToolDetailHeight),
  );
  // 命令详情单独设置;未设置过时沿用此前共用的「命令与编辑详情」高度,升级后外观不变。
  const [commandDetailHeight, setCommandDetailHeightState] = useState(() =>
    readStoredHeight(
      commandDetailHeightKey,
      commandDetailHeightStops,
      readStoredHeight(toolDetailHeightKey, toolDetailHeightStops, defaultCommandDetailHeight),
    ),
  );
  const setCommandDetailHeight = useCallback((value: number) => setCommandDetailHeightState(clampHeight(commandDetailHeightStops, value)), []);
  const setThinkingGroupHeight = useCallback((value: number) => setThinkingGroupHeightState(clampHeight(thinkingGroupHeightStops, value)), []);
  const setToolDetailHeight = useCallback((value: number) => setToolDetailHeightState(clampHeight(toolDetailHeightStops, value)), []);
  /** 分组实际高度不足设定值时,详情高度按「详情上限 ÷ 分组上限」同比缩小。默认开启。 */
  const [toolDetailHeightScale, setToolDetailHeightScale] = useState(() => readStoredFlag(toolDetailHeightScaleKey, true));
  /** 展开命令或编辑详情时增高分组,优先于按比例缩小。 */
  const [thinkingGroupHeightGrow, setThinkingGroupHeightGrow] = useState(() => readStoredFlag(thinkingGroupHeightGrowKey, true));
  /** 思考标题（OpenAI 思考总结的首行标题）的字重与颜色，通过根节点属性由 CSS 切换。默认正常字重、灰色。 */
  const [thinkingTitleStyle, setThinkingTitleStyle] = useState<ThinkingTitleStyle>(() =>
    readStored(thinkingTitleStyleKey, isThinkingTitleStyle, "normal-muted"),
  );
  const [replyFade, setReplyFade] = useState(() => readStoredFlag(replyFadeKey, true));
  const [replyPop, setReplyPop] = useState(() => readStoredFlag(replyPopKey, false));
  const [thinkingFade, setThinkingFade] = useState(() => readStoredFlag(thinkingFadeKey, true));
  const [thinkingPop, setThinkingPop] = useState(() => readStoredFlag(thinkingPopKey, false));
  const [composerCapsules, setComposerCapsules] = useState(() =>
    readStored(composerCapsulesKey, (value): value is string => value === "true", "false") === "true",
  );
  const [glassTint, setGlassTint] = useState<GlassTint>(() => readStored(glassTintKey, isGlassTint, "neutral"));
  const [sidebarCardGlass, setSidebarCardGlass] = useState(() => readStoredFlag(sidebarCardGlassKey, true));
  /** 玻璃叠色的不透明度(0–100);null 表示沿用当前染色的默认值。 */
  const [glassOpacity, setGlassOpacityState] = useState<number | null>(() =>
    parseGlassOpacity(readStored(glassOpacityKey, (value): value is string => typeof value === "string", "")),
  );
  const setGlassOpacity = useCallback(
    (value: number | null) => setGlassOpacityState(value === null ? null : clampGlassOpacity(value)),
    [],
  );
  const [unfocusedGlassMode, setUnfocusedGlassMode] = useState(() =>
    readStored(unfocusedGlassModeKey, isUnfocusedGlassMode, "absolute"),
  );
  const [unfocusedGlassIncrease, setUnfocusedGlassIncrease] = useState(() =>
    parseGlassOpacity(readStored(unfocusedGlassIncreaseKey, isString, "")) ?? defaultUnfocusedGlassIncrease,
  );
  const [uiFontLatin, setUiFontLatin] = useState<UiFontFace>(() => readStored(uiFontLatinKey, isUiFontFace, "sans"));
  const [uiFontCjk, setUiFontCjk] = useState<UiFontFace>(() => readStored(uiFontCjkKey, isUiFontFace, "sans"));
  const [replyFontLatin, setReplyFontLatin] = useState<ReplyFontFace>(() =>
    readStored(replyFontLatinKey, isReplyFontFace, "inherit"),
  );
  const [replyFontCjk, setReplyFontCjk] = useState<ReplyFontFace>(() =>
    readStored(replyFontCjkKey, isReplyFontFace, "inherit"),
  );
  const [uiFontSize, setUiFontSizeState] = useState(() =>
    parseFontSize(uiFontSizeRange, readStored(uiFontSizeKey, isString, "")),
  );
  const [codeFontSize, setCodeFontSizeState] = useState(() =>
    parseFontSize(codeFontSizeRange, readStored(codeFontSizeKey, isString, "")),
  );
  /** 原生字体平滑：默认开启（-webkit-font-smoothing: auto，与 macOS 原生应用一样略微加粗笔画）；关闭时改用更细的灰度抗锯齿。 */
  const [nativeFontSmoothing, setNativeFontSmoothing] = useState(() => readStoredFlag(nativeFontSmoothingKey, true));
  const setUiFontSize = useCallback((size: number) => setUiFontSizeState(clampFontSize(uiFontSizeRange, size)), []);
  const setCodeFontSize = useCallback((size: number) => setCodeFontSizeState(clampFontSize(codeFontSizeRange, size)), []);

  const isModelHidden = useCallback(
    (provider: string, id: string) => hiddenModels.includes(modelKey(provider, id)),
    [hiddenModels],
  );

  const setModelHidden = useCallback((provider: string, id: string, hidden: boolean) => {
    setHiddenModels((current) => {
      const key = modelKey(provider, id);
      if (hidden) return current.includes(key) ? current : [...current, key];
      if (!current.includes(key)) return current;
      return current.filter((item) => item !== key);
    });
  }, []);

  const showAllModels = useCallback(() => setHiddenModels([]), []);

  useEffect(() => {
    const media = window.matchMedia(darkQuery);
    const update = () => setSystem(media.matches ? "dark" : "light");
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const scheme: ColorScheme = appearance === "system" ? system : appearance;
  const theme: SelectedThemeId = scheme === "dark" ? darkTheme : lightTheme;
  const activeCustomTheme = customThemes.find((item) => item.id === theme && item.scheme === scheme) ?? null;

  const appliedVars = useRef<string[]>([]);
  useEffect(() => {
    const root = document.documentElement;
    // 先写内联变量再改 data-*:终端等观察者在 data-* 变化时重新读取变量。
    for (const name of appliedVars.current) root.style.removeProperty(name);
    const vars = activeCustomTheme ? customThemeVars(activeCustomTheme) : {};
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
    appliedVars.current = Object.keys(vars);
    root.dataset.scheme = scheme;
    // 选中的自定义主题已不存在(数据被改动或清理)时退回默认,避免挂着没有样式的 id。
    root.dataset.theme = activeCustomTheme
      ? activeCustomTheme.id
      : isCustomThemeId(theme)
        ? scheme === "dark" ? defaultDarkTheme : defaultLightTheme
        : theme;
  }, [scheme, theme, activeCustomTheme]);

  const saveCustomTheme = useCallback((next: CustomTheme) => {
    setCustomThemes((current) => {
      const index = current.findIndex((item) => item.id === next.id);
      if (index >= 0) return current.map((item, i) => (i === index ? next : item));
      return current.length >= maxCustomThemes ? current : [...current, next];
    });
  }, []);

  const deleteCustomTheme = useCallback((id: CustomThemeId) => {
    setCustomThemes((current) => current.filter((item) => item.id !== id));
    setLightTheme((current) => (current === id ? defaultLightTheme : current));
    setDarkTheme((current) => (current === id ? defaultDarkTheme : current));
  }, []);

  useEffect(() => writeStored(infoLayoutKey, infoLayout), [infoLayout]);
  useEffect(() => writeStored(soundEffectsKey, String(soundEffects)), [soundEffects]);
  useEffect(() => writeStored(conversationLinkTargetKey, conversationLinkTarget), [conversationLinkTarget]);
  useEffect(() => writeStored(appearanceKey, appearance), [appearance]);
  useEffect(() => writeStored(lightThemeKey, lightTheme), [lightTheme]);
  useEffect(() => writeStored(darkThemeKey, darkTheme), [darkTheme]);
  useEffect(() => writeStored(customThemesKey, JSON.stringify(customThemes)), [customThemes]);
  useEffect(() => {
    const cache: Record<string, Record<string, string>> = {};
    for (const item of customThemes) cache[item.id] = customThemeVars(item);
    writeStored(customThemeVarsKey, JSON.stringify(cache));
  }, [customThemes]);

  useEffect(() => {
    document.documentElement.lang = locale;
    writeStored(localeKey, locale);
  }, [locale]);

  useEffect(() => writeStored(toolDisplayKey, toolDisplay), [toolDisplay]);
  useEffect(() => writeStored(toolFoldKey, toolFold), [toolFold]);
  useEffect(() => writeStored(thinkingGroupModeKey, thinkingGroupMode), [thinkingGroupMode]);
  useEffect(() => writeStored(thinkingActivityDelayEnabledKey, String(thinkingActivityDelayEnabled)), [thinkingActivityDelayEnabled]);
  useEffect(() => writeStored(thinkingActivityDelayMsKey, String(thinkingActivityDelayMs)), [thinkingActivityDelayMs]);
  useEffect(() => writeStored(toolProcessDetailsKey, String(toolProcessDetails)), [toolProcessDetails]);
  useEffect(() => {
    // 极简模式生效时路径恒为隐藏,但不改写用户保存的开关,关闭极简后仍按原设置显示。
    document.documentElement.dataset.filePath = String(filePath && !(minimalMode && toolDisplay === "compact"));
    writeStored(filePathKey, String(filePath));
  }, [filePath, minimalMode, toolDisplay]);
  useEffect(() => {
    // 极简只在紧凑模式下生效,卡片模式下保存的开关不起作用。
    document.documentElement.dataset.minimalMode = String(minimalMode && toolDisplay === "compact");
    writeStored(minimalModeKey, String(minimalMode));
  }, [minimalMode, toolDisplay]);
  useEffect(() => {
    writeStored(runViewKey, String(runView));
    // 运行时要据此决定是否要求模型提交待办清单;浏览器预览等没有 window.vela 的环境直接跳过。
    void Promise.resolve(window.vela?.setRunView(runView)).catch(() => undefined);
  }, [runView]);
  useEffect(() => writeStored(changeSummaryKey, String(showChangeSummary)), [showChangeSummary]);
  useEffect(() => {
    writeStored(recommendedActionsKey, String(recommendedActions));
    void Promise.resolve(window.vela?.setRecommendedActions(recommendedActions)).catch(() => undefined);
  }, [recommendedActions]);
  useEffect(() => writeStored(thinkingSummaryKey, String(thinkingSummary)), [thinkingSummary]);
  useEffect(() => writeStored(thinkingSummaryStyleKey, thinkingSummaryStyle), [thinkingSummaryStyle]);
  useEffect(() => writeStored(thinkingSummaryModelKey, JSON.stringify(thinkingSummaryModel)), [thinkingSummaryModel]);
  useEffect(() => writeStored(inputPredictionKey, String(inputPrediction)), [inputPrediction]);
  useEffect(() => writeStored(conversationWorkbenchTabsKey, String(conversationWorkbenchTabs)), [conversationWorkbenchTabs]);
  useEffect(() => writeStored(borderlessInterfaceKey, String(borderlessInterface)), [borderlessInterface]);
  useEffect(() => writeStored(raceEnabledStorageKey, String(raceEnabled)), [raceEnabled]);
  useEffect(() => writeStored(liquidGlassEnabledKey, String(liquidGlassEnabled)), [liquidGlassEnabled]);
  useEffect(() => writeStored(workbenchSplitKey, String(workbenchSplit)), [workbenchSplit]);
  useEffect(() => {
    document.documentElement.dataset.elasticScroll = String(elasticScroll);
    writeStored(elasticScrollKey, String(elasticScroll));
  }, [elasticScroll]);
  useEffect(() => writeStored(inputPredictionModelKey, JSON.stringify(inputPredictionModel)), [inputPredictionModel]);
  useEffect(() => writeStored(lightCodeThemeKey, lightCodeTheme), [lightCodeTheme]);
  useEffect(() => writeStored(darkCodeThemeKey, darkCodeTheme), [darkCodeTheme]);
  useEffect(() => writeStored(fileIconThemeKey, fileIconTheme), [fileIconTheme]);
  useEffect(() => writeStored(hiddenModelsKey, JSON.stringify(hiddenModels)), [hiddenModels]);
  useEffect(() => {
    // data-tool-icon-color 仍是「是否上色」的开关,主题色模式再叠加 data-tool-icon-theme。
    document.documentElement.dataset.toolIconColor = String(toolIconColor !== "gray");
    document.documentElement.dataset.toolIconTheme = String(toolIconColor === "theme");
    writeStored(toolIconColorKey, toolIconColor);
  }, [toolIconColor]);
  useEffect(() => {
    document.documentElement.style.setProperty("--thinking-group-height", `${thinkingGroupHeight}px`);
    writeStored(thinkingGroupHeightKey, String(thinkingGroupHeight));
  }, [thinkingGroupHeight]);
  useEffect(() => {
    document.documentElement.style.setProperty("--tool-detail-height", `${toolDetailHeight}px`);
    writeStored(toolDetailHeightKey, String(toolDetailHeight));
  }, [toolDetailHeight]);
  useEffect(() => {
    document.documentElement.style.setProperty("--command-detail-height", `${commandDetailHeight}px`);
    writeStored(commandDetailHeightKey, String(commandDetailHeight));
  }, [commandDetailHeight]);
  useEffect(() => {
    document.documentElement.style.setProperty("--tool-detail-ratio", (toolDetailHeight / thinkingGroupHeight).toFixed(4));
    document.documentElement.style.setProperty("--command-detail-ratio", (commandDetailHeight / thinkingGroupHeight).toFixed(4));
  }, [thinkingGroupHeight, toolDetailHeight, commandDetailHeight]);
  useEffect(() => {
    document.documentElement.dataset.toolDetailScale = String(toolDetailHeightScale);
    writeStored(toolDetailHeightScaleKey, String(toolDetailHeightScale));
  }, [toolDetailHeightScale]);
  useEffect(() => {
    document.documentElement.dataset.thinkingGroupGrow = String(thinkingGroupHeightGrow);
    writeStored(thinkingGroupHeightGrowKey, String(thinkingGroupHeightGrow));
  }, [thinkingGroupHeightGrow]);
  useEffect(() => {
    const [weight, color] = thinkingTitleStyle.split("-") as [string, string];
    document.documentElement.dataset.thinkingTitleWeight = weight;
    document.documentElement.dataset.thinkingTitleColor = color;
    writeStored(thinkingTitleStyleKey, thinkingTitleStyle);
  }, [thinkingTitleStyle]);
  // 流式文字的淡入、弹跳动画由 CSS 按根节点属性切换,不必把开关传到每个 Markdown。
  useEffect(() => {
    document.documentElement.dataset.replyFade = String(replyFade);
    writeStored(replyFadeKey, String(replyFade));
  }, [replyFade]);
  useEffect(() => {
    document.documentElement.dataset.replyPop = String(replyPop);
    writeStored(replyPopKey, String(replyPop));
  }, [replyPop]);
  useEffect(() => {
    document.documentElement.dataset.thinkingFade = String(thinkingFade);
    writeStored(thinkingFadeKey, String(thinkingFade));
  }, [thinkingFade]);
  useEffect(() => {
    document.documentElement.dataset.thinkingPop = String(thinkingPop);
    writeStored(thinkingPopKey, String(thinkingPop));
  }, [thinkingPop]);
  useEffect(() => {
    document.documentElement.dataset.uiFontLatin = uiFontLatin;
    writeStored(uiFontLatinKey, uiFontLatin);
  }, [uiFontLatin]);
  useEffect(() => {
    document.documentElement.dataset.uiFontCjk = uiFontCjk;
    writeStored(uiFontCjkKey, uiFontCjk);
  }, [uiFontCjk]);
  useEffect(() => {
    document.documentElement.dataset.replyFontLatin = replyFontLatin;
    writeStored(replyFontLatinKey, replyFontLatin);
  }, [replyFontLatin]);
  useEffect(() => {
    document.documentElement.dataset.replyFontCjk = replyFontCjk;
    writeStored(replyFontCjkKey, replyFontCjk);
  }, [replyFontCjk]);
  useEffect(() => {
    applyFontSizes(document.documentElement, uiFontSize, codeFontSize);
    writeStored(uiFontSizeKey, String(uiFontSize));
    writeStored(codeFontSizeKey, String(codeFontSize));
  }, [uiFontSize, codeFontSize]);
  useEffect(() => {
    document.documentElement.dataset.nativeFontSmoothing = String(nativeFontSmoothing);
    writeStored(nativeFontSmoothingKey, String(nativeFontSmoothing));
  }, [nativeFontSmoothing]);
  useEffect(() => {
    document.documentElement.dataset.composerCapsules = String(composerCapsules);
    writeStored(composerCapsulesKey, String(composerCapsules));
  }, [composerCapsules]);
  // Use native window focus so moving focus into the embedded browser keeps the active glass.
  useEffect(() => {
    const root = document.documentElement;
    const apply = (focused: boolean) => { root.dataset.windowFocused = String(focused); };
    apply(window.vela?.isWindowFocused?.() ?? true);
    return window.vela?.onWindowFocusChange?.(apply);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.glassTint = glassTint;
    writeStored(glassTintKey, glassTint);
  }, [glassTint]);
  useEffect(() => {
    applyGlassOpacity(document.documentElement, glassOpacity);
    writeStored(glassOpacityKey, glassOpacity === null ? "" : String(glassOpacity));
  }, [glassOpacity]);
  useEffect(() => {
    document.documentElement.dataset.unfocusedGlass = unfocusedGlassMode;
    writeStored(unfocusedGlassModeKey, unfocusedGlassMode);
  }, [unfocusedGlassMode]);
  useEffect(() => {
    document.documentElement.style.setProperty("--unfocused-glass-increase", String(unfocusedGlassIncrease / 100));
    writeStored(unfocusedGlassIncreaseKey, String(unfocusedGlassIncrease));
  }, [unfocusedGlassIncrease]);
  useEffect(() => {
    document.documentElement.dataset.sidebarCard = sidebarCardGlass ? "glass" : "solid";
    writeStored(sidebarCardGlassKey, String(sidebarCardGlass));
  }, [sidebarCardGlass]);

  return {
    soundEffects,
    setSoundEffects,
    conversationLinkTarget,
    setConversationLinkTarget,
    infoLayout,
    setInfoLayout,
    appearance,
    scheme,
    codeTheme: scheme === "dark" ? codeThemes[darkCodeTheme].dark : codeThemes[lightCodeTheme].light,
    lightCodeTheme,
    darkCodeTheme,
    setLightCodeTheme,
    setDarkCodeTheme,
    theme,
    lightTheme,
    darkTheme,
    customThemes,
    saveCustomTheme,
    deleteCustomTheme,
    locale,
    toolDisplay,
    toolFold,
    toolProcessDetails,
    runView,
    showChangeSummary,
    filePath,
    minimalMode,
    recommendedActions,
    toolIconColor,
    thinkingGroupMode,
    thinkingActivityDelayEnabled,
    thinkingActivityDelayMs,
    thinkingGroupHeight,
    toolDetailHeight,
    commandDetailHeight,
    toolDetailHeightScale,
    thinkingGroupHeightGrow,
    thinkingTitleStyle,
    replyFade,
    replyPop,
    thinkingFade,
    thinkingPop,
    thinkingSummary,
    thinkingSummaryStyle,
    thinkingSummaryModel,
    inputPrediction,
    inputPredictionModel,
    conversationWorkbenchTabs,
    setConversationWorkbenchTabs,
    borderlessInterface,
    setBorderlessInterface,
    raceEnabled,
    setRaceEnabled,
    liquidGlassEnabled,
    setLiquidGlassEnabled,
    workbenchSplit,
    setWorkbenchSplit,
    elasticScroll,
    setElasticScroll,
    fileIconTheme,
    hiddenModels,
    composerCapsules,
    setComposerCapsules,
    glassTint,
    setGlassTint,
    sidebarCardGlass,
    setSidebarCardGlass,
    glassOpacity,
    setGlassOpacity,
    unfocusedGlassMode,
    setUnfocusedGlassMode,
    unfocusedGlassIncrease,
    setUnfocusedGlassIncrease,
    uiFontLatin,
    setUiFontLatin,
    uiFontCjk,
    setUiFontCjk,
    replyFontLatin,
    setReplyFontLatin,
    replyFontCjk,
    setReplyFontCjk,
    uiFontSize,
    setUiFontSize,
    codeFontSize,
    setCodeFontSize,
    nativeFontSmoothing,
    setNativeFontSmoothing,
    isModelHidden,
    setModelHidden,
    showAllModels,
    setAppearance,
    setLightTheme,
    setDarkTheme,
    setLocale,
    setToolDisplay,
    setToolFold,
    setToolProcessDetails,
    setRunView,
    setShowChangeSummary,
    setFilePath,
    setMinimalMode,
    setRecommendedActions,
    setToolIconColor,
    setThinkingGroupMode,
    setThinkingActivityDelayEnabled,
    setThinkingActivityDelayMs,
    setThinkingGroupHeight,
    setToolDetailHeight,
    setCommandDetailHeight,
    setToolDetailHeightScale,
    setThinkingGroupHeightGrow,
    setReplyFade,
    setReplyPop,
    setThinkingTitleStyle,
    setThinkingFade,
    setThinkingPop,
    setThinkingSummary,
    setThinkingSummaryStyle,
    setThinkingSummaryModel,
    setInputPrediction,
    setInputPredictionModel,
    setFileIconTheme,
  };
}

export type PreferencesApi = ReturnType<typeof usePreferences>;

import { PLACEHOLDER_CONVERSATION_TITLE, displayConversationTitle } from "./components/conversation-title";
import { PrInboxPage } from "./components/PrInboxPage";
import type { BackgroundTaskSelection } from "./components/BackgroundTasksPanel";
import { OpenBackgroundOutputContext } from "./components/background-output-context";
import { WorkspaceOverviewPage } from "./components/WorkspaceOverviewPage";
import { AgentInboxPage } from "./components/AgentInboxPage";
import { useAgentInbox } from "./hooks/useAgentInbox";
import { uiStorage } from "./ui-storage";
import { withViewTransition } from "./view-transition";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ContextType } from "react";
import { parseSearchQuery, type AgentInboxNavigation, type ConversationSearchHit, type MenuAction, type ReleaseNotes, type TaskRecipe, type ToolTrace } from "@vela/shared";
import { searchJumpStore } from "./components/search-jump";
import { AgentWorkspaceProvider } from "./components/AgentPanel";
import { SessionChatView } from "./components/SessionChatView";
import { LiquidGlassContext } from "./components/liquid-glass";
import { ConversationDetailView } from "./components/ConversationDetailView";
import { conversationDetails, isConversationDetail, isEmptyConversationView } from "./components/conversation-detail";
import { ContextPanel } from "./components/ContextPanel";
import { PanelLayoutActions } from "./components/PanelLayoutActions";
import { useMessagesEmpty } from "./hooks/useMessages";
import { FileIconThemeProvider } from "./components/FileTypeIcon";
import { ThinkingGroupModeContext, ThinkingModelCatalogContext } from "./components/ThinkingGroupModeContext";
import { RunningSummaryModeContext, useRuntimeRunningSummaryMode } from "./hooks/useRunningSummaryMode";
import { OnboardingView } from "./components/OnboardingView";
import { PlanDocumentProvider } from "./components/PlanPanel";
import { ScreenPresence } from "./components/MotionPresence";
import { Presence } from "./components/Presence";
import { SettingsView } from "./components/SettingsView";
import { UpdateNotice } from "./components/UpdateNotice";
import { ToastHost } from "./components/ToastHost";
import { showToast } from "./toast";
import { WhatsNewCard } from "./components/WhatsNewCard";
import { restoreScreen, type OnboardingScreen } from "./components/onboarding-flow";
import { TaskRecipesPage, type RecipeMessageSeed } from "./components/TaskRecipesPage";
import { RecipeActionsContext } from "./components/recipe-actions-context";
import { RaceActionsContext } from "./components/race-actions-context";
import { useRaces } from "./hooks/useRaces";
import { useConflicts } from "./hooks/useConflicts";
import { ConflictContext, type ConflictContextValue } from "./components/conflict-context";
import { ConflictDialog } from "./components/ConflictDialog";
import { ComposerSeedContext, type ComposerSeed } from "./components/composer-seed-context";
import { SideChatLauncherContext, type SideChatInboxItem } from "./components/selection-actions";
import { HandoffPackDialog } from "./components/HandoffPackDialog";
import { MemoryDistillDialog } from "./components/MemoryDistillDialog";
import { ScheduledTasksPage } from "./components/ScheduledTasksPage";
import { Sidebar } from "./components/Sidebar";
import { NavRail, type NavCategory } from "./components/NavRail";
import { WindowNavigation } from "./components/WindowNavigation";
import { NavHistory } from "./nav-history";
import { RenameConversationDialog } from "./components/RenameConversationDialog";
import { WorkspaceSettingsDialog } from "./components/WorkspaceSettingsDialog";
import { conversationWorkspace, findWorkspace, folderName } from "./components/workspace-names";
import { CheckpointTimelineDialog } from "./components/CheckpointTimelineDialog";
import { FilePreviewProvider, type PreviewFileDescriptor } from "./components/preview/FilePreviewContext";
import { usePersistedFileTabs } from "./components/preview/file-tab-persistence";
import type { StartTabAction } from "./components/StartView";
import { WorkbenchPanel, type WorkbenchTab } from "./components/WorkbenchPanel";
import { MicroAppWorkbenchContext, useMicroAppTabs } from "./components/intelligent-ui/MicroAppWorkbench";
import { WorkbenchChatView } from "./components/WorkbenchChatView";
import { SideChatPanel } from "./components/SideChatPanel";
import { BrowserViewHost } from "./components/browser/BrowserViewHost";
import { ButtonTooltip } from "./components/ButtonTooltip";
import { useBrowserTabs } from "./browser/useBrowserTabs";
import { useReplyFocus } from "./browser/reply-store";
import { BrowserPanelLinkContext } from "./components/ConversationLinkContext";
import { routeConversationLink } from "./browser/conversation-link-policy";
import { useModels } from "./hooks/useModels";
import { CodeThemeContext } from "./code-themes";
import { usePreferences } from "./hooks/usePreferences";
import { emptyConversationTabs, emptyPresentation, emptyWorkspaceTabs, isConversationTabs, isPresentation, isWorkspaceTabs, useWorkbenchEntry, useWorkbenchField } from "./hooks/useWorkbenchState";
import { useFilePreviewOpenMode } from "./hooks/useFilePreviewOpenMode";
import { useNotificationSounds } from "./hooks/useNotificationSounds";
import { isBoolean, isBooleanRecord, readStoredState, useStoredState } from "./hooks/useStoredState";
import { actionForEvent, acceleratorMap, isShortcutRecording, resolveBindings, useShortcutOverrides, useShortcutRecording } from "./shortcuts";
import { adjacentConversation, nextAttentionConversation, sidebarConversationOrder } from "./conversation-nav";
import { isSidebarView } from "./components/conversation-activity";
import { isWorkspaceOrder, workspaceOrderKey } from "./components/workspace-group-order";
import { defaultWorkspaceSections, isWorkspaceSections, workspaceSectionsKey } from "./components/workspace-sections";
import { useProject } from "./hooks/useProject";
import { usePrInboxBackgroundRefresh } from "./hooks/usePrInboxCache";
import { useSidebarItems } from "./hooks/useSidebarItems";
import { useNavLayout } from "./hooks/useNavLayout";
import { useSession } from "./hooks/useSession";
import { indexAgentHistory, mergeAgentRoster } from "./agent-roster";
import { useSidebarResize } from "./hooks/useSidebarResize";
import { observeTrafficLightMaterial } from "./traffic-light-material";
import { useAcceptance } from "./hooks/useAcceptance";
import type { AcceptanceRequest } from "./components/acceptance";
import { useTurnReview } from "./hooks/useTurnReview";
import type { TurnReviewRequest } from "./components/turn-changes";
import {
  planDocumentReducer,
  type PlanDocumentAction,
} from "./plan-draft";
import { AppLocaleProvider, setActiveLocale, tr, trf } from "./locale";
import { createLogger } from "./logger";

const log = createLogger("app");

const onboardingCompleteKey = "vela.onboarding.complete";
const onboardingStepKey = "vela.onboarding.step";
const onboardingScreenKey = "vela.onboarding.screen";
const whatsNewSeenKey = "vela.whatsNew.seen";
const settingsPageKey = "vela.settingsPage";

function scopedTabId(kind: string, scope: string, id = ""): string {
  return `${kind}:${encodeURIComponent(scope)}${id ? `:${encodeURIComponent(id)}` : ""}`;
}

function fileTabId(workspaceKey: string, fileId: string): string {
  return scopedTabId("file", workspaceKey, fileId);
}

const filesTabId = "files";
const raceTabId = "races";
const backgroundTabId = "background-tasks";

function readOnboardingComplete(): boolean {
  try {
    return uiStorage.getItem(onboardingCompleteKey) === "true";
  } catch {
    return false;
  }
}

/** 上次停在引导的哪一页；旧版本存的是数字步骤，一并兼容。 */
function readOnboardingScreen(): OnboardingScreen {
  try {
    return restoreScreen(uiStorage.getItem(onboardingScreenKey), uiStorage.getItem(onboardingStepKey));
  } catch {
    return "language";
  }
}

function readWhatsNewSeen(): string | null {
  try {
    return uiStorage.getItem(whatsNewSeenKey);
  } catch {
    return null;
  }
}

function writeWhatsNewSeen(version: string): void {
  try {
    uiStorage.setItem(whatsNewSeenKey, version);
  } catch {
    // 写不进去时，下次启动会再提示一次。
  }
}

type WorkspacePage = "overview" | "versionControl";
type WorkspaceTarget = { cwd: string; page: WorkspacePage | "opening" | "switchFailed" };
interface NavEntry { page: NavCategory; conversationId: string | null; overview: string | null; versionControl: boolean }
const navEntryKey = (entry: NavEntry) => `${entry.page}:${entry.conversationId ?? ""}:${entry.versionControl}:${entry.overview ?? ""}`;

export function App() {
  const preferences = usePreferences();
  const runningSummaryMode = useRuntimeRunningSummaryMode();
  const sounds = useNotificationSounds(preferences.soundEffects);
  const session = useSession(sounds.notify);
  const [renamingConversation, setRenamingConversation] = useState<{ id: string; title: string } | null>(null);
  const openRenameConversation = useCallback((id: string) => {
    const conversation = session.conversations.find(item => item.id === id);
    if (conversation) setRenamingConversation({ id, title: conversation.title === PLACEHOLDER_CONVERSATION_TITLE ? "" : conversation.title });
  }, [session.conversations]);
  /** 检查点时间轴：打开时记录对话和预先选中的轮次。 */
  const [checkpoints, setCheckpoints] = useState<{ conversationId: string; turnIndex: number | null } | null>(null);
  const openCheckpoints = useCallback((turnIndex?: number) => {
    const id = session.activeConversationId;
    if (id) setCheckpoints({ conversationId: id, turnIndex: turnIndex ?? null });
  }, [session.activeConversationId]);
  const forkCheckpoint = useCallback((turnIndex: number, restoreFiles: boolean) =>
    session.forkCheckpoint(turnIndex, { restoreFiles }), [session.forkCheckpoint]);
  /** 任务交接包：预览确认后新建对话，并把交接文本填入新对话的输入框。 */
  const [handoff, setHandoff] = useState<{ conversationId: string; factsOnly?: boolean } | null>(null);
  /** 对话经验提炼到项目记忆：Diff 预览确认后追加写入项目 MEMORY.md。 */
  const [memoryDistill, setMemoryDistill] = useState<{ conversationId: string; upToTurn?: number } | null>(null);
  const [composerSeed, setComposerSeed] = useState<ComposerSeed | null>(null);
  const [chatActionsHost, setChatActionsHost] = useState<HTMLElement | null>(null);
  const consumeComposerSeed = useCallback((id: string) => setComposerSeed(current => current?.id === id ? null : current), []);
  const offerComposerSeed = useCallback((conversationId: string, text: string) =>
    setComposerSeed({ id: crypto.randomUUID(), conversationId, text }), []);
  const startHandoff = useCallback(async (conversationId: string, text: string) => {
    const source = session.conversations.find(item => item.id === conversationId);
    const newId = await session.newChat(source && source.hasWorkspace !== false ? conversationWorkspace(source) : undefined);
    if (!newId) throw new Error("新建对话失败");
    setComposerSeed({ id: crypto.randomUUID(), conversationId: newId, text });
  }, [session.conversations, session.newChat]);
  const models = useModels(session.setAppState);
  const project = useProject(sounds.notify);
  setActiveLocale(preferences.locale);
  const [editingWorkspace, setEditingWorkspace] = useState<string | null>(null);
  const [leftCollapsed, setLeftCollapsed] = useStoredState("vela.leftCollapsed", false, isBoolean);
  // Keep the conversation as the default focus; open the inspector when a tool
  // preview or workspace-change action needs it.
  const [rightCollapsed, setRightCollapsed] = useStoredState("vela.rightCollapsed", true, isBoolean);
  const [scheduledTasksOpen, setScheduledTasksOpen] = useState(false);
  const [prInboxOpen, setPrInboxOpen] = useState(false);
  // 工作区总览属于主页:侧栏保持可见,只是替换掉对话区。
  const [workspaceTarget, setWorkspaceTarget] = useState<WorkspaceTarget | null>(null);
  const overviewWorkspace = workspaceTarget?.cwd ?? null;
  // The selection IPC can finish before the renderer receives the workspace event.
  if (workspaceTarget?.page === "opening" && project.workspace?.current === workspaceTarget.cwd) {
    setWorkspaceTarget({ ...workspaceTarget, page: "versionControl" });
  }
  const repositoryOpen = preferences.conversationWorkbenchTabs && (workspaceTarget?.page === "opening"
    || (workspaceTarget?.page === "versionControl" && project.workspace?.current === overviewWorkspace));
  const lastOverviewWorkspace = useRef<string | null>(null);
  if (overviewWorkspace !== null) lastOverviewWorkspace.current = overviewWorkspace;
  const [agentInboxOpen, setAgentInboxOpen] = useState(false);
  const { snapshot: agentInbox } = useAgentInbox();
  const [agentInboxNav, setAgentInboxNav] = useState<{ target: AgentInboxNavigation; nonce: number } | null>(null);
  const agentInboxNavNonce = useRef(0);
  const handleAgentInboxNavigated = useCallback((nonce: number) => setAgentInboxNav(current => current?.nonce === nonce ? null : current), []);
  usePrInboxBackgroundRefresh(useSidebarItems().prInbox);
  const [recipesOpen, setRecipesOpen] = useState(false);
  const [recipeToUse, setRecipeToUse] = useState<TaskRecipe | null>(null);
  const consumeRecipeSelection = useCallback(() => setRecipeToUse(null), []);
  const [recipeSeed, setRecipeSeed] = useState<RecipeMessageSeed | null>(null);
  const recipeLeaveGuard = useRef<((action: () => void) => void) | null>(null);
  const registerRecipeLeave = useCallback((guard: ((action: () => void) => void) | null) => { recipeLeaveGuard.current = guard; }, []);
  const leaveRecipes = useCallback((action: () => void) => {
    const leave = () => { setRecipesOpen(false); action(); };
    if (recipeLeaveGuard.current) recipeLeaveGuard.current(leave); else leave();
  }, []);
  const openRecipes = useCallback(() => { setSettingsOpen(false); setWorkspaceTarget(null); setPrInboxOpen(false); setAgentInboxOpen(false); setScheduledTasksOpen(false); setRecipesOpen(true); }, []);
  const consumeRecipeSeed = useCallback(() => setRecipeSeed(null), []);
  // 通知点击、菜单栏入口：主进程要求打开收件箱的某个位置。窗口刚创建时订阅还没建立，先取走暂存的请求。
  useEffect(() => {
    const api = window.vela?.agentInbox;
    if (!api) return;
    let live = true;
    const open = (target: AgentInboxNavigation) => {
      if (!live) return;
      leaveRecipes(() => {
        setSettingsOpen(false); setWorkspaceTarget(null); setScheduledTasksOpen(false); setPrInboxOpen(false); setAgentInboxOpen(true);
        agentInboxNavNonce.current += 1;
        setAgentInboxNav({ target, nonce: agentInboxNavNonce.current });
      });
    };
    const off = api.onNavigate(open);
    void api.takeNavigation().then(target => { if (target) open(target); }, () => {});
    return () => { live = false; off(); };
  }, [leaveRecipes]);
  const floatingInfo = preferences.infoLayout !== "sidebar";
  const infoCards = preferences.infoLayout === "cards";
  // 新对话的首页不显示右侧信息卡，发出第一句话后再出现。
  // 只订阅「是否为空」：流式回复每帧发布新消息数组，订阅整个数组会让整棵应用逐帧重渲染。
  const conversationEmpty = useMessagesEmpty(session.messageStore, session.activeConversationId);
  const contextSidebarOpen = !floatingInfo && !rightCollapsed && !conversationEmpty && !scheduledTasksOpen && !recipesOpen && !prInboxOpen && !agentInboxOpen && overviewWorkspace === null;
  const [environmentCollapsed, setEnvironmentCollapsed] = useStoredState("vela.environmentCollapsed", true, isBoolean);
  const infoCardsToggleRef = useRef<HTMLButtonElement>(null);
  const toggleInfo = useCallback(() => {
    if (floatingInfo) setEnvironmentCollapsed(value => !value);
    else setRightCollapsed(value => !value);
  }, [floatingInfo]);
  const borderlessInterface = preferences.conversationWorkbenchTabs && preferences.borderlessInterface;
  const resize = useSidebarResize(!leftCollapsed, contextSidebarOpen, floatingInfo || (borderlessInterface && !contextSidebarOpen));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  // In rail layout each category supplies the sidebar next to the icon rail.
  const railMode = useNavLayout() === "rail";
  const pageOpen = settingsOpen || scheduledTasksOpen || recipesOpen || prInboxOpen || agentInboxOpen;
  const railAway = railMode && pageOpen;
  const settingsVisible = settingsOpen && !scheduledTasksOpen && !recipesOpen && !prInboxOpen && !agentInboxOpen;
  const navCategory: NavCategory = settingsOpen ? "settings" : scheduledTasksOpen ? "scheduledTasks" : recipesOpen ? "recipes"
    : agentInboxOpen ? "agentInbox" : prInboxOpen ? "prInbox" : "home";
  const pageResize = railMode ? resize : undefined;
  const materialRef = useCallback((stage: HTMLDivElement | null) =>
    observeTrafficLightMaterial(stage, navCategory), [navCategory]);
  const navActions = useRef({ back: () => {}, forward: () => {} });
  const menuActionHandler = useRef<(action: MenuAction) => void>(() => {});
  const workspaceKey = project.workspace?.current ?? "";
  const conversationKey = session.activeConversationId ?? "";
  const { review: turnReview, tabId: turnReviewTabId, open: showTurnReview, refresh: refreshTurnReview, close: dismissTurnReview } = useTurnReview(workspaceKey, conversationKey);
  const { acceptance, tabId: acceptanceTabId, open: showAcceptance, close: dismissAcceptance } = useAcceptance(workspaceKey, conversationKey);
  const [reviewTargets, setReviewTargets] = useState<Record<string, { path: string; requestKey: number; diffToolId?: string }>>({});
  const [fileTabsByWorkspace, updateFileTabs] = usePersistedFileTabs();
  const [workspaceTabs, setWorkspaceTabs] = useWorkbenchEntry("vela.workbench.workspaceTabs", workspaceKey, emptyWorkspaceTabs, isWorkspaceTabs);
  const [conversationTabs, setConversationTabs] = useWorkbenchEntry("vela.workbench.conversationTabs", conversationKey, emptyConversationTabs, isConversationTabs);
  const { starts: startTabState, chats: chatTabState, files: filesTabOpen, race: raceTabOpen, background: backgroundTabOpen } = workspaceTabs;
  const { details: detailTabs, plan: planDocument } = conversationTabs;
  const setStartTabState = useWorkbenchField(setWorkspaceTabs, "starts"), setChatTabState = useWorkbenchField(setWorkspaceTabs, "chats");
  const setFilesTabOpen = useWorkbenchField(setWorkspaceTabs, "files"), setRaceTabOpen = useWorkbenchField(setWorkspaceTabs, "race");
  const setBackgroundTabOpen = useWorkbenchField(setWorkspaceTabs, "background"), setChangesOpen = useWorkbenchField(setWorkspaceTabs, "changes");
  const setSideChat = useWorkbenchField(setWorkspaceTabs, "sideChat"), setDetailTabs = useWorkbenchField(setConversationTabs, "details");
  const setDirectoryOpen = useWorkbenchField(setConversationTabs, "directory"), setOpenedAgents = useWorkbenchField(setConversationTabs, "agents");
  const setPlanDocument = useWorkbenchField(setConversationTabs, "plan");
  const [diffRequests, setDiffRequests] = useState<Record<string, { initialPath: string | null; requestKey: number }>>({});
  const directoryTabId = scopedTabId("agent-directory", conversationKey);
  const filePreviewOpenMode = useFilePreviewOpenMode();
  const [fileTabReplacement, setFileTabReplacement] = useState<{ from: string; to: string } | null>(null);
  const workbenchScope = JSON.stringify([workspaceKey, conversationKey]);
  const [presentation, setPresentation] = useWorkbenchEntry("vela.workbench.presentation", workbenchScope, emptyPresentation, isPresentation);
  const { order: tabOrder, active: activeWorkbenchTabId, collapsed: workbenchCollapsed } = presentation;
  const setTabOrder = useWorkbenchField(setPresentation, "order"), setActiveWorkbenchTabId = useWorkbenchField(setPresentation, "active");
  const setWorkbenchCollapsed = useWorkbenchField(setPresentation, "collapsed"), setWorkbenchView = useWorkbenchField(setPresentation, "view");
  // A previously unseen conversation inherits the window mode. Returning to one with a saved view never changes it.
  const defaultFullscreen = useRef(false);
  const chatDestination = useRef<string | null>(null);
  const newChatRequest = useRef(0);
  const [openingChat, setOpeningChat] = useState<number | null>(null);
  const mainChatState = openingChat === null ? session.state : null;
  const openNewChat = (cwd?: string) => showHomeThen(() => {
    const request = ++newChatRequest.current;
    setOpeningChat(request);
    void session.newChat(cwd).then(id => { if (newChatRequest.current === request) chatDestination.current = id ?? null; })
      .finally(() => setOpeningChat(current => current === request ? null : current));
  });
  const storedView = presentation.view ?? (defaultFullscreen.current ? (chatDestination.current === conversationKey ? "chat" : "panel") : "split");
  const workbenchView = openingChat !== null && storedView !== "split" ? "chat" : storedView;
  const focusWorkbenchTab = useCallback((id: string) => {
    setActiveWorkbenchTabId(id);
    setWorkbenchCollapsed(false);
    setWorkbenchView(view => (view ?? (defaultFullscreen.current ? "panel" : "split")) === "split" ? "split" : "panel");
  }, [setActiveWorkbenchTabId, setWorkbenchCollapsed, setWorkbenchView]);
  const openMainConversation = useCallback((id: string) => {
    setOpeningChat(null);
    chatDestination.current = id;
    if (id === conversationKey && storedView !== "split") setWorkbenchView("chat");
    void session.switchTo(id);
  }, [session.switchTo, conversationKey, storedView, setWorkbenchView]);
  const [visibleWorkbenchTabIds, setVisibleWorkbenchTabIds] = useState<string[]>([]);
  const [workbenchExit, setWorkbenchExit] = useState<"fullscreen-panel" | "split" | null>(null);
  const { tabs: microAppTabs, actions: microAppWorkbench } = useMicroAppTabs(focusWorkbenchTab);
  /**
   * 侧边聊天按项目（工作区目录）保存：每个项目一个标签，里面是这个项目的聊天列表；
   * 同一项目的所有对话共用，切到别的项目只显示那个项目的标签。记忆跟随当前主对话。
   */
  // Persist tab identity only, never queued quotes or draft text.
  const [sideChatInbox, setSideChatInbox] = useState<Record<string, SideChatInboxItem[]>>({});
  const [pendingChatTabs, setPendingChatTabs] = useState<string[]>([]);
  const chatRequests = useRef(new Set<string>());
  const cancelledChatTabs = useRef(new Set<string>());
  const startTabsRef = useRef(startTabState);
  startTabsRef.current = startTabState;
  const chatWorkspaceRef = useRef(workspaceKey);
  chatWorkspaceRef.current = workspaceKey;
  const browser = useBrowserTabs(session.activeConversationId);
  const pendingBrowserTab = useRef<string | null>(null);
  const previousBrowserConversation = useRef(session.activeConversationId);
  const lastLiveTab = useRef<string | null>(null);
  const browserFocusNonce = useRef<number | null>(null);
  useEffect(() => {
    const focus = browser.state.focusRequest;
    if (!focus || browserFocusNonce.current === focus.nonce) return;
    browserFocusNonce.current = focus.nonce;
    if (!browser.tabs.some(tab => tab.id === focus.tabId)) return;
    setSettingsOpen(false);
    focusWorkbenchTab(focus.tabId);
  }, [browser.state.focusRequest, browser.tabs, focusWorkbenchTab]);
  // 点输入框上方的元素批注卡片：展开面板并切到对应的浏览器标签页，页面里的标记随后闪烁。
  const replyFocus = useReplyFocus();
  const replyFocusNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!replyFocus || replyFocusNonce.current === replyFocus.nonce) return;
    replyFocusNonce.current = replyFocus.nonce;
    if (!browser.allTabs.some(tab => tab.id === replyFocus.tabId)) return;
    setSettingsOpen(false);
    focusWorkbenchTab(replyFocus.tabId);
    browser.select(replyFocus.tabId);
  }, [replyFocus, browser.allTabs, browser.select, focusWorkbenchTab]);
  // Terminal sessions are live processes, not restorable tab descriptors.
  const [terminalTabState, setTerminalTabState] = useState<{ id: string; sessionId: string; label: string }[]>([]);
  const { raceEnabled } = preferences;
  const raceState = useRaces(raceEnabled);
  const conflicts = useConflicts();
  const [dismissedConflictTurns, setDismissedConflictTurns] = useState(() => new Map<string, number>());
  const [conflictsOpen, setConflictsOpen] = useState(false);
  useEffect(() => { if (!raceEnabled) setRaceTabOpen(false); }, [raceEnabled, setRaceTabOpen]);
  const lastKnownWorkspace = useRef("");
  const tabSeq = useRef(0);
  const lastOpenedPlanFocusNonce = useRef<number | null>(null);
  const [onboardingComplete, setOnboardingComplete] = useState(readOnboardingComplete);
  const [onboardingScreen, setOnboardingScreen] = useState(readOnboardingScreen);
  const [introReplay, setIntroReplay] = useState(false);
  const [whatsNew, setWhatsNew] = useState<ReleaseNotes | null>(null);
  // 刚走完引导的这一次不再弹「新到港」：引导里已经看过了。
  const skipWhatsNew = useRef(false);
  const platform = window.vela?.platform ?? "darwin";
  const shortcutOverrides = useShortcutOverrides();
  const shortcutRecording = useShortcutRecording();
  const shortcutBindings = useMemo(() => resolveBindings(shortcutOverrides, platform), [shortcutOverrides, platform]);
  const shortcutBindingsRef = useRef(shortcutBindings);
  shortcutBindingsRef.current = shortcutBindings;
  // 应用菜单的加速键跟随用户设置;录入新快捷键时全部停用,免得组合键被直接执行。
  useEffect(() => {
    window.vela?.setShortcuts(shortcutRecording ? {} : acceleratorMap(shortcutBindings, platform));
  }, [shortcutBindings, shortcutRecording, platform]);
  const toggleLeft = useCallback(() => setLeftCollapsed(value => !value), [setLeftCollapsed]);
  const showLeft = useCallback(() => setLeftCollapsed(false), [setLeftCollapsed]);
  const resumeGoal = useCallback(() => { void session.resumeGoal(); }, [session.resumeGoal]);
  const replyQuestion = useCallback((id: string, answer: string | null) => session.replyQuestion(id, answer), [session.replyQuestion]);
  const branchTurn = useCallback((index: number) => { void session.branch(index); }, [session.branch]);
  const dispatchPlanDocument = useCallback((action: PlanDocumentAction) => {
    setPlanDocument(current => planDocumentReducer(current, action));
  }, [setPlanDocument]);

  const restoredAgents = useMemo(() => indexAgentHistory(session.agentHistory), [session.agentHistory]);
  const allAgents = useMemo(
    () => mergeAgentRoster(session.agents, restoredAgents),
    [session.agents, restoredAgents],
  );

  const openPlan = useCallback((planId: string) => {
    dispatchPlanDocument({ type: "open", planId });
    focusWorkbenchTab(scopedTabId("plan", conversationKey));
  }, [conversationKey, dispatchPlanDocument, focusWorkbenchTab]);

  const closePlan = useCallback(() => dispatchPlanDocument({ type: "close" }), [dispatchPlanDocument]);
  const selectPlanRevision = useCallback(
    (planId: string) => dispatchPlanDocument({ type: "select", planId }),
    [dispatchPlanDocument],
  );

  const openAgentDirectory = useCallback(() => {
    setDirectoryOpen(true);
    focusWorkbenchTab(directoryTabId);
  }, [conversationKey, directoryTabId, focusWorkbenchTab]);

  const openAgentPane = useCallback((agentId: string) => {
    setOpenedAgents(current => current.includes(agentId) ? current : [...current, agentId]);
    focusWorkbenchTab(scopedTabId("agent", conversationKey, agentId));
  }, [conversationKey, focusWorkbenchTab]);

  const openChanges = useCallback((path?: string) => {
    setChangesOpen(true);
    setDiffRequests(current => ({ ...current, [workspaceKey]: { initialPath: path ?? null, requestKey: (current[workspaceKey]?.requestKey ?? 0) + 1 } }));
    focusWorkbenchTab(scopedTabId("changes", workspaceKey));
  }, [workspaceKey, focusWorkbenchTab]);

  const onReviewTurn = useCallback((request: TurnReviewRequest) => {
    showTurnReview(request);
    setReviewTargets(current => { const next = { ...current }; delete next[turnReviewTabId]; return next; });
    focusWorkbenchTab(turnReviewTabId);
  }, [showTurnReview, turnReviewTabId, focusWorkbenchTab]);
  const onOpenAcceptance = useCallback((request: AcceptanceRequest) => {
    showAcceptance(request);
    focusWorkbenchTab(acceptanceTabId);
  }, [showAcceptance, acceptanceTabId, focusWorkbenchTab]);
  const onAcceptanceDiff = useCallback((request: AcceptanceRequest, path: string, diffToolId?: string) => {
    if (!request.changes?.files.some(file => file.path === path)) return;
    showTurnReview({ turnId: `acceptance:${request.turnId}`, changes: request.changes });
    setReviewTargets(current => ({ ...current, [turnReviewTabId]: { path, diffToolId, requestKey: (current[turnReviewTabId]?.requestKey ?? 0) + 1 } }));
    focusWorkbenchTab(turnReviewTabId);
  }, [showTurnReview, turnReviewTabId, focusWorkbenchTab]);

  const onOpenFile = useCallback((file: PreviewFileDescriptor, replacedId?: string) => {
    updateFileTabs(workspaceKey, files => {
      if (files.some(item => item.id === file.id)) return files;
      return replacedId && files.some(item => item.id === replacedId)
        ? files.map(item => item.id === replacedId ? file : item)
        : [...files, file];
    });
    const id = fileTabId(workspaceKey, file.id);
    const newFile = !(fileTabsByWorkspace[workspaceKey] ?? []).some(item => item.id === file.id);
    const from = replacedId ? fileTabId(workspaceKey, replacedId)
      : newFile && filesTabOpen && activeWorkbenchTabId === filesTabId ? filesTabId : null;
    if (from) {
      if (from === filesTabId) setFilesTabOpen(false);
      setFileTabReplacement({ from, to: id });
    }
    setTabOrder((current) => current.includes(id) ? current
      : from && current.includes(from) ? current.map(item => item === from ? id : item) : [...current, id]);
    focusWorkbenchTab(id);
  }, [workspaceKey, updateFileTabs, fileTabsByWorkspace, filesTabOpen, activeWorkbenchTabId, focusWorkbenchTab]);

  const onCloseFileTab = useCallback((fileId: string) => {
    const id = fileTabId(workspaceKey, fileId);
    updateFileTabs(workspaceKey, files => files.filter(file => file.id !== fileId));
    setActiveWorkbenchTabId((current) => current === id ? null : current);
  }, [workspaceKey, updateFileTabs, setActiveWorkbenchTabId]);

  const onCloseAllFileTabs = useCallback((fileIds: string[]) => {
    const ids = new Set(fileIds);
    updateFileTabs(workspaceKey, files => files.filter(file => !ids.has(file.id)));
    setActiveWorkbenchTabId((current) => {
      if (!current) return current;
      return fileIds.some((fileId) => current === fileTabId(workspaceKey, fileId)) ? null : current;
    });
  }, [workspaceKey, updateFileTabs, setActiveWorkbenchTabId]);

  /** 新建起始标签页;⌘T 和标签栏的 + 都走这里。 */
  const openStartTab = useCallback(() => {
    const id = `start:${crypto.randomUUID()}`;
    setStartTabState((current) => current.some((tab) => tab.id === id) ? current : [...current, { id }]);
    focusWorkbenchTab(id);
  }, [focusWorkbenchTab]);

  const openTerminalTab = useCallback(() => {
    tabSeq.current += 1;
    const sessionId = `term-${tabSeq.current}`;
    const id = `terminal:${sessionId}`;
    setTerminalTabState((current) => [
      ...current,
      { id, sessionId, label: trf("终端 {0}", "Terminal {0}", current.length + 1) },
    ]);
    focusWorkbenchTab(id);
  }, [focusWorkbenchTab]);

  /**
   * 打开本项目的侧边聊天标签（没有就新建），停在聊天列表。对话里选中的文字送进来时，
   * 正在某段聊天里就加进那段聊天，否则新开一段。
   */
  const openSideChatTab = useCallback((quote?: string, draft?: string) => {
    const id = workspaceTabs.sideChat ?? `side-chat:${crypto.randomUUID()}`;
    if (quote) {
      const item = { id: crypto.randomUUID(), quote, ...(draft ? { draft } : {}) };
      setSideChatInbox(current => ({ ...current, [id]: [...(current[id] ?? []), item] }));
    }
    setSideChat(id);
    focusWorkbenchTab(id);
  }, [workspaceTabs.sideChat, setSideChat, focusWorkbenchTab]);
  const consumeSideChatInbox = useCallback((tabId: string, count: number) => {
    setSideChatInbox(current => ({ ...current, [tabId]: current[tabId]?.slice(count) ?? [] }));
  }, []);

  const openFilesTab = useCallback(() => {
    setFilesTabOpen(true);
    focusWorkbenchTab(filesTabId);
  }, [focusWorkbenchTab]);

  // 在赛道对话里工作区会变成赛道的 worktree，所以也要按赛道的 worktree 匹配，面板才不会凭空消失。
  const workspaceRaces = useMemo(() => raceState.races
    .filter(race => race.status !== "discarded" && (race.workspace === workspaceKey || race.lanes.some(lane => lane.worktree === workspaceKey)))
    .sort((left, right) => right.createdAt - left.createdAt), [raceState.races, workspaceKey]);
  const openRaceTab = useCallback(() => {
    setRaceTabOpen(true);
    focusWorkbenchTab(raceTabId);
  }, [focusWorkbenchTab]);
  // 三个 context 的 value 保持引用稳定，避免 App 每次渲染都让所有消费者跟着重渲染。
  const recipeActions = useMemo((): ContextType<typeof RecipeActionsContext> => ({
    conversationId: openingChat === null ? session.activeConversationId : null,
    open: openRecipes,
    useRecipe: recipe => { setRecipeToUse(recipe); openRecipes(); },
    fromMessage: seed => { setRecipeSeed(seed); openRecipes(); },
    createHandoff: (conversationId, options) => setHandoff({ conversationId, ...(options?.factsOnly ? { factsOnly: true } : {}) }),
    distillMemory: (conversationId, options) => setMemoryDistill({ conversationId, ...(options?.upToTurn !== undefined ? { upToTurn: options.upToTurn } : {}) }),
  }), [openingChat, session.activeConversationId, openRecipes]);
  const conflictContext = useMemo((): ConflictContextValue => ({
    state: conflicts.state,
    dismissedTurns: dismissedConflictTurns,
    dismissTurn: (id, turnStartedAt) => setDismissedConflictTurns(current => new Map(current).set(id, turnStartedAt)),
    openOverview: () => setConflictsOpen(true),
    openConversation: openMainConversation,
    moveToWorktree: async conversationId => {
      const api = window.vela?.conflicts;
      if (!api) throw new Error("会话服务不可用");
      const moved = await api.moveToWorktree(conversationId);
      // 主进程已把新对话设为当前；这里同步渲染层状态，并把交接文本填进它的输入框。
      await session.switchTo(moved.conversationId);
      setComposerSeed({ id: crypto.randomUUID(), conversationId: moved.conversationId, text: moved.seed });
    },
  }), [conflicts.state, dismissedConflictTurns, session.switchTo, openMainConversation]);
  const [backgroundPage, setBackgroundPage] = useState<{ scope: string; selection: BackgroundTaskSelection } | null>(null);
  const selectBackgroundTask = useCallback((selection: BackgroundTaskSelection) => {
    setBackgroundPage({ scope: workbenchScope, selection });
  }, [workbenchScope]);
  const showBackgroundTab = useCallback(() => {
    setBackgroundTabOpen(true);
    focusWorkbenchTab(backgroundTabId);
  }, [setBackgroundTabOpen, focusWorkbenchTab]);
  const openBackgroundTab = useCallback(() => {
    setBackgroundPage(current => current && current.selection.view !== "list" ? { ...current, selection: { view: "list", lastRead: current.selection.lastRead } } : current);
    showBackgroundTab();
  }, [showBackgroundTab]);
  const openBackgroundOutput = useCallback((tool: ToolTrace) => {
    selectBackgroundTask({ view: "record", lastRead: tool });
    showBackgroundTab();
  }, [selectBackgroundTask, showBackgroundTab]);
  const raceActions = useMemo(() => raceEnabled ? { started: openRaceTab, open: openRaceTab, count: workspaceRaces.length } : null,
    [raceEnabled, openRaceTab, workspaceRaces.length]);
  const composerSeedContext = useMemo(() => ({ seed: composerSeed, consume: consumeComposerSeed, offer: offerComposerSeed }),
    [composerSeed, consumeComposerSeed, offerComposerSeed]);

  const openBrowserTab = useCallback((url?: string) => {
    const id = `browser:${crypto.randomUUID()}`;
    pendingBrowserTab.current = id;
    void browser.open(id, url).catch((error: unknown) => {
      if (pendingBrowserTab.current === id) pendingBrowserTab.current = null;
      setActiveWorkbenchTabId(current => current === id ? null : current);
      log.error("could not open browser tab", error);
    });
    focusWorkbenchTab(id);
  }, [browser.open, focusWorkbenchTab]);

  const openConversationLink = useCallback((url: string) =>
    routeConversationLink(url, preferences.conversationLinkTarget, openBrowserTab),
  [preferences.conversationLinkTarget, openBrowserTab]);

  /** 起始页选好入口后关闭起始标签,换成对应内容。 */
  const handleStartAction = useCallback((tab: WorkbenchTab, action: StartTabAction) => {
    if (isConversationDetail(action)) {
      if (!preferences.conversationWorkbenchTabs || !conversationKey || isEmptyConversationView(action, conversationEmpty)) return;
      const existing = detailTabs.find(item => item.view === action);
      if (!existing) setDetailTabs(current => [...current, { id: tab.id, view: action }]);
      setStartTabState(current => current.filter(item => item.id !== tab.id));
      focusWorkbenchTab(existing?.id ?? tab.id);
      return;
    }
    if (action === "chat") {
      const api = window.vela;
      if (!api || chatRequests.current.has(tab.id)) return;
      chatRequests.current.add(tab.id);
      setPendingChatTabs(current => [...current, tab.id]);
      void api.createConversation(workspaceKey || undefined, { activate: false }).then(next => {
        const id = next.activeConversationId;
        if (!id) throw new Error(tr("新建对话失败", "Failed to create chat"));
        // 请求完成前关闭入口或切换目录时，不再把标签带回前台。
        if (cancelledChatTabs.current.has(tab.id) || chatWorkspaceRef.current !== workspaceKey || !startTabsRef.current.some(item => item.id === tab.id)) return;
        setChatTabState(current => [...current, { id: tab.id, conversationId: id }]);
        setStartTabState(current => current.filter(item => item.id !== tab.id));
      }).catch((error: unknown) => {
        if (!cancelledChatTabs.current.has(tab.id) && chatWorkspaceRef.current === workspaceKey)
          showToast(error instanceof Error ? error.message : tr("新建对话失败", "Failed to create chat"), { kind: "error" });
      }).finally(() => {
        chatRequests.current.delete(tab.id);
        cancelledChatTabs.current.delete(tab.id);
        setPendingChatTabs(current => current.filter(id => id !== tab.id));
      });
      return;
    }
    setStartTabState((current) => current.filter((candidate) => candidate.id !== tab.id));
    if (action === "changes") openChanges();
    else if (action === "side-chat") openSideChatTab();
    else if (action === "terminal") openTerminalTab();
    else if (action === "background") openBackgroundTab();
    else if (action === "agent-directory") openAgentDirectory();
    else openFilesTab();
  }, [openChanges, openSideChatTab, openTerminalTab, openFilesTab, openBackgroundTab, openAgentDirectory, workspaceKey, preferences.conversationWorkbenchTabs, conversationKey, conversationEmpty, detailTabs, focusWorkbenchTab]);

  const handleStartBrowse = useCallback((tab: WorkbenchTab, url: string) => {
    setStartTabState((current) => current.filter((candidate) => candidate.id !== tab.id));
    openBrowserTab(url);
  }, [openBrowserTab]);

  const fileTabs = useMemo<WorkbenchTab[]>(() => (fileTabsByWorkspace[workspaceKey] ?? []).map((file) => ({
    id: fileTabId(workspaceKey, file.id),
    kind: "file",
    label: file.name,
    title: file.path,
    path: file.id,
  })), [fileTabsByWorkspace, workspaceKey]);
  const changesState = diffRequests[workspaceKey];
  const changeTab = useMemo<WorkbenchTab | null>(() => workspaceTabs.changes
    ? { id: scopedTabId("changes", workspaceKey), kind: "changes", label: tr("变更", "Changes") }
    : null, [workspaceTabs.changes, workspaceKey]);
  const planTab = useMemo<WorkbenchTab | null>(() => planDocument.activePlanId
    ? { id: scopedTabId("plan", conversationKey), kind: "plan", label: tr("计划", "Plan") }
    : null, [planDocument.activePlanId, conversationKey]);
  const reviewTab = useMemo<WorkbenchTab | null>(() => turnReview
    ? { id: turnReviewTabId, kind: "turn-review", label: tr("变更审查", "Change review"), review: turnReview, target: reviewTargets[turnReviewTabId] }
    : null, [turnReview, turnReviewTabId, reviewTargets, preferences.locale]);
  const acceptanceTab = useMemo<WorkbenchTab | null>(() => acceptance
    ? { id: acceptanceTabId, kind: "acceptance", label: tr("验收", "Acceptance"), acceptance }
    : null, [acceptance, acceptanceTabId, preferences.locale]);
  const agentTabs = useMemo<WorkbenchTab[]>(() => {
    const openedAgentIds = new Set(conversationTabs.agents);
    return allAgents.filter((agent) => openedAgentIds.has(agent.id)).map((agent) => ({
      id: scopedTabId("agent", conversationKey, agent.id),
      kind: "agent",
      label: agent.name,
      title: agent.name,
      agent,
    }));
  }, [allAgents, conversationTabs.agents, conversationKey]);
  const terminalTabs = useMemo<WorkbenchTab[]>(() => terminalTabState.map((tab) => ({
    id: tab.id,
    kind: "terminal",
    label: tab.label,
    sessionId: tab.sessionId,
  })), [terminalTabState]);
  const filesTab = useMemo<WorkbenchTab | null>(() => filesTabOpen
    ? { id: filesTabId, kind: "files", label: tr("文件", "Files") }
    : null, [filesTabOpen]);
  const backgroundTab = useMemo<WorkbenchTab | null>(() => backgroundTabOpen
    ? { id: backgroundTabId, kind: "background", label: tr("后台任务", "Background tasks"), selection: backgroundPage?.scope === workbenchScope ? backgroundPage.selection : undefined }
    : null, [backgroundTabOpen, backgroundPage, workbenchScope, preferences.locale]);
  const raceTab = useMemo<WorkbenchTab | null>(() => raceEnabled && raceTabOpen
    ? { id: raceTabId, kind: "race", label: tr("赛马", "Race") }
    : null, [raceEnabled, raceTabOpen, preferences.locale]);
  const startTabItems = useMemo<WorkbenchTab[]>(() => startTabState.map((tab) => ({
    id: tab.id,
    kind: "start",
    label: tr("新标签页", "New tab"),
  })), [startTabState]);
  const chatTabs = useMemo<WorkbenchTab[]>(() => chatTabState.map(tab => ({
    ...tab,
    kind: "chat",
    label: session.conversations.find(item => item.id === tab.conversationId)?.title ? displayConversationTitle(session.conversations.find(item => item.id === tab.conversationId)?.title) : tr("聊天", "Chat"),
  })), [chatTabState, session.conversations, preferences.locale]);
  const sideChatTabs = useMemo<WorkbenchTab[]>(() => workspaceTabs.sideChat
    ? [{ id: workspaceTabs.sideChat, kind: "side-chat", label: tr("侧边聊天", "Side chat") }] : [], [workspaceTabs.sideChat, preferences.locale]);
  const conversationDetailTabs = useMemo<WorkbenchTab[]>(() => preferences.conversationWorkbenchTabs
    ? detailTabs.filter(tab => !isEmptyConversationView(tab.view, conversationEmpty))
      .map(tab => ({ id: tab.id, kind: "conversation-detail", view: tab.view, label: conversationDetails[tab.view].label() }))
    : [], [detailTabs, conversationKey, conversationEmpty, preferences.conversationWorkbenchTabs, preferences.locale]);
  const unorderedTabs = useMemo<WorkbenchTab[]>(() => [
    ...fileTabs,
    ...(planTab ? [planTab] : []),
    ...(changeTab ? [changeTab] : []),
    ...(reviewTab ? [reviewTab] : []),
    ...(acceptanceTab ? [acceptanceTab] : []),
    ...(raceTab ? [raceTab] : []),
    ...(backgroundTab ? [backgroundTab] : []),
    ...(conversationTabs.directory ? [{ id: directoryTabId, kind: "agent-directory" as const, label: tr("子代理目录", "Subagent directory") }] : []),
    ...agentTabs,
    ...(filesTab ? [filesTab] : []),
    ...terminalTabs,
    ...chatTabs,
    ...conversationDetailTabs,
    ...microAppTabs,
    ...sideChatTabs,
    ...browser.tabs.map((tab): WorkbenchTab => ({ ...tab, kind: "browser", label: tr("浏览器", "Browser") })),
    ...startTabItems,
  ], [fileTabs, planTab, changeTab, reviewTab, acceptanceTab, raceTab, backgroundTab, agentTabs, conversationTabs.directory, conversationKey, directoryTabId, preferences.locale, filesTab, terminalTabs, chatTabs, conversationDetailTabs, microAppTabs, sideChatTabs, browser.tabs, startTabItems]);
  const workbenchTabs = useMemo(() => {
    const tabIdSet = new Set(unorderedTabs.map((tab) => tab.id));
    return [
      ...tabOrder.filter((id) => tabIdSet.has(id)).map((id) => unorderedTabs.find((tab) => tab.id === id)!),
      ...unorderedTabs.filter((tab) => !tabOrder.includes(tab.id)),
    ];
  }, [tabOrder, unorderedTabs]);
  const activeWorkbenchTab = workbenchTabs.find((tab) => tab.id === activeWorkbenchTabId) ?? null;
  const toggleWorkbench = useCallback(() => {
    if (workbenchTabs.length === 0) {
      setWorkbenchCollapsed(false);
      openStartTab();
      return;
    }
    setWorkbenchCollapsed(value => !value);
  }, [workbenchTabs.length, openStartTab]);

  // The workspace, browser host and transcript arrive independently. Their initial empty
  // projections aren't tab closes; don't use them to prune a restored order, pane or selection.
  const workbenchReady = !!session.state && !!project.workspace && browser.ready && !(conversationEmpty &&
    (detailTabs.length > 0 || conversationTabs.agents.length > 0) && (session.state.context.messageCount ?? 0) > 0);
  useEffect(() => {
    if (!workbenchReady) return;
    const liveIds = new Set(unorderedTabs.map((tab) => tab.id));
    setTabOrder((current) => {
      const retained = current.filter((id) => liveIds.has(id));
      const next = [
        ...retained,
        ...unorderedTabs.filter((tab) => !retained.includes(tab.id)).map((tab) => tab.id),
      ];
      // 依赖恒定时返回原引用,避免 effect 里 setState 造成渲染死循环。
      const unchanged =
        next.length === current.length && next.every((id, index) => current[index] === id);
      return unchanged ? current : next;
    });
  }, [unorderedTabs, setTabOrder, workbenchReady]);

  useEffect(() => {
    const changedConversation = previousBrowserConversation.current !== session.activeConversationId;
    previousBrowserConversation.current = session.activeConversationId;
    if (changedConversation) pendingBrowserTab.current = null;
    const selected = browser.state.selected[conversationKey];
    if (selected && browser.tabs.some(tab => tab.id === selected) &&
      (!activeWorkbenchTabId || (!changedConversation && activeWorkbenchTab?.kind === "browser")) && !pendingBrowserTab.current) {
      setActiveWorkbenchTabId(selected);
    }
  }, [session.activeConversationId, conversationKey, browser.state.selected, browser.tabs, activeWorkbenchTab?.kind]);

  useEffect(() => {
    if (!workbenchReady) return;
    if (pendingBrowserTab.current) {
      if (!workbenchTabs.some(tab => tab.id === pendingBrowserTab.current)) return;
      pendingBrowserTab.current = null;
    }
    if (activeWorkbenchTabId && workbenchTabs.some(tab => tab.id === activeWorkbenchTabId)) {
      lastLiveTab.current = activeWorkbenchTabId;
      return;
    }
    // A newly visited conversation can share workspace tabs with the previous one. Keep
    // that selection if still available, but never let it override this scope's saved tab.
    const fallback = [browser.state.selected[conversationKey], lastLiveTab.current].find(id => workbenchTabs.some(tab => tab.id === id));
    setActiveWorkbenchTabId(fallback ?? workbenchTabs.at(-1)?.id ?? null);
  }, [activeWorkbenchTabId, workbenchTabs, browser.state.selected, conversationKey, workbenchReady, setActiveWorkbenchTabId]);

  // A workspace switch invalidates the old PTYs. Do not recreate shells from a saved layout.
  useEffect(() => {
    const previous = lastKnownWorkspace.current;
    lastKnownWorkspace.current = workspaceKey;
    if (!previous || previous === workspaceKey) return;
    setTerminalTabState([]);
  }, [workspaceKey]);

  const openAllChanges = useCallback(() => openChanges(), [openChanges]);

  const closeActiveAgent = useCallback(() => {
    if (activeWorkbenchTab?.kind === "agent") {
      setOpenedAgents(current => current.filter(id => id !== activeWorkbenchTab.agent.id));
      setActiveWorkbenchTabId(null);
    }
  }, [activeWorkbenchTab, setOpenedAgents, setActiveWorkbenchTabId]);

  const closeWorkbenchTab = useCallback((tab: WorkbenchTab) => {
    const index = workbenchTabs.findIndex((candidate) => candidate.id === tab.id);
    const neighbor = workbenchTabs[index + 1] ?? workbenchTabs[index - 1] ?? null;
    setActiveWorkbenchTabId((current) => current === tab.id ? neighbor?.id ?? null : current);
    setTabOrder((current) => current.filter((id) => id !== tab.id));
    if (tab.kind === "plan") {
      dispatchPlanDocument({ type: "close" });
    } else if (tab.kind === "changes") {
      setChangesOpen(false);
    } else if (tab.kind === "acceptance") {
      dismissAcceptance();
    } else if (tab.kind === "race") {
      setRaceTabOpen(false);
    } else if (tab.kind === "background") {
      setBackgroundPage(null);
      setBackgroundTabOpen(false);
    } else if (tab.kind === "turn-review") {
      dismissTurnReview();
    } else if (tab.kind === "agent-directory") {
      setDirectoryOpen(false);
    } else if (tab.kind === "agent") {
      setOpenedAgents(current => current.filter(id => id !== tab.agent.id));
    } else if (tab.kind === "terminal") {
      setTerminalTabState((current) => current.filter((candidate) => candidate.id !== tab.id));
    } else if (tab.kind === "conversation-detail") {
      setDetailTabs(current => current.filter(item => item.id !== tab.id));
    } else if (tab.kind === "chat") {
      setChatTabState(current => current.filter(candidate => candidate.id !== tab.id));
    } else if (tab.kind === "micro-app") {
      microAppWorkbench.close(tab.id);
    } else if (tab.kind === "side-chat") {
      setSideChat(null);
      setSideChatInbox(current => { const next = { ...current }; delete next[tab.id]; return next; });
    } else if (tab.kind === "browser") {
      browser.close(tab.id);
    } else if (tab.kind === "files") {
      setFilesTabOpen(false);
    } else if (tab.kind === "start") {
      setStartTabState((current) => current.filter((candidate) => candidate.id !== tab.id));
    }
  }, [workbenchTabs, dispatchPlanDocument, workspaceKey, changesState, conversationKey, dismissTurnReview, dismissAcceptance, browser.close, microAppWorkbench]);

  const workbenchOpen = workbenchTabs.length > 0;
  const workbenchVisible = workbenchOpen && !workbenchCollapsed;
  const fullscreen = workbenchView !== "split" && workbenchVisible && !pageOpen && overviewWorkspace === null;
  const splitControls = borderlessInterface && !fullscreen && (workbenchVisible || contextSidebarOpen);
  const chatsVisible = onboardingComplete && !pageOpen && overviewWorkspace === null;
  // Restore the normal chat before paint; the retained fullscreen panel uncovers it.
  const revealingCards = infoCards && workbenchExit === "fullscreen-panel";
  const floatingChat = fullscreen && workbenchView === "panel" && !revealingCards;
  // Hide an empty/folded panel without writing a synthetic exit-fullscreen action.
  useEffect(() => {
    if (!workbenchReady || !workbenchOpen) return;
    defaultFullscreen.current = storedView !== "split";
    if (presentation.view === null && openingChat === null) setWorkbenchView(storedView);
  }, [workbenchReady, workbenchOpen, storedView, presentation.view, openingChat, setWorkbenchView]);
  const previousWorkbenchOpen = useRef(false);
  useEffect(() => {
    // Only the opening edge folds the card; a manual expansion stays open.
    // The info cards sit over the chat column beside the workbench, so they stay up.
    const open = floatingInfo && preferences.infoLayout !== "cards" && workbenchOpen;
    if (open && !previousWorkbenchOpen.current) setEnvironmentCollapsed(true);
    previousWorkbenchOpen.current = open;
  }, [floatingInfo, preferences.infoLayout, workbenchOpen]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!onboardingComplete || isShortcutRecording()) return;
      if (document.querySelector(".rename-conversation-dialog[open], .conversation-search-dialog[open]")) return;
      if (event.key === "Escape") {
        // 对话框和输入框各自处理 Esc,只有停在设置页本身时才关闭设置。
        if (event.isComposing || document.querySelector(".sheet-presence")) return;
        if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select")) return;
        setSettingsOpen(false);
        return;
      }
      if (event.isComposing) return;
      // 所有快捷键(含自定义)统一走菜单动作的处理函数;输入框里不带 ⌘/Ctrl 的组合(如 Alt+←)留给文本编辑。
      const inField = event.target instanceof HTMLElement && Boolean(event.target.closest("input, textarea, select, [contenteditable='true']"));
      const action = actionForEvent(event, shortcutBindingsRef.current, platform, inField);
      if (!action) return;
      event.preventDefault();
      // 按住快捷键不能连续归档。
      if (event.repeat && action === "archive-chat") return;
      menuActionHandler.current(action);
    };
    // 鼠标侧键（第 4/5 键）同样前进/后退。
    const onMouseUp = (event: MouseEvent) => {
      if (!onboardingComplete || (event.button !== 3 && event.button !== 4)) return;
      event.preventDefault();
      navActions.current[event.button === 3 ? "back" : "forward"]();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [onboardingComplete, platform]);

  useEffect(() => {
    // <proposed_plan> 开始生成时自动打开 Plan Document，正文实时填入。
    if (!session.planFocus || lastOpenedPlanFocusNonce.current === session.planFocus.nonce) return;
    lastOpenedPlanFocusNonce.current = session.planFocus.nonce;
    openPlan(session.planFocus.planId);
  }, [session.planFocus, openPlan]);

  useEffect(() => {
    const vela = window.vela;
    if (!vela) return;
    // 应用菜单的动作经主进程转发到这里,行为与侧边栏、图标栏的按钮一致;处理函数在渲染末尾更新。
    return vela.onMenuAction((action) => {
      if (onboardingComplete) menuActionHandler.current(action);
    });
  }, [onboardingComplete]);

  useEffect(() => {
    window.vela?.setLocale(preferences.locale);
  }, [preferences.locale]);

  useEffect(() => {
    window.vela?.setAppearance(preferences.appearance);
  }, [preferences.appearance]);

  // 更新后第一次打开：安装版读取包内的发布说明，没看过这个版本就盖一张「新到港」。
  useEffect(() => {
    if (!onboardingComplete || skipWhatsNew.current) return;
    const api = window.vela?.releaseNotes;
    if (!api) return;
    let active = true;
    void api.shouldAnnounce().then(async (announce) => {
      if (!announce || !active) return;
      const notes = await api.get(preferences.locale);
      if (active && notes && readWhatsNewSeen() !== notes.version && !skipWhatsNew.current) setWhatsNew(notes);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [onboardingComplete]);

  const openPrInbox = () => leaveRecipes(() => { setSettingsOpen(false); setWorkspaceTarget(null); setScheduledTasksOpen(false); setAgentInboxOpen(false); setPrInboxOpen(true); });
  const openAgentInbox = () => leaveRecipes(() => { setSettingsOpen(false); setWorkspaceTarget(null); setScheduledTasksOpen(false); setPrInboxOpen(false); setAgentInboxOpen(true); });
  const openScheduledTasks = () => leaveRecipes(() => {
    setSettingsOpen(false); setWorkspaceTarget(null);
    setPrInboxOpen(false); setAgentInboxOpen(false); setScheduledTasksOpen(true);
  });
  const archiveChat = async (id: string) => {
    if (!await session.archive(id)) return;
    showToast(tr("已归档的聊天", "Chat archived"), { icon: "archive", actions: [
      { label: tr("查看", "View"), run: () => leaveRecipes(() => {
        setWorkspaceTarget(null); setPrInboxOpen(false); setAgentInboxOpen(false); setScheduledTasksOpen(false);
        setShowArchived(true); setSettingsOpen(true);
      }) },
      { label: tr("撤销", "Undo"), primary: true, run: () => { void session.unarchive(id); } },
    ] });
  };
  /** Open the chat a search hit belongs to; the chat view scrolls to the message once it has loaded. */
  const openSearchHit = (hit: ConversationSearchHit, query: string) => {
    searchJumpStore.request({ conversationId: hit.conversationId, entryId: hit.entryId, toolCallId: hit.toolCallId, keywords: parseSearchQuery(query) });
    void (async () => {
      const known = session.conversations.find(item => item.id === hit.conversationId);
      // A chat out of the sidebar cannot be read in place, so bring it back first.
      if (known ? known.archivedAt !== null : hit.archived) await session.unarchive(hit.conversationId);
      leaveRecipes(() => {
        setWorkspaceTarget(null); setPrInboxOpen(false); setAgentInboxOpen(false); setScheduledTasksOpen(false); setSettingsOpen(false);
        openMainConversation(hit.conversationId);
      });
      await session.hydrateEntryIds(hit.conversationId);
    })();
  };
  const toggleSettings = () => leaveRecipes(() => { setWorkspaceTarget(null); setPrInboxOpen(false); setAgentInboxOpen(false); setScheduledTasksOpen(false); setSettingsOpen((open) => !open); });
  const goHome = () => leaveRecipes(() => { setWorkspaceTarget(null); setPrInboxOpen(false); setAgentInboxOpen(false); setScheduledTasksOpen(false); setSettingsOpen(false); });
  const showWorkspacePage = (cwd: string, page: WorkspacePage) => {
    const switching = workspaceTarget?.page === "opening";
    if (page === "versionControl" && switching && workspaceTarget.cwd === cwd) return;
    if (page === "versionControl" && (switching || project.workspace?.current !== cwd)) {
      const target: WorkspaceTarget = { cwd, page: "opening" };
      setWorkspaceTarget(target);
      void project.selectRecentWorkspace(cwd).then(ok => {
        if (!ok) setWorkspaceTarget(current => current === target ? { cwd, page: "switchFailed" } : current);
      });
      return;
    }
    setWorkspaceTarget({ cwd, page });
  };
  const openWorkspaceOverview = (cwd: string, page: WorkspacePage = "overview") => leaveRecipes(() => {
    setSettingsOpen(false); setPrInboxOpen(false); setAgentInboxOpen(false); setScheduledTasksOpen(false);
    showWorkspacePage(cwd, page);
  });
  const openWorkspaceVersionControl = (cwd: string) => openWorkspaceOverview(cwd, "versionControl");
  const focusMainChat = () => {
    if (storedView !== "split") setWorkbenchView("chat");
    requestAnimationFrame(() => document.querySelector<HTMLElement>(".main-stage-pane > .main-chat-view")?.focus());
  };
  const pendingConversationInteraction = Boolean(session.question || (project.approval &&
    (!project.approval.conversationId || project.approval.conversationId === session.activeConversationId)));
  // 前进/后退历史：记录「页面 + 主页上的当前对话」；回退时先登记目标，等界面落到目标后再放行记录，避免回退被当成新导航。
  const navEntry: NavEntry = {
    page: navCategory,
    conversationId: navCategory === "home" && overviewWorkspace === null ? session.activeConversationId : null,
    overview: navCategory === "home" ? overviewWorkspace : null,
    versionControl: navCategory === "home" && repositoryOpen,
  };
  const navKey = navEntryKey(navEntry);
  const navEntryRef = useRef(navEntry);
  navEntryRef.current = navEntry;
  const [navHistory] = useState(() => new NavHistory<NavEntry>(navEntryKey));
  const [, bumpNav] = useReducer((count: number) => count + 1, 0);
  const navPending = useRef<{ key: string; timer: number } | null>(null);
  const recordNav = useCallback(() => {
    const entry = navEntryRef.current;
    if (entry.page === "home" && !entry.conversationId && !entry.overview) return;
    if (navHistory.record(entry)) bumpNav();
  }, [navHistory]);
  useEffect(() => {
    if (!onboardingComplete) return;
    const pending = navPending.current;
    if (pending) {
      if (pending.key !== navKey) return;
      window.clearTimeout(pending.timer);
      navPending.current = null;
      bumpNav();
      return;
    }
    recordNav();
  }, [navKey, onboardingComplete, recordNav]);
  const conversationIds = useMemo(() => new Set(session.conversations.map(item => item.id)), [session.conversations]);
  const navEntryValid = useCallback((entry: NavEntry) => (!entry.conversationId || conversationIds.has(entry.conversationId))
    && (!entry.versionControl || preferences.conversationWorkbenchTabs), [conversationIds, preferences.conversationWorkbenchTabs]);
  const showNavEntry = (entry: NavEntry) => {
    const key = navEntryKey(entry);
    if (navPending.current) window.clearTimeout(navPending.current.timer);
    // 目标被拦截（如任务配方有未保存内容）时不会落位：超时后按当前界面重新记录。
    navPending.current = { key, timer: window.setTimeout(() => { navPending.current = null; recordNav(); }, 1500) };
    leaveRecipes(() => {
      setSettingsOpen(entry.page === "settings"); setScheduledTasksOpen(entry.page === "scheduledTasks"); setRecipesOpen(entry.page === "recipes");
      setAgentInboxOpen(entry.page === "agentInbox"); setPrInboxOpen(entry.page === "prInbox");
      if (entry.page === "home" && entry.overview) showWorkspacePage(entry.overview, entry.versionControl ? "versionControl" : "overview");
      else setWorkspaceTarget(null);
      if (entry.page === "home" && !entry.overview && entry.conversationId && entry.conversationId !== session.activeConversationId) openMainConversation(entry.conversationId);
    });
  };
  const goBack = () => { const entry = navHistory.back(navEntryValid); if (entry) showNavEntry(entry); };
  const goForward = () => { const entry = navHistory.forward(navEntryValid); if (entry) showNavEntry(entry); };
  navActions.current = { back: goBack, forward: goForward };
  // 工作台标签只在主页上可见:先离开设置、收件箱等页面再打开。
  const showHomeThen = (action: () => void) => leaveRecipes(() => {
    setSettingsOpen(false); setWorkspaceTarget(null); setPrInboxOpen(false); setAgentInboxOpen(false); setScheduledTasksOpen(false);
    action();
  });
  const cycleWorkbenchTab = (step: 1 | -1) => {
    const count = workbenchTabs.length + Number(fullscreen);
    if (count === 0) return;
    showHomeThen(() => {
      const index = fullscreen && workbenchView === "chat" ? 0
        : workbenchTabs.findIndex(tab => tab.id === activeWorkbenchTabId) + Number(fullscreen);
      const nextIndex = index < 0 ? (step === 1 ? 0 : count - 1) : (index + step + count) % count;
      if (fullscreen && nextIndex === 0) { setWorkbenchView("chat"); return; }
      const next = workbenchTabs[nextIndex - Number(fullscreen)];
      setWorkbenchCollapsed(false);
      if (next.kind === "browser") browser.select(next.id);
      focusWorkbenchTab(next.id);
    });
  };
  // 侧边栏的排序与优先级存在界面存储里,这里按按键时刻的状态读取。
  const sidebarOrder = () => sidebarConversationOrder(
    session.conversations,
    readStoredState("vela.sidebarView", "activity", isSidebarView),
    {
      priorityConversations: readStoredState<Record<string, boolean>>("vela.priorityConversations", {}, isBooleanRecord),
      waitingConversationIds: session.waitingConversationIds,
      workspaceOrder: readStoredState(workspaceOrderKey, [], isWorkspaceOrder),
      workspaceSections: readStoredState(workspaceSectionsKey, defaultWorkspaceSections, isWorkspaceSections),
      pinnedWorkspaces: readStoredState("vela.pinnedWorkspaces", {}, isBooleanRecord),
    },
    tr("新对话", "New chat"),
  );
  const openConversationFromShortcut = (id: string) => showHomeThen(() => openMainConversation(id));
  const switchChatBy = (step: 1 | -1) => {
    const target = adjacentConversation(sidebarOrder(), session.activeConversationId, step);
    if (target) openConversationFromShortcut(target.id);
  };
  const switchToAttentionChat = () => {
    const target = nextAttentionConversation(sidebarOrder(), session.activeConversationId, { waitingConversationIds: session.waitingConversationIds });
    if (target) openConversationFromShortcut(target.id);
  };
  menuActionHandler.current = (action) => {
    switch (action) {
      case "new-chat": openNewChat(); break;
      case "new-tab": showHomeThen(openStartTab); break;
      case "toggle-settings": toggleSettings(); break;
      case "toggle-sidebar": toggleLeft(); break;
      case "toggle-info":
        if (chatsVisible && infoCardsToggleRef.current) infoCardsToggleRef.current.click();
        else toggleInfo();
        break;
      case "go-back": goBack(); break;
      case "go-forward": goForward(); break;
      case "go-home": goHome(); break;
      case "open-scheduled-tasks": openScheduledTasks(); break;
      case "open-recipes": openRecipes(); break;
      case "open-agent-inbox": openAgentInbox(); break;
      case "open-pr-inbox": openPrInbox(); break;
      case "open-terminal": showHomeThen(openTerminalTab); break;
      case "open-files": showHomeThen(openFilesTab); break;
      case "open-browser": showHomeThen(() => openBrowserTab()); break;
      case "open-changes": showHomeThen(() => openChanges()); break;
      case "archive-chat": if (navCategory === "home" && session.activeConversationId) void archiveChat(session.activeConversationId); break;
      case "side-chat": showHomeThen(() => openSideChatTab()); break;
      case "next-tab": cycleWorkbenchTab(1); break;
      case "prev-tab": cycleWorkbenchTab(-1); break;
      case "next-chat": switchChatBy(1); break;
      case "prev-chat": switchChatBy(-1); break;
      case "next-attention-chat": switchToAttentionChat(); break;
    }
  };
  const selectNavCategory = (category: NavCategory) => {
    if (category === navCategory && !(category === "home" && overviewWorkspace !== null)) return;
    switch (category) {
      case "home": goHome(); break;
      case "scheduledTasks": openScheduledTasks(); break;
      case "recipes": openRecipes(); break;
      case "agentInbox": openAgentInbox(); break;
      case "prInbox": openPrInbox(); break;
      case "settings": toggleSettings(); break;
    }
  };

  if (!session.available) {
    return (
      <div className="boot-fallback">
        <p>{tr("Vela 需要在桌面窗口中运行。", "Vela must run in the desktop app.")}</p>
      </div>
    );
  }

  return (
    <LiquidGlassContext.Provider value={preferences.liquidGlassEnabled ? preferences.scheme : null}>
    <RunningSummaryModeContext.Provider value={runningSummaryMode}>
    <ThinkingGroupModeContext.Provider value={preferences.thinkingGroupMode}>
    <ThinkingModelCatalogContext.Provider value={models.catalog?.models ?? []}>
    <CodeThemeContext.Provider value={preferences.codeTheme}>
    <FileIconThemeProvider value={preferences.fileIconTheme} scheme={preferences.scheme}>
      <AppLocaleProvider locale={preferences.locale}>
        <RecipeActionsContext.Provider value={recipeActions}>
        <RaceActionsContext.Provider value={raceActions}>
        <ConflictContext.Provider value={conflictContext}>
        <ComposerSeedContext.Provider value={composerSeedContext}>
        <BrowserPanelLinkContext.Provider value={openBrowserTab}>
        <OpenBackgroundOutputContext.Provider value={openBackgroundOutput}>
        <SideChatLauncherContext.Provider value={openSideChatTab}>
        <div className="app-screens">
          <ButtonTooltip />
          <BrowserViewHost tabs={browser.allTabs} visibleTabIds={visibleWorkbenchTabIds}
            onFocusTab={id => { if (id !== activeWorkbenchTabId) { browser.select(id); setActiveWorkbenchTabId(id); } }}
            activeTabId={browser.tabs.some(tab => tab.id === activeWorkbenchTabId) ? activeWorkbenchTabId : null}
            visible={onboardingComplete && !settingsOpen && !scheduledTasksOpen && !recipesOpen && !prInboxOpen && !agentInboxOpen && overviewWorkspace === null && !workbenchCollapsed} hosted={browser.hosted} command={browser.command} />
          <ScreenPresence present={!onboardingComplete} className="app-screen-onboarding">
            <div className={`vela-window platform-${platform} onboarding-window`}>
              <OnboardingView
                preferences={preferences}
                models={models}
                project={project}
                initialScreen={onboardingScreen}
                onScreenChange={(screen) => {
                  try {
                    uiStorage.setItem(onboardingScreenKey, screen);
                  } catch {
                    // Keep onboarding usable when local storage is unavailable.
                  }
                }}
                onComplete={(options) => {
                  skipWhatsNew.current = true;
                  void window.vela?.releaseNotes?.get(preferences.locale).then((notes) => { if (notes) writeWhatsNewSeen(notes.version); }).catch(() => undefined);
                  setOnboardingComplete(true);
                  setSettingsOpen(Boolean(options?.settingsPage));
                  try {
                    if (options?.settingsPage) uiStorage.setItem(settingsPageKey, JSON.stringify(options.settingsPage));
                    uiStorage.setItem(onboardingCompleteKey, "true");
                    uiStorage.removeItem(onboardingStepKey);
                    uiStorage.removeItem(onboardingScreenKey);
                  } catch {
                    // Completion applies for this run even if storage is unavailable.
                  }
                }}
              />
            </div>
          </ScreenPresence>
          <ScreenPresence present={onboardingComplete} className="app-screen-main">
            <div className={`vela-window platform-${platform}${railMode ? " nav-rail-layout" : ""}${fullscreen || revealingCards ? " workbench-fullscreen" : ""}${railAway ? " rail-away" : ""}${leftCollapsed ? " left-collapsed" : ""}${!contextSidebarOpen ? " right-collapsed" : ""}${floatingInfo ? " layout-floating" : ""}${borderlessInterface ? " borderless-interface" : ""}`}>
              {railMode ? <NavRail active={navCategory} modelProvider={session.state?.session.modelProvider} platform={platform} agentInboxBadge={agentInbox.badge} onSelect={selectNavCategory} /> : null}
              <Sidebar
                prInboxOpen={prInboxOpen}
                onOpenPrInbox={openPrInbox}
                agentInboxOpen={agentInboxOpen}
                agentInboxBadge={agentInbox.badge}
                onOpenAgentInbox={openAgentInbox}
                onOpenRecipes={openRecipes}
                recipesOpen={recipesOpen}
                onOpenScheduledTasks={openScheduledTasks}
                collapsed={leftCollapsed || railAway}
                railMode={railMode}
                resize={resize}
                platform={platform}
                conversations={session.conversations}
                waitingConversationIds={session.waitingConversationIds}
                scheduledTasksOpen={scheduledTasksOpen}
                activeConversationId={scheduledTasksOpen || recipesOpen || prInboxOpen || agentInboxOpen || overviewWorkspace !== null ? null : session.activeConversationId}
                overviewWorkspace={overviewWorkspace}
                onOpenWorkspaceOverview={openWorkspaceOverview}
                onOpenVersionControl={preferences.conversationWorkbenchTabs ? openWorkspaceVersionControl : undefined}
                settingsOpen={settingsOpen}
                settingsLabel={tr("设置", "Settings")}
                onOpenSettings={toggleSettings}
                onNewChat={openNewChat}
                workspaces={project.workspace?.recents}
                onEditWorkspace={setEditingWorkspace}
                onSwitchConversation={(id) => leaveRecipes(() => {
                  setWorkspaceTarget(null); setPrInboxOpen(false); setAgentInboxOpen(false); setScheduledTasksOpen(false); setSettingsOpen(false); openMainConversation(id);
                })}
                onOpenSearchHit={openSearchHit}
                onArchiveConversation={archiveChat}
                onRenameConversation={openRenameConversation}
              />
              <div className="main-stage" ref={borderlessInterface && platform === "darwin" ? materialRef : undefined} data-split-controls={splitControls || undefined}>
                <FilePreviewProvider
                  workspaceKey={workspaceKey}
                  workspaceTabs={fileTabsByWorkspace[workspaceKey]}
                  onOpenFile={onOpenFile}
                  replaceTabId={filePreviewOpenMode === "current-tab" && activeWorkbenchTab?.kind === "file" ? activeWorkbenchTab.path : null}
                  onCloseFileTab={onCloseFileTab}
                  onCloseAllFileTabs={onCloseAllFileTabs}
                >
                  <Presence present={!settingsOpen && !scheduledTasksOpen && !recipesOpen && !prInboxOpen && !agentInboxOpen && overviewWorkspace === null} keepMounted={scheduledTasksOpen || recipesOpen || prInboxOpen || agentInboxOpen || overviewWorkspace !== null} className={`main-stage-pane${fullscreen && workbenchView === "chat" ? " showing-pinned-chat" : ""}${revealingCards ? " revealing-fullscreen-cards" : ""}`}>
                    <MicroAppWorkbenchContext.Provider value={microAppWorkbench}>
                    <PlanDocumentProvider
                      plans={session.state?.session.planRevisions ?? []}
                      draft={session.planDraft}
                      activePlanId={planDocument.activePlanId}
                      selectedRevisionId={planDocument.selectedRevisionId}
                      openPlan={openPlan}
                      closePlan={closePlan}
                      selectRevision={selectPlanRevision}
                    >
                      <AgentWorkspaceProvider
                        agents={allAgents}
                        activeAgentId={activeWorkbenchTab?.kind === "agent" ? activeWorkbenchTab.agent.id : null}
                        openAgent={openAgentPane}
                        closeAgent={closeActiveAgent}
                      >
                        <SessionChatView visible={chatsVisible}
                          onOpenAgentDirectory={openAgentDirectory}
                          messageStore={session.messageStore}
                          openingChat={openingChat}
                          state={mainChatState}
                          showHeaderTitle={!fullscreen || revealingCards}
                          actionsHost={fullscreen && workbenchView === "chat" ? chatActionsHost : null}
                          sendError={openingChat === null ? session.sendError : null}
                          platform={platform}
                          floatingChat={floatingChat}
                          conversationWorkbenchTabs={preferences.conversationWorkbenchTabs}
                          onOpenWorkspaceOverview={preferences.conversationWorkbenchTabs ? openWorkspaceOverview : undefined}
                          onOpenVersionControl={borderlessInterface && project.hasWorkspaceRepository ? openWorkspaceVersionControl : undefined}
                          onRenameConversation={openRenameConversation}
                          rightCollapsed={floatingInfo ? environmentCollapsed : rightCollapsed}
                          onToggleRight={toggleInfo}
                          floatingInfo={floatingInfo && !floatingChat}
                          infoCards={infoCards}
                          infoCardsToggleRef={infoCardsToggleRef}
                          workbenchPhase={workbenchExit && !revealingCards ? "closing" : workbenchVisible && !fullscreen ? "open" : undefined}
                          onResumeGoal={resumeGoal}
                          environmentCollapsed={environmentCollapsed}
                          changesActive={activeWorkbenchTab?.kind === "changes"}
                          project={project}
                          toolDisplay={preferences.toolDisplay}
                          toolFold={preferences.toolFold}
                          runView={preferences.runView}
                          showChangeSummary={preferences.showChangeSummary}
                          toolProcessDetails={preferences.toolProcessDetails}
                          summaryEnabled={preferences.thinkingSummary}
                          summaryStyle={preferences.thinkingSummaryStyle}
                          summaryModel={preferences.thinkingSummaryModel}
                          predictionEnabled={preferences.inputPrediction}
                          recommendedActionsEnabled={preferences.recommendedActions}
                          predictionModel={preferences.inputPredictionModel}
                          locale={preferences.locale}
                          hiddenModels={preferences.hiddenModels}
                          onSend={session.send}
                          onRemoveInstruction={session.removeInstruction}
                          onPromoteInstruction={session.promoteInstruction}
                          onEdit={session.edit}
                          onAbort={session.abort}
                          onMode={session.setMode}
                          models={models}
                          question={session.question}
                          getQuestion={session.getQuestion}
                          onReplyQuestion={replyQuestion}
                          onBranch={branchTurn}
                          onOpenCheckpoints={openCheckpoints}
                          // 右上角 PanelLayoutActions 统一负责展开工作面板(没有标签页时打开起始页),顶栏不再单独放 +。
                          showNewTab={false}
                          onNewTab={openStartTab}
                          onOpenWebLink={openConversationLink}
                          onOpenChanges={openAllChanges}
                          onReviewTurn={onReviewTurn}
                          reviewTurnId={turnReview?.subagent ? undefined : turnReview?.turnId}
                          onRefreshReview={refreshTurnReview}
                          onOpenAcceptance={onOpenAcceptance}
                          planDraft={session.planDraft}
                          backgroundShells={session.backgroundShells}
                          onOpenBackgroundTasks={openBackgroundTab}
                          onOpenPlan={openPlan}
                        />
                      </AgentWorkspaceProvider>
                      <WorkbenchPanel
                        borderless={borderlessInterface}
                        layoutKey={workbenchScope}
                        rememberLayout
                        layoutReady={workbenchReady}
                        fullscreen={fullscreen}
                        showingChat={fullscreen && workbenchView === "chat"}
                        pinnedChatTitle={displayConversationTitle(mainChatState?.session.title)}
                        chatActionsRef={setChatActionsHost}
                        onRenamePinnedChat={mainChatState?.activeConversationId ? () => openRenameConversation(mainChatState.activeConversationId!) : undefined}
                        onShowChat={() => setWorkbenchView("chat")}
                        onToggleFullscreen={() => withViewTransition("workbench-layout", () => setWorkbenchView(fullscreen ? "split" : "panel"))}
                        splitEnabled={preferences.workbenchSplit}
                        onVisibleTabsChange={setVisibleWorkbenchTabIds}
                        onExitChange={setWorkbenchExit}
                        browserOperating={browser.state.operating.includes(conversationKey)}
                        tabs={workbenchTabs}
                        onTabOrderChange={setTabOrder}
                        tabReplacement={fileTabReplacement}
                        collapsed={workbenchCollapsed}
                        activeTabId={activeWorkbenchTabId}
                        contextOpen={contextSidebarOpen}
                        leftOpen={!leftCollapsed}
                        resize={resize}
                        project={project}
                        busy={session.state?.session.status !== "ready"}
                        streaming={session.state?.session.status === "streaming"}
                        execution={session.state?.session.executionPlan ?? null}
                        onRevise={() => void session.setMode("plan")}
                        onExecutePlan={(strategy) => void session.executePlan(strategy)}
                        initialDiffPath={changesState?.initialPath ?? null}
                        initialDiffPathRequestKey={changesState?.requestKey ?? 0}
                        onAcceptanceDiff={onAcceptanceDiff}
                        races={workspaceRaces}
                        backgroundShells={session.backgroundShells}
                        onBackgroundSelect={selectBackgroundTask}
                        onOpenConversation={openMainConversation}
                        onOpenAcceptance={onOpenAcceptance}
                        agents={allAgents}
                        messageStore={session.messageStore}
                        conversationId={session.activeConversationId}
                        toolDisplay={preferences.toolDisplay}
                        toolFold={preferences.toolFold}
                        showChangeSummary={preferences.showChangeSummary}
                        onReviewTurn={onReviewTurn}
                        onRefreshReview={refreshTurnReview}
                        ensureAgentMessages={session.ensureAgentMessages}
                        onControlAgent={session.controlAgent}
                        onSendAgentMessage={session.sendAgentMessage}
                        onOpenAgent={openAgentPane}
                        onOpenAgentDirectory={openAgentDirectory}
                        onNewTab={openStartTab}
                        onStartAction={handleStartAction}
                        onStartBrowse={handleStartBrowse}
                        pendingStartTabIds={pendingChatTabs}
                        conversationWorkbenchTabs={preferences.conversationWorkbenchTabs && !!conversationKey}
                        emptyConversation={conversationEmpty}
                        renderConversationDetail={view => <ConversationDetailView view={view} state={session.state} agents={allAgents} messageStore={session.messageStore}
                          providers={models.catalog?.providers ?? []} onAbort={session.abort}
                          pendingInteraction={pendingConversationInteraction} onConversation={focusMainChat} />}
                        renderChat={(tab, visible) => <WorkbenchChatView key={tab.conversationId} visible={chatsVisible && visible}
                          conversationId={tab.conversationId} preferences={preferences} project={project}
                          onRenameConversation={openRenameConversation}
                          onNewTab={openStartTab} onShowDiff={openChanges} onOpenWebLink={openConversationLink} />}
                        renderSideChat={(tab, visible) => {
                          return <SideChatPanel key={tab.id}
                          workspace={workspaceKey} visible={visible} inbox={sideChatInbox[tab.id] ?? []}
                          onInboxConsumed={count => consumeSideChatInbox(tab.id, count)}
                          conversationId={session.activeConversationId} locale={preferences.locale}
                          models={models} hiddenModels={preferences.hiddenModels}
                          defaultChoice={session.state?.session.modelProvider && session.state.session.modelId
                            ? { provider: session.state.session.modelProvider, id: session.state.session.modelId, thinkingLevel: session.state.session.thinkingLevel }
                            : null} />;
                        }}
                        gitAvailable={Boolean(project.git?.repo)}
                        onActivateTab={(tab) => {
                          if (tab.kind === "browser") browser.select(tab.id);
                          focusWorkbenchTab(tab.id);
                        }}
                        onCloseTab={closeWorkbenchTab}
                        onTabCloseRequested={tab => { if (chatRequests.current.has(tab.id)) cancelledChatTabs.current.add(tab.id); }}
                      />
                      {!floatingInfo ? <ContextPanel
                        collapsed={rightCollapsed || conversationEmpty}
                        leftOpen={!leftCollapsed}
                        resize={resize}
                        state={session.state}
                        planDraft={session.planDraft}
                        project={project}
                        onOpenPlan={openPlan}
                        onResumeGoal={resumeGoal}
                        changesActive={activeWorkbenchTab?.kind === "changes"}
                        onOpenChanges={openAllChanges}
                      /> : null}
                    </PlanDocumentProvider>
                    </MicroAppWorkbenchContext.Provider>
                    {!fullscreen && <PanelLayoutActions platform={platform} workbenchOpen={workbenchVisible}
                      onToggleWorkbench={toggleWorkbench}
                      contextOpen={contextSidebarOpen} onToggleContext={!floatingInfo && !conversationEmpty ? toggleInfo : undefined} />}
                  </Presence>
                </FilePreviewProvider>
                <Presence present={overviewWorkspace !== null} className="main-stage-pane scheduled-tasks-stage">
                  {lastOverviewWorkspace.current !== null ? <WorkspaceOverviewPage key={lastOverviewWorkspace.current} workspace={lastOverviewWorkspace.current}
                    versionControl={preferences.conversationWorkbenchTabs && overviewWorkspace !== null ? {
                      open: repositoryOpen, switchFailed: workspaceTarget?.page === "switchFailed",
                      onOpen: () => showWorkspacePage(overviewWorkspace, "versionControl"),
                      onBack: () => showWorkspacePage(overviewWorkspace, "overview"),
                      viewProps: { project, session: session.state?.session ?? null, pendingInteraction: pendingConversationInteraction,
                        onOpenConversation: () => { goHome(); focusMainChat(); }, onAbort: session.abort, onOpenFile: project.openFile },
                    } : undefined}
                    conversations={session.conversations} workspaces={project.workspace?.recents ?? []}
                    waitingConversationIds={session.waitingConversationIds}
                    onOpenConversation={id => { setWorkspaceTarget(null); openMainConversation(id); }}
                    onNewChat={openNewChat}
                    onEditWorkspace={setEditingWorkspace} onOpenScheduledTasks={openScheduledTasks} /> : null}
                </Presence>
                <Presence present={prInboxOpen} keepMounted className="main-stage-pane page-stage">
                  <PrInboxPage sidebarResize={pageResize} active={prInboxOpen}
                    onOpenConversation={(id) => { setPrInboxOpen(false); setAgentInboxOpen(false); openMainConversation(id); }} />
                </Presence>
                <Presence present={agentInboxOpen} keepMounted className="main-stage-pane page-stage">
                  <AgentInboxPage sidebarResize={pageResize} active={agentInboxOpen}
                    messageStore={session.messageStore} ensureTranscript={session.ensureTranscript}
                    navigation={agentInboxNav} onNavigationHandled={handleAgentInboxNavigated}
                    catalog={models.catalog} catalogError={models.catalogError}
                    onOpenConversation={(id) => { setAgentInboxOpen(false); openMainConversation(id); }} />
                </Presence>
                <Presence present={recipesOpen} className="main-stage-pane page-stage">
                  <TaskRecipesPage sidebarResize={pageResize} catalog={models.catalog} workspace={project.workspace?.current ?? null}
                    workspaces={[...new Set([...(project.workspace?.recents.map(r => r.path) ?? []), ...session.conversations.filter(c => c.hasWorkspace !== false).map(conversationWorkspace)])]}
                    locale={preferences.locale}
                    seed={recipeSeed} onConsumeSeed={consumeRecipeSeed} selectedRecipe={recipeToUse} onConsumeSelection={consumeRecipeSelection} registerLeaveGuard={registerRecipeLeave}
                    onOpenConversation={id => leaveRecipes(() => { openMainConversation(id); })} />
                </Presence>
                <Presence present={scheduledTasksOpen} className="main-stage-pane page-stage scheduled-tasks-stage">
                  <ScheduledTasksPage
                    sidebarResize={pageResize}
                    catalog={models.catalog}
                    catalogError={models.catalogError}
                    workspace={project.workspace?.current ?? null}
                    workspaces={project.workspace?.recents.map(recent => recent.path) ?? []}
                    onOpenConversation={(id) => {
                      setPrInboxOpen(false); setAgentInboxOpen(false); setScheduledTasksOpen(false);
                      openMainConversation(id);
                    }}
                  />
                </Presence>
                <Presence present={settingsVisible} className="main-stage-pane page-stage settings-stage">
                  <SettingsView
                    agents={allAgents}
                    sidebarResize={pageResize}
                    onShowNavigation={railMode ? showLeft : undefined}
                    onPreviewSound={sounds.preview}
                    preferences={preferences}
                    platform={platform}
                    project={project}
                    models={models}
                    conversations={session.conversations}
                    conversationId={session.activeConversationId}
                    showArchived={showArchived}
                    onArchivedShown={() => setShowArchived(false)}
                    onUnarchiveConversation={(id) => void session.unarchive(id)}
                    onReplayIntro={() => setIntroReplay(true)}
                    onRestartOnboarding={() => {
                      // 开发版：回到引导的第一页（语言），不清除任何已保存的设置。
                      try {
                        uiStorage.removeItem(onboardingCompleteKey);
                        uiStorage.removeItem(onboardingStepKey);
                        uiStorage.setItem(onboardingScreenKey, "language");
                      } catch {
                        // 本次运行仍然生效。
                      }
                      setOnboardingScreen("language");
                      setSettingsOpen(false);
                      setOnboardingComplete(false);
                    }}
                  />
                </Presence>
              </div>
              {/* 放在最后：拖动区按文档顺序合成，no-drag 必须排在侧栏和各顶栏的 drag 之后，按钮才点得动。 */}
              <WindowNavigation platform={platform} sidebarCollapsed={leftCollapsed} onToggleSidebar={toggleLeft}
                canGoBack={navHistory.canGoBack(navEntryValid)} canGoForward={navHistory.canGoForward(navEntryValid)}
                onBack={goBack} onForward={goForward} />
            </div>
          </ScreenPresence>
        </div>
        {checkpoints && checkpoints.conversationId === session.activeConversationId ? <CheckpointTimelineDialog
          key={checkpoints.conversationId}
          conversationId={checkpoints.conversationId}
          initialTurn={checkpoints.turnIndex}
          busy={session.state?.session.status === "streaming"}
          onRestore={session.restoreCheckpoint}
          onFork={forkCheckpoint}
          onClose={() => setCheckpoints(null)}
        /> : null}
        {renamingConversation ? <RenameConversationDialog
          key={renamingConversation.id}
          conversation={renamingConversation}
          onSave={session.rename}
          onClose={() => setRenamingConversation(null)}
        /> : null}
        {editingWorkspace ? <WorkspaceSettingsDialog
          key={editingWorkspace}
          workspace={findWorkspace(project.workspace?.recents, editingWorkspace)
            ?? { path: editingWorkspace, name: folderName(editingWorkspace), lastUsedAt: 0, folders: [] }}
          onSave={project.updateWorkspace}
          onRemove={project.removeRecentWorkspace}
          onPickFolder={project.pickWorkspaceFolder}
          onClose={() => setEditingWorkspace(null)}
        /> : null}
        {handoff ? <HandoffPackDialog
          key={handoff.conversationId}
          conversationId={handoff.conversationId}
          factsOnly={handoff.factsOnly}
          onDistillMemory={session.conversations.find(item => item.id === handoff.conversationId)?.hasWorkspace !== false
            ? () => setMemoryDistill({ conversationId: handoff.conversationId })
            : undefined}
          onConfirm={text => startHandoff(handoff.conversationId, text)}
          onClose={() => setHandoff(null)}
        /> : null}
        {memoryDistill ? <MemoryDistillDialog
          key={`${memoryDistill.conversationId}:${memoryDistill.upToTurn ?? "all"}`}
          conversationId={memoryDistill.conversationId}
          upToTurn={memoryDistill.upToTurn}
          onClose={() => setMemoryDistill(null)}
        /> : null}
        {conflictsOpen ? <ConflictDialog onClose={() => setConflictsOpen(false)} /> : null}
        <ToastHost />
        {onboardingComplete ? <UpdateNotice locale={preferences.locale} /> : null}
        {introReplay ? (
          <div className="ob-replay" role="dialog" aria-modal="true">
            <OnboardingView preferences={preferences} models={models} project={project} mode="intro" onComplete={() => setIntroReplay(false)} />
          </div>
        ) : null}
        {whatsNew && !introReplay ? (
          <WhatsNewCard notes={whatsNew} locale={preferences.locale} onClose={() => { writeWhatsNewSeen(whatsNew.version); setWhatsNew(null); }} />
        ) : null}
        </SideChatLauncherContext.Provider>
        </OpenBackgroundOutputContext.Provider>
        </BrowserPanelLinkContext.Provider>
        </ComposerSeedContext.Provider>
        </ConflictContext.Provider>
        </RaceActionsContext.Provider>
        </RecipeActionsContext.Provider>
      </AppLocaleProvider>
    </FileIconThemeProvider>
    </CodeThemeContext.Provider>
    </ThinkingModelCatalogContext.Provider>
    </ThinkingGroupModeContext.Provider>
    </RunningSummaryModeContext.Provider>
    </LiquidGlassContext.Provider>
  );
}

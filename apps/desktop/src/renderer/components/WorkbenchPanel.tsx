import { isAgentBusy, type AgentControlAction, type AgentInfo, type BackgroundShellItem, type ExecutionPlan, type PlanExecutionContextStrategy, type Race } from "@vela/shared";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import type { ProjectApi } from "../hooks/useProject";
import type { SidebarResize } from "../hooks/useSidebarResize";
import type { ToolDisplay, ToolFold } from "../hooks/usePreferences";
import type { MessageStore } from "../hooks/message-store";
import type { UiMessage } from "../hooks/useSession";
import { useWorkbenchEntry } from "../hooks/useWorkbenchState";
import { useMotionPresence } from "../hooks/useMotionPresence";
import { WorkbenchTabPanel } from "./MotionPresence";
import { tr, trf } from "../locale";
import { isShortcutRecording } from "../shortcuts";
import { showToast } from "../toast";
import { AgentPane } from "./AgentPane";
import { AgentDirectory } from "./AgentDirectory";
import { SubagentTurnChanges } from "./SubagentTurnChanges";
import { AgentStatusMark } from "./AgentPanel";
import { AgentAvatar } from "./AgentAvatar";
import { WorkspaceChangesView } from "./WorkspaceChangesView";
import { AcceptancePanel } from "./AcceptancePanel";
import { RacePanel } from "./RacePanel";
import { BackgroundTasksPanel, type BackgroundTaskSelection } from "./BackgroundTasksPanel";
import type { AcceptanceRequest } from "./acceptance";
import { TurnReviewView } from "./TurnReviewView";
import type { TurnReviewRequest } from "./turn-changes";
import { FileTypeIcon } from "./FileTypeIcon";
import { FileBrowserView } from "./preview/FileBrowserView";
import { FilePreviewView } from "./preview/FilePreviewView";
import { FilePreviewScope, useFilePreview } from "./preview/FilePreviewContext";
import { PlanDocumentPane } from "./PlanPanel";
import { SidebarResizeHandle } from "./SidebarResizeHandle";
import { StartView, type StartTabAction } from "./StartView";
import { TerminalView } from "./TerminalView";
import { TerminalCloseDialog } from "./TerminalCloseDialog";
import { BrowserPanel, BrowserTabIcon, BrowserTabLabel } from "./browser/BrowserPanel";
import type { BrowserController } from "../browser/browser-controller";
import { conversationDetails, type ConversationDetail } from "./conversation-detail";
import { WorkbenchTabStrip, workbenchDropLabel } from "./WorkbenchTabStrip";
import { startWorkbenchTabSort } from "./workbench-tab-sort";
import { Icon } from "./icons";
import { collapseWorkbenchLayout, dropWorkbenchTab, emptyWorkbenchLayout, insertWorkbenchPane, isWorkbenchLayout, mergeWorkbenchPane, reconcileWorkbenchLayout, reorderWorkbenchStrip, replaceWorkbenchTab, resizeWorkbenchDivider,
  selectWorkbenchTab, workbenchDropTarget, workbenchFits, workbenchGeometry, workbenchPaneOrder, WORKBENCH_GAP, WORKBENCH_HEADER_HEIGHT, WORKBENCH_MAX_PANES,
  type WorkbenchDivider, type WorkbenchDropEdge, type WorkbenchLayout, type WorkbenchRect, type WorkbenchSplitEdge } from "./workbench-layout";

import { MicroAppPanel, type MicroAppTab } from "./intelligent-ui/MicroAppWorkbench";
import { MicroAppIcon } from "./intelligent-ui/MicroAppIcon";

export type WorkbenchTab =
  | MicroAppTab
  | { id: string; kind: "conversation-detail"; label: string; title?: string; view: ConversationDetail }
  | { id: string; kind: "chat"; label: string; title?: string; conversationId: string }
  | { id: string; kind: "side-chat"; label: string; title?: string }
  | { id: string; kind: "plan"; label: string; title?: string }
  | { id: string; kind: "file"; label: string; title: string; path: string }
  | { id: string; kind: "changes"; label: string; title?: string }
  | { id: string; kind: "turn-review"; label: string; title?: string; review: TurnReviewRequest; target?: { path: string; requestKey: number; diffToolId?: string } }
  | { id: string; kind: "acceptance"; label: string; title?: string; acceptance: AcceptanceRequest }
  | { id: string; kind: "race"; label: string; title?: string }
  | { id: string; kind: "background"; label: string; title?: string; selection?: BackgroundTaskSelection }
  | { id: string; kind: "agent-directory"; label: string; title?: string }
  | { id: string; kind: "agent"; label: string; title: string; agent: AgentInfo }
  | { id: string; kind: "start"; label: string; title?: string }
  | { id: string; kind: "files"; label: string; title?: string }
  | { id: string; kind: "browser"; label: string; title?: string; controller: BrowserController; nativeView?: boolean }
  | { id: string; kind: "terminal"; label: string; title?: string; sessionId: string };

interface WorkbenchPanelProps {
  tabs: WorkbenchTab[];
  tabReplacement?: { from: string; to: string } | null;
  layoutKey?: string;
  rememberLayout?: boolean;
  layoutReady?: boolean;
  onTabOrderChange?: (order: string[]) => void;
  /** Controls splitting and cross-pane moves, not sorting inside a strip. */
  splitEnabled?: boolean;
  onVisibleTabsChange?: (ids: string[]) => void;
  onExitChange?: (exit: "fullscreen-panel" | "split" | null) => void;
  collapsed?: boolean;
  fullscreen?: boolean;
  showingChat?: boolean;
  pinnedChatTitle?: string;
  onRenamePinnedChat?: () => void;
  chatActionsRef?: (node: HTMLElement | null) => void;
  onShowChat?: () => void;
  onToggleFullscreen?: () => void;
  browserOperating?: boolean;
  activeTabId: string | null;
  contextOpen: boolean;
  leftOpen: boolean;
  resize: SidebarResize;
  project: ProjectApi;
  busy: boolean;
  streaming?: boolean;
  execution: ExecutionPlan | null;
  onRevise: () => void;
  onExecutePlan: (strategy: PlanExecutionContextStrategy) => void;
  initialDiffPath: string | null;
  initialDiffPathRequestKey: number;
  showChangeSummary?: boolean;
  onReviewTurn?: (request: TurnReviewRequest) => void;
  onRefreshReview?: (liveId: string, request: TurnReviewRequest) => void;
  onAcceptanceDiff?: (request: AcceptanceRequest, path: string, diffToolId?: string) => void;
  races?: readonly Race[];
  backgroundShells?: readonly BackgroundShellItem[];
  onBackgroundSelect: (selection: BackgroundTaskSelection) => void;
  onOpenConversation?: (conversationId: string) => void;
  onOpenAcceptance?: (request: AcceptanceRequest) => void;
  agents: readonly AgentInfo[];
  getAgentMessages?: (agentId: string) => UiMessage[];
  messageStore?: MessageStore;
  conversationId?: string | null;
  toolDisplay?: ToolDisplay;
  toolFold?: ToolFold;
  ensureAgentMessages: (agentId: string) => void;
  onControlAgent: (agentId: string, action: AgentControlAction) => void;
  onSendAgentMessage: (agentId: string, text: string) => Promise<void>;
  onOpenAgent: (agentId: string) => void;
  onOpenAgentDirectory?: () => void;
  onNewTab: (id: string) => void;
  onStartAction: (tab: WorkbenchTab, action: StartTabAction) => void;
  onStartBrowse: (tab: WorkbenchTab, url: string) => void;
  pendingStartTabIds?: readonly string[];
  conversationWorkbenchTabs?: boolean;
  borderless?: boolean;
  emptyConversation?: boolean;
  renderConversationDetail?: (view: ConversationDetail) => ReactNode;
  renderChat?: (tab: Extract<WorkbenchTab, { kind: "chat" }>, visible: boolean) => ReactNode;
  renderSideChat?: (tab: Extract<WorkbenchTab, { kind: "side-chat" }>, visible: boolean) => ReactNode;
  gitAvailable: boolean;
  onActivateTab: (tab: WorkbenchTab) => void;
  onCloseTab: (tab: WorkbenchTab) => void;
  onTabCloseRequested?: (tab: WorkbenchTab) => void;
}
function safeId(value: string): string {
  return Array.from(value, character => /[a-zA-Z0-9_-]/.test(character) ? character : `_${character.codePointAt(0)!.toString(16)}_`).join("");
}
function TabIcon({ tab }: { tab: WorkbenchTab }) {
  if (tab.kind === "conversation-detail") return <Icon name={conversationDetails[tab.view].icon} size={12} />;
  if (tab.kind === "file") return <FileTypeIcon path={tab.path} />;
  if (tab.kind === "changes" || tab.kind === "turn-review") return <Icon name="file-diff" size={12} />;
  if (tab.kind === "acceptance") return <Icon name="acceptance" size={12} />;
  if (tab.kind === "race") return <Icon name="branch" size={12} />;
  if (tab.kind === "background" || tab.kind === "terminal") return <Icon name="terminal" size={12} />;
  if (tab.kind === "plan") return <Icon name="plan" size={12} />;
  if (tab.kind === "start") return <Icon name="plus" size={12} />;
  if (tab.kind === "files") return <Icon name="folder" size={12} />;
  if (tab.kind === "micro-app") return <MicroAppIcon app={tab.app} size={12} />;
  if (tab.kind === "browser") return <BrowserTabIcon controller={tab.controller} />;
  if (tab.kind === "chat") return <Icon name="chat" size={12} />;
  if (tab.kind === "agent-directory") return <Icon name="subagent" size={14} />;
  if (tab.kind === "side-chat") return <Icon name="sparkles" size={12} />;
  return <><AgentAvatar agentId={tab.agent.id} icon={tab.agent.customProfile?.icon} size={18} /><AgentStatusMark status={tab.agent.status} /></>;
}
export function WorkbenchPanel(props: WorkbenchPanelProps) {
  const [pendingClose, setPendingClose] = useState<{ tabId: string; complete: () => void } | null>(null);
  const presence = useMotionPresence(props.tabs.length > 0 && !pendingClose, 160);
  const frozen = useRef(props);
  if (props.tabs.length > 0 && !pendingClose) frozen.current = props;
  useLayoutEffect(() => {
    if (!pendingClose) return;
    const interrupted = props.tabs.some(tab => tab.id !== pendingClose.tabId);
    if (presence.mounted && !interrupted) return;
    pendingClose.complete(); setPendingClose(null);
  }, [pendingClose, presence.mounted, props.tabs]);
  if (!presence.mounted) return null;
  return <div className="workbench-clip" onTransitionEnd={event => {
    if (event.target === event.currentTarget && event.propertyName === "translate") presence.finishExit();
  }}><WorkbenchPanelContent {...(presence.closing ? frozen.current : props)} closing={presence.closing} finishExit={presence.finishExit}
    onLastTabClose={(tab, complete) => setPendingClose({ tabId: tab.id, complete })} /></div>;
}
const initialLayout = emptyWorkbenchLayout();
const newStartId = () => `start:${crypto.randomUUID()}`;
const placementHint = () => tr("选择落点，Esc 取消", "Choose a drop location; Esc to cancel");
const rectStyle = (r: WorkbenchRect): CSSProperties => ({ left: r.x, top: r.y, width: r.width, height: r.height });
const noRoom = () => tr("空间不足，无法再拆分", "Not enough room to split");
const paneLimit = () => trf("最多可同时显示 {0} 个窗格", "You can show up to {0} panes", WORKBENCH_MAX_PANES);
type DropPreview = { pane: string; edge: WorkbenchDropEdge; rect: WorkbenchRect; index?: number; marker?: WorkbenchRect; blocked?: string };
function WorkbenchPanelContent(props: WorkbenchPanelProps & { closing: boolean; finishExit: () => void; onLastTabClose: (tab: WorkbenchTab, complete: () => void) => void }) {
  const { tabs, activeTabId, collapsed = false, contextOpen, leftOpen, resize, closing, finishExit, onLastTabClose,
    fullscreen = false, showingChat = false, project, onVisibleTabsChange } = props;
  // Keep the content mounted while folding, and hide its boxes only after the slide finishes.
  const foldPresence = useMotionPresence(!collapsed, 160);
  const exiting = closing || (collapsed && foldPresence.mounted);
  const preview = useFilePreview();
  const panelRef = useRef<HTMLElement>(null), canvasRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 640, height: 700, firstPaneWidth: 0 });
  const scope = props.layoutKey ?? "workbench";
  const [stored, setStored] = useWorkbenchEntry("vela.workbench.layouts", scope, initialLayout, isWorkbenchLayout, !!props.rememberLayout);
  const lastReplacement = useRef(props.tabReplacement);
  const replacement = props.tabReplacement;
  const replaced = replacement && lastReplacement.current !== replacement
    ? replaceWorkbenchTab(stored, replacement.from, replacement.to) : stored;
  const tabIds = tabs.map(t => t.id);
  const reconciled = reconcileWorkbenchLayout(replaced, tabIds);
  const synced = props.splitEnabled ? reconciled : collapseWorkbenchLayout(reconciled);
  const activeRef = useRef<{ scope: string; id: string | null }>({ scope: "", id: null });
  // 只响应外部真正切换的标签，不让另一个窗口的局部选择被全局激活值盖回去。
  const externalChanged = activeRef.current.scope !== scope || activeRef.current.id !== activeTabId;
  const savedLayout = externalChanged && activeTabId ? selectWorkbenchTab(synced, activeTabId) : synced;
  const [drag, setDrag] = useState<{ key: string; placing: boolean } | null>(null);
  const dragRef = useRef(drag); dragRef.current = drag;
  // Both workbench modes use the same tree. Only Chat's header and a viewport too
  // small for the tree need a temporary combined strip. Never persist that projection.
  const geometry = useMemo(() => workbenchGeometry(savedLayout, size.width, size.height, size.firstPaneWidth), [savedLayout, size]);
  const compact = !showingChat && !savedLayout.maximized && savedLayout.panes.length > 1 && !geometry.fits;
  const combined = showingChat || compact;
  // Chat previews the visible selections in split order. Keep every tab in the
  // combined layout so hidden panels stay mounted and shortcuts keep their order.
  const splitPreview = showingChat && savedLayout.panes.length > 1
    ? workbenchPaneOrder(savedLayout.root).filter(id => !savedLayout.maximized || savedLayout.maximized === id)
      .map(id => savedLayout.panes.find(pane => pane.id === id)!.selected)
      .map(id => tabs.find(tab => tab.id === id)!)
    : undefined;
  // Reveal other panes while choosing a destination. Cancelling must not change maximization.
  const layout = combined ? collapseWorkbenchLayout(savedLayout, tabIds) :
    drag?.placing && savedLayout.maximized ? { ...savedLayout, maximized: null } : savedLayout;
  const splitEnabled = !!props.splitEnabled && !combined;
  const layoutRef = useRef(savedLayout); layoutRef.current = savedLayout;
  const mutate = useCallback((change: (current: WorkbenchLayout) => WorkbenchLayout) => {
    const next = change(layoutRef.current);
    layoutRef.current = next;
    setStored(next);
  }, [setStored]);
  useLayoutEffect(() => {
    lastReplacement.current = replacement;
    // Browser Host 可能先给出待激活 ID，再异步投影该标签；真正出现后才能消费这次激活。
    if (props.layoutReady === false || closing) return;
    if (!activeTabId || tabs.some(tab => tab.id === activeTabId)) activeRef.current = { scope, id: activeTabId };
    if (stored !== savedLayout) setStored(savedLayout);
  }, [scope, activeTabId, savedLayout, stored, setStored, tabs, replacement, props.layoutReady, closing]);
  const [drop, setDrop] = useState<DropPreview | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const tabDragCleanup = useRef<(() => void) | null>(null);
  const clearDrag = useCallback(() => { tabDragCleanup.current?.(); dragRef.current = null; setDrag(null); setDrop(null); }, []);
  const resizeCleanup = useRef<(() => void) | null>(null);
  // A tab can close or be replaced asynchronously while the pointer is captured.
  const dragLayoutKey = JSON.stringify(layout.panes.map(p => [p.id, ...p.tabs]));
  useLayoutEffect(() => { clearDrag(); return () => { tabDragCleanup.current?.(); resizeCleanup.current?.(); }; },
    [scope, collapsed, closing, fullscreen, showingChat, splitEnabled, clearDrag, dragLayoutKey, savedLayout.maximized]);
  useEffect(() => {
    if (!drag) return;
    document.documentElement.dataset.workbenchDragging = "true";
    const stop = () => clearDrag();
    const outside = (event: PointerEvent) => {
      if (drag.placing && !(event.target instanceof Element && event.target.closest(".workbench-drag-surface"))) stop();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault(); event.stopPropagation(); stop();
      if (drag.placing) document.getElementById(buttonId(drag.key))?.focus();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("dragend", stop); document.addEventListener("drop", stop);
    document.addEventListener("keydown", escape, true); window.addEventListener("blur", stop);
    return () => { delete document.documentElement.dataset.workbenchDragging; document.removeEventListener("dragend", stop);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("drop", stop); document.removeEventListener("keydown", escape, true); window.removeEventListener("blur", stop); };
  }, [drag, clearDrag]);
  useEffect(() => {
    if (collapsed || closing || !props.splitEnabled || savedLayout.panes.length < 2) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || dragRef.current || panelRef.current?.closest("[inert], .is-hidden") ||
          document.querySelector("dialog[open], .sheet-presence, .workbench-pane-menu") || isShortcutRecording()) return;
      // 输入框、终端和输入法组合中的 Esc 属于它们自己(取消候选、vim 退出插入模式等),不拿来还原此窗格。
      if (!showingChat && event.key === "Escape" && layoutRef.current.maximized) {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest("input, textarea, select, [contenteditable], .xterm")) return;
        event.preventDefault(); mutate(current => ({ ...current, maximized: null })); return;
      }
      // macOS 上 Option+数字的 key 是 ¡™£¢,按物理键位 code 匹配才能在所有平台生效。
      const digit = /^Digit([1-4])$/.exec(event.code)?.[1];
      if (event.altKey && !event.shiftKey && !event.ctrlKey && !event.metaKey && digit) {
        const id = workbenchPaneOrder(layoutRef.current.root)[Number(digit) - 1];
        const pane = layoutRef.current.panes.find(p => p.id === id), tab = tabs.find(t => t.id === pane?.selected);
        if (tab) { event.preventDefault(); activateTab(tab); focusTabButton(tab.id); }
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });
  useLayoutEffect(() => {
    const el = canvasRef.current; if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      // Hidden boxes have no layout. Keep the final geometry ready for reopening.
      if (r.width <= 0 || r.height <= 0) return;
      // The leading fullscreen strip also has to clear the window navigation
      // controls and fit compact Chat, Restore, one tab, New tab and the menu.
      const leadingBar = fullscreen && el.querySelector(".workbench-group:not([hidden]) .workbench-tabbar");
      const firstPaneWidth = leadingBar ? parseFloat(getComputedStyle(leadingBar).paddingLeft) + 200 : 0;
      setSize(old => old.width === r.width && old.height === r.height && old.firstPaneWidth === firstPaneWidth
        ? old : { width: r.width, height: r.height, firstPaneWidth });
      setDrop(null);
    };
    update(); const observer = new ResizeObserver(update); observer.observe(el);
    return () => observer.disconnect();
  }, [collapsed, fullscreen, showingChat, leftOpen]);
  useLayoutEffect(() => {
    if (!exiting || !panelRef.current) return;
    panelRef.current.style.setProperty("--workbench-exit-width", `${panelRef.current.getBoundingClientRect().width}px`);
    props.onExitChange?.(closing && fullscreen && !showingChat ? "fullscreen-panel" : "split");
    return () => props.onExitChange?.(null);
  }, [exiting, closing, fullscreen, showingChat, props.onExitChange]);
  const visibleIds = layout.panes.filter(p => !layout.maximized || p.id === layout.maximized).map(p => p.selected);
  const visibleKey = !showingChat && !collapsed && !closing ? visibleIds.join("\0") : "";
  useLayoutEffect(() => { onVisibleTabsChange?.(visibleKey ? visibleKey.split("\0") : []); }, [visibleKey, onVisibleTabsChange]);
  useEffect(() => () => onVisibleTabsChange?.([]), [onVisibleTabsChange]);
  const id = useId(), baseId = `workbench-${safeId(id)}`;
  const tabPanelId = (tab: WorkbenchTab) => `${baseId}-panel-${safeId(tab.id)}`;
  const buttonId = (key: string) => `${baseId}-tab-${safeId(key)}`;
  const tabButtonId = (tab: WorkbenchTab) => buttonId(tab.id);
  const focusTabButton = (key: string) => requestAnimationFrame(() => document.getElementById(buttonId(key))?.focus({ preventScroll: true }));
  const full = { x: 0, y: 0, width: size.width, height: size.height };
  const paneRect = (paneId: string) => combined || layout.maximized === paneId ? full : geometry.panes[paneId];
  const headerHeight = WORKBENCH_HEADER_HEIGHT;
  const ownerOf = (tabId: string) => layout.panes.find(p => p.tabs.includes(tabId));
  function activateTab(tab: WorkbenchTab) {
    mutate(current => selectWorkbenchTab(current, tab.id));
    if (tab.kind === "file") preview?.setActiveTab(tab.path);
    props.onActivateTab(tab);
  }
  function focusPane(paneId: string) {
    if (combined || dragRef.current) return;
    const pane = layoutRef.current.panes.find(p => p.id === paneId), tab = tabs.find(t => t.id === pane?.selected);
    if (tab && (layoutRef.current.focused !== paneId || activeTabId !== tab.id)) activateTab(tab);
  }
  const terminalCloseRequests = useRef(new Set<string>());
  const [terminalClosePrompt, setTerminalClosePrompt] = useState<{ scope: string; tab: Extract<WorkbenchTab, { kind: "terminal" }> } | null>(null);
  const terminalPromptVisible = terminalClosePrompt?.scope === scope && !closing && !collapsed && tabs.some(tab =>
    tab.kind === "terminal" && tab.id === terminalClosePrompt.tab.id && tab.sessionId === terminalClosePrompt.tab.sessionId);
  useLayoutEffect(() => {
    if (terminalClosePrompt && !terminalPromptVisible) setTerminalClosePrompt(null);
  }, [terminalClosePrompt, terminalPromptVisible]);
  const closeContext = useRef<{ scope: string; tabs: WorkbenchTab[]; close: (tab: WorkbenchTab) => void } | null>(null);
  useLayoutEffect(() => {
    closeContext.current = { scope, tabs, close: tab => {
      const current = tabs.find(candidate => candidate.id === tab.id);
      if (current?.kind === "terminal" && tab.kind === "terminal" && current.sessionId === tab.sessionId) finishClose(current);
    } };
    return () => { closeContext.current = null; };
  });
  function closeTab(tab: WorkbenchTab) {
    if (closing || collapsed) return;
    if (tab.kind !== "terminal") { finishClose(tab); return; }
    if (terminalCloseRequests.current.size || terminalClosePrompt) return;
    const api = window.vela;
    if (!api) return;
    terminalCloseRequests.current.add(tab.id);
    void api.getTerminalCloseStatus(tab.sessionId).then(status => {
      // Process inspection is asynchronous: never apply an old result to a different workspace or tab.
      const context = closeContext.current;
      if (context?.scope !== scope || !context.tabs.some(current => current.kind === "terminal" && current.id === tab.id && current.sessionId === tab.sessionId)) return;
      if (status === "idle") context.close(tab);
      else if (status === "busy") setTerminalClosePrompt({ scope, tab });
    }).catch(() => {
      // Failure to check must never terminate the command.
    }).finally(() => terminalCloseRequests.current.delete(tab.id));
  }
  function finishClose(tab: WorkbenchTab) {
    if (closing) return;
    props.onTabCloseRequested?.(tab);
    const owner = ownerOf(tab.id), index = owner?.tabs.indexOf(tab.id) ?? -1;
    const nextId = owner?.tabs[index + 1] ?? owner?.tabs[index - 1];
    const complete = () => { if (tab.kind === "file") preview?.closeTab(tab.path); props.onCloseTab(tab); };
    if (tabs.length === 1 && tab.kind !== "browser") onLastTabClose(tab, complete);
    else {
      complete();
      const hostRestoresOpener = tab.kind === "browser" && tab.nativeView;
      if (!hostRestoresOpener && !showingChat && owner?.selected === tab.id && owner.id === layout.focused) {
        const order = workbenchPaneOrder(layout.root), position = order.indexOf(owner.id);
        const adjacent = layout.panes.find(p => p.id === (order[position - 1] ?? order[position + 1]));
        const next = tabs.find(candidate => candidate.id === (nextId ?? adjacent?.selected));
        if (next) activateTab(next);
      }
    }
  }
  const splitEdge = (edge: WorkbenchDropEdge): edge is WorkbenchSplitEdge => edge !== "tabbar" && edge !== "center";
  function splitFits(next: WorkbenchLayout) {
    const r = canvasRef.current?.getBoundingClientRect();
    return !!r && workbenchFits(next, r.width, r.height, size.firstPaneWidth);
  }
  function splitTab(tab: WorkbenchTab, edge: WorkbenchSplitEdge) {
    const current = layoutRef.current, owner = ownerOf(tab.id);
    if (!splitEnabled || !owner) return;
    if (current.panes.length >= WORKBENCH_MAX_PANES) { showToast(paneLimit()); return; }
    const base = current.maximized ? { ...current, maximized: null } : current;
    const create = owner.tabs.length === 1;
    const key = create ? newStartId() : tab.id;
    const next = create ? insertWorkbenchPane(base, key, owner.id, edge) : dropWorkbenchTab(base, key, owner.id, edge);
    if (next === base || !splitFits(next)) { showToast(noRoom()); return; }
    mutate(() => next);
    if (create) props.onNewTab(key);
    else activateTab(tab);
    setAnnouncement(workbenchDropLabel(edge));
    focusTabButton(key);
  }
  /** 指针在标签栏内的插入位置:落在第几个标签之前。 */
  function insertionAt(paneId: string, clientX: number): { index: number; x: number } | null {
    const bar = canvasRef.current?.querySelector(`[data-workbench-pane="${paneId}"]`); if (!bar) return null;
    const buttons = Array.from(bar.querySelectorAll<HTMLElement>(".workbench-tab")); if (!buttons.length) return null;
    const list = bar.querySelector(".workbench-tablist")?.getBoundingClientRect();
    let index = buttons.findIndex(b => { const r = b.getBoundingClientRect(); return clientX < r.left + r.width / 2; });
    if (index < 0) index = buttons.length;
    const edge = index < buttons.length ? buttons[index].getBoundingClientRect().left - 2 : buttons[index - 1].getBoundingClientRect().right + 2;
    return { index, x: list ? Math.max(list.left, Math.min(list.right, edge)) : edge };
  }
  function commitDrop(key: string, pane: string, edge: WorkbenchDropEdge, index?: number) {
    const current = dragRef.current?.placing ? layout : layoutRef.current;
    const sorting = edge === "tabbar" && index !== undefined && ownerOf(key)?.id === pane;
    const sorted = sorting ? reorderWorkbenchStrip(current, tabIds, key, index, combined) : null;
    const next = sorting ? sorted?.layout ?? current : dropWorkbenchTab(current, key, pane, edge, index);
    if (next !== current && splitEdge(edge) && !splitFits(next)) {
      clearDrag(); showToast(noRoom()); return;
    }
    clearDrag(); if (next === current) return;
    mutate(() => next);
    if (sorted) props.onTabOrderChange?.(sorted.order);
    const tab = tabs.find(t => t.id === key); if (tab) props.onActivateTab(tab);
    if (tab?.kind === "file") preview?.setActiveTab(tab.path);
    setAnnouncement(edge === "tabbar" ? (sorting ? tr("标签已重新排序", "Tab reordered") : tr("标签已合并", "Tab merged")) : edge === "center" ? tr("标签已互换", "Tabs swapped") : tr("标签已移至新的区域", "Tab moved to a new area"));
    focusTabButton(key);
  }
  function updateDrop(x: number, y: number) {
    const currentDrag = dragRef.current, r = canvasRef.current?.getBoundingClientRect();
    if (!currentDrag || !r) { setDrop(null); return null; }
    const current = currentDrag.placing ? layout : layoutRef.current, source = ownerOf(currentDrag.key);
    const target = workbenchDropTarget(current, r.width, r.height, x - r.left, y - r.top, source?.id, size.firstPaneWidth);
    if (!target || !source || (!currentDrag.placing && target.edge === "tabbar" && target.pane === source.id)) { setDrop(null); return null; }
    const slot = target.edge === "tabbar" ? insertionAt(target.pane, x) : null;
    const next = dropWorkbenchTab(current, currentDrag.key, target.pane, target.edge, slot?.index);
    const projected = workbenchGeometry(next, r.width, r.height, size.firstPaneWidth);
    if (next === current || (splitEdge(target.edge) && !projected.fits)) {
      const blocked = !splitEdge(target.edge) ? null : next !== current ? noRoom() :
        source.id === target.pane && source.tabs.length === 1 ? tr("将标签拖到其他窗格", "Drag this tab to another pane") : paneLimit();
      setDrop(blocked ? { ...target, rect: geometry.panes[target.pane], blocked } : null);
      return null;
    }
    const newOwner = next.panes.find(p => p.tabs.includes(currentDrag.key))!;
    const paneBounds = target.edge === "tabbar"
      ? geometry.panes[target.pane]
      : projected.panes[newOwner.id];
    const rect = target.edge === "tabbar" ? { ...paneBounds, height: Math.min(headerHeight, paneBounds.height) } : paneBounds;
    const marker = slot ? { x: slot.x - r.left - 1, y: paneBounds.y + (headerHeight - 28) / 2, width: 2, height: 28 } : undefined;
    const value = { ...target, rect, index: slot?.index, marker };
    setDrop(old => old?.pane === target.pane && !old.blocked && old.edge === target.edge && old.index === value.index ? old : value);
    return value;
  }
  /** 不进入 Chromium/macOS 原生 HTML 拖拽循环；指针捕获保证跨 guest 和标签栏仍持续收到坐标。 */
  function startTabPointerDrag(event: React.PointerEvent<HTMLButtonElement>, tab: WorkbenchTab) {
    const pane = ownerOf(tab.id), canSplit = splitEnabled && !layout.maximized;
    if (!event.isPrimary || event.button !== 0 || closing || collapsed || !pane || tabs.length < 2 || (!canSplit && pane.tabs.length < 2)) return;
    clearDrag();
    const button = event.currentTarget, pointerId = event.pointerId, startX = event.clientX, startY = event.clientY;
    const sort = startWorkbenchTabSort(button, startX);
    let started = false;
    button.setPointerCapture(pointerId);
    const cleanup = () => {
      sort.reset();
      window.removeEventListener("pointermove", move, true); window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cancel, true); window.removeEventListener("blur", cancel);
      button.removeEventListener("lostpointercapture", cancel);
      tabDragCleanup.current = null;
      if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
    };
    const cancel = () => clearDrag();
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (!started) {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) < 6) return;
        started = true;
        const value = { key: tab.id, placing: false };
        dragRef.current = value; setDrag(value);
      }
      e.preventDefault();
      if (sort.move(e.clientX, e.clientY) !== null || !canSplit) setDrop(null);
      else updateDrop(e.clientX, e.clientY);
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      if (!started) { cleanup(); return; }
      // 移动标签后不要把本次 pointerup 合成的 click 误投到关闭按钮或新位置的标签上。
      const swallowClick = (click: MouseEvent) => { click.preventDefault(); click.stopImmediatePropagation(); };
      window.addEventListener("click", swallowClick, true);
      window.setTimeout(() => window.removeEventListener("click", swallowClick, true), 0);
      const index = sort.move(e.clientX, e.clientY);
      if (index !== null) { sort.settle(() => flushSync(() => commitDrop(tab.id, pane.id, "tabbar", index))); return; }
      const target = canSplit ? updateDrop(e.clientX, e.clientY) : null;
      if (target) commitDrop(tab.id, target.pane, target.edge, target.index); else clearDrag();
    };
    tabDragCleanup.current = cleanup;
    window.addEventListener("pointermove", move, { capture: true, passive: false }); window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cancel, true); window.addEventListener("blur", cancel);
    button.addEventListener("lostpointercapture", cancel);
  }
  function resizeDivider(event: React.PointerEvent<HTMLDivElement>, divider: WorkbenchDivider) {
    if (event.button !== 0) return;
    event.preventDefault(); clearDrag();
    const handle = event.currentTarget, start = divider.axis === "x" ? event.clientX : event.clientY;
    handle.setPointerCapture(event.pointerId); document.documentElement.dataset.resizing = "true"; document.documentElement.dataset.paneResizing = "true";
    document.body.style.cursor = divider.axis === "x" ? "col-resize" : "row-resize";
    const bounds = divider.bounds;
    const move = (e: PointerEvent) => mutate(current => resizeWorkbenchDivider(current, divider.id, divider.ratio +
      ((divider.axis === "x" ? e.clientX : e.clientY) - start) / Math.max(1, (divider.axis === "x" ? divider.parent.width : divider.parent.height) - WORKBENCH_GAP), bounds));
    const stop = () => { handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", stop); handle.removeEventListener("pointercancel", stop);
      handle.removeEventListener("lostpointercapture", stop); if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
      window.removeEventListener("pointerup", stop, true); window.removeEventListener("pointercancel", stop, true); window.removeEventListener("blur", stop);
      delete document.documentElement.dataset.resizing; delete document.documentElement.dataset.paneResizing; document.body.style.cursor = ""; resizeCleanup.current = null; };
    resizeCleanup.current = stop;
    handle.addEventListener("pointermove", move); handle.addEventListener("pointerup", stop); handle.addEventListener("pointercancel", stop); handle.addEventListener("lostpointercapture", stop);
    window.addEventListener("pointerup", stop, true); window.addEventListener("pointercancel", stop, true); window.addEventListener("blur", stop);
  }
  function agentChangesProps(agent: AgentInfo) {
    return { agent, conversationId: props.conversationId ?? null, workspaceRoot: project.workspace?.current ?? null,
      messageStore: props.messageStore, providedMessages: props.getAgentMessages?.(agent.id) };
  }
  function renderTab(tab: WorkbenchTab, visible: boolean): ReactNode {
    switch (tab.kind) {
      case "conversation-detail": return props.renderConversationDetail?.(tab.view);
      case "micro-app": return <MicroAppPanel dock={tab.dock} />;
      case "chat": return props.renderChat?.(tab, visible && !collapsed);
      case "side-chat": return props.renderSideChat?.(tab, visible && !collapsed);
      case "browser": return <BrowserPanel controller={tab.controller} tabId={tab.id} nativeView={tab.nativeView} operating={props.browserOperating}
        onAbort={() => { if (props.conversationId) void window.vela?.abort(props.conversationId); }} />;
      case "file": return preview ? (
        <FilePreviewScope path={tab.path} visible={visible && !collapsed}>
          <FilePreviewView project={project}
            commentConversationId={visible && !collapsed && !showingChat ? props.conversationId : null}
            onCommentAdded={fullscreen ? props.onShowChat : undefined} />
        </FilePreviewScope>
      ) : null;
      case "plan": return <PlanDocumentPane busy={props.busy} execution={props.execution} onRevise={props.onRevise} onExecutePlan={props.onExecutePlan} visible={visible} />;
      case "changes": return <WorkspaceChangesView project={project} messageStore={props.messageStore} conversationId={props.conversationId} streaming={props.streaming}
        initialPath={props.initialDiffPath} initialPathRequestKey={props.initialDiffPathRequestKey} visible={visible} onClose={() => closeTab(tab)} />;
      case "turn-review": {
        const source = tab.review.live && tab.review.subagent;
        const agent = source && props.agents.find(item => item.id === source.agentId);
        return <>
          {agent && source && props.onRefreshReview && <SubagentTurnChanges {...agentChangesProps(agent)} toolId={source.toolId} onRefresh={props.onRefreshReview} />}
          <TurnReviewView key={tab.review.turnId} review={tab.review} target={tab.target} visible={visible} onClose={() => closeTab(tab)} />
        </>;
      }
      case "acceptance": return <AcceptancePanel key={tab.acceptance.turnId} request={tab.acceptance} onOpenDiff={(path, diffToolId) => props.onAcceptanceDiff?.(tab.acceptance, path, diffToolId)} />;
      case "race": return <RacePanel races={props.races ?? []} onOpenConversation={props.onOpenConversation ?? (() => {})} onOpenAcceptance={props.onOpenAcceptance ?? (() => {})} />;
      case "background": return <BackgroundTasksPanel conversationId={props.conversationId ?? null} messageStore={props.messageStore}
        shells={props.backgroundShells ?? []} selection={tab.selection} onSelect={props.onBackgroundSelect} />;
      case "files": return <FileBrowserView />;
      case "start": return <StartView gitAvailable={props.gitAvailable} conversationWorkbenchTabs={props.conversationWorkbenchTabs} emptyConversation={props.emptyConversation}
        onAction={action => props.onStartAction(tab, action)} onBrowse={url => props.onStartBrowse(tab, url)} pending={props.pendingStartTabIds?.includes(tab.id)} />;
      case "terminal": return <TerminalView sessionId={tab.sessionId} visible={visible && !collapsed} />;
      case "agent-directory": return <AgentDirectory agents={props.agents} onSelect={props.onOpenAgent} />;
      case "agent": return <AgentPane onBackToDirectory={props.onOpenAgentDirectory} agent={tab.agent} agents={props.agents} messages={props.getAgentMessages?.(tab.agent.id)} messageStore={props.messageStore}
        conversationId={props.conversationId} toolDisplay={props.toolDisplay} toolFold={props.toolFold} visible={visible} ensureMessages={props.ensureAgentMessages} onControl={props.onControlAgent}
        changeSummary={visible && !collapsed && props.showChangeSummary !== false && isAgentBusy(tab.agent.status) && props.onReviewTurn
          ? <SubagentTurnChanges {...agentChangesProps(tab.agent)} onOpen={props.onReviewTurn} /> : null}
        onSend={props.onSendAgentMessage}
        onSwitch={agentId => { const next = tabs.find(t => t.kind === "agent" && t.agent.id === agentId); if (next) activateTab(next); else props.onOpenAgent(agentId); }} />;
    }
  }
  const focusToggle = useRef(false);
  useLayoutEffect(() => {
    if (!focusToggle.current) return;
    focusToggle.current = false;
    requestAnimationFrame(() => panelRef.current?.querySelector<HTMLButtonElement>(
      fullscreen ? ".workbench-restore" : ".workbench-fullscreen-button")?.focus({ preventScroll: true }));
  }, [fullscreen]);
  function toggleFullscreen() {
    focusToggle.current = true;
    props.onToggleFullscreen?.();
  }
  const canvasBounds = drag && canvasRef.current?.getBoundingClientRect();
  const syncCornerMask = (started = false) => {
    const panel = panelRef.current;
    panel?.parentElement?.classList.toggle("is-animating", started || panel.getAnimations().some(animation =>
      animation.playState === "running" || animation.pending));
  };
  return <aside ref={panelRef} className={`workbench-panel${contextOpen ? " is-context-open" : ""}${exiting ? " is-closing" : ""}${collapsed && !foldPresence.mounted ? " is-collapsed" : ""}`}
    inert={closing || collapsed} aria-hidden={closing || collapsed || undefined} aria-label={tr("工作面板", "Workbench")}
    onTransitionRun={event => { if (event.target === event.currentTarget) syncCornerMask(true); }}
    onTransitionCancel={event => { if (event.target === event.currentTarget) syncCornerMask(); }}
    onTransitionEnd={event => {
      if (event.target === event.currentTarget) {
        syncCornerMask();
        if (event.propertyName === "margin-right") { finishExit(); foldPresence.finishExit(); }
      }
    }}>
    {!fullscreen && <SidebarResizeHandle target="workbench" resize={resize} contextOpen={contextOpen} leftOpen={leftOpen} />}
    <div ref={canvasRef} className={`workbench-content workbench-canvas${layout.panes.length > 1 && !layout.maximized ? " is-split" : ""}`}>
      {workbenchPaneOrder(layout.root).map((paneId, index) => {
        const pane = layout.panes.find(p => p.id === paneId)!;
        const paneTabs = combined ? tabs : pane.tabs.map(id => tabs.find(t => t.id === id)).filter((t): t is WorkbenchTab => !!t);
        const rect = paneRect(paneId);
        const topRow = rect.y < 1, rightEdge = rect.x + rect.width >= size.width - 1;
        const hidden = !!layout.maximized && layout.maximized !== paneId;
        const hostsControls = !hidden && topRow && (fullscreen ? rect.x < 1 : rightEdge);
        return <section key={paneId} className={`workbench-group${layout.focused === paneId ? " is-focused" : ""}`} data-workbench-pane={paneId} data-top-row={topRow}
          data-right-edge={rightEdge}
          hidden={hidden} style={rectStyle(rect)} aria-label={trf("窗格 {0}", "Pane {0}", index + 1)}>
          <WorkbenchTabStrip key={scope} allTabs={tabs} replacement={replacement} splitEnabled={splitEnabled} tabs={paneTabs} draggingId={drag?.key ?? null} selected={pane.selected} split={layout.panes.length > 1} maximized={layout.maximized === paneId}
            fullscreen={fullscreen} showingChat={showingChat} splitPreview={splitPreview} onShowChat={props.onShowChat}
            pinnedChatTitle={props.pinnedChatTitle} onRenamePinnedChat={props.onRenamePinnedChat} chatActionsRef={props.chatActionsRef}
            onToggleFullscreen={hostsControls && props.onToggleFullscreen ? toggleFullscreen : undefined}
            tabButtonId={tabButtonId} tabPanelId={tabPanelId} renderLabel={tab => <><TabIcon tab={tab} />{tab.kind === "browser" ? <BrowserTabLabel controller={tab.controller} /> : <span className="workbench-tab-label">{tab.label}</span>}</>}
            onActivate={activateTab} onClose={closeTab} onNewTab={() => { focusPane(paneId); props.onNewTab(newStartId()); }}
            onMaximize={() => { focusPane(paneId); mutate(current => ({ ...current, focused: paneId, maximized: current.maximized === paneId ? null : paneId })); }}
            onMerge={() => {
              const next = mergeWorkbenchPane(layoutRef.current, paneId);
              mutate(() => next);
              const tab = tabs.find(t => t.id === next.panes.find(p => p.id === next.focused)?.selected);
              if (tab) { activateTab(tab); focusTabButton(tab.id); }
            }}
            onMergeAll={compact ? () => {
              mutate(() => layout);
              focusTabButton(pane.selected);
            } : undefined}
            onEqualize={() => mutate(current => geometry.dividers.reduce((result, divider) => resizeWorkbenchDivider(result, divider.id, 0.5), current))}
            onPlace={() => {
              if (!geometry.fits) { showToast(noRoom()); return; }
              focusPane(paneId);
              setDrag({ key: pane.selected, placing: true });
              setAnnouncement(placementHint());
            }}
            onSplit={splitTab}
            onReorder={(tab, slot) => commitDrop(tab.id, paneId, "tabbar", slot)}
            onTabPointerDown={startTabPointerDrag} />
        </section>;
      })}
      {/* 所有内容都是同一父节点下的稳定 key；拖动只改矩形，绝不跨父节点重新挂载。 */}
      {tabs.map(tab => {
        const owner = ownerOf(tab.id); if (!owner) return null;
        const r = paneRect(owner.id), visible = !showingChat && owner.selected === tab.id && (!layout.maximized || layout.maximized === owner.id);
        return <WorkbenchTabPanel key={tab.id} id={tabPanelId(tab)} role="tabpanel" aria-labelledby={tabButtonId(tab)} hidden={!visible}
          data-top-row={r.y < 1} data-left-edge={r.x < 1} data-right-edge={r.x + r.width >= size.width - 1} data-bottom-row={r.y + r.height >= size.height - 1}
          data-workbench-content-pane={owner.id} style={rectStyle(props.borderless ? r : { ...r, y: r.y + headerHeight, height: Math.max(0, r.height - headerHeight) })}
          onPointerDownCapture={() => focusPane(owner.id)} onFocusCapture={() => focusPane(owner.id)}>{renderTab(tab, visible && !closing)}</WorkbenchTabPanel>;
      })}
      {!combined && !layout.maximized && geometry.dividers.map(divider => <div key={divider.id} className={`workbench-split-handle axis-${divider.axis}`} role="separator" tabIndex={0}
        aria-label={divider.axis === "x" ? tr("调整左右窗格比例", "Resize panes horizontally") : tr("调整上下窗格比例", "Resize panes vertically")}
        aria-orientation={divider.axis === "x" ? "vertical" : "horizontal"} aria-valuemin={Math.round(divider.bounds[0] * 100)} aria-valuemax={Math.round(divider.bounds[1] * 100)} aria-valuenow={Math.round(divider.ratio * 100)}
        style={rectStyle(divider)} onPointerDown={event => resizeDivider(event, divider)} onDoubleClick={() => mutate(current => resizeWorkbenchDivider(current, divider.id, 0.5))}
        onKeyDown={event => { const keys = divider.axis === "x" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
          if (keys.includes(event.key) || event.key === "Home") { event.preventDefault(); mutate(current => event.key === "Home" ? resizeWorkbenchDivider(current, divider.id, 0.5)
            : resizeWorkbenchDivider(current, divider.id, divider.ratio + (event.key === keys[0] ? -0.02 : 0.02), divider.bounds)); } }} />)}
    </div>
    <span className="workbench-sr-status" role="status">{announcement}</span>
    {terminalPromptVisible && terminalClosePrompt && createPortal(<TerminalCloseDialog
      onCancel={() => setTerminalClosePrompt(null)} onConfirm={() => {
        setTerminalClosePrompt(null);
        if (closeContext.current?.scope === terminalClosePrompt.scope) closeContext.current.close(terminalClosePrompt.tab);
      }} />, document.body)}
    {drag && splitEnabled && !layout.maximized && canvasBounds && !collapsed && createPortal(<div className="workbench-drag-surface" data-placing={drag.placing || undefined} data-blocked={!!drop?.blocked || undefined}
      style={{ left: canvasBounds.left, top: canvasBounds.top, width: canvasBounds.width, height: canvasBounds.height }}
      onPointerMove={event => { if (drag.placing) updateDrop(event.clientX, event.clientY); }} onPointerLeave={() => setDrop(null)}
      onClick={event => { if (!drag.placing) return; const target = updateDrop(event.clientX, event.clientY); if (target) commitDrop(drag.key, target.pane, target.edge, target.index); }}>
      {drop?.marker && <div className="workbench-drop-marker" aria-hidden="true" style={rectStyle(drop.marker)} />}
      {drop && !drop.blocked && <div className="workbench-drop-preview" data-edge={drop.edge} aria-hidden="true" style={rectStyle({ x: drop.rect.x + 5, y: drop.rect.y + 5, width: Math.max(0, drop.rect.width - 10), height: Math.max(0, drop.rect.height - 10) })} />}
      {(drop || drag.placing) && <div className="workbench-drop-hint" aria-hidden="true" style={drop ? {
        left: drop.rect.x + drop.rect.width / 2, maxWidth: drop.rect.width - 16,
        top: drop.rect.y + (drop.edge === "tabbar" ? headerHeight + 24 : drop.rect.height / 2),
      } : undefined}>
        {drop ? drop.blocked ?? workbenchDropLabel(drop.edge) : placementHint()}
      </div>}
    </div>, document.body)}
  </aside>;
}

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { isShortcutRecording, useShortcutOverrides } from "../shortcuts";
import { tr, trf } from "../locale";
import { useReducedMotion } from "../hooks/useMotionPresence";
import { reconcileMotionItems, type MotionEntry } from "./list-motion";
import type { WorkbenchTab } from "./WorkbenchPanel";
import type { WorkbenchDropEdge, WorkbenchSplitEdge } from "./workbench-layout";
import { Icon } from "./icons";

const tabKey = (tab: WorkbenchTab) => tab.id;
const exitMs = 140;
const splitKeys: Record<string, WorkbenchSplitEdge> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "top", ArrowDown: "bottom" };
export function workbenchDropLabel(edge: WorkbenchDropEdge) {
  switch (edge) {
    case "left": return tr("向左分屏", "Split left");
    case "right": return tr("向右分屏", "Split right");
    case "top": return tr("向上分屏", "Split up");
    case "bottom": return tr("向下分屏", "Split down");
    case "center": return tr("互换标签", "Swap tabs");
    case "tabbar": return tr("移到此标签栏", "Move to this tab bar");
  }
}

/** Retain only the visual tab, never its panel or its keyboard/close targets. */
function useTabEntries(tabs: WorkbenchTab[], allTabs: WorkbenchTab[], replacement?: { from: string; to: string } | null) {
  const reduced = useReducedMotion();
  const [frame, setFrame] = useState(() => ({ tabs, allTabs, entries: tabs.map((item): MotionEntry<WorkbenchTab> =>
    ({ key: item.id, item, present: true, entering: true })) }));
  if (frame.tabs !== tabs || frame.allTabs !== allTabs) {
    // A move between panes or an in-place file replacement is not a close/open pair.
    const previous = new Set(frame.allTabs.map(tabKey));
    const instant = new Set(allTabs.map(tabKey).filter(key => previous.has(key)));
    if (replacement && previous.has(replacement.from) && !instant.has(replacement.from)) {
      instant.add(replacement.from); instant.add(replacement.to);
    }
    setFrame({ tabs, allTabs, entries: reconcileMotionItems(frame.entries, tabs, tabKey, instant) });
  }
  const exiting = JSON.stringify(frame.entries.filter(entry => !entry.present).map(entry => entry.key));
  useLayoutEffect(() => {
    if (exiting === "[]") return;
    const prune = () => setFrame(current => ({ ...current, entries: current.entries.filter(entry => entry.present) }));
    if (reduced) { prune(); return; }
    // Also clean up when the strip is hidden and Chromium doesn't dispatch transitionend.
    const timer = window.setTimeout(prune, exitMs + 32);
    return () => clearTimeout(timer);
  }, [exiting, reduced]);
  const finishExit = (key: string) => setFrame(current => ({ ...current,
    entries: current.entries.filter(entry => entry.present || entry.key !== key) }));
  return { entries: frame.entries, finishExit, reduced };
}

export function WorkbenchTabStrip({ tabs, allTabs, replacement, splitEnabled, draggingId, selected, split, maximized, renderLabel, tabButtonId, tabPanelId,
  fullscreen, showingChat, splitPreview, pinnedChatTitle = tr("新对话", "New chat"), onRenamePinnedChat, chatActionsRef, onShowChat, onToggleFullscreen, onActivate, onClose, onNewTab, onMerge, onMergeAll, onMaximize, onPlace, onEqualize, onSplit, onReorder, onTabPointerDown,
}: {
  tabs: WorkbenchTab[]; allTabs: WorkbenchTab[]; replacement?: { from: string; to: string } | null; splitEnabled: boolean; draggingId: string | null; selected: string; split: boolean; maximized: boolean;
  pinnedChatTitle?: string; onRenamePinnedChat?: () => void; chatActionsRef?: (node: HTMLElement | null) => void;
  fullscreen: boolean; showingChat: boolean; splitPreview?: WorkbenchTab[]; onShowChat?: () => void; onToggleFullscreen?: () => void;
  renderLabel: (tab: WorkbenchTab) => ReactNode; tabButtonId: (tab: WorkbenchTab) => string; tabPanelId: (tab: WorkbenchTab) => string;
  onActivate: (tab: WorkbenchTab) => void; onClose: (tab: WorkbenchTab) => void; onNewTab: () => void;
  onMerge: () => void; onMaximize: () => void; onPlace: () => void; onEqualize: () => void;
  onMergeAll?: () => void;
  onSplit: (tab: WorkbenchTab, edge: WorkbenchSplitEdge) => void;
  onReorder: (tab: WorkbenchTab, slot: number) => void;
  onTabPointerDown: (event: ReactPointerEvent<HTMLButtonElement>, tab: WorkbenchTab) => void;
}) {
  const { entries, finishExit, reduced } = useTabEntries(tabs, allTabs, replacement);
  const listRef = useRef<HTMLElement>(null), barRef = useRef<HTMLDivElement>(null);
  const laneRef = useRef<HTMLDivElement>(null), addRef = useRef<HTMLButtonElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const hovered = useRef(false), previousCount = useRef(tabs.length);
  const [tabWidth, setTabWidth] = useState(0), [pinned, setPinned] = useState<number | null>(null);
  const [positions, setPositions] = useState<Record<string, { left: number; top: number; clipped: boolean }>>({});
  const [menu, setMenu] = useState(false);
  const menuId = useId(), menuRef = useRef<HTMLDivElement>(null), menuButton = useRef<HTMLButtonElement>(null);
  const previewing = !!splitPreview;
  const otherTabs = splitPreview && tabs.filter(tab => !splitPreview.includes(tab));
  const measure = useCallback((count: number, pin: number | null) => {
    if (pin !== null) return pin;
    const list = listRef.current, lane = laneRef.current, add = addRef.current;
    if (!list || !lane || !add || !count) return 0;
    // The list hugs its animated tabs; measure capacity from the stable lane instead.
    const available = lane.getBoundingClientRect().width - add.offsetWidth - parseFloat(getComputedStyle(lane).columnGap);
    // 向下取整:窗格宽度常是小数像素,四舍五入会让最后一个标签多出零点几像素、被误判为裁切。
    return Math.max(72, Math.min(220, Math.floor((available - (parseFloat(getComputedStyle(list).columnGap) || 0) * (count - 1)) / count)));
  }, []);
  useLayoutEffect(() => { setTabWidth(measure(tabs.length, pinned)); }, [tabs.length, pinned, measure]);
  useEffect(() => {
    const before = previousCount.current; previousCount.current = tabs.length;
    if (hovered.current && tabs.length > before) setPinned(measure(tabs.length, null));
  }, [tabs.length, measure]);
  useLayoutEffect(() => {
    const list = listRef.current, bar = barRef.current, lane = laneRef.current;
    if (!list || !bar || !lane) return;
    const reveal = () => {
      const button = buttons.current.get(selected); if (!button || list.hasAttribute("data-sorting")) return;
      const left = button.offsetLeft, right = left + button.offsetWidth;
      if (left < list.scrollLeft) list.scrollLeft = left;
      else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
    };
    const update = () => {
      const a = list.getBoundingClientRect(), b = bar.getBoundingClientRect();
      const next: typeof positions = {};
      for (const tab of tabs) {
        const button = buttons.current.get(tab.id); if (!button) continue;
        const start = a.left + button.offsetLeft - list.scrollLeft, end = start + button.offsetWidth;
        const left = Math.max(start, a.left), right = Math.min(end, a.right);
        if (right - left < 24) continue;
        next[tab.id] = { left: right - b.left - 24, top: a.top - b.top + button.offsetTop + (button.offsetHeight - 24) / 2, clipped: end > a.right + 1 };
      }
      setPositions(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    };
    reveal(); update();
    let frame = 0;
    const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; update(); }); };
    // Listen on the lane, not the list: the close buttons live in a sibling layer above the tabs and would swallow trackpad swipes.
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      const max = list.scrollWidth - list.clientWidth;
      if (max <= 0) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      const next = Math.max(0, Math.min(max, list.scrollLeft + delta));
      if (next === list.scrollLeft) return;
      event.preventDefault(); list.scrollLeft = next;
    };
    list.addEventListener("scroll", schedule, { passive: true }); lane.addEventListener("wheel", onWheel, { passive: false });
    const observer = new ResizeObserver(() => { reveal(); schedule(); setTabWidth(measure(tabs.length, pinned)); });
    observer.observe(laneRef.current!); observer.observe(list); observer.observe(bar); buttons.current.forEach(b => observer.observe(b));
    return () => { observer.disconnect(); cancelAnimationFrame(frame); list.removeEventListener("scroll", schedule); lane.removeEventListener("wheel", onWheel); };
  }, [tabs, selected, pinned, measure, previewing]);
  useLayoutEffect(() => { setMenu(false); }, [fullscreen, showingChat, splitEnabled, maximized, selected, otherTabs?.length]);
  useLayoutEffect(() => {
    if (!menu) return;
    const popover = menuRef.current, trigger = menuButton.current;
    if (!popover || !trigger) return;
    const anchor = trigger.getBoundingClientRect();
    if (previewing) popover.style.maxHeight = `${innerHeight - anchor.bottom - 13}px`;
    const width = popover.offsetWidth, height = popover.offsetHeight;
    const top = anchor.bottom + 5 + height <= innerHeight - 8 ? anchor.bottom + 5 : anchor.top - height - 5;
    popover.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, anchor.right - width))}px`;
    popover.style.top = `${Math.max(8, top)}px`;
    const close = (event: PointerEvent) => {
      if (!popover.contains(event.target as Node) && !trigger.contains(event.target as Node)) setMenu(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Tab") {
        event.stopPropagation(); setMenu(false); trigger.focus(); return;
      }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const items = Array.from(popover.querySelectorAll("button"));
      const index = items.findIndex(item => item === document.activeElement);
      const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
        (index + (event.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
      items[next]?.focus();
    };
    const resize = () => setMenu(false);
    // 菜单固定在按钮旁:标签栏自动滚动到选中标签、菜单自身滚动都不会让它错位,不应把它关掉。
    const scroll = (event: Event) => {
      const target = event.target instanceof Node ? event.target : null;
      if (target && (listRef.current?.contains(target) || menuRef.current?.contains(target))) return;
      setMenu(false);
    };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", key, true);
    window.addEventListener("resize", resize); window.addEventListener("scroll", scroll, true);
    popover.querySelector<HTMLButtonElement>("button")?.focus();
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", key, true); window.removeEventListener("resize", resize); window.removeEventListener("scroll", scroll, true); };
  }, [menu, previewing]);
  const activate = (tab: WorkbenchTab) => {
    onActivate(tab);
    requestAnimationFrame(() => document.getElementById(tabButtonId(tab))?.focus({ preventScroll: true }));
  };
  const platform = window.vela?.platform ?? "darwin";
  const overrides = useShortcutOverrides();
  const shortcutsEnabled = (fullscreen || !split) && !!onToggleFullscreen && !menu && !draggingId;
  const shortcutAvailable = (digit: number) => shortcutsEnabled && digit <= 9 &&
    !Object.values(overrides).some(bindings => bindings?.includes(`Mod+${digit}`));
  useEffect(() => {
    if (!shortcutsEnabled) return;
    const key = (event: KeyboardEvent) => {
      const digit = Number(/^Digit([1-9])$/.exec(event.code)?.[1]);
      const modOnly = platform === "darwin" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!digit || !modOnly || event.altKey || event.shiftKey || event.defaultPrevented || event.isComposing || !shortcutAvailable(digit)) return;
      const panel = barRef.current?.closest(".workbench-panel");
      if (!panel || panel.closest("[inert], .is-hidden") || document.querySelector("dialog[open], .sheet-presence, .workbench-pane-menu") || isShortcutRecording()) return;
      if (!fullscreen && !panel.contains(document.activeElement)) return;
      const tab = fullscreen ? allTabs[digit - 2] : tabs[digit - 1];
      if (!tab && !(fullscreen && digit === 1)) return;
      event.preventDefault();
      event.stopPropagation();
      if (tab) activate(tab);
      else {
        onShowChat?.();
        requestAnimationFrame(() => panel.querySelector<HTMLButtonElement>(".workbench-pinned-chat")?.focus());
      }
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  });
  const restoreLabel = tr("回到分栏模式", "Return to split view");
  const fullscreenLabel = tr("全屏显示工作面板", "Show workbench in fullscreen");
  const menuLabel = otherTabs ? trf("其他标签页（{0}）", "Other tabs ({0})", otherTabs.length) : tr("窗格操作", "Pane actions");
  const maximizeLabel = maximized ? tr("还原此窗格", "Restore pane") : tr("放大此窗格", "Maximize pane");
  const mergeLabel = tr("关闭此窗格，保留标签", "Close pane and keep tabs");
  const paneMenuButton = (splitEnabled || onMergeAll) && <button ref={menuButton} className="workbench-group-action workbench-pane-actions"
    type="button" aria-label={menuLabel} title={onMergeAll ? tr("空间不足，已暂时收起分屏", "Split view is paused until there’s more room") : menuLabel}
    aria-haspopup="menu" aria-expanded={menu} aria-controls={menu ? menuId : undefined} onClick={() => setMenu(!menu)}>
    <Icon name={onMergeAll ? "panel-columns" : "more"} size={14} /></button>;
  const currentTab = tabs.find(t => t.id === selected);
  function runMenuAction(action: () => void) {
    setMenu(false);
    menuButton.current?.focus({ preventScroll: true });
    action();
  }
  return <div className="workbench-tabbar" ref={barRef}
    onPointerEnter={event => { if (!previewing && event.pointerType !== "touch") { hovered.current = true; setPinned(current => current ?? tabWidth); } }}
    onPointerLeave={() => { hovered.current = false; setPinned(null); }}>
    {fullscreen && onToggleFullscreen && <>
      <div className="workbench-pinned-chat-group">
        <button className="workbench-pinned-chat" type="button" aria-label={pinnedChatTitle} aria-pressed={showingChat} title={pinnedChatTitle} onClick={onShowChat}>
          <Icon name="chat" size={16} />
          <span className="overflow-fade-text">{pinnedChatTitle}</span>
        </button>
        {onRenamePinnedChat && <button type="button" className="workbench-group-action workbench-pinned-rename"
          title={tr("重命名对话", "Rename chat")} data-tooltip aria-label={`${tr("重命名对话", "Rename chat")} “${pinnedChatTitle}”`}
          onClick={onRenamePinnedChat}><Icon name="edit" size={14} /></button>}
      </div>
      <button type="button" className="workbench-group-action workbench-restore" title={restoreLabel} aria-label={restoreLabel} onClick={onToggleFullscreen}>
        <Icon name="chevron-right" size={12} />
      </button>
    </>}
    <div className="workbench-tab-lane" ref={laneRef}>
    {splitPreview ? <div className="workbench-split-preview" role="group" aria-label={tr("分屏标签页组", "Split tab group")}>
      <Icon name="panel-columns" size={14} />
      <div className="workbench-preview-tabs">
        {splitPreview.map(tab => <button key={tab.id} id={tabButtonId(tab)} type="button" className="workbench-tab"
          title={tab.title ?? tab.label} aria-controls={tabPanelId(tab)} onClick={() => activate(tab)}>
          {renderLabel(tab)}
        </button>)}
      </div>
      {!!otherTabs?.length && <button ref={menuButton} type="button" className="workbench-preview-more"
        title={menuLabel} aria-label={menuLabel} aria-haspopup="menu" aria-expanded={menu} aria-controls={menu ? menuId : undefined}
        onClick={() => setMenu(!menu)}>+{otherTabs.length}</button>}
    </div> : <>
    <nav className="workbench-tablist" role="tablist" ref={listRef} aria-label={tr("工作面板标签", "Workbench tabs")}
      style={{ "--tab-exit": `${exitMs}ms` } as CSSProperties}>
      {entries.map(({ item: tab, present, entering }) => <button key={tab.id} ref={node => { if (node) buttons.current.set(tab.id, node); else buttons.current.delete(tab.id); }}
        id={present ? tabButtonId(tab) : undefined} className={present ? "workbench-tab" : "workbench-tab-outgoing"} data-entering={present && entering && !reduced || undefined}
        data-kind={tab.kind} type="button" role={present ? "tab" : undefined} draggable={false} data-dragging={tab.id === draggingId || undefined}
        inert={!present} disabled={!present} aria-hidden={!present || undefined}
        aria-selected={present ? !showingChat && tab.id === selected : undefined} aria-controls={present ? tabPanelId(tab) : undefined} tabIndex={present && tab.id === selected ? 0 : -1}
        aria-keyshortcuts={splitEnabled ? "Shift+ArrowLeft Shift+ArrowRight Alt+Shift+ArrowLeft Alt+Shift+ArrowRight Alt+Shift+ArrowUp Alt+Shift+ArrowDown" : "Shift+ArrowLeft Shift+ArrowRight"}
        title={tab.title ?? tab.label} style={!present ? { width: 0 } : tabWidth ? { width: tabWidth } : undefined}
        onTransitionEnd={!present ? event => { if (event.target === event.currentTarget && event.propertyName === "width") finishExit(tab.id); } : undefined}
        onClick={() => onActivate(tab)} onPointerDown={event => onTabPointerDown(event, tab)} onDragStart={event => event.preventDefault()}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || draggingId) return;
          if (splitEnabled && event.altKey && event.shiftKey && splitKeys[event.key]) {
            event.preventDefault(); event.stopPropagation();
            if (!event.repeat) onSplit(tab, splitKeys[event.key]);
            return;
          }
          if (event.altKey) return;
          const index = tabs.findIndex(t => t.id === tab.id);
          if (event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
            event.preventDefault(); event.stopPropagation(); onReorder(tab, index + (event.key === "ArrowLeft" ? -1 : 2)); return;
          }
          const target = event.key === "ArrowRight" ? tabs[(index + 1) % tabs.length] : event.key === "ArrowLeft" ? tabs[(index - 1 + tabs.length) % tabs.length]
            : event.key === "Home" ? tabs[0] : event.key === "End" ? tabs.at(-1) : undefined;
          if (target) { event.preventDefault(); activate(target); }
        }}>{renderLabel(tab)}</button>)}
    </nav>
    <div className="workbench-tab-close-layer">{entries.map(({ item: tab, present, entering }) => {
      const p = positions[tab.id]; if (!present || !p) return null;
      return <button key={tab.id} id={`close-${tabButtonId(tab)}`} data-entering={entering && !reduced || undefined} type="button" className={`workbench-tab-close${p.clipped ? " is-clipped" : ""}`}
        style={{ left: p.left, top: p.top }} aria-label={trf("关闭 {0}", "Close {0}", tab.label)} title={tr("关闭标签", "Close tab")}
        onClick={() => onClose(tab)}><Icon name="close" size={12} /></button>;
    })}</div>
    </>}
    <button ref={addRef} className="workbench-new-tab" type="button" aria-label={tr("新建标签页", "New tab")} title={tr("新建标签页", "New tab")} onClick={onNewTab}><Icon name="plus" size={14} /></button>
    </div>
    {split ? <div className="workbench-pane-controls" role="group" aria-label={menuLabel}>
      <button className="workbench-group-action is-secondary" type="button" aria-label={maximizeLabel}
        title={maximizeLabel} aria-pressed={maximized} onClick={onMaximize}>
        <Icon name={maximized ? "minimize" : "maximize"} size={14} />
      </button>
      {paneMenuButton}
      <button className="workbench-group-action is-secondary" type="button" aria-label={mergeLabel} title={mergeLabel} onClick={onMerge}>
        <Icon name="close" size={12} />
      </button>
    </div> : paneMenuButton}
    {!fullscreen && onToggleFullscreen && <button className="workbench-group-action workbench-fullscreen-button" type="button"
      title={fullscreenLabel} aria-label={fullscreenLabel} onClick={onToggleFullscreen}><Icon name="maximize" size={14} /></button>}
    {fullscreen && showingChat && chatActionsRef && <div className="workbench-chat-actions" ref={chatActionsRef} />}
    {menu && createPortal(<div ref={menuRef} id={menuId} className="workbench-pane-menu" role="menu" aria-label={menuLabel}>
      {otherTabs ? otherTabs.map(tab => <button key={tab.id} type="button" role="menuitem" title={tab.title ?? tab.label}
        onClick={() => runMenuAction(() => activate(tab))}>{renderLabel(tab)}</button>)
      : onMergeAll ? <button type="button" role="menuitem" onClick={() => runMenuAction(onMergeAll)}>
        <Icon name="stack" />{tr("合并所有窗格", "Merge all panes")}</button> : <>
        {currentTab && (["right", "bottom"] as const).map(edge =>
          <button type="button" role="menuitem" key={edge} onClick={() => runMenuAction(() => onSplit(currentTab, edge))}>
            <Icon name="panel-columns" className={edge === "bottom" ? "is-horizontal" : undefined} />
            {workbenchDropLabel(edge)}
            <kbd aria-hidden="true">{platform === "darwin" ? "⌥⇧" : "Alt+Shift+"}{edge === "right" ? "→" : "↓"}</kbd>
          </button>)}
        {allTabs.length > 1 && <button type="button" role="menuitem" onClick={() => runMenuAction(onPlace)}>
          <Icon name="grip" />{tr("移动当前标签", "Move current tab")}</button>}
        {split && <>
          <div role="separator" />
          <button type="button" role="menuitem" onClick={() => runMenuAction(onMaximize)}>
            <Icon name={maximized ? "minimize" : "maximize"} />{maximizeLabel}</button>
          {!maximized && <button type="button" role="menuitem" onClick={() => runMenuAction(onEqualize)}>
            <Icon name="grid" />{tr("均分窗格尺寸", "Equalize pane sizes")}</button>}
          <button type="button" role="menuitem" onClick={() => runMenuAction(onMerge)}>
            <Icon name="close" />{mergeLabel}</button>
        </>}
      </>}
    </div>, document.body)}
  </div>;
}

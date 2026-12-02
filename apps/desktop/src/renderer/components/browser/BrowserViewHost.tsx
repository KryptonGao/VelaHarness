import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { BrowserUiCommand } from "@vela/shared";
import type { RendererBrowserTab } from "../../browser/useBrowserTabs";
import type { BrowserView } from "../../browser/browser-controller";
import { sameNativeBounds, trackNativeViewPlacement, type NativeViewBounds } from "../../browser/native-view-placement";
import { UI_BROWSER_BLANK_URL, UI_BROWSER_PARTITION } from "../../../browser-policy";
import { trf } from "../../locale";
import { BrowserAgentPointer } from "./BrowserAgentPointer";
import { BrowserAnnotationLayer } from "./BrowserAnnotationLayer";

interface Placement { left: number; top: number; width: number; height: number; visible: boolean }
/** Stable parent and keys: panel lifecycles never detach or recreate guests. */
export function BrowserViewHost({ tabs, activeTabId, visibleTabIds, visible, hosted, command, onFocusTab }: {
  tabs: RendererBrowserTab[]; activeTabId: string | null; visibleTabIds?: readonly string[]; visible: boolean; hosted: boolean;
  command: (command: BrowserUiCommand) => void; onFocusTab?: (id: string) => void;
}) {
  return <div className="browser-view-host">{tabs.map(tab => {
    const shown = visible && (visibleTabIds ? visibleTabIds.includes(tab.id) : tab.id === activeTabId);
    return tab.nativeView
      ? <NativeGuest key={tab.id} tab={tab} visible={shown && tab.ownerActive === true} command={command} />
      : <PersistentGuest key={tab.id} tab={tab} visible={shown} hosted={hosted} command={command} onFocusTab={onFocusTab} />;
  })}</div>;
}
function NativeGuest({ tab, visible, command }: {
  tab: RendererBrowserTab; visible: boolean; command: (command: BrowserUiCommand) => void;
}) {
  const { error } = useSyncExternalStore(tab.controller.store.subscribe, tab.controller.store.getSnapshot);
  const failed = !!error && error.code !== "invalid-address";
  const lastBounds = useRef<NativeViewBounds | null | undefined>(undefined);
  const [placement, setPlacement] = useState<NativeViewBounds | null>(null);
  const place = useCallback((bounds: NativeViewBounds | null) => {
    if (sameNativeBounds(lastBounds.current, bounds)) return;
    lastBounds.current = bounds;
    setPlacement(bounds);
    command({ type: "place-native", tabId: tab.id, bounds });
  }, [tab.id, command]);
  useLayoutEffect(() => {
    if (!visible || failed) { place(null); return; }
    return trackNativeViewPlacement(tab.id, place);
  }, [visible, failed, tab.id, place]);
  const fixed = tab.viewportOverride;
  const zoom = tab.viewportZoomRatio ?? 1;
  if (!fixed || !visible || failed || !placement || (fixed.width * zoom <= placement.width && fixed.height * zoom <= placement.height)) return null;
  return <div className="browser-empty browser-guest-frame" role="status" style={{ position: "fixed", inset: "auto", left: placement.x,
    top: placement.y, width: placement.width, height: placement.height, pointerEvents: "none" }}>
    <p>{trf("面板放不下 {0} × {1} 的视口。请扩大面板，或让模型恢复跟随面板。",
      "The {0} × {1} viewport does not fit. Enlarge the panel or ask the agent to reset the viewport.", fixed.width, fixed.height)}</p>
  </div>;
}
function PersistentGuest({ tab, visible, hosted, command, onFocusTab }: {
  tab: RendererBrowserTab; visible: boolean; hosted: boolean; command: (command: BrowserUiCommand) => void; onFocusTab?: (id: string) => void;
}) {
  const focusCallback = useRef(onFocusTab);
  focusCallback.current = onFocusTab;
  const [placement, setPlacement] = useState<Placement>({ left: -10000, top: 0, width: tab.width || 1024, height: tab.height || 768, visible: false });
  // 拖动面板分隔条期间,网页内部尺寸冻结在起拖时的大小,外框只负责裁切;否则每帧都会让网页重新排版。
  const [frozen, setFrozen] = useState<{ width: number; height: number } | null>(null);
  const state = useSyncExternalStore(tab.controller.store.subscribe, tab.controller.store.getSnapshot);
  // Keep measuring the selected viewport even while its blank-page placeholder is shown.
  // 页面出错时让出位置，露出面板里的错误页；重试后错误清除，页面自动回来。
  const failed = !!state.error && state.error.code !== "invalid-address";
  const guestVisible = placement.visible && !failed && (state.url !== UI_BROWSER_BLANK_URL || state.loading);
  const cleanup = useRef<(() => void) | null>(null);
  const bind = useCallback((element: HTMLElement | null) => {
    cleanup.current?.(); cleanup.current = null;
    if (!element) return;
    element.setAttribute("allowpopups", "");
    const focus = () => focusCallback.current?.(tab.id);
    element.addEventListener("focus", focus);
    if (hosted) {
      let boundGuestId: number | null = null;
      const ready = () => {
        const guestId = (element as unknown as { getWebContentsId(): number }).getWebContentsId();
        if (guestId === boundGuestId) return;
        boundGuestId = guestId;
        command({ type: "bind", tabId: tab.id, guestId });
      };
      element.addEventListener("dom-ready", ready);
      cleanup.current = () => { element.removeEventListener("dom-ready", ready); element.removeEventListener("focus", focus); };
    } else {
      tab.controller.attach(element as unknown as BrowserView);
      cleanup.current = () => { element.removeEventListener("focus", focus); tab.controller.detach(); };
    }
    if (!element.hasAttribute("src")) element.setAttribute("src", UI_BROWSER_BLANK_URL);
  }, [tab.id, tab.controller, hosted, command]);
  useEffect(() => {
    let frame = 0;
    let lastSize = "";
    let frozenSize: { width: number; height: number } | null = null;
    const measure = () => {
      const resizing = document.documentElement.dataset.resizing === "true";
      const target = visible ? Array.from(document.querySelectorAll<HTMLElement>("[data-browser-viewport]"))
        .find(element => element.dataset.browserViewport === tab.id) : undefined;
      const rect = target?.getBoundingClientRect();
      const shown = !!rect && rect.width > 0 && rect.height > 0 && !target?.closest('[hidden], [inert], [aria-hidden="true"]');
      setPlacement(previous => {
        const next = shown ? { left: rect!.left, top: rect!.top, width: Math.round(rect!.width), height: Math.round(rect!.height), visible: true }
          : { ...previous, left: -10000, visible: false };
        return Object.keys(next).every(key => next[key as keyof Placement] === previous[key as keyof Placement]) ? previous : next;
      });
      if (shown && resizing && !frozenSize) {
        frozenSize = { width: Math.round(rect!.width), height: Math.round(rect!.height) };
        setFrozen(frozenSize);
      } else if (frozenSize && !resizing) {
        frozenSize = null;
        setFrozen(null);
      }
      if (shown && hosted && !resizing) {
        const width = Math.round(rect!.width), height = Math.round(rect!.height);
        const size = `${width}:${height}`;
        if (size !== lastSize) { lastSize = size; command({ type: "viewport", tabId: tab.id, width, height }); }
      }
      if (visible) frame = requestAnimationFrame(measure);
    };
    measure();
    return () => { cancelAnimationFrame(frame); setFrozen(null); };
  }, [visible, hosted, tab.id, command]);
  const fixed = tab.viewportOverride;
  const zoom = tab.viewportZoomRatio ?? 1;
  const scale = fixed ? Math.min(1, placement.width / (fixed.width * zoom), placement.height / (fixed.height * zoom)) : 1;
  const width = fixed ? fixed.width * zoom * scale : placement.width;
  const height = fixed ? fixed.height * zoom * scale : placement.height;
  const pinned = guestVisible && !fixed ? frozen : null;
  // 面板收起、切走标签页或对话时退出批注模式；已写的批注保留。
  const annotating = !!tab.annotation?.mode;
  useEffect(() => {
    if (annotating && !guestVisible) command({ type: "annotate-mode", tabId: tab.id, enabled: false });
  }, [annotating, guestVisible, tab.id, command]);
  return <div className="browser-guest-frame" aria-hidden={!guestVisible} inert={!guestVisible}
    onPointerDownCapture={() => focusCallback.current?.(tab.id)}
    style={{ position: "fixed", left: guestVisible ? placement.left + (placement.width - width) / 2 : -10000,
      top: placement.top + (placement.height - height) / 2, width, height,
      visibility: guestVisible ? "visible" : "hidden", pointerEvents: guestVisible ? "auto" : "none" }}>
    <webview ref={bind} className="browser-webview" style={fixed
      ? { width: fixed.width * zoom, height: fixed.height * zoom, transformOrigin: "top left", transform: `scale(${scale})` }
      : pinned ? { position: "absolute", top: 0, right: 0, width: pinned.width, height: pinned.height } : undefined} partition={UI_BROWSER_PARTITION}
      webpreferences="contextIsolation=yes,sandbox=yes,nodeIntegration=no" aria-label="Web content" />
    {guestVisible && hosted && <BrowserAnnotationLayer tab={tab} width={width} height={height}
      offsetX={pinned ? placement.width - pinned.width : 0} command={command} />}
    {guestVisible && tab.agentCursor && <BrowserAgentPointer cursor={tab.agentCursor} width={width} height={height} />}
  </div>;
}

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { CHAT_TURN_WINDOW_THRESHOLD, ChatTurnLayout, initialTurnRange, mountedTurnIndices, type TurnRange } from "./chat-turn-window";

function turnOrigin(scroller: HTMLElement, window: HTMLElement): number {
  return window.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
}

function viewportInset(scroller: HTMLElement): number {
  return Number.parseFloat(getComputedStyle(scroller).paddingTop) || 0;
}

interface WindowState extends TurnRange {
  key: string;
  focusedIndex: number;
}

export function useChatTurnWindow({ turns, surfaceKey, scrollerRef, following, scrollTo, onLayout }: {
  turns: readonly { id: string }[];
  surfaceKey: string;
  scrollerRef: RefObject<HTMLDivElement | null>;
  following: () => boolean;
  scrollTo: (top: number) => void;
  onLayout: () => void;
}) {
  const windowRef = useRef<HTMLDivElement>(null);
  const committed = useRef<{ key: string; layout: ChatTurnLayout } | null>(null);
  const requestedTurn = useRef<{ key: string; id: string } | null>(null);
  const [range, setRange] = useState<WindowState | null>(null);
  const requestedRange = useRef<WindowState | null>(null);
  const enabled = turns.length > CHAT_TURN_WINDOW_THRESHOLD;
  const current = range?.key === surfaceKey ? range : null;
  const indices = enabled ? mountedTurnIndices(turns.length, current ?? initialTurnRange(turns.length), current?.focusedIndex ?? -1) : null;

  const syncViewport = useCallback((immediate = false) => {
    const scroller = scrollerRef.current;
    const window = windowRef.current;
    const model = committed.current;
    if (!scroller || !window || !model || scroller.clientHeight === 0 || window.clientWidth === 0) return;
    const offset = scroller.scrollTop - turnOrigin(scroller, window);
    const next = model.layout.range(offset + viewportInset(scroller), offset + scroller.clientHeight);
    const focused = document.activeElement?.closest<HTMLElement>("[data-chat-turn-row]");
    const focusedIndex = focused?.parentElement === window ? model.layout.indexOf(focused.dataset.chatTurnRow!) : -1;
    const previous = requestedRange.current;
    if (previous?.key === model.key && previous.start === next.start && previous.end === next.end && previous.focusedIndex === focusedIndex) return;
    const state = { ...next, key: model.key, focusedIndex };
    requestedRange.current = state;
    if (immediate) flushSync(() => setRange(state));
    else setRange(state);
  }, [scrollerRef]);

  const measure = useCallback((model: ChatTurnLayout, anchor: ReturnType<ChatTurnLayout["anchorAt"]> = null) => {
    const scroller = scrollerRef.current;
    const window = windowRef.current;
    if (!scroller || !window || window.clientWidth === 0 || scroller.clientHeight === 0) return;
    const origin = turnOrigin(scroller, window);
    const inset = viewportInset(scroller);
    const request = requestedTurn.current;
    const rows = Array.from(window.children) as HTMLElement[];
    const target = request?.key === committed.current?.key && rows.some(row => row.dataset.chatTurnRow === request?.id) ? request : null;
    const pinned = following();
    if (target || pinned) requestedTurn.current = null;
    const reading = pinned ? null : target ? { id: target.id, offset: 0 } : anchor ?? model.anchorAt(scroller.scrollTop + inset - origin);
    for (const row of rows) model.measure(row.dataset.chatTurnRow!, row.getBoundingClientRect().height);
    window.style.height = `${model.totalHeight}px`;
    for (const row of rows) row.style.top = `${model.top(model.indexOf(row.dataset.chatTurnRow!))}px`;
    const preserved = reading && model.offsetOf(reading);
    if (preserved !== null) {
      const next = turnOrigin(scroller, window) + preserved - inset;
      if (Math.abs(next - scroller.scrollTop) > 0.5) scrollTo(next);
    }
  }, [following, scrollerRef, scrollTo]);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const window = windowRef.current;
    if (!scroller || !window) {
      committed.current = null;
      requestedRange.current = null;
      requestedTurn.current = null;
      return;
    }
    const previous = committed.current?.key === surfaceKey ? committed.current.layout : null;
    if (!previous) requestedTurn.current = null;
    const model = previous ?? new ChatTurnLayout();
    const anchor = previous?.anchorAt(scroller.scrollTop + viewportInset(scroller) - turnOrigin(scroller, window));
    model.reconcile(turns);
    committed.current = { key: surfaceKey, layout: model };
    measure(model, anchor);
  }, [measure, scrollerRef, surfaceKey, turns, range]);

  const first = current?.start;
  const end = current?.end;
  const focusedIndex = current?.focusedIndex;
  useLayoutEffect(() => {
    const window = windowRef.current;
    const scroller = scrollerRef.current;
    if (!window || !scroller) return;
    const observer = new ResizeObserver(() => {
      const model = committed.current;
      if (!model || model.key !== surfaceKey || windowRef.current !== window) return;
      measure(model.layout);
      onLayout();
    });
    observer.observe(scroller);
    observer.observe(window);
    for (const row of window.children) observer.observe(row, { box: "border-box" });
    return () => observer.disconnect();
  }, [enabled, first, end, focusedIndex, turns.length, measure, onLayout, scrollerRef, surfaceKey]);

  const getTurnTop = useCallback((index: number): number | null => {
    const model = committed.current;
    const window = windowRef.current;
    const scroller = scrollerRef.current;
    return model && window && scroller ? model.layout.top(index) + turnOrigin(scroller, window) : null;
  }, [scrollerRef]);

  const reveal = useCallback((id: string): boolean => {
    const model = committed.current;
    const scroller = scrollerRef.current;
    const index = model?.layout.indexOf(id) ?? -1;
    const window = windowRef.current;
    if (!scroller || !window || !model || index < 0) return false;
    const top = getTurnTop(index);
    if (top === null) return false;
    requestedTurn.current = Array.from(window.children).some(row => (row as HTMLElement).dataset.chatTurnRow === id) ? null : { key: model.key, id };
    scrollTo(top - viewportInset(scroller));
    syncViewport();
    return true;
  }, [getTurnTop, scrollerRef, scrollTo, syncViewport]);

  return { enabled, indices, windowRef, syncViewport, getTurnTop, reveal };
}

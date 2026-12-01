import { memo, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { activeIntlLocale, tr, trf } from "../locale";
import {
  nextTurnNavReveal, positionTurnNavPopover, revealTurnNavRailRow, turnNavRailIndices, turnNavRailRowTop,
  TURN_NAV_RAIL_MAX_HEIGHT, TURN_NAV_RAIL_PADDING, TURN_NAV_ROW_HEIGHT, TURN_NAV_WINDOW_THRESHOLD, type TurnNavItem,
} from "./turn-nav";

const railStyle = {
  "--turn-nav-row-height": `${TURN_NAV_ROW_HEIGHT}px`,
  "--turn-nav-rail-padding": `${TURN_NAV_RAIL_PADDING}px`,
  "--turn-nav-max-height": `${TURN_NAV_RAIL_MAX_HEIGHT}px`,
} as CSSProperties;

interface DotLocation {
  index: number;
  id: string;
}

function findDot(rail: HTMLDivElement | null, index: number): HTMLButtonElement | null {
  return rail?.querySelector<HTMLButtonElement>(`[data-turn-index="${index}"]`) ?? null;
}

function formatTurnTime(timestamp: number | null): string | null {
  if (timestamp === null) return null;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  const locale = activeIntlLocale();
  if (date.toDateString() === new Date().toDateString()) {
    return date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * 长对话左侧的圆点导航：默认隐藏，指针靠近左侧或键盘聚焦时显现；
 * 当前视口所在轮次保持深色圆点，悬停圆点展示本轮要求与回复摘要，点击跳转。
 * 提示卡片挂在滚动轨道之外，避免轮次很多时被轨道自身的 overflow 裁切。
 */
export const TurnNav = memo(function TurnNav({
  items,
  activeIndex,
  onJump,
}: {
  items: readonly TurnNavItem[];
  activeIndex: number;
  onJump: (turnId: string, index: number) => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [nearLeft, setNearLeft] = useState(false);
  const nearLeftRef = useRef(false);
  nearLeftRef.current = nearLeft;
  const [railHovered, setRailHovered] = useState(false);
  const [focusWithin, setFocusWithin] = useState(false);
  const [focused, setFocused] = useState<DotLocation | null>(null);
  const [pendingFocus, setPendingFocus] = useState<DotLocation | null>(null);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [popoverTop, setPopoverTop] = useState<number>(0);
  const [viewport, setViewport] = useState({ top: 0, height: 0 });

  const focusedIndex = focused && items[focused.index]?.id === focused.id ? focused.index : null;
  const visible = nearLeft || railHovered || (focusWithin && focusedIndex !== null);
  const windowed = items.length > TURN_NAV_WINDOW_THRESHOLD;
  const activeTabStop = items[activeIndex] ? activeIndex : 0;
  const tabStop = windowed ? focusedIndex ?? activeTabStop : activeTabStop;
  const previousActive = useRef(-1);
  const indices = turnNavRailIndices(items.length, viewport.top, viewport.height, [activeTabStop, focusedIndex, pendingFocus?.index ?? null]);
  const syncViewport = useCallback((rail: HTMLDivElement) => {
    const top = rail.scrollTop;
    const height = rail.clientHeight;
    setViewport((current) => current.top === top && current.height === height ? current : { top, height });
  }, []);

  const revealRow = useCallback((index: number, count: number) => {
    const rail = railRef.current;
    if (!rail?.clientHeight || index >= count) return;
    const top = revealTurnNavRailRow(index, count, rail.scrollTop, rail.clientHeight);
    if (top !== rail.scrollTop) rail.scrollTop = top;
    syncViewport(rail);
  }, [syncViewport]);

  useEffect(() => {
    const nav = navRef.current;
    const pane = nav?.parentElement;
    if (!nav || !pane) return;

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const paneRect = pane.getBoundingClientRect();
      const navRect = nav.getBoundingClientRect();
      const inVerticalBand = event.clientY >= paneRect.top && event.clientY <= navRect.bottom + 24;
      const next = inVerticalBand && nextTurnNavReveal(nearLeftRef.current, event.clientX - paneRect.left);
      if (next !== nearLeftRef.current) {
        nearLeftRef.current = next;
        setNearLeft(next);
      }
    };
    const onPointerLeave = () => {
      if (nearLeftRef.current) {
        nearLeftRef.current = false;
        setNearLeft(false);
      }
      setRailHovered(false);
      setHoveredIndex(null);
    };

    pane.addEventListener("pointermove", onPointerMove, { passive: true });
    pane.addEventListener("pointerleave", onPointerLeave);
    return () => {
      pane.removeEventListener("pointermove", onPointerMove);
      pane.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  useEffect(() => {
    if (!visible) setHoveredIndex(null);
  }, [visible]);

  // 对话变短或切换会话导致索引越界时及时收起悬浮卡片。
  useEffect(() => {
    setHoveredIndex((current) => (current !== null && current >= items.length ? null : current));
  }, [items.length]);

  useLayoutEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    syncViewport(rail);
    const observer = new ResizeObserver(() => syncViewport(rail));
    observer.observe(rail);
    return () => observer.disconnect();
  }, [syncViewport]);

  const revealActiveOrFocused = useEffectEvent((activeChanged: boolean) => {
    const preserveFocus = windowed && focusWithin && !activeChanged && focusedIndex !== null;
    revealRow(preserveFocus ? focusedIndex : activeTabStop, items.length);
  });
  useLayoutEffect(() => {
    const activeChanged = previousActive.current !== activeTabStop;
    previousActive.current = activeTabStop;
    revealActiveOrFocused(activeChanged);
  }, [activeTabStop, visible, items.length, viewport.height]);

  useLayoutEffect(() => {
    if (!pendingFocus) return;
    const { index, id } = pendingFocus;
    const rail = railRef.current;
    const target = items[index]?.id === id ? findDot(rail, index) : null;
    if (rail?.contains(document.activeElement) && target) {
      revealRow(index, items.length);
      target.focus({ preventScroll: true });
      if (target === document.activeElement) {
        setFocused(pendingFocus);
        setFocusWithin(true);
        setHoveredIndex(index);
      }
    }
    setPendingFocus(null);
  }, [pendingFocus, items, revealRow]);

  const hoveredTop = hoveredIndex === null ? -TURN_NAV_ROW_HEIGHT : turnNavRailRowTop(hoveredIndex);
  const hoveredItem = visible && hoveredIndex !== null && viewport.height > 0 &&
    hoveredTop < viewport.top + viewport.height && hoveredTop + TURN_NAV_ROW_HEIGHT > viewport.top
    ? items[hoveredIndex] ?? null : null;
  const formattedTime = hoveredItem ? formatTurnTime(hoveredItem.timestamp) : null;

  useLayoutEffect(() => {
    if (!hoveredItem || hoveredIndex === null) return;
    const nav = navRef.current;
    const dot = findDot(railRef.current, hoveredIndex);
    const popover = popoverRef.current;
    if (!nav || !dot || !popover) return;
    const navRect = nav.getBoundingClientRect();
    const dotRect = dot.getBoundingClientRect();
    const dotCenterY = dotRect.top + dotRect.height / 2 - navRect.top;
    const { top } = positionTurnNavPopover({
      dotCenterY,
      popoverHeight: popover.offsetHeight,
      railHeight: navRect.height,
    });
    setPopoverTop(top);
  }, [hoveredItem, hoveredIndex, viewport]);

  const moveFocus = (nextIndex: number) => {
    const index = Math.max(0, Math.min(items.length - 1, nextIndex));
    const item = items[index];
    if (item) setPendingFocus({ index, id: item.id });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocus(index + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocus(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      moveFocus(0);
    } else if (event.key === "End") {
      event.preventDefault();
      moveFocus(items.length - 1);
    } else if (event.key === "Escape") {
      setHoveredIndex(null);
      setFocusWithin(false);
    }
  };

  return (
    <nav
      ref={navRef}
      className="turn-nav"
      data-visible={visible ? "true" : undefined}
      aria-label={tr("对话轮次导航", "Conversation turn navigation")}
    >
      <div
        ref={railRef}
        className="turn-nav-rail"
        data-windowed={windowed || undefined}
        style={railStyle}
        onScroll={(event) => syncViewport(event.currentTarget)}
        onMouseEnter={() => setRailHovered(true)}
        onMouseLeave={() => {
          setRailHovered(false);
          setHoveredIndex(null);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setFocused(null);
            setFocusWithin(false);
            setHoveredIndex(null);
          }
        }}
      >
        <div className="turn-nav-track" style={windowed ? { height: items.length * TURN_NAV_ROW_HEIGHT } : undefined}>
          {indices.map((index) => {
            const item = items[index]!;
            const active = index === activeIndex;
            const hovered = index === hoveredIndex;
            return (
              <button
                key={item.id}
                type="button"
                className="turn-nav-item"
                style={windowed ? { top: index * TURN_NAV_ROW_HEIGHT } : undefined}
                data-turn-index={index}
                data-active={active ? "true" : undefined}
                data-hovered={hovered ? "true" : undefined}
                aria-current={active ? "true" : undefined}
                aria-label={trf("第 {0} 轮：{1}", "Turn {0}: {1}", index + 1, item.prompt)}
                tabIndex={index === tabStop ? 0 : -1}
                onPointerEnter={(event) => {
                  if (event.pointerType !== "touch") {
                    setRailHovered(true);
                    setHoveredIndex(index);
                  }
                }}
                onFocus={(event) => {
                  setFocused({ index, id: item.id });
                  if (event.currentTarget.matches(":focus-visible")) {
                    setFocusWithin(true);
                    setHoveredIndex(index);
                    revealRow(index, items.length);
                  }
                }}
                onKeyDown={(event) => handleKeyDown(event, index)}
                onClick={() => onJump(item.id, index)}
              >
                <span className="turn-nav-dot" aria-hidden="true" />
              </button>
            );
          })}
        </div>
      </div>
      {hoveredItem ? (
        <div
          ref={popoverRef}
          className="turn-nav-popover"
          role="tooltip"
          style={{ top: popoverTop }}
        >
          <div className="turn-nav-popover-prompt">{hoveredItem.prompt}</div>
          {hoveredItem.replyPreview ? (
            <div className="turn-nav-popover-reply">{hoveredItem.replyPreview}</div>
          ) : null}
          <div className="turn-nav-popover-meta">
            <span>{trf("第 {0} / {1} 轮", "{0} of {1}", hoveredItem.index + 1, items.length)}</span>
            {formattedTime && hoveredItem.timestamp !== null ? (
              <time dateTime={new Date(hoveredItem.timestamp).toISOString()}>{formattedTime}</time>
            ) : null}
          </div>
        </div>
      ) : null}
    </nav>
  );
});

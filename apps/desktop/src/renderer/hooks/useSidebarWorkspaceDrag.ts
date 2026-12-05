import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { WorkspacePlacement } from "../components/workspace-group-order";

type DragSource = { kind: "workspace"; id: string; section: string } | { kind: "section"; id: string };
type DropTarget = { section: string; cwd?: string; placement: WorkspacePlacement };

const dragThreshold = 5;
const scrollEdge = 32;

export function useSidebarWorkspaceDrag(
  scrollArea: RefObject<HTMLDivElement | null>,
  emptySectionArea: RefObject<HTMLElement | null>,
  onDrop: (source: DragSource, target: DropTarget) => void,
) {
  const [preview, setPreview] = useState<{ source: DragSource; target: DropTarget | null } | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const suppressClick = useRef(false);
  const commit = useRef(onDrop);
  useLayoutEffect(() => { commit.current = onDrop; });
  const cancel = useCallback(() => stop.current?.(), []);

  const start = (event: ReactPointerEvent<HTMLButtonElement>, source: DragSource) => {
    if (!event.isPrimary || event.button !== 0 || event.ctrlKey || event.pointerType === "touch" || stop.current) return;
    const scroller = scrollArea.current;
    if (!scroller) return;
    const handle = event.currentTarget;
    const { pointerId, clientX: startX, clientY: startY } = event;
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    let active = false;
    let frame = 0;
    let point = { x: startX, y: startY };
    let target: DropTarget | null = null;

    const sourceExists = () => handle.isConnected && !handle.closest("[inert]");
    const hitTest = (position: typeof point): DropTarget | null => {
      const hit = document.elementFromPoint(position.x, position.y);
      if (!hit || (!scroller.contains(hit) && !emptySectionArea.current?.contains(hit)) || hit.closest("[inert], .workspace-hover-card")) return null;
      const section = hit.closest<HTMLElement>("[data-sidebar-section]")?.dataset.sidebarSection;
      if (section === undefined) return null;
      const relativeTo = (selector: string): WorkspacePlacement => {
        const rect = hit.closest(selector)?.getBoundingClientRect();
        return rect && position.y < rect.top + rect.height / 2 ? "before" : "after";
      };
      if (source.kind === "section") return section === "pinned" || section === source.id ? null : { section, placement: relativeTo(".sidebar-section-heading") };
      const cwd = hit.closest<HTMLElement>("[data-workspace-cwd]")?.dataset.workspaceCwd;
      if (cwd !== undefined) return cwd === source.id ? null : { section, cwd, placement: relativeTo(".session-group-row") };
      return section === source.section ? null : { section, placement: "before" };
    };
    const finish = () => {
      stop.current = null;
      listeners.abort();
      cancelAnimationFrame(frame);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      if (active) setPreview(null);
    };
    const updatePreview = () => {
      const next = hitTest(point);
      if (target?.section === next?.section && target?.cwd === next?.cwd && target?.placement === next?.placement) return;
      target = next;
      setPreview({ source, target });
    };
    const tick = () => {
      if (!sourceExists()) { finish(); return; }
      const bounds = scroller.getBoundingClientRect();
      if (point.x >= bounds.left && point.x < bounds.right && point.y >= bounds.top && point.y < bounds.bottom) {
        const edge = Math.min(scrollEdge, bounds.height / 2);
        const delta = Math.max(0, point.y - bounds.bottom + edge) - Math.max(0, bounds.top + edge - point.y);
        if (delta) scroller.scrollTop += Math.sign(delta) * Math.ceil(Math.abs(delta) / 3);
      }
      updatePreview();
      frame = requestAnimationFrame(tick);
    };

    stop.current = finish;
    window.addEventListener("pointermove", move => {
      if (move.pointerId !== pointerId) return;
      if (!(move.buttons & 1) || !sourceExists()) { finish(); return; }
      point = { x: move.clientX, y: move.clientY };
      if (!active) {
        if (Math.hypot(point.x - startX, point.y - startY) < dragThreshold) return;
        handle.setPointerCapture(pointerId);
        active = true;
        suppressClick.current = true;
        target = hitTest(point);
        setPreview({ source, target });
        frame = requestAnimationFrame(tick);
      } else {
        updatePreview();
      }
      move.preventDefault();
    }, options);
    window.addEventListener("pointerup", up => {
      if (up.pointerId !== pointerId || up.button !== 0) return;
      const drop = active && sourceExists() ? hitTest({ x: up.clientX, y: up.clientY }) : null;
      finish();
      if (drop) commit.current(source, drop);
    }, options);
    const cancelPointer = (cancelEvent: PointerEvent) => { if (cancelEvent.pointerId === pointerId) finish(); };
    window.addEventListener("pointercancel", cancelPointer, options);
    handle.addEventListener("lostpointercapture", lost => {
      if (lost.target === handle && lost instanceof PointerEvent) cancelPointer(lost);
    }, options);
    window.addEventListener("blur", finish, { signal: listeners.signal });
    document.addEventListener("visibilitychange", () => { if (document.hidden) finish(); }, options);
    window.addEventListener("keydown", key => {
      if (key.key !== "Escape" || !active) return;
      key.preventDefault();
      key.stopPropagation();
      finish();
    }, options);
  };

  const onPointerDownCapture = (event: ReactPointerEvent) => {
    if (event.isPrimary && event.button === 0) suppressClick.current = false;
  };
  const onClickCapture = (event: ReactMouseEvent) => {
    if (event.detail === 0 || !suppressClick.current) return;
    suppressClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  };
  return { preview, start, cancel, onPointerDownCapture, onClickCapture };
}

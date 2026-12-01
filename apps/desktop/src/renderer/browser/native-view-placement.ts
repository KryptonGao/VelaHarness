import type { BrowserUiCommand } from "@vela/shared";

export type NativeViewBounds = NonNullable<Extract<BrowserUiCommand, { type: "place-native" }>["bounds"]>;

interface Edges { left: number; top: number; right: number; bottom: number }

const hiddenViewport = '[hidden], [inert], [aria-hidden="true"]';
const modalSurfaces = 'dialog:modal, [aria-modal="true"], .sheet-backdrop, .settings-stage';
const resizeHandles = '.workbench-split-handle, .workbench-panel > .sidebar-resize-handle';
const floatingSurfaces = '[data-floating-chat], .floating-chat-restore, .floating-environment, .window-toast, .button-tooltip';
const menus = '[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], .dock-popover, .settings-menu, .turn-nav-popover, :popover-open:not(.window-toast-stack, .button-tooltip)';

function intersect(first: Edges, second: Edges): Edges {
  return { left: Math.max(first.left, second.left), top: Math.max(first.top, second.top),
    right: Math.min(first.right, second.right), bottom: Math.min(first.bottom, second.bottom) };
}

function hasArea(rect: Edges): boolean {
  return rect.right > rect.left && rect.bottom > rect.top;
}

function area(rect: Edges): number {
  return hasArea(rect) ? (rect.right - rect.left) * (rect.bottom - rect.top) : 0;
}

function avoid(bounds: Edges, obstacle: Edges, gap: number): Edges {
  const overlap = intersect(bounds, { left: obstacle.left - gap, top: obstacle.top - gap,
    right: obstacle.right + gap, bottom: obstacle.bottom + gap });
  if (!hasArea(overlap)) return bounds;
  const candidates = [
    { ...bounds, bottom: overlap.top }, { ...bounds, right: overlap.left },
    { ...bounds, top: overlap.bottom }, { ...bounds, left: overlap.right },
  ];
  return candidates.reduce((largest, candidate) => area(candidate) > area(largest) ? candidate : largest);
}

function paintedRect(element: Element): DOMRect | null {
  if (!element.checkVisibility({ visibilityProperty: true })) return null;
  const rect = element.getBoundingClientRect();
  return hasArea(rect) ? rect : null;
}

function measureNativeBounds(viewportSelector: string): NativeViewBounds | null {
  const { dataset } = document.documentElement;
  if (document.hidden || dataset.resizing === "true" || dataset.workbenchDragging === "true" ||
    dataset.viewTransition !== undefined || document.querySelector(".workbench-drag-surface, [data-float-resizing]")) return null;

  for (const modal of document.querySelectorAll(modalSurfaces)) if (paintedRect(modal)) return null;
  for (const viewport of document.querySelectorAll(viewportSelector)) {
    if (viewport.closest(hiddenViewport)) continue;
    const rect = paintedRect(viewport);
    if (!rect) continue;
    let bounds = intersect(rect, { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight });
    const clip = viewport.closest(".workbench-clip");
    if (clip && clip.getClientRects().length) bounds = intersect(bounds, clip.getBoundingClientRect());

    for (const handle of document.querySelectorAll(resizeHandles)) {
      const obstacle = paintedRect(handle);
      if (obstacle) bounds = avoid(bounds, obstacle, 0);
    }
    for (const overlay of document.querySelectorAll(floatingSurfaces)) {
      const obstacle = paintedRect(overlay);
      if (obstacle) bounds = avoid(bounds, obstacle, 8);
    }
    for (const menu of document.querySelectorAll(menus)) {
      const obstacle = paintedRect(menu);
      if (obstacle && hasArea(intersect(bounds, obstacle))) return null;
    }
    const left = Math.ceil(bounds.left), top = Math.ceil(bounds.top);
    const width = Math.floor(bounds.right) - left, height = Math.floor(bounds.bottom) - top;
    return width > 0 && height > 0 ? { x: left, y: top, width, height } : null;
  }
  return null;
}

export function sameNativeBounds(previous: NativeViewBounds | null | undefined, next: NativeViewBounds | null): boolean {
  return previous === next || !!previous && !!next && previous.x === next.x && previous.y === next.y &&
    previous.width === next.width && previous.height === next.height;
}

export function trackNativeViewPlacement(tabId: string, place: (bounds: NativeViewBounds | null) => void): () => void {
  let draggingPointer: number | null = null;
  const viewportSelector = `[data-browser-viewport="${CSS.escape(tabId)}"]`;
  const measure = () => place(draggingPointer === null ? measureNativeBounds(viewportSelector) : null);
  let frame = requestAnimationFrame(function tick() {
    measure();
    frame = requestAnimationFrame(tick);
  });
  const rootObserver = new MutationObserver(measure);
  rootObserver.observe(document.documentElement, { attributeFilter: ["data-resizing", "data-workbench-dragging", "data-view-transition"] });
  const startDrag = (event: PointerEvent) => {
    if (!(event.target instanceof Element) || !event.target.matches(".floating-chat-header, .floating-chat-resize")) return;
    draggingPointer = event.pointerId;
    measure();
  };
  const stopDrag = (event: PointerEvent) => {
    if (event.pointerId !== draggingPointer) return;
    draggingPointer = null;
    measure();
  };
  document.addEventListener("gotpointercapture", startDrag, true);
  document.addEventListener("lostpointercapture", stopDrag, true);
  document.addEventListener("visibilitychange", measure);
  return () => {
    cancelAnimationFrame(frame);
    rootObserver.disconnect();
    document.removeEventListener("gotpointercapture", startDrag, true);
    document.removeEventListener("lostpointercapture", stopDrag, true);
    document.removeEventListener("visibilitychange", measure);
    place(null);
  };
}

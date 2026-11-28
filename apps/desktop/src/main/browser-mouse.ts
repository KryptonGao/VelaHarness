import { BrowserCdpError } from "./browser-cdp-error";

/** CDP `button` names and their `buttons` bitmask values. */
export const MOUSE_BUTTONS = { left: 1, right: 2, middle: 4, back: 8, forward: 16 } as const;
export type MouseButton = keyof typeof MOUSE_BUTTONS;
export interface Point { x: number; y: number }

/** CDP modifier bits; shared by keyboard `press` and mouse options. */
export const MODIFIER_FLAGS: Record<string, number> = {
  Alt: 1, Control: 2, Meta: 4, Shift: 8, ControlOrMeta: process.platform === "darwin" ? 4 : 2,
};

export const MAX_CLICK_COUNT = 3;
export const MAX_DRAG_POINTS = 100;
export const MAX_DRAG_STEPS = 50;
export const MAX_DRAG_EVENTS = 500;
export const MAX_WHEEL_DELTA = 100000;
export const DEFAULT_TIMEOUT_MS = 3000;
export const MAX_TIMEOUT_MS = 30000;

const invalid = (message: string) => new BrowserCdpError("INVALID_ARGUMENT", message);

/** Rejects non-objects and unknown keys, so an unsupported option can never be silently dropped. */
export function checkOptions(value: unknown, allowed: readonly string[], method: string): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw invalid(`${method} options must be an object`);
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) throw invalid(`${method} does not support the option "${key}" (supported: ${allowed.join(", ") || "none"})`);
  }
  return value as Record<string, unknown>;
}
export function checkArgCount(args: unknown[], max: number, method: string): void {
  if (args.length > max) throw invalid(`${method} accepts at most ${max} argument${max === 1 ? "" : "s"}`);
}
export function parseButton(value: unknown): MouseButton {
  if (value === undefined) return "left";
  if (typeof value !== "string" || !Object.hasOwn(MOUSE_BUTTONS, value)) throw invalid(`button must be one of ${Object.keys(MOUSE_BUTTONS).join(", ")}`);
  return value as MouseButton;
}
export function parseClickCount(value: unknown): number {
  if (value === undefined) return 1;
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > MAX_CLICK_COUNT) throw invalid(`clickCount must be an integer from 1 to ${MAX_CLICK_COUNT}`);
  return value as number;
}
export function parseModifiers(value: unknown): number {
  if (value === undefined) return 0;
  if (!Array.isArray(value)) throw invalid("modifiers must be an array of Alt, Control, Meta, Shift or ControlOrMeta");
  let mask = 0;
  for (const name of value) {
    if (typeof name !== "string" || !Object.hasOwn(MODIFIER_FLAGS, name)) throw invalid(`Unknown modifier ${String(name)}`);
    mask |= MODIFIER_FLAGS[name]!;
  }
  return mask;
}
const finite = (value: unknown, label: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) throw invalid(`${label} must be a finite number`);
  return value;
};
export function parsePoint(x: unknown, y: unknown, label = "coordinates"): Point {
  return { x: finite(x, `${label} x`), y: finite(y, `${label} y`) };
}
/** Offset inside an element, measured from its top-left corner. */
export function parsePosition(value: unknown): Point | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid("position must be an object with x and y");
  checkOptions(value, ["x", "y"], "position");
  return parsePoint((value as Point).x, (value as Point).y, "position");
}
export function parseWheelDelta(value: unknown, label: string): number {
  if (value === undefined) return 0;
  const delta = finite(value, label);
  if (Math.abs(delta) > MAX_WHEEL_DELTA) throw invalid(`${label} must be within ±${MAX_WHEEL_DELTA}`);
  return delta;
}
export function parseDragPath(value: unknown, steps: number): Point[] {
  if (!Array.isArray(value) || value.length < 2) throw invalid("drag path must be an array of at least two {x, y} points");
  if (value.length > MAX_DRAG_POINTS) throw invalid(`drag path accepts at most ${MAX_DRAG_POINTS} points`);
  const points = value.map((point, index) => {
    if (!point || typeof point !== "object" || Array.isArray(point)) throw invalid(`drag point ${index} must be an object with x and y`);
    checkOptions(point, ["x", "y"], `drag point ${index}`);
    return parsePoint((point as Point).x, (point as Point).y, `drag point ${index}`);
  });
  if ((points.length - 1) * steps > MAX_DRAG_EVENTS) throw invalid(`drag would send more than ${MAX_DRAG_EVENTS} move events; use fewer points or steps`);
  return points;
}
export function parseDragSteps(value: unknown): number {
  if (value === undefined) return 5;
  if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > MAX_DRAG_STEPS) throw invalid(`steps must be an integer from 1 to ${MAX_DRAG_STEPS}`);
  return value as number;
}
/** Intermediate pointer positions along each segment; the final point of each segment is exact. */
export function interpolatePath(points: Point[], steps: number): Point[] {
  const out: Point[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    for (let s = 1; s <= steps; s++) out.push(s === steps ? b : { x: a.x + (b.x - a.x) * s / steps, y: a.y + (b.y - a.y) * s / steps });
  }
  return out;
}
/** How long a locator operation may wait for the element to become ready, in milliseconds. */
export function parseTimeout(value: unknown, fallback = DEFAULT_TIMEOUT_MS): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_TIMEOUT_MS) throw invalid(`timeout must be a number of milliseconds from 0 to ${MAX_TIMEOUT_MS}`);
  return value;
}

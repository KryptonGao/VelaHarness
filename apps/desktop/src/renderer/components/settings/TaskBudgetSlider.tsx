import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { LiquidGlassSlider } from "../liquid-glass";

const thumb = 16;

function keyIndex(key: string, value: number, max: number): number | undefined {
  switch (key) {
    case "ArrowRight": case "ArrowUp": return Math.min(max, value + 1);
    case "ArrowLeft": case "ArrowDown": return Math.max(0, value - 1);
    case "PageUp": return Math.min(max, value + 3);
    case "PageDown": return Math.max(0, value - 3);
    case "Home": return 0;
    case "End": return max;
    default: return undefined;
  }
}

interface GlassDrag {
  input: HTMLInputElement;
  pointerId: number;
  index?: number;
}

/**
 * 档位滑块：滑块和进度会顺滑地滑向目标档位（点击轨道、拖动、键盘都一样），
 * 拖动时贴着最近的档位走，松手或按键结束后才提交。
 */
export function TaskBudgetSlider({ label, valueText, max, value, disabled, continuous, onChange, onCommit }: {
  label: string;
  valueText: string;
  /** 最大档位序号，最小为 0。 */
  max: number;
  value: number;
  disabled: boolean;
  /** 档位很密(如 0–100)时,拖动中滑块和进度直接贴着指针,不做滑向目标的缓动,否则会落后于手。 */
  continuous?: boolean;
  onChange: (index: number) => void;
  onCommit: (index?: number) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const glassDrag = useRef<GlassDrag | null>(null);
  const glassKeyIndex = useRef<number | undefined>(undefined);

  function beginGlassDrag(event: PointerEvent<HTMLInputElement>): void {
    const input = event.currentTarget;
    if (input.disabled || event.button !== 0 || glassDrag.current?.input.isConnected) return;
    input.setPointerCapture(event.pointerId);
    glassDrag.current = { input, pointerId: event.pointerId };
  }

  function endGlassDrag(event: PointerEvent<HTMLInputElement>): void {
    const drag = glassDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    window.setTimeout(() => {
      if (glassDrag.current !== drag) return;
      glassDrag.current = null;
      if (drag.input.isConnected && !drag.input.disabled) onCommit(drag.index);
    }, 0);
  }

  function changeGlassValue(next: number): void {
    const drag = glassDrag.current;
    const pointerPreview = drag?.input.isConnected;
    if (pointerPreview) drag.index = next;
    onChange(next);
    if (!pointerPreview) onCommit(next);
  }

  function onGlassKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    const next = keyIndex(event.key, glassKeyIndex.current ?? value, max);
    if (disabled || next === undefined) return;
    event.preventDefault();
    glassKeyIndex.current = next;
    onChange(next);
  }

  function onGlassKeyUp(event: KeyboardEvent<HTMLInputElement>): void {
    if (disabled || keyIndex(event.key, value, max) === undefined) return;
    const next = glassKeyIndex.current;
    glassKeyIndex.current = undefined;
    if (next !== undefined) onCommit(next);
  }

  function indexAt(clientX: number): number {
    const box = rail.current?.getBoundingClientRect();
    if (!box || box.width <= thumb) return value;
    const ratio = Math.min(1, Math.max(0, (clientX - box.left - thumb / 2) / (box.width - thumb)));
    return Math.round(ratio * max);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>): void {
    if (disabled || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    setDragging(true);
    onChange(indexAt(event.clientX));
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>): void {
    if (!dragging) return;
    const next = indexAt(event.clientX);
    if (next !== value) onChange(next);
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>): void {
    if (!dragging) return;
    setDragging(false);
    event.currentTarget.releasePointerCapture(event.pointerId);
    onCommit();
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const next = keyIndex(event.key, value, max);
    if (disabled || next === undefined) return;
    event.preventDefault();
    onChange(next);
  }

  const keyCommit = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!disabled && keyIndex(event.key, value, max) !== undefined) onCommit();
  };

  const fallback = (
    <div
      className="tb-slider"
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      aria-disabled={disabled || undefined}
      data-dragging={dragging ? "true" : undefined}
      data-disabled={disabled ? "true" : undefined}
      data-continuous={continuous ? "true" : undefined}
      style={{ "--r": max > 0 ? value / max : 0 } as CSSProperties}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      onKeyUp={keyCommit}
    >
      <div className="tb-slider-rail" ref={rail}>
        <span className="tb-slider-fill" />
        <span className="tb-slider-thumb" />
      </div>
    </div>
  );
  return <LiquidGlassSlider
    className="tb-slider-glass"
    aria-label={label}
    aria-valuetext={valueText}
    min={0}
    max={max}
    step={1}
    value={value}
    disabled={disabled}
    onValueChange={changeGlassValue}
    onPointerDownCapture={beginGlassDrag}
    onPointerUp={endGlassDrag}
    onPointerCancel={endGlassDrag}
    onKeyDown={onGlassKeyDown}
    onKeyUp={onGlassKeyUp}
    onBlur={() => { glassKeyIndex.current = undefined; }}
    fallback={fallback}
  />;
}

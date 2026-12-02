import { lazy, Suspense, useCallback, useRef } from "react";
import type { FocusEvent, KeyboardEvent, PointerEvent } from "react";
import { useLiquidGlassScheme } from "./liquid-glass";
import "./liquid-glass-choice.css";

const GlassSegments = lazy(() => import("glisse").then(({ SegmentedControl }) => ({ default: SegmentedControl })));
const radios = (group: HTMLDivElement) => Array.from(group.querySelectorAll<HTMLButtonElement>('button[role="radio"]'));

export function LiquidGlassChoice<Value extends string>({ appearance, label, value, options, onChange, disabled, onPreview }: {
  appearance: "settings" | "onboarding";
  label: string;
  value: Value;
  options: readonly { id: Value; label: string }[];
  onChange: (value: Value) => void;
  disabled?: boolean;
  onPreview?: (value: Value | null) => void;
}) {
  const scheme = useLiquidGlassScheme();
  const focusIndex = useRef(-1);
  const groupRef = useCallback((group: HTMLDivElement | null) => {
    if (!group) return;
    const owner = group.ownerDocument;
    const index = focusIndex.current;
    focusIndex.current = -1;
    if (index >= 0 && owner.activeElement === owner.body) {
      const buttons = radios(group);
      (buttons[index] ?? buttons.find(button => button.getAttribute("aria-checked") === "true"))?.focus({ preventScroll: true });
    }
    return () => {
      focusIndex.current = radios(group).findIndex(button => button === owner.activeElement);
    };
  }, []);
  const baseClass = appearance === "settings" ? "settings-segment" : "ob-seg";
  const clearPreview = onPreview ? () => onPreview(null) : undefined;
  const native = (
    <div ref={groupRef} className={baseClass} role="radiogroup" aria-label={label}
      onPointerLeave={clearPreview} onBlur={clearPreview}>
      {options.map(option => {
        const selected = value === option.id;
        return (
          <button key={option.id} type="button" role="radio" aria-checked={selected} disabled={disabled}
            className={appearance === "settings" ? `settings-segment-item${selected ? " active" : ""}` : selected ? "on" : ""}
            onClick={() => onChange(option.id)}
            onPointerEnter={onPreview ? () => onPreview(option.id) : undefined}
            onFocus={onPreview ? () => onPreview(option.id) : undefined}>
            {option.label}
          </button>
        );
      })}
    </div>
  );
  if (!scheme || options.length === 0) return native;

  function preview(event: FocusEvent<HTMLDivElement> | PointerEvent<HTMLDivElement>) {
    const target = event.target instanceof Element ? event.target.closest('button[role="radio"]') : null;
    if (!target || (event.type === "pointerover" && event.relatedTarget instanceof Node && target.contains(event.relatedTarget))) return;
    const option = options[radios(event.currentTarget).findIndex(button => button === target)];
    if (option && !disabled) onPreview?.(option.id);
  }

  function moveVertically(event: KeyboardEvent<HTMLDivElement>) {
    if (disabled || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
    const buttons = radios(event.currentTarget);
    const index = buttons.findIndex(button => button === event.target);
    if (index < 0) return;
    event.preventDefault();
    const next = (index + (event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length;
    onChange(options[next].id);
    buttons[next].focus();
  }

  return (
    <Suspense fallback={native}>
      <fieldset className={`vela-glass-choice ${baseClass}-glass`} data-theme={scheme} disabled={disabled}>
        <GlassSegments ref={groupRef} aria-label={label} aria-disabled={disabled || undefined}
          size={appearance === "settings" ? "sm" : "md"} value={value}
          items={options.map(option => ({ value: option.id, label: <span className="vela-glass-choice-label overflow-fade-text" title={option.label}>{option.label}</span> }))}
          onValueChange={next => {
            const option = options.find(option => option.id === next);
            if (!disabled && option) onChange(option.id);
          }}
          onPointerOver={onPreview ? preview : undefined} onPointerLeave={clearPreview}
          onFocus={onPreview ? preview : undefined} onBlur={clearPreview}
          onKeyDown={moveVertically} />
      </fieldset>
    </Suspense>
  );
}

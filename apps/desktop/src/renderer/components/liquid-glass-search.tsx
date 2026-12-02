import { useCallback, useEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactElement, type ReactNode, type RefObject } from "react";
import type { SearchField } from "glisse";
import { useLiquidGlassScheme } from "./liquid-glass";
import { Icon } from "./icons";
import type { ColorScheme } from "../themes";
import "./liquid-glass-search.css";

let loadedSearchField: typeof SearchField | undefined;
let searchFieldImport: Promise<typeof SearchField> | undefined;

function loadSearchField() {
  return searchFieldImport ??= import("glisse").then(({ SearchField }) => loadedSearchField = SearchField);
}

function useSearchFieldRef(inputRef: RefObject<HTMLInputElement | null>) {
  const selection = useRef<{
    input: HTMLInputElement;
    start: number | null;
    end: number | null;
    direction: HTMLInputElement["selectionDirection"];
  } | null>(null);
  return useCallback((input: HTMLInputElement | null) => {
    if (!input) return;
    inputRef.current = input;
    const previous = selection.current;
    selection.current = null;
    if (previous && previous.input !== input && input.ownerDocument.activeElement === input.ownerDocument.body) {
      input.focus({ preventScroll: true });
      input.setSelectionRange(previous.start, previous.end, previous.direction ?? undefined);
    }
    return () => {
      selection.current = input.ownerDocument.activeElement === input ? {
        input, start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection,
      } : null;
      inputRef.current = null;
    };
  }, [inputRef]);
}

type SearchInputProps = Omit<ComponentPropsWithoutRef<"input">,
  "className" | "style" | "type" | "size" | "defaultValue" | "value" | "onChange" | "onCompositionStart" | "onCompositionEnd" | "onBlur">;

type LiquidGlassSearchFieldProps = SearchInputProps & {
  inputRef: RefObject<HTMLInputElement | null>;
  className: string;
  value: string;
  onValueChange: (value: string) => void;
  size: "sm" | "md" | "lg";
  clearLabel: string;
  nativeInputClassName?: string;
  nativeClearClassName?: string;
  renderNative: (input: ReactElement, clear: ReactElement | null) => ReactNode;
};

export function LiquidGlassSearchField({
  inputRef, className, value, onValueChange, size, clearLabel, nativeInputClassName, nativeClearClassName,
  renderNative, ...inputProps
}: LiquidGlassSearchFieldProps) {
  const scheme = useLiquidGlassScheme();
  const enabled = scheme !== null;
  const [GlassSearchField, setGlassSearchField] = useState(() => loadedSearchField);
  const [composition, setComposition] = useState<{ scheme: ColorScheme | null } | null>(null);
  const fieldScheme = composition ? composition.scheme : scheme;
  const ref = useSearchFieldRef(inputRef);

  useEffect(() => {
    if (!enabled || GlassSearchField) return;
    let active = true;
    void loadSearchField().then((Field) => { if (active) setGlassSearchField(() => Field); }, () => undefined);
    return () => { active = false; };
  }, [enabled, GlassSearchField]);

  function endComposition() {
    if (!composition) return;
    requestAnimationFrame(() => setComposition((current) => current === composition ? null : current));
  }

  const props = {
    ...inputProps,
    value,
    ref,
    onCompositionStart: () => setComposition({ scheme: GlassSearchField ? fieldScheme : null }),
    onCompositionEnd: endComposition,
    onBlur: endComposition,
  };

  function clearButton(buttonClassName: string) {
    if (!value) return null;
    return <button type="button" className={buttonClassName} aria-label={clearLabel} title={clearLabel}
      onClick={() => { onValueChange(""); inputRef.current?.focus(); }}>
      <Icon name="close" size={12} />
    </button>;
  }

  if (!fieldScheme || !GlassSearchField) {
    return renderNative(
      <input {...props} type="text" className={nativeInputClassName} onChange={(event) => onValueChange(event.currentTarget.value)} />,
      nativeClearClassName ? clearButton(nativeClearClassName) : null,
    );
  }
  return <div className="vela-glass-search-theme" data-theme={fieldScheme}>
    <GlassSearchField {...props} size={size} className={`vela-glass-search ${className}`} icon={<Icon name="search" />}
      onValueChange={onValueChange} clearable={false} trailing={clearButton("vela-glass-search-clear")} />
  </div>;
}

import {
  cloneElement, createContext, lazy, Suspense, useCallback, useContext, useRef,
  type ReactElement, type ReactNode, type Ref, type RefAttributes, type RefObject,
} from "react";
import type { ButtonProps, SliderProps, SwitchProps } from "glisse";
import type { ColorScheme } from "../themes";

export const LiquidGlassContext = createContext<ColorScheme | null>(null);
export const useLiquidGlassScheme = () => useContext(LiquidGlassContext);

const GlassButton = lazy(() => import("glisse").then(({ Button }) => ({ default: Button })));
const GlassSwitch = lazy(() => import("glisse").then(({ Switch }) => ({ default: Switch })));
const GlassSlider = lazy(() => import("glisse").then(({ Slider }) => ({ default: Slider })));

function useControlRef<Element extends HTMLElement>(restoreFocus: RefObject<boolean>, ref?: Ref<Element>) {
  return useCallback((control: Element | null) => {
    if (!control) return;
    const owner = control.ownerDocument;
    if (restoreFocus.current && owner.activeElement === owner.body) control.focus({ preventScroll: true });
    restoreFocus.current = false;
    const cleanup = typeof ref === "function" ? ref(control) : undefined;
    if (ref && typeof ref !== "function") ref.current = control;
    return () => {
      restoreFocus.current = owner.activeElement === control;
      if (cleanup) cleanup();
      else if (typeof ref === "function") ref(null);
      else if (ref) ref.current = null;
    };
  }, [restoreFocus, ref]);
}

type NativeControl = ReactElement<RefAttributes<HTMLElement>>;

function useControlSwap<Element extends HTMLElement>(fallback: NativeControl, ref?: Ref<Element>) {
  const restoreFocus = useRef(false);
  const nativeRef = useControlRef(restoreFocus, fallback.props.ref);
  const glassRef = useControlRef(restoreFocus, ref);
  return { native: cloneElement(fallback, { ref: nativeRef }), glassRef };
}

type ActionProps = Omit<ButtonProps, "loading" | "destructive" | "tint"> & RefAttributes<HTMLButtonElement> & {
  nativeClassName?: string;
  nativeIcon?: ReactNode;
};

export function LiquidGlassButton({ nativeClassName, nativeIcon, icon, children, className, size = "md", variant, type = "button", ref, ...props }: ActionProps) {
  const scheme = useLiquidGlassScheme();
  const { native, glassRef } = useControlSwap(
    <button {...props} type={type} ref={ref} className={[nativeClassName, className].filter(Boolean).join(" ") || undefined}>
      {nativeIcon ?? icon}{children}
    </button>, ref,
  );
  if (!scheme) return native;
  return <Suspense fallback={native}>
    <GlassButton {...props} ref={glassRef} type={type} icon={icon} variant={variant} size={size}
      data-theme={scheme} className={`vela-glass-button${className ? ` ${className}` : ""}`}>{children}</GlassButton>
  </Suspense>;
}

export function LiquidGlassSwitch({ fallback, status, ref, className, ...props }: SwitchProps & RefAttributes<HTMLButtonElement> & {
  fallback: NativeControl;
  status?: ReactNode;
}) {
  const scheme = useLiquidGlassScheme();
  const { native, glassRef } = useControlSwap(fallback, ref);
  if (!scheme) return native;
  return <Suspense fallback={native}>
    <GlassSwitch {...props} ref={glassRef} data-theme={scheme} className={`vela-glass-switch${className ? ` ${className}` : ""}`} />
    {status}
  </Suspense>;
}

export function LiquidGlassSlider({ fallback, ref, className, ...props }: SliderProps & RefAttributes<HTMLInputElement> & {
  fallback: NativeControl;
}) {
  const scheme = useLiquidGlassScheme();
  const { native, glassRef } = useControlSwap(fallback, ref);
  if (!scheme) return native;
  return <Suspense fallback={native}>
    <div className="vela-glass-slider-theme" data-theme={scheme}>
      <GlassSlider {...props} ref={glassRef} className={`vela-glass-slider${className ? ` ${className}` : ""}`} />
    </div>
  </Suspense>;
}

import { createContext, useContext, useEffect, useState } from "react";
import type { RunningSummaryMode } from "@vela/shared";

export const RunningSummaryModeContext = createContext<RunningSummaryMode>("off");

export function useRunningSummaryMode(): RunningSummaryMode {
  return useContext(RunningSummaryModeContext);
}

/** One runtime subscription per window, shared by its logs and settings page. */
export function useRuntimeRunningSummaryMode(): RunningSummaryMode {
  const [mode, setMode] = useState<RunningSummaryMode>("off");
  useEffect(() => {
    const api = window.vela;
    if (!api?.getRunningSummaryMode) return;
    let acceptInitial = true;
    const unsubscribe = api.onRunningSummaryModeChanged(value => {
      acceptInitial = false;
      setMode(value);
    });
    void api.getRunningSummaryMode().then(value => {
      if (acceptInitial) setMode(value);
    }, () => {});
    return () => { acceptInitial = false; unsubscribe(); };
  }, []);
  return mode;
}

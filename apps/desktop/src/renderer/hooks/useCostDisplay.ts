import { useMemo, useSyncExternalStore } from "react";
import { isPricingCurrency, type CostExchangeRate, type PricingCurrency } from "@vela/shared";
import { createLogger } from "../logger";
import { uiStorage } from "../ui-storage";
import { readStoredState } from "./useStoredState";

const key = "vela.costDisplayCurrency";
const log = createLogger("cost-display");
type DisplayCurrency = PricingCurrency | "original";
const isCurrency = (value: unknown): value is DisplayCurrency => value === "original" || isPricingCurrency(value);

interface DisplayState {
  currency: DisplayCurrency;
  /** Undefined while loading, null if neither Frankfurter nor the cache is available. */
  rate?: CostExchangeRate | null;
}

let state: DisplayState = { currency: readStoredState(key, "original", isCurrency) };
const listeners = new Set<() => void>();
let timer: number | undefined;
let pending = false;

function publish(next: DisplayState) {
  state = next;
  for (const listener of listeners) listener();
}

export async function refreshCostRate() {
  if (state.currency === "original" || pending) return;
  pending = true;
  let rate: CostExchangeRate | null;
  try {
    rate = await window.vela?.getCostExchangeRate() ?? null;
  } catch {
    rate = state.rate ? { ...state.rate, stale: true } : null;
  } finally {
    pending = false;
  }
  publish({ ...state, rate });
}

function refreshVisible() {
  if (!document.hidden) void refreshCostRate();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    void refreshCostRate();
    timer = window.setInterval(refreshVisible, 15 * 60_000);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("online", refreshVisible);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", refreshVisible);
    window.removeEventListener("online", refreshVisible);
  };
}

export function setCostDisplayCurrency(currency: string) {
  if (!isCurrency(currency) || state.currency === currency) return;
  try { uiStorage.setItem(key, JSON.stringify(currency)); }
  catch (error) { log.error("Could not save display currency", error); }
  publish({ ...state, currency });
  void refreshCostRate();
}

const snapshot = () => state;

export function useCostDisplay() {
  const { currency, rate } = useSyncExternalStore(subscribe, snapshot, snapshot);
  const cnyPerUsd = rate?.cnyPerUsd;
  const conversion = useMemo(() => currency !== "original" && cnyPerUsd ? { currency, cnyPerUsd } : undefined,
    [currency, cnyPerUsd]);
  return { currency, rate, conversion };
}

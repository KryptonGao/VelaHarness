import type { CostExchangeRate } from "@vela/shared";
import type { UiStorage } from "./ui-storage";

const endpoint = "https://api.frankfurter.dev/v2/rate/USD/CNY";
const cacheKey = "vela.frankfurter.usdCny";
const refreshMs = 6 * 60 * 60 * 1000;
type Quote = Omit<CostExchangeRate, "stale">;

function parseQuote(raw: unknown): Quote | null {
  if (!raw || typeof raw !== "object") return null;
  const { base, quote, date, rate } = raw as Record<string, unknown>;
  if (base !== "USD" || quote !== "CNY" || typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) return null;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)
    || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return null;
  return { cnyPerUsd: rate, date };
}

/** Only a fixed currency pair leaves the app. Share the quote across all windows. */
export class CostExchangeRates {
  private quote: Quote | null = null;
  private checkedAt = 0;
  private pending?: Promise<CostExchangeRate | null>;

  constructor(
    private readonly storage: Pick<UiStorage, "getItem" | "setItem">,
    private readonly request: (url: string, init: RequestInit) => Promise<Response>,
    private readonly now = Date.now,
  ) {
    try {
      const stored = JSON.parse(storage.getItem(cacheKey) ?? "null");
      this.quote = parseQuote(stored);
      if (this.quote && Number.isFinite(stored.checkedAt)) this.checkedAt = stored.checkedAt;
    } catch { /* A missing or damaged cache can be replaced on demand. */ }
  }

  async get(): Promise<CostExchangeRate | null> {
    const age = this.now() - this.checkedAt;
    if (this.quote && age >= 0 && age < refreshMs) return { ...this.quote, stale: false };
    this.pending ??= this.refresh().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async refresh(): Promise<CostExchangeRate | null> {
    try {
      const response = await this.request(endpoint, {
        credentials: "omit", redirect: "error", signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) throw new Error("Exchange rate unavailable");
      const quote = parseQuote(await response.json());
      if (!quote || (this.quote && quote.date < this.quote.date)) throw new Error("Invalid exchange rate");
      this.quote = quote;
      this.checkedAt = this.now();
      try {
        this.storage.setItem(cacheKey, JSON.stringify({
          base: "USD", quote: "CNY", rate: quote.cnyPerUsd, date: quote.date, checkedAt: this.checkedAt,
        }));
      } catch { /* Keep the current session's rate if local storage is full. */ }
      return { ...quote, stale: false };
    } catch {
      return this.quote && { ...this.quote, stale: true };
    }
  }
}

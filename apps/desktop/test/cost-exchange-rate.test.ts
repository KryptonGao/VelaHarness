import assert from "node:assert/strict";
import { test } from "node:test";
import { CostExchangeRates } from "../src/main/cost-exchange-rate.ts";

const pair = { base: "USD", quote: "CNY", rate: 7.125, date: "2026-08-05" };
const quote = { cnyPerUsd: pair.rate, date: pair.date, stale: false };

function fixture() {
  let now = Date.parse("2026-08-06T00:00:00Z");
  let stored: string | null = null;
  const storage = {
    getItem: () => stored,
    setItem: (_key: unknown, value: unknown) => { stored = String(value); },
  };
  const create = (request: (url: string, init: RequestInit) => Promise<Response>) =>
    new CostExchangeRates(storage, request, () => now);
  return { storage, create, expire: () => { now += 6 * 60 * 60 * 1000; } };
}

test("fetches only USD/CNY, shares in-flight requests and caches the provider's quote date across sessions", async () => {
  const f = fixture();
  const calls: [string, RequestInit][] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    calls.push([url, init]);
    return Response.json(pair);
  };
  const rates = f.create(fetcher);
  assert.deepEqual(await Promise.all([rates.get(), rates.get()]), [quote, quote]);
  assert.deepEqual(await f.create(fetcher).get(), quote);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "https://api.frankfurter.dev/v2/rate/USD/CNY");
  assert.equal(calls[0][1].credentials, "omit");
  assert.equal(calls[0][1].redirect, "error");
  assert.ok(calls[0][1].signal);
  f.expire();
  assert.deepEqual(await rates.get(), quote);
  assert.equal(calls.length, 2);
});

test("falls back to dated cache when offline, rejects broken or older quotes and recovers", async () => {
  const f = fixture();
  const offline = async () => { throw new Error("offline"); };
  f.storage.setItem("", "{");
  assert.equal(await f.create(offline).get(), null);
  await f.create(async () => Response.json(pair)).get();
  f.expire();
  const stale = { ...quote, stale: true };
  assert.deepEqual(await f.create(offline).get(), stale);
  assert.deepEqual(await f.create(async () => new Response(null, { status: 503 })).get(), stale);
  for (const change of [{ base: "CNY" }, { quote: "EUR" }, { rate: -1 }, { rate: "7" }, { rate: 0 },
    { date: "2026-02-31" }, { date: "2026-08-03" }, { date: null }]) {
    assert.deepEqual(await f.create(async () => Response.json({ ...pair, ...change })).get(), stale);
  }
  const fresh = f.create(async () => Response.json({ ...pair, date: "2026-08-06", rate: 7 }));
  assert.deepEqual(await fresh.get(), { cnyPerUsd: 7, date: "2026-08-06", stale: false });
});

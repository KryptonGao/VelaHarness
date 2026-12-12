import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  costOfUsage, displayCosts, formatCost, parseCatalogCost, parseCostConversion, parseModelPrice, parseModelPrices, removeModelPrice, serializeModelPrices, upsertModelPrice,
  type ModelPrice, type TraceRequest,
} from "@vela/shared";
import { latestTaskRequests, summarizeCost, summarizeUsage, usagePrices } from "../src/renderer/components/usage/usage-model.ts";

const cny: ModelPrice = { model: "openai/model-a", currency: "CNY", input: 2, output: 8, cacheWrite: 2.5, cacheRead: 0.2 };
const usd: ModelPrice = { model: "other/model-b", currency: "USD", input: 3, output: 15, cacheWrite: 3.75, cacheRead: 0.3 };

function request(id: string, extra: Partial<TraceRequest> = {}): TraceRequest {
  return {
    id, number: 1, turn: 1, model: "openai/model-a", status: "Completed", contextId: "c1",
    startedAt: 1, completedAt: 2, durationMs: 1, firstTokenMs: 1, generationMs: 1,
    usage: { input: 1_000_000, output: 500_000, cacheRead: 2_000_000, cacheWrite: 100_000, totalTokens: 3_600_000 },
    ...extra,
  };
}

describe("model price registration", () => {
  it("round-trips valid prices and drops damaged entries", () => {
    assert.deepEqual(parseModelPrices(serializeModelPrices([cny, usd])), [cny, usd]);
    const text = JSON.stringify([cny, { ...usd, currency: "EUR" }, { ...usd, output: -1 }, { ...usd, input: "3" }, null, "x"]);
    assert.deepEqual(parseModelPrices(text), [cny]);
    assert.deepEqual(parseModelPrices("not json"), []);
    assert.deepEqual(parseModelPrices(null), []);
  });

  it("keeps the last price when a model is listed twice", () => {
    const later = { ...cny, input: 5 };
    assert.deepEqual(parseModelPrices(JSON.stringify([cny, later])), [later]);
  });

  it("rejects non-finite, negative and absurd prices", () => {
    assert.equal(parseModelPrice({ ...cny, input: Number.NaN }), null);
    assert.equal(parseModelPrice({ ...cny, cacheRead: -0.1 }), null);
    assert.equal(parseModelPrice({ ...cny, output: 1e9 }), null);
    assert.equal(parseModelPrice({ ...cny, model: "  " }), null);
    assert.equal(parseModelPrice({ ...cny, cacheWrite: 0 })?.cacheWrite, 0);
  });

  it("replaces an existing model in place and removes by model", () => {
    const other = { ...usd, model: "x/y" };
    const list = upsertModelPrice([cny, other], { ...cny, input: 9 });
    assert.deepEqual(list.map(item => [item.model, item.input]), [["openai/model-a", 9], ["x/y", 3]]);
    assert.deepEqual(removeModelPrice(list, "x/y").map(item => item.model), ["openai/model-a"]);
  });
});

describe("Pi catalog rates", () => {
  const cost = { input: 2, output: 8, cacheRead: 0.2, cacheWrite: 2.5 };
  const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const catalog = [{ provider: "openai", id: "model-a", cost }];

  it("drops missing, malformed and placeholder rates and copies only valid pricing fields", () => {
    for (const raw of [undefined, zero, { input: 1 }, { ...cost, cacheRead: -1 }, { ...cost, output: Infinity }]) {
      assert.equal(parseCatalogCost(raw), undefined);
    }
    assert.deepEqual(parseCatalogCost({ ...cost, extra: true, tiers: [null, { ...cost, inputTokensAbove: -1 }] }), cost);
  });

  it("uses the exact account and model, with local prices replacing the entire catalog rate", () => {
    const stats = summarizeUsage([request("1"), request("2", { model: "other/model-a" })]);
    const defaults = summarizeCost(stats.models, usagePrices([], catalog));
    assert.deepEqual(defaults.total, { USD: 6.65 });
    assert.deepEqual(defaults.unpriced, ["other/model-a"]);
    assert.deepEqual(summarizeCost(stats.models, usagePrices([cny], catalog)).total, { CNY: 6.65 });
    assert.deepEqual(summarizeCost(stats.models, usagePrices([{ ...cny, ...zero }], catalog)).total, { CNY: 0 });
    assert.deepEqual(summarizeCost(stats.models, usagePrices([], catalog)).total, defaults.total);
  });

  it("applies the highest matching tier to each whole request including cached input, never to daily totals", () => {
    const tiers = [
      { inputTokensAbove: 150, input: 5, output: 6, cacheRead: 7, cacheWrite: 8 },
      { inputTokensAbove: 100, input: 3, output: 4, cacheRead: 5, cacheWrite: 6 },
    ];
    const models = [{ provider: "openrouter", id: "org/model", cost: { ...cost, tiers } }];
    const model = "openrouter/org/model";
    const row = (id: string, input: number) => request(id, { model, usage: {
      input, output: 10, cacheRead: 40, cacheWrite: 10, totalTokens: input + 60,
    } });
    const stats = summarizeUsage([row("a", 50), row("b", 50), row("c", 51), row("d", 101),
      { ...row("daily", 500), requestCount: 10 }]);
    const result = summarizeCost(stats.models, usagePrices([], models));
    const expected = (2 * (100 + 80 + 8 + 25) + (153 + 40 + 200 + 60)
      + (505 + 60 + 280 + 80) + (1000 + 80 + 8 + 25)) / 1_000_000;
    assert.ok(Math.abs(result.total.USD! - expected) < 1e-12);
    const manual = { ...cny, model, ...zero, input: 1 };
    assert.deepEqual(summarizeCost(stats.models, usagePrices([manual], models)).total, { CNY: 752 / 1_000_000 });
  });
});

describe("cost calculation", () => {
  it("converts both directions without mutating saved rates or turning absent data into zero", () => {
    const stats = summarizeUsage([request("1"), request("2", { model: usd.model }), request("3", { model: "p/unknown" })]);
    const prices = usagePrices([cny], [{ provider: "other", id: "model-b", cost: usd }]);
    const original = summarizeCost(stats.models, prices);
    for (const currency of ["CNY", "USD"] as const) {
      const conversion = { currency, cnyPerUsd: 7 };
      const converted = summarizeCost(stats.models, prices, conversion);
      const expected = currency === "CNY" ? 6.65 + 7 * 11.475 : 6.65 / 7 + 11.475;
      assert.ok(Math.abs(converted.total[currency]! - expected) < 1e-10);
      assert.deepEqual(Object.keys(converted.total), [currency]);
      assert.deepEqual(converted.unpriced, ["p/unknown"]);
      assert.deepEqual(converted.byModel.get(cny.model), { [currency]: currency === "CNY" ? 6.65 : 6.65 / 7 });
      assert.deepEqual(displayCosts({}, conversion), {});
      assert.deepEqual(displayCosts({ USD: 0 }, conversion), { [currency]: 0 });
    }
    assert.deepEqual(summarizeCost(stats.models, prices), original);
    for (const cnyPerUsd of [NaN, Infinity, -1, 0, "7"]) assert.equal(parseCostConversion({ currency: "USD", cnyPerUsd }), undefined);
    assert.equal(parseCostConversion({ currency: "EUR", cnyPerUsd: 7 }), undefined);
  });

  it("prices each token class separately, per million tokens", () => {
    // 1M input × 2 + 0.5M output × 8 + 0.1M cache write × 2.5 + 2M cache read × 0.2
    assert.ok(Math.abs(costOfUsage(request("1").usage!, cny) - (2 + 4 + 0.25 + 0.4)) < 1e-9);
  });

  it("totals each currency separately and flags models without a price", () => {
    const stats = summarizeUsage([
      request("1"), request("2"),
      request("3", { model: "other/model-b" }),
      request("4", { model: "free/model-c" }),
      request("5", { model: "openai/model-a", usage: null, status: "Failed" }),
    ]);
    const cost = summarizeCost(stats.models, [cny, usd]);
    assert.ok(Math.abs(cost.total.CNY! - 2 * 6.65) < 1e-9);
    assert.ok(Math.abs(cost.total.USD! - (3 + 7.5 + 0.375 + 0.6)) < 1e-9);
    assert.deepEqual(cost.unpriced, ["free/model-c"]);
  });

  it("never shows an unmetered or unpriced model as zero", () => {
    const [model] = summarizeUsage([request("1", { usage: null })]).models;
    assert.equal(summarizeCost([model!], [cny]).byModel.has(model!.key), false);
    assert.equal(formatCost({}), null);
    assert.deepEqual(summarizeCost([], [cny]).total, {});
  });

  it("formats small amounts without rounding them away", () => {
    assert.equal(formatCost({ CNY: 12.3456 }), "¥12.35");
    assert.equal(formatCost({ USD: 0.0042 }), "$0.0042");
    assert.equal(formatCost({ CNY: 1, USD: 2 }), "¥1.00 · $2.00");
  });

  it("selects the latest task as the highest turn", () => {
    const requests = [request("1", { turn: 1 }), request("2", { turn: 2 }), request("3", { turn: 2 })];
    assert.deepEqual(latestTaskRequests(requests).map(item => item.id), ["2", "3"]);
    assert.deepEqual(latestTaskRequests([]), []);
  });
});

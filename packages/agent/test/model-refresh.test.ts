import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it, type TestContext } from "node:test";
import { ModelConfigReadOnlyError, ModelDirectory } from "../src/model-directory.ts";

const dirs: string[] = [];

async function createDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "vela-refresh-"));
  dirs.push(dir);
  return dir;
}

after(async () => {
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const codex = "openai-codex";
const oauth = { type: "oauth", access: "test", refresh: "test", expires: Date.now() + 3_600_000 };

async function connected(t: TestContext, extra = {}) {
  const offline = process.env.PI_OFFLINE;
  delete process.env.PI_OFFLINE;
  t.after(() => {
    if (offline === undefined) delete process.env.PI_OFFLINE;
    else process.env.PI_OFFLINE = offline;
  });
  const dir = await createDir();
  await writeFile(join(dir, "auth.json"), JSON.stringify({ [codex]: oauth, ...extra }));
  const directory = await ModelDirectory.open(dir);
  const builtin = directory.runtime.getModels(codex);
  assert.ok(builtin.length > 1);
  return { dir, directory, builtin };
}

describe("Pi provider catalogs", () => {
  it("switches just one account without fetching again and keeps remote data for duplicate IDs", async t => {
    const { dir, directory: setup, builtin } = await connected(t);
    const [removed, kept] = builtin;
    const second = await setup.addProviderAccount(codex);
    await writeFile(join(dir, "auth.json"), JSON.stringify({ [codex]: oauth, [second]: oauth }));
    // Keep the registration-time cache refresh separate from the network refresh under test.
    const directory = await ModelDirectory.open(dir);
    const remote = [{ ...kept, contextWindow: 123456 }, { ...kept, id: "remote-only" }];
    const request = t.mock.method(globalThis, "fetch", async () => Response.json(remote));
    await directory.runtime.refresh({ providers: [codex, second], allowNetwork: true, force: true });
    assert.equal(request.mock.callCount(), 2);
    assert.equal(directory.runtime.getProviderCatalogMode(codex), "latest");
    assert.equal(directory.runtime.getProviderCatalogMode(second), "latest");
    let events = 0;
    directory.subscribeAuth(event => { if (event.type === "catalog") events++; });
    await directory.setProviderCatalogMode(second, "merged");
    assert.equal(events, 1);
    const { providers, models } = await directory.catalog();
    assert.equal(providers.find(p => p.id === second)?.catalogMode, "merged");
    assert.equal(providers.find(p => p.id === codex)?.catalogMode, "latest");
    assert.equal(models.filter(m => m.provider === second && m.available).length, builtin.length + 1);
    assert.equal(models.filter(m => m.provider === codex && m.available).length, remote.length);
    assert.equal(directory.requireAvailable(second, kept.id).contextWindow, 123456);
    assert.equal(directory.requireAvailable(second, removed.id).provider, second);
    assert.throws(() => directory.requireAvailable(codex, removed.id));
    await directory.setProviderNote(second, "Work");
    await directory.select(second, removed.id);

    const reader = await ModelDirectory.open(dir, { configDir: dir, readOnlyConfig: true });
    assert.equal(reader.availableSelection()?.id, removed.id);
    await assert.rejects(reader.setProviderCatalogMode(second, "latest"), ModelConfigReadOnlyError);
    const reopened = await ModelDirectory.open(dir);
    await reopened.setProviderCatalogMode(second, "latest");
    assert.equal(reopened.availableSelection(), undefined);
    assert.deepEqual(reopened.runtime.getModels(second).map(m => m.id), remote.map(m => m.id));
    const profile = (await reopened.catalog()).providers.find(p => p.id === second)!;
    assert.equal(profile.builtinId, codex);
    assert.equal(profile.note, "Work");
    assert.equal(profile.catalogMode, "latest");
    assert.equal(request.mock.callCount(), 2);
  });

  it("persists a primary provider's mode without a note and resets it on removal", async t => {
    const { dir, directory, builtin } = await connected(t);
    await directory.setProviderCatalogMode(codex, "merged");
    await directory.setProviderNote(codex, "Home");
    await directory.setProviderNote(codex, "");
    const reopened = await ModelDirectory.open(dir);
    assert.equal(reopened.runtime.getProviderCatalogMode(codex), "merged");
    assert.equal(reopened.runtime.getProviderCatalogMode("deepseek"), "latest");
    assert.equal(reopened.runtime.getProviderCatalogMode("radius"), undefined);
    await assert.rejects(reopened.setProviderCatalogMode("radius", "merged"));
    await assert.rejects(reopened.setProviderCatalogMode(codex, "invalid" as never));
    t.mock.method(globalThis, "fetch", async () => Response.json([{ ...builtin[0], id: "new-model" }]));
    await reopened.runtime.refresh({ providers: [codex], allowNetwork: true });
    assert.equal(reopened.runtime.getModels(codex).length, builtin.length + 1);
    await reopened.removeProviderAccount(codex);
    assert.equal(reopened.runtime.getProviderCatalogMode(codex), "latest");
    assert.equal((await ModelDirectory.open(dir)).runtime.getProviderCatalogMode(codex), "latest");
  });

  it("publishes refreshed costs for usage reports and task estimates under the exact provider/model key", async t => {
    const { dir, directory, builtin } = await connected(t);
    const rates = { input: 2, output: 8, cacheRead: 0.5, cacheWrite: 0 };
    const cost = { ...rates, tiers: [{ ...rates, inputTokensAbove: 100_000, input: 5 }] };
    const id = "org/remote-model";
    t.mock.method(globalThis, "fetch", async () => Response.json([{ ...builtin[0], id, cost }]));
    const { catalog } = await directory.refreshCatalogNow();
    assert.deepEqual(catalog.models.find(m => m.provider === codex && m.id === id)?.cost, cost);
    assert.deepEqual(directory.catalogCost(`${codex}/${id}`), cost);
    assert.equal(directory.catalogCost(`other/${id}`), undefined);
    assert.deepEqual((await ModelDirectory.open(dir)).catalogCost(`${codex}/${id}`), cost);
  });

  it("replaces the built-ins in settings and model selection, including after restart and HTTP 304", async t => {
    const { dir, directory, builtin } = await connected(t);
    const [removed, kept] = builtin;
    await directory.select(codex, removed.id);
    const remote = [{ ...kept, contextWindow: 123456 }, { ...kept, id: "remote-only" }];
    const requests: (string | null)[] = [];
    t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
      if (input.pathname !== "/api/models/providers/openai-codex") return new Response(null, { status: 404 });
      const validator = new Headers(init.headers).get("if-none-match");
      requests.push(validator);
      if (validator) return new Response(null, { status: 304 });
      return Response.json(remote, { headers: { etag: '"v1"', "last-modified": new Date(0).toUTCString() } });
    });

    const { catalog } = await directory.refreshCatalogNow();
    assert.equal(catalog.providers.find(p => p.id === codex)?.modelCount, 2);
    assert.deepEqual(catalog.models.filter(m => m.provider === codex && m.available).map(m => m.id).sort(),
      [kept.id, "remote-only"].sort());
    assert.equal(directory.requireAvailable(codex, kept.id).contextWindow, 123456);
    assert.equal(directory.availableSelection(), undefined);
    assert.throws(() => directory.requireAvailable(codex, removed.id));

    const reopened = await ModelDirectory.open(dir);
    const ids = () => reopened.runtime.getModels(codex).map(m => m.id);
    assert.deepEqual(ids(), [kept.id, "remote-only"]);
    await reopened.runtime.refresh({ allowNetwork: true, providers: [codex] });
    assert.deepEqual(requests, [null]);
    await reopened.refreshCatalogNow();
    assert.deepEqual(requests, [null, '"v1"']);
    assert.deepEqual(ids(), [kept.id, "remote-only"]);
  });

  it("falls back per provider after a failed fetch and recovers on the next successful refresh", async t => {
    const { dir, directory, builtin } = await connected(t, { deepseek: { type: "api_key", key: "test" } });
    const deepseek = directory.runtime.getModels("deepseek")[0]!;
    let fail = false;
    t.mock.method(globalThis, "fetch", async (input: URL) => {
      if (input.pathname.endsWith("/deepseek")) return Response.json([{ ...deepseek, id: "deepseek-only" }]);
      if (input.pathname.endsWith("/openai-codex")) {
        if (fail) throw new Error("network unavailable");
        return Response.json([{ ...builtin[0], id: "remote-only" }]);
      }
      return new Response(null, { status: 404 });
    });
    await directory.refreshCatalogNow();
    assert.equal(directory.requireAvailable(codex, "remote-only").id, "remote-only");
    fail = true;
    const { errors } = await directory.refreshCatalogNow();
    assert.ok(errors.some(error => error.provider === codex && error.message.includes("network unavailable")));
    assert.deepEqual(directory.runtime.getModels(codex), builtin);
    assert.deepEqual(directory.runtime.getModels("deepseek").map(m => m.id), ["deepseek-only"]);
    assert.deepEqual((await ModelDirectory.open(dir)).runtime.getModels(codex), builtin);
    fail = false;
    await directory.refreshCatalogNow();
    assert.deepEqual(directory.runtime.getModels(codex).map(m => m.id), ["remote-only"]);
  });

  it("keeps explicit models.json definitions on both remote and built-in catalogs", async t => {
    const { dir, directory, builtin } = await connected(t);
    await writeFile(join(dir, "models.json"), JSON.stringify({
      providers: { [codex]: { models: [{ id: "my-model", name: "My model" }] } },
    }));
    const good = () => Response.json({ models: [{ ...builtin[0], id: "remote-only" }] });
    let response = good();
    t.mock.method(globalThis, "fetch", async () => response);
    const refresh = () => directory.runtime.refresh({ providers: [codex], allowNetwork: true, force: true });
    const ids = () => directory.runtime.getModels(codex).map(m => m.id);
    for (const failure of [new Response(null, { status: 404 }), Response.json([]), Response.json({ error: "bad response" })]) {
      response = good();
      await refresh();
      assert.deepEqual(ids(), ["remote-only", "my-model"]);
      response = failure;
      assert.ok((await refresh()).errors.has(codex));
      assert.deepEqual(ids(), [...builtin.map(m => m.id), "my-model"]);
    }
  });

  it("uses built-ins in explicit offline mode without destroying a valid remote catalog", async t => {
    const { dir, directory, builtin } = await connected(t);
    const request = t.mock.method(globalThis, "fetch", async () => Response.json([{ ...builtin[0], id: "remote-only" }]));
    await directory.runtime.refresh({ providers: [codex], allowNetwork: true });
    process.env.PI_OFFLINE = "1";
    const offline = await ModelDirectory.open(dir);
    assert.equal((await offline.refreshCatalogNow()).offline, true);
    assert.deepEqual(offline.runtime.getModels(codex), builtin);
    delete process.env.PI_OFFLINE;
    assert.deepEqual((await ModelDirectory.open(dir)).runtime.getModels(codex).map(m => m.id), ["remote-only"]);
    assert.equal(request.mock.callCount(), 1);
  });

  it("migrates old OpenRouter image APIs in both parts of a saved account catalog", async t => {
    const { dir, directory } = await connected(t, { openrouter: { type: "api_key", key: "test" } });
    const image = directory.runtime.getAllModels("openrouter").find(model => model.api === "openrouter-chat-images");
    assert.ok(image);
    const old = { ...image, api: "openrouter-images" };
    await writeFile(join(dir, "models-store.json"), JSON.stringify({
      openrouter: { models: [old], allowedBuiltins: [{ ...old, id: "extra-image" }] },
    }));
    const reopened = await ModelDirectory.open(dir);
    const apis = () => reopened.runtime.getAllModels("openrouter").map(model => model.api);
    assert.deepEqual(apis(), ["openrouter-chat-images"]);
    await reopened.setProviderCatalogMode("openrouter", "merged");
    assert.deepEqual(apis(), ["openrouter-chat-images", "openrouter-chat-images"]);
  });

  it("applies the OpenRouter account filter to both catalog modes, including after restart", async t => {
    const { dir, directory } = await connected(t, { openrouter: { type: "api_key", key: "test" } });
    const local = directory.runtime.getModels("openrouter")[0]!;
    t.mock.method(globalThis, "fetch", async (input: URL | string) => {
      if (String(input).endsWith("/models/user")) {
        return Response.json({ data: [{ id: local.id }, { id: "allowed", context_length: 24680 }] });
      }
      return Response.json([{ ...local, id: "allowed" }, { ...local, id: "excluded" }]);
    });
    const result = await directory.runtime.refresh({ allowNetwork: true, providers: ["openrouter"] });
    assert.equal(result.errors.size, 0);
    assert.deepEqual(directory.runtime.getModels("openrouter").map(m => m.id), ["allowed"]);
    assert.equal(directory.requireAvailable("openrouter", "allowed").contextWindow, 24680);
    await directory.setProviderCatalogMode("openrouter", "merged");
    assert.deepEqual(directory.runtime.getModels("openrouter").map(m => m.id), [local.id, "allowed"]);
    const reopened = await ModelDirectory.open(dir);
    assert.deepEqual(reopened.runtime.getModels("openrouter").map(m => m.id), [local.id, "allowed"]);
    await reopened.setProviderCatalogMode("openrouter", "latest");
    assert.deepEqual(reopened.runtime.getModels("openrouter").map(m => m.id), ["allowed"]);
  });
});

describe("manual catalog refresh", () => {
  it("forces a network refresh past Pi's freshness window and reports provider failures", async () => {
    const saved = process.env.PI_OFFLINE;
    delete process.env.PI_OFFLINE;
    try {
      const directory = await ModelDirectory.open(await createDir());
      const calls: unknown[] = [];
      let events = 0;
      directory.subscribeAuth((event) => {
        if (event.type === "catalog") events += 1;
      });
      directory.runtime.refresh = (async (options: unknown) => {
        calls.push(options);
        return { aborted: false, errors: new Map([["openai", new Error("HTTP 503")]]) };
      }) as typeof directory.runtime.refresh;

      const result = await directory.refreshCatalogNow();

      assert.deepEqual(calls, [{ allowNetwork: true, force: true }]);
      assert.equal(result.offline, false);
      assert.deepEqual(result.errors, [{ provider: "openai", message: "HTTP 503" }]);
      assert.equal(events, 1);
    } finally {
      if (saved === undefined) delete process.env.PI_OFFLINE;
      else process.env.PI_OFFLINE = saved;
    }
  });

  it("does not touch the network when PI_OFFLINE is set", async () => {
    const saved = process.env.PI_OFFLINE;
    process.env.PI_OFFLINE = "1";
    try {
      const directory = await ModelDirectory.open(await createDir());
      directory.runtime.refresh = (async () => {
        throw new Error("must not refresh");
      }) as typeof directory.runtime.refresh;

      const result = await directory.refreshCatalogNow();

      assert.equal(result.offline, true);
      assert.deepEqual(result.errors, []);
    } finally {
      if (saved === undefined) delete process.env.PI_OFFLINE;
      else process.env.PI_OFFLINE = saved;
    }
  });
});

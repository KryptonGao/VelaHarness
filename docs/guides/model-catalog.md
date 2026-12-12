# Model catalogs and manual refresh

In **Settings → Models & accounts**, select a provider and use the menu next to **Models**. Each account has its own setting, saved in `provider-profiles.json`. Switching modes updates the model list and chat picker immediately using the catalogs already loaded.

- **Prefer latest catalog** is the default. After a successful refresh, the list reflects Pi's remote catalog. Models removed from that catalog disappear.
- **Merge catalogs** adds models found only in the built-in catalog. Some may have been retired. When both catalogs contain the same model ID and type, the remote entry supplies its limits, capabilities, and prices.

Both modes use the built-in catalog if Pi cannot return a usable list. Local definitions and overrides from `models.json` apply last. The switch is available only for providers with both a built-in catalog and Pi discovery.

## Refresh behavior

- At startup Vela restores previous results from `models-store.json` and uses built-in models where no catalog is available. It then checks configured providers in the background.
- Pi normally checks a provider once every four hours. Use **Settings → Models & accounts → Fetch latest model list** to bypass that interval. HTTP 304 confirms that the saved catalog is still current.
- If a request fails or returns an empty or unusable catalog, Vela falls back to the built-in list for that provider and invalidates its saved result. Other providers keep their own results. Setting `PI_OFFLINE` skips Pi catalog requests and uses the built-in lists.
- OpenRouter filters both catalogs for each account before saving them. It skips the four-hour interval and conditional requests so that a change of credentials takes effect. Radius uses its own gateway for model discovery.

## Upgrading Pi

The [Pi SDK patch](../../patches/@earendil-works__pi-coding-agent@1.10.0.patch) changes how `remote-catalog-provider.js` selects a catalog. Preserve this behavior when upgrading `@earendil-works/pi-ai`, `@earendil-works/pi-agent-core`, and `@earendil-works/pi-coding-agent` together.

1. Migrate the patch and update `pnpm-workspace.yaml`. See [MCP servers](../features/mcp.md).
2. Check [model-refresh.test.ts](../../packages/agent/test/model-refresh.test.ts) and update the pinned Pi versions in the Electron smoke tests.
3. Run `pnpm test` and `pnpm test:smoke`, then refresh a connected provider in Settings.

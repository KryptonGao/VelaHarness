# Vela 1.3.10

Vela 1.3.10 lets you choose which models appear for each account and compare usage costs and task forecasts in a single currency. Long messages you send now open as compact previews, so you can scroll past a large prompt and get back to the reply.

## New

- **Model catalogs by account.** In **Settings → Models & accounts**, select a supported account and open the menu next to **Models**. **Prefer latest catalog** follows Pi’s current list by default, so models removed upstream disappear after a refresh. Choose **Merge catalogs** to include models found only in the built-in list. The chat picker updates immediately.
- **Costs in CNY or USD.** Use **Settings → Usage statistics → Display currency** to show reports and task forecasts in one currency. Vela converts each past task before calculating the forecast range. Original currencies remain the default.
- **Collapsible messages.** Select **Expand** to read a long message in full, then **Collapse** to return to the preview.

## Improved

- **Cost estimates.** Saved prices take priority. For models without a saved price, Vela uses available Pi catalog rates and applies pricing tiers per request when token details are available. Imported Codex usage can also use matching OpenAI rates. Spending limits still count only manually saved prices in the limit’s currency.
- **Catalog refreshes.** If a provider’s refresh fails, Vela uses its built-in list and keeps the other providers’ results. Local model definitions and overrides still apply. The bundled Pi SDK is now at 1.10.0.
- **Button tooltips.** Tooltips disappear when the pointer leaves a button, including when it moves directly onto a button without a tooltip.
- **About & updates.** Find links to the author’s GitHub and X profiles, the OpenType project, and Frankfurter, the source of currency reference rates.

## Upgrade

If you use Vela 1.0.6 or later, the app downloads the update in the background and prompts you to restart. For Vela 1.0.5 and earlier, quit the app, replace it with the copy from the DMG, and reopen it. Keep your existing `~/.vela` directory or the directory set in `VELA_USER_DATA` to retain your conversations.

The macOS build uses an ad-hoc signature and is distributed without notarization. If macOS blocks the first launch, choose **Open Anyway** in System Settings → Privacy & Security. macOS may ask you to confirm privacy or keychain access again after updating.

## Download

| File | Purpose |
| --- | --- |
| `Vela-1.3.10-arm64.dmg` | macOS Apple Silicon installer |
| `Vela-1.3.10-arm64.zip` | macOS Apple Silicon application bundle used by the in-app updater |
| `SHA256SUMS.txt` | SHA-256 checksums for both downloads |
| `SHA256SUMS.txt.sig` | Ed25519 signature the updater uses to verify the checksums |

Both packages contain Vela 1.3.10.

## Validation

- The macOS Apple Silicon production build completed. The package and bundle versions match 1.3.10, and all five locales have matching numbers of highlights and improvements.
- The DMG mounted successfully. The ZIP contains only `Vela.app` at the top level. Both copies include the arm64 executable and current in-app notes, identify as `com.vela.desktop`, and passed strict code signature verification.
- The updater verified the manifest signature with its bundled public key. Both downloads match the SHA-256 checksums in the manifest.

# Vela 1.3.7

Vela 1.3.7 makes long conversations lighter to browse, brings subagent activity into floating info cards, and keeps website-created tabs in the browser workbench. It also adds an optional Liquid Glass appearance for desktop controls.

## New

- **Subagents in floating info cards.** See subagent activity alongside the conversation when using the floating info layout. Branching a conversation now preserves its subagent history up to the branch point.
- **New tabs in the browser workbench.** When a website requests a new tab, it opens in the current conversation’s workbench. Background links leave the current tab selected, and explicit popups such as sign-in windows still open separately.
- **Optional Liquid Glass controls.** Enable **Liquid Glass** under **Settings → Interface → Experimental** to try the new appearance for switches, sliders, and segmented controls. It is off by default.

## Improved

- **Less work when browsing long chats.** Vela renders a window of nearby conversation turns and limits the number of turn-navigation dots on screen. Trace recording retains less data in memory and loads raw details on demand.
- **Codex subagent speed.** The speed picker shows the tiers supported by the configured subagent model pool, and new chats remember the selected subagent speed.
- **Cleaner chat layout.** Markdown file references align with surrounding text and fade at the edge when too long. Inline code in user messages no longer has a background, and the composer no longer shows the quota ring.
- **Chat and browser fixes.** Completed turns fold even after an empty continuation, subagent messages hide internal report headers, and a new tab uses the address shown in the address bar when submitted.

## Upgrade

Vela 1.0.6 and later downloads the update in the background and prompts you to restart. For Vela 1.0.5 and earlier, quit the app, replace it with the copy from the DMG, and reopen it. Keep your existing `~/.vela` directory or the directory set in `VELA_USER_DATA` to retain your conversations.

The macOS build uses an ad-hoc signature and is distributed without notarization. If macOS blocks the first launch, choose **Open Anyway** in System Settings → Privacy & Security. macOS may ask you to confirm privacy or keychain access again after updating.

## Download

| File | Purpose |
| --- | --- |
| `Vela-1.3.7-arm64.dmg` | macOS Apple Silicon installer |
| `Vela-1.3.7-arm64.zip` | macOS Apple Silicon application bundle used by the in-app updater |
| `SHA256SUMS.txt` | SHA-256 checksums for both downloads |
| `SHA256SUMS.txt.sig` | Ed25519 signature the updater uses to verify the checksums |

Both packages contain Vela 1.3.7.

## Validation

- The macOS Apple Silicon production build completed. The package and bundle version fields match 1.3.7, and the in-app notes contain matching entry counts across all five locales.
- The DMG mounted successfully, and the ZIP contained only `Vela.app` at its top level. Both bundles report version 1.3.7 and the identifier `com.vela.desktop`, contain an arm64 executable and the current in-app notes, and passed strict ad-hoc code-signature verification.
- Both package checksums match the signed manifest. The updater’s signature verifier accepted the manifest using the bundled public key.

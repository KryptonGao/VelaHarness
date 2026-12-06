# Vela 1.3.9

Vela 1.3.9 adds custom workspace sections, grouped GPT run logs, and larger previews for images and tables. It also gives you control over which project instructions load and reduces memory use during long sessions.

## New

- **Custom workspace sections.** Create named sections in the sidebar and drag workspaces between them to group related projects.
- **Grouped GPT run logs.** Follow the stages of a GPT run directly in the conversation and expand tool calls to inspect their details.
- **Full-screen image galleries and expandable tables.** Open images from an assistant reply in a full-screen gallery. Expand tables in conversations and Markdown previews to read them at a larger size.
- **Project instruction settings.** Choose `AGENTS.md`, `CLAUDE.md`, both files, or automatic selection. You can also turn off automatic loading. Setting changes take effect on the next model request, including in existing chats.
- **Separate light and dark syntax themes.** Choose a code theme for each appearance mode and preview both in Settings.

## Improved

- **Sidebar and conversation navigation.** Activity shows chats updated in the last five days, manual chat priority has been removed, and long titles scroll on hover. Turn navigation appears based on conversation height.
- **Performance.** Idle chats release memory and reload history on demand. Large trace indexes are built off the main thread, and streaming text fades use less GPU memory.
- **Design replies.** The assistant can proactively illustrate design and interface suggestions when a visual would help. Intelligent UI components retain their context across reply fragments.
- **Mac typography and controls.** Native macOS font smoothing is enabled by default and can be toggled in Appearance. Pull request inbox filters use consistent dropdowns, and the subagent reasoning-effort selector takes up less space.

## Upgrade

Vela 1.0.6 and later downloads the update in the background and prompts you to restart. For Vela 1.0.5 and earlier, quit the app, replace it with the copy from the DMG, and reopen it. Keep your existing `~/.vela` directory or the directory set in `VELA_USER_DATA` to retain your conversations.

The macOS build uses an ad-hoc signature and is distributed without notarization. If macOS blocks the first launch, choose **Open Anyway** in System Settings → Privacy & Security. macOS may ask you to confirm privacy or keychain access again after updating.

## Download

| File | Purpose |
| --- | --- |
| `Vela-1.3.9-arm64.dmg` | macOS Apple Silicon installer |
| `Vela-1.3.9-arm64.zip` | macOS Apple Silicon application bundle used by the in-app updater |
| `SHA256SUMS.txt` | SHA-256 checksums for both downloads |
| `SHA256SUMS.txt.sig` | Ed25519 signature the updater uses to verify the checksums |

Both packages contain Vela 1.3.9.

## Validation

- The macOS Apple Silicon production build completed. The package and bundle version fields match 1.3.9, and the in-app notes contain matching entry counts across all five locales.
- The DMG mounted successfully, and the ZIP contained only `Vela.app` at its top level. Both bundles report version 1.3.9 and the identifier `com.vela.desktop`, contain an arm64 executable and the current in-app notes, and passed strict ad-hoc code signature verification.
- Both package checksums match the signed manifest. The updater's signature verifier accepted the manifest using the bundled public key.

# Vela 1.3.8

Vela 1.3.8 gives Browser Use more tools for end-to-end web workflows, lets you reorder workspaces in the sidebar, and gives the main agent more control over messages to running subagents. It also includes an optional background context compaction experiment and a number of layout and stability fixes.

## New

- **More capable Browser Use.** Agents can set a separate viewport size for each browser tab, capture full-page or region screenshots, answer JavaScript dialogs, wait for and read downloaded files, and inspect a tab’s network requests, layout, and rendering performance.
- **Reorder workspaces in the sidebar.** Drag workspaces into the order you want, or use the move buttons on the workspace hover card. The order is kept after restarting.
- **Queue or interrupt subagent messages.** When the agent sends a message to a running subagent, it can queue the message after the current work or interrupt the subagent’s current turn.
- **Release notes in Settings.** **Settings → About & Updates** opens the full release notes for an available update in a dialog instead of showing them inline.

## Improved

- **Subagent edits in change summaries.** Files edited by subagents are now included in the turn’s change summary and review.
- **Info cards on narrow windows.** Floating info cards can overlay the conversation when the chat area is too narrow to show them side by side.
- **Composer and list polish.** The home composer’s workspace, branch, environment, and mode pickers have titled menus, and overflowing lists fade at the edge. The run checklist stays next to the latest reply, and completed to-do items can be reopened.
- **Liquid Glass for more controls.** With the experimental Liquid Glass appearance enabled, composer actions, search fields, compact choices, and image viewer tools also use the new look.
- **Optional background compaction.** A hidden setting, `vela.asyncCompaction.enabled`, lets eligible conversations prepare a context summary in the background before regular auto-compaction is needed. It is off by default; see the hidden settings guide for details.
- **Fixes.** Counting lines in large untracked Git files uses bounded memory, subagent names are more varied, and file preview tabs no longer show a separate diff button.

## Upgrade

Vela 1.0.6 and later downloads the update in the background and prompts you to restart. For Vela 1.0.5 and earlier, quit the app, replace it with the copy from the DMG, and reopen it. Keep your existing `~/.vela` directory or the directory set in `VELA_USER_DATA` to retain your conversations.

The macOS build uses an ad-hoc signature and is distributed without notarization. If macOS blocks the first launch, choose **Open Anyway** in System Settings → Privacy & Security. macOS may ask you to confirm privacy or keychain access again after updating.

## Download

| File | Purpose |
| --- | --- |
| `Vela-1.3.8-arm64.dmg` | macOS Apple Silicon installer |
| `Vela-1.3.8-arm64.zip` | macOS Apple Silicon application bundle used by the in-app updater |
| `SHA256SUMS.txt` | SHA-256 checksums for both downloads |
| `SHA256SUMS.txt.sig` | Ed25519 signature the updater uses to verify the checksums |

Both packages contain Vela 1.3.8.

## Validation

- The macOS Apple Silicon production build completed. The package and bundle version fields match 1.3.8, and the in-app notes contain matching entry counts across all five locales.
- The DMG mounted successfully, and the ZIP contained only `Vela.app` at its top level. Both bundles report version 1.3.8 and the identifier `com.vela.desktop`, contain an arm64 executable and the current in-app notes, and passed strict ad-hoc code-signature verification.
- Both package checksums match the signed manifest. The updater’s signature verifier accepted the manifest using the bundled public key.

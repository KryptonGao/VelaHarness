# Vela 1.3.5

New conversations lock their base prompt at the first message and send later mode, tool and memory changes as runtime records. HTML exports are richer and can include visible thinking, and background shell output opens in the workbench. This release also refines side chat, tool cards and the sidebar, and fixes several workbench, memory and Trace issues.

## New

- **Locked base prompt.** New conversations compile their base prompt once at the first send and replay the exact same bytes on later requests, retries, restarts and compaction. Mode, folders, web tools, subagent models, image capability and memory are sent as runtime context records only when they change. Existing conversations keep the prompt they started with. Choose it under Settings → Agent Defaults → Prompt assembly, or with `VELA_PROMPT_ASSEMBLY`.
- **Codex prompt by default.** When `VELA_SYSTEM_PROMPT` is unset, Auto now uses the Codex instructions adapted for Vela.
- **Richer HTML exports.** Exported HTML renders labeled messages with Markdown, highlighted code and UTC timestamps, keeps tool output and diffs in native disclosures, and stays script-free. A new **Export as HTML with visible thinking…** option includes the assistant thinking shown in the client.
- **Background output in the workbench.** Background shell output opens as its own workbench view with the command, shell ID and exit code, and terminal output has a copy button.

## Improved

- Side chat uses the same capsule composer, edge fades and motion as the main chat.
- Overflowing sidebar chat titles scroll at a constant speed on hover.
- Subagent call labels are clearer, and the main agent's avatar is reserved for the main agent.
- Tool chevrons and diff counts stay active between summary segments.
- Edits from an interrupted turn are carried into the next completed turn's change summary.
- Test console output is in English.

## Fixed

- Toggling memory no longer blocks the app; the switch updates immediately and rolls back if saving fails.
- Trace and tool activity no longer mask public OAuth metadata words such as `code`, `query` or `default`. Only real OAuth credentials are redacted.
- Hiding and restoring the floating chat behaves correctly.
- Closing the last fullscreen workbench tab no longer moves the info cards.

## Upgrade

Vela 1.0.6 and later downloads the update in the background and prompts you to restart. For Vela 1.0.5 and earlier, quit the app, replace it with the copy from the DMG, and reopen it. Keep your existing `~/.vela` directory or the directory set in `VELA_USER_DATA` to retain your conversations.

The macOS build uses an ad-hoc signature and is distributed without notarization. If macOS blocks the first launch, choose **Open Anyway** in System Settings → Privacy & Security. macOS may ask you to confirm privacy or keychain access again after updating.

## Download

| File | Purpose |
| --- | --- |
| `Vela-1.3.5-arm64.dmg` | macOS Apple Silicon installer |
| `Vela-1.3.5-arm64.zip` | macOS Apple Silicon application bundle used by the in-app updater |
| `SHA256SUMS.txt` | SHA-256 checksums for both downloads |
| `SHA256SUMS.txt.sig` | Ed25519 signature the updater uses to verify the checksums |

Both packages contain Vela 1.3.5.

## Validation

- The production build completed for macOS Apple Silicon. All five package and bundle version fields match 1.3.5, and the in-app release notes carry version 1.3.5 in all five languages.
- The app was ad-hoc re-signed and both packages were rebuilt from it. The app extracted from the ZIP and the app inside the mounted DMG passed strict code-signature verification. Both bundles report version 1.3.5 and the identifier `com.vela.desktop`.
- The ZIP contains a single top-level `Vela.app` with an arm64 executable.
- Both package checksums match the signed manifest. The updater's signature verifier accepted the manifest using the bundled public key.
- The automated test suites, smoke tests, and update tests were not run for this release.

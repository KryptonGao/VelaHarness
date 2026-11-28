# Vela 1.3.4

Search every conversation's messages and tool output, see Mermaid code blocks as diagrams, and let Browser Use drive the mouse. New conversations now start on your last used model. This release also unifies dialog styling and fixes several agent, worktree and Inbox issues.

## New

- **Full-text chat search.** Search reads message bodies, tool calls and tool output, including archived chats, with project and date filters. Hits stream in newest first, and opening one scrolls to the message and highlights the match.
- **Mermaid diagrams.** Mermaid code blocks render as diagrams in chat and in the Markdown preview.
- **Browser Use mouse input.** Click, double-click, hover, wheel and drag by element or viewport coordinates, with button, click count, modifiers and timeout options. Invalid options are rejected before any input, and a pressed button is always released.
- **Browser Use page state.** Page snapshots describe roles and control states more accurately, and Browser Use can check page state, wait for conditions or URLs, and verify check and uncheck.
- **Last used model.** New conversations default to the model you used last, and reopening a conversation from history keeps its thinking level.
- **Deleted files in bash.** `rm` and `unlink` of named files show as deleted files, and bash output has its own icon.

## Improved

- Dialogs share one consistent look, and question cards are refined.
- The interface caches its stored settings in memory and batches writes instead of making a synchronous call for each one.
- Skill calls use the generic tool icon, and `less`, `more` and `nl` options are no longer counted as files.

## Fixed

- Agents waiting on a follow-up release their concurrency slot, so waiting parents no longer starve their workers, and cyclic waits are rejected.
- Stopping a conversation cancels its queued questions.
- The Agent Inbox loads every page, and open conversations reload after external skills are migrated.
- New worktrees start from the checkout they were created from instead of the main checkout.
- Adding a provider no longer hangs behind a pending sign-in.
- Plan mode's read-only guard rejects `git branch -v <name>`, and pure renames are no longer treated as no change in races.
- Returning to the fullscreen chat no longer slides the info card.

## Upgrade

Vela 1.0.6 and later downloads the update in the background and prompts you to restart. For Vela 1.0.5 and earlier, quit the app, replace it with the copy from the DMG, and reopen it. Keep your existing `~/.vela` directory or the directory set in `VELA_USER_DATA` to retain your conversations.

The macOS build uses an ad-hoc signature and is distributed without notarization. If macOS blocks the first launch, choose **Open Anyway** in System Settings → Privacy & Security. macOS may ask you to confirm privacy or keychain access again after updating.

## Download

| File | Purpose |
| --- | --- |
| `Vela-1.3.4-arm64.dmg` | macOS Apple Silicon installer |
| `Vela-1.3.4-arm64.zip` | macOS Apple Silicon application bundle used by the in-app updater |
| `SHA256SUMS.txt` | SHA-256 checksums for both downloads |
| `SHA256SUMS.txt.sig` | Ed25519 signature the updater uses to verify the checksums |

Both packages contain Vela 1.3.4.

## Validation

- The production build completed for macOS Apple Silicon. All five package and bundle version fields match 1.3.4, and the in-app release notes carry version 1.3.4 in all five languages.
- The app was ad-hoc re-signed and both packages were rebuilt from it. The app extracted from the ZIP and the app inside the mounted DMG passed strict code-signature verification. Both bundles report version 1.3.4 and the identifier `com.vela.desktop`.
- The ZIP contains a single top-level `Vela.app` with an arm64 executable.
- Both package checksums match the signed manifest. The updater's signature verifier accepted the manifest using the bundled public key.
- The automated test suites, smoke tests, and update tests were not run for this release.

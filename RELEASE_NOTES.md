# Vela 1.3.6

File references in Markdown now open the file at the referenced line, and the Background tasks list previews output and call details the same way for live and saved commands. This release also keeps running chats visible in collapsed workspaces and moves the terminal close confirmation onto the shared dialog style.

## New

- **Line-aware file references.** Inline code in Markdown that names a workspace file, such as `src/app.ts:42` or `src/app.ts#L42`, becomes a file chip with its icon. Selecting it opens the file in the preview at that line. Relative, `./`, absolute in-workspace and `a/` or `b/` diff paths are resolved, and ambiguous or outside-workspace paths stay plain code.

## Improved

- **Unified background task details.** In the **Background tasks** tab, expand any row to preview its output, or use its info button to inspect the process and log. Outputs saved before a restart appear under **Finished** with the same preview and detail controls, and clearing finished tasks removes them from the list, not from the conversation.
- The confirmation for closing a terminal with a running command uses the shared dialog layout and a danger-styled **Terminate and close** button.

## Fixed

- Collapsed workspaces in the sidebar still show chats that are starting or streaming, so running work stays visible.
- Background task call details now match the command that produced them, including tasks from earlier sessions.

## Upgrade

Vela 1.0.6 and later downloads the update in the background and prompts you to restart. For Vela 1.0.5 and earlier, quit the app, replace it with the copy from the DMG, and reopen it. Keep your existing `~/.vela` directory or the directory set in `VELA_USER_DATA` to retain your conversations.

The macOS build uses an ad-hoc signature and is distributed without notarization. If macOS blocks the first launch, choose **Open Anyway** in System Settings → Privacy & Security. macOS may ask you to confirm privacy or keychain access again after updating.

## Download

| File | Purpose |
| --- | --- |
| `Vela-1.3.6-arm64.dmg` | macOS Apple Silicon installer |
| `Vela-1.3.6-arm64.zip` | macOS Apple Silicon application bundle used by the in-app updater |
| `SHA256SUMS.txt` | SHA-256 checksums for both downloads |
| `SHA256SUMS.txt.sig` | Ed25519 signature the updater uses to verify the checksums |

Both packages contain Vela 1.3.6.

## Validation

- The production build completed for macOS Apple Silicon. All five package and bundle version fields match 1.3.6, and the in-app release notes carry version 1.3.6 in all five languages with matching entry counts.
- The app was ad-hoc re-signed and both packages were rebuilt from it. The app extracted from the ZIP and the app inside the mounted DMG passed strict code-signature verification. Both bundles report version 1.3.6 and the identifier `com.vela.desktop`, and the bundled in-app release notes report 1.3.6.
- The ZIP contains a single top-level `Vela.app` with an arm64 executable.
- Both package checksums match the signed manifest. The updater's signature verifier accepted the manifest using the bundled public key.
- The automated test suites, smoke tests, and update tests were not run for this release.

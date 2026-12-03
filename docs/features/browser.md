# Browser Panel and Browser Use

Browser Use operates the same Electron `<webview>` pages as the right-hand
Browser Panel. Browser Host owns tab identity, conversation ownership, window
routing and CDP lifecycle; the Panel projects that state. Conversations have
separate tabs but share cookies and site storage in `persist:vela-ui-browser`.
Switching conversations, opening Settings, folding the Panel and selecting
another tab keep guests alive. Closing a tab releases its guest. Restarting the
app does not restore live pages or history.

Conversation links open a Panel tab by default. Settings → Interface
→ Conversation links can select the system browser. Modified clicks
retain native handling. Rendering a link does not open a browser.

## Import Chrome site data

Open **Settings → Interface → Import Chrome site data** and click **Open Chrome**.
Vela opens the installed Google Chrome in a fresh session. Visit the sites you
want, sign in as needed, and close all of that session's windows. Vela then
shows the captured sites. Cancel in Vela to close the session and discard it.
The app includes the Playwright runtime and keeps the captured snapshot in
memory while you choose sites. If you already have a Playwright `storageState`
export, use the file picker instead.

Select **All sites**, or **Selected sites** to search and check individual
hostnames. Click **Import sites** to apply the selection to Vela's shared
built-in browser. Reload any open pages that need to pick up the changes.

Selection uses exact hostnames. A domain cookie appears under its declared
domain and keeps its original subdomain scope. Select the parent domain as well
when a site needs its shared cookies. LocalStorage stays scoped to
its scheme, host and port. Matching cookies and storage keys are overwritten.
The result reports how many cookies and LocalStorage entries were written and
how many records were skipped, including expired cookies and partitioned data.

## Element annotations for the Agent

Annotations the user sends with a message stay available to the Agent: `browser_annotations`
lists them (read-only) and `browser_annotation_resolve` waits for the page to settle, re-finds the
same element, returns Before and After screenshots and marks the annotation handled. Picked
elements also carry the framework component and source location when the page runs React, Vue
or Svelte in development mode. See [element annotations](../requirements/browser-annotations.md).

## Persistent Node REPL

Execution-mode agents use `browser_repl({code, timeoutMs?})` and
`browser_repl_reset()`, subject to the existing ask/smart/full execution policy.
The REPL has local Node machine access. Plan and read-only agents should not
receive these tools. Each `(conversationId, agentId)` has its own persistent
utility process, variables, functions and top-level await. Entire invocations
are serialized per conversation, including across agents; other conversations
can run concurrently. The default timeout is 30 seconds, capped at 120 seconds.

The worker entry is packaged as `out/main/browser-repl-worker.mjs`. Its imported
Browser Client and built-in skill text are bundled with it; no external Node
installation or new runtime dependency is required. The first invocation
returns the API/workflow documentation. Node 24 evaluator callbacks, domain
errors and REPL error output settle failures; console output has a separate
stream. Output is limited to 100 content items, 64 KiB per text item and 8 MiB
per invocation. Screenshots are image content, not local paths.

```js
var browser = await agent.browsers.get("iab");
await browser.tabs.list();
var tab = await browser.tabs.open("http://localhost:3000");
nodeRepl.write(await tab.snapshot());
// Use a fresh snapshot reference or an unambiguous semantic locator.
await tab.query({ role: "textbox", name: "Name" }).fill("Ada");
nodeRepl.write(await tab.snapshot());
nodeRepl.emitImage(await tab.screenshot());
```

Tabs expose `list`, `open(url)`, `get(id)`, `selected()`, `select(id)` and
`close(id)`. A tab exposes `url`, `title`, `goto`, `back`, `forward`, `reload`,
`snapshot`, `query`, `frame`, `press`, `scroll`, `screenshot`, `evaluate`,
`console`, `network`, `mouse`, `waitForUrl`, `viewport`, `dialogs`, `downloads`, `diagnostics` and `performance`. `query({ref}|{role,name}|{text}|{css})`
returns a locator with `click`, `dblclick`, `hover`, `fill`, `type`, `press`,
`selectOption`, `check`, `uncheck`, `state` and `waitFor`. `frame(frameId)` returns
the DOM interface scoped to that frame. Console/network accept `{since,limit}`;
collection is bounded and does not automatically capture response bodies.
Always inspect before acting and verify afterward. Await browser operations.

## Per-tab viewport

Use `tab.viewport.set({ width, height })` to size an existing top-level tab's
viewport in CSS pixels for responsive checks. It affects only that tab, opens
no tabs or windows, and does not change the user agent or enable mobile or touch
emulation. Frames do not expose `viewport`. `tab.viewport.reset()` clears the
override so the tab follows the Browser Panel's size again. Each dimension must be
an integer from 1 to 8192, with at most 16,777,216 CSS pixels in total. Invalid
sizes leave the current viewport unchanged. In the panel, the embedded page is
scaled down to fit; screenshots still use the full viewport at the page's pixel ratio.
A native child tab cannot be scaled inside the panel: if its fixed viewport is larger
than the space available, it renders offscreen. The agent can still interact and take
full-size screenshots. Enlarge the panel or reset the viewport to view it directly.

```js
await tab.viewport.set({ width: 390, height: 844 });
nodeRepl.write((await tab.snapshot()).viewport);
nodeRepl.emitImage(await tab.screenshot());
await tab.viewport.reset();
```

## Mouse input

Locator `click`, `dblclick` and `hover` take `{button, clickCount, modifiers,
position, timeout}` (`dblclick` and `hover` accept the subset that applies).
`button` is `left`, `right`, `middle`, `back` or `forward`; `clickCount` is 1–3;
`position` is an offset from the element's top-left corner and must lie inside it.
`tab.mouse` (also on `tab.frame(id)`) takes coordinates in the viewport of that
tab or frame: `click(x, y, opts)`, `dblclick(x, y, opts)`, `move(x, y)`,
`wheel(x, y, {deltaX, deltaY})` and `drag([{x, y}, ...], {button, modifiers, steps})`.
`wheel` is real wheel input at a position; `scroll({x, y})` remains a page-level
delta scroll. Every pointer action first moves the pointer, so `:hover` and
`mouseover` fire before the press. A drag presses at the first point, moves along
the interpolated path and releases at the last point inside one call.

Locator and coordinate operations share one input layer. Frame coordinates are
mapped through the owner content quad once per call; cross-process frames use their
own session. Arguments are validated before the page is touched: unknown options,
a bad `button`, non-finite or out-of-viewport coordinates, `clickCount` outside 1–3,
or an oversized drag path throw `INVALID_ARGUMENT` and send no input. A pressed
button is always released, including after cancellation, timeout or a failed move;
modifiers travel with each event, so none is ever left held. Not covered: touch,
multi-finger gestures, pen input, and HTML5 drag-and-drop (`DataTransfer`).

## Page state and waiting

The snapshot lists `[ref] role name [states]`. Roles, `aria-labelledby` (resolved
inside the element's own Shadow Root) and states come from one set of page-side
helpers shared with element annotations: radios, range inputs and submit buttons
have their own roles, and `checked`, `selected`, `expanded`, `pressed`, `disabled`,
`readonly`, `required` and a slider's value are shown. More than 2,000 listed nodes
ends the snapshot with a truncation line and sets `truncated` and `nodeCount`.
`state()` reads one element without scrolling or actionability checks (password and
sensitive-autofill values are never returned). `waitFor({state, timeout})` waits for
`visible`, `hidden`, `attached` or `detached` and tolerates navigation meanwhile;
`tab.waitForUrl(text, {exact, timeout})` polls the tab URL. Every locator method
accepts a trailing `{timeout}` in milliseconds (0–30,000, default 3,000) for how
long to wait for the element. `check()` and `uncheck()` click only when needed and
verify the final state, failing with `STATE_NOT_REACHED` or `NOT_CHECKABLE`.

## Screenshots and end-to-end workflows

`tab.screenshot()` still captures the visible viewport. Use one of these forms on a top-level tab for offscreen content:

```js
nodeRepl.emitImage(await tab.screenshot({clip: {x: 80, y: 1200, width: 360, height: 200}}));
nodeRepl.emitImage(await tab.screenshot({fullPage: true}));
```

Clip coordinates are **document CSS pixels**, not mouse/viewport coordinates. For a `getBoundingClientRect()` measured in the root document, add `scrollX` and `scrollY` to its left and top. The rectangle must lie inside the document. Larger images are assembled from viewport-sized tiles at the page's pixel ratio: the guest stays at its current scroll position and keeps its viewport override. Tiled captures are not atomic if the page is animating. A region or full page is limited to 16,384 output pixels per side, 16,777,216 pixels total and 128 tiles. Await one screenshot at a time per tab. If the capture or REPL output is too large, request a smaller clip. Each result is `{data, mimeType, width, height}`; dimensions come from the PNG.

### Popups and dialogs

In `browser.tabs.list()`, an owned popup has `kind: 'popup'` and `openerTabId` (its immediate opener). After triggering it, find that row and use `browser.tabs.get(id)` to inspect or operate its native window; `browser.tabs.close(id)` closes it. A native popup is not selectable in the Panel and does not support a Panel viewport override. Popups opened from unowned manual pages cannot be claimed retroactively. A popup that closes itself, or whose opener closes, loses its handle.

`tab.dialogs.current()` returns `null` or `{id,type,message,defaultPrompt,frameId}` for an open JavaScript dialog. `waitFor({timeout})` waits up to 5 seconds by default (0–30,000 ms). Start the handler **before awaiting a blocking click**; pass the observed ID to `accept(id,promptText?)` or `dismiss(id)`. Stale IDs cannot answer a later dialog. The same tab interface handles dialogs from its frames.

```js
await Promise.all([
  tab.dialogs.waitFor().then(info => info.type === 'confirm' && info.message === 'Save changes?'
    ? tab.dialogs.accept(info.id) : tab.dialogs.dismiss(info.id)),
  tab.query({role: 'button', name: 'Save'}).click(),
]);
```

Electron's main-world `window.prompt()` throws rather than opening a native text-entry dialog. For a test of that path, `tab.dialogs.withPrompt({accept:true,promptText:'report'}, () => tab.query({text:'Name report'}).click())` explicitly supplies **one** synchronous answer in the current top-level document. It returns the observed message and default; omitting `promptText` accepts the default, and `{accept:false}` returns `null` to the page. The original function is restored after the first prompt, callback failure, cancellation or expiry. It does not change manual browsing, add a preload, or set a policy for future documents.

### Download results

Arm the expected export and trigger it in the **same REPL call**. Prefer matching the exact initial URL (including query, ignoring fragment); this also works across redirects. If the application creates a dynamic blob URL, omit `url` to reserve the next download from this tab. Arming does not initiate a request. An unarmed or nonmatching download retains Electron's native handling.

```js
const {id} = await tab.downloads.arm({url: exportUrl});
await tab.query({role: 'link', name: 'Export CSV'}).click();
const result = await tab.downloads.waitFor(id, {timeoutMs: 15000});
if (result.status !== 'completed') throw Error(result.error ?? result.status);
const csv = require('node:fs').readFileSync(result.path, 'utf8');
```

`list()` returns this tab's retained records (`armed`, `in-progress`, `completed`, `cancelled` or `failed`); only completed records expose a local path. `waitFor` returns a terminal record, or throws on a wait timeout, lost ownership or tab closure. A wait timeout does not cancel a transfer already in progress: reuse the ID in a later call. The default arm timeout is 15 seconds and the default wait is 30 seconds (`timeoutMs`: 1–120,000). An unused arm expires at invocation end. Chromium saves to a private, generated temporary directory with a sanitized filename, never a caller-selected path. Read or copy the result before closing the tab or eviction (8 records per tab, 32 per host; 4 pending tickets, 32 MiB per file). Tab closure and host disposal remove managed files.

## Network and performance diagnostics

`tab.network({since,limit})` returns `{collectedAt,cursor,entries}`. Each redirect hop has its own row. Entries update as data arrives: status, protocol, cache/service worker flags, time to response, DNS/connect/TLS/send/header timing offsets (ms), encoded transfer bytes, decoded body bytes, cancellation/blocking or failure when available. Request IDs are scoped to the tab and its iframe sessions; updates advance the cursor. At most 500 rows are retained. HTTP(S)/WebSocket URLs keep origin and pathname but drop userinfo, query and fragment. Other URLs are redacted. No request/response headers, bodies, cookies or raw protocol payloads are collected by this API.

`tab.diagnostics.layout()` reads only CSS layout viewport, visual viewport and content bounds. `tab.performance.trace({durationMs})` observes animation frames and Long Animation Frames in the tab's **root document** for 100–5,000 ms (default 1,000). Run it concurrently with an action to see frame intervals, blocking time and, when Chromium attributes them, the longest root-document scripts with redacted source URLs and function names:

```js
const [trace] = await Promise.all([
  tab.performance.trace({durationMs: 1500}),
  tab.query({role: 'button', name: 'Render chart'}).click(),
]);
nodeRepl.write({coverage: trace.coverage, truncated: trace.truncated, slow: trace.longAnimationFrames});
```

One trace can run per tab; navigation, closure or cancellation ends it. `coverage` reports visibility, frame sampling and long-frame observer availability. A hidden/throttled tab or lack of samples is not evidence of smooth rendering. Output is bounded to 300 frame samples, 100 long frames and 5 scripts per long frame; `truncated` flags limits. This is a rendering timeline, not a browser-wide DevTools recording, JS CPU stack profile or arbitrary CDP channel.

## Ownership and lifecycle

`BrowserSessionRegistry` and `BrowserHost` hold authoritative tab state. The
renderer projects Host snapshots through `BrowserController`/`BrowserStore`.
Manual navigation and agent navigation both operate the same guest WebContents.
Host validates the local main-frame IPC sender, guest embedder, persistent
session identity, unique binding, conversation ownership and window ownership.
Agents receive logical tab IDs, never WebContents IDs. Unowned manual pages are
listed for discovery and claimed on first reference.

`BrowserViewHost` stays mounted independently of the current conversation,
Settings and workbench presence. Hidden guests retain their viewport; new
background guests use the window's last browser size, or 1024×768. Showing a
guest without a viewport override updates its size from the actual Panel.
Foreground agent open/select requests expand the Panel; background requests
update only their own tabs.
The Panel shows browser operation status and can stop the conversation.

Agent inputs also show an app-owned mouse pointer without a text label, with
click, typing, key, selection or scrolling feedback. Its coordinates come from
the actual CDP input target, with iframe positions mapped into the root CSS
viewport. Scrolling indicates the center of the operated frame. Each page starts
with an idle pointer, which stays at its last position between actions, after
completion/cancellation and through navigation. Only action feedback expires;
subsequent targets move the same mounted pointer with an interruptible 320ms
transition. Tab closure removes it; hidden tabs do not display it. The overlay does
not intercept manual input or appear in the page DOM or Agent screenshots,
and respects the system's reduced-motion preference.

Each invocation binds trusted window/conversation/agent/turn/invocation identity
to a dedicated MessagePort. Completion revokes that invocation. Abort, timeout
or worker failure revokes before cancelling RPC and ending the worker. Later
execution reports that the Node context was rebuilt. Reset preserves pages and
login state. Leftover callbacks cannot use the browser during later calls.
Local Node callbacks can still run until termination: this is an execution
permission boundary. Tab closure immediately rejects its pending operations.
Window closure and runtime disposal clean up workers, guests, CDP and listeners.

Snapshot references retain actual node identity and a page generation; navigation
and node replacement invalidate them. Locators require one match, visibility,
enabled controls, and stable layout. Open Shadow DOM and same-origin/cross-origin
frames are supported; OOPIFs use CDP child sessions. Clicks, typing and keys use
CDP input. Hidden-page keyboard input uses focus emulation without focusing the
user's window. Public `evaluate` executes in the page's main world so application
globals are accessible; reference bookkeeping uses an isolated world.
Accessibility text is a DOM-derived approximation. Affine iframe transforms are
mapped through content quads; perspective transforms fail explicitly.

Console/network records include a collection start timestamp, bounded records
and cursors. See [network and performance diagnostics](#network-and-performance-diagnostics) for fields and scope. Screenshots contain actual PNG dimensions
and return model image content, with previews retained in tool cards/history.
REPL evaluator errors carry structured metadata and mark failed tool results.

Guest security retains sandboxing, context isolation, web security, disabled
Node integration, no Vela preload and HTTP(S) navigation. Links and buttons that
request a new tab open in the source conversation's workbench. A background
request (such as a middle-click or Cmd/Ctrl-click) leaves the selected tab alone.
Explicit popup requests, including sized sign-in windows, still use a separate
window showing the current origin. Both use the same isolated browser session.

New tabs embed Chromium's child WebContents in a native view so that opener
messaging, form POSTs, inherited HTML sandbox restrictions and `window.close()`
survive. They are regular Browser Use logical tabs and can outlive their opener.
The app's DOM annotation overlay is available on webview-backed tabs, not native
child views. Up to eight page-created tabs can be open per app window. Explicit
popup trees remain limited to eight per tab and close with their opener.
Native popup handles and managed download results stay in the owning window and conversation. Arbitrary CDP forwarding, a remote debugging port and automated uploads are not exposed.

## Passkeys and native authentication

Remote pages use Chromium's `navigator.credentials` implementation. The browser
session handles `select-webauthn-account` with a native account chooser that
shows the relying party, requesting frame URL and supplied account identities.
Selection requires user input; cancellation, navigation, renderer failure and
page closure settle the callback exactly once. The chooser accepts only frames
belonging to registered browser guests/popups in the browser partition. Device,
camera and other permissions remain denied by default; WebAuthn does not require
a broad WebUSB/WebHID grant.

Electron 44 does not notify the app when the page aborts or times out a credential
request. A chooser is therefore replaced by a new request from the same frame,
and expires after 60 seconds. Page-triggered cancellation cannot dismiss it
immediately through this version's native API; users can dismiss it with Cancel.

On macOS, startup reads the executable's actual code-signing entitlements. A
matching `<APP_ID_PREFIX>.com.vela.desktop.webauthn` keychain access group enables
Electron's Touch ID / Secure Enclave authenticator. The signing profile must
authorize that group. The prefix comes from the provisioning profile and may
differ from the Team ID. Credentials are device-bound, partition-specific and
depend on the persisted browser profile. Unsigned local builds do not enable
Touch ID. Windows retains its native OS authentication path; external keys
depend on the platform/key's supported WebAuthn features.

The existing unsigned build remains available. To create a signed macOS build,
provide a Developer ID signing certificate and a matching provisioning profile:

```sh
export VELA_MAC_SIGNING_IDENTITY='Developer ID Application: …'
export VELA_MAC_PROVISIONING_PROFILE='/absolute/path/Vela.provisionprofile'
pnpm --filter @vela/desktop dist:mac:signed
```

The signed packaging script validates the profile's app identifier and keychain
group, embeds the profile, and creates temporary signing entitlements. It does
not acquire certificates/profiles or notarize the app by itself. A successful
configuration is not proof of hardware support; verify a real registration and
authentication on a correctly signed build before releasing it.

Electron 44.5.1 does **not** expose existing Safari/iCloud Keychain passkeys through
its Touch ID authenticator. Its external-key flow also lacks PIN collection:
requests requiring a key PIN are rejected. The upgrade from 44.4.5 includes the
fix that rejects these requests instead of crashing the app. Conditional passkey
autofill and physical authenticator behavior need separate device validation.
For those unsupported cases, users can use another sign-in method or the system
browser; system-browser cookies do not automatically transfer into Vela.
See the [Electron WebAuthn API](https://www.electronjs.org/docs/latest/api/app#appconfigurewebauthnoptions-macos),
[account-selection event](https://www.electronjs.org/docs/latest/api/session#event-select-webauthn-account),
and [PIN crash fix](https://github.com/electron/electron/pull/54403).

Browser tools register only when a browser service is injected. Execution-mode
main/general agents share the conversation's pages with separate REPL bindings;
Plan/explore agents cannot use them. Existing ask/smart/full permissions display
and assess JavaScript code. No additional site approval is applied. Browser
executions count as potential workspace mutations for Git refresh, subagent
mutation tracking and Goal validation invalidation.

## Element annotations

The panel toolbar has an annotation toggle. In annotation mode the main process
drives CDP (`Overlay.setInspectMode`, `DOM.*`, isolated-world probes) to pick
an element, including inside iframes and open shadow roots; nothing is injected
into the page. The popover, numbered markers and element boxes are drawn by the
app above the `<webview>`, so they never reach the DOM or Agent screenshots.

A committed annotation becomes an `element` reply card next to the text-reply
cards (`browser/reply-store.ts`). On send the message gets a quoted reference
block (redacted URL, element description, selector, geometry, whitelisted
styles) and up to 4 cropped screenshots ("see image N"), at most 20
annotations per message. Password and one-time-code fields are never read and
are masked in crops. Navigation or removal marks annotations stale. Requirement
and acceptance details: [requirements/browser-annotations.md](../requirements/browser-annotations.md).

```sh
pnpm --filter @vela/desktop test:browser
node apps/desktop/test/browser-annotation-electron-smoke.mjs   # needs pnpm build
```

## Build and validation

The worker, Browser Client and embedded API guide are bundled into the main
output; the built-in skill source ships at `out/main/skills/browser-use/SKILL.md`.
The runtime uses Electron's embedded Node and `utilityProcess.fork` with
MessageChannelMain. No user-installed Node is needed. See the
[Electron utility process API](https://www.electronjs.org/docs/latest/api/utility-process)
and [public browser workflow](https://learn.chatgpt.com/docs/browser?surface=app).

```sh
pnpm --filter @vela/desktop test:browser
pnpm --filter @vela/desktop test:browser-repl
node --experimental-strip-types apps/desktop/test/browser-data-capture-chrome-smoke.mjs  # requires installed Google Chrome
pnpm --filter @vela/agent test
pnpm typecheck
pnpm --filter @vela/desktop build
node apps/desktop/test/browser-auth-electron-smoke.mjs
node_modules/.bin/electron apps/desktop/test/browser-electron-smoke.mjs
node apps/desktop/test/browser-use-electron-smoke.mjs
```

The first Electron smoke uses the real App/Panel and checks navigation, storage,
conversation ownership and page retention through tabs, folding and Settings.
The second uses real guests, CDP and the bundled utility worker for login reuse,
forms, frames, Shadow DOM, stale references, failures, context recovery,
concurrency and code-edit/HMR/screenshot on the same page. It also checks offscreen screenshot pixels, JavaScript dialog outcomes, exported file contents and cleanup, redirect metadata and tab-scoped traces. Its fixture avoids
model/network dependencies outside local HTTP servers.

The authentication smoke uses local origins to verify cross-origin OAuth
callbacks, logical popup discovery and input, opener messaging/closure, blank popups, form POST, navigation guards
and nested-window cleanup. A CDP virtual resident authenticator exercises real
WebAuthn registration/authentication and the session account-selection handler.
This does not verify Touch ID hardware, signature/provisioning authorization or
third-party account login, and uses no personal credentials.

For packaged-artifact checks, build a macOS directory with
`pnpm --filter @vela/desktop exec electron-builder --mac --arm64 --dir` and set
`VELA_SMOKE_WORKER` to the packaged `app.asar/out/main/browser-repl-worker.mjs`
for the Browser Use runner. The Panel smoke accepts `VELA_BROWSER_SMOKE_APP_PATH`
pointing to the packaged `app.asar/out/main/index.mjs`.

/** Local-only authentication integration: native popup relationships and WebAuthn. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app, BrowserWindow, nativeImage, session, webContents } from "electron";
import { registerUiBrowserSecurity } from "../src/main/browser-security.ts";
import { browserChildTabs, windowForBrowserPage } from "../src/main/browser-child-tabs.ts";
import { registerBrowserWebAuthn } from "../src/main/browser-webauthn.ts";
import { BrowserCdp } from "../src/main/browser-cdp.ts";
import { BrowserHost } from "../src/main/browser-host.ts";

const temporary = process.env.VELA_AUTH_SMOKE_TEMP ?? mkdtempSync(join(tmpdir(), "vela-browser-auth-"));
app.setPath("userData", join(temporary, "profile"));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, message) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) { if (await check()) return; await pause(25); }
  throw new Error(`Timed out: ${message}`);
}
let base;
let sandboxScripts = 0;
const server = createServer((request, response) => {
  if (request.url === "/sandbox-script-ran") { sandboxScripts++; response.end("recorded"); return; }
  if (request.url === "/redirect-blocked") { response.writeHead(302, { Location: "file:///tmp/private" }); response.end(); return; }
  response.setHeader("Content-Type", "text/html");
  if (request.url === "/sandbox-popup") {
    response.end('<title>Sandbox child</title><script>fetch("/sandbox-script-ran")</script>'); return;
  }
  if (request.url === "/sandbox") {
    response.end(`<iframe sandbox="allow-same-origin allow-popups" style="width:600px;height:300px" srcdoc='<a href="${base}/sandbox-popup" target="_blank">Restricted popup</a>'></iframe>`); return;
  }
  if (request.url === "/callback") {
    response.setHeader("Set-Cookie", "auth=complete; SameSite=Lax; Path=/");
    response.end(`<script>opener.postMessage({type:'authenticated'},${JSON.stringify(base)});close()</script>`); return;
  }
  response.end(`<!doctype html><title>Fixture</title><h1>Login fixture</h1><a id="modified" href="/modified">Modified link</a><script>
    window.received=[];addEventListener('message',e=>received.push({origin:e.origin,data:e.data}));
  </script>`);
});
const posts = [];
const provider = createServer((request, response) => {
  if (request.url === "/authorize") { response.writeHead(302, { Location: base + "/callback" }); response.end(); return; }
  if (request.method === "POST") {
    let body="";request.on('data',chunk=>body+=chunk);request.on('end',()=>{
      posts.push(body);response.setHeader("Content-Type","text/html");response.end('<h1>POST received</h1>');
    }); return;
  }
  response.setHeader("Content-Type", "text/html");
  response.end(`<title>Provider</title><h1>Provider login</h1><button id="continue" onclick="this.textContent='Ready'">Continue</button>`);
});
const watchdog = setTimeout(() => { console.error("Browser authentication smoke timed out"); app.exit(1); }, 60000);
async function run() {
  try {
    await Promise.all([new Promise(resolve => server.listen(0, "127.0.0.1", resolve)),
      new Promise(resolve => provider.listen(0, "127.0.0.1", resolve))]);
    base = `http://127.0.0.1:${server.address().port}`;
    const providerBase = `http://127.0.0.1:${provider.address().port}`;
    await app.whenReady();
    const browserSession = session.fromPartition("persist:vela-ui-browser");
    browserSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    browserSession.setPermissionCheckHandler(() => false);
    const win = new BrowserWindow({ show: false, webPreferences: { webviewTag: true, sandbox: true, contextIsolation: true } });
    const accountPrompts = [];
    let holdAccount = false;
    const disposeWebAuthn = registerBrowserWebAuthn(browserSession, {
      selectionTimeoutMs: 300,
      contentsFromFrame: frame => webContents.fromFrame(frame),
      parentForContents: windowForBrowserPage,
      showMessageBox: async (parent, options) => {
        assert.equal(parent, win); accountPrompts.push(options);
        if (holdAccount) return new Promise(resolve => options.signal.addEventListener("abort",
          () => resolve({ response: 0, checkboxChecked: false }), { once: true }));
        return { response: 1, checkboxChecked: false };
      },
    });
    const host = new BrowserHost(contents => new BrowserCdp(contents), browserSession);
    host.registerWindow(win.id, win.webContents);
    const command = input => host.command(win.id, win.webContents, true, input);
    await command({ type: 'activate', conversationId: 'auth' });
    const popups = [], children = [];
    registerUiBrowserSecurity(win.webContents, undefined, options => {
      const popup = new BrowserWindow({ ...options, show: false, parent: win });
      popups.push(popup); children.push({ kind: 'new-window', webContents: popup.webContents, destroy: () => popup.destroy() });
      return popup;
    }, browserChildTabs(win, {
      canOpenChildTab: opener => host.canOpenChildTab(opener),
      adoptChildTab: (opener, contents, foreground, place) => {
        host.adoptChildTab(opener, contents, foreground, place);
        const tab = host.registry.list(win.id).find(record => record.guestId === contents.id);
        children.push({ kind: foreground ? 'foreground-tab' : 'background-tab', webContents: contents, tabId: tab.id,
          destroy: () => contents.close() });
      },
    }), (opener, popup) => host.adoptPopup(opener, popup));
    const renderer = join(temporary, "fixture.html");
    writeFileSync(renderer, '<webview partition="persist:vela-ui-browser" src="about:blank" allowpopups style="width:800px;height:600px"></webview>');
    await win.loadFile(renderer);
    await until(() => webContents.getAllWebContents().some(w => w.getType() === "webview"), "guest attachment");
    const guest = webContents.getAllWebContents().find(w => w.getType() === "webview");
    host.registerGuest(win.id, guest);
    await command({ type: 'open', id: 'opener' });
    await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
    await guest.loadURL(base);
    const open = async (url, name = "auth") => {
      const count = popups.length;
      let timer;
      const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("window.open evaluation did not complete")), 5000); });
      try { await Promise.race([guest.executeJavaScript(`window.authPopup=window.open(${JSON.stringify(url)},${JSON.stringify(name)},'width=500,height=700');true`, true), deadline]); }
      finally { clearTimeout(timer); }
      await until(() => popups.length > count, "popup creation");
      const popup = popups.at(-1);
      await until(() => !popup.webContents.isLoading(), "popup loaded");
      return popup;
    };
    const popupContext = { windowId: win.id, conversationId: 'auth', agentId: 'agent', turnId: 'turn', invocationId: 'popups' };
    const endPopups = host.beginInvocation(popupContext);
    const invokePopup = (method, id, ...args) => host.invoke(popupContext, method, id, args);
    const listPopups = async () => (await invokePopup('tabs.list')).filter(row => row.kind === 'popup');
    const popup = await open(providerBase);
    await until(() => popup.webContents.getURL() === providerBase + "/", "provider origin");
    const preferences = popup.webContents.getLastWebPreferences();
    assert.equal(preferences.sandbox, true); assert.equal(preferences.contextIsolation, true);
    assert.equal(preferences.nodeIntegration, false); assert.equal(preferences.preload, undefined);
    assert.equal(popup.webContents.session, browserSession);
    assert.deepEqual(await popup.webContents.executeJavaScript('({opener:!!opener,node:typeof require,api:typeof window.vela})'),
      { opener: true, node: "undefined", api: "undefined" });
    const [login] = await listPopups();
    assert.deepEqual(login, { id: login.id, url: providerBase + '/', title: 'Provider', kind: 'popup', openerTabId: 'opener' });
    assert.deepEqual(await invokePopup('tabs.get', login.id), { id: login.id });
    assert.deepEqual(await invokePopup('tabs.selected'), { id: 'opener' });
    assert.equal(host.state(win.id).tabs.some(tab => tab.id === login.id), false);
    assert.match((await invokePopup('snapshot', login.id)).text, /Provider login/);
    await invokePopup('click', login.id, { css: '#continue' });
    assert.match((await invokePopup('snapshot', login.id)).text, /button Ready/);
    await guest.executeJavaScript(`authPopup.postMessage('ping',${JSON.stringify(providerBase)})`);
    await popup.webContents.executeJavaScript(`location.href=${JSON.stringify(providerBase + "/authorize")}`);
    await until(() => popup.isDestroyed(), "provider callback closes popup");
    await until(() => guest.executeJavaScript("received.some(e=>e.data.type==='authenticated')"), "opener postMessage callback");
    assert.equal(await guest.executeJavaScript("location.href"), base + "/");
    assert.match(await guest.executeJavaScript("document.cookie"), /auth=complete/);
    assert.equal(await guest.executeJavaScript("authPopup.closed"), true);
    assert.deepEqual(await listPopups(), []);
    await assert.rejects(invokePopup('tabs.get', login.id), { code: 'tab-closed' });
    console.log("PASS popup discovery and browser action; native cross-origin OAuth redirect, opener/postMessage/self-close, session reuse and isolation");

    const blank = await open("about:blank", "blank");
    await guest.executeJavaScript(`authPopup.location.href=${JSON.stringify(providerBase)}`);
    await until(() => blank.webContents.getURL() === providerBase + "/" && !blank.webContents.isLoading(), "blank popup later navigation");
    assert.equal(blank.webContents.getLastWebPreferences().preload, undefined);
    assert.equal(await blank.webContents.executeJavaScript("!!opener"), true);
    const [blankPage] = await listPopups();
    assert.notEqual(blankPage.id, login.id);
    await invokePopup('tabs.close', blankPage.id);
    await until(() => blank.isDestroyed(), "Browser Use closes the native popup window");
    await until(() => guest.executeJavaScript("authPopup.closed"), "native close reaches the opener's WindowProxy");
    assert.deepEqual(await listPopups(), []);
    console.log("PASS about:blank popup then provider navigation with retained opener and Browser Use close");

    await guest.executeJavaScript(`(()=>{const f=document.createElement('form');f.method='POST';f.target='_blank';f.action=${JSON.stringify(providerBase + "/post")};const i=document.createElement('input');i.name='state';i.value='oauth-proof';f.append(i);document.body.append(f);f.submit()})()`, true);
    await until(() => posts.length === 1, "popup POST body");
    assert.equal(posts[0], "state=oauth-proof");
    const postTab = children.at(-1);
    assert.equal(postTab.kind, 'foreground-tab'); assert.equal(windowForBrowserPage(postTab.webContents), win);
    postTab.destroy();
    const windowsBefore = popups.length, countBefore = children.length;
    await guest.executeJavaScript(`window.tabLogin=window.open(${JSON.stringify(providerBase)},'_blank');true`, true);
    await until(() => children.length > countBefore, 'script-opened tab');
    const loginTab = children.at(-1);
    assert.equal(loginTab.kind, 'foreground-tab'); assert.equal(popups.length, windowsBefore);
    await until(() => loginTab.webContents.getURL() === providerBase + '/' && !loginTab.webContents.isLoading(), 'tab loaded');
    assert.equal(await loginTab.webContents.executeJavaScript('!!opener'), true);

    const nativeView = win.contentView.children.find(view => view.webContents === loginTab.webContents);
    assert.ok(nativeView);
    const expectViewport = async ({ width, height }) => {
      await until(async () => {
        const actual = await loginTab.webContents.executeJavaScript('[innerWidth, innerHeight]');
        return actual[0] === width && actual[1] === height;
      }, `native layout viewport ${width}×${height}`);
    };
    const context = { windowId: win.id, conversationId: 'auth', agentId: 'agent', turnId: 'turn', invocationId: 'viewport' };
    const finish = host.beginInvocation(context);
    const invoke = (method, ...args) => host.invoke(context, method, loginTab.tabId, args);
    const place = bounds => command({ type: 'place-native', tabId: loginTab.tabId, bounds });
    assert.equal(nativeView.getVisible(), false);
    win.webContents.setZoomFactor(1.5);
    loginTab.webContents.setZoomFactor(1.25);
    const panel = { x: 0, y: 36, width: 200, height: 150 };
    const panelDip = { x: 0, y: 54, width: 300, height: 225 };
    const fitting = { width: 160, height: 120 };
    const fittingDip = { x: 50, y: 91, width: 200, height: 150 };
    await place(panel);
    await invoke('viewport.set', fitting);
    await expectViewport(fitting);
    assert.deepEqual(nativeView.getBounds(), fittingDip);
    assert.equal(nativeView.getVisible(), true);
    assert.equal(loginTab.webContents.isFocused(), false);

    const fixed = { width: 732, height: 496 };
    const fixedDip = { x: 0, y: 0, width: 915, height: 620 };
    await invoke('viewport.set', fixed);
    assert.deepEqual(nativeView.getBounds(), fixedDip);
    assert.equal(nativeView.getVisible(), false);
    assert.equal(loginTab.webContents.isFocused(), false);
    try {
      await expectViewport(fixed);
      const dpr = await loginTab.webContents.executeJavaScript(`(() => {
        document.body.style.overflow = 'hidden';
        document.body.insertAdjacentHTML('beforeend',
          '<div style="position:fixed;right:0;bottom:0;width:24px;height:24px;background:#f0f"></div>' +
          '<button id="far-input" aria-label="Far input" style="position:absolute;left:672px;top:436px;width:24px;height:24px;border:0;padding:0;background:#0ff"></button>');
        window.farInput = null;
        document.querySelector('#far-input').addEventListener('click', event => {
          window.farInput = { trusted: event.isTrusted, column: event.clientX, row: event.clientY };
        });
        return devicePixelRatio;
      })()`);
      const expectScreenshot = async () => {
        await until(async () => {
          const { data } = await invoke('screenshot');
          const png = nativeImage.createFromBuffer(Buffer.from(data, "base64"));
          const { width, height } = png.getSize();
          if (width !== Math.round(fixed.width * dpr) || height !== Math.round(fixed.height * dpr)) return false;
          const bitmap = png.toBitmap({ scaleFactor: 1 });
          const pixel = (column, row) => {
            const offset = (Math.floor(row * dpr) * width + Math.floor(column * dpr)) * 4;
            return bitmap.subarray(offset, offset + 4).toString("hex");
          };
          return pixel(fixed.width - 12, fixed.height - 12) === "ff00ffff" && pixel(684, 448) === "ffff00ff";
        }, "full native CDP screenshot with fixed and absolute far-edge markers beyond the panel");
      };
      await expectScreenshot();
      await expectViewport(fixed);
      assert.deepEqual(nativeView.getBounds(), fixedDip);
      assert.equal(nativeView.getVisible(), false);
      assert.equal(loginTab.webContents.isFocused(), false);
      const point = { x: 684, y: 448 };
      await invoke('mouse.click', point.x, point.y);
      await until(() => loginTab.webContents.executeJavaScript('!!window.farInput'), "CDP input beyond the panel in the hidden native tab");
      assert.deepEqual(await loginTab.webContents.executeJavaScript('window.farInput'), { trusted: true, column: point.x, row: point.y });
      assert.equal(nativeView.getVisible(), false);
      await place(null);
      await invoke('viewport.reset');
      await expectViewport({ width: 240, height: 180 });
      assert.equal(nativeView.getVisible(), false);
      await place(panel);
      assert.deepEqual(nativeView.getBounds(), panelDip);
      await place({ ...panel, width: 250 });
      await expectViewport({ width: 300, height: 180 });
      await place(null);
      assert.equal(nativeView.getVisible(), false);
    } finally { finish(); }
    loginTab.webContents.setZoomFactor(1);
    win.webContents.setZoomFactor(1);
    console.log("PASS native tab centered preview, oversized hidden bounds, full CDP screenshot and input, hidden resize and auto reset");

    await loginTab.webContents.executeJavaScript(`location.href=${JSON.stringify(providerBase + '/authorize')}`);
    await until(() => guest.executeJavaScript("received.filter(e=>e.data.type==='authenticated').length === 2 && tabLogin.closed"), 'tab login callback and self-close');
    assert.equal(loginTab.webContents.isDestroyed(), true);
    assert.equal(win.contentView.children.includes(nativeView), false);
    console.log("PASS target=_blank form POST and script-opened tab preserve request body, opener messaging and close");

    const guarded = await open(base + "/guard", "guarded");
    await guarded.webContents.executeJavaScript("location.href='file:///tmp/private'"); await pause(200);
    assert.ok(guarded.webContents.getURL().startsWith(base));
    await guarded.webContents.executeJavaScript(`location.href=${JSON.stringify(base + "/redirect-blocked")}`); await pause(300);
    assert.equal(guarded.webContents.getURL().startsWith("file:"), false);
    assert.equal(await guest.executeJavaScript("window.open('file:///tmp/private')===null", true), true);
    guarded.destroy();
    console.log("PASS privileged popup destinations, navigation and redirects are blocked");

    const modifiedClick = async (modifiers, inFrame = false) => {
      const point = await guest.executeJavaScript(`(()=>{
        const iframe=document.querySelector('iframe');
        const link=${inFrame ? "iframe.contentDocument.querySelector('a')" : "document.querySelector('#modified')"};
        const r=link.getBoundingClientRect();const f=${inFrame ? "iframe.getBoundingClientRect()" : "{left:0,top:0}"};
        return {x:Math.round(f.left+r.left+r.width/2+${inFrame ? 2 : 0}),y:Math.round(f.top+r.top+r.height/2+${inFrame ? 2 : 0})};
      })()`);
      const count = children.length;
      guest.sendInputEvent({ type: "mouseDown", ...point, button: "left", clickCount: 1, modifiers });
      guest.sendInputEvent({ type: "mouseUp", ...point, button: "left", clickCount: 1, modifiers });
      await until(() => children.length > count, "modified link destination");
      const child = children.at(-1);
      assert.equal(child.kind, modifiers.length === 1 ? (modifiers[0] === 'shift' ? 'new-window' : 'background-tab') : 'foreground-tab');
      await until(() => !child.webContents.isLoading() && !!child.webContents.getURL(), "deferred popup navigation");
      return child;
    };
    const platformModifier = process.platform === "darwin" ? "meta" : "control";
    for (const modifiers of [[platformModifier], ["shift"], [platformModifier, "shift"]]) {
      const child = await modifiedClick(modifiers);
      assert.equal(child.webContents.getURL(), base + "/modified"); child.destroy();
    }
    await guest.loadURL(base + "/sandbox");
    await until(() => guest.executeJavaScript("!!document.querySelector('iframe').contentDocument?.querySelector('a')"), "sandbox iframe");
    for (const modifiers of [[], [platformModifier], ["shift"], [platformModifier, "shift"]]) {
      const child = await modifiedClick(modifiers, true);
      assert.equal(child.webContents.getURL(), base + "/sandbox-popup");
      await pause(200); assert.equal(sandboxScripts, 0, "HTML sandbox must block child scripts"); child.destroy();
    }
    await guest.loadURL(base);
    console.log("PASS modified-link popup navigation and inherited iframe HTML sandbox restrictions");

    // Exercises the real navigator.credentials pipeline without using a person's credentials.
    const credentialBase = base.replace("127.0.0.1", "localhost");
    await guest.loadURL(credentialBase);
    guest.debugger.attach("1.3");
    try {
      await guest.debugger.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true });
      await guest.debugger.sendCommand("WebAuthn.enable");
      const { authenticatorId } = await guest.debugger.sendCommand("WebAuthn.addVirtualAuthenticator", { options: {
        protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true,
        isUserVerified: true, automaticPresenceSimulation: true,
      } });
      const created = await guest.executeJavaScript(`(async()=>{
        const credential=await navigator.credentials.create({publicKey:{challenge:crypto.getRandomValues(new Uint8Array(32)),
          rp:{name:'Vela local fixture',id:'localhost'},user:{id:new Uint8Array([1]),name:'fixture',displayName:'Fixture'},
          pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{residentKey:'required',userVerification:'required'},timeout:5000}});
        return {id:credential.id,type:credential.type,client:JSON.parse(new TextDecoder().decode(credential.response.clientDataJSON))};
      })().catch(error=>({error:error.name+': '+error.message,focused:document.hasFocus(),visibility:document.visibilityState}))`, true);
      assert.equal(created.type, "public-key", JSON.stringify(created)); assert.equal(created.client.type, "webauthn.create"); assert.equal(created.client.origin, credentialBase);
      const assertion = await guest.executeJavaScript(`(async()=>{
        const credential=await navigator.credentials.get({publicKey:{challenge:crypto.getRandomValues(new Uint8Array(32)),
          rpId:'localhost',userVerification:'required',timeout:5000}});
        return {id:credential.id,signature:credential.response.signature.byteLength,client:JSON.parse(new TextDecoder().decode(credential.response.clientDataJSON))};
      })().catch(error=>({error:error.name+': '+error.message}))`, true);
      assert.equal(assertion.id, created.id, JSON.stringify(assertion)); assert.ok(assertion.signature > 0);
      assert.equal(assertion.client.type, "webauthn.get"); assert.equal(assertion.client.origin, credentialBase);
      assert.equal(accountPrompts.length, 1); assert.match(accountPrompts[0].message, /localhost/);
      const navigationListeners = guest.listenerCount("did-start-navigation");
      holdAccount = true;
      await guest.executeJavaScript(`window.cancelController=new AbortController();window.cancelResult='pending';
        navigator.credentials.get({signal:cancelController.signal,publicKey:{challenge:crypto.getRandomValues(new Uint8Array(32)),
          rpId:'localhost',timeout:5000}}).then(()=>cancelResult='ok',error=>cancelResult=error.name);true`, true);
      await until(() => accountPrompts.length === 2, "pending chooser");
      await guest.executeJavaScript("cancelController.abort();true");
      await until(() => guest.executeJavaScript("cancelResult==='AbortError'"), "page aborts credential request");
      await until(() => accountPrompts[1].signal.aborted, "stale chooser deadline");
      assert.equal(guest.listenerCount("did-start-navigation"), navigationListeners);
      holdAccount = false;
      await guest.debugger.sendCommand("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
    } finally { guest.debugger.detach(); }
    console.log("PASS native WebAuthn registration, authentication, account selection and bounded page-abort cleanup (virtual authenticator)");
    await guest.loadURL(base);

    const retained = await open(providerBase, "retained");
    const popupCount = popups.length;
    await retained.webContents.executeJavaScript(`window.child=window.open(${JSON.stringify(base)},'nested','popup,width=500,height=700');true`, true);
    await until(() => popups.length > popupCount, "nested popup");
    const nested = popups.at(-1);
    const popupRows = await listPopups();
    assert.equal(popupRows.length, 2);
    const parentRow = popupRows.find(row => row.openerTabId === 'opener');
    const nestedRow = popupRows.find(row => row.openerTabId === parentRow.id);
    assert.ok(nestedRow);
    await win.webContents.executeJavaScript("document.querySelector('webview').remove()");
    await until(() => guest.isDestroyed() && retained.isDestroyed() && nested.isDestroyed(), "tab closure destroys popup tree");
    assert.deepEqual(await listPopups(), []);
    await assert.rejects(invokePopup('tabs.get', nestedRow.id), { code: 'tab-closed' });
    endPopups();
    win.destroy();
    disposeWebAuthn();
    console.log("PASS guest closure disposes nested authentication windows");
    app.exit(0);
  } catch (error) { console.error(error); app.exit(1); }
  finally { clearTimeout(watchdog); server.close(); provider.close(); rmSync(temporary, { recursive: true, force: true }); }
}
void run();

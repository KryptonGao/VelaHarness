/** Dedicated fixture, not the product main or renderer. Bundled by the .mjs runner. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { app, BrowserWindow, session, webContents, ipcMain, nativeImage } from 'electron';
import { BrowserHost } from '../src/main/browser-host';
import { BrowserCdp } from '../src/main/browser-cdp';
import { BrowserReplManager } from '../src/main/browser-repl';
import { runBrowserDownloadsSmoke, serveBrowserDownloadsFixture } from './browser-downloads-electron-fixture';
import { runBrowserWorkflowSmoke, serveBrowserWorkflowFixture } from './browser-workflow-electron-fixture';
const temporary = process.env.VELA_SMOKE_TEMP!;
app.setPath('userData', join(temporary, 'electron'));
app.commandLine.appendSwitch('site-per-process');
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(check: () => any, label: string) {
  const end = Date.now() + 6000;
  while (Date.now() < end) { if (await check()) return; await pause(25); }
  throw new Error(`Timed out: ${label}`);
}
const clients = new Set<any>();
const source = join(temporary, 'fixture.js');
writeFileSync(source, 'window.fixtureVersion="one";document.querySelector("#hmr").textContent="one";');
const viewportColors = { background: [200, 40, 200], button: [24, 208, 24] };
let base = '';
const server = createServer((req, res) => {
  if (serveBrowserDownloadsFixture(req, res) || serveBrowserWorkflowFixture(req, res)) return;
  if (req.url === '/fail') { req.socket.destroy(); return; }
  if (req.url === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    res.write(': connected\n\n'); clients.add(res); req.on('close', () => clients.delete(res)); return;
  }
  if (req.url?.split('?')[0] === '/fixture.js') { res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' }); res.end(readFileSync(source)); return; }
  if (req.url === '/api') { res.end('ok'); return; }
  if (req.url === '/controls') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<!doctype html><title>Controls fixture</title>
    <label><input type="checkbox" id="agree"> Agree</label> <label><input type="radio" name="r" id="ra"> Option A</label> <label><input type="radio" name="r" id="rb" checked> Option B</label>
    <input type="range" id="vol" aria-label="Volume" min="0" max="100" value="30"><input type="submit" id="go" value="Go"><button id="off" disabled>Off</button>
    <input type="password" id="pw" aria-label="Secret" value="hunter2"><input id="txt" aria-label="Plain" value="visible-text">
    <button id="menu" aria-expanded="false" aria-pressed="true">Menu</button><input type="checkbox" id="sticky" onclick="event.preventDefault()"> <span id="late-host"></span>
    <div id="host"></div>
    <script>document.querySelector('#host').attachShadow({mode:'open'}).innerHTML='<span id="lab">Shadow label</span><button aria-labelledby="lab">x</button>';
    setTimeout(()=>{document.querySelector('#late-host').innerHTML='<b id="late">Arrived</b>'},200);</script>`);
    return;
  }
  if (req.url === '/viewport') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<!doctype html><title>Viewport fixture</title><style>
    html { background: rgb(${viewportColors.background.join(', ')}); }
    body { margin: 0; }
    button { position: fixed; right: 16px; bottom: 16px; width: 120px; height: 32px;
      appearance: none; border: 0; background: rgb(${viewportColors.button.join(', ')}); }
    @media (max-width: 600px) { button { right: auto; left: 16px; } }
    </style><button onclick="window.viewportClicks++">Viewport action</button><script>window.viewportClicks=0;</script>`);
    return;
  }
  if (req.url === '/many') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<!doctype html><title>Many</title>${'<button>b</button>'.repeat(2100)}`);
    return;
  }
  if (req.url === '/mouse') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<!doctype html><title>Mouse fixture</title><style>body{margin:0;height:2000px;font:14px sans-serif}
    .box{position:absolute;box-sizing:border-box;background:#ddd}
    #hover{left:20px;top:20px;width:80px;height:30px}#tip{display:none;left:110px;top:20px;width:60px;height:30px;background:#fc0}#hover:hover+#tip{display:block}
    #ctx{left:20px;top:70px;width:80px;height:30px}#edit{left:20px;top:110px;width:120px;height:30px}#word{left:20px;top:150px;width:200px;height:24px;background:none}
    #range{position:absolute;left:20px;top:190px;width:200px}#scroller{left:300px;top:20px;width:150px;height:100px;overflow:auto}#scroller div{height:1000px}
    #canvas{left:300px;top:150px;width:150px;height:100px;background:#9cf}</style>
    <div id="hover" class="box">hover me</div><div id="tip" class="box">tip</div><div id="ctx" class="box">context</div>
    <div id="edit" class="box" ondblclick="this.contentEditable='true';this.focus()">edit me</div><div id="word" class="box">alpha beta</div>
    <input id="range" type="range" min="0" max="100" value="0"><div id="scroller" class="box"><div></div></div><div id="canvas" class="box"></div>
    <script>window.events=[];window.held=false;
    for (const type of ['mousedown','mouseup','click','dblclick','contextmenu']) document.addEventListener(type, e => { window.events.push({type, button:e.button, detail:e.detail, shift:e.shiftKey, id:e.target.id}); if(type==='mousedown')window.held=true; if(type==='mouseup')window.held=false; }, true);
    document.querySelector('#canvas').addEventListener('wheel', e => { e.preventDefault(); window.events.push({type:'wheel', deltaY:e.deltaY, ctrl:e.ctrlKey}); }, { passive:false });</script>`);
    return;
  }
  if (req.url === '/frame') {
    res.end('<button onclick="window.clicked=true">Frame action</button><input aria-label="Frame input"><script>window.frameGlobal=73</script>'); return;
  }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(`<!doctype html><title>Browser use fixture</title><style>body{margin:8px}iframe{width:300px;height:100px}</style>
  <form onsubmit="event.preventDefault();document.cookie='login=yes;path=/';localStorage.login='yes';window.loggedIn=true">
  <input aria-label="Username"><button>Login</button></form><select aria-label="Choice"><option value="a">A</option><option value="b">B</option></select>
  <button class="duplicate">Duplicate</button><button class="duplicate">Duplicate</button><button id="replace">Replace me</button>
  <div id="shadow"></div><div id="hmr"></div><iframe src="/frame"></iframe><iframe src="${base.replace('127.0.0.1', 'localhost')}/frame"></iframe>
  <script>window.appGlobal={answer:42};window.domMarker=Math.random();document.querySelector('#shadow').attachShadow({mode:'open'}).innerHTML='<button onclick="window.shadowClicked=true">Shadow action</button>';
  new EventSource('/events').onmessage=()=>{const s=document.createElement('script');s.src='/fixture.js?t='+Date.now();document.head.append(s)};</script><script src="/fixture.js"></script>`);
});
let host: BrowserHost; let repl: BrowserReplManager; let win: BrowserWindow;
let sequence = 0;
const failures: string[] = [];
const partition = 'persist:vela-ui-browser';
async function run() {
  await new Promise<void>(resolve => server.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  await app.whenReady();
  host = new BrowserHost(guest => new BrowserCdp(guest), session.fromPartition(partition));
  repl = new BrowserReplManager(host, process.env.VELA_SMOKE_WORKER!);
  const preload = join(temporary, 'preload.cjs');
  writeFileSync(preload, `const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('fixture',{bind:(tabId,guestId)=>ipcRenderer.invoke('fixture:bind',tabId,guestId),subscribe:fn=>ipcRenderer.on('fixture:state',(_,s)=>fn(s))});`);
  win = new BrowserWindow({ show: false, width: 1050, height: 820, webPreferences: { preload, webviewTag: true, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  host.registerWindow(win.id, win.webContents);
  win.webContents.on('will-attach-webview', (_event, preferences, params) => {
    assert.equal(params.partition, partition); delete preferences.preload;
    preferences.sandbox = true; preferences.contextIsolation = true; preferences.nodeIntegration = false;
  });
  win.webContents.on('did-attach-webview', (_event, guest) => host.registerGuest(win.id, guest));
  ipcMain.handle('fixture:bind', (event, tabId, guestId) => host.command(win.id, event.sender, event.senderFrame === event.sender.mainFrame, { type: 'bind', tabId, guestId }));
  const observedActions: { tabId: string; cursor: NonNullable<ReturnType<BrowserHost['state']>['tabs'][number]['agentCursor']> }[] = [];
  let lastCursorSequence = 0;
  host.subscribe((_id, state) => {
    for (const tab of state.tabs) if (tab.agentCursor && tab.agentCursor.sequence > lastCursorSequence) {
      lastCursorSequence = tab.agentCursor.sequence; observedActions.push({tabId: tab.id, cursor: tab.agentCursor});
    }
    win.webContents.send('fixture:state', state);
  });
  const renderer = join(temporary, 'renderer.html');
  writeFileSync(renderer, `<!doctype html><style>
  html,body { margin: 0; }
  .panel { position: relative; width: 1024px; height: 768px; }
  .panel > webview { position: absolute; top: 0; left: 0; width: 100%; height: 100%; }
  </style><script>
  const panels = new Map();
  window.fixture.subscribe(state => {
    for (const tab of state.tabs) {
      let panel = panels.get(tab.id);
      if (!panel) {
        const element = document.createElement('div');
        element.className = 'panel';
        const view = document.createElement('webview');
        view.setAttribute('partition', '${partition}');
        view.src = 'about:blank';
        view.addEventListener('dom-ready', () => window.fixture.bind(tab.id, view.getWebContentsId()));
        panel = { element, view };
        panels.set(tab.id, panel);
        element.append(view);
        document.body.append(element);
      }
      const override = tab.viewportOverride;
      panel.view.style.width = override ? override.width + 'px' : '';
      panel.view.style.height = override ? override.height + 'px' : '';
    }
    for (const [id, panel] of panels) {
      if (!state.tabs.some(tab => tab.id === id)) { panel.element.remove(); panels.delete(id); }
    }
  });
  </script>`);
  await win.loadFile(renderer);
  const command = (input: any) => host.command(win.id, win.webContents, true, input);
  await command({ type: 'activate', conversationId: 'main' });
  await command({ type: 'open', id: 'manual', url: 'about:blank' });
  await until(() => host.registry.list(win.id).find(t => t.id === 'manual')?.guestId, 'blank guest bind');
  const guest = webContents.fromId(host.registry.list(win.id)[0].guestId!)!;
  assert.equal(guest.getURL(), 'about:blank');
  assert.equal(guest.session, session.fromPartition(partition));
  assert.notEqual(guest.session, win.webContents.session);
  const preferences = guest.getLastWebPreferences();
  assert.equal(preferences.sandbox, true); assert.equal(preferences.contextIsolation, true);
  assert.equal(preferences.nodeIntegration, false); assert.equal(preferences.preload, undefined);
  await guest.loadURL(base);
  // Manual input uses Chromium input rather than automation or setting the login cookie.
  await guest.executeJavaScript(`document.querySelector('input').focus()`);
  guest.insertText('manual-user');
  await guest.executeJavaScript('document.querySelector("form").requestSubmit()');
  await until(() => guest.executeJavaScript('window.loggedIn'), 'manual login');
  const execute = (code: string, agentId = 'main', conversationId = 'main', options: any = {}) => repl.execute({ code, agentId, conversationId, turnId: 'smoke', invocationId: `smoke-${++sequence}`, timeoutMs: 6000, ...options });
  const text = (result: any) => result.content.filter((x: any) => x.type === 'text').map((x: any) => x.text).join('\n');
  const check = async (code: string, expected: RegExp, agent = 'main', conversation = 'main') => { const output = text(await execute(code, agent, conversation)); assert.match(output, expected, code); return output; };
  await check(`var browser=await agent.browsers.get('iab');var tab=await browser.tabs.get('manual');nodeRepl.write(await tab.snapshot());`, /Username/);
  await check(`nodeRepl.write(await tab.evaluate('({cookie:document.cookie,storage:localStorage.login,user:document.querySelector("input").value,answer:appGlobal.answer})'));`, /manual-user/);
  assert.equal(await guest.executeJavaScript('document.cookie'), 'login=yes');
  assert.equal(await guest.executeJavaScript('localStorage.login'), 'yes');
  await check(`await tab.query({role:'textbox',name:'Username'}).fill('filled');await tab.query({role:'textbox',name:'Username'}).type('-typed');await tab.query({role:'textbox',name:'Username'}).press('Enter');await tab.query({role:'combobox',name:'Choice'}).selectOption('b');await tab.query({text:'Shadow action'}).click();nodeRepl.write(await tab.evaluate('({user:document.querySelector("input").value,choice:document.querySelector("select").value,shadow:shadowClicked})'));`, /"shadow": true/);
  if (await guest.executeJavaScript('document.querySelector("input").value') !== 'filled-typed') failures.push('CDP fill/type did not change Username');
  assert.equal(await guest.executeJavaScript('document.querySelector("select").value'), 'b');
  assert.equal(await guest.executeJavaScript('window.shadowClicked'), true);
  assert.ok(observedActions.some(a => a.cursor.kind === 'type'));
  assert.ok(observedActions.some(a => a.cursor.kind === 'press'));
  assert.ok(observedActions.some(a => a.cursor.kind === 'select'));
  assert.equal(observedActions.at(-1)?.cursor.kind, 'click');
  const retainedCursor=host.state(win.id).tabs.find(t=>t.id==='manual')!.agentCursor!;
  await pause(1900);
  const idleCursor=host.state(win.id).tabs.find(t=>t.id==='manual')!.agentCursor!;
  assert.equal(idleCursor.sequence,retainedCursor.sequence);assert.equal(idleCursor.x,retainedCursor.x);
  assert.equal(idleCursor.active,false,'REPL completion retains the last pointer after action feedback expires');
  await check(`var snap=await tab.snapshot();nodeRepl.write(snap.frames);`, /localhost/);
  for (const hostname of ['127.0.0.1', 'localhost']) {
    const beforeFrameActions = observedActions.length;
    const frameOutput = await check(`var frame=tab.frame((await tab.snapshot()).frames.find(f=>f.url.includes('${hostname}')&&f.url.endsWith('/frame')).id);await frame.query({text:'Frame action'}).click();await frame.query({role:'textbox',name:'Frame input'}).fill('frame-text');nodeRepl.write(await frame.evaluate('({clicked:window.clicked,value:document.querySelector("input").value,global:frameGlobal})'));`, /"global": 73/);
    if (!frameOutput.includes('"clicked": true')) failures.push(`${hostname} iframe click did not reach button`);
    if (!frameOutput.includes('"value": "frame-text"')) failures.push(`${hostname} iframe fill did not change input`);
    const frameCursor = observedActions.slice(beforeFrameActions).find(a => a.cursor.kind === 'click')?.cursor;
    assert.ok(frameCursor, `${hostname} iframe reports visible action`);
    const expected = await guest.executeJavaScript(`(() => { const frame=Array.from(document.querySelectorAll('iframe')).find(f=>new URL(f.src).hostname===${JSON.stringify(hostname)});const r=frame.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom}; })()`);
    const inside = frameCursor.x >= expected.left && frameCursor.x <= expected.right && frameCursor.y >= expected.top && frameCursor.y <= expected.bottom;
    assert.ok(inside, `${hostname} cursor maps inside the real root iframe bounds: ${JSON.stringify({frameCursor,expected})}`);
  }
  assert.ok((await guest.debugger.sendCommand('Target.getTargets')).targetInfos.some((t: any) => t.type === 'iframe'), 'cross-site frame must be an OOPIF');
  const imageResult = await execute(`nodeRepl.emitImage(await tab.screenshot());`);
  const image = imageResult.content.find(x => x.type === 'image') as any;
  assert.ok(image); assert.equal(image.mimeType, 'image/png');
  if (process.env.VELA_BROWSER_USE_SMOKE_CAPTURE_DIR) {
    const { mkdirSync } = await import('node:fs');
    mkdirSync(process.env.VELA_BROWSER_USE_SMOKE_CAPTURE_DIR, { recursive: true });
    writeFileSync(join(process.env.VELA_BROWSER_USE_SMOKE_CAPTURE_DIR, 'browser-use-before-hmr.png'), Buffer.from(image.data, 'base64'));
  }
  const viewport = await guest.executeJavaScript('({width:innerWidth*devicePixelRatio,height:innerHeight*devicePixelRatio})');
  assert.deepEqual(nativeImage.createFromBuffer(Buffer.from(image.data, 'base64')).getSize(), viewport);
  await check(`await tab.evaluate('console.log("smoke-console");fetch("/api")');await new Promise(r=>setTimeout(r,100));nodeRepl.write(await tab.console());nodeRepl.write(await tab.network());`, /smoke-console/);
  await check(`nodeRepl.write(await tab.network());`, /\/api/);
  console.log(failures.length ? 'FAIL forms/frames: ' + failures.join('; ') : 'PASS manual login → same guest REPL forms/shadow/frames/OOPIF/globals/image/console/network');
  const page = <T>(expression: string): Promise<T> => guest.executeJavaScript(expression);
  // Page understanding: roles, control state, reads, waits and verified actions on real pages.
  await check(`await tab.goto(${JSON.stringify(base + '/controls')});nodeRepl.write((await tab.snapshot()).text);`, /Controls fixture|\[/);
  const controls = text(await execute(`nodeRepl.write((await tab.snapshot()).text);`));
  for (const expected of [/checkbox Agree \[unchecked\]/, /radio Option A \[unchecked\]/, /radio Option B \[checked\]/, /slider Volume \[value=30\]/, /button Go\n/, /button Off \[disabled\]/, /button Menu \[expanded?|button Menu \[collapsed, pressed\]/, /button Shadow label|button .*x/]) {
    assert.match(controls, expected, `snapshot lists ${expected}`);
  }
  assert.doesNotMatch(controls, /textbox Volume|textbox Go|textbox Option/, 'radio, range and submit are not text boxes');
  const volume = await check(`nodeRepl.write(await tab.query({role:'slider',name:'Volume'}).state());`, /"value": "30"/);
  assert.match(volume, /"visible": true/);
  const secret = await check(`nodeRepl.write(await tab.query({css:'#pw'}).state());`, /valueRedacted/);
  assert.doesNotMatch(secret, /hunter2/, 'password values are never returned');
  await check(`nodeRepl.write(await tab.query({css:'#txt'}).state());`, /visible-text/);
  await check(`nodeRepl.write(await tab.query({role:'button',name:'Shadow label'}).state());`, /Shadow label/);
  await check(`nodeRepl.write(await tab.query({css:'#agree'}).check());nodeRepl.write(await tab.query({css:'#agree'}).check());`, /"checked": true[\s\S]*"checked": true/);
  assert.equal(await page('document.querySelector("#agree").checked'), true);
  await check(`nodeRepl.write(await tab.query({css:'#agree'}).uncheck());`, /"checked": false/);
  assert.equal(await page('document.querySelector("#agree").checked'), false);
  await check(`try{await tab.query({css:'#sticky'}).check();nodeRepl.write('applied')}catch(e){nodeRepl.write(e.code)}`, /STATE_NOT_REACHED/);
  await check(`try{await tab.query({css:'#off'}).click({timeout:100});nodeRepl.write('clicked')}catch(e){nodeRepl.write(e.code)}`, /ACTION_TIMEOUT/);
  await check(`try{await tab.query({css:'#menu'}).check();nodeRepl.write('applied')}catch(e){nodeRepl.write(e.code)}`, /NOT_CHECKABLE/);
  const waited = await check(`await tab.evaluate('setTimeout(()=>document.body.insertAdjacentHTML("beforeend","<b id=late2>Later</b>"),300)');var started=Date.now();await tab.query({css:'#late2'}).waitFor({timeout:3000});nodeRepl.write('visible after '+(Date.now()-started>=150));await tab.query({css:'#late2'}).waitFor({state:'attached'});await tab.evaluate('document.querySelector("#late2").remove()');await tab.query({css:'#late2'}).waitFor({state:'detached',timeout:500});nodeRepl.write('detached');try{await tab.query({css:'#never'}).waitFor({timeout:150});nodeRepl.write('appeared')}catch(e){nodeRepl.write(e.code)}`, /ACTION_TIMEOUT/);
  assert.match(waited, /visible after true[\s\S]*detached/);
  await check(`await tab.evaluate('setTimeout(()=>{location.hash="done"},150)');nodeRepl.write(await tab.waitForUrl('#done'));try{await tab.waitForUrl('/never',{timeout:100})}catch(e){nodeRepl.write(e.code)}try{await tab.waitForUrl('x',{bogus:1})}catch(e){nodeRepl.write(e.code)}`, /#done[\s\S]*ACTION_TIMEOUT[\s\S]*INVALID_ARGUMENT/);
  const many = text(await execute(`await tab.goto(${JSON.stringify(base + '/many')});var big=await tab.snapshot();nodeRepl.write(JSON.stringify({truncated:big.truncated,count:big.nodeCount,lines:big.text.split('\\n').length,last:big.text.split('\\n').pop()}));`));
  assert.match(many, /"truncated":true/); assert.match(many, /"count":2100/); assert.match(many, /snapshot truncated: 100 more of 2100 nodes omitted/);
  console.log('PASS roles/states/truncation/state reads/waits/timeouts/verified check');
  await check(`await tab.goto(${JSON.stringify(base)});`, /^(?![\s\S]*(?:Error|error))/);
  // Mouse input: results are checked on the page, not just event delivery.
  await check(`await tab.goto(${JSON.stringify(base + '/mouse')});nodeRepl.write(await tab.title());`, /Mouse fixture/);
  const events = () => page<any[]>('window.events');
  await check(`await tab.mouse.move(60,35);`, /^(?![\s\S]*(?:Error|error))/);
  assert.equal(await page('getComputedStyle(document.querySelector("#tip")).display'), 'block', 'hover shows the tooltip');
  await check(`await tab.mouse.move(600,500);`, /^(?![\s\S]*(?:Error|error))/);
  assert.equal(await page('getComputedStyle(document.querySelector("#tip")).display'), 'none', 'moving away hides the tooltip');
  await check(`await tab.query({css:'#hover'}).hover();`, /^(?![\s\S]*(?:Error|error))/);
  assert.equal(await page('getComputedStyle(document.querySelector("#tip")).display'), 'block', 'locator hover shows the tooltip');
  await check(`await tab.query({css:'#ctx'}).click({button:'right',modifiers:['Shift']});`, /^(?![\s\S]*(?:Error|error))/);
  const context = (await events()).find(e => e.type === 'contextmenu');
  assert.ok(context && context.button === 2 && context.shift === true && context.id === 'ctx', `right click: ${JSON.stringify(await events())}`);
  await check(`await tab.query({css:'#edit'}).dblclick();`, /^(?![\s\S]*(?:Error|error))/);
  assert.equal((await events()).find(e => e.type === 'dblclick')?.detail, 2, 'dblclick detail');
  assert.equal(await page('document.querySelector("#edit").isContentEditable'), true, 'double click enters edit mode');
  await check(`await tab.mouse.dblclick(40,162);`, /^(?![\s\S]*(?:Error|error))/);
  assert.match(await page('getSelection().toString()'), /^alpha\s?$/, 'double click selects the word');
  await check(`var r=await tab.evaluate('(()=>{const b=document.querySelector("#range").getBoundingClientRect();return {x:b.x,y:b.y+b.height/2,w:b.width}})()');await tab.mouse.drag([{x:r.x+8,y:r.y},{x:r.x+r.w/2,y:r.y}]);`, /^(?![\s\S]*(?:Error|error))/);
  const slider = Number(await page('document.querySelector("#range").value'));
  assert.ok(slider >= 35 && slider <= 65, `slider dragged to ${slider}`);
  await check(`await tab.mouse.wheel(375,70,{deltaY:200});`, /^(?![\s\S]*(?:Error|error))/);
  await until(async () => await page<number>('document.querySelector("#scroller").scrollTop') > 0, 'wheel scrolls the container');
  assert.equal(await page('window.scrollY'), 0, 'wheel does not scroll the page');
  await check(`await tab.mouse.wheel(375,200,{deltaY:50,modifiers:['Control']});`, /^(?![\s\S]*(?:Error|error))/);
  assert.deepEqual((await events()).find(e => e.type === 'wheel'), { type: 'wheel', deltaY: 50, ctrl: true });
  const before = (await events()).length;
  const rejected = await check(`for (const [name, run] of Object.entries({click:()=>tab.query({css:'#hover'}).click({foo:1}),button:()=>tab.query({css:'#hover'}).click({button:'x'}),pos:()=>tab.mouse.click(Number.NaN,1),outside:()=>tab.mouse.move(5000,5000)})) { try { await run(); nodeRepl.write(name+':accepted'); } catch (e) { nodeRepl.write(name+':'+e.code); } }`, /click:INVALID_ARGUMENT/);
  assert.match(rejected, /button:INVALID_ARGUMENT[\s\S]*pos:INVALID_ARGUMENT[\s\S]*outside:INVALID_ARGUMENT/);
  assert.equal((await events()).length, before, 'rejected arguments sent no page input');
  const drag = new AbortController();
  const dragging = execute(`await tab.mouse.drag([{x:10,y:300},{x:900,y:600},{x:10,y:300},{x:900,y:600}],{steps:50});`, 'main', 'main', { signal: drag.signal });
  await until(() => page('window.held'), 'drag holds the button'); drag.abort(); await assert.rejects(dragging, /abort/i);
  await until(async () => !(await page('window.held')), 'cancelled drag releases the button');
  const clicksBefore = (await events()).filter(e => e.type === 'click').length;
  await check(`var browser=await agent.browsers.get('iab');var tab=await browser.tabs.get('manual');await tab.query({css:'#hover'}).click();nodeRepl.write('clicked');`, /clicked/);
  assert.equal((await events()).filter(e => e.type === 'click').length, clicksBefore + 1, 'click works after a cancelled drag');
  console.log('PASS mouse hover/click options/dblclick/selection/drag/wheel/validation/cancel release');
  await check(`await tab.goto(${JSON.stringify(base)});`, /^(?![\s\S]*(?:Error|error))/);
  await check(`await tab.query({css:'.duplicate'}).click()`, /AMBIGUOUS_LOCATOR/);
  await check(`var oldRef=(await tab.snapshot()).text.match(/\\[([^\\]]+)\\] button Replace me/)[1];await tab.evaluate('document.querySelector("#replace").outerHTML="<button id=replace>Replacement</button>"');await tab.query({ref:oldRef}).click();`, /STALE_REF/);
  await execute(`var binding=11;`);
  await check(`nodeRepl.write(typeof binding);var binding=22;`, /undefined/, 'child');
  await check(`nodeRepl.write(binding)`, /11/);
  await check(`nodeRepl.write(binding)`, /22/, 'child');
  const ordered = await Promise.all([execute(`await new Promise(r=>setTimeout(r,100));await tab.evaluate('window.order=1')`), execute(`var childTab=await (await agent.browsers.get('iab')).tabs.get('manual');nodeRepl.write(await childTab.evaluate('window.order'));`, 'child')]);
  assert.match(text(ordered[1]), /1/);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  // Instrument invocation admission only; execution and workers remain real.
  const originalBegin = host.beginInvocation.bind(host); const admitted: string[] = [];
  host.beginInvocation = context => { admitted.push(context.conversationId); if (new Set(admitted).size === 2) release(); return originalBegin(context); };
  const parallel = [execute(`await new Promise(r=>setTimeout(r,500));`, 'main', 'main'), execute(`await new Promise(r=>setTimeout(r,500));`, 'main', 'background')];
  await Promise.race([gate, pause(400).then(() => { throw new Error('Cross-conversation execution serialized'); })]);
  await Promise.all(parallel); host.beginInvocation = originalBegin;
  const focus = host.state(win.id).focusRequest; const wasFocused = win.isFocused();
  await check(`var bg=await agent.browsers.get('iab');var bgTab=await bg.tabs.open('about:blank');await bg.tabs.select(bgTab.id);nodeRepl.write(await bg.tabs.list());`, /about:blank/, 'main', 'background');
  assert.deepEqual(host.state(win.id).focusRequest, focus); assert.equal(win.isFocused(), wasFocused);
  await assert.rejects(execute('while(true){}', 'main', 'main', { timeoutMs: 250 }), /timed out/);
  await check('nodeRepl.write(typeof binding)', /rebuilt[\s\S]*undefined/);
  const controller = new AbortController(); const stopped = execute('await new Promise(()=>{})', 'main', 'main', { signal: controller.signal });
  setTimeout(() => controller.abort(), 100); await assert.rejects(stopped, /abort/i);
  await check(`nodeRepl.write('after-stop')`, /after-stop/);
  await assert.rejects(execute(`process.exit(7)`), /worker exited/);
  await check(`var browser=await agent.browsers.get('iab');var tab=await browser.tabs.get('manual');nodeRepl.write('after-crash')`, /rebuilt[\s\S]*after-crash/);
  await execute(`var late='pending';setTimeout(()=>tab.evaluate('window.illegalLate=true').then(()=>late='allowed',()=>late='rejected'),100);`);
  await pause(180); await check(`nodeRepl.write(late)`, /rejected/);
  assert.equal(await guest.executeJavaScript('window.illegalLate'), undefined);
  const guestId = guest.id;
  await repl.reset({ conversationId: 'main', agentId: 'main' });
  await check(`var browser=await agent.browsers.get('iab');var tab=await browser.tabs.get('manual');nodeRepl.write(await tab.evaluate('({cookie:document.cookie,storage:localStorage.login})'));`, /login=yes/);
  assert.equal(guest.id, guestId); assert.equal(await guest.executeJavaScript('localStorage.login'), 'yes');
  const marker = await guest.executeJavaScript('window.domMarker');
  await until(() => clients.size > 0, 'HMR SSE connection');
  const editResult = await execute(`require('node:fs').writeFileSync(${JSON.stringify(source)}, ${JSON.stringify('window.fixtureVersion="two";document.querySelector("#hmr").textContent="two";document.body.style.background="rgb(120, 200, 150)";')})`);
  assert.ok(!text(editResult).includes('Error'), text(editResult));
  assert.match(readFileSync(source, 'utf8'), /two/);
  for (const client of clients) client.write('data: update\n\n');
  await until(() => guest.executeJavaScript('window.fixtureVersion==="two"'), 'HMR code update');
  assert.equal(await guest.executeJavaScript('window.domMarker'), marker); assert.equal(guest.id, guestId);
  const hmrResult = await execute(`nodeRepl.write(await tab.snapshot());nodeRepl.write(await tab.evaluate('window.fixtureVersion'));nodeRepl.emitImage(await tab.screenshot())`);
  assert.match(text(hmrResult), /two/);
  const hmrImage = hmrResult.content.find(x => x.type === 'image') as any; assert.ok(hmrImage);
  if (process.env.VELA_BROWSER_USE_SMOKE_CAPTURE_DIR) writeFileSync(join(process.env.VELA_BROWSER_USE_SMOKE_CAPTURE_DIR, 'browser-use-after-hmr.png'), Buffer.from(hmrImage.data, 'base64'));
  assert.notEqual(hmrImage.data, image.data, 'HMR changes screenshot');
  console.log('PASS stale references/navigation errors/bindings/serial and parallel work/background/timeout/stop/crash/late RPC/reset/HMR');
  await check(`var navRef=(await tab.snapshot()).text.match(/\\[([^\\]]+)\\] textbox Username/)[1];await tab.goto(${JSON.stringify(base + '/next')});await tab.query({ref:navRef}).click();`, /STALE_REF/);
  await check(`await tab.goto(${JSON.stringify(base + '/fail')});`, /ERR_|load|failed/i);
  await check(`await tab.goto(${JSON.stringify(base)});nodeRepl.write(await tab.title());`, /Browser use fixture/);
  const viewportRun = async (code: string) => {
    const result = await execute(code);
    assert.equal(result.isError, false, text(result));
    return result;
  };
  const viewportUrl = JSON.stringify(base + '/viewport');
  await viewportRun(`var otherViewportTab=await browser.tabs.open('about:blank');await otherViewportTab.goto(${viewportUrl});await tab.goto(${viewportUrl});`);
  type Size = { width: number; height: number };
  const viewportProbe = JSON.stringify(`({ size: { width: innerWidth, height: innerHeight }, dpr: devicePixelRatio,
    compact: matchMedia('(max-width: 600px)').matches, buttonLeft: document.querySelector('button').getBoundingClientRect().left,
    clicks: window.viewportClicks })`);
  const readViewport = async (target: 'tab' | 'otherViewportTab', capture = false) => {
    const result = await viewportRun(`nodeRepl.write({ snapshot: (await ${target}.snapshot()).viewport, page: await ${target}.evaluate(${viewportProbe}) });${capture ? `nodeRepl.emitImage(await ${target}.screenshot());` : ''}`);
    const { snapshot, page: { size, dpr, compact, buttonLeft, clicks } } = JSON.parse(text(result)) as {
      snapshot: Size; page: { size: Size; dpr: number; compact: boolean; buttonLeft: number; clicks: number };
    };
    assert.deepEqual(snapshot, size, `${target} snapshot reports CSS viewport dimensions`);
    assert.equal(compact, size.width <= 600, `${target} media query follows the viewport`);
    assert.equal(buttonLeft, compact ? 16 : size.width - 136, `${target} button follows responsive layout`);
    if (capture) {
      const image = result.content.find(item => item.type === 'image');
      assert.ok(image && image.mimeType === 'image/png', `${target} emits a PNG screenshot`);
      const png = nativeImage.createFromBuffer(Buffer.from(image.data, 'base64'));
      const pixels = png.getSize();
      assert.deepEqual(pixels, { width: Math.round(size.width * dpr), height: Math.round(size.height * dpr) },
        `${target} screenshot dimensions reflect the viewport at native DPR`);
      const bitmap = png.toBitmap({ scaleFactor: 1 });
      const assertPixel = (x: number, y: number, color: number[], label: string) => {
        const offset = (Math.floor(y * dpr) * pixels.width + Math.floor(x * dpr)) * 4;
        const actual = [...bitmap.subarray(offset, offset + 4)];
        assert.ok(color.every((channel, index) => Math.abs(actual[index] - channel) <= 8) && actual[3] === 255,
          `${target} ${pixels.width}x${pixels.height} screenshot ${label} at CSS (${x}, ${y}): got ${actual}, expected ${color},255`);
      };
      assertPixel(size.width - 4, size.height - 4, viewportColors.background, 'bottom-right background');
      assertPixel(buttonLeft + 104, size.height - 24, viewportColors.button, 'bottom edge button');
    }
    return { size, dpr, clicks };
  };
  const natural = await readViewport('tab');
  const otherNatural = await readViewport('otherViewportTab');
  const narrow = { width: 392, height: 520 };
  await viewportRun(`await tab.viewport.set(${JSON.stringify(narrow)});await tab.query({role:'button',name:'Viewport action'}).click();`);
  const narrowClicked = { ...natural, size: narrow, clicks: 1 };
  assert.deepEqual(await readViewport('tab', true), narrowClicked, 'narrow viewport reflects set and accepts locator input');
  for (const invalid of ['{width:0,height:520}', '{width:392,height:-1}', '{width:NaN,height:520}', '{width:392,height:Infinity}']) {
    const rejected = await viewportRun(`try { await tab.viewport.set(${invalid}); nodeRepl.write('accepted'); } catch (error) { nodeRepl.write(error.code); }`);
    assert.equal(text(rejected), 'INVALID_ARGUMENT', `rejects viewport size ${invalid}`);
    assert.deepEqual(await readViewport('tab'), narrowClicked, `invalid size ${invalid} preserves viewport`);
  }
  const large = { width: 1200, height: 860 };
  assert.ok(large.width > natural.size.width && large.height > natural.size.height, 'large override exceeds the natural guest surface');
  await viewportRun(`await tab.viewport.set(${JSON.stringify(large)});await tab.mouse.click(${large.width - 32},${large.height - 32});`);
  const largeClicked = { ...natural, size: large, clicks: 2 };
  assert.deepEqual(await readViewport('tab', true), largeClicked, 'large viewport renders and accepts input beyond the natural surface');
  assert.deepEqual(await readViewport('otherViewportTab'), otherNatural, 'viewport override is isolated to its tab');

  const latestNatural: Size = await win.webContents.executeJavaScript(`(() => {
    const { element } = panels.get('manual');
    Object.assign(element.style, { width: '856px', height: '640px' });
    const { width, height } = element.getBoundingClientRect();
    return { width, height };
  })()`);
  assert.notDeepEqual(latestNatural, natural.size, 'the panel resizes independently of the active override');
  await command({ type: 'viewport', tabId: 'manual', ...latestNatural });
  assert.deepEqual(await readViewport('tab'), largeClicked, 'natural resize does not replace the active override');
  await viewportRun(`await tab.viewport.reset();await tab.mouse.click(${latestNatural.width - 32},${latestNatural.height - 32});`);
  assert.deepEqual(await readViewport('tab', true), { ...natural, size: latestNatural, clicks: 3 }, 'reset restores the latest natural size and input');
  assert.deepEqual(await readViewport('otherViewportTab'), otherNatural, 'reset does not affect the other tab');
  await viewportRun(`await browser.tabs.close(otherViewportTab.id);`);
  console.log('PASS viewport responsive layout/screenshot/input/validation/isolation/latest natural reset');
  await runBrowserWorkflowSmoke(execute, base);
  await runBrowserDownloadsSmoke(execute, base);
  console.log('PASS managed download redirect, local file contents and cleanup');
  const pending = execute(`await tab.evaluate('new Promise(()=>{})')`);
  await pause(100); const closeStart = Date.now();
  await command({ type: 'close', tabId: 'manual' });
  assert.match(text(await pending), /tab.closed|PAGE_DESTROYED|CDP_DISPOSED/i);
  assert.ok(Date.now() - closeStart < 1500, 'close promptly rejects pending operation');
  assert.equal(guest.isDestroyed(), true);
  console.log('PASS close rejects in-flight CDP immediately');
  assert.deepEqual(failures, [], 'Backend smoke failures');
  console.log('PASS browser-use smoke complete');
}
const watchdog = setTimeout(() => { console.error('FAIL fixture deadline (80s)'); app.exit(1); }, 80000);
run().then(() => finish(0), error => { console.error(error); finish(1); });
function finish(code: number) {
  clearTimeout(watchdog); repl?.dispose(); host?.dispose();
  ipcMain.removeHandler('fixture:bind'); for (const client of clients) client.end();
  server.closeAllConnections(); server.close(); win?.destroy(); app.exit(code);
}

process.on("uncaughtException", error => { console.error("UNCAUGHT fixture", error); finish(1); });
process.on("unhandledRejection", error => { console.error("UNHANDLED fixture", error); finish(1); });

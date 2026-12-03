import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { BrowserWindow, WebContents, Session } from 'electron';
import { BrowserHost, type BrowserInvocation } from '../src/main/browser-host.ts';
import { BrowserSessionRegistry } from '../src/main/browser-session-registry.ts';
import type { BrowserAgentAction, BrowserNativeBounds } from '../../../packages/shared/src/browser.ts';
const asGuest = (v: unknown) => v as WebContents;
function makePage(id: number, session: Session, hostWebContents?: EventEmitter) {
  let closed = false;
  const navigate = (url: string) => { page.url = url; page.emit('did-navigate'); };
  const page = Object.assign(new EventEmitter(), { id, hostWebContents, session,
    url: 'about:blank', loading: false, loads: [] as string[], navigate, getZoomFactor: () => 1,
    isDestroyed: () => closed, getURL: () => page.url, getTitle: (): string => page.url === 'about:blank' ? '' : 'Fixture', isLoading: () => page.loading,
    navigationHistory: {canGoBack:()=>false,canGoForward:()=>false,goBack(){},goForward(){}},
    loadURL: async (url: string) => { page.loads.push(url); navigate(url); },
    close: () => { closed = true; page.emit('destroyed'); }, reload(){}, stop(){} });
  return page;
}
function makePopup(guest: ReturnType<typeof makePage>): BrowserWindow {
  return { webContents: guest, isDestroyed: guest.isDestroyed, destroy: () => guest.close() } as unknown as BrowserWindow;
}
function fixture() {
  const session = new EventEmitter() as unknown as Session;
  const embedder = makePage(1, {} as Session);
  const guest = makePage(2, session, embedder);
  const host = new BrowserHost(()=>({call:async()=>({result:true}),dispose(){}}),session);
  host.registerWindow(10,asGuest(embedder));host.registerGuest(10,asGuest(guest));
  const command = (input: any) => host.command(10,asGuest(embedder),true,input);
  const context: BrowserInvocation = {windowId:10,conversationId:'one',agentId:'root',turnId:'turn',invocationId:'call'};
  return {host,guest,embedder,command,context,session};
}
test('registry validates window, conversation and first-reference binding',()=>{
  const registry=new BrowserSessionRegistry();registry.create(1,null,'tab');
  assert.throws(()=>registry.get('tab',2,'one',true),/another window/);
  assert.equal(registry.get('tab',1,'one',true).conversationId,'one');
  assert.throws(()=>registry.get('tab',1,'two',true),/another conversation/);
  assert.throws(()=>registry.create(1,'one','tab'),/already exists/);
});
test('manual and agent share the registered guest, logical IDs only',async()=>{
  const {host,guest,command,context}=fixture();await command({type:'activate',conversationId:'one'});
  await command({type:'open',id:'tab'});await command({type:'bind',tabId:'tab',guestId:2});
  const revoke=host.beginInvocation(context);await host.invoke(context,'goto','tab',['http://localhost:1234/']);
  assert.equal(guest.getURL(),'http://localhost:1234/');assert.equal((await command({type:'state'})).tabs[0].url,guest.getURL());
  assert.deepEqual(await host.invoke(context,'tabs.list'),[{id:'tab',url:guest.getURL(),title:'Fixture'}]);
  revoke();await assert.rejects(host.invoke(context,'title','tab'),/no longer active/);host.dispose();
});
test('download tickets require a live owning invocation and cannot capture across conversations', async () => {
  const { host, command, context, guest, session } = fixture();
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'open', id: 'export' });
  await command({ type: 'bind', tabId: 'export', guestId: guest.id });
  const end = host.beginInvocation(context);
  const foreign = { ...context, invocationId: 'foreign-call', conversationId: 'two' };
  const endForeign = host.beginInvocation(foreign);
  try {
    const { id } = await host.invoke(context, 'downloads.arm', 'export', [{ url: 'https://example.test/report?token=private' }]) as { id: string };
    assert.deepEqual(await host.invoke(context, 'downloads.list', 'export'), [{ id, status: 'armed', url: 'https://example.test/report' }]);
    for (const method of ['downloads.list', 'downloads.waitFor', 'dialogs.current', 'performance.trace', 'diagnostics.layout']) {
      await assert.rejects(host.invoke(foreign, method, 'export', [id]), { code: 'wrong-conversation' });
    }
    await assert.rejects(host.invoke(context, 'downloads.list', 'export', [], 'child-frame'), { code: 'INVALID_ARGUMENT' });
    await assert.rejects(host.invoke(context, 'downloads.waitFor', 'export', [id, { path: '/untrusted' }]), { code: 'invalid-download-options' });
    const waiting = host.invoke(context, 'downloads.waitFor', 'export', [id]);
    end('complete');
    await assert.rejects(waiting, { code: 'invocation-ended' });
    const next = { ...context, invocationId: 'next' };
    const endNext = host.beginInvocation(next);
    try {
      assert.equal((await host.invoke(next, 'downloads.waitFor', 'export', [id]) as {status:string}).status, 'cancelled');
      await host.invoke(next, 'tabs.close', 'export');
      await assert.rejects(host.invoke(next, 'downloads.list', 'export'), { code: 'tab-closed' });
    } finally { endNext(); }
  } finally { endForeign(); host.dispose(); }
  assert.equal(session.listenerCount('will-download'), 0);
});

test('viewport changes validate arguments and ownership before touching a page', async () => {
  const { host, command, context } = fixture();
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'open', id: 'tab' });
  const revoke = host.beginInvocation(context);
  try {
    for (const args of [[], [null], [[]], [{width: 500}], [{width: '500', height: 300}], [{width: 2.5, height: 1}],
      [{width: 8193, height: 1}], [{width: 8192, height: 8192}], [{width: 1, height: 1, mobile: true}], [{width: 1, height: 1}, {}]]) {
      await assert.rejects(host.invoke(context, 'viewport.set', 'tab', args), { code: 'INVALID_ARGUMENT' });
    }
    await assert.rejects(host.invoke(context, 'viewport.reset', 'tab', [null]), { code: 'INVALID_ARGUMENT' });
    await assert.rejects(host.invoke(context, 'viewport.reset', 'tab', [], 'inner'), { code: 'INVALID_ARGUMENT' });
    await command({ type: 'activate', conversationId: 'two' });
    await command({ type: 'open', id: 'foreign' });
    await assert.rejects(host.invoke(context, 'viewport.set', 'foreign', [{width: 390, height: 844}]), { code: 'wrong-conversation' });
    assert.ok(host.state(10).tabs.every(tab => tab.viewportOverride === undefined));
  } finally { revoke(); host.dispose(); }
});

test('viewport changes wait for the guest, keep natural panel sizes separate, and roll back failed resizes', async () => {
  const { host, guest, command, context } = fixture();
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'open', id: 'tab' });
  await command({ type: 'bind', tabId: 'tab', guestId: guest.id });
  const natural = { width: 860, height: 540 };
  const fixed = { width: 390, height: 844 };
  let measure: () => Promise<unknown>;
  (host as any).automationFactory = () => ({ call: (method: string) => { assert.equal(method, 'viewport.size'); return measure(); }, dispose() {} });
  const revoke = host.beginInvocation(context);
  try {
    const reading = Promise.withResolvers<void>();
    const resized = Promise.withResolvers<unknown>();
    measure = () => { reading.resolve(); return resized.promise; };
    const pending = host.invoke(context, 'viewport.set', 'tab', [fixed]);
    await reading.promise;
    await assert.rejects(host.invoke(context, 'viewport.reset', 'tab'), { code: 'VIEWPORT_BUSY' });
    await command({ type: 'viewport', tabId: 'tab', ...natural });
    assert.deepEqual(host.state(10).tabs[0].viewportOverride, fixed);
    const other = await host.invoke(context, 'tabs.open') as {id:string};
    const otherTab = host.state(10).tabs.find(tab => tab.id === other.id)!;
    assert.equal(otherTab.viewportOverride, undefined);
    assert.deepEqual([otherTab.width, otherTab.height], [natural.width, natural.height]);
    resized.resolve(fixed); await pending;
    guest.navigate('https://example.com/next');
    assert.deepEqual(host.state(10).tabs[0].viewportOverride, fixed);
    measure = async () => { throw new Error('Measurement failed'); };
    await assert.rejects(host.invoke(context, 'viewport.set', 'tab', [{width: 1280, height: 800}]), /Measurement failed/);
    assert.deepEqual(host.state(10).tabs[0].viewportOverride, fixed);
    measure = async () => natural;
    await host.invoke(context, 'viewport.reset', 'tab');
    assert.equal(host.state(10).tabs[0].viewportOverride, undefined);
    await host.invoke(context, 'viewport.reset', 'tab');
    assert.equal(host.state(10).selected.one, other.id);
  } finally { revoke(); host.dispose(); }
});

test('rejects guest IPC, subframe IPC, forged guest and duplicate binding',async()=>{
  const {host,guest,embedder,command}=fixture();await command({type:'activate',conversationId:'one'});await command({type:'open',id:'tab'});
  await assert.rejects(host.command(10,asGuest(guest),true,{type:'state'}),/main frame/);
  await assert.rejects(host.command(10,asGuest(embedder),false,{type:'state'}),/main frame/);
  await assert.rejects(command({type:'bind',tabId:'tab',guestId:99}),/not registered/);
  assert.throws(()=>host.registerGuest(10,asGuest({...guest,id:3,session:{}})),/partition/);
  await command({type:'bind',tabId:'tab',guestId:2});await command({type:'open',id:'other'});
  await assert.rejects(command({type:'bind',tabId:'other',guestId:2}),/already bound/);host.dispose();
});
test('background open keeps foreground selection and focus, hidden guests can bind',async()=>{
  const {host,command,context}=fixture();await command({type:'activate',conversationId:'two'});
  const revoke=host.beginInvocation(context);const tab=await host.invoke(context,'tabs.open',undefined,['http://localhost:1/']) as {id:string};
  let state=await command({type:'state'});assert.equal(state.focusRequest,null);assert.equal(state.activeConversationId,'two');
  await command({type:'bind',tabId:tab.id,guestId:2});await command({type:'viewport',tabId:tab.id,width:900,height:600});
  await assert.rejects(command({type:'goto',tabId:tab.id,url:'https://example.com'}),/another conversation/);
  await command({type:'activate',conversationId:'one'});await host.invoke(context,'tabs.select',tab.id);
  state=await command({type:'state'});assert.equal(state.focusRequest?.tabId,tab.id);revoke();host.dispose();
});
test('foreground native tabs inherit the bound opener and use its Chromium child without navigating again', async () => {
  const { host, guest, command, context, session } = fixture();
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  const child = makePage(3, session);
  child.url = 'https://example.com/result';
  child.loading = true;
  host.adoptChildTab(asGuest(guest), asGuest(child), true, () => {});
  const state = host.state(10);
  const tab = state.tabs.find(tab => tab.nativeView)!;
  assert.equal(state.tabs[0].nativeView, undefined);
  assert.equal(tab.conversationId, 'one');
  assert.equal(tab.ready, true);
  assert.equal(tab.title, 'Fixture');
  assert.equal(tab.url, child.url);
  assert.equal(tab.loading, true);
  assert.equal(state.selected.one, tab.id);
  assert.deepEqual(state.focusRequest, { tabId: tab.id, nonce: 1 });

  const background = makePage(4, session);
  host.adoptChildTab(asGuest(child), asGuest(background), false, () => {});
  assert.equal(host.state(10).tabs.at(-1)?.conversationId, 'one');
  assert.equal(host.state(10).selected.one, tab.id);
  assert.deepEqual(host.state(10).focusRequest, state.focusRequest);
  const blank = host.state(10).tabs.at(-1)!;
  assert.equal(blank.url, 'about:blank');
  background.navigate('https://example.com/later');
  assert.equal(host.state(10).tabs.at(-1)?.url, background.url);
  assert.deepEqual(background.loads, []);

  child.navigate('https://example.com/redirect');
  child.loading = false;
  child.getTitle = () => 'Redirected';
  child.emit('page-title-updated');
  child.emit('did-stop-loading');
  (host as any).automationFactory = (contents: WebContents) => ({ call: async () => contents.id, dispose() {} });
  const revoke = host.beginInvocation(context);
  assert.equal(await host.invoke(context, 'snapshot', tab.id), child.id);
  assert.equal(await host.invoke(context, 'url', tab.id), child.url);
  assert.equal(await host.invoke(context, 'title', tab.id), 'Redirected');
  assert.equal(host.state(10).tabs.find(row => row.id === tab.id)?.loading, false);
  assert.deepEqual(child.loads, []);
  revoke();
  host.dispose();
});

test('foreign-conversation foreground children do not steal selection, and switching hides native views', async () => {
  const { host, guest, command, session } = fixture();
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  await command({ type: 'activate', conversationId: 'two' });
  await command({ type: 'open', id: 'current' });
  const child = makePage(3, session);
  const placements: (BrowserNativeBounds | null)[] = [];
  host.adoptChildTab(asGuest(guest), asGuest(child), true, bounds => placements.push(bounds));
  const state = host.state(10);
  const tabId = state.tabs.find(tab => tab.nativeView)!.id;
  assert.equal(state.activeConversationId, 'two');
  assert.deepEqual(state.selected, { one: 'opener', two: 'current' });
  assert.equal(state.focusRequest, null);
  const bounds = { x: 30, y: 60, width: 800, height: 600 };
  await command({ type: 'place-native', tabId, bounds });
  assert.deepEqual(placements, [null]);
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'select', tabId });
  await command({ type: 'place-native', tabId, bounds });
  await command({ type: 'activate', conversationId: 'two' });
  await command({ type: 'place-native', tabId, bounds });
  await command({ type: 'activate', conversationId: 'one' });
  assert.deepEqual(placements, [null, bounds, null]);
  assert.equal(host.state(10).selected.one, tabId);
  host.dispose();
});

test('focus follows actual native focus in visible split panes, not hidden or background children', async () => {
  const { host, guest, command, session } = fixture();
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  const first = makePage(3, session);
  const second = makePage(4, session);
  const firstPlacements: (BrowserNativeBounds | null)[] = [];
  const secondPlacements: (BrowserNativeBounds | null)[] = [];
  host.adoptChildTab(asGuest(guest), asGuest(first), true, bounds => firstPlacements.push(bounds));
  host.adoptChildTab(asGuest(guest), asGuest(second), false, bounds => secondPlacements.push(bounds));
  const [firstId, secondId] = host.state(10).tabs.filter(tab => tab.nativeView).map(tab => tab.id);
  second.emit('focus');
  assert.equal(host.state(10).selected.one, firstId);
  assert.deepEqual(host.state(10).focusRequest, { tabId: firstId, nonce: 1 });

  const left = { x: 0, y: 60, width: 400, height: 600 };
  const right = { ...left, x: 400 };
  await command({ type: 'place-native', tabId: firstId, bounds: left });
  await command({ type: 'place-native', tabId: secondId, bounds: right });
  assert.deepEqual(firstPlacements, [null, left]);
  assert.deepEqual(secondPlacements, [null, right]);
  assert.equal(host.state(10).selected.one, firstId);

  second.emit('focus');
  second.emit('focus');
  assert.equal(host.state(10).selected.one, secondId);
  assert.deepEqual(host.state(10).focusRequest, { tabId: secondId, nonce: 2 });
  second.emit('blur');
  second.emit('focus');
  assert.deepEqual(host.state(10).focusRequest, { tabId: secondId, nonce: 3 });
  await command({ type: 'place-native', tabId: secondId, bounds: null });
  second.emit('focus');
  assert.deepEqual(host.state(10).focusRequest, { tabId: secondId, nonce: 3 });
  await command({ type: 'activate', conversationId: 'two' });
  first.emit('focus');
  assert.equal(host.state(10).selected.two, undefined);
  assert.deepEqual(host.state(10).focusRequest, { tabId: secondId, nonce: 3 });
  host.dispose();
});

test('native placement requires the owning UI and validates and rounds viewport bounds', async () => {
  const { host, guest, embedder, command, session } = fixture();
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  const other = makePage(8, {} as Session);
  host.registerWindow(20, asGuest(other));
  const child = makePage(3, session);
  const placements: (BrowserNativeBounds | null)[] = [];
  host.adoptChildTab(asGuest(guest), asGuest(child), true, bounds => placements.push(bounds));
  const tabId = host.state(10).selected[''];
  const bounds = { x: -10.3, y: 49.7, width: 200.3, height: 150.9 };
  const placement = { type: 'place-native' as const, tabId, bounds };
  await assert.rejects(host.command(10, asGuest(child), true, placement), { code: 'invalid-sender' });
  await assert.rejects(host.command(10, asGuest(embedder), false, placement), { code: 'invalid-sender' });
  await assert.rejects(host.command(20, asGuest(other), true, placement), { code: 'invalid-native-tab' });
  await assert.rejects(command({ ...placement, tabId: 'opener' }), { code: 'invalid-native-tab' });
  for (const invalid of [undefined, { ...bounds, x: Infinity }, { ...bounds, y: '50' }, { ...bounds, width: 0 }, { ...bounds, height: 100000 }]) {
    await assert.rejects(command({ ...placement, bounds: invalid }), { code: 'invalid-placement' });
  }
  assert.deepEqual(placements, [null]);
  await command(placement);
  await command(placement);
  await command({ ...placement, bounds: null });
  assert.deepEqual(placements, [null, { x: -10, y: 50, width: 200, height: 151 }, null]);
  host.dispose();
});

test('native tabs reject forged adoption and binding, including a move from the null conversation', async () => {
  const { host, guest, embedder, command, context, session } = fixture();
  const child = makePage(3, session);
  const place = () => {};
  assert.equal(host.canOpenChildTab(asGuest(embedder)), false);
  assert.equal(host.canOpenChildTab(asGuest(guest)), false);
  assert.throws(() => host.adoptChildTab(asGuest(guest), asGuest(child), true, place), { code: 'invalid-opener' });
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  assert.equal(host.canOpenChildTab(asGuest(makePage(guest.id, session))), false);
  assert.throws(() => host.adoptChildTab(asGuest(guest), asGuest(makePage(4, {} as Session)), true, place), { code: 'invalid-child' });
  assert.throws(() => host.adoptChildTab(asGuest(guest), asGuest(guest), true, place), { code: 'invalid-child' });
  host.adoptChildTab(asGuest(guest), asGuest(child), true, place);
  const tabId = host.state(10).selected[''];
  assert.throws(() => host.adoptChildTab(asGuest(guest), asGuest(child), true, place), { code: 'invalid-child' });
  await assert.rejects(command({ type: 'bind', tabId, guestId: guest.id }), { code: 'invalid-guest' });
  await assert.rejects(command({ type: 'bind', tabId: 'opener', guestId: child.id }), { code: 'invalid-guest' });
  await command({ type: 'activate', conversationId: 'one' });
  await assert.rejects(command({ type: 'select', tabId }), { code: 'wrong-conversation' });
  const revoke = host.beginInvocation(context);
  assert.equal(await host.invoke(context, 'tabs.selected'), null);
  assert.deepEqual((await host.invoke(context, 'tabs.list') as { id: string }[]).map(tab => tab.id), ['opener']);
  await assert.rejects(host.invoke(context, 'tabs.get', tabId), { code: 'wrong-conversation' });
  assert.equal(host.state(10).tabs.find(tab => tab.id === tabId)?.conversationId, null);
  revoke();
  host.dispose();
  assert.equal(host.canOpenChildTab(asGuest(child)), false);
});

test('closing a selected native child restores the original opener and its state', async () => {
  const { host, guest, command, session } = fixture();
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  guest.navigate('https://example.com/source');
  await command({ type: 'open', id: 'neighbor' });
  const child = makePage(3, session);
  const background = makePage(4, session);
  host.adoptChildTab(asGuest(guest), asGuest(child), true, () => {});
  host.adoptChildTab(asGuest(guest), asGuest(background), false, () => {});
  const [childId, backgroundId] = host.state(10).tabs.filter(tab => tab.nativeView).map(tab => tab.id);
  await command({ type: 'select', tabId: 'opener' });
  await command({ type: 'select', tabId: childId });
  const backgroundClosed = await command({ type: 'close', tabId: backgroundId });
  assert.equal(backgroundClosed.selected.one, childId);
  assert.deepEqual(backgroundClosed.focusRequest, { tabId: childId, nonce: 1 });

  const projected: ReturnType<BrowserHost['state']>[] = [];
  const unsubscribe = host.subscribe((_windowId, state) => projected.push(state));
  const restored = await command({ type: 'close', tabId: childId });
  unsubscribe();
  assert.equal(restored.selected.one, 'opener');
  assert.deepEqual(restored.focusRequest, { tabId: 'opener', nonce: 2 });
  assert.deepEqual(projected.at(-1)?.focusRequest, restored.focusRequest);
  assert.equal(projected.at(-1)?.selected.one, 'opener');
  assert.equal(restored.tabs.find(tab => tab.id === 'opener')?.url, 'https://example.com/source');
  assert.equal(guest.isDestroyed(), false);
  assert.deepEqual(guest.loads, []);
  host.dispose();
});

test('closing an inactive native child restores its opener without requesting focus', async () => {
  const { host, guest, command, session } = fixture();
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  const child = makePage(3, session);
  host.adoptChildTab(asGuest(guest), asGuest(child), true, () => {});
  await command({ type: 'activate', conversationId: 'two' });
  await command({ type: 'open', id: 'current' });
  child.close();

  const state = host.state(10);
  assert.equal(state.activeConversationId, 'two');
  assert.deepEqual(state.selected, { one: 'opener', two: 'current' });
  assert.equal(state.focusRequest, null);
  host.dispose();
});

test('closing a native child does not restore an opener that moved to another conversation', async () => {
  const { host, guest, command, context, session } = fixture();
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  const child = makePage(3, session);
  host.adoptChildTab(asGuest(guest), asGuest(child), true, () => {});
  const childId = host.state(10).selected[''];
  const revoke = host.beginInvocation(context);
  await host.invoke(context, 'tabs.select', 'opener');
  assert.equal(host.state(10).tabs.find(tab => tab.id === 'opener')?.conversationId, 'one');

  const state = await command({ type: 'close', tabId: childId });
  assert.equal(state.activeConversationId, null);
  assert.deepEqual(state.selected, { one: 'opener' });
  assert.equal(state.focusRequest, null);
  revoke();
  host.dispose();
});

test('native children survive opener close and release their surfaces on tab, guest and window close', async () => {
  const { host, guest, embedder, command, session } = fixture();
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  const tabs = [3, 4, 5].map(id => ({ child: makePage(id, session), placements: [] as (BrowserNativeBounds | null)[] }));
  for (const { child, placements } of tabs) host.adoptChildTab(asGuest(guest), asGuest(child), true, bounds => placements.push(bounds));
  const ids = host.state(10).tabs.filter(tab => tab.nativeView).map(tab => tab.id);
  assert.deepEqual(host.state(10).focusRequest, { tabId: ids[2], nonce: 3 });
  await command({ type: 'close', tabId: 'opener' });
  assert.equal(guest.isDestroyed(), true);
  assert.equal(host.canOpenChildTab(asGuest(guest)), false);
  assert.deepEqual(host.state(10).tabs.map(tab => tab.id), ids);
  assert.ok(tabs.every(({ child }) => !child.isDestroyed()));

  const bounds = { x: 30, y: 60, width: 800, height: 600 };
  for (const tabId of ids) await command({ type: 'place-native', tabId, bounds });
  await command({ type: 'close', tabId: ids[0] });
  tabs[2].child.close();
  assert.deepEqual(host.state(10).tabs.map(tab => tab.id), [ids[1]]);
  assert.equal(host.state(10).focusRequest, null);
  assert.equal(host.state(10).selected.one, undefined);
  embedder.close();
  assert.equal(host.registry.list(10).length, 0);
  for (const { child, placements } of tabs) {
    assert.equal(child.isDestroyed(), true);
    assert.deepEqual(placements, [null, bounds, null]);
  }
  host.dispose();
});

test('admission caps live native children at eight per window, including descendants and children still closing', async () => {
  const { host, guest, command, session } = fixture();
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  const pages = Array.from({ length: 9 }, (_, index) => makePage(index + 3, session));
  const place = () => {};
  for (let index = 0; index < 8; index++) {
    const opener = asGuest(index === 0 ? guest : pages[index - 1]);
    assert.equal(host.canOpenChildTab(opener), true);
    host.adoptChildTab(opener, asGuest(pages[index]), false, place);
  }
  assert.equal(host.canOpenChildTab(asGuest(guest)), false);
  assert.equal(host.canOpenChildTab(asGuest(pages[7])), false);
  assert.throws(() => host.adoptChildTab(asGuest(pages[7]), asGuest(pages[8]), false, place), { code: 'native-tab-limit' });
  const secondWindow = makePage(20, {} as Session);
  const secondOpener = makePage(21, session, secondWindow);
  host.registerWindow(20, asGuest(secondWindow));
  host.registerGuest(20, asGuest(secondOpener));
  await host.command(20, asGuest(secondWindow), true, { type: 'open', id: 'other' });
  await host.command(20, asGuest(secondWindow), true, { type: 'bind', tabId: 'other', guestId: secondOpener.id });
  assert.equal(host.canOpenChildTab(asGuest(secondOpener)), true);

  const finishClosing = pages[0].close;
  pages[0].close = () => {};
  await command({ type: 'close', tabId: host.state(10).tabs.find(tab => tab.nativeView)!.id });
  assert.equal(host.canOpenChildTab(asGuest(guest)), false);
  finishClosing();
  assert.equal(host.canOpenChildTab(asGuest(guest)), true);
  host.adoptChildTab(asGuest(pages[7]), asGuest(pages[8]), false, place);
  assert.equal(host.canOpenChildTab(asGuest(guest)), false);
  host.dispose();
});

test('owned native popups are actionable logical pages, never panel tabs, and scoped to the bound opener', async () => {
  const { host, guest, command, context, session } = fixture();
  const popup = makePage(3, session);
  const otherWindow = makePage(4, {} as Session);
  host.registerWindow(20, asGuest(otherWindow));
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  await command({ type: 'activate', conversationId: 'two' });
  const foreignConversation = { ...context, conversationId: 'two', invocationId: 'foreign-conversation' };
  const foreignWindow = { ...context, windowId: 20, invocationId: 'foreign-window' };
  const ends = [context, foreignConversation, foreignWindow].map(scope => host.beginInvocation(scope));
  try {
    assert.throws(() => host.adoptPopup(asGuest(guest), makePopup(makePage(5, {} as Session))), { code: 'invalid-popup' });
    assert.throws(() => host.adoptPopup(asGuest(guest), makePopup(guest)), { code: 'invalid-popup' });
    host.adoptPopup(asGuest(guest), makePopup(popup));
    assert.throws(() => host.adoptPopup(asGuest(guest), makePopup(popup)), { code: 'invalid-popup' });
    popup.navigate('https://provider.example/login');
    const id = host.registry.list(10).find(tab => tab.guestId === popup.id)!.id;
    assert.deepEqual(await host.invoke(context, 'tabs.list'), [
      { id: 'opener', url: 'about:blank', title: '' },
      { id, url: 'https://provider.example/login', title: 'Fixture', kind: 'popup', openerTabId: 'opener' },
    ]);
    assert.deepEqual(await host.invoke(context, 'tabs.get', id), { id });
    assert.deepEqual(await host.invoke(context, 'snapshot', id), { result: true });
    await assert.rejects(host.invoke(context, 'goto', id, ['file:///tmp/private']), { code: 'invalid-address' });
    await host.invoke(context, 'goto', id, ['https://provider.example/next']);
    assert.deepEqual(popup.loads, ['https://provider.example/next']);
    assert.deepEqual(guest.loads, []);
    assert.deepEqual(host.state(10).tabs.map(tab => tab.id), ['opener']);
    assert.deepEqual(await host.invoke(context, 'tabs.selected'), { id: 'opener' });
    await assert.rejects(host.invoke(context, 'tabs.select', id), { code: 'not-panel-tab' });
    await assert.rejects(host.invoke(context, 'viewport.reset', id), { code: 'not-panel-tab' });
    await assert.rejects(command({ type: 'bind', tabId: id, guestId: popup.id }), { code: 'not-panel-tab' });
    await command({ type: 'open', id: 'panel' });
    await assert.rejects(command({ type: 'bind', tabId: 'panel', guestId: popup.id }), { code: 'invalid-guest' });
    for (const scope of [foreignConversation, foreignWindow]) {
      assert.equal((await host.invoke(scope, 'tabs.list') as { id: string }[]).some(row => row.id === id), false);
      for (const method of ['tabs.get', 'tabs.close', 'snapshot']) {
        await assert.rejects(host.invoke(scope, method, id), { code: scope === foreignWindow ? 'wrong-window' : 'wrong-conversation' });
      }
    }
    await host.invoke(context, 'tabs.close', id);
    assert.equal(popup.isDestroyed(), true);
    assert.equal(guest.isDestroyed(), false);
    await assert.rejects(host.invoke(context, 'tabs.get', id), { code: 'tab-closed' });
    assert.deepEqual(await host.invoke(context, 'tabs.selected'), { id: 'opener' });
  } finally { ends.forEach(end => end()); host.dispose(); }
});

test('manual popups and their descendants cannot be claimed when a conversation adopts the opener', async () => {
  const { host, guest, command, context, session } = fixture();
  const manual = makePage(3, session);
  const nested = makePage(4, session);
  const owned = makePage(5, session);
  const beforeBinding = makePage(6, session);
  host.adoptPopup(asGuest(guest), makePopup(beforeBinding));
  assert.deepEqual(host.registry.list(10), []);
  assert.equal(beforeBinding.isDestroyed(), false);
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  host.adoptPopup(asGuest(guest), makePopup(manual));
  await command({ type: 'activate', conversationId: 'one' });
  const revoke = host.beginInvocation(context);
  try {
    assert.deepEqual(await host.invoke(context, 'tabs.list'), [{ id: 'opener', url: 'about:blank', title: '' }]);
    await host.invoke(context, 'tabs.get', 'opener');
    host.adoptPopup(asGuest(manual), makePopup(nested));
    host.adoptPopup(asGuest(guest), makePopup(owned));
    const records = host.registry.list(10);
    for (const page of [manual, nested]) {
      const record = records.find(tab => tab.guestId === page.id)!;
      assert.equal(record.conversationId, null);
      await assert.rejects(host.invoke(context, 'tabs.get', record.id), { code: 'wrong-conversation' });
    }
    const tracked = records.find(tab => tab.guestId === owned.id)!;
    assert.deepEqual(await host.invoke(context, 'tabs.list'), [
      { id: 'opener', url: 'about:blank', title: '' },
      { id: tracked.id, url: 'about:blank', title: '', kind: 'popup', openerTabId: 'opener' },
    ]);
  } finally { revoke(); host.dispose(); beforeBinding.close(); }
});

test('nested popups revoke pending operations on opener close without closing native child tabs', async () => {
  const { host, guest, command, context, session } = fixture();
  const popup = makePage(3, session);
  const nested = makePage(4, session);
  const child = makePage(5, session);
  const disposed: number[] = [];
  (host as any).automationFactory = (contents: WebContents) => ({
    call: () => new Promise(() => {}), dispose: () => disposed.push(contents.id),
  });
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  host.adoptPopup(asGuest(guest), makePopup(popup));
  host.adoptPopup(asGuest(popup), makePopup(nested));
  host.adoptChildTab(asGuest(nested), asGuest(child), true, () => {});
  const popupId = host.registry.list(10).find(tab => tab.guestId === popup.id)!.id;
  const nestedId = host.registry.list(10).find(tab => tab.guestId === nested.id)!.id;
  const childId = host.registry.list(10).find(tab => tab.guestId === child.id)!.id;
  const revoke = host.beginInvocation(context);
  try {
    const rows = await host.invoke(context, 'tabs.list') as { id: string; openerTabId?: string }[];
    assert.equal(rows.find(tab => tab.id === nestedId)!.openerTabId, popupId);
    assert.deepEqual(await host.invoke(context, 'tabs.selected'), { id: childId });
    await host.invoke(context, 'tabs.close', childId);
    assert.deepEqual(await host.invoke(context, 'tabs.selected'), { id: 'opener' });
    const surviving = makePage(6, session);
    host.adoptChildTab(asGuest(nested), asGuest(surviving), false, () => {});
    nested.loadURL = () => new Promise(() => {});
    const pending = [
      assert.rejects(host.invoke(context, 'snapshot', nestedId), { code: 'tab-closed' }),
      assert.rejects(host.invoke(context, 'goto', nestedId, ['https://provider.example/slow']), { code: 'tab-closed' }),
    ];
    await new Promise(resolve => setImmediate(resolve));
    const finishClosing = guest.close;
    guest.close = () => {};
    await host.invoke(context, 'tabs.close', 'opener');
    await Promise.all(pending);
    assert.equal(guest.isDestroyed(), false, 'logical descendants close before a deferred opener destruction');
    assert.equal(popup.isDestroyed(), true);
    assert.equal(nested.isDestroyed(), true);
    assert.equal(surviving.isDestroyed(), false);
    assert.deepEqual(disposed, [nested.id]);
    await assert.rejects(host.invoke(context, 'tabs.get', nestedId), { code: 'tab-closed' });
    finishClosing();
  } finally { revoke(); host.dispose(); }
});

test('popup destruction removes its handle and owning window teardown cleans up remaining popup trees', async () => {
  const { host, guest, embedder, command, context, session } = fixture();
  await command({ type: 'activate', conversationId: 'one' });
  await command({ type: 'open', id: 'opener' });
  await command({ type: 'bind', tabId: 'opener', guestId: guest.id });
  const [popup, nested, sibling] = [3, 4, 5].map(id => makePage(id, session));
  host.adoptPopup(asGuest(guest), makePopup(popup));
  host.adoptPopup(asGuest(popup), makePopup(nested));
  host.adoptPopup(asGuest(guest), makePopup(sibling));
  const revoke = host.beginInvocation(context);
  try {
    popup.close();
    assert.equal(nested.isDestroyed(), true);
    assert.equal(sibling.isDestroyed(), false);
    assert.deepEqual(host.registry.list(10).map(tab => tab.guestId), [guest.id, sibling.id]);
    embedder.close();
    assert.equal(sibling.isDestroyed(), true);
    assert.deepEqual(host.registry.list(10), []);
    await assert.rejects(host.invoke(context, 'tabs.list'), { code: 'invocation-ended' });
  } finally { revoke(); host.dispose(); }
});

test('cross conversation invocation and invocation forgery are denied',async()=>{
  const {host,command,context}=fixture();await command({type:'activate',conversationId:'two'});await command({type:'open',id:'tab'});
  const revoke=host.beginInvocation(context);
  await assert.rejects(host.invoke(context,'snapshot','tab'),/another conversation/);
  await assert.rejects(host.invoke({...context},'tabs.list'),/no longer active/);
  await assert.rejects(host.invoke(context,'tabs.open',undefined,['file:///etc/passwd']),/HTTP/);revoke();host.dispose();
});
test('explicit close immediately rejects an in-flight automation call',async()=>{
  const {host,command,context}=fixture();await command({type:'activate',conversationId:'one'});await command({type:'open',id:'tab'});await command({type:'bind',tabId:'tab',guestId:2});
  // Replace the factory with an indefinitely waiting backend without exposing it to scripts.
  (host as any).automationFactory=()=>({call:()=>new Promise(()=>{}),dispose(){}});
  const revoke=host.beginInvocation(context);const pending=host.invoke(context,'snapshot','tab');
  await new Promise(resolve=>setImmediate(resolve));await command({type:'close',tabId:'tab'});
  await assert.rejects(pending,/tab closed/);revoke();host.dispose();
});
test('abort revokes calls and window destruction clears tabs',async()=>{
  const {host,command,context}=fixture();await command({type:'activate',conversationId:'one'});await command({type:'open',id:'tab'});
  const abort=new AbortController();context.signal=abort.signal;
  const revoke=host.beginInvocation(context);abort.abort();await assert.rejects(host.invoke(context,'tabs.list'),/no longer active/);
  host.closeWindow(10);assert.equal(host.registry.list(10).length,0);revoke();
});

test('unowned manual tabs are discoverable and bind on the first reference',async()=>{
  const {host,command,context}=fixture();await command({type:'open',id:'unowned'});
  await command({type:'activate',conversationId:'one'});const revoke=host.beginInvocation(context);
  assert.deepEqual(await host.invoke(context,'tabs.list'),[{id:'unowned',url:'about:blank',title:''}]);
  assert.equal(host.registry.list(10)[0].conversationId,null);
  assert.deepEqual(await host.invoke(context,'tabs.selected'),{id:'unowned'});
  assert.equal(host.registry.list(10)[0].conversationId,'one');revoke();host.dispose();
});
test('stopped or superseded navigation does not become a load error',async()=>{
  const {host,guest,command}=fixture();await command({type:'activate',conversationId:'one'});
  await command({type:'open',id:'tab'});await command({type:'bind',tabId:'tab',guestId:2});
  let rejectLoad!: (error: Error) => void;
  guest.loadURL=()=>new Promise((_,reject)=>{rejectLoad=reject;});
  const navigation=command({type:'goto',tabId:'tab',url:'http://localhost:1234/slow'});
  await command({type:'stop',tabId:'tab'});rejectLoad(Object.assign(new Error('ERR_FAILED'),{code:'ERR_FAILED'}));
  await navigation;assert.equal(host.state(10).tabs[0].error,null);host.dispose();
});
test('failed page load keeps the did-fail-load details and does not reject the UI command',async()=>{
  const {host,guest,command}=fixture();await command({type:'activate',conversationId:'one'});
  await command({type:'open',id:'tab'});await command({type:'bind',tabId:'tab',guestId:2});
  guest.loadURL=async(url:string)=>{guest.emit('did-fail-load',{},-105,'ERR_NAME_NOT_RESOLVED',url,true);throw new Error("ERR_NAME_NOT_RESOLVED (-105) loading '"+url+"'");};
  await command({type:'goto',tabId:'tab',url:'https://nope.example/'});
  assert.deepEqual(host.state(10).tabs[0].error,{code:'load-failed',detail:'ERR_NAME_NOT_RESOLVED',url:'https://nope.example/'});host.dispose();
});
test('CDP detach fails the current call and a later call reattaches',async()=>{
  const {host,command,context}=fixture();await command({type:'activate',conversationId:'one'});
  await command({type:'open',id:'tab'});await command({type:'bind',tabId:'tab',guestId:2});
  let created=0,disposed=0;
  (host as any).automationFactory=()=>{
    const index=++created;
    return {call:async()=>{if(index===1)throw Object.assign(new Error('Debugger detached'),{code:'CDP_DETACHED'});return 'reattached';},dispose(){disposed++;}};
  };
  const revoke=host.beginInvocation(context);
  await assert.rejects(host.invoke(context,'snapshot','tab'),{code:'CDP_DETACHED'});
  assert.equal(disposed,1);assert.equal(await host.invoke(context,'snapshot','tab'),'reattached');
  revoke();host.dispose();
});

test('manual browsing and read-only Browser Use do not create an Agent pointer',async()=>{
  const {host,command,context}=fixture();
  let revoke: (()=>void) | undefined;
  try {
    await command({type:'activate',conversationId:'one'});
    await command({type:'open',id:'tab'});
    assert.equal(host.state(10).tabs[0].agentCursor,undefined);
    await command({type:'bind',tabId:'tab',guestId:2});
    await command({type:'goto',tabId:'tab',url:'https://example.com/'});
    await command({type:'reload',tabId:'tab'});
    assert.equal(host.state(10).tabs[0].agentCursor,undefined);
    revoke=host.beginInvocation(context);
    await host.invoke(context,'tabs.selected');
    await host.invoke(context,'snapshot','tab');
    await host.invoke(context,'screenshot','tab');
    assert.equal(host.state(10).tabs[0].agentCursor,undefined);
    const opened=await host.invoke(context,'tabs.open',undefined,['https://example.com/']) as {id:string};
    assert.equal(host.state(10).tabs.find(tab=>tab.id===opened.id)?.agentCursor,undefined);
  } finally {revoke?.();host.dispose();}
});

test('cursor stays visible after Agent input through idle, completion, cancellation and navigation, ignoring stale callbacks',async()=>{
  const {host,guest,command,context}=fixture();
  await command({type:'activate',conversationId:'one'});await command({type:'open',id:'tab'});await command({type:'bind',tabId:'tab',guestId:2});
  const callbacks: ((action: BrowserAgentAction)=>void)[]=[];
  (host as any).automationFactory=()=>({call:async(_method: string,_args: unknown[],_frame: string,_signal: AbortSignal,notify: (action: BrowserAgentAction)=>void)=>{callbacks.push(notify);},dispose(){}});
  const action: BrowserAgentAction={x:120,y:80,viewportWidth:1024,viewportHeight:768,kind:'click'};
  const abort=new AbortController();const owner={...context,signal:abort.signal};const revoke=host.beginInvocation(owner);
  try {
    assert.equal(host.state(10).tabs[0].agentCursor,undefined, 'page has no Agent pointer before input');
    await host.invoke(owner,'click','tab',[{css:'button'}]);callbacks[0](action);
    assert.equal(host.state(10).tabs[0].agentCursor?.x,120);
    await command({type:'activate',conversationId:'two'});
    assert.equal(host.state(10).tabs[0].conversationId,'one', 'cursor remains owned by its original tab');
    abort.abort();assert.equal(host.state(10).tabs[0].agentCursor?.active,false);
    const abortedCursor=host.state(10).tabs[0].agentCursor;
    callbacks[0]({...action,x:900});assert.deepEqual(host.state(10).tabs[0].agentCursor,abortedCursor);
    const next={...context,invocationId:'next'};const finish=host.beginInvocation(next);
    await host.invoke(next,'click','tab');callbacks[1](action);
    guest.emit('did-navigate');assert.equal(host.state(10).tabs[0].agentCursor?.active,false);
    const navigatedCursor=host.state(10).tabs[0].agentCursor;
    callbacks[1]({...action,x:900});assert.deepEqual(host.state(10).tabs[0].agentCursor,navigatedCursor);
    await host.invoke(next,'click','tab');callbacks[2](action);finish();
    assert.ok(host.state(10).tabs[0].agentCursor, 'completed actions retain the pointer');
    callbacks[2]({...action,x:900});assert.equal(host.state(10).tabs[0].agentCursor?.x,120);
    await new Promise(resolve=>setTimeout(resolve,1850));
    assert.equal(host.state(10).tabs[0].agentCursor?.x,120);
    assert.equal(host.state(10).tabs[0].agentCursor?.active,false, 'only action feedback expires');
    const cancelled={...context,invocationId:'cancelled'};const cancel=host.beginInvocation(cancelled);
    await host.invoke(cancelled,'click','tab');callbacks[3](action);cancel('cancel');
    assert.equal(host.state(10).tabs[0].agentCursor?.active,false, 'cancellation clears feedback while retaining the pointer');
    assert.equal(host.state(10).tabs[0].agentCursor?.x,120);
    await command({type:'activate',conversationId:'one'});await command({type:'close',tabId:'tab'});
    callbacks[3]({...action,x:900});assert.equal(host.state(10).tabs.length,0);
  } finally {revoke();host.dispose();}
});

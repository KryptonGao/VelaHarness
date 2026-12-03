import assert from 'node:assert/strict';
import { EventEmitter, getEventListeners } from 'node:events';
import { existsSync, readFileSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Session, WebContents } from 'electron';
import { BrowserDownloads } from '../src/main/browser-downloads';

const exportUrl = 'https://fixture.test/export.csv';

class Guest extends EventEmitter {
  private destroyed = false;
  constructor(readonly session: Session, readonly id = 1) { super(); }
  isDestroyed(): boolean { return this.destroyed; }
  get webContents(): WebContents { return this as unknown as WebContents; }
  destroy(): void { this.destroyed = true; this.emit('destroyed'); }
}

class Item extends EventEmitter {
  received = 0;
  total = 0;
  cancelled = false;
  savePath?: string;
  filename = 'export.csv';
  url = exportUrl;
  chain: string[] = [];
  getFilename() { return this.filename; }
  getURL() { return this.url; }
  getURLChain() { return this.chain; }
  getTotalBytes() { return this.total; }
  getReceivedBytes() { return this.received; }
  setSavePath(path: string) { this.savePath = path; }
  cancel() { this.cancelled = true; this.emit('done', {}, 'cancelled'); }
  complete(content = 'id,count\n1,2\n') {
    assert.ok(this.savePath);
    writeFileSync(this.savePath, content);
    this.received = Buffer.byteLength(content);
    this.emit('done', {}, 'completed');
  }
}

function setup(context: TestContext) {
  const emitter = new EventEmitter();
  const session = emitter as unknown as Session;
  const first = new Guest(session);
  const guest = first.webContents;
  const downloads = new BrowserDownloads(session);
  context.after(() => downloads.dispose());
  const dispatch = (item: Item, source: Guest | null = first, prevented = false) => {
    const event = { defaultPrevented: prevented, preventDefault() { this.defaultPrevented = true; } };
    emitter.emit('will-download', event, item, source?.webContents);
    return event;
  };
  return { emitter, session, guest, first, downloads, dispatch };
}

test('leaves unarmed, unrelated, and wrong-URL downloads to Electron', context => {
  const { guest, session, downloads, dispatch } = setup(context);
  const manual = new Item();
  assert.equal(dispatch(manual).defaultPrevented, false);
  assert.equal(manual.savePath, undefined);
  assert.deepEqual(downloads.list('tab', guest), []);

  const { id } = downloads.arm('tab', guest, { url: exportUrl });
  const other = new Guest(session, guest.id);
  for (const source of [other, null]) {
    const separate = new Item();
    assert.equal(dispatch(separate, source).defaultPrevented, false);
    assert.equal(separate.savePath, undefined);
  }
  const wrong = new Item();
  wrong.url += '?unrelated';
  assert.equal(dispatch(wrong).defaultPrevented, false);
  assert.equal(wrong.savePath, undefined);
  assert.deepEqual(downloads.list('tab', guest), [{ id, url: exportUrl, status: 'armed' }]);
  assert.throws(() => downloads.list('tab', other.webContents), { code: 'invalid-download-guest' });
  assert.throws(() => downloads.arm('different-tab', guest), { code: 'invalid-download-guest' });
});

test('a one-shot arm matches the original URL across redirects and returns a readable file', async context => {
  const { guest, session, downloads, dispatch } = setup(context);
  const requested = 'https://fixture.test/start?query=1';
  const { id } = downloads.arm('tab', guest, { url: `${requested}#anchor` });
  const waiting = downloads.waitFor('tab', guest, id);
  const item = new Item();
  item.chain = [requested, exportUrl];
  item.filename = 'C:\\untrusted/../../NUL.csv';
  const event = dispatch(item);
  assert.equal(event.defaultPrevented, false);
  const second = new Item();
  dispatch(second);
  assert.equal(second.savePath, undefined);
  const running = downloads.list('tab', guest)[0];
  assert.equal(running?.status, 'in-progress');
  assert.ok(running && !('path' in running));
  item.complete();
  const result = await waiting;
  assert.equal(result.status, 'completed');
  assert.equal(result.id, id);
  assert.equal(result.url, exportUrl);
  assert.equal(result.filename, '_NUL.csv');
  assert.ok(isAbsolute(result.path));
  assert.equal(basename(result.path), result.filename);
  assert.equal(readFileSync(result.path, 'utf8'), 'id,count\n1,2\n');
  if (process.platform !== 'win32') assert.equal(statSync(dirname(result.path)).mode & 0o777, 0o700);
  assert.deepEqual(downloads.list('tab', guest), [result]);
  result.path = 'caller-edited';
  const reread = await downloads.waitFor('tab', guest, id);
  assert.equal(reread.status, 'completed');
  assert.equal(reread.path, item.savePath);
  await assert.rejects(downloads.waitFor('other-tab', new Guest(session).webContents, id), { code: 'download-not-found' });
  assert.ok(item.savePath);
  downloads.closeTab('tab');
  assert.equal(existsSync(dirname(item.savePath)), false);
  assert.deepEqual(downloads.list('tab', guest), []);
});

test('handles data URLs, long multibyte filenames, and repeated names without collisions', async context => {
  const { guest, downloads, dispatch } = setup(context);
  const paths = new Set<string>();
  for (let index = 0; index < 2; index++) {
    const { id } = downloads.arm('tab', guest);
    const item = new Item();
    item.url = 'data:text/csv;base64,c2Vuc2l0aXZl';
    item.filename = `..\\/${'表'.repeat(70)}\u202E.csv`;
    dispatch(item);
    item.complete();
    const result = await downloads.waitFor('tab', guest, id);
    assert.equal(result.status, 'completed');
    assert.equal(result.url, 'data:');
    assert.ok(result.filename);
    assert.ok(result.filename.endsWith('.csv'));
    assert.ok(Buffer.byteLength(result.filename) <= 120);
    assert.doesNotMatch(result.filename, /[\\/\u202E]/);
    paths.add(result.path);
  }
  assert.equal(paths.size, 2);
});

test('distinguishes native cancellation, terminal interruption, and missing or non-regular files', async context => {
  const { guest, downloads, dispatch } = setup(context);
  for (const state of ['cancelled', 'interrupted', 'missing', 'symlink'] as const) {
    if (state === 'symlink' && process.platform === 'win32') continue;
    const { id } = downloads.arm('tab', guest);
    const item = new Item();
    dispatch(item);
    assert.ok(item.savePath);
    if (state === 'symlink') symlinkSync(process.execPath, item.savePath);
    item.emit('done', {}, state === 'missing' || state === 'symlink' ? 'completed' : state);
    const result = await downloads.waitFor('tab', guest, id);
    assert.ok(!('path' in result));
    if (state === 'cancelled') assert.equal(result.status, 'cancelled');
    else {
      assert.equal(result.status, 'failed');
      assert.equal(result.error, state === 'interrupted' ? 'interrupted' : 'storage-error');
    }
    assert.equal(existsSync(dirname(item.savePath)), false);
    assert.equal(item.listenerCount('updated'), 0);
    assert.equal(item.listenerCount('done'), 0);
  }
});

test('enforces both advertised and streaming size limits and removes partial files', async context => {
  const { guest, downloads, dispatch } = setup(context);
  for (const mode of ['advertised', 'stream', 'final'] as const) {
    const { id } = downloads.arm('tab', guest);
    const item = new Item();
    if (mode === 'advertised') item.total = 200 * 1024 * 1024;
    const event = dispatch(item);
    if (mode === 'stream') {
      assert.ok(item.savePath);
      writeFileSync(`${item.savePath}.crdownload`, 'partial');
      item.received = 200 * 1024 * 1024;
      item.emit('updated', {}, 'progressing');
      assert.equal(item.cancelled, true);
      assert.equal(existsSync(dirname(item.savePath)), false);
    } else if (mode === 'final') {
      assert.ok(item.savePath);
      writeFileSync(item.savePath, '');
      truncateSync(item.savePath, 32 * 1024 * 1024 + 1);
      item.emit('done', {}, 'completed');
      assert.equal(existsSync(dirname(item.savePath)), false);
    } else {
      assert.equal(event.defaultPrevented, true);
      assert.equal(item.savePath, undefined);
    }
    const result = await downloads.waitFor('tab', guest, id);
    assert.equal(result.status, 'failed');
    assert.equal(result.error, 'size-limit');
    assert.ok(!('path' in result));
  }
});

test('arm expiry and abort disarm, but aborting a wait does not cancel a captured download', async context => {
  const { guest, downloads, dispatch } = setup(context);
  const expired = downloads.arm('tab', guest, { timeoutMs: 5 });
  const expiration = await downloads.waitFor('tab', guest, expired.id);
  assert.equal(expiration.status, 'failed');
  assert.equal(expiration.error, 'arm-timeout');

  const before = new AbortController();
  const pending = downloads.arm('tab', guest, undefined, before.signal);
  const pendingWait = downloads.waitFor('tab', guest, pending.id, undefined, before.signal);
  before.abort();
  await assert.rejects(pendingWait, { code: 'download-aborted' });
  assert.equal((await downloads.waitFor('tab', guest, pending.id)).status, 'cancelled');
  const native = new Item();
  dispatch(native);
  assert.ok(!native.savePath);

  const during = new AbortController();
  const { id } = downloads.arm('tab', guest, undefined, during.signal);
  const captured = new Item();
  dispatch(captured);
  const waiting = downloads.waitFor('tab', guest, id, undefined, during.signal);
  during.abort();
  await assert.rejects(waiting, { code: 'download-aborted' });
  await assert.rejects(downloads.waitFor('tab', guest, id, { timeoutMs: 5 }), { code: 'download-wait-timeout' });
  assert.equal(captured.cancelled, false);
  captured.complete();
  assert.equal((await downloads.waitFor('tab', guest, id)).status, 'completed');
});

test('guest destruction and dispose cancel items, clear files and listeners, and reject waits', async context => {
  const { emitter, session, guest, first, downloads, dispatch } = setup(context);
  for (const mode of ['destroy', 'dispose'] as const) {
    const source = mode === 'destroy' ? first : new Guest(session);
    const owner = mode === 'destroy' ? guest : source.webContents;
    const { id } = downloads.arm('tab', owner);
    const item = new Item();
    dispatch(item, source);
    assert.ok(item.savePath);
    writeFileSync(`${item.savePath}.crdownload`, 'partial');
    const waiting = downloads.waitFor('tab', owner, id);
    if (mode === 'destroy') source.destroy();
    else downloads.dispose();
    await assert.rejects(waiting, { code: mode === 'destroy' ? 'tab-closed' : 'downloads-disposed' });
    assert.equal(item.cancelled, true);
    assert.equal(existsSync(dirname(item.savePath)), false);
    assert.equal(source.listenerCount('destroyed'), 0);
    assert.equal(item.listenerCount('done'), 0);
    if (mode === 'dispose') assert.equal(existsSync(dirname(dirname(item.savePath))), false);
  }
  assert.equal(emitter.listenerCount('will-download'), 0);
});

test('bounds pending captures and waiters without losing existing reservations', async context => {
  const { guest, session, downloads, dispatch } = setup(context);
  const { id } = downloads.arm('tab', guest);
  assert.throws(() => downloads.arm('tab', guest), { code: 'download-already-armed' });
  for (let index = 0; index < 3; index++) downloads.arm(`other-${index}`, new Guest(session).webContents);
  assert.throws(() => downloads.arm('overflow', new Guest(session).webContents), { code: 'download-limit' });
  const waits = Array.from({ length: 8 }, () => downloads.waitFor('tab', guest, id));
  await assert.rejects(downloads.waitFor('tab', guest, id), { code: 'download-limit' });
  const item = new Item();
  dispatch(item);
  item.complete();
  assert.ok((await Promise.all(waits)).every(result => result.status === 'completed' && result.id === id));
});

test('evicts terminal records and their files at tab and session caps', async context => {
  const { guest, session, first, downloads, dispatch } = setup(context);
  const complete = async (tabId: string, source: Guest) => {
    const { id } = downloads.arm(tabId, source.webContents);
    const item = new Item();
    dispatch(item, source);
    item.complete();
    const result = await downloads.waitFor(tabId, source.webContents, id);
    assert.equal(result.status, 'completed');
    return result;
  };
  const tabOldest = await complete('tab', first);
  for (let index = 0; index < 7; index++) await complete('tab', first);
  assert.throws(() => downloads.arm('tab', guest, { path: '/unused' }), { code: 'invalid-download-options' });
  assert.equal(existsSync(tabOldest.path), true);
  await complete('tab', first);
  assert.equal(downloads.list('tab', guest).length, 8);
  assert.equal(existsSync(tabOldest.path), false);
  await assert.rejects(downloads.waitFor('tab', guest, tabOldest.id), { code: 'download-not-found' });
  for (let index = 0; index < 32; index++) await complete(`other-${index}`, new Guest(session));
  assert.deepEqual(downloads.list('tab', guest), []);
  assert.equal(first.listenerCount('destroyed'), 0);
});

test('validates arm and wait options before reserving records or registering waits', async context => {
  const { guest, downloads, first } = setup(context);
  const { signal } = new AbortController();
  const invalidShapes = [null, 'options', [], new Date(), { signal }, { path: '/unused' },
    { [Symbol()]: true }, { get timeoutMs() { throw new Error('option getter must not be called'); } }];
  for (const options of invalidShapes)
    assert.throws(() => downloads.arm('tab', guest, options, signal), { code: 'invalid-download-options' });
  for (const url of ['/not-absolute', 42, null])
    assert.throws(() => downloads.arm('tab', guest, { url }, signal), { code: 'invalid-download-url' });
  for (const timeoutMs of [Infinity, '5', null, 1.5, 0, 120_001])
    assert.throws(() => downloads.arm('tab', guest, { timeoutMs }, signal), { code: 'invalid-download-timeout' });
  assert.equal(first.listenerCount('destroyed'), 0);
  assert.deepEqual(downloads.list('tab', guest), []);

  const { id } = downloads.arm('tab', guest);
  for (const options of [...invalidShapes, { url: exportUrl }])
    await assert.rejects(downloads.waitFor('tab', guest, id, options, signal), { code: 'invalid-download-options' });
  await assert.rejects(downloads.waitFor('tab', guest, id, { timeoutMs: true }, signal), { code: 'invalid-download-timeout' });
  assert.deepEqual(getEventListeners(signal, 'abort'), []);
  assert.deepEqual(downloads.list('tab', guest), [{ id, status: 'armed' }]);
});

test('respects an earlier native veto', async context => {
  const { guest, downloads, dispatch } = setup(context);
  const { id } = downloads.arm('tab', guest);
  const item = new Item();
  dispatch(item, undefined, true);
  assert.equal(item.savePath, undefined);
  assert.equal((await downloads.waitFor('tab', guest, id)).status, 'cancelled');
});

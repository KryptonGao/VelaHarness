import { randomUUID } from 'node:crypto';
import { lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DownloadItem, Event, Session, WebContents } from 'electron';
import { BrowserHostError } from './browser-session-registry';

const maxRecords = 32;
const maxRecordsPerTab = 8;
const maxPending = 4;
const maxWaitersPerRecord = 8;
const maxBytes = 32 * 1024 * 1024;
const maxTimeoutMs = 120_000;
const maxUrlLength = 8192;
const maxFilenameBytes = 120;

export interface BrowserDownloadWaitOptions { timeoutMs?: number }
export interface BrowserDownloadArmOptions extends BrowserDownloadWaitOptions { url?: string }

interface DownloadMetadata {
  id: string;
  url?: string;
  filename?: string;
  receivedBytes?: number;
  /** Zero means the server did not send a size (or the file is empty). */
  totalBytes?: number;
}

type DownloadOutcome =
  | { status: 'completed'; path: string }
  | { status: 'cancelled' }
  | { status: 'failed'; error: 'arm-timeout' | 'download-timeout' | 'size-limit' | 'interrupted' | 'storage-error' };
export type BrowserDownloadResult = DownloadMetadata & DownloadOutcome;
export type BrowserDownloadRecord = BrowserDownloadResult | (DownloadMetadata & { status: 'armed' | 'in-progress' });

interface DownloadWaiter {
  resolve: (result: BrowserDownloadResult) => void;
  reject: (error: BrowserHostError) => void;
}
interface ManagedDownload {
  owner: TabDownloads;
  result: BrowserDownloadRecord;
  matchUrl?: string;
  directory?: string;
  stop?: (cancel: boolean) => void;
  waiters: Set<DownloadWaiter>;
}
interface TabDownloads {
  tabId: string;
  guest: WebContents;
  closed: () => void;
  records: Map<string, ManagedDownload>;
  arm?: ManagedDownload;
}

function isTerminal(result: BrowserDownloadRecord): result is BrowserDownloadResult {
  return result.status !== 'armed' && result.status !== 'in-progress';
}

function parseOptions(raw: unknown, fallback: number, allowUrl = false): { timeoutMs: number; url?: string } {
  const parsed: { timeoutMs: number; url?: string } = { timeoutMs: fallback };
  if (raw === undefined) return parsed;
  if (!raw || typeof raw !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(raw)))
    throw new BrowserHostError('invalid-download-options', 'Download options must be a plain object');
  for (const key of Reflect.ownKeys(raw)) {
    const property = Object.getOwnPropertyDescriptor(raw, key);
    if (!property || !('value' in property) || (key !== 'timeoutMs' && !(allowUrl && key === 'url')))
      throw new BrowserHostError('invalid-download-options', 'Unsupported download option');
    const value: unknown = property.value;
    if (value === undefined) continue;
    if (key === 'timeoutMs') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > maxTimeoutMs)
        throw new BrowserHostError('invalid-download-timeout', `Download timeout must be an integer from 1 to ${maxTimeoutMs} ms`);
      parsed.timeoutMs = value;
    } else {
      parsed.url = matchableUrl(value);
      if (parsed.url === undefined)
        throw new BrowserHostError('invalid-download-url', 'Download URL must be a bounded absolute URL');
    }
  }
  return parsed;
}

function matchableUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw || raw.length > maxUrlLength) return;
  try {
    const url = new URL(raw);
    url.hash = '';
    return url.href.length <= maxUrlLength ? url.href : undefined;
  } catch { return; }
}

function displayUrl(raw: string): string | undefined {
  if (/^data:/i.test(raw)) return 'data:';
  const normalized = matchableUrl(raw);
  if (normalized === undefined) return;
  const url = new URL(normalized);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return url.protocol;
  return `${url.origin}${url.pathname}`;
}

function safeFilename(suggested: string): string {
  const leaf = suggested.split(/[\\/]/).pop() ?? '';
  const safe = leaf.normalize('NFC').replace(/[\p{Cc}\p{Cf}\p{Cs}<>:"|?*]/gu, '_').replace(/^[. ]+|[. ]+$/g, '');
  const extension = safe.match(/\.[a-z\d]{1,12}$/i)?.[0] ?? '';
  let stem = extension ? safe.slice(0, -extension.length) : safe;
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(stem)) stem = `_${stem}`;
  const budget = maxFilenameBytes - Buffer.byteLength(extension);
  let bytes = 0;
  let filename = '';
  for (const character of stem) {
    bytes += Buffer.byteLength(character);
    if (bytes > budget) break;
    filename += character;
  }
  return `${filename.replace(/[. ]+$/g, '') || 'download'}${extension}`;
}

function removeDirectory(directory: string | undefined): void {
  if (!directory) return;
  try { rmSync(directory, { recursive: true, force: true, maxRetries: 2, retryDelay: 10 }); } catch {}
}

/** Main-process adapter. BrowserHost must authorize the tab and guest before each call. */
export class BrowserDownloads {
  private readonly tabs = new Map<string, TabDownloads>();
  private readonly records = new Map<string, ManagedDownload>();
  private root?: string;
  private disposed = false;

  constructor(private readonly session: Session) {
    session.on('will-download', this.willDownload);
  }

  /** Reserve one event from this guest until it is captured, the timeout elapses, or the invocation signal aborts. */
  arm(tabId: string, guest: WebContents, options?: unknown, signal?: AbortSignal): { id: string } {
    const { timeoutMs: armTimeout, url: matchUrl } = parseOptions(options, 15_000, true);
    let owner = this.authorize(tabId, guest);
    if (signal?.aborted) throw new BrowserHostError('download-aborted', 'Download arm was aborted');
    if (owner?.arm) throw new BrowserHostError('download-already-armed', 'This tab already has an armed download');
    if ([...this.records.values()].filter(download => !isTerminal(download.result)).length >= maxPending)
      throw new BrowserHostError('download-limit', 'Too many pending managed downloads');
    if (owner && owner.records.size >= maxRecordsPerTab) this.evict(owner.records);
    if (this.records.size >= maxRecords) this.evict(this.records);
    owner = this.tabs.get(tabId) ?? this.trackTab(tabId, guest);

    const id = `download:${randomUUID()}`;
    const download: ManagedDownload = { owner, result: { id, status: 'armed' }, matchUrl, waiters: new Set() };
    if (matchUrl) download.result.url = displayUrl(matchUrl);
    const expire = setTimeout(() => this.finish(download, { status: 'failed', error: 'arm-timeout' }), armTimeout);
    expire.unref();
    const abort = () => this.finish(download, { status: 'cancelled' });
    signal?.addEventListener('abort', abort, { once: true });
    download.stop = () => {
      clearTimeout(expire);
      signal?.removeEventListener('abort', abort);
      download.matchUrl = undefined;
      owner.arm = undefined;
    };
    owner.records.set(id, download);
    owner.arm = download;
    this.records.set(id, download);
    return { id };
  }

  /** Completed paths are valid until the record is evicted or the tab/adapter closes. */
  list(tabId: string, guest: WebContents): BrowserDownloadRecord[] {
    const owner = this.authorize(tabId, guest);
    return owner ? [...owner.records.values()].map(download => ({ ...download.result })) : [];
  }

  /** Timeout or invocation abort stops only this wait, not an already-started download. */
  async waitFor(tabId: string, guest: WebContents, id: string, options?: unknown, signal?: AbortSignal): Promise<BrowserDownloadResult> {
    const { timeoutMs: waitTimeout } = parseOptions(options, 30_000);
    const download = this.authorize(tabId, guest)?.records.get(id);
    if (!download) throw new BrowserHostError('download-not-found', 'Download is not retained for this tab');
    if (signal?.aborted) throw new BrowserHostError('download-aborted', 'Download wait was aborted');
    if (isTerminal(download.result)) return { ...download.result };
    if (download.waiters.size >= maxWaitersPerRecord)
      throw new BrowserHostError('download-limit', 'Too many waits for this download');
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(deadline);
        signal?.removeEventListener('abort', abort);
        download.waiters.delete(waiter);
      };
      const waiter: DownloadWaiter = {
        resolve: result => {
          if (signal?.aborted) { abort(); return; }
          cleanup();
          resolve({ ...result });
        },
        reject: error => { cleanup(); reject(error); },
      };
      const abort = () => waiter.reject(new BrowserHostError('download-aborted', 'Download wait was aborted'));
      const deadline = setTimeout(() => waiter.reject(new BrowserHostError('download-wait-timeout', 'Timed out waiting for the download')), waitTimeout);
      download.waiters.add(waiter);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }

  closeTab(tabId: string): void {
    const owner = this.tabs.get(tabId);
    if (!owner) return;
    const error = new BrowserHostError('tab-closed', 'The download tab was closed');
    for (const download of owner.records.values()) this.forget(download, error);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.session.removeListener('will-download', this.willDownload);
    const error = new BrowserHostError('downloads-disposed', 'Managed downloads were disposed');
    for (const download of this.records.values()) this.forget(download, error);
    removeDirectory(this.root);
    this.root = undefined;
  }

  private authorize(tabId: string, guest: WebContents): TabDownloads | undefined {
    if (this.disposed) throw new BrowserHostError('downloads-disposed', 'Managed downloads were disposed');
    const owner = this.tabs.get(tabId);
    if (guest.isDestroyed() || guest.session !== this.session || (owner ? owner.guest !== guest : this.ownerOf(guest)))
      throw new BrowserHostError('invalid-download-guest', 'Download guest does not belong to this tab and session');
    return owner;
  }

  private ownerOf(guest: WebContents): TabDownloads | undefined {
    return [...this.tabs.values()].find(owner => owner.guest === guest);
  }

  private trackTab(tabId: string, guest: WebContents): TabDownloads {
    const owner: TabDownloads = { tabId, guest, closed: () => this.closeTab(tabId), records: new Map() };
    this.tabs.set(tabId, owner);
    guest.once('destroyed', owner.closed);
    return owner;
  }

  private readonly willDownload = (event: Event, item: DownloadItem, guest: WebContents): void => {
    const download = this.ownerOf(guest)?.arm;
    if (!download) return;
    if (download.matchUrl) {
      const original = item.getURLChain()[0] ?? item.getURL();
      if (matchableUrl(original) !== download.matchUrl) return;
    }
    this.stop(download);
    if (event.defaultPrevented) { this.finish(download, { status: 'cancelled' }); return; }

    try {
      const filename = safeFilename(item.getFilename());
      download.result = { ...download.result, status: 'in-progress', filename, url: displayUrl(item.getURL()) };
      if (this.updateBytes(download, item)) {
        event.preventDefault();
        this.finish(download, { status: 'failed', error: 'size-limit' });
        return;
      }
      this.root ??= mkdtempSync(join(realpathSync(tmpdir()), 'vela-browser-downloads-'));
      download.directory = mkdtempSync(join(this.root, 'item-'));
      const path = join(download.directory, filename);
      item.setSavePath(path);

      const updated = () => {
        if (this.updateBytes(download, item)) this.finish(download, { status: 'failed', error: 'size-limit' }, true);
      };
      const done = (_event: Event, state: 'completed' | 'cancelled' | 'interrupted') => {
        const tooLarge = this.updateBytes(download, item);
        if (state === 'cancelled') this.finish(download, { status: 'cancelled' });
        else if (state !== 'completed') this.finish(download, { status: 'failed', error: 'interrupted' });
        else if (tooLarge) this.finish(download, { status: 'failed', error: 'size-limit' });
        else this.complete(download, path);
      };
      const deadline = setTimeout(() => this.finish(download, { status: 'failed', error: 'download-timeout' }, true), maxTimeoutMs);
      deadline.unref();
      download.stop = cancel => {
        clearTimeout(deadline);
        item.removeListener('updated', updated);
        item.removeListener('done', done);
        if (cancel) item.cancel();
      };
      item.on('updated', updated);
      item.once('done', done);
    } catch {
      event.preventDefault();
      this.finish(download, { status: 'failed', error: 'storage-error' });
    }
  };

  private updateBytes(download: ManagedDownload, item: DownloadItem): boolean {
    const received = item.getReceivedBytes();
    const total = item.getTotalBytes();
    download.result.receivedBytes = received;
    download.result.totalBytes = total;
    return received > maxBytes || total > maxBytes;
  }

  private complete(download: ManagedDownload, path: string): void {
    try {
      const stat = lstatSync(path);
      if (!stat.isFile()) this.finish(download, { status: 'failed', error: 'storage-error' });
      else if (stat.size > maxBytes) this.finish(download, { status: 'failed', error: 'size-limit' });
      else {
        download.result.receivedBytes = stat.size;
        this.finish(download, { status: 'completed', path });
      }
    } catch { this.finish(download, { status: 'failed', error: 'storage-error' }); }
  }

  private finish(download: ManagedDownload, outcome: DownloadOutcome, cancel = false): void {
    if (isTerminal(download.result)) return;
    this.stop(download, cancel);
    if (outcome.status !== 'completed') removeDirectory(download.directory);
    const result: BrowserDownloadResult = { ...download.result, ...outcome };
    download.result = result;
    for (const waiter of download.waiters) waiter.resolve(result);
  }

  private stop(download: ManagedDownload, cancel = false): void {
    const stop = download.stop;
    download.stop = undefined;
    try { stop?.(cancel); } catch {}
  }

  private evict(records: Map<string, ManagedDownload>): void {
    const oldest = [...records.values()].find(download => isTerminal(download.result));
    if (!oldest) throw new BrowserHostError('download-limit', 'No managed download record slots are available');
    this.forget(oldest, new BrowserHostError('download-not-found', 'Download record was evicted'));
  }

  private forget(download: ManagedDownload, error: BrowserHostError): void {
    for (const waiter of download.waiters) waiter.reject(error);
    this.stop(download, true);
    removeDirectory(download.directory);
    const { owner, result } = download;
    this.records.delete(result.id);
    owner.records.delete(result.id);
    if (!owner.records.size) {
      owner.guest.removeListener('destroyed', owner.closed);
      this.tabs.delete(owner.tabId);
    }
  }
}

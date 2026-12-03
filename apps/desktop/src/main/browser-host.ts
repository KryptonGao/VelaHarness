import { setTimeout as delay } from 'node:timers/promises';
import type { BrowserWindow, WebContents, Session } from 'electron';
import type { BrowserAgentAction, BrowserAnnotationImages, BrowserNativeBounds, BrowserUiCommand, BrowserViewportSize, BrowserWindowState } from '../../../../packages/shared/src/browser';
import type { AgentAnnotationListing, AgentAnnotationReview } from '../../../../packages/shared/src/browser-annotation';
import { isFaviconUrl, isUiBrowserUrl } from '../browser-policy';
import { BrowserAnnotations, type AnnotationBackend } from './browser-annotations';
import { BrowserDownloads } from './browser-downloads';
import { BrowserHostError, BrowserSessionRegistry, isClaimableManualTab, type BrowserRecord } from './browser-session-registry';

export interface BrowserInvocation {
  windowId: number; conversationId: string; agentId: string; turnId: string; invocationId: string; signal?: AbortSignal;
}
interface Automation extends Partial<AnnotationBackend> { call(method: string, args?: unknown[], frameId?: string, signal?: AbortSignal, onAction?: (action: BrowserAgentAction) => void): Promise<unknown>; dispose(): void }
interface WindowEntry {
  embedder: WebContents; conversationId: string | null; selected: Record<string, string>;
  viewport: {width: number; height: number}; focusRequest: BrowserWindowState['focusRequest']; nonce: number;
}
interface NativeSurface {
  openerTabId: string;
  openerGuestId: number;
  place: (bounds: BrowserNativeBounds | null, viewport?: BrowserViewportSize) => void;
  placement: BrowserNativeBounds | null;
  focused: boolean;
  viewportManaged?: boolean;
}
interface GuestEntry {
  guest: WebContents; windowId: number; tabId: string | null; native?: NativeSurface; popup?: BrowserWindow; dispose?: () => void; automation?: Automation;
}
const maxNativeTabsPerWindow = 8;
const maxPlacementDip = 16384;
/** Shared guest ownership, UI state and revocable invocation capabilities. */
export class BrowserHost {
  readonly registry = new BrowserSessionRegistry();
  private readonly windows = new Map<number, WindowEntry>();
  private readonly guests = new Map<number, GuestEntry>();
  private readonly liveNativeChildren = new Map<WebContents, number>();
  private readonly tabSignals = new Map<string, AbortController>();
  private readonly resizing = new WeakSet<BrowserRecord>();
  private readonly navigationEpoch = new Map<string, number>();
  private readonly invocations = new Map<string, { context: BrowserInvocation; abort: AbortController }>();
  private readonly listeners = new Set<(windowId: number, state: BrowserWindowState) => void>();
  private readonly cursors = new Map<string, { invocationId: string; timer: ReturnType<typeof setTimeout> }>();
  private cursorSequence = 0;
  private downloads?: BrowserDownloads;
  private readonly annotations = new BrowserAnnotations({
    backend: tab => {
      const entry = tab.guestId === null ? undefined : this.guests.get(tab.guestId);
      if (!entry || entry.guest.isDestroyed()) return null;
      entry.automation ??= this.automationFactory(entry.guest);
      return entry.automation.annotationStart ? entry.automation as AnnotationBackend : null;
    },
    publish: tab => this.publish(tab.windowId),
    operating: conversationId => conversationId !== null && [...this.invocations.values()].some(i => i.context.conversationId === conversationId),
  });
  constructor(private readonly automationFactory: (guest: WebContents) => Automation, private readonly browserSession: Session) {}
  subscribe(listener: (windowId: number, state: BrowserWindowState) => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  registerWindow(windowId: number, embedder: WebContents): void {
    if (this.windows.has(windowId)) throw new BrowserHostError('duplicate-window', 'Window already registered');
    this.windows.set(windowId, { embedder, conversationId: null, selected: {}, viewport: {width: 1024,height: 768}, focusRequest: null, nonce: 0 });
    embedder.once('destroyed', () => this.closeWindow(windowId));
    embedder.on('render-process-gone', () => {
      for (const tab of this.registry.list(windowId)) this.closeTab(tab);
      for (const entry of this.invocations.values()) if (entry.context.windowId === windowId) entry.abort.abort();
    });
  }
  registerGuest(windowId: number, guest: WebContents): void {
    const win = this.window(windowId);
    if (guest.isDestroyed() || guest.hostWebContents !== win.embedder || guest.session !== this.browserSession)
      throw new BrowserHostError('invalid-guest', 'Guest embedder or partition is invalid');
    if (this.guests.has(guest.id) || this.liveNativeChildren.has(guest)) throw new BrowserHostError('duplicate-guest', 'Guest already registered');
    this.trackGuest({ guest, windowId, tabId: null });
  }
  canOpenChildTab(opener: WebContents): boolean {
    const source = this.boundPageSource(opener);
    return !!source && this.hasNativeCapacity(source.windowId);
  }
  adoptChildTab(opener: WebContents, child: WebContents, foreground: boolean, place: NativeSurface['place']): void {
    const source = this.boundPageSource(opener);
    if (!source) throw new BrowserHostError('invalid-opener', 'The browser opener is not bound to a live tab');
    if (!this.hasNativeCapacity(source.windowId)) throw new BrowserHostError('native-tab-limit', 'Too many browser-created tabs in this window');
    if (child.isDestroyed() || child.session !== this.browserSession || this.guests.has(child.id) || this.liveNativeChildren.has(child) ||
      [...this.windows.values()].some(win => win.embedder === child)) {
      throw new BrowserHostError('invalid-child', 'The browser child is already owned or has an invalid partition');
    }
    const win = this.window(source.windowId);
    let panelOpener = source;
    while (panelOpener.popupOpenerId !== undefined) {
      const origin = this.registry.list(source.windowId).find(tab => tab.id === panelOpener.popupOpenerId);
      if (!origin || origin.guestId === null) throw new BrowserHostError('invalid-opener', 'The browser opener is no longer bound to a live tab');
      panelOpener = origin;
    }
    place(null);
    const tab = this.registry.create(source.windowId, source.conversationId, undefined, undefined, win.viewport);
    tab.nativeView = true;
    const placeChild: NativeSurface['place'] = (bounds, hiddenSize) => place(bounds, tab.viewportOverride ?? hiddenSize);
    this.tabSignals.set(tab.id, new AbortController());
    this.liveNativeChildren.set(child, tab.windowId);
    const entry: GuestEntry = {
      guest: child, windowId: tab.windowId, tabId: null,
      native: { openerTabId: panelOpener.id, openerGuestId: panelOpener.guestId!, place: placeChild, placement: null, focused: false },
    };
    this.trackGuest(entry);
    this.bindGuest(tab, entry);
    if (foreground && win.conversationId === tab.conversationId) this.selectAndRequestFocus(win, tab);
    this.publish(tab.windowId);
  }
  adoptPopup(opener: WebContents, popup: BrowserWindow): void {
    const source = this.boundPageSource(opener);
    if (!source) return;
    if (popup.isDestroyed()) throw new BrowserHostError('invalid-popup', 'Popup has already been closed');
    const guest = popup.webContents;
    if (guest.isDestroyed() || guest === opener || guest.session !== this.browserSession || this.guests.has(guest.id) ||
      this.liveNativeChildren.has(guest) || [...this.windows.values()].some(win => win.embedder === guest)) {
      throw new BrowserHostError('invalid-popup', 'Popup is already owned or has an invalid partition');
    }
    const tab = this.registry.create(source.windowId, source.conversationId);
    tab.popupOpenerId = source.id;
    this.tabSignals.set(tab.id, new AbortController());
    const entry: GuestEntry = { guest, windowId: tab.windowId, tabId: null, popup };
    this.trackGuest(entry);
    this.bindGuest(tab, entry);
  }
  state(windowId: number): BrowserWindowState {
    const win = this.window(windowId);
    return { tabs: this.registry.list(windowId).filter(tab => tab.popupOpenerId === undefined)
      .map(({windowId: _w, guestId, generation: _n, popupOpenerId: _popup, ...tab}) => {
        const annotation = this.annotations.state(tab.id);
        if (tab.viewportOverride && guestId !== null) {
          const guest = this.guests.get(guestId)?.guest;
          if (guest && !guest.isDestroyed()) tab.viewportZoomRatio = guest.getZoomFactor() / win.embedder.getZoomFactor();
        }
        return annotation ? {...tab, annotation} : {...tab};
      }),
      selected: {...win.selected}, activeConversationId: win.conversationId, focusRequest: win.focusRequest,
      operating: [...new Set([...this.invocations.values()].filter(i => i.context.windowId === windowId).map(i => i.context.conversationId))] };
  }
  resolveWindow(conversationId: string): number {
    const current = [...this.windows].find(([,w]) => w.conversationId === conversationId);
    if (current) return current[0];
    const tab = [...this.windows.keys()].find(id => this.registry.list(id, conversationId).length > 0);
    if (tab !== undefined) return tab;
    if (this.windows.size === 1) return this.windows.keys().next().value!;
    throw new BrowserHostError('window-unavailable', 'No window is associated with this conversation');
  }
  assertUiSender(windowId: number, sender: WebContents, mainFrame: boolean): void {
    if (!mainFrame || sender !== this.window(windowId).embedder)
      throw new BrowserHostError('invalid-sender', 'Browser IPC requires the local window main frame');
  }
  async command(windowId: number, sender: WebContents, mainFrame: boolean, input: BrowserUiCommand): Promise<BrowserWindowState> {
    this.assertUiSender(windowId, sender, mainFrame);
    const win = this.window(windowId);
    if (!input || typeof input !== 'object' || typeof input.type !== 'string') throw new BrowserHostError('invalid-command', 'Invalid browser command');
    if (input.type === 'activate') {
      if (input.conversationId !== null && (typeof input.conversationId !== 'string' || !input.conversationId)) throw new BrowserHostError('invalid-conversation', 'Invalid conversation');
      if (win.conversationId !== input.conversationId) {
        win.conversationId = input.conversationId;
        for (const entry of this.guests.values()) {
          if (entry.windowId === windowId && entry.native?.placement) this.setNativePlacement(entry.native, null);
        }
        this.annotations.stopWhere(this.registry.list(windowId), () => true);
      }
    } else if (input.type === 'place-native') {
      await this.placeNative(windowId, win, input);
      return this.state(windowId);
    } else if (input.type === 'open') {
      this.open(windowId, win.conversationId, input.url ?? 'about:blank', input.id);
    } else if (input.type !== 'state') {
      const owner = input.type === 'bind' || input.type === 'viewport' ? this.registry.list(windowId).find(t => t.id === input.tabId)?.conversationId ?? null : win.conversationId;
      const tab = this.getTab(input.tabId, windowId, owner);
      if (input.type === 'bind') this.bind(tab, input.guestId);
      else if (input.type === 'viewport') {
        if (![input.width,input.height].every(v => Number.isFinite(v) && v > 0 && v <= 16384)) throw new BrowserHostError('invalid-viewport', 'Invalid viewport size');
        tab.width = Math.round(input.width); tab.height = Math.round(input.height);
        win.viewport = {width: tab.width,height: tab.height};
      } else if (input.type === 'select') {
        win.selected[win.conversationId ?? ''] = tab.id;
        this.annotations.stopWhere(this.registry.list(windowId), other => other.id !== tab.id);
      } else if (input.type === 'close') this.closeTab(tab);
      else if (isAnnotationCommand(input)) await this.annotations.command(tab, input);
      else {
        // A failed page load is already shown on the tab; only the Agent path needs the rejection.
        try { await this.navigation(tab, input.type, input.type === 'goto' ? input.url : undefined); }
        catch (error) { if (tab.error?.code !== 'load-failed') throw error; }
      }
    }
    this.publish(windowId); return this.state(windowId);
  }
  beginInvocation(context: BrowserInvocation): (reason?: 'complete' | 'cancel') => void {
    this.window(context.windowId);
    if (this.invocations.has(context.invocationId)) throw new BrowserHostError('duplicate-invocation', 'Invocation already active');
    // The Agent and a person must not compete for page input.
    this.annotations.stopWhere(this.registry.list(context.windowId, context.conversationId), () => true);
    const entry = {context,abort: new AbortController()}; this.invocations.set(context.invocationId, entry);
    const revoke = (reason?: 'complete' | 'cancel') => {
      entry.abort.abort(); this.invocations.delete(context.invocationId);
      if (reason === 'cancel' || context.signal?.aborted) for (const tab of this.registry.list(context.windowId)) {
        if (this.cursors.get(tab.id)?.invocationId === context.invocationId) this.settleCursor(tab);
      }
      if (this.windows.has(context.windowId)) this.publish(context.windowId);
    };
    const abort = () => revoke('cancel');
    context.signal?.addEventListener('abort', abort, {once:true});
    if (context.signal?.aborted) revoke(); else this.publish(context.windowId);
    return reason => { context.signal?.removeEventListener('abort',abort); revoke(reason); };
  }
  async invoke(context: BrowserInvocation, method: string, tabId?: string, args: unknown[] = [], frameId?: string): Promise<unknown> {
    const entry = this.invocations.get(context.invocationId);
    if (!entry || entry.context !== context || entry.abort.signal.aborted) throw new BrowserHostError('invocation-ended', 'This browser invocation is no longer active');
    const win = this.window(context.windowId);
    const guard = () => { if (entry.abort.signal.aborted || !this.invocations.has(context.invocationId)) throw new BrowserHostError('invocation-ended', 'Browser invocation stopped'); };
    const execute = async () => {
      guard();
      if (method === 'tabs.list') return this.registry.list(context.windowId)
        .filter(tab => tab.conversationId === context.conversationId || isClaimableManualTab(tab))
        .map(({ id, url, title, popupOpenerId }) => popupOpenerId === undefined ? { id, url, title }
          : { id, url, title, kind: 'popup', openerTabId: popupOpenerId });
      if (method === 'tabs.open') {
        const tab = this.open(context.windowId,context.conversationId,String(args[0] ?? 'about:blank'));
        this.focus(context,tab); return {id:tab.id};
      }
      if (method === 'tabs.selected') {
        const fallback = win.selected[''];
        const id = win.selected[context.conversationId] ??
          (this.registry.list(context.windowId).some(tab => tab.id === fallback && tab.nativeView) ? undefined : fallback);
        if (!id) return null;
        const selected = this.getTab(id, context.windowId, context.conversationId);
        win.selected[context.conversationId]=selected.id;
        this.publish(context.windowId);
        return {id:selected.id};
      }
      const tab = this.getTab(tabId ?? String(args[0] ?? ''), context.windowId, context.conversationId, true);
      const isPopup = tab.popupOpenerId !== undefined;
      if (method === 'tabs.get') { this.publish(context.windowId); return {id:tab.id}; }
      if (method === 'tabs.select') {
        if (isPopup) throw new BrowserHostError('not-panel-tab', 'Popup windows cannot be selected in the Browser Panel');
        win.selected[context.conversationId] = tab.id; this.focus(context,tab); return {id:tab.id};
      }
      if (method === 'tabs.close') { this.closeTab(tab); return; }
      if (method === 'url') return tab.url;
      if (method === 'title') return tab.title;
      const resizing = method === 'viewport.set' || method === 'viewport.reset';
      if (isPopup && resizing) throw new BrowserHostError('not-panel-tab', 'Viewport overrides are only available for Browser Panel tabs');
      const viewport = resizing ? parseViewport(method, args, frameId) : undefined;
      const guest = await this.waitGuest(tab,entry.abort.signal);
      guard(); const generation = tab.generation;
      const closeSignal = this.tabSignals.get(tab.id)?.signal;
      if (!closeSignal || guest.guest.isDestroyed()) throw new BrowserHostError('tab-closed', 'Page closed');
      if (['goto','back','forward','reload'].includes(method)) {
        const navigating = this.navigation(tab,method, args[0] as string);
        return isPopup ? this.cancellable(navigating,closeSignal,'tab-closed') : navigating;
      }
      if (method === 'downloads.list' || method === 'downloads.arm' || method === 'downloads.waitFor') {
        const maxArgs = method === 'downloads.list' ? 0 : method === 'downloads.arm' ? 1 : 2;
        if (frameId !== undefined || args.length > maxArgs || (method === 'downloads.waitFor' && typeof args[0] !== 'string')) throw new BrowserHostError('INVALID_ARGUMENT', `Invalid tab or arguments for ${method}`);
        const downloads = this.downloads ??= new BrowserDownloads(this.browserSession);
        if (method === 'downloads.list') return downloads.list(tab.id, guest.guest);
        if (method === 'downloads.arm') return downloads.arm(tab.id, guest.guest, args[0], entry.abort.signal);
        return downloads.waitFor(tab.id, guest.guest, args[0] as string, args[1], entry.abort.signal);
      }
      if (!resizing && !['snapshot','click','dblclick','hover','mouse.click','mouse.dblclick','mouse.move','mouse.wheel','mouse.drag','fill','type','press','selectOption','check','uncheck','state','waitFor','scroll','screenshot','evaluate','console','network','query','frame',
        'dialogs.current','dialogs.waitFor','dialogs.accept','dialogs.dismiss','dialogs.armPrompt','dialogs.finishPrompt','diagnostics.layout','performance.trace'].includes(method)) throw new BrowserHostError('unsupported-method', 'Unsupported Browser Client method');
      guest.automation ??= this.automationFactory(guest.guest);
      let result: unknown;
      try {
        if (!resizing && guest.native?.viewportManaged) await this.syncNativeMetrics(tab, guest, entry.abort.signal);
        const operation = resizing
          ? this.resizeViewport(tab, guest, viewport, AbortSignal.any([entry.abort.signal, closeSignal]))
          : guest.automation.call(method,args,frameId,entry.abort.signal, isPopup ? undefined : action => {
            // Adapter callbacks are scoped to this capability and page generation.
            if (entry.abort.signal.aborted || closeSignal.aborted || generation !== tab.generation) return;
            if (!['click','dblclick','hover','mouse.click','mouse.dblclick','mouse.move','mouse.wheel','mouse.drag','fill','type','press','selectOption','check','uncheck','scroll'].includes(method)) return;
            this.showCursor(tab, context.invocationId, action);
          });
        result = await this.cancellable(operation,closeSignal,'tab-closed');
      } catch (error) {
        if (this.cursors.get(tab.id)?.invocationId === context.invocationId) { this.settleCursor(tab); this.publish(tab.windowId); }
        if (['CDP_DETACHED','CDP_INIT_FAILED','CDP_ALREADY_ATTACHED','RENDERER_CRASHED'].includes((error as {code?:string})?.code ?? '')) {
          guest.automation?.dispose(); guest.automation=undefined; tab.generation++;
        }
        throw error;
      }
      guard();
      if (this.registry.list(context.windowId).find(t=>t.id===tab.id) !== tab || guest.guest.isDestroyed()) throw new BrowserHostError('tab-closed','Page was closed during the operation');
      if (!resizing && generation !== tab.generation && !['click','dblclick','hover','mouse.click','mouse.dblclick','mouse.move','mouse.wheel','mouse.drag','check','uncheck','waitFor','press','snapshot','dialogs.waitFor','dialogs.accept','dialogs.dismiss'].includes(method)) throw new BrowserHostError('page-changed','Page navigated during the operation');
      return result;
    };
    return this.cancellable(execute(),entry.abort.signal);
  }
  /**
   * Sent annotations of the invoking conversation, for the Agent's annotation tools. Bound to a revocable
   * invocation like any other Agent browser access: it stops the person from annotating meanwhile and ends with the call.
   */
  async agentAnnotations(context: BrowserInvocation, request:
    | { type: 'list'; ref?: string; screenshot?: boolean }
    | { type: 'resolve'; ref: string; summary?: string; settleMs?: number }): Promise<AgentAnnotationListing | AgentAnnotationReview> {
    const end = this.beginInvocation(context);
    try {
      const tabs = this.registry.list(context.windowId, context.conversationId);
      if (request.type === 'list') {
        const merged: AgentAnnotationListing = { records: [], images: {} };
        for (const tab of tabs) {
          const part = await this.annotations.list(tab, { ref: request.ref, screenshot: request.screenshot, signal: context.signal });
          merged.records.push(...part.records); Object.assign(merged.images, part.images);
        }
        if (request.ref && merged.records.length > 1) throw new BrowserHostError('annotation-ambiguous', 'The ref matches several annotations; use more characters');
        return merged;
      }
      const owners = tabs.filter(tab => this.annotations.hasDelivered(tab, request.ref));
      if (!owners.length) throw new BrowserHostError('annotation-not-found', 'No sent annotation of this conversation matches this ref');
      if (owners.length > 1) throw new BrowserHostError('annotation-ambiguous', 'The ref matches several annotations; use more characters');
      return await this.annotations.review(owners[0]!, request.ref, { summary: request.summary, settleMs: request.settleMs, signal: context.signal });
    } finally { end('complete'); }
  }
  /** Element crops for annotations of a tab the caller's window currently owns. */
  async annotationImages(windowId: number, sender: WebContents, mainFrame: boolean, tabId: string, annotationIds: string[]): Promise<BrowserAnnotationImages> {
    this.assertUiSender(windowId, sender, mainFrame);
    const win = this.window(windowId);
    if (typeof tabId !== 'string' || !Array.isArray(annotationIds) || annotationIds.length > 50 || !annotationIds.every(id => typeof id === 'string' && id.length <= 100))
      throw new BrowserHostError('invalid-command', 'Invalid annotation image request');
    const tab = this.getTab(tabId, windowId, win.conversationId);
    return this.annotations.images(tab, annotationIds);
  }
  closeWindow(windowId: number): void {
    this.windows.delete(windowId);
    for (const entry of this.invocations.values()) if (entry.context.windowId===windowId) { entry.abort.abort(); this.invocations.delete(entry.context.invocationId); }
    for (const tab of this.registry.list(windowId)) this.closeTab(tab);
    for (const [id,entry] of this.guests) if (entry.windowId === windowId) this.releaseGuest(id, entry);
  }
  dispose(): void { for(const id of [...this.windows.keys()]) this.closeWindow(id); this.listeners.clear(); this.annotations.dispose(); this.downloads?.dispose(); }
  private boundPageSource(opener: WebContents): BrowserRecord | undefined {
    if (opener.isDestroyed()) return;
    const entry = this.guests.get(opener.id);
    if (!entry || entry.guest !== opener || entry.tabId === null) return;
    const win = this.windows.get(entry.windowId);
    if (!win || win.embedder.isDestroyed()) return;
    return this.registry.list(entry.windowId).find(tab => tab.id === entry.tabId && tab.guestId === opener.id);
  }
  private hasNativeCapacity(windowId: number): boolean {
    let count = 0;
    for (const [child, owner] of this.liveNativeChildren) {
      if (owner === windowId && !child.isDestroyed() && ++count >= maxNativeTabsPerWindow) return false;
    }
    return true;
  }
  private trackGuest(entry: GuestEntry): void {
    const id = entry.guest.id;
    this.guests.set(id, entry);
    entry.guest.once('destroyed', () => {
      if (entry.native) this.liveNativeChildren.delete(entry.guest);
      if (this.guests.get(id) !== entry) return;
      const tab = this.registry.list(entry.windowId).find(tab => tab.id === entry.tabId);
      if (tab) this.closeTab(tab);
      else this.releaseGuest(id, entry);
    });
  }
  private releaseGuest(id: number, entry: GuestEntry): void {
    this.guests.delete(id);
    entry.dispose?.();
    entry.automation?.dispose();
    if (entry.native) {
      try { entry.native.place(null); }
      catch {}
      if (!entry.guest.isDestroyed()) entry.guest.close();
    }
    if (entry.popup && !entry.guest.isDestroyed() && !entry.popup.isDestroyed()) entry.popup.destroy();
  }
  private getTab(tabId: string, windowId: number, conversationId: string | null, includePopups = false): BrowserRecord {
    const tab = this.registry.get(tabId, windowId, conversationId, true);
    if (!includePopups && tab.popupOpenerId !== undefined) throw new BrowserHostError('not-panel-tab', 'Popup windows are not Browser Panel tabs');
    return tab;
  }
  private async placeNative(windowId: number, win: WindowEntry, { tabId, bounds }: Extract<BrowserUiCommand, { type: 'place-native' }>): Promise<void> {
    const tab = this.registry.list(windowId).find(tab => tab.id === tabId);
    if (!tab && bounds === null) return;
    if (!tab?.nativeView) throw new BrowserHostError('invalid-native-tab', 'Tab is not a native view owned by this window');
    if (tab.conversationId !== win.conversationId || tab.guestId === null) return;
    const entry = this.guests.get(tab.guestId);
    if (!entry?.native || entry.guest.isDestroyed()) return;
    const placement = bounds === null ? null : coerceNativeBounds(bounds);
    if (placement) { tab.width = placement.width; tab.height = placement.height; }
    this.setNativePlacement(entry.native, placement);
    if (entry.native.viewportManaged && placement && !tab.viewportOverride) await this.syncNativeMetrics(tab, entry);
  }
  private setNativePlacement(native: NativeSurface, bounds: BrowserNativeBounds | null): void {
    if (sameBounds(native.placement, bounds)) return;
    native.placement = bounds;
    if (!bounds) native.focused = false;
    native.place(bounds);
  }
  private panelViewport(tab: BrowserRecord, guest: WebContents): BrowserViewportSize {
    const zoom = this.windows.get(tab.windowId)?.embedder.getZoomFactor() ?? 1;
    const ratio = zoom / guest.getZoomFactor();
    return { width: Math.round(tab.width * ratio), height: Math.round(tab.height * ratio) };
  }
  private async syncNativeMetrics(tab: BrowserRecord, entry: GuestEntry, signal?: AbortSignal): Promise<void> {
    if (!entry.native || !entry.automation) return;
    const size = tab.viewportOverride ?? (entry.native.placement ? null : this.panelViewport(tab, entry.guest));
    await entry.automation.call('viewport.native', [size], undefined, signal);
    if (!size && !tab.viewportOverride && entry.native.placement) entry.native.viewportManaged = false;
  }
  private async resizeViewport(tab: BrowserRecord, entry: GuestEntry, viewport: BrowserViewportSize | undefined, signal: AbortSignal): Promise<void> {
    if (this.resizing.has(tab)) throw new BrowserHostError('VIEWPORT_BUSY', 'Another viewport change is in progress for this tab');
    const previous = tab.viewportOverride;
    if (!previous && !viewport) return;
    const apply = (size: BrowserViewportSize | undefined) => {
      tab.viewportOverride = size;
      if (entry.native) {
        entry.native.viewportManaged = true;
        const bounds = entry.native.placement;
        entry.native.place(bounds, !bounds && !size ? this.panelViewport(tab, entry.guest) : undefined);
      }
      this.clearCursor(tab);
      this.publish(tab.windowId);
    };
    this.resizing.add(tab);
    try {
      apply(viewport);
      if (entry.native) await this.syncNativeMetrics(tab, entry, signal);
      const deadline = Date.now() + 5000;
      for (;;) {
        signal.throwIfAborted();
        const actual = await entry.automation!.call('viewport.size', [], undefined, signal) as BrowserViewportSize;
        const expected = viewport ?? this.panelViewport(tab, entry.guest);
        const tolerance = viewport ? 0 : 1;
        if (Math.abs(actual.width - expected.width) <= tolerance && Math.abs(actual.height - expected.height) <= tolerance) return;
        if (Date.now() >= deadline) throw new BrowserHostError('ACTION_TIMEOUT', `Viewport is ${actual.width}×${actual.height}; expected ${expected.width}×${expected.height}`);
        await delay(25, undefined, { signal });
      }
    } catch (error) {
      if (this.tabSignals.has(tab.id) && !entry.guest.isDestroyed()) {
        apply(previous);
        if (entry.native) await this.syncNativeMetrics(tab, entry).catch(() => {});
      }
      throw error;
    } finally { this.resizing.delete(tab); }
  }
  private selectAndRequestFocus(win: WindowEntry, tab: BrowserRecord): void {
    win.selected[tab.conversationId ?? ''] = tab.id;
    win.focusRequest = { tabId: tab.id, nonce: ++win.nonce };
    this.annotations.stopWhere(this.registry.list(tab.windowId), other => other !== tab);
  }
  private window(id: number): WindowEntry { const w=this.windows.get(id); if(!w) throw new BrowserHostError('window-closed','Browser window closed'); return w; }
  private publish(id: number): void { if(this.windows.has(id)) for(const listener of this.listeners) listener(id,this.state(id)); }
  private clearCursor(tab: BrowserRecord): void {
    clearTimeout(this.cursors.get(tab.id)?.timer); this.cursors.delete(tab.id); tab.agentCursor = null;
  }
  private settleCursor(tab: BrowserRecord): void {
    clearTimeout(this.cursors.get(tab.id)?.timer); this.cursors.delete(tab.id);
    if (tab.agentCursor) tab.agentCursor = { ...tab.agentCursor, active: false };
  }
  private showCursor(tab: BrowserRecord, invocationId: string, action: BrowserAgentAction): void {
    if (![action.x,action.y,action.viewportWidth,action.viewportHeight].every(Number.isFinite) || action.viewportWidth <= 0 || action.viewportHeight <= 0) return;
    if (!['click','type','press','select','scroll','hover','drag','wheel'].includes(action.kind)) return;
    this.clearCursor(tab);
    tab.agentCursor = { ...action, sequence: ++this.cursorSequence, active: true };
    // Only the activity hint expires. The same pointer remains available for the next move.
    const timer = setTimeout(() => { this.settleCursor(tab); this.publish(tab.windowId); }, 1200);
    timer.unref(); this.cursors.set(tab.id, { invocationId, timer }); this.publish(tab.windowId);
  }
  private open(windowId: number, conversationId: string|null,url: string,id?:string): BrowserRecord {
    if(typeof url!=='string'||!isUiBrowserUrl(url)) throw new BrowserHostError('invalid-address','Only HTTP(S) URLs are accepted');
    const win=this.window(windowId); const tab=this.registry.create(windowId,conversationId,id,url,win.viewport);
    // Manual browsing has no Agent pointer; trusted input actions create it on demand.
    this.tabSignals.set(tab.id,new AbortController());
    win.selected[conversationId??'']=tab.id; this.publish(windowId); return tab;
  }
  private focus(context: BrowserInvocation,tab: BrowserRecord):void {
    const win=this.window(context.windowId);
    if(win.conversationId===context.conversationId) win.focusRequest={tabId:tab.id,nonce:++win.nonce};
    this.publish(context.windowId);
  }
  private bind(tab: BrowserRecord, guestId: number): void {
    const entry=this.guests.get(guestId);
    if(!entry||entry.windowId!==tab.windowId||entry.guest.isDestroyed()) throw new BrowserHostError('invalid-guest','Guest is not registered to this window');
    if (tab.nativeView || entry.native || entry.popup) throw new BrowserHostError('invalid-guest', 'Native tabs are bound by the host');
    if(tab.guestId!==null||entry.tabId!==null) {
      if(tab.guestId===guestId&&entry.tabId===tab.id) return;
      throw new BrowserHostError('duplicate-binding','Page is already bound');
    }
    const pendingUrl = tab.url;
    this.bindGuest(tab, entry);
    this.publish(tab.windowId);
    if(pendingUrl!=='about:blank'&&entry.guest.getURL()!==pendingUrl)void this.navigation(tab,'goto',pendingUrl).catch(()=>undefined);
  }
  private bindGuest(tab: BrowserRecord, entry: GuestEntry): void {
    const guest=entry.guest;
    entry.tabId=tab.id; tab.guestId=guest.id;
    const readState=()=>{
      tab.url=guest.getURL()||tab.url;tab.title=guest.getTitle();tab.loading=guest.isLoading();
      tab.canGoBack=guest.navigationHistory.canGoBack();tab.canGoForward=guest.navigationHistory.canGoForward();
    };
    const sync=()=>{if(!guest.isDestroyed()){readState();this.publish(tab.windowId);}};
    const navigate=()=>{tab.generation++;tab.error=null;tab.favicon=undefined;this.settleCursor(tab);this.annotations.navigated(tab);sync();};
    const icon=(_event:unknown,favicons:string[])=>{const next=favicons.find(isFaviconUrl);if(next!==tab.favicon){tab.favicon=next;this.publish(tab.windowId);}};
    const ready=()=>{tab.ready=true;sync();};
    const failed=(_event:unknown,code:number,description:string,failedUrl:string,isMainFrame:boolean)=>{if(isMainFrame&&code!==-3){tab.error={code:'load-failed',detail:description,url:failedUrl||tab.url};sync();}};
    const gone=()=>{tab.generation++;tab.ready=false;tab.error={code:'renderer-gone'};this.settleCursor(tab);this.annotations.crashed(tab);entry.automation?.dispose();entry.automation=undefined;this.publish(tab.windowId);};
    // Esc leaves annotation mode even while the page has keyboard focus.
    const escape=(event:{preventDefault():void},input:{type:string;key:string})=>{
      if(input.type!=='keyDown'||input.key!=='Escape'||!this.annotations.state(tab.id)?.mode)return;
      event.preventDefault();void this.annotations.stop(tab);
    };
    const listeners: [string,(...args:any[])=>void][]=[['dom-ready',ready],['did-start-loading',sync],['did-stop-loading',sync],['did-navigate',navigate],['did-navigate-in-page',sync],['page-title-updated',sync],['page-favicon-updated',icon],['did-fail-load',failed],['render-process-gone',gone]];
    const native = entry.native;
    if (native) {
      listeners.push(['focus', () => {
        const win = this.windows.get(tab.windowId);
        if (!native.placement || native.focused || !win || win.conversationId !== tab.conversationId || guest.isDestroyed()) return;
        native.focused = true;
        this.selectAndRequestFocus(win, tab);
        this.publish(tab.windowId);
      }], ['blur', () => { native.focused = false; }]);
    }
    for(const [event,fn] of listeners)guest.on(event as any,fn);
    guest.on('before-input-event' as any,escape as any);
    entry.dispose=()=>{for(const [event,fn] of listeners)guest.removeListener(event as any,fn);guest.removeListener('before-input-event' as any,escape as any);};
    tab.ready=true;
    readState();
  }
  private async navigation(tab: BrowserRecord,method:string,url?:string):Promise<void>{
    if(method==='goto'&&(typeof url!=='string'||!isUiBrowserUrl(url)))throw new BrowserHostError('invalid-address','Only HTTP(S) URLs are accepted');
    const entry=tab.guestId===null?null:this.guests.get(tab.guestId);
    if(!entry){if(method==='goto'){tab.url=url!;this.publish(tab.windowId);return;}throw new BrowserHostError('page-not-ready','Page not yet attached');}
    const guest=entry.guest;if(guest.isDestroyed())throw new BrowserHostError('tab-closed','Page closed');
    const epoch = (this.navigationEpoch.get(tab.id) ?? 0) + 1;
    this.settleCursor(tab); this.publish(tab.windowId);
    this.navigationEpoch.set(tab.id,epoch);
    tab.error=null;
    try{
      if(method==='goto')await guest.loadURL(url!);
      else if(method==='back')guest.navigationHistory.goBack();
      else if(method==='forward')guest.navigationHistory.goForward();
      else if(method==='reload')guest.reload();
      else if(method==='stop')guest.stop();
      else throw new BrowserHostError('invalid-command','Unsupported navigation command');
    }catch(error){
      if(this.navigationEpoch.get(tab.id)!==epoch || (error as {code?:string})?.code==='ERR_ABORTED') return;
      if(!this.registry.list(tab.windowId).includes(tab)) throw new BrowserHostError('tab-closed','Browser tab closed');
      if((tab.error as BrowserRecord['error'])?.code!=='load-failed')tab.error={code:'load-failed',detail:String(error),url:method==='goto'?url:tab.url};this.publish(tab.windowId);throw error;
    }
  }
  private closeTab(tab:BrowserRecord):void{
    if (!this.registry.removeRecord(tab)) return;
    const conversationKey = tab.conversationId ?? '';
    const wasSelected = this.windows.get(tab.windowId)?.selected[conversationKey] === tab.id;
    this.clearCursor(tab);
    this.annotations.close(tab);
    this.downloads?.closeTab(tab.id);
    tab.generation++;this.tabSignals.get(tab.id)?.abort();this.tabSignals.delete(tab.id);this.navigationEpoch.delete(tab.id);
    for (const child of this.registry.list(tab.windowId)) if (child.popupOpenerId === tab.id) this.closeTab(child);
    const guest=tab.guestId===null?null:this.guests.get(tab.guestId);
    if (guest && tab.guestId !== null) {
      this.releaseGuest(tab.guestId, guest);
      if (!guest.native && !guest.popup && !guest.guest.isDestroyed()) guest.guest.close();
    }
    const win = this.windows.get(tab.windowId);
    if (win) {
      for (const [key,id] of Object.entries(win.selected)) if (id === tab.id) delete win.selected[key];
      if (tab.nativeView && win.focusRequest?.tabId === tab.id) win.focusRequest = null;
      const native = guest?.native;
      if (wasSelected && native) {
        const opener = this.registry.list(tab.windowId, tab.conversationId).find(candidate =>
          candidate.id === native.openerTabId && candidate.guestId === native.openerGuestId);
        const boundOpener = this.guests.get(native.openerGuestId);
        if (opener && boundOpener?.tabId === opener.id && !boundOpener.guest.isDestroyed()) {
          if (win.conversationId === tab.conversationId) this.selectAndRequestFocus(win, opener);
          else win.selected[conversationKey] = opener.id;
        }
      }
      this.publish(tab.windowId);
    }
  }
  private async waitGuest(tab:BrowserRecord,signal:AbortSignal):Promise<GuestEntry>{
    const start=Date.now();
    while(Date.now()-start<15000){
      if(signal.aborted)throw new BrowserHostError('invocation-ended','Invocation stopped');
      if(!this.registry.list(tab.windowId).includes(tab))throw new BrowserHostError('tab-closed','Tab closed');
      const guest=tab.guestId===null?null:this.guests.get(tab.guestId);if(guest&&tab.ready)return guest;
      await this.cancellable(new Promise(resolve=>setTimeout(resolve,25)),signal);
    }throw new BrowserHostError('page-not-ready','Browser Panel did not attach the page in time');
  }
  private cancellable<T>(promise:Promise<T>,signal:AbortSignal,code='invocation-ended'):Promise<T>{
    return new Promise((resolve,reject)=>{
      const abort=()=>reject(new BrowserHostError(code,code==='tab-closed'?'Browser tab closed':'Browser invocation stopped'));
      if(signal.aborted){abort();return;}
      signal.addEventListener('abort',abort,{once:true});
      promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));
    });
  }
}

function parseViewport(method: string, args: unknown[], frameId?: string): BrowserViewportSize | undefined {
  if (frameId !== undefined) throw new BrowserHostError('INVALID_ARGUMENT', 'Viewport changes apply only to a top-level tab');
  if (method === 'viewport.reset') {
    if (args.length) throw new BrowserHostError('INVALID_ARGUMENT', 'viewport.reset takes no arguments');
    return undefined;
  }
  const size = args[0] as Partial<BrowserViewportSize> | null;
  const validEdge = (edge: unknown): edge is number => typeof edge === 'number' && Number.isInteger(edge) && edge >= 1 && edge <= 8192;
  if (args.length !== 1 || !size || typeof size !== 'object' || Array.isArray(size) || Object.keys(size).some(key => key !== 'width' && key !== 'height') ||
      !validEdge(size.width) || !validEdge(size.height) || size.width * size.height > 16_777_216) {
    throw new BrowserHostError('INVALID_ARGUMENT', 'viewport.set requires {width, height}: integer CSS pixels from 1 to 8192, at most 16,777,216 pixels in total');
  }
  return { width: size.width, height: size.height };
}

function sameBounds(left: BrowserNativeBounds | null, right: BrowserNativeBounds | null): boolean {
  return left === right || (!!left && !!right && left.x === right.x && left.y === right.y &&
    left.width === right.width && left.height === right.height);
}

function coerceNativeBounds(bounds: BrowserNativeBounds): BrowserNativeBounds {
  if (!bounds || typeof bounds !== 'object') throw new BrowserHostError('invalid-placement', 'Invalid native view bounds');
  const { x, y, width, height } = bounds;
  if (![x, y, width, height].every(Number.isFinite) || Math.abs(x) > maxPlacementDip || Math.abs(y) > maxPlacementDip ||
    width <= 0 || height <= 0 || width > maxPlacementDip || height > maxPlacementDip) {
    throw new BrowserHostError('invalid-placement', 'Invalid native view bounds');
  }
  return { x: Math.round(x), y: Math.round(y), width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

function isAnnotationCommand(input: BrowserUiCommand): input is Extract<BrowserUiCommand, { type: `annotate-${string}` }> {
  return input.type.startsWith('annotate-');
}

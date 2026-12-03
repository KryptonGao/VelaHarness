/** Packaged Browser Client and first-call skill; transport owns invocation identity. */
export const BROWSER_SKILL = `Browser Use operates the same pages as the right-hand Browser Panel.
Start with const browser = await agent.browsers.get("iab"); then await browser.tabs.list()
or await browser.tabs.open("http://localhost:3000"). Inspect await tab.snapshot() before
acting; use fresh references and verify the result with another snapshot or screenshot.
API (all remote operations are async):
browser.tabs.list/open(url)/get(id)/selected()/select(id)/close(id).
tab.url()/title()/goto(url)/back()/forward()/reload()/snapshot().
For responsive checks, await tab.viewport.set({width,height}) in CSS pixels (top-level tabs only).
Inspect (await tab.snapshot()).viewport; await tab.viewport.reset() to follow the Panel again.
tab.query({ref}|{role,name}|{text}|{css}) returns a locator with
click(opts?)/dblclick(opts?)/hover(opts?)/fill(value)/type(text)/press(key)/selectOption(value)/
check()/uncheck() (click only when needed, then verify the final state, else STATE_NOT_REACHED)/
state() (role, name, visible, enabled, checked/selected/expanded/pressed, value; password values are redacted)/
waitFor({state:"visible"|"hidden"|"attached"|"detached", timeout?}). Every locator method accepts a trailing
{timeout} in ms (0-30000, default 3000) for how long to wait for the element; unknown options throw INVALID_ARGUMENT.
Snapshot lines are "[ref] role name [states]"; a truncation line is added when the page has more than 2000 nodes.
tab.waitForUrl(substring, {exact?, timeout?}) polls the tab URL (default 5000 ms).
Locator mouse opts: {button:"left"|"right"|"middle"|"back"|"forward", clickCount:1-3 (click only),
modifiers:["Shift","Control","Alt","Meta","ControlOrMeta"], position:{x,y} offset from the element's top-left}.
tab.mouse works in viewport coordinates of the tab or frame: click(x,y,opts?)/dblclick(x,y,opts?)/
move(x,y,{modifiers?})/wheel(x,y,{deltaX,deltaY,modifiers?}) (real wheel input at that point)/
drag([{x,y},...],{button?,modifiers?,steps?}) (press at the first point, move along the path, release at the last).
Unknown or invalid options throw INVALID_ARGUMENT and send no input. tab.scroll({x,y}) only scrolls the page by a delta.
tab.frame(frameId) returns the same DOM interface for that frame.
tab.press(key), scroll({x,y}), evaluate(expression,args?), console({since?,limit?}), network({since?,limit?}).
nodeRepl.emitImage(await tab.screenshot()) captures the viewport. On a tab pass {fullPage:true} or {clip:{x,y,width,height}} in document CSS pixels, not mouse coordinates. PNGs are bounded; request a smaller clip if too large.
Popup rows in browser.tabs.list() have kind:"popup" and openerTabId. Use tabs.get(id) for actions or tabs.close(id), not tabs.select(id).
tab.dialogs.current() returns null or {id,type,message,defaultPrompt,frameId}. For a blocking action, await Promise.all([tab.dialogs.waitFor({timeout:5000}).then(info => tab.dialogs.dismiss(info.id)), action()]); accept(id,promptText?) is also available. Decide using the actual message. Electron has no native main-world prompt: for tests use tab.dialogs.withPrompt({accept:true,promptText:"value"}, () => tab.query({text:"Name report"}).click()); it returns the observed message and default. {accept:false} returns null to the page.
For an export, arm and trigger in the same invocation: const {id}=await tab.downloads.arm({url}); await action(); const result=await tab.downloads.waitFor(id,{timeoutMs:15000}); only status:"completed" has a readable temporary path. Prefer an exact original download URL; omit url for a dynamic export. tab.downloads.list() lists retained results. Read/copy before closing the tab or eviction.
network() reports redacted per-hop timing/size/protocol/failure, not bodies or headers. tab.diagnostics.layout() reads CSS layout metrics; tab.performance.trace({durationMs:1000}) captures root-document frame intervals and long-frame script attribution (100–5000 ms). Inspect coverage and truncated before interpreting empty samples; there is no arbitrary CDP access.
nodeRepl.write(value) emits text.
Variables and top-level await persist per conversation and agent. Await every browser
operation: callbacks left after an invocation cannot access the browser. Reset clears
only Node state. Node has local machine access and follows the tool's execution approval.
Only iab is supported; tabs belong to this conversation and share the Panel login state.`;

export interface BrowserRpc { method: string; tabId?: string; args?: unknown[]; frameId?: string }
export type BrowserTransport = (request: BrowserRpc) => Promise<unknown>;
export function createBrowserClient(invoke: BrowserTransport) {
  const page = (tabId: string, frameId?: string): Record<string, any> => {
    const call = (method: string, ...args: unknown[]) => invoke({ method, tabId, args, frameId });
    const result: Record<string, any> = { id: tabId, frame: (id: string) => page(tabId, id) };
    for (const method of ['url','title','goto','back','forward','reload','snapshot','press','scroll','screenshot','evaluate','console','network']) {
      result[method] = (...args: unknown[]) => call(method, ...args);
    }
    result.press = (key: string) => call("press", null, key);
    result.mouse = Object.fromEntries(['click','dblclick','move','wheel','drag'].map(method => [method,
      (...args: unknown[]) => call(`mouse.${method}`, ...args)]));
    result.waitForUrl = async (match: string, options: { exact?: boolean; timeout?: number } = {}) => {
      const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
      if (typeof match !== 'string' || !match) throw fail('INVALID_ARGUMENT', 'waitForUrl requires a non-empty string');
      if (!options || typeof options !== 'object' || Object.keys(options).some(key => key !== 'exact' && key !== 'timeout')) throw fail('INVALID_ARGUMENT', 'waitForUrl supports only exact and timeout');
      const timeout = options.timeout ?? 5000;
      if (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout < 0 || timeout > 30000) throw fail('INVALID_ARGUMENT', 'timeout must be a number of milliseconds from 0 to 30000');
      const deadline = Date.now() + timeout;
      for (;;) {
        const url = String(await call('url'));
        if (options.exact ? url === match : url.includes(match)) return url;
        if (Date.now() >= deadline) throw fail('ACTION_TIMEOUT', `Timed out waiting for the URL to ${options.exact ? 'equal' : 'contain'} ${match}; it is ${url}`);
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    };
    result.query = (selector: unknown) => Object.fromEntries(
      ['click','dblclick','hover','fill','type','press','selectOption','check','uncheck','state','waitFor'].map(method => [method,
        (...args: unknown[]) => call(method, selector, ...args)]));
    return result;
  };
  const tabResult = (value: unknown) => {
    if (value == null) return null;
    const id = typeof value === 'string' ? value : (value as { id?: string; tabId?: string }).id ?? (value as { tabId?: string }).tabId;
    if (!id) throw new Error('Browser Host returned a tab without an id');
    const tab = page(id);
    const call = (method: string, ...args: unknown[]) => invoke({ method, tabId: id, args });
    const group = (name: string, methods: string[]) => Object.fromEntries(methods.map(method => [method,
      (...args: unknown[]) => call(`${name}.${method}`, ...args)]));
    tab.viewport = group('viewport', ['set', 'reset']);
    tab.downloads = group('downloads', ['arm', 'list', 'waitFor']);
    tab.diagnostics = group('diagnostics', ['layout']);
    tab.performance = group('performance', ['trace']);
    tab.dialogs = group('dialogs', ['current', 'waitFor', 'accept', 'dismiss']);
    tab.dialogs.withPrompt = async (options: unknown, action: () => Promise<unknown>) => {
      if (typeof action !== 'function') throw Object.assign(new Error('withPrompt requires an action callback'), { code: 'INVALID_ARGUMENT' });
      const key = await call('dialogs.armPrompt', options);
      try { await action(); }
      catch (error) { await call('dialogs.finishPrompt', key).catch(() => {}); throw error; }
      return call('dialogs.finishPrompt', key);
    };
    return tab;
  };
  const tabs = {
    list: () => invoke({ method: 'tabs.list', args: [] }),
    open: async (url: string) => tabResult(await invoke({ method: 'tabs.open', args: [url] })),
    get: async (id: string) => tabResult(await invoke({ method: 'tabs.get', tabId: id, args: [] })),
    selected: async () => tabResult(await invoke({ method: 'tabs.selected', args: [] })),
    select: async (id: string) => tabResult(await invoke({ method: 'tabs.select', tabId: id, args: [] })),
    close: (id: string) => invoke({ method: 'tabs.close', tabId: id, args: [] }),
  };
  return { browsers: { get: async (name: string) => {
    if (name !== 'iab') throw new Error('Only the iab browser is supported');
    return { tabs };
  } } };
}

export interface BrowserReplError { name: string; message: string; code?: string }
/** Only clone-safe error metadata crosses the utility-process boundary. */
export function serializeBrowserError(value: unknown): BrowserReplError {
  const error = value as { name?: unknown; message?: unknown; code?: unknown } | null;
  return {
    name: typeof error?.name === 'string' ? error.name : 'Error',
    message: (typeof error?.message === 'string' ? error.message : String(value)).slice(0, 65536),
    ...(typeof error?.code === 'string' ? { code: error.code } : {}),
  };
}

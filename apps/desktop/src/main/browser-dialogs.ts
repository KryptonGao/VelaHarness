import { randomUUID } from 'node:crypto';
import { BrowserCdpError } from './browser-cdp-error';
import { checkArgCount, checkOptions, parseTimeout } from './browser-mouse';

interface LiveDialog {
  id: string;
  type: 'alert' | 'confirm' | 'prompt' | 'beforeunload';
  message: string;
  defaultPrompt: string;
  frameId?: string;
}
const invalid = (message: string) => new BrowserCdpError('INVALID_ARGUMENT', message);
const stale = () => new BrowserCdpError('DIALOG_NOT_FOUND', 'That dialog is no longer open');
const maxText = 8192;

export class BrowserDialogs {
  private open = new Map<string | undefined, { info: LiveDialog; handling: boolean }>();

  event(method: string, data: any, session?: string) {
    if (method === 'Page.javascriptDialogOpening') {
      this.open.set(session, { info: {
        id: randomUUID(), type: data.type, message: String(data.message ?? '').slice(0, maxText),
        defaultPrompt: String(data.defaultPrompt ?? '').slice(0, maxText), frameId: data.frameId,
      }, handling: false });
    } else if (method === 'Page.javascriptDialogClosed') this.open.delete(session);
    else if (method === 'Target.detachedFromTarget') this.open.delete(data.sessionId);
    else if (method === 'Page.frameDetached' || method === 'Page.frameNavigated') {
      const frameId = method === 'Page.frameDetached' ? data.frameId : data.frame.id;
      if (this.open.get(session)?.info.frameId === frameId) this.open.delete(session);
    }
  }

  async call(method: string, args: unknown[], wait: (ms: number) => Promise<void>, handle: (params: object, session?: string) => Promise<unknown>) {
    if (method === 'dialogs.current' || method === 'dialogs.waitFor') {
      checkArgCount(args, method === 'dialogs.current' ? 0 : 1, method);
      const timeout = method === 'dialogs.current' ? 0 : parseTimeout(checkOptions(args[0], ['timeout'], method).timeout, 5000);
      const deadline = Date.now() + timeout;
      for (;;) {
        const dialog = this.open.values().next().value;
        if (dialog) return { ...dialog.info };
        if (method === 'dialogs.current') return null;
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new BrowserCdpError('ACTION_TIMEOUT', 'Timed out waiting for a JavaScript dialog');
        await wait(Math.min(25, remaining));
      }
    }
    const accept = method === 'dialogs.accept';
    if (!accept && method !== 'dialogs.dismiss') throw new BrowserCdpError('UNSUPPORTED_METHOD', `Unsupported dialog method: ${method}`);
    checkArgCount(args, accept ? 2 : 1, method);
    const [id, promptText] = args;
    if (typeof id !== 'string' || !id) throw invalid(`${method} requires a dialog id`);
    const match = [...this.open].find(([, dialog]) => dialog.info.id === id);
    if (!match || match[1].handling) throw stale();
    const [session, dialog] = match;
    if (promptText !== undefined && (dialog.info.type !== 'prompt' || typeof promptText !== 'string' || promptText.length > maxText)) throw invalid(`Only a prompt accepts promptText (maximum ${maxText} characters)`);
    dialog.handling = true;
    try {
      await handle({ accept, ...(accept && dialog.info.type === 'prompt' ? { promptText: promptText ?? dialog.info.defaultPrompt } : {}) }, session);
      if (this.open.get(session) === dialog) this.open.delete(session);
    } finally { dialog.handling = false; }
  }
}

type PromptResult = { type: 'prompt'; message: string; defaultPrompt: string };
export function promptResponse(args: unknown[]) {
  checkArgCount(args, 1, 'dialogs.withPrompt');
  const { accept, promptText } = checkOptions(args[0], ['accept', 'promptText'], 'dialogs.withPrompt');
  if (typeof accept !== 'boolean' || (promptText !== undefined && (!accept || typeof promptText !== 'string' || promptText.length > maxText))) throw invalid('withPrompt requires {accept: boolean}; only acceptance takes an optional promptText (up to 8192 characters)');
  return { accept, promptText: promptText as string | undefined };
}

export function installPromptAnswer(key: string, answer: { accept: boolean; promptText?: string }, maxLength: number) {
  const page = window as Window & Record<string, any>;
  const original = Object.getOwnPropertyDescriptor(page, 'prompt');
  const previous = page.prompt;
  const deadline = Date.now() + 30_000;
  let armed = true, observed: PromptResult | null = null;
  const restore = () => {
    armed = false;
    if (page.prompt === respond) {
      if (original) Object.defineProperty(page, 'prompt', original);
      else Reflect.deleteProperty(page, 'prompt');
    }
  };
  const finish = () => { clearTimeout(timer); restore(); Reflect.deleteProperty(page, key); return observed; };
  function respond(message = '', defaultValue = '') {
    const apply = armed && Date.now() <= deadline;
    restore();
    if (!apply) return previous.call(page, message, defaultValue);
    const value = String(defaultValue);
    observed = { type: 'prompt', message: String(message).slice(0, maxLength), defaultPrompt: value.slice(0, maxLength) };
    return answer.accept ? answer.promptText ?? value : null;
  }
  Object.defineProperty(page, 'prompt', { configurable: true, writable: true, value: respond });
  const timer = setTimeout(finish, 30_000);
  Object.defineProperty(page, key, { configurable: true, value: finish });
}

type PromptParams = { expression: string; uniqueContextId: string; returnByValue: true };
type Evaluate = (params: PromptParams) => Promise<any>;

export class PromptAnswers {
  private active?: { key: string; signal?: AbortSignal; finish: PromptParams; cleanup: () => void };

  async arm(args: unknown[], uniqueContextId: string | undefined, signal: AbortSignal | undefined, evaluate: Evaluate, restore: Evaluate) {
    const answer = promptResponse(args);
    if (!uniqueContextId) throw new BrowserCdpError('CONTEXT_UNAVAILABLE', 'No live main document for the prompt test');
    if (this.active) throw new BrowserCdpError('DIALOG_BUSY', 'Another prompt test is active');
    const key = `__vela_prompt_${randomUUID()}`;
    const finish: PromptParams = { expression: `window[${JSON.stringify(key)}]?.() ?? null`, uniqueContextId, returnByValue: true };
    const cleanup = () => {
      if (this.active?.key !== key) return;
      this.clear();
      try { void restore(finish).catch(() => {}); } catch {}
    };
    this.active = { key, signal, finish, cleanup };
    try {
      const installed = evaluate({ ...finish, expression: `(${installPromptAnswer.toString()})(${JSON.stringify(key)},${JSON.stringify(answer)},${maxText})` });
      signal?.addEventListener('abort', cleanup, { once: true });
      if (signal?.aborted) cleanup();
      if ((await installed).exceptionDetails) throw new BrowserCdpError('DIALOG_UNAVAILABLE', 'Cannot install a temporary prompt answer in this document');
      return key;
    } catch (error) { cleanup(); throw error; }
  }

  async finish(args: unknown[], signal: AbortSignal | undefined, evaluate: Evaluate) {
    const active = this.active;
    if (args.length !== 1 || !active || args[0] !== active.key || signal !== active.signal) throw stale();
    try {
      const response = (await evaluate(active.finish)).result?.value;
      if (response?.type !== 'prompt' || typeof response.message !== 'string' || typeof response.defaultPrompt !== 'string') throw new BrowserCdpError('DIALOG_NOT_FOUND', 'The action did not call prompt() in this document');
      this.clear();
      return { type: 'prompt', message: response.message.slice(0, maxText), defaultPrompt: response.defaultPrompt.slice(0, maxText) };
    } finally { active.cleanup(); }
  }

  cancel() { this.active?.cleanup(); }
  private clear() {
    if (this.active) this.active.signal?.removeEventListener('abort', this.active.cleanup);
    this.active = undefined;
  }
}

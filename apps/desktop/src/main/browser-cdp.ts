/// <reference lib="dom" />
import { AsyncLocalStorage } from "node:async_hooks";
import type { WebContents } from "electron";
import type { BrowserAgentAction } from "../../../../packages/shared/src/browser";
import { normalizeElementSource, sensitiveAutocompleteSource } from "../../../../packages/shared/src/browser-annotation";
import type { AnnotationRect, AnnotationViewport, BrowserAnnotationImage, ElementDescription } from "../../../../packages/shared/src/browser-annotation";

import { BrowserCdpError } from "./browser-cdp-error";
import { BrowserDialogs, PromptAnswers } from "./browser-dialogs";
import { captureScreenshot, pngScreenshot } from "./browser-screenshot";
import { BrowserNetworkDiagnostics } from "./browser-network-diagnostics";
import { BrowserPerformanceTrace, getLayoutDiagnostic } from "./browser-performance-diagnostics";
import {
  MODIFIER_FLAGS, MOUSE_BUTTONS, checkArgCount, checkOptions, interpolatePath, parseButton, parseClickCount, parseDragPath, parseDragSteps,
  parseModifiers, parsePoint, parsePosition, parseTimeout, parseWheelDelta, type MouseButton, type Point,
} from "./browser-mouse";
export { BrowserCdpError };
type Frame = { id: string; parentId?: string; url: string; session?: string; context?: number };
type Entry = Record<string, any> & { cursor: number; collectedAt: number };

// Page-side helpers, defined once. Each is serialized into the page by ARIA_PRELUDE, so they must stay
// self-contained (no outer references) and are shared by the snapshot, locators and element annotation.
function ariaRole(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const type = tag === "input" ? ((el as HTMLInputElement).type || "").toLowerCase() : "";
  const implicit: Record<string, string> = { a: el.hasAttribute("href") ? "link" : "", button: "button", select: "combobox", textarea: "textbox", img: "img", nav: "navigation", ul: "list", ol: "list", li: "listitem", table: "table", form: "form", main: "main", header: "banner", footer: "contentinfo", h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading" };
  const inputRoles: Record<string, string> = { checkbox: "checkbox", radio: "radio", button: "button", submit: "button", reset: "button", range: "slider" };
  return el.getAttribute("role") || (tag === "input" ? inputRoles[type] || "textbox" : implicit[tag] || "");
}
/** aria-labelledby resolves ids inside the element's own root, so it also works within a Shadow Root. */
function ariaLabelledBy(el: Element): string {
  const root = el.getRootNode() as Document | ShadowRoot;
  return (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean).map(id => root.getElementById?.(id)?.textContent || "").join(" ").trim();
}
/** Control state the Agent needs to verify an action: only states that apply to the element are present. */
function ariaState(el: Element): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  const attr = (name: string) => el.getAttribute(name);
  const input = el as HTMLInputElement;
  const type = el.tagName === "INPUT" ? (input.type || "").toLowerCase() : "";
  const tri = (value: string | null) => (value === "mixed" ? "mixed" : value === "true" ? true : value === "false" ? false : undefined);
  const checked = type === "checkbox" || type === "radio" ? (input.indeterminate ? "mixed" : input.checked) : tri(attr("aria-checked"));
  if (checked !== undefined) out.checked = checked;
  const selected = el.tagName === "OPTION" ? (el as HTMLOptionElement).selected : tri(attr("aria-selected"));
  if (selected !== undefined) out.selected = selected;
  const expanded = el.tagName === "DETAILS" ? (el as HTMLDetailsElement).open : tri(attr("aria-expanded"));
  if (expanded !== undefined) out.expanded = expanded;
  const pressed = tri(attr("aria-pressed"));
  if (pressed !== undefined) out.pressed = pressed;
  if ((el as HTMLButtonElement).disabled === true || attr("aria-disabled") === "true" || el.matches(":disabled")) out.disabled = true;
  if (input.readOnly === true || attr("aria-readonly") === "true") out.readonly = true;
  if (input.required === true || attr("aria-required") === "true") out.required = true;
  if (type === "range") out.value = input.value; else if (attr("aria-valuenow") !== null) out.value = attr("aria-valuenow")!;
  return out;
}
const ARIA_HELPERS = [ariaRole, ariaLabelledBy, ariaState].map(helper => helper.toString()).join("\n");
const SNAPSHOT_LIMIT = 2000;
/** A function declaration for Runtime.callFunctionOn that has the shared helpers in scope and keeps `this`. */
const withAriaHelpers = (fn: Function) => `function (...args) { ${ARIA_HELPERS}\nreturn (${fn.toString()}).apply(this, args); }`;

// Runs in an isolated world. References retain node identity, never a selector.
function domOperation(operation: string, query: any, value: any, generation: string): any {
  const w = globalThis as any;
  if (!w.__velaNodes || w.__velaGeneration !== generation) {
    w.__velaNodes = new Map(); w.__velaGeneration = generation; w.__velaNext = 0;
  }
  const nodes: Element[] = [];
  const walk = (root: Document | ShadowRoot) => {
    for (const node of Array.from(root.querySelectorAll("*"))) {
      nodes.push(node); if (node.shadowRoot) walk(node.shadowRoot);
    }
  };
  walk(document);
  const role = (n: Element) => ariaRole(n);
  const name = (n: Element) => n.getAttribute("aria-label") || ariaLabelledBy(n) || (n as HTMLInputElement).labels?.[0]?.textContent?.trim() || n.textContent?.trim() || n.getAttribute("alt")
    || (n.tagName === "INPUT" && ["button", "submit", "reset"].includes((n as HTMLInputElement).type) ? (n as HTMLInputElement).value : "") || n.getAttribute("placeholder") || n.getAttribute("title") || "";
  const ref = (n: Element) => { for (const [key, node] of w.__velaNodes) if (node === n) return key; const key = `${generation}:${++w.__velaNext}`; w.__velaNodes.set(key, n); return key; };
  const states = (n: Element) => {
    const st = ariaState(n); const tokens: string[] = [];
    if ("checked" in st) tokens.push(st.checked === "mixed" ? "mixed" : st.checked ? "checked" : "unchecked");
    if (st.selected === true) tokens.push("selected");
    if ("expanded" in st) tokens.push(st.expanded ? "expanded" : "collapsed");
    if (st.pressed === true || st.pressed === "mixed") tokens.push(st.pressed === true ? "pressed" : "pressed-mixed");
    for (const flag of ["disabled", "readonly", "required"]) if (st[flag]) tokens.push(flag);
    if (typeof st.value === "string") tokens.push(`value=${st.value.slice(0, 40)}`);
    return tokens.length ? ` [${tokens.join(", ")}]` : "";
  };
  if (operation === "snapshot") {
    const listed = nodes.filter(n => role(n) || n.matches("input,textarea,select,[contenteditable],iframe,h1,h2,h3,p,li,label"));
    const lines = listed.slice(0, SNAPSHOT_LIMIT).map(n => `[${ref(n)}] ${role(n) || n.tagName.toLowerCase()} ${name(n).slice(0, 300)}${states(n)}`);
    const omitted = listed.length - lines.length;
    if (omitted > 0) lines.push(`… snapshot truncated: ${omitted} more of ${listed.length} nodes omitted; use query or evaluate to reach them`);
    return { url: location.href, title: document.title, viewport: { width: innerWidth, height: innerHeight }, text: lines.join("\n"), truncated: omitted > 0, nodeCount: listed.length };
  }
  let matches: Element[];
  if (query?.ref) { const n = w.__velaNodes.get(query.ref); if (!n?.isConnected || !query.ref.startsWith(`${generation}:`)) return { error: "STALE_REF" }; matches = [n]; }
  else if (query?.css) matches = nodes.filter(n => n.matches(query.css));
  else if (query?.role) matches = nodes.filter(n => role(n) === query.role && (query.name === undefined || name(n) === query.name));
  else if (typeof query?.text === "string") matches = nodes.filter(n => n.textContent?.trim() === query.text && !Array.from(n.children).some(c => c.textContent?.trim() === query.text));
  else return { error: "INVALID_QUERY" };
  if (matches.length > 1) return { error: "AMBIGUOUS_LOCATOR", count: matches.length };
  if (!matches.length) return { error: "NOT_FOUND" };
  const n = matches[0]!;
  if (operation === "read") return { value: n.matches("input,textarea") ? (n as HTMLInputElement).value : n.textContent || "" };
  if (operation === "query") return { ref: ref(n), role: role(n), name: name(n) };
  if (operation === "state") {
    // No scrolling or actionability checks: this is a read. Password and sensitive autofill values are never returned.
    const box = n.getBoundingClientRect(); const style = getComputedStyle(n);
    const sensitive = (n as HTMLInputElement).type === "password" || (n.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/).some(token => new RegExp(value).test(token));
    const st = ariaState(n);
    const visible = !!box.width && !!box.height && style.visibility === "visible" && style.display !== "none";
    const result: Record<string, any> = { ref: ref(n), role: role(n), name: name(n).slice(0, 300), visible, enabled: !st.disabled, ...st };
    if (n.matches("input,textarea,select")) { if (sensitive) result.valueRedacted = true; else result.value = (n as HTMLInputElement).value; }
    else if (!("value" in st)) result.text = (n.textContent || "").trim().slice(0, 300);
    return result;
  }
  n.scrollIntoView({ block: "center", inline: "center" });
  const r = n.getBoundingClientRect(); const style = getComputedStyle(n);
  if (!r.width || !r.height || style.visibility !== "visible" || style.display === "none" || (n as HTMLInputElement).disabled || n.getAttribute("aria-disabled") === "true" || n.closest("[inert]")) return { error: "NOT_ACTIONABLE" };
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  const hit = n.getRootNode() as Document | ShadowRoot;
  const top = hit.elementFromPoint(x, y);
  if (top && top !== n && !n.contains(top)) return { error: "NOT_ACTIONABLE" };
  if (operation === "focus") {
    if ((value === "fill" || value === "type") && (!(n.matches("input,textarea,[contenteditable]")) || (n as HTMLInputElement).readOnly)) return { error: "NOT_EDITABLE" };
    (n as HTMLElement).focus();
    if (value === "fill" || value === "type") {
      if (n instanceof HTMLInputElement || n instanceof HTMLTextAreaElement) {
        if (value === "fill") n.select();
        else { try { n.setSelectionRange(n.value.length, n.value.length); } catch {} }
      } else {
        const range = document.createRange(); range.selectNodeContents(n);
        if (value === "type") range.collapse(false);
        const selection = getSelection(); selection?.removeAllRanges(); selection?.addRange(range);
      }
    }
  }
  if (operation === "selectOption") {
    if (!(n instanceof HTMLSelectElement)) return { error: "NOT_SELECT" };
    const values = Array.isArray(value) ? value : [value];
    if (values.some(v => !Array.from(n.options).some(o => o.value === v && !o.disabled))) return { error: "INVALID_OPTION" };
    for (const option of Array.from(n.options)) option.selected = values.includes(option.value);
    n.dispatchEvent(new Event("input", { bubbles: true })); n.dispatchEvent(new Event("change", { bubbles: true }));
  }
  return { ref: ref(n), x, y, rect: [r.x, r.y, r.width, r.height] };
}


/** 点选到的节点：主会话或 OOPIF 子会话里的 backend node。 */
export interface AnnotationHit { session?: string; backendNodeId: number }
export interface AnnotationDescribed { element: ElementDescription; rect: AnnotationRect | null; viewport: AnnotationViewport; canParent: boolean; canChild: boolean }
export type AnnotationBoxResult = { rect: AnnotationRect } | { error: "gone" | "hidden" };

// 以下三个函数在隔离世界里以被点选的元素作为 this 运行：只读属性与布局，
// 不派发事件、不改 DOM，也不读取输入框已填的值。
function elementProbe(this: Element, sensitivePattern: string): any {
  const el = this;
  const win = el.ownerDocument.defaultView as Window & typeof globalThis;
  const flat = (value: string | null | undefined, limit: number) => {
    const text = (value || "").replace(/\s+/g, " ").trim();
    return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
  };
  const tag = el.tagName.toLowerCase();
  const type = tag === "input" ? ((el as HTMLInputElement).type || "").toLowerCase() : "";
  const pattern = new RegExp(sensitivePattern);
  const sensitive = type === "password" || (el.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/).some(token => pattern.test(token));
  const role = ariaRole(el);
  const labelledBy = ariaLabelledBy(el);
  const labels = (el as HTMLInputElement).labels;
  const label = el.getAttribute("aria-label") || labelledBy || (labels && labels[0]?.textContent) || el.getAttribute("placeholder") || el.getAttribute("alt") || el.getAttribute("title") || "";
  const skip = ["SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "SELECT", "INPUT", "OPTION", "TEMPLATE"];
  let text = "";
  const collect = (node: Node) => {
    if (text.length >= 300) return;
    if (node.nodeType === 3) { text += ` ${node.nodeValue || ""}`; return; }
    if (node.nodeType !== 1) return;
    const child = node as HTMLElement;
    if (skip.includes(child.tagName) || child.isContentEditable) return;
    for (const next of Array.from(child.childNodes)) collect(next);
  };
  if (!sensitive) collect(el);
  const summary = flat(text, 120);
  const name = flat(label || (["button", "link", "heading", "tab", "menuitem"].includes(role) ? summary : ""), 120);

  const escapeIdent = (value: string) => (win.CSS && win.CSS.escape ? win.CSS.escape(value) : value.replace(/[^a-zA-Z0-9_-]/g, "\\$&"));
  const selectorIn = (node: Element): string => {
    const scope = node.getRootNode() as Document | ShadowRoot;
    const count = (selector: string) => { try { return scope.querySelectorAll(selector).length; } catch { return 0; } };
    const matches = (candidate: Element, selector: string) => { try { return candidate.matches(selector); } catch { return false; } };
    const anchor = (candidate: Element): string => {
      const id = candidate.getAttribute("id");
      if (id && count(`#${escapeIdent(id)}`) === 1) return `#${escapeIdent(id)}`;
      for (const attr of ["data-testid", "data-test-id", "data-test", "data-cy"]) {
        const value = candidate.getAttribute(attr);
        if (!value) continue;
        const selector = `[${attr}="${value.replace(/["\\]/g, "\\$&")}"]`;
        if (count(selector) === 1) return selector;
      }
      return "";
    };
    const compound = (candidate: Element): string => {
      const classes = Array.from(candidate.classList).filter(name => /^[A-Za-z][\w-]{0,30}$/.test(name)).slice(0, 2).map(name => `.${escapeIdent(name)}`).join("");
      const base = `${candidate.tagName.toLowerCase()}${classes}`;
      const parent = candidate.parentElement;
      if (!parent) return base;
      const children = Array.from(parent.children);
      if (children.filter(child => matches(child, base)).length <= 1) return base;
      return `${base}:nth-of-type(${children.filter(child => child.tagName === candidate.tagName).indexOf(candidate) + 1})`;
    };
    const parts: string[] = [];
    for (let current: Element | null = node; current && parts.length < 8; current = current.parentElement) {
      const hook = anchor(current);
      parts.unshift(hook || compound(current));
      if (hook || count(parts.join(" > ")) === 1) break;
    }
    return parts.join(" > ");
  };
  const hops: string[] = [];
  let hopNode: Element = el;
  for (let guard = 0; guard < 6; guard++) {
    hops.unshift(selectorIn(hopNode));
    const rootNode = hopNode.getRootNode() as ShadowRoot;
    if (rootNode.nodeType === 11 && rootNode.host) hopNode = rootNode.host; else break;
  }
  const framePath: string[] = [];
  let frameWindow: Window = win;
  for (let guard = 0; guard < 6 && frameWindow !== frameWindow.top; guard++) {
    let owner: Element | null = null;
    try { owner = frameWindow.frameElement; } catch { owner = null; }
    if (!owner) break;
    framePath.unshift(selectorIn(owner));
    frameWindow = owner.ownerDocument.defaultView as Window;
  }

  const computed = win.getComputedStyle(el);
  const sides = (prefix: string) => {
    const values = ["top", "right", "bottom", "left"].map(side => computed.getPropertyValue(`${prefix}-${side}`));
    return values.every(value => value === values[0]) ? values[0]! : values.join(" ");
  };
  const color = (value: string) => {
    const match = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/.exec(value);
    if (!match || (match[4] !== undefined && Number(match[4]) < 1)) return value;
    const pairs = [match[1], match[2], match[3]].map(part => Number(part).toString(16).padStart(2, "0"));
    return `#${pairs.every(pair => pair[0] === pair[1]) ? pairs.map(pair => pair[0]).join("") : pairs.join("")}`;
  };
  const styles: Record<string, string> = {
    color: color(computed.color), "background-color": color(computed.backgroundColor), "font-size": computed.fontSize,
    "font-weight": computed.fontWeight, margin: sides("margin"), padding: sides("padding"), display: computed.display, position: computed.position,
  };
  const shadowHost = (el.getRootNode() as ShadowRoot);
  return {
    tag, id: el.getAttribute("id") || undefined, classes: Array.from(el.classList).slice(0, 6).map(name => flat(name, 40)),
    role: role || undefined, name: name || undefined, text: summary || undefined, selector: hops.join(" >>> "), framePath, styles, sensitive,
    hasParent: !!el.parentElement || (shadowHost.nodeType === 11 && !!shadowHost.host), hasChild: el.children.length > 0,
  };
}
function neighborProbe(this: Element, direction: string): Element | null {
  if (direction === "parent") {
    if (this.parentElement) return this.parentElement;
    const root = this.getRootNode() as ShadowRoot;
    return root.nodeType === 11 && root.host ? root.host : null;
  }
  const children = Array.from(this.children);
  return children.find(child => { const box = child.getBoundingClientRect(); return box.width > 0 && box.height > 0; }) ?? children[0] ?? null;
}
// 按选择器重新找元素（隔离世界）。返回元素本身；没有或不唯一时返回 "missing" / "ambiguous"。
function locateProbe(framePath: string[], selector: string): Element | string {
  let ambiguous = false;
  const query = (root: Document | ShadowRoot, chain: string): Element | null => {
    let scope: Document | ShadowRoot | null = root; let found: Element | null = null;
    const hops = chain.split(" >>> ");
    for (let index = 0; index < hops.length; index++) {
      if (!scope) return null;
      let list: NodeListOf<Element>;
      try { list = scope.querySelectorAll(hops[index]!); } catch { return null; }
      if (list.length > 1) { ambiguous = true; return null; }
      if (list.length === 0) return null;
      found = list[0]!;
      if (index < hops.length - 1) scope = found.shadowRoot;
    }
    return found;
  };
  let doc: Document = document;
  for (const hop of framePath) {
    const owner = query(doc, hop) as HTMLIFrameElement | null;
    const inner = owner ? (() => { try { return owner.contentDocument; } catch { return null; } })() : null;
    if (!inner) return ambiguous ? "ambiguous" : "missing";
    doc = inner;
  }
  const element = query(doc, selector);
  return element ?? (ambiguous ? "ambiguous" : "missing");
}
// 在页面主世界里读取前端框架的开发元数据（React fiber、Vue 实例、Svelte meta）：框架把它们挂在元素的自有属性上，
// 隔离世界看不到。只读、固定函数、不派发事件、不改 DOM；只取自有数据属性（不触发页面定义的 getter），
// 只返回名称与源码位置，不读 props、state 或任何值。返回值在主进程里按白名单重新校验。
function sourceProbe(this: Element): any {
  const own = (target: any, key: string): any => {
    try {
      if (target === null || (typeof target !== "object" && typeof target !== "function")) return undefined;
      const descriptor = Object.getOwnPropertyDescriptor(target, key);
      return descriptor && "value" in descriptor ? descriptor.value : undefined;
    } catch { return undefined; }
  };
  const text = (value: unknown, limit: number): string | undefined => (typeof value === "string" && value ? value.slice(0, limit) : undefined);
  const number = (value: unknown): number | undefined => (typeof value === "number" ? value : undefined);
  let keys: string[] = [];
  try { keys = Object.getOwnPropertyNames(this); } catch { keys = []; }

  const typeName = (type: any, depth = 0): string => {
    if (!type || depth > 3) return "";
    if (typeof type === "function") return text(own(type, "displayName"), 80) || text(own(type, "name"), 80) || "";
    if (typeof type === "object") return text(own(type, "displayName"), 80) || typeName(own(type, "render"), depth + 1) || typeName(own(type, "type"), depth + 1);
    return "";
  };
  const fiberKey = keys.find(key => key.startsWith("__reactFiber$") || key.startsWith("__reactInternalInstance$"));
  if (fiberKey) {
    const host = own(this, fiberKey);
    const debugSource = (fiber: any) => {
      const source = own(fiber, "_debugSource");
      const file = text(own(source, "fileName"), 400);
      return file ? { file, line: number(own(source, "lineNumber")), column: number(own(source, "columnNumber")) } : null;
    };
    // React 19 不再有 _debugSource，改在 _debugStack（一个 Error）里留下创建处的调用栈。
    // 它指向开发服务器提供的脚本，行列号可能与源码有偏差，所以只取文件。
    const stackFile = (fiber: any): string | undefined => {
      const error = own(fiber, "_debugStack");
      if (!error || typeof error !== "object") return undefined;
      let stack = own(error, "stack");
      if (typeof stack !== "string") { try { stack = (error as Error).stack; } catch { return undefined; } }
      if (typeof stack !== "string") return undefined;
      for (const line of stack.split("\n").slice(0, 12)) {
        if (/react-stack|jsx-dev-runtime|jsx-runtime|node_modules|\.vite\/deps|jsxDEV/.test(line)) continue;
        const match = /((?:https?|file):\/\/[^\s)]+?):\d+:\d+\)?\s*$/.exec(line);
        if (match) return match[1];
      }
      return undefined;
    };
    const names: string[] = [];
    let located: { file?: string; line?: number; column?: number } | null = debugSource(host);
    let fiber: any = host;
    for (let depth = 0; fiber && depth < 80 && names.length < 6; depth++) {
      const type = own(fiber, "type");
      if (typeof type !== "string") {
        const name = typeName(type);
        if (name && name !== "Anonymous" && names[names.length - 1] !== name) {
          names.push(name);
          if (!located) located = debugSource(fiber);
        }
      }
      fiber = own(fiber, "return");
    }
    if (!located) { const file = stackFile(host); if (file) located = { file }; }
    if (names.length) return { framework: "react", component: names[0], chain: names.slice(1), ...(located || {}) };
    return null;
  }

  const vueParent = own(this, "__vueParentComponent");
  if (vueParent && typeof vueParent === "object") {
    const names: string[] = []; let file: string | undefined;
    let instance: any = vueParent;
    for (let depth = 0; instance && depth < 30 && names.length < 6; depth++) {
      const type = own(instance, "type");
      const name = text(own(type, "name"), 80) || text(own(type, "__name"), 80);
      if (name) names.push(name);
      if (!file) file = text(own(type, "__file"), 400);
      instance = own(instance, "parent");
    }
    if (names.length) return { framework: "vue", component: names[0], chain: names.slice(1), file };
    return null;
  }
  const vue2 = own(this, "__vue__");
  if (vue2 && typeof vue2 === "object") {
    const names: string[] = []; let file: string | undefined;
    let vm: any = vue2;
    for (let depth = 0; vm && depth < 30 && names.length < 6; depth++) {
      const options = own(vm, "$options");
      const name = text(own(options, "name"), 80) || text(own(options, "_componentTag"), 80);
      if (name) names.push(name);
      if (!file) file = text(own(options, "__file"), 400);
      vm = own(vm, "$parent");
    }
    if (names.length) return { framework: "vue", component: names[0], chain: names.slice(1), file };
    return null;
  }

  const meta = own(this, "__svelte_meta");
  const loc = own(meta, "loc");
  const file = text(own(loc, "file"), 400);
  if (file) {
    const base = file.split(/[\\/]/).pop() || file;
    return { framework: "svelte", component: base.replace(/\.svelte$/, "") || base, chain: [], file, line: number(own(loc, "line")), column: number(own(loc, "column")) };
  }
  return null;
}
// 密码框与敏感自动填充字段的位置（主框架视口坐标），截图时据此打码。
function sensitiveProbe(sensitivePattern: string): number[][] {
  const pattern = new RegExp(sensitivePattern);
  const found: number[][] = [];
  const visit = (root: Document | ShadowRoot, dx: number, dy: number, depth: number) => {
    for (const node of Array.from(root.querySelectorAll("*"))) {
      if (node.shadowRoot) visit(node.shadowRoot, dx, dy, depth);
      if (node.tagName === "INPUT") {
        const input = node as HTMLInputElement;
        if (input.type.toLowerCase() !== "password" && !(input.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/).some(token => pattern.test(token))) continue;
        const box = input.getBoundingClientRect();
        found.push([box.x + dx, box.y + dy, box.width, box.height]);
      } else if ((node.tagName === "IFRAME" || node.tagName === "FRAME") && depth < 3) {
        try {
          const doc = (node as HTMLIFrameElement).contentDocument;
          const box = node.getBoundingClientRect();
          if (doc) visit(doc, dx + box.x + node.clientLeft, dy + box.y + node.clientTop, depth + 1);
        } catch { /* cross-origin frames are handled through their own sessions */ }
      }
    }
  };
  visit(document, 0, 0, 0);
  return found;
}

/** Browser Client method → pointer feedback kind; methods not listed use their own name. */
const AGENT_ACTION_KINDS: Record<string, BrowserAgentAction["kind"]> = {
  fill: "type", type: "type", selectOption: "select", dblclick: "click", hover: "hover", check: "click", uncheck: "click",
  "mouse.click": "click", "mouse.dblclick": "click", "mouse.move": "hover", "mouse.wheel": "wheel", "mouse.drag": "drag",
};

export class BrowserCdp {
  private ready: Promise<void>;
  private nativeMetricsQueue = Promise.resolve();
  private nativeMetricsKey: string | null | undefined = null;
  private invocation = new AsyncLocalStorage<AbortSignal | undefined>();
  private actionObserver = new AsyncLocalStorage<{ method: string; notify?: (action: BrowserAgentAction) => void }>();
  private checkActive() {
    if (this.dead) throw this.dead;
    if (this.invocation.getStore()?.aborted) throw new BrowserCdpError("CALL_ABORTED", "Browser invocation was cancelled");
  }
  private wait(ms: number): Promise<void> {
    this.checkActive();
    const signal = this.invocation.getStore();
    return new Promise((resolve, reject) => {
      const finish = (error?: Error) => { clearTimeout(timer); signal?.removeEventListener("abort", abort); this.pending.delete(cancel); error ? reject(error) : resolve(); };
      const abort = () => finish(new BrowserCdpError("CALL_ABORTED", "Browser invocation was cancelled"));
      const cancel = (error: Error) => finish(error);
      const timer = setTimeout(() => finish(), ms);
      this.pending.add(cancel); signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
    });
  }
  private dead?: BrowserCdpError;
  private generation = 0;
  private frames = new Map<string, Frame>();
  private logs: Entry[] = [];
  private cursor = 0;
  private networkDiagnostics = new BrowserNetworkDiagnostics(() => ++this.cursor);
  private performanceTrace = new BrowserPerformanceTrace();
  readonly collectedAt = Date.now();
  private pending = new Set<(error: Error) => void>();
  private contexts = new Map<string, number>();
  private attached = false;
  private disposed = false;
  private debuggerApi: WebContents["debugger"];
  private sessionReady = new Map<string, Promise<void>>();
  private annotationMode = false;
  private annotationListener: ((hit: AnnotationHit) => void) | null = null;
  private domReady = new Set<string>();
  private screenshotInProgress = false;
  private dialogs = new BrowserDialogs();
  private promptAnswers = new PromptAnswers();
  private mainContexts = new Map<string, { id: number; uniqueId?: string; frameId: string; session?: string }>();
  private contextKey(frameId: string, session?: string) { return JSON.stringify([session || "", frameId]); }
  constructor(private guest: WebContents) {
    this.debuggerApi = guest.debugger;
    guest.on("destroyed", this.destroyed); guest.on("render-process-gone", this.crashed);
    this.debuggerApi.on("detach", this.detached); this.debuggerApi.on("message", this.message);
    this.ready = this.initialize(); this.ready.catch(() => {});
  }
  private fail(code: string, message: string) {
    if (this.dead) return;
    this.performanceTrace.close(code === "CDP_DISPOSED");
    this.dead = new BrowserCdpError(code, message);
    this.networkDiagnostics.clear();
    for (const reject of this.pending) reject(this.dead);
  }
  private destroyed = () => this.fail("PAGE_DESTROYED", "Browser guest was destroyed");
  private crashed = () => this.fail("RENDERER_CRASHED", "Browser renderer crashed");
  private detached = () => this.fail("CDP_DETACHED", "Browser debugger detached");
  private async send(method: string, params: any = {}, session?: string): Promise<any> {
    this.checkActive();
    const signal = this.invocation.getStore();
    return new Promise((resolve, reject) => {
      const cleanup = () => { clearTimeout(timer); this.pending.delete(cancel); signal?.removeEventListener("abort", abort); };
      const cancel = (error: Error) => { cleanup(); reject(error); };
      const abort = () => cancel(new BrowserCdpError("CALL_ABORTED", "Browser invocation was cancelled"));
      const timer = setTimeout(() => cancel(new BrowserCdpError("CDP_TIMEOUT", `${method} timed out`)), 10000);
      this.pending.add(cancel); signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      (session ? this.debuggerApi.sendCommand(method, params, session) : this.debuggerApi.sendCommand(method, params)).then(result => {
        try { this.checkActive(); cleanup(); resolve(result); } catch (error) { cancel(error as Error); }
      }, error => cancel(new BrowserCdpError("CDP_ERROR", String(error.message || error))));
    });
  }
  private async enable(session?: string) {
    // Renderer focus emulation keeps CDP keyboard input usable in hidden guests.
    // This deliberately never calls WebContents.focus() or BrowserWindow.focus().
    await this.send("Emulation.setFocusEmulationEnabled", { enabled: true }, session);
    await this.send("Runtime.enable", {}, session); await this.send("Page.enable", {}, session); await this.send("Network.enable", {}, session);
    await this.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, session);
  }
  private async initialize() {
    try {
      if (this.guest.isDestroyed()) throw new BrowserCdpError("PAGE_DESTROYED", "Browser guest was destroyed");
      if (this.debuggerApi.isAttached()) throw new BrowserCdpError("CDP_ALREADY_ATTACHED", "Guest already has a debugger owner");
      this.debuggerApi.attach("1.3"); this.attached = true;
      await this.enable();
      const tree = await this.send("Page.getFrameTree");
      const visit = (t: any) => { this.frames.set(t.frame.id, { ...this.frames.get(t.frame.id), ...t.frame }); for (const child of t.childFrames || []) visit(child); }; visit(tree.frameTree);
    } catch (error) { this.fail(error instanceof BrowserCdpError ? error.code : "CDP_INIT_FAILED", String((error as Error).message)); throw this.dead; }
  }
  private record(list: Entry[], entry: Record<string, any>) { list.push({ ...entry, cursor: ++this.cursor, collectedAt: Date.now() }); if (list.length > 500) list.shift(); }
  private message = (_event: unknown, method: string, p: any, session?: string) => {
    if (this.dead) return;
    session = session || undefined;
    if (!session || this.sessionReady.has(session)) this.dialogs.event(method, p, session);
    if (method === "Target.attachedToTarget" && p.targetInfo.type === "iframe" && (!session || this.sessionReady.has(session))) {
      const id = p.targetInfo.targetId; this.contexts.delete(id); this.frames.set(id, { ...this.frames.get(id), id, parentId: p.targetInfo.parentFrameId || this.frames.get(id)?.parentId || [...this.frames.values()].find(f => f.session === session && !f.parentId)?.id, url: p.targetInfo.url, session: p.sessionId });
      const ready = this.invocation.run(undefined, () => this.enable(p.sessionId));
      this.sessionReady.set(p.sessionId, ready);
      void ready.catch(() => {});
      if (this.annotationMode) void ready.then(() => this.armInspect(p.sessionId)).catch(() => {});
    } else if (method === "Target.detachedFromTarget") {
      if (this.sessionReady.delete(p.sessionId)) this.networkDiagnostics.detach(p.sessionId);
      for (const [id, f] of this.frames) if (f.session === p.sessionId) { this.frames.delete(id); this.contexts.delete(id); this.mainContexts.delete(this.contextKey(id, p.sessionId)); }
    }
    else if (method === "Page.frameAttached") {
      this.frames.set(p.frameId, { url: "", ...this.frames.get(p.frameId), id: p.frameId, parentId: p.parentFrameId, session });
    }
    else if (method === "Overlay.inspectNodeRequested") {
      if (this.annotationMode && typeof p.backendNodeId === "number") this.annotationListener?.({ session, backendNodeId: p.backendNodeId });
    }
    else if (method === "Page.frameNavigated") {
      if (!session && !p.frame.parentId) this.performanceTrace.invalidate();
      this.generation++; this.contexts.delete(p.frame.id);
      if (this.annotationMode && !p.frame.parentId && !session) void this.armInspect(undefined).catch(() => {});
      const previous = this.frames.get(p.frame.id);
      this.mainContexts.delete(this.contextKey(p.frame.id, session));
      this.frames.set(p.frame.id, { ...previous, ...p.frame, parentId: p.frame.parentId ?? previous?.parentId, session: session ?? previous?.session });
    }
    else if (method === "Page.frameDetached") { this.frames.delete(p.frameId); this.contexts.delete(p.frameId); this.mainContexts.delete(this.contextKey(p.frameId, session)); this.generation++; }
    else if (method === "Runtime.executionContextCreated") {
      const context = p.context; const aux = context.auxData;
      if (!session) this.performanceTrace.contextCreated(context);
      if (aux?.isDefault && aux.frameId) this.mainContexts.set(this.contextKey(aux.frameId, session), { id: context.id, uniqueId: context.uniqueId, frameId: aux.frameId, session });
    }
    else if (method === "Runtime.executionContextDestroyed") {
      if (!session && typeof p.executionContextId === "number") this.performanceTrace.invalidate(p.executionContextId);
      for (const [key, context] of this.mainContexts) if (context.session === session && context.id === p.executionContextId) this.mainContexts.delete(key);
    }
    else if (method === "Runtime.executionContextsCleared") {
      if (!session) this.performanceTrace.invalidate();
      this.generation++;
      for (const f of this.frames.values()) if (f.session === session) this.contexts.delete(f.id);
      for (const [key, context] of this.mainContexts) if (context.session === session) this.mainContexts.delete(key);
    }
    else if (method === "Runtime.consoleAPICalled") this.record(this.logs, { type: p.type, args: p.args.map((a: any) => a.value ?? a.description), timestamp: p.timestamp, session });
    else if (method === "Runtime.exceptionThrown") this.record(this.logs, { type: "exception", message: p.exceptionDetails.exception?.description || p.exceptionDetails.text, timestamp: p.timestamp, session });
    else if (method.startsWith("Network.") && (!session || this.sessionReady.has(session))) this.networkDiagnostics.message(method, p, session);
  };
  private frame(id?: string): Frame {
    const frame = id ? this.frames.get(id) : [...this.frames.values()].find(f => !f.parentId && !f.session);
    if (!frame) throw new BrowserCdpError("FRAME_NOT_FOUND", `Frame ${id || "main"} is unavailable`); return frame;
  }
  private async evaluate(expression: string, frame: Frame, mainWorld = false) {
    const generation = this.generation;
    let context = mainWorld ? this.mainContexts.get(this.contextKey(frame.id, frame.session))?.id : this.contexts.get(frame.id);
    if (mainWorld && !context) {
      const deadline = Date.now() + 3000;
      while (!context && Date.now() < deadline) {
        if (this.dead) throw this.dead;
        if (generation !== this.generation) throw new BrowserCdpError("STALE_PAGE", "Page changed while waiting for main world");
        await this.wait(25);
        context = this.mainContexts.get(this.contextKey(frame.id, frame.session))?.id;
      }
      if (!context) throw new BrowserCdpError("CONTEXT_UNAVAILABLE", "Page main-world context is unavailable");
    }
    if (!context) { const result = await this.send("Page.createIsolatedWorld", { frameId: frame.id, worldName: "vela-browser" }, frame.session); context = result.executionContextId; this.contexts.set(frame.id, context!); }
    const result = await this.send("Runtime.evaluate", { expression, contextId: context, returnByValue: true, awaitPromise: true }, frame.session);
    if (generation !== this.generation) throw new BrowserCdpError("STALE_PAGE", "Page changed during evaluation");
    if (result.exceptionDetails) throw new BrowserCdpError("EVALUATION_FAILED", result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  private dom(op: string, query: any, value: any, frame: Frame) { return this.evaluate(`(() => { ${ARIA_HELPERS}\nconst SNAPSHOT_LIMIT = ${SNAPSHOT_LIMIT};\nreturn (${domOperation.toString()})(${JSON.stringify(op)},${JSON.stringify(query ?? null)},${JSON.stringify(value ?? null)},${JSON.stringify(`${frame.id}:${this.generation}`)});
})()`, frame); }
  private async locate(op: string, query: any, value: any, frame: Frame, timeout = 3000) {
    const generation = this.generation; const deadline = Date.now() + timeout; let previous = "";
    while (true) {
      if (generation !== this.generation) throw new BrowserCdpError("STALE_PAGE", "Page navigated during operation");
      const result = await this.dom(op === "query" ? op : "check", query, null, frame);
      if (result.error && !["NOT_FOUND", "NOT_ACTIONABLE"].includes(result.error)) throw new BrowserCdpError(result.error, `Locator failed: ${result.error}`);
      const rect = JSON.stringify(result.rect);
      if (!result.error && (op === "query" || rect === previous)) return op === "focus" || op === "selectOption" ? this.dom(op, { ref: result.ref }, value, frame) : result;
      if (Date.now() >= deadline) throw new BrowserCdpError("ACTION_TIMEOUT", `Locator did not become actionable (${result.error || "unstable layout"})`);
      previous = rect; await this.wait(50); this.checkActive();
    }
  }
  async call(method: string, args: any[] = [], frameId?: string, signal?: AbortSignal, onAction?: (action: BrowserAgentAction) => void): Promise<any> {
    return this.actionObserver.run({ method, notify: onAction }, () => this.invocation.run(signal, async () => {
      this.checkActive();
      await this.awaitReady(this.ready);
      this.checkActive();
      return this.callActive(method, args, frameId);
    }));
  }
  private async reportAction(point: { x: number; y: number }, frame: Frame): Promise<void> {
    const observer = this.actionObserver.getStore();
    if (!observer?.notify) return;
    const generation = this.generation;
    try {
      let { x, y } = point;
      let child = frame;
      // Each content quad is relative to its parent's target-session root.
      // This also lifts OOPIF coordinates, while input still uses its own session.
      while (child.parentId) {
        const parent = this.frame(child.parentId);
        const viewport = await this.evaluate("({width: innerWidth, height: innerHeight})", child);
        const owner = await this.send("DOM.getFrameOwner", { frameId: child.id }, parent.session);
        const box = await this.send("DOM.getBoxModel", { backendNodeId: owner.backendNodeId }, parent.session);
        const q = box.model.content;
        if (!(viewport.width > 0 && viewport.height > 0) || q.length !== 8) return;
        if (Math.abs(q[0] + q[4] - q[2] - q[6]) > 0.5 || Math.abs(q[1] + q[5] - q[3] - q[7]) > 0.5) return;
        const u = x / viewport.width, v = y / viewport.height;
        x = q[0] + u * (q[2] - q[0]) + v * (q[6] - q[0]);
        y = q[1] + u * (q[3] - q[1]) + v * (q[7] - q[1]);
        child = parent;
        while (child.parentId && this.frame(child.parentId).session === child.session) child = this.frame(child.parentId);
      }
      const viewport = await this.evaluate("({width: innerWidth, height: innerHeight})", this.frame());
      this.checkActive();
      if (generation !== this.generation) return;
      const kind = AGENT_ACTION_KINDS[observer.method] ?? observer.method;
      observer.notify({ x, y, viewportWidth: viewport.width, viewportHeight: viewport.height, kind: kind as BrowserAgentAction['kind'] });
    } catch {
      // Optional visual telemetry must never prevent the underlying input.
      this.checkActive();
    }
  }
  private awaitReady(ready: Promise<void>): Promise<void> {
    this.checkActive();
    const signal = this.invocation.getStore();
    return new Promise((resolve, reject) => {
      const cleanup = () => { signal?.removeEventListener("abort", abort); this.pending.delete(cancel); };
      const cancel = (error: Error) => { cleanup(); reject(error); };
      const abort = () => cancel(new BrowserCdpError("CALL_ABORTED", "Browser invocation was cancelled"));
      this.pending.add(cancel); signal?.addEventListener("abort", abort, { once: true });
      ready.then(() => { cleanup(); resolve(); }, cancel);
      if (signal?.aborted) abort();
    });
  }
  private async callActive(method: string, args: any[], frameId?: string): Promise<any> {
    this.checkActive();
    if (method === "console") { const options = args[0] || {}; return { collectedAt: this.collectedAt, cursor: this.cursor, entries: this.logs.filter(e => e.cursor > (options.since || 0)).slice(-Math.max(1, Math.min(500, options.limit || 100))).map(e => ({ ...e })) }; }
    if (method === "network") return { collectedAt: this.collectedAt, cursor: this.cursor, entries: this.networkDiagnostics.entries(args[0]) };
    if (method === "diagnostics.layout") return getLayoutDiagnostic(args, frameId, () => this.send("Page.getLayoutMetrics"));
    if (method === "performance.trace") {
      const signal = this.invocation.getStore();
      return this.performanceTrace.capture(args, frameId, () => this.frame().id,
        (command, params, cancel) => this.invocation.run(signal ? AbortSignal.any([signal, cancel]) : cancel, () => this.send(command, params)),
        params => this.invocation.run(undefined, () => this.send("Runtime.evaluate", params)));
    }
    if (method === "screenshot") {
      if (this.screenshotInProgress) throw new BrowserCdpError('SCREENSHOT_BUSY', 'Another screenshot is in progress for this tab');
      this.screenshotInProgress = true;
      const generation = this.generation;
      try {
        return await captureScreenshot(args, frameId, async (command, params) => {
          const result = await this.send(command, params);
          if (generation !== this.generation) throw new BrowserCdpError('STALE_PAGE', 'Page changed during screenshot');
          return result;
        }, () => this.evaluate('devicePixelRatio', this.frame()));
      } finally { this.screenshotInProgress = false; }
    }
    if (method.startsWith('dialogs.')) {
      if (frameId !== undefined) throw new BrowserCdpError('INVALID_ARGUMENT', 'Use the owning tab to handle dialogs');
      const signal = this.invocation.getStore();
      if (method === 'dialogs.armPrompt') {
        const context = this.mainContexts.get(this.contextKey(this.frame().id));
        return this.promptAnswers.arm(args, context?.uniqueId, signal, params => this.send('Runtime.evaluate', params), params => this.debuggerApi.sendCommand('Runtime.evaluate', params));
      }
      if (method === 'dialogs.finishPrompt') return this.promptAnswers.finish(args, signal, params => this.send('Runtime.evaluate', params));
      return this.dialogs.call(method, args, ms => this.wait(ms), (params, session) => this.send('Page.handleJavaScriptDialog', params, session));
    }
    const frame = this.frame(frameId);
    if (frame.session) { const ready = this.sessionReady.get(frame.session); if (ready) await this.awaitReady(ready); this.checkActive(); }
    if (method === "snapshot") {
      const tree = await this.send("Page.getFrameTree");
      const visit = (t: any) => { this.frames.set(t.frame.id, { ...this.frames.get(t.frame.id), ...t.frame }); for (const child of t.childFrames || []) visit(child); }; visit(tree.frameTree);
    }
    if (method === "snapshot") return { ...await this.dom(method, null, null, frame), generation: this.generation, frameId: frame.id, frames: [...this.frames.values()].map(({ id, parentId, url }) => ({ id, parentId, url })) };
    if (method === "evaluate") { if (typeof args[0] !== "string") throw new BrowserCdpError("INVALID_ARGUMENT", "evaluate requires an expression"); return this.evaluate(args.length > 1 ? `(${args[0]})(...${JSON.stringify(Array.isArray(args[1]) ? args[1] : [args[1]])})` : args[0], frame, true); }
    if (method === "viewport.size") return this.evaluate("({width: innerWidth, height: innerHeight})", frame);
    if (method === "viewport.native") {
      const size = args[0];
      const update = this.nativeMetricsQueue.then(async () => {
        this.checkActive();
        const zoom = this.guest.getZoomFactor();
        const width = size ? Math.max(1, Math.round(size.width * zoom)) : 0;
        const height = size ? Math.max(1, Math.round(size.height * zoom)) : 0;
        const key = size ? `${width}x${height}` : null;
        if (key === this.nativeMetricsKey) return;
        this.nativeMetricsKey = undefined;
        if (size) await this.send("Emulation.setDeviceMetricsOverride", { width, height, mobile: false, deviceScaleFactor: 0, dontSetVisibleSize: true });
        else await this.send("Emulation.clearDeviceMetricsOverride");
        this.nativeMetricsKey = key;
      });
      this.nativeMetricsQueue = update.catch(() => {});
      return update;
    }
    if (method === "query") return this.locate(method, args[0], null, frame);
    if (method === "scroll") {
      if (this.actionObserver.getStore()?.notify) {
        const viewport = await this.evaluate("({width: innerWidth, height: innerHeight})", frame);
        await this.reportAction({ x: viewport.width / 2, y: viewport.height / 2 }, frame);
      }
      return this.evaluate(`window.scrollBy(${JSON.stringify(Number(args[0]?.x) || 0)},${JSON.stringify(Number(args[0]?.y) || 0)})`, frame);
    }
    if (method === "press") {
      checkArgCount(args, 3, method);
      const timeout = parseTimeout(checkOptions(args[2], ["timeout"], method).timeout);
      if (args[0]) {
        const result = await this.locate("focus", args[0], null, frame, timeout);
        if (result.error) throw new BrowserCdpError(result.error, "Cannot focus locator");
        await this.reportAction(result, frame);
      } else if (this.actionObserver.getStore()?.notify) {
        const point = await this.evaluate("(() => { let n = document.activeElement; while(n?.shadowRoot?.activeElement) n = n.shadowRoot.activeElement; const r = n?.getBoundingClientRect(); return { x: r?.width ? r.x + r.width / 2 : innerWidth / 2, y: r?.height ? r.y + r.height / 2 : innerHeight / 2 }; })()", frame);
        await this.reportAction(point, frame);
      }
      return this.press(args[1], frame.session);
    }
    if (method === "click" || method === "dblclick" || method === "hover") return this.locatorMouse(method, args, frame);
    if (method.startsWith("mouse.")) return this.mouse(method, args, frame);
    if (method === "fill" || method === "type") {
      checkArgCount(args, 3, method);
      const timeout = parseTimeout(checkOptions(args[2], ["timeout"], method).timeout);
      await this.send("Emulation.setFocusEmulationEnabled", { enabled: true }, frame.session);
      await this.callActive("click", [args[0], { timeout }], frame.id);
      const located = await this.locate("focus", args[0], method, frame, timeout);
      if (located.error) throw new BrowserCdpError(located.error, "Cannot edit locator");
      const query = { ref: located.ref };
      const before = await this.dom("read", query, null, frame);
      const text = String(args[1]);
      const expected = method === "fill" ? text : before.value + text;
      for (let attempt = 0; attempt < 3; attempt++) {
        this.checkActive();
        const focused = await this.dom("focus", query, method, frame);
        if (focused.error) throw new BrowserCdpError(focused.error, "Input node is unavailable");
        if (method === "fill" && !text) await this.press("Backspace", frame.session);
        else await this.send("Input.insertText", { text }, frame.session);
        await this.wait(50);
        const actual = await this.dom("read", query, null, frame);
        if (actual.error) throw new BrowserCdpError(actual.error, "Input node is unavailable");
        if (actual.value === expected) return;
        if (method === "type" && actual.value !== before.value) break;
        // Hidden renderer widgets can acknowledge their first input before focus is ready.
        await this.callActive("click", [query, { timeout }], frame.id);
      }
      throw new BrowserCdpError("INPUT_FAILED", "Chromium did not apply the requested text input");
    }
    if (method === "state") { checkArgCount(args, 2, method); return this.readState(args[0], frame, parseTimeout(checkOptions(args[1], ["timeout"], method).timeout)); }
    if (method === "waitFor") return this.waitFor(args, frame);
    if (method === "check" || method === "uncheck") return this.setChecked(method === "check", method, args, frame);
    if (method === "selectOption") { checkArgCount(args, 3, method); const result = await this.locate(method, args[0], args[1], frame, parseTimeout(checkOptions(args[2], ["timeout"], method).timeout)); if (result.error) throw new BrowserCdpError(result.error, "Cannot select option"); await this.reportAction(result, frame); return; }
    throw new BrowserCdpError("UNSUPPORTED_METHOD", `Unsupported browser method: ${method}`);
  }

  // ---- 状态读取、等待与带验证的操作。 ----
  /** Current state of the one element a locator matches; waits up to `timeout` for it to exist. */
  private async readState(query: any, frame: Frame, timeout: number): Promise<Record<string, any>> {
    const deadline = Date.now() + timeout;
    while (true) {
      const result = await this.dom("state", query, sensitiveAutocompleteSource, frame);
      if (!result.error) return result;
      if (result.error !== "NOT_FOUND") throw new BrowserCdpError(result.error, `Locator failed: ${result.error}`);
      if (Date.now() >= deadline) throw new BrowserCdpError("ACTION_TIMEOUT", "Locator did not match any element");
      await this.wait(50);
    }
  }
  /** Waits for attached, detached, visible or hidden. Unlike actions it tolerates navigation while waiting. */
  private async waitFor(args: any[], frame: Frame) {
    checkArgCount(args, 2, "waitFor");
    const options = checkOptions(args[1], ["state", "timeout"], "waitFor");
    const state = options.state === undefined ? "visible" : options.state;
    if (typeof state !== "string" || !["attached", "detached", "visible", "hidden"].includes(state)) throw new BrowserCdpError("INVALID_ARGUMENT", "state must be attached, detached, visible or hidden");
    const deadline = Date.now() + parseTimeout(options.timeout, 5000);
    let note = "no element matched";
    while (true) {
      let result: any;
      try { result = await this.dom("state", args[0], sensitiveAutocompleteSource, frame); }
      catch (error) {
        const code = (error as BrowserCdpError).code;
        if (!["STALE_PAGE", "CONTEXT_UNAVAILABLE", "CDP_ERROR"].includes(code)) throw error;
        note = String((error as Error).message);
      }
      if (result) {
        if (result.error === "INVALID_QUERY") throw new BrowserCdpError("INVALID_QUERY", "Locator failed: INVALID_QUERY");
        const gone = result.error === "NOT_FOUND" || result.error === "STALE_REF";
        if (state === "attached" && !result.error) return result;
        if (state === "visible" && !result.error && result.visible) return result;
        if (state === "detached" && gone) return null;
        if (state === "hidden" && (gone || (!result.error && !result.visible))) return null;
        note = result.error === "AMBIGUOUS_LOCATOR" ? `the locator matches ${result.count} elements` : gone ? "no element matched" : result.visible ? "the element is visible" : "the element is not visible";
      }
      if (Date.now() >= deadline) throw new BrowserCdpError("ACTION_TIMEOUT", `Timed out waiting for the element to be ${state}: ${note}`);
      await this.wait(50);
    }
  }
  /** Clicks only when needed, then verifies the final state instead of trusting the click. */
  private async setChecked(want: boolean, method: string, args: any[], frame: Frame) {
    checkArgCount(args, 2, method);
    const timeout = parseTimeout(checkOptions(args[1], ["timeout"], method).timeout);
    const before = await this.readState(args[0], frame, timeout);
    if (!("checked" in before)) throw new BrowserCdpError("NOT_CHECKABLE", `${method} requires a checkbox, a radio button or an element with aria-checked`);
    if (before.checked === want) return { checked: want };
    await this.callActive("click", [{ ref: before.ref }, { timeout }], frame.id);
    const deadline = Date.now() + 1000;
    while (true) {
      const after = await this.dom("state", { ref: before.ref }, sensitiveAutocompleteSource, frame);
      if (after.error) throw new BrowserCdpError(after.error, `Locator failed: ${after.error}`);
      if (after.checked === want) return { checked: want };
      if (Date.now() >= deadline) throw new BrowserCdpError("STATE_NOT_REACHED", `${method}: the element is still ${after.checked === "mixed" ? "mixed" : after.checked ? "checked" : "unchecked"} after the click`);
      await this.wait(50);
    }
  }

  // ---- 鼠标输入：定位器操作与坐标操作共用同一个指针输入层。 ----
  /**
   * Builds the frame-local → input-session mapping once, so a drag path costs one lookup instead of one per point.
   * Same-process child coordinates are local; lift them through frame owners. OOPIF input uses its own session root.
   */
  private async inputMapper(frame: Frame): Promise<(point: Point) => Point> {
    const steps: { width: number; height: number; q: number[] }[] = [];
    let child = frame;
    while (!frame.session && child.parentId) {
      const parent = this.frame(child.parentId);
      const viewport = await this.evaluate("({width: innerWidth, height: innerHeight})", child);
      const owner = await this.send("DOM.getFrameOwner", { frameId: child.id }, parent.session);
      const box = await this.send("DOM.getBoxModel", { backendNodeId: owner.backendNodeId }, parent.session);
      const q = box.model.content as number[];
      if (!(viewport.width > 0 && viewport.height > 0) || q.length !== 8) throw new BrowserCdpError("INVALID_FRAME_GEOMETRY", "Frame geometry unavailable");
      // Content quad maps CSS scale, rotation and skew. Reject perspective rather than misclick.
      if (Math.abs(q[0]! + q[4]! - q[2]! - q[6]!) > 0.5 || Math.abs(q[1]! + q[5]! - q[3]! - q[7]!) > 0.5) throw new BrowserCdpError("UNSUPPORTED_FRAME_TRANSFORM", "Perspective iframe transforms are unsupported");
      steps.push({ width: viewport.width, height: viewport.height, q });
      // CDP quads are relative to the root of the target session, including same-process ancestors.
      if (!parent.session) break;
      child = parent;
      while (child.parentId && this.frame(child.parentId).session === child.session) child = this.frame(child.parentId);
    }
    return point => steps.reduce((p, { width, height, q }) => {
      const u = p.x / width, v = p.y / height;
      return { x: q[0]! + u * (q[2]! - q[0]!) + v * (q[6]! - q[0]!), y: q[1]! + u * (q[3]! - q[1]!) + v * (q[7]! - q[1]!) };
    }, point);
  }
  private moveMouse(session: string | undefined, at: Point, modifiers: number, held?: MouseButton) {
    return this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y, button: held ?? "none", buttons: held ? MOUSE_BUTTONS[held] : 0, modifiers }, session);
  }
  /**
   * Presses a button, runs `body` while it is held, and always releases it, even when the invocation was cancelled
   * or the body failed, so a stuck button never leaks into later input. The release deliberately ignores the abort signal.
   */
  private async withButton(session: string | undefined, at: Point, button: MouseButton, modifiers: number, clickCount: number, body?: (move: (to: Point) => Promise<void>) => Promise<void>): Promise<void> {
    let last = at;
    const release = () => this.invocation.run(undefined, () => this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: last.x, y: last.y, button, buttons: 0, clickCount, modifiers }, session));
    try {
      await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button, buttons: MOUSE_BUTTONS[button], clickCount, modifiers }, session);
      await body?.(async to => { last = to; await this.moveMouse(session, to, modifiers, button); });
    } catch (error) {
      await release().catch(() => {});
      throw error;
    }
    await release();
  }
  private async clickAt(session: string | undefined, at: Point, button: MouseButton, clickCount: number, modifiers: number) {
    await this.moveMouse(session, at, modifiers);
    for (let count = 1; count <= clickCount; count++) await this.withButton(session, at, button, modifiers, count);
  }
  private async assertInViewport(points: Point[], frame: Frame) {
    const viewport = await this.evaluate("({width: innerWidth, height: innerHeight})", frame);
    for (const { x, y } of points) {
      if (x < 0 || y < 0 || x > viewport.width || y > viewport.height) throw new BrowserCdpError("INVALID_ARGUMENT", `Point (${x}, ${y}) is outside the ${viewport.width}×${viewport.height} viewport`);
    }
  }
  /** `click`, `dblclick` and `hover` on a located element. Options are validated before the page is touched. */
  private async locatorMouse(method: "click" | "dblclick" | "hover", args: any[], frame: Frame) {
    checkArgCount(args, 2, method);
    const allowed = method === "click" ? ["button", "clickCount", "modifiers", "position", "timeout"] : method === "dblclick" ? ["button", "modifiers", "position", "timeout"] : ["modifiers", "position", "timeout"];
    const options = checkOptions(args[1], allowed, method);
    const timeout = parseTimeout(options.timeout);
    const button = parseButton(options.button);
    const clickCount = method === "dblclick" ? 2 : method === "click" ? parseClickCount(options.clickCount) : 0;
    const modifiers = parseModifiers(options.modifiers);
    const position = parsePosition(options.position);
    const located = await this.locate("click", args[0], null, frame, timeout);
    let point: Point = { x: located.x, y: located.y };
    if (position) {
      const [left, top, width, height] = located.rect as number[];
      if (position.x < 0 || position.y < 0 || position.x > width! || position.y > height!) throw new BrowserCdpError("INVALID_ARGUMENT", "position is outside the element");
      point = { x: left! + position.x, y: top! + position.y };
    }
    await this.reportAction(point, frame);
    const at = (await this.inputMapper(frame))(point);
    if (method === "hover") await this.moveMouse(frame.session, at, modifiers);
    else await this.clickAt(frame.session, at, button, clickCount, modifiers);
  }
  /** Viewport-coordinate mouse input: `mouse.click/dblclick/move/wheel/drag`. Coordinates are local to the operated frame. */
  private async mouse(method: string, args: any[], frame: Frame) {
    const name = method.slice("mouse.".length);
    if (name === "drag") {
      checkArgCount(args, 2, method);
      const options = checkOptions(args[1], ["button", "modifiers", "steps"], method);
      const button = parseButton(options.button), modifiers = parseModifiers(options.modifiers), steps = parseDragSteps(options.steps);
      const points = parseDragPath(args[0], steps);
      await this.assertInViewport(points, frame);
      await this.reportAction(points[0]!, frame);
      const to = await this.inputMapper(frame);
      const start = to(points[0]!), path = interpolatePath(points, steps).map(to);
      await this.moveMouse(frame.session, start, modifiers);
      await this.withButton(frame.session, start, button, modifiers, 1, async move => {
        for (const next of path) await move(next);
        await this.reportAction(points[points.length - 1]!, frame);
      });
      return;
    }
    if (!["click", "dblclick", "move", "wheel"].includes(name)) throw new BrowserCdpError("UNSUPPORTED_METHOD", `Unsupported browser method: ${method}`);
    checkArgCount(args, 3, method);
    const point = parsePoint(args[0], args[1]);
    const options = checkOptions(args[2], name === "click" ? ["button", "clickCount", "modifiers"] : name === "dblclick" ? ["button", "modifiers"] : name === "move" ? ["modifiers"] : ["deltaX", "deltaY", "modifiers"], method);
    const modifiers = parseModifiers(options.modifiers);
    const button = name === "click" || name === "dblclick" ? parseButton(options.button) : "left";
    const clickCount = name === "dblclick" ? 2 : name === "click" ? parseClickCount(options.clickCount) : 0;
    const deltaX = name === "wheel" ? parseWheelDelta(options.deltaX, "deltaX") : 0, deltaY = name === "wheel" ? parseWheelDelta(options.deltaY, "deltaY") : 0;
    if (name === "wheel" && deltaX === 0 && deltaY === 0) throw new BrowserCdpError("INVALID_ARGUMENT", "wheel requires a non-zero deltaX or deltaY");
    await this.assertInViewport([point], frame);
    await this.reportAction(point, frame);
    const at = (await this.inputMapper(frame))(point);
    if (name === "move") await this.moveMouse(frame.session, at, modifiers);
    else if (name === "wheel") await this.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX, deltaY, modifiers }, frame.session);
    else await this.clickAt(frame.session, at, button, clickCount, modifiers);
  }

  // ---- 元素批注：拾取、描述、跟踪与截图。全部走 CDP，不向页面注入脚本、不派发页面事件。 ----
  setAnnotationListener(listener: ((hit: AnnotationHit) => void) | null): void { this.annotationListener = listener; }
  private async annotate<T>(operation: () => Promise<T>): Promise<T> {
    this.checkActive();
    await this.awaitReady(this.ready);
    return this.invocation.run(undefined, operation);
  }
  private async ensureDom(session?: string): Promise<void> {
    const key = session || "";
    if (this.domReady.has(key)) return;
    await this.send("DOM.enable", {}, session);
    this.domReady.add(key);
  }
  private async armInspect(session?: string): Promise<void> {
    if (session) { const ready = this.sessionReady.get(session); if (ready) await ready; }
    await this.ensureDom(session);
    await this.send("Overlay.enable", {}, session);
    const fill = (a: number) => ({ r: 63, g: 131, b: 235, a });
    await this.send("Overlay.setInspectMode", {
      mode: "searchForNode",
      highlightConfig: { showInfo: false, showStyles: false, showRulers: false, showAccessibilityInfo: false, showExtensionLines: false, contentColor: fill(0.22), paddingColor: fill(0.1), borderColor: fill(0.95), marginColor: { r: 0, g: 0, b: 0, a: 0 } },
    }, session);
  }
  private annotationSessions(): (string | undefined)[] {
    return [undefined, ...new Set([...this.frames.values()].map(frame => frame.session).filter((id): id is string => !!id))];
  }
  /** 进入拾取：鼠标悬停高亮元素，点击只触发拾取，页面收不到点击。 */
  async annotationStart(): Promise<void> {
    return this.annotate(async () => {
      this.annotationMode = true;
      await this.armInspect(undefined);
      for (const session of this.annotationSessions()) if (session) await this.armInspect(session).catch(() => {});
    });
  }
  async annotationStop(): Promise<void> {
    this.annotationMode = false;
    if (this.dead) return;
    try {
      await this.annotate(async () => {
        for (const session of this.annotationSessions()) {
          await this.send("Overlay.setInspectMode", { mode: "none", highlightConfig: {} }, session).catch(() => {});
          await this.send("Overlay.hideHighlight", {}, session).catch(() => {});
        }
      });
    } catch { /* the page may already be gone */ }
  }
  private annotationFrame(session?: string): Frame {
    if (!session) return this.frame();
    const frame = [...this.frames.values()].find(f => f.session === session && (!f.parentId || this.frames.get(f.parentId)?.session !== session));
    if (!frame) throw new BrowserCdpError("FRAME_NOT_FOUND", "The frame of the picked element is unavailable");
    return frame;
  }
  private async isolatedContext(frame: Frame): Promise<number> {
    let context = this.contexts.get(frame.id);
    if (!context) {
      const result = await this.send("Page.createIsolatedWorld", { frameId: frame.id, worldName: "vela-browser" }, frame.session);
      context = result.executionContextId as number; this.contexts.set(frame.id, context);
    }
    return context;
  }
  /** 在隔离世界里解析节点并以它为 this 调用函数。 */
  private async withNode<T>(hit: AnnotationHit, run: (objectId: string, session?: string) => Promise<T>, world: "isolated" | "main" = "isolated"): Promise<T> {
    const frame = this.annotationFrame(hit.session);
    await this.ensureDom(hit.session);
    const context = world === "main" ? this.mainContexts.get(this.contextKey(frame.id, frame.session))?.id : await this.isolatedContext(frame);
    if (context === undefined) throw new BrowserCdpError("ELEMENT_UNAVAILABLE", "The page world is not ready");
    let resolved: any;
    try { resolved = await this.send("DOM.resolveNode", { backendNodeId: hit.backendNodeId, executionContextId: context }, hit.session); }
    catch { throw new BrowserCdpError("ELEMENT_UNAVAILABLE", "The element is no longer available"); }
    const objectId = resolved?.object?.objectId as string | undefined;
    if (!objectId) throw new BrowserCdpError("ELEMENT_UNAVAILABLE", "The element is no longer available");
    try { return await run(objectId, hit.session); }
    finally { void this.send("Runtime.releaseObject", { objectId }, hit.session).catch(() => {}); }
  }
  private async toRoot(points: number[][], frame: Frame): Promise<number[][] | null> {
    let pts = points; let child = frame;
    while (child.parentId) {
      const parent = this.frame(child.parentId);
      const viewport = await this.evaluate("({width: innerWidth, height: innerHeight})", child);
      const owner = await this.send("DOM.getFrameOwner", { frameId: child.id }, parent.session);
      const box = await this.send("DOM.getBoxModel", { backendNodeId: owner.backendNodeId }, parent.session);
      const q = box.model.content as number[];
      if (!(viewport.width > 0 && viewport.height > 0) || q.length !== 8) return null;
      if (Math.abs(q[0]! + q[4]! - q[2]! - q[6]!) > 0.5 || Math.abs(q[1]! + q[5]! - q[3]! - q[7]!) > 0.5) return null;
      pts = pts.map(([x, y]) => {
        const u = x! / viewport.width, v = y! / viewport.height;
        return [q[0]! + u * (q[2]! - q[0]!) + v * (q[6]! - q[0]!), q[1]! + u * (q[3]! - q[1]!) + v * (q[7]! - q[1]!)];
      });
      child = parent;
      while (child.parentId && this.frame(child.parentId).session === child.session) child = this.frame(child.parentId);
    }
    return pts;
  }
  private async isConnected(hit: AnnotationHit): Promise<boolean> {
    try {
      return await this.withNode(hit, async (objectId, session) => {
        const result = await this.send("Runtime.callFunctionOn", { objectId, functionDeclaration: "function () { return this.isConnected; }", returnByValue: true }, session);
        return result.result?.value === true;
      });
    } catch { return false; }
  }
  private async boxOf(hit: AnnotationHit): Promise<AnnotationBoxResult> {
    let model: any;
    try { model = (await this.send("DOM.getBoxModel", { backendNodeId: hit.backendNodeId }, hit.session)).model; }
    catch (error) {
      const message = String((error as Error).message || "");
      // A removed node also fails to lay out: only a connected one is merely hidden.
      if (/could not compute box model/i.test(message)) return await this.isConnected(hit) ? { error: "hidden" } : { error: "gone" };
      if (/not found|no node|could not find|detached|does not belong/i.test(message)) return { error: "gone" };
      throw error;
    }
    const quad = model.border as number[];
    let points = [[quad[0]!, quad[1]!], [quad[2]!, quad[3]!], [quad[4]!, quad[5]!], [quad[6]!, quad[7]!]];
    if (hit.session) {
      const lifted = await this.toRoot(points, this.annotationFrame(hit.session)).catch(() => null);
      if (!lifted) return { error: "hidden" };
      points = lifted;
    }
    const xs = points.map(point => point[0]!), ys = points.map(point => point[1]!);
    const rect = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
    return rect.width > 0 && rect.height > 0 ? { rect } : { error: "hidden" };
  }
  async annotationBox(hit: AnnotationHit): Promise<AnnotationBoxResult> { return this.annotate(() => this.boxOf(hit)); }
  async annotationDescribe(hit: AnnotationHit): Promise<AnnotationDescribed> {
    return this.annotate(async () => {
      const probe = await this.withNode(hit, async (objectId, session) => {
        const result = await this.send("Runtime.callFunctionOn", {
          objectId, functionDeclaration: withAriaHelpers(elementProbe), arguments: [{ value: sensitiveAutocompleteSource }], returnByValue: true,
        }, session);
        if (result.exceptionDetails) throw new BrowserCdpError("ELEMENT_UNAVAILABLE", "The element could not be described");
        return result.result.value;
      });
      const box = await this.boxOf(hit);
      const viewport = await this.evaluate("({width: innerWidth, height: innerHeight})", this.frame());
      const { hasParent, hasChild, ...element } = probe;
      // 框架元数据只是锦上添花：读不到就不带，拾取不受影响。
      const source = probe.sensitive ? undefined : normalizeElementSource(await this.withNode(hit, async (objectId, session) => {
        const result = await this.send("Runtime.callFunctionOn", { objectId, functionDeclaration: sourceProbe.toString(), returnByValue: true }, session);
        return result.exceptionDetails ? null : result.result?.value;
      }, "main").catch(() => null));
      if (source) (element as ElementDescription).source = source;
      return { element: element as ElementDescription, rect: "rect" in box ? box.rect : null, viewport, canParent: !!hasParent, canChild: !!hasChild };
    });
  }
  /** 取父级或第一个可见子级；到头了返回 null。 */
  async annotationNeighbor(hit: AnnotationHit, direction: "parent" | "child"): Promise<AnnotationHit | null> {
    return this.annotate(() => this.withNode(hit, async (objectId, session) => {
      const result = await this.send("Runtime.callFunctionOn", { objectId, functionDeclaration: neighborProbe.toString(), arguments: [{ value: direction }], returnByValue: false }, session);
      if (result.exceptionDetails || !result.result?.objectId) return null;
      const neighbor = result.result.objectId as string;
      try {
        const described = await this.send("DOM.describeNode", { objectId: neighbor }, session);
        return typeof described.node?.backendNodeId === "number" ? { session, backendNodeId: described.node.backendNodeId as number } : null;
      } finally { void this.send("Runtime.releaseObject", { objectId: neighbor }, session).catch(() => {}); }
    }));
  }
  /**
   * 页面刷新或热更新后按选择器重新找到元素：只在选择器恰好命中一个元素时成功。
   * 支持开放的 Shadow DOM 和同源 iframe；跨域 iframe 无法重新定位。
   */
  async annotationLocate(element: { selector: string; framePath: string[] }): Promise<AnnotationHit | "missing" | "ambiguous"> {
    return this.annotate(async () => {
      const frame = this.frame();
      await this.ensureDom();
      const context = await this.isolatedContext(frame);
      const expression = `(${locateProbe.toString()})(${JSON.stringify(element.framePath)}, ${JSON.stringify(element.selector)})`;
      const result = await this.send("Runtime.evaluate", { expression, contextId: context, returnByValue: false });
      const remote = result.result;
      if (result.exceptionDetails || !remote) return "missing" as const;
      if (remote.type === "string") return remote.value === "ambiguous" ? "ambiguous" as const : "missing" as const;
      if (!remote.objectId) return "missing" as const;
      try {
        const described = await this.send("DOM.describeNode", { objectId: remote.objectId });
        return typeof described.node?.backendNodeId === "number" ? { backendNodeId: described.node.backendNodeId as number } : "missing" as const;
      } finally { void this.send("Runtime.releaseObject", { objectId: remote.objectId }).catch(() => {}); }
    });
  }
  /** 元素不在视口内时滚动到可见；只在 Agent 复核时使用。 */
  async annotationReveal(hit: AnnotationHit): Promise<void> {
    return this.annotate(async () => {
      await this.ensureDom(hit.session);
      await this.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: hit.backendNodeId }, hit.session).catch(() => {});
    });
  }
  /** 元素裁切图：只截元素的可见部分，裁切区域里的密码框位置一并返回，由渲染层打码。 */
  async annotationCapture(rect: AnnotationRect, viewport: AnnotationViewport): Promise<BrowserAnnotationImage> {
    return this.annotate(async () => {
      const left = Math.max(0, rect.x), top = Math.max(0, rect.y);
      const right = Math.min(viewport.width, rect.x + rect.width), bottom = Math.min(viewport.height, rect.y + rect.height);
      const width = Math.floor(right - left), height = Math.floor(bottom - top);
      if (!(width >= 1 && height >= 1)) throw new BrowserCdpError("ELEMENT_OFFSCREEN", "The element is outside the visible area");
      const cropped = rect.x < -0.5 || rect.y < -0.5 || rect.x + rect.width > viewport.width + 0.5 || rect.y + rect.height > viewport.height + 0.5;
      const metrics = await this.send("Page.getLayoutMetrics");
      const visual = metrics.cssVisualViewport ?? metrics.visualViewport ?? {};
      const masks = await this.sensitiveRects();
      const { data } = await this.send("Page.captureScreenshot", {
        format: "png", fromSurface: true, captureBeyondViewport: false,
        clip: { x: left + (visual.pageX ?? 0), y: top + (visual.pageY ?? 0), width, height, scale: 1 },
      });
      return {
        ...pngScreenshot(data), clipWidth: width, clipHeight: height, cropped,
        masks: masks.map(mask => ({ x: mask.x - left, y: mask.y - top, width: mask.width, height: mask.height }))
          .filter(mask => mask.x < width && mask.y < height && mask.x + mask.width > 0 && mask.y + mask.height > 0),
      };
    });
  }
  private async sensitiveRects(): Promise<AnnotationRect[]> {
    const rects: AnnotationRect[] = [];
    const frames = [this.frame(), ...[...this.frames.values()].filter(frame => frame.session && (!frame.parentId || this.frames.get(frame.parentId)?.session !== frame.session))];
    for (const frame of frames) {
      try {
        const found = await this.evaluate(`(${sensitiveProbe.toString()})(${JSON.stringify(sensitiveAutocompleteSource)})`, frame) as number[][];
        const lifted = frame.session ? await this.toRoot(found.map(([x, y]) => [x!, y!]), frame) : found.map(([x, y]) => [x!, y!]);
        if (!lifted) continue;
        found.forEach(([, , w, h], index) => rects.push({ x: lifted[index]![0]!, y: lifted[index]![1]!, width: w!, height: h! }));
      } catch { /* an unreachable frame cannot leak what it cannot show */ }
    }
    return rects;
  }
  private async press(key: string, session?: string) {
    if (typeof key !== "string") throw new BrowserCdpError("INVALID_ARGUMENT", "press requires a key");
    const parts = key.split("+"); const name = parts.pop()!; let modifiers = 0;
    for (const part of parts) { const flag = Object.hasOwn(MODIFIER_FLAGS, part) ? MODIFIER_FLAGS[part] : 0; if (!flag) throw new BrowserCdpError("INVALID_KEY", `Unknown modifier ${part}`); modifiers |= flag; }
    const codes: Record<string, number> = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Home: 36, End: 35, Space: 32 };
    const code = codes[name] || (name.length === 1 ? name.toUpperCase().charCodeAt(0) : 0);
    if (!code) throw new BrowserCdpError("INVALID_KEY", `Unsupported key ${name}`);
    const commands = (name.toLowerCase() === "a" && (modifiers & (process.platform === "darwin" ? 4 : 2))) ? ["selectAll"] : name === "Backspace" ? ["deleteBackward"] : undefined;
    const params = { key: name === "Space" ? " " : name, modifiers, windowsVirtualKeyCode: code };
    await this.send("Input.dispatchKeyEvent", { ...params, type: "keyDown", ...(commands ? { commands } : {}), ...(!modifiers && (name.length === 1 || name === "Enter" || name === "Space") ? { text: name === "Enter" ? "\r" : name === "Space" ? " " : name } : {}) }, session);
    await this.send("Input.dispatchKeyEvent", { ...params, type: "keyUp" }, session);
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.promptAnswers.cancel();
    this.annotationMode = false; this.annotationListener = null;
    this.fail("CDP_DISPOSED", "Browser automation disposed");
    this.guest.removeListener("destroyed", this.destroyed); this.guest.removeListener("render-process-gone", this.crashed);
    this.debuggerApi.removeListener("message", this.message); this.debuggerApi.removeListener("detach", this.detached);
    const owned = this.attached;
    this.attached = false;
    try {
      if (owned && !this.guest.isDestroyed() && this.debuggerApi.isAttached()) this.debuggerApi.detach();
    } catch { /* guest destruction may race debugger teardown */ }
    this.frames.clear(); this.contexts.clear(); this.mainContexts.clear(); this.sessionReady.clear(); this.logs = [];
  }
}

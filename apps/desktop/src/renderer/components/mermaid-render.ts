/**
 * Mermaid 渲染:库按需加载(首个图表才会拉取),渲染串行执行,结果按主题与源码缓存。
 * securityLevel 固定为 strict,SVG 经 Mermaid 内置的净化后才会返回。
 */
type MermaidApi = typeof import("mermaid").default;

export type MermaidScheme = "light" | "dark";

const CACHE_LIMIT = 64;
const cache = new Map<string, string>();

let loader: Promise<MermaidApi> | null = null;
let configuredKey: string | null = null;
let queue: Promise<unknown> = Promise.resolve();
let counter = 0;

function cacheKey(scheme: MermaidScheme, source: string): string {
  return `${scheme}\0${source}`;
}

/** 已渲染过的图表同步取回,避免重新挂载时闪回源码。 */
export function peekMermaid(scheme: MermaidScheme, source: string): string | undefined {
  const key = cacheKey(scheme, source);
  const hit = cache.get(key);
  if (hit === undefined) return undefined;
  cache.delete(key);
  cache.set(key, hit);
  return hit;
}

function remember(key: string, svg: string): void {
  cache.set(key, svg);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
}

function loadMermaid(): Promise<MermaidApi> {
  loader ??= import("mermaid").then((module) => module.default).catch((error) => {
    loader = null;
    throw error;
  });
  return loader;
}

function readFontFamily(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue("--font-sans").trim();
  return value || "system-ui, sans-serif";
}

async function render(scheme: MermaidScheme, source: string): Promise<string> {
  const mermaid = await loadMermaid();
  const fontFamily = readFontFamily();
  const configKey = `${scheme}\0${fontFamily}`;
  if (configuredKey !== configKey) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: scheme === "dark" ? "dark" : "default",
      fontFamily,
      themeVariables: { fontFamily },
    });
    configuredKey = configKey;
  }
  const id = `vela-mermaid-${(counter += 1)}`;
  try {
    const { svg } = await mermaid.render(id, source);
    return svg;
  } catch (error) {
    // 语法错误时 Mermaid 会把错误示意图留在 body 里,清掉它。
    document.getElementById(`d${id}`)?.remove();
    document.getElementById(id)?.remove();
    throw error;
  }
}

/** 渲染 Mermaid 源码为 SVG 字符串;语法错误会 reject。 */
export function renderMermaid(scheme: MermaidScheme, source: string): Promise<string> {
  const key = cacheKey(scheme, source);
  const hit = peekMermaid(scheme, source);
  if (hit !== undefined) return Promise.resolve(hit);
  const task = queue.then(async () => {
    const again = peekMermaid(scheme, source);
    if (again !== undefined) return again;
    const svg = await render(scheme, source);
    remember(key, svg);
    return svg;
  });
  queue = task.catch(() => undefined);
  return task;
}

const SVG_NS = "http://www.w3.org/2000/svg";
/** 全屏查看时的目标边长:图表自身很小也要放大到能看清,查看器不会把图片放大到超过原始尺寸。 */
const VIEWER_TARGET_SIZE = 1600;
const VIEWER_MAX_SCALE = 4;
const VIEWER_PADDING = 16;

/**
 * 把已渲染的图表序列化成可交给图片查看器的 data URL。
 * 查看器的遮罩恒为深色,所以补上不透明底色;尺寸取自 viewBox,不依赖 width="100%" 的自适应布局。
 */
export function mermaidImageSrc(svg: SVGSVGElement, background: string): string | null {
  const box = svg.viewBox.baseVal;
  const rect = svg.getBoundingClientRect();
  const x = box && box.width > 0 ? box.x : 0;
  const y = box && box.height > 0 ? box.y : 0;
  const width = box && box.width > 0 ? box.width : rect.width;
  const height = box && box.height > 0 ? box.height : rect.height;
  if (!(width > 0 && height > 0)) return null;
  const scale = Math.min(VIEWER_MAX_SCALE, Math.max(1, VIEWER_TARGET_SIZE / Math.max(width, height)));
  const total = { width: width + VIEWER_PADDING * 2, height: height + VIEWER_PADDING * 2 };
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", SVG_NS);
  clone.setAttribute("viewBox", `${x - VIEWER_PADDING} ${y - VIEWER_PADDING} ${total.width} ${total.height}`);
  clone.setAttribute("width", String(Math.round(total.width * scale)));
  clone.setAttribute("height", String(Math.round(total.height * scale)));
  clone.setAttribute("style", `background-color:${background}`);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
}

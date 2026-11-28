/** 围栏代码块的语言标记是否为 Mermaid(```mermaid,忽略大小写)。 */
export function isMermaidLanguage(className: string | readonly unknown[] | undefined | null): boolean {
  const classes = Array.isArray(className) ? className : typeof className === "string" ? className.split(/\s+/) : [];
  return classes.some((name) => typeof name === "string" && name.toLowerCase() === "language-mermaid");
}

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: string | readonly unknown[] };
  children?: HastNode[];
}

function hastText(node: HastNode): string {
  if (node.type === "text") return node.value ?? "";
  return (node.children ?? []).map(hastText).join("");
}

/** `<pre><code class="language-mermaid">` 里的图表源码;不是 Mermaid 代码块时返回 null。 */
export function mermaidSourceFromPre(node: unknown): string | null {
  const pre = node as HastNode | undefined;
  const code = pre?.children?.find((child) => child.type === "element" && child.tagName === "code");
  if (!code || !isMermaidLanguage(code.properties?.className)) return null;
  const source = hastText(code).replace(/\n$/, "");
  return source.trim() ? source : null;
}

import { ContentTable } from "../ContentTable";
import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  classifyMarkdownHref,
  headingIdsByLine,
  headingSlug,
} from "./markdown-path";
import { splitFrontmatter, type FrontmatterEntry } from "./markdown-frontmatter";
import { HighlightedCode } from "../HighlightedCode";
import { tr } from "../../locale";
import { useFilePreview } from "./FilePreviewContext";
import { MarkdownAnchor, MarkdownCode } from "../MarkdownFileReference";
import { MermaidBlock } from "../MermaidBlock";
import { isMermaidLanguage } from "../mermaid-source";

const remarkPlugins = [remarkGfm, remarkBreaks];

interface PreviewMarkdownContextValue {
  documentPath: string;
  headingIds: Map<number, string>;
  revision: number;
}

const PreviewMarkdownContext = createContext<PreviewMarkdownContextValue | null>(null);

const previewComponents: Components = {
  a: PreviewLink,
  img: PreviewImage,
  code: PreviewCode,
  pre: PreviewPre,
  table: ContentTable,
  h1: PreviewHeading(1),
  h2: PreviewHeading(2),
  h3: PreviewHeading(3),
  h4: PreviewHeading(4),
  h5: PreviewHeading(5),
  h6: PreviewHeading(6),
};

function previewUrlTransform(url: string): string {
  const value = url.trim();
  if (!value) return "";
  const separator = value.indexOf(":");
  if (separator <= 0) return value;
  const protocol = value.slice(0, separator).toLowerCase();
  if (protocol === "http" || protocol === "https" || protocol === "mailto") return value;
  if (protocol === "data" && /^data:image\//i.test(value)) return value;
  return "";
}

/** 右侧栏里的 Markdown 渲染视图:标题锚点、工作区图片与代码高亮。 */
export function MarkdownPane({
  text,
  documentPath,
  truncated,
  revision,
}: {
  text: string;
  documentPath: string;
  truncated: boolean;
  revision: number;
}) {
  const preview = useFilePreview();
  const scrollRef = useRef<HTMLDivElement>(null);
  const { entries: frontmatter, body } = useMemo(() => splitFrontmatter(text), [text]);
  const headingIds = useMemo(() => headingIdsByLine(body), [body]);
  const scrollKey = `${documentPath}::markdown`;
  const context = useMemo<PreviewMarkdownContextValue>(
    () => ({ documentPath, headingIds, revision }),
    [documentPath, headingIds, revision],
  );

  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    container.scrollTop = preview?.getTabScroll(scrollKey) ?? 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollKey]);

  return (
    <PreviewMarkdownContext.Provider value={context}>
      <div
        ref={scrollRef}
        className="preview-markdown-scroll"
        onScroll={(event) => preview?.setTabScroll(scrollKey, event.currentTarget.scrollTop)}
      >
        {frontmatter.length > 0 ? <FrontmatterCard entries={frontmatter} /> : null}
        <div className="md-content">
          <ReactMarkdown
            remarkPlugins={remarkPlugins}
            urlTransform={previewUrlTransform}
            components={previewComponents}
          >
            {body}
          </ReactMarkdown>
        </div>
        {truncated ? <p className="preview-markdown-note">{tr("文件超过 1 MB，仅显示开头部分。", "File exceeds 1 MB. Showing the beginning only.")}</p> : null}
      </div>
    </PreviewMarkdownContext.Provider>
  );
}

function FrontmatterCard({ entries }: { entries: FrontmatterEntry[] }) {
  return (
    <dl className="md-frontmatter">
      {entries.map((entry) => (
        <div className="md-frontmatter-row" key={entry.key}>
          <dt>{entry.key}</dt>
          <dd>
            {Array.isArray(entry.value) ? (
              <span className="md-frontmatter-tags">
                {entry.value.map((item, index) => (
                  <code key={`${item}-${index}`}>{item}</code>
                ))}
              </span>
            ) : (
              entry.value
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function PreviewHeading(level: 1 | 2 | 3 | 4 | 5 | 6) {
  return function Heading({
    children,
    node,
  }: {
    children?: ReactNode;
    node?: { position?: { start?: { line?: number } } };
  }) {
    const ctx = useContext(PreviewMarkdownContext);
    const line = node?.position?.start?.line;
    const slug = (line ? ctx?.headingIds.get(line) : undefined) ?? headingSlug(flattenText(children));
    const Tag = `h${level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
    return <Tag id={`md-${slug}`}>{children}</Tag>;
  };
}

function PreviewLink({ href, children }: { href?: string; children?: ReactNode }) {
  const preview = useFilePreview();
  const ctx = useContext(PreviewMarkdownContext);
  if (!href || !ctx) return <span>{children}</span>;
  const classified = classifyMarkdownHref(ctx.documentPath, href);
  if (classified.kind === "external") {
    return (
      <MarkdownAnchor href={classified.href} target="_blank" rel="noreferrer noopener">
        {children}
      </MarkdownAnchor>
    );
  }
  if (classified.kind === "anchor") {
    return (
      <MarkdownAnchor href={`#md-${classified.id}`} onClick={(event) => scrollToHeading(event, classified.id)}>
        {children}
      </MarkdownAnchor>
    );
  }
  if (classified.kind === "file") {
    const sameFile = classified.path === ctx.documentPath;
    return (
      <MarkdownAnchor
        href={classified.path}
        onClick={(event) => {
          event.preventDefault();
          if (sameFile) {
            if (classified.anchor) scrollToHeading(event, classified.anchor);
            return;
          }
          preview?.openFile(classified.path);
        }}
      >
        {children}
      </MarkdownAnchor>
    );
  }
  return <span>{children}</span>;
}

type ImageState = { status: "loading" } | { status: "ready"; src: string } | { status: "missing" };

function PreviewImage({ src, alt }: { src?: string; alt?: string }) {
  const ctx = useContext(PreviewMarkdownContext);
  const documentPath = ctx?.documentPath ?? "";
  const revision = ctx?.revision ?? 0;
  const [resolved, setResolved] = useState<ImageState>({ status: "loading" });

  useEffect(() => {
    if (!src) return;
    const classified = classifyMarkdownHref(documentPath, src);
    if (classified.kind === "external") {
      if (/^(https?:|data:image\/)/i.test(classified.href)) setResolved({ status: "ready", src: classified.href });
      else setResolved({ status: "missing" });
      return;
    }
    if (classified.kind !== "file") {
      setResolved({ status: "missing" });
      return;
    }
    const api = window.vela;
    if (!api) {
      setResolved({ status: "missing" });
      return;
    }
    let active = true;
    setResolved({ status: "loading" });
    api
      .readWorkspaceFile(classified.path)
      .then((content) => {
        if (!active) return;
        if (content.kind === "image" && content.content) setResolved({ status: "ready", src: content.content });
        else setResolved({ status: "missing" });
      })
      .catch(() => {
        if (active) setResolved({ status: "missing" });
      });
    return () => {
      active = false;
    };
  }, [src, documentPath, revision]);

  if (!src) return null;
  if (resolved.status === "loading") {
    return <span className="md-image-pending" role="img" aria-busy="true" aria-label={alt || tr("正在加载图片", "Loading image")} />;
  }
  if (resolved.status === "ready") return <img src={resolved.src} alt={alt ?? ""} />;
  return <span className="md-image-fallback">{alt || tr("图片无法显示", "Image unavailable")}</span>;
}

function PreviewPre({ children }: { children?: ReactNode }) {
  return <>{children}</>;
}

function PreviewCode({
  className,
  children,
  node,
}: {
  className?: string;
  children?: ReactNode;
  node?: { position?: { start?: { line?: number }; end?: { line?: number } } };
}) {
  const raw = flattenText(children);
  const start = node?.position?.start?.line;
  const end = node?.position?.end?.line;
  const isBlock = Boolean(className) || raw.includes("\n") || (start != null && end != null && end > start);
  if (isBlock) {
    const text = raw.replace(/\n$/, "");
    if (isMermaidLanguage(className)) return <MermaidBlock code={text} />;
    return <pre className="md-code-block"><HighlightedCode className={className}>{text}</HighlightedCode></pre>;
  }
  return <MarkdownCode>{children}</MarkdownCode>;
}

function scrollToHeading(event: MouseEvent<HTMLAnchorElement>, slug: string) {
  event.preventDefault();
  const root = event.currentTarget.closest(".preview-markdown-scroll");
  if (!root) return;
  const id = `md-${slug}`;
  for (const node of root.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    if (node.id === id && node instanceof HTMLElement) {
      node.scrollIntoView({ block: "start" });
      return;
    }
  }
}

function flattenText(children: ReactNode): string {
  if (typeof children === "string") return children;
  if (typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(flattenText).join("");
  if (children && typeof children === "object" && "props" in children) {
    return flattenText((children as { props: { children?: ReactNode } }).props?.children);
  }
  return "";
}

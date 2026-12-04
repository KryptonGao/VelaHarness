import type { Components } from "react-markdown";
import ReactMarkdown from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { classifyChatImageSrc, replyUrlTransform } from "./markdown-image-src";
import { trailingParagraphEnd, partitionMarkdown, wholeMarkdown, type MarkdownPartition } from "./markdown-blocks";
import { remarkScriptGap } from "./markdown-script-gap";
import { advanceFreshCuts, completeInline, remarkFresh, type FreshCuts } from "./markdown-fresh";
import { useReducedMotion } from "../hooks/useMotionPresence";
import { InsideMarkdownLink, MarkdownAnchor, MarkdownCode } from "./MarkdownFileReference";
import { ReplyImagePreview, ReplyImagePreviewContext } from "./ReplyImagePreview";
import { tr, trf, useAppLocale } from "../locale";
import { ConversationLinkContext } from "./ConversationLinkContext";
import { MermaidBlock, MermaidStreamingContext } from "./MermaidBlock";
import { mermaidSourceFromPre } from "./mermaid-source";

const remarkPlugins = [remarkGfm, remarkBreaks, remarkScriptGap];

/** 动画时长的上限;超过它的批次不需要再播放。 */
const FRESH_SPAN_MS = 600;

/**
 * 淡入批次的元素。结构变化(粗体收尾、链接闭合等)会让已经出现的文字被重建,
 * 这时按出现时间给负的 animation-delay,动画从正确的进度接着播,而不是重头再来。
 */
function MarkdownSpan({ node: _node, className, children, ...props }: { node?: unknown; className?: string; children?: ReactNode; "data-born"?: number | string }) {
  const born = Number(props["data-born"]);
  const ref = useCallback((element: HTMLSpanElement | null) => {
    if (!element || !Number.isFinite(born)) return;
    element.style.animationDelay = `${-Math.min(Math.max(performance.now() - born, 0), FRESH_SPAN_MS)}ms`;
  }, [born]);
  return <span ref={ref} className={className} {...props}>{children}</span>;
}

const baseComponents: Components = {
  span: MarkdownSpan,
  a: MarkdownLink,
  code: MarkdownCode,
  img: MarkdownImage,
  table: MarkdownTable,
  pre: MarkdownPre,
};

/** ```mermaid 代码块渲染成图表,其余代码块保持原样。 */
function MarkdownPre({ node, children }: { node?: unknown; children?: ReactNode }) {
  const mermaid = mermaidSourceFromPre(node);
  if (mermaid !== null) return <MermaidBlock code={mermaid} />;
  return <pre>{children}</pre>;
}

function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  const openLink = useContext(ConversationLinkContext);
  const preview = useContext(ReplyImagePreviewContext);
  if (!href) return <span>{children}</span>;
  return (
    <MarkdownAnchor href={href} target="_blank" rel="noreferrer noopener" onClick={(event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (preview) {
        const link = event.currentTarget;
        const image = event.target instanceof HTMLImageElement ? event.target
          : event.target === link && !link.textContent.trim() ? link.querySelector("img") : null;
        if (image?.hasAttribute("data-reply-image")) {
          event.preventDefault();
          preview(image, link);
          return;
        }
      }
      if (openLink?.(href)) event.preventDefault();
    }}>
      {children}
    </MarkdownAnchor>
  );
}

function MarkdownImage({ src, alt }: { src?: string; alt?: string }) {
  const preview = useContext(ReplyImagePreviewContext);
  const insideLink = useContext(InsideMarkdownLink);
  const imageRef = useRef<HTMLImageElement>(null);
  if (!src) return null;
  const image = <img ref={imageRef} src={src} alt={alt ?? ""} data-reply-image={preview ? "" : undefined} />;
  if (!preview || insideLink) return image;
  return <button className="md-image-trigger" type="button" aria-haspopup="dialog"
    title={tr("全屏查看", "View full screen")}
    aria-label={alt ? trf("全屏查看图片 {0}", "View image {0} full screen", alt) : tr("全屏查看", "View full screen")}
    onClick={event => { if (imageRef.current) preview(imageRef.current, event.currentTarget); }}>
    {image}
  </button>;
}

type WorkspaceImageState = { status: "loading" } | { status: "ready"; src: string } | { status: "missing" };

/** 正式回复里的图片:网络与 data 图片直接显示,本地路径经主进程按工作区规则读取。 */
function ReplyImage({ src, alt }: { src?: string; alt?: string }) {
  const source = useMemo(() => classifyChatImageSrc(src ?? ""), [src]);
  if (source.kind === "none") return null;
  if (source.kind === "remote") return <MarkdownImage src={source.src} alt={alt} />;
  return <WorkspaceImage path={source.path} alt={alt} />;
}

function WorkspaceImage({ path, alt }: { path: string; alt?: string }) {
  useAppLocale();
  const [state, setState] = useState<WorkspaceImageState>({ status: "loading" });
  useEffect(() => {
    const api = window.vela;
    if (!api) {
      setState({ status: "missing" });
      return;
    }
    let active = true;
    setState({ status: "loading" });
    api.readWorkspaceFile(path)
      .then((content) => {
        if (!active) return;
        setState(content.kind === "image" && content.content ? { status: "ready", src: content.content } : { status: "missing" });
      })
      .catch(() => {
        if (active) setState({ status: "missing" });
      });
    return () => {
      active = false;
    };
  }, [path]);
  if (state.status === "loading") {
    return <span className="md-image-pending" role="img" aria-busy="true" aria-label={alt || tr("正在加载图片", "Loading image")} />;
  }
  if (state.status === "ready") return <MarkdownImage src={state.src} alt={alt} />;
  return <span className="md-image-fallback">{alt || tr("图片无法显示", "Image unavailable")}</span>;
}

const replyComponents: Components = { ...baseComponents, img: ReplyImage };

function MarkdownTable({ children }: { children?: ReactNode }) {
  return (
    <div className="md-table-scroll">
      <table>{children}</table>
    </div>
  );
}

function safeUrl(url: string): string {
  const value = url.trim();
  const separator = value.indexOf(":");
  if (separator <= 0) return "";
  const protocol = value.slice(0, separator).toLowerCase();
  if (protocol === "https" || protocol === "http" || protocol === "mailto") return value;
  return "";
}

const safeLinkTransform = (url: string, key: string) => replyUrlTransform(url, key, safeUrl);

const MarkdownBlockView = memo(function MarkdownBlockView({ text, components, entering, motionAllowed, fade, completing, trailing, localImages }: {
  text: string; components: Components; entering: boolean; motionAllowed: boolean; fade: MarkdownFade | false; completing: boolean; trailing?: ReactNode; localImages: boolean;
}) {
  useAppLocale();
  const arrival = useRef(entering);
  // 渲染期间只追加记录,重复渲染不会产生重复批次。
  const fresh = useRef<FreshCuts>({ length: entering ? 0 : text.length, cuts: [], born: [] });
  const batches = fade ? advanceFreshCuts(fresh.current, text.length) : undefined;
  const plugins = useMemo(
    () => batches && motionAllowed ? [remarkGfm, remarkScriptGap, [remarkFresh, batches.cuts, batches.born], remarkBreaks] as typeof remarkPlugins : remarkPlugins,
    [batches?.cuts, batches?.born, motionAllowed],
  );
  useLayoutEffect(() => { if (!motionAllowed) arrival.current = false; }, [motionAllowed]);
  // 附加内容优先排进最后一行;文档不以段落结尾时退到块末尾,保证它始终可见。
  const trailingEnd = trailing === undefined ? undefined : trailingParagraphEnd(text);
  const blockComponents: Components = useMemo(
    () => trailingEnd === undefined
      ? components
      : { ...components, p: ({ children, node }) => <p>{children}{node?.position?.end.offset === trailingEnd ? trailing : null}</p> },
    [components, trailingEnd, trailing],
  );
  return <div className={`md-block${fade ? ` fade-${fade}` : ""}${arrival.current && motionAllowed && !fade ? " is-entering" : ""}`}>
    <MermaidStreamingContext.Provider value={completing}>
    <ReactMarkdown remarkPlugins={plugins} urlTransform={localImages ? safeLinkTransform : safeUrl} components={blockComponents}>
      {completing && fade && motionAllowed ? completeInline(text) : text}
    </ReactMarkdown>
    </MermaidStreamingContext.Provider>
    {trailing !== undefined && trailingEnd === undefined ? trailing : null}
  </div>;
});

/** soft:思考内容轻轻淡入;pop:正式回复先淡入、轻轻弹起再落回。 */
export type MarkdownFade = "reply" | "thinking";

export const Markdown = memo(function Markdown({ text, streaming = false, fade = false, resumed = false, trailing, localImages = false, previewImages = localImages }: {
  text: string;
  /** 正式回复:图片地址可以是本地文件(工作区内或绝对路径),其余场景仍只接受网络图片。 */
  localImages?: boolean;
  previewImages?: boolean;
  streaming?: boolean;
  /** 流式追加的文字逐批出现的动画;已显示的文字不重播。 */
  fade?: MarkdownFade | false;
  /** 挂载时已有的文字之前已经展示过(从另一处组件接着放),不再为它们播放出现动画。 */
  resumed?: boolean;
  /** 追加到文档末尾段落行尾的内容,例如思考总结末尾的开合图标。 */
  trailing?: ReactNode;
}) {
  useAppLocale();
  const components = localImages ? replyComponents : baseComponents;
  const reduced = useReducedMotion();
  const committed = useRef<MarkdownPartition | undefined>(undefined);
  // Static documents keep their original single parse. After streaming, retain
  // the partition so completion doesn't remount settled content or selection.
  const incremental = streaming || committed.current?.wholeDocument === false;
  const partition = useMemo(() => incremental ? partitionMarkdown(text, committed.current) : wholeMarkdown(text), [text, incremental]);
  const initialOffsets = useRef(new Set((streaming && !resumed ? partition.blocks.slice(0, -1) : partition.blocks).map((block) => block.offset)));
  useLayoutEffect(() => { committed.current = partition; }, [partition]);
  const lastOffset = partition.blocks.at(-1)?.offset;
  const content = (
    <div className={previewImages ? "md-content md-preview-images" : "md-content"}>
      {partition.blocks.map((block) => <MarkdownBlockView key={block.offset} text={block.text}
        trailing={block.offset === lastOffset ? trailing : undefined}
        components={components} localImages={localImages} fade={fade} completing={streaming && block.offset === lastOffset} motionAllowed={!reduced && !partition.wholeDocument} entering={streaming && !reduced && !partition.wholeDocument &&
          block.offset === lastOffset && !initialOffsets.current.has(block.offset)} />)}
    </div>
  );
  return previewImages ? <ReplyImagePreview>{content}</ReplyImagePreview> : content;
});

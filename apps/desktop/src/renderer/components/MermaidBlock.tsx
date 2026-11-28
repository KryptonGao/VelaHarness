import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { mermaidImageSrc, peekMermaid, renderMermaid, type MermaidScheme } from "./mermaid-render";
import { ImageViewer, type ImageViewerRequest } from "./ImageViewer";
import { Icon } from "./icons";
import { tr, useAppLocale } from "../locale";

/** 流式回复里还在写的代码块:源码不完整时渲染失败是常态,保留上一张图而不是闪回源码。 */
export const MermaidStreamingContext = createContext(false);

const STREAM_DEBOUNCE_MS = 250;

function subscribeScheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-scheme"] });
  return () => observer.disconnect();
}

function currentScheme(): MermaidScheme {
  return document.documentElement.dataset.scheme === "dark" ? "dark" : "light";
}

type MermaidState = { key: string; svg: string | null; failed: boolean };

/** 围栏 ```mermaid 代码块:渲染成图表,语法有误或渲染失败时退回源码。 */
export function MermaidBlock({ code }: { code: string }) {
  useAppLocale();
  const streaming = useContext(MermaidStreamingContext);
  const scheme = useSyncExternalStore(subscribeScheme, currentScheme, () => "light" as const);
  const key = `${scheme}\0${code}`;
  const [state, setState] = useState<MermaidState | null>(() => {
    const svg = peekMermaid(scheme, code);
    return svg === undefined ? null : { key, svg, failed: false };
  });

  useEffect(() => {
    const cached = peekMermaid(scheme, code);
    if (cached !== undefined) {
      setState({ key, svg: cached, failed: false });
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      renderMermaid(scheme, code).then(
        (svg) => { if (active) setState({ key, svg, failed: false }); },
        () => { if (active) setState((current) => ({ key, svg: streaming ? current?.svg ?? null : null, failed: true })); },
      );
    }, streaming ? STREAM_DEBOUNCE_MS : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // streaming 只决定防抖与失败时的显示,不应因它切换而重新渲染。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const frameRef = useRef<HTMLDivElement>(null);
  const [sourceMode, setSourceMode] = useState(false);
  const [viewer, setViewer] = useState<ImageViewerRequest | null>(null);

  function openViewer(): void {
    const frame = frameRef.current;
    const svgNode = frame?.querySelector("svg");
    if (!frame || !svgNode) return;
    const background = getComputedStyle(frame).backgroundColor;
    const src = mermaidImageSrc(svgNode, background);
    if (!src) return;
    const rect = frame.getBoundingClientRect();
    setViewer({
      images: [{ src, alt: tr("Mermaid 图表", "Mermaid diagram") }],
      index: 0,
      origin: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      focusTarget: frame,
    });
  }

  const svg = state?.key === key || streaming ? state?.svg : null;
  const failed = state?.key === key && state.failed;
  if (!svg || sourceMode) {
    return (
      <div className="md-mermaid-frame is-source">
        <pre className={`md-mermaid-source${failed ? " is-failed" : ""}`} aria-busy={state?.key !== key}>
          <code className="language-mermaid">{code}</code>
        </pre>
        {svg ? (
          <div className="md-mermaid-actions">
            <button
              type="button"
              className="md-mermaid-action"
              aria-label={tr("查看图表", "View diagram")}
              title={tr("查看图表", "View diagram")}
              onClick={() => setSourceMode(false)}
            >
              <Icon name="eye" size={14} />
            </button>
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div className="md-mermaid-frame" ref={frameRef} tabIndex={-1}>
      <div
        className="md-mermaid"
        role="img"
        aria-label={tr("Mermaid 图表", "Mermaid diagram")}
        // SVG 由 Mermaid 在 strict 安全级别下生成并净化。
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      <div className="md-mermaid-actions">
        <button
          type="button"
          className="md-mermaid-action"
          aria-label={tr("查看源码", "View source")}
          title={tr("查看源码", "View source")}
          onClick={() => setSourceMode(true)}
        >
          <Icon name="code" size={14} />
        </button>
        <button
          type="button"
          className="md-mermaid-action"
          aria-label={tr("全屏查看", "View full screen")}
          title={tr("全屏查看", "View full screen")}
          onClick={openViewer}
        >
          <Icon name="maximize" size={14} />
        </button>
      </div>
      {viewer ? <ImageViewer request={viewer} onClose={() => setViewer(null)} /> : null}
    </div>
  );
}

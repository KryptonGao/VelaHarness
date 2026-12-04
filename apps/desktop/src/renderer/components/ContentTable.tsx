import { useRef, useState, type ReactNode } from "react";
import { toTsv } from "@vela/shared";
import { useFlash } from "../hooks/useFlash";
import { tr, useAppLocale } from "../locale";
import { ImageViewer, type TableViewerRequest } from "./ImageViewer";
import { Icon } from "./icons";

function renderedTsv(table: HTMLTableElement) {
  const [head = [], ...rows] = Array.from(table.rows, row =>
    Array.from(row.cells, cell => cell.innerText.trim()));
  return toTsv(head, rows);
}

export function ContentTable({ children, className, scrollClassName = "md-table-scroll", label, copyText }: {
  children?: ReactNode;
  className?: string;
  scrollClassName?: string;
  label?: string;
  copyText?: () => string;
}) {
  useAppLocale();
  const scroll = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const [viewer, setViewer] = useState<TableViewerRequest | null>(null);
  const [feedback, setFeedback] = useFlash();
  const copied = tr("已复制", "Copied");
  const copyFailed = tr("复制失败，请重试", "Copy failed. Try again.");
  const copyLabel = feedback === copied || feedback === copyFailed ? feedback : tr("复制表格", "Copy table");
  const fullscreenLabel = tr("全屏查看", "View full screen");
  const gridClass = `content-table-grid${className ? " " + className : ""}`;

  async function copy() {
    if (!table.current) return;
    try {
      await navigator.clipboard.writeText(copyText ? copyText() : renderedTsv(table.current));
      setFeedback(copied);
    } catch {
      setFeedback(copyFailed);
    }
  }

  function openViewer(trigger: HTMLButtonElement) {
    if (!table.current || !scroll.current) return;
    setViewer({
      tableWidth: table.current.offsetWidth,
      origin: scroll.current.getBoundingClientRect(),
      focusTarget: trigger,
    });
  }

  return <div className="content-table" inert={viewer !== null}>
    <div className="content-table-corner">
      <div className="content-table-actions">
        <button type="button" title={copyLabel} aria-label={copyLabel} onClick={copy}>
          <Icon name={feedback === copied ? "check" : feedback === copyFailed ? "warning" : "copy"} size={14} />
        </button>
        <button type="button" title={fullscreenLabel} aria-label={fullscreenLabel} aria-haspopup="dialog" onClick={event => openViewer(event.currentTarget)}>
          <Icon name="maximize" size={14} />
        </button>
      </div>
      <span role="status" className={feedback && feedback !== copied ? "content-table-error" : "visually-hidden"}>{feedback}</span>
    </div>
    <div ref={scroll} className={`content-table-scroll ${scrollClassName}`} role={label !== undefined ? "region" : undefined}
      aria-label={label || undefined} tabIndex={label !== undefined ? 0 : undefined}>
      <table ref={table} className={gridClass}>{children}</table>
    </div>
    {viewer && <ImageViewer request={viewer} onClose={() => setViewer(null)}>
      <table className={gridClass}>{children}</table>
    </ImageViewer>}
  </div>;
}

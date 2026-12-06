import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { DEFAULT_WINDOW_SIZE } from "../../default-window-size";
import { tr } from "../locale";

const collapsedHeight = DEFAULT_WINDOW_SIZE.height / 2;

export function UserMessageBubble({ className = "user-bubble", children }: { className?: string; children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null);
  const contentId = useId();
  const [overflows, setOverflows] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setOverflows(entry.borderBoxSize[0].blockSize > collapsedHeight);
    });
    observer.observe(content.current!, { box: "border-box" });
    return () => observer.disconnect();
  }, []);

  const collapsed = overflows && !expanded;
  return <div className={`${className} user-bubble-frame`} style={{ maxHeight: expanded ? undefined : collapsedHeight }}>
    <div id={contentId} className="user-bubble-viewport" data-collapsed={collapsed || undefined}
      onFocus={event => {
        if (collapsed && event.target.getBoundingClientRect().bottom > event.currentTarget.getBoundingClientRect().bottom) {
          setExpanded(true);
        }
      }}>
      <div className="user-bubble-body" ref={content}>{children}</div>
    </div>
    {overflows && <button type="button" className="user-bubble-toggle" aria-controls={contentId} aria-expanded={expanded}
      onClick={() => setExpanded(value => !value)}>
      {expanded ? tr("收起", "Collapse") : tr("展开", "Expand")}
    </button>}
  </div>;
}

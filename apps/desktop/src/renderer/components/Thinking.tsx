import { useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent, type WheelEvent } from "react";
import { ActivityIndicator } from "./ActivityIndicator";
import { Markdown } from "./Markdown";
import { usePacedText } from "../hooks/usePacedText";
import { useDelayedThinkingActivity } from "../hooks/useDelayedThinkingActivity";
import { nextStreamFollow, releasesStreamFollow } from "./chat-scroll";
import { localizeError, tr, trf, useAppLocale } from "../locale";
import { thinkingSummaryLayout } from "../thinking-summary";
import { splitThinkingSummaries, splitThinkingTitle } from "../thinking-title";
import { ToolHeadlineIcon } from "./ToolHeadline";
import { coherentActions, runningStageHeading, type CoherentNode, type CoherentAction, type CoherentEntry } from "./tool-sequence";
import { ThinkingSummaryContext } from "./ThinkingSummaryContext";
import { thinkingActivity, type ThinkingActivity } from "./thinking-activity";
import { ScrollFadeShell } from "./ScrollFadeShell";
import { Icon } from "./icons";

/** 思考总结一次性整段到达,这里按回复正文同款的节奏逐步展示;打开历史记录时的总结直接显示。 */
function PacedSummary({ text, animate, id, trailing }: { text: string; animate: boolean; id?: string; trailing: ReactNode }) {
  const { text: paced, resumed } = usePacedText(text, true, id, animate);
  return <Markdown text={paced} streaming={paced.length < text.length} resumed={resumed} fade="reply" trailing={trailing} />;
}

/** 思考进行中默认展开,思考结束(出现新工具、开始回复或回合结束)时自动折叠;任意长度都能手动开合。 */
export function Thinking({
  text,
  messageId,
  active,
  showActivityIndicator,
  heading,
  live = false,
  codexModern = false,
  leadingIcon,
  toolActivity: pendingToolActivity = null,
  children,
}: {
  text: string;
  messageId?: string;
  active: boolean;
  showActivityIndicator: boolean;
  heading?: string;
  live?: boolean;
  /** Modern Codex: nested guide lines and a naturally growing group, without a group height cap. */
  codexModern?: boolean;
  /** 连贯模式标题左边的灰色图标,随汇总的首个动作变化。 */
  leadingIcon?: ReactNode;
  /** Running tools replace the group headline only after the short-operation delay. */
  toolActivity?: ThinkingActivity | null;
  children?: ReactNode;
}) {
  const summaries = useContext(ThinkingSummaryContext);
  const locale = useAppLocale();
  const toolActivity = useDelayedThinkingActivity(pendingToolActivity);
  // 分组模式下标题已经是总结,不再另行请求总结;展开状态跟随整个分组而不只是思考文字的流式输出。
  const expandSignal = heading ? live : active;
  const summaryAvailable = !heading && !active && summaries?.enabled && messageId !== undefined;
  const summary = summaryAvailable ? summaries.get(messageId, text) : undefined;
  // 总结是在这个组件存在期间才出来的(而不是挂载时就有),才逐步展示。
  const summaryArrived = useRef(false);
  if (!summary || summary.status !== "done") summaryArrived.current = true;
  const bodyId = useId();
  const summarize = () => {
    if (summaryAvailable) summaries.request(messageId, text);
  };
  const [open, setOpen] = useState(expandSignal);
  const [revealed, setRevealed] = useState(expandSignal);
  const [viewportHeight, setViewportHeight] = useState(280);
  const [overflowing, setOverflowing] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const prevActive = useRef(expandSignal);
  // 只有当用户停在底部时才跟随新增的思考内容;向上阅读后保持当前位置。
  const follow = useRef({ pinned: expandSignal, lastScrollTop: 0 });
  const touchY = useRef(0);
  const layout = thinkingSummaryLayout(summaries?.style ?? "inline", summary, open);

  const syncViewportHeight = () => {
    const element = scrollRef.current;
    if (!element) return;
    setViewportHeight(element.clientHeight);
    setOverflowing(element.scrollHeight > element.clientHeight);
  };

  const scrollToEnd = () => {
    const element = scrollRef.current;
    if (!element) return;
    const maxScroll = element.scrollHeight - element.clientHeight;
    if (maxScroll - element.scrollTop >= 1) element.scrollTop = maxScroll;
    // 记录程序化滚动后的位置,避免随后触发的 scroll 事件被误判为用户滚离底部。
    follow.current.lastScrollTop = element.scrollTop;
  };

  const handleScroll = () => {
    const element = scrollRef.current;
    if (element) {
      const scrollTop = element.scrollTop;
      follow.current.pinned = nextStreamFollow({
        following: follow.current.pinned,
        scrollTop,
        previousScrollTop: follow.current.lastScrollTop,
        distanceFromBottom: element.scrollHeight - scrollTop - element.clientHeight,
      });
      follow.current.lastScrollTop = scrollTop;
    }
  };

  // 在滚动真正发生前就解除跟随,避免输出恰好插入时把视口又拉回底部。
  const releaseFollow = (towardEarlier: boolean) => {
    const element = scrollRef.current;
    if (element && releasesStreamFollow(element.scrollTop, towardEarlier)) follow.current.pinned = false;
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    releaseFollow(event.deltaY < 0);
  };

  const handleTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    touchY.current = event.touches[0]?.clientY ?? touchY.current;
  };

  const handleTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const y = event.touches[0]?.clientY;
    if (y == null) return;
    releaseFollow(y > touchY.current + 2);
    touchY.current = y;
  };

  useLayoutEffect(() => {
    if (prevActive.current && !expandSignal) setOpen(false);
    prevActive.current = expandSignal;
  }, [expandSignal]);

  // 新增思考内容后,如果用户仍在底部就继续贴底。
  useLayoutEffect(() => {
    if (!open || !revealed || !follow.current.pinned) return;
    scrollToEnd();
    syncViewportHeight();
  }, [text, open, revealed]);

  useLayoutEffect(() => {
    const scrollElement = scrollRef.current;
    const contentElement = contentRef.current;
    // 收起时保留最后一次的溢出状态:此时高度动画还在进行,提前清掉会让上下渐隐在收起过程中瞬间消失。
    if (!revealed) setOverflowing(false);
    if (!open || !revealed || !scrollElement || !contentElement) return;

    // 流式追加、Markdown 异步渲染或展开动画都会改变高度,贴底时持续跟随到底部。
    const sync = () => {
      if (follow.current.pinned) scrollToEnd();
      syncViewportHeight();
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(scrollElement);
    observer.observe(contentElement);
    return () => observer.disconnect();
  }, [open, revealed]);

  const toggle = () => {
    // 展开过就保留 Markdown 挂载,收起时才有平滑的高度过渡。
    setRevealed(true);
    setOpen((value) => !value);
  };
  // The title sweep follows the live group even when card mode hides the trailing indicator.
  const showActivity = expandSignal && showActivityIndicator;

  const arrow = (
    <Icon name="chevron-right" size={12} className="time-spent-trigger-arrow" />
  );
  // 紧凑模式下前缀一个与工具行对齐的图标,其他模式由样式隐藏。
  const icon = <span className="thinking-icon" aria-hidden="true"><Icon name="thinking" size={14} /></span>;
  const label = (
    <>
      {icon}
      <span>{tr("思考", "Thinking")}</span>
      {arrow}
    </>
  );
  const groupTitle = toolActivity?.title ?? heading;
  const groupHeader = heading ? (
    <div className="thinking-header">
      <button className={`time-spent-trigger thinking-headline-trigger${toolActivity ? ` has-tool-activity tool-kind-${toolActivity.kind === "tools" ? "other" : toolActivity.kind}` : ""}${expandSignal ? " is-running" : ""}`} type="button" aria-expanded={open} aria-controls={bodyId} onClick={toggle} title={groupTitle}>
        {toolActivity ? <span className="tool-compact-icon" aria-hidden="true"><ToolHeadlineIcon tool={toolActivity.tool} /></span> : leadingIcon}
        <span className="overflow-fade-text"><span className={`thinking-summary-excerpt${toolActivity ? " thinking-tool-activity" : ""}`}>{groupTitle}</span></span>
        {arrow}
        {showActivity ? <ActivityIndicator activity={toolActivity ? "command" : "thinking"} label={toolActivity?.title} /> : null}
      </button>
    </div>
  ) : null;
  // 总结作为标题时,它自己就是开合按钮;正文样式时另起一块,用末尾的图标收起思考。
  const headline = layout === "headline" && summary?.status === "done" ? (
    <div className="thinking-header">
      <button className="time-spent-trigger thinking-headline-trigger" type="button" aria-expanded={open} aria-controls={bodyId} onClick={toggle} title={summary.text}>
        {icon}
        <span className="overflow-fade-text"><span className="thinking-summary-excerpt summary-arrival">{summary.text}</span></span>
        {arrow}
      </button>
    </div>
  ) : null;
  // 图标由 Markdown 排进最后一个段落行尾,避免右侧预留空隙导致上一行提前换行。
  const proseToggle = useMemo(() => (
    <button
      className={`thinking-prose-toggle${open ? " expanded" : ""}`}
      type="button"
      aria-expanded={open}
      aria-controls={bodyId}
      title={open ? tr("收起思考内容", "Hide the thinking") : tr("展开思考内容", "Show the thinking")}
      aria-label={open ? tr("收起思考内容", "Hide the thinking") : tr("展开思考内容", "Show the thinking")}
    >
      <Icon name="chevron-right" size={12} />
    </button>
  ), [open, bodyId, locale]);
  const prose = layout === "prose" && summary?.status === "done" ? (
    <div
      className={`thinking-prose-summary agent-reply-prose${summaryArrived.current ? "" : " summary-arrival"}`}
      onClick={(event) => {
        // 划选总结文字时不触发展开;单击整段文字等同点击末尾图标。
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed && selection.containsNode(event.currentTarget, true)) return;
        // 总结里的链接和文件引用有自己的点击行为,不连带开合思考内容。
        if ((event.target as Element).closest("a, [role='button']")) return;
        toggle();
      }}
    >
      <PacedSummary text={summary.text} animate={summaryArrived.current} id={messageId ? `summary:${messageId}` : undefined} trailing={proseToggle} />
    </div>
  ) : null;
  return (
    <div className={`time-spent-collapsible thinking-block${open ? " expanded" : ""}${heading ? " is-coherent is-codex" : ""}${codexModern ? " is-codex-modern" : ""}`}>
      {groupHeader ?? headline ?? prose ?? (
        <div className="thinking-header">
          <button className={`time-spent-trigger${showActivity ? " is-running" : ""}`} type="button" aria-expanded={open} aria-controls={bodyId} onClick={toggle}>
            {label}
            {showActivity ? <ActivityIndicator activity="thinking" /> : null}
          </button>
          {/* 折叠时只在“思考”右侧露出一行总结;展开后完整总结移到标题下方,这里不再重复。 */}
          {summaryAvailable && (!open || !summary || summary.status === "error") ? (
            <div className="thinking-summary-inline">
              {!open && summary?.status === "done" ? (
                <button className="thinking-summary-preview" type="button" onClick={toggle} title={summary.text} aria-expanded={open} aria-controls={bodyId}>
                  <span className="overflow-fade-text"><span className="thinking-summary-excerpt summary-arrival">{summary.text}</span></span>
                </button>
              ) : null}
              {!open && summary?.status === "pending" ? (
                <span className="thinking-summary-status" role="status"><ActivityIndicator activity="thinking" label={tr("正在总结", "Summarizing")} />{tr("正在总结…", "Summarizing…")}</span>
              ) : null}
              {!summary || summary.status === "error" ? (
                <>
                  {summary ? <span className="thinking-summary-failed" role="status" title={localizeError(summary.error)}>{tr("总结失败", "Summary failed")}</span> : null}
                  <button className="thinking-summary-action" type="button" onClick={summarize} title={tr("使用设置中的思考总结模型生成总结", "Summarize with the thinking summary model configured in settings")}>
                    {summary ? tr("重试", "Retry") : tr("总结", "Summarize")}
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
      <div id={bodyId} className="time-spent-body" aria-hidden={!open} inert={!open ? true : undefined}>
        <div className="time-spent-body-inner">
          {summary && layout !== "prose" ? (
            <aside className="thinking-summary-panel" aria-label={tr("思考总结", "Thinking summary")} aria-busy={summary.status === "pending"}>
              <span className="thinking-summary-label">{tr("总结", "Summary")}</span>
              {summary.status === "done" ? <p key="done" className="summary-arrival">{summary.text}</p> : summary.status === "pending" ? (
                <p className="thinking-summary-status">{tr("正在生成总结…", "Generating a summary…")}</p>
              ) : <p className="thinking-summary-failed">{localizeError(summary.error)}</p>}
            </aside>
          ) : null}
          <ScrollFadeShell height={viewportHeight} overflowing={overflowing} enabled={!codexModern} className={heading ? "thinking-group-shell" : undefined}>
            <div
              className="thinking-scroll-viewport"
              ref={scrollRef}
              onScroll={handleScroll}
              onWheel={handleWheel}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              role="region"
              aria-label={codexModern ? tr("思考内容", "Thinking content") : tr("思考内容，可在区域内滚动", "Thinking content, scrollable")}
              tabIndex={codexModern ? undefined : 0}
            >
              {heading ? (
                <div className="thinking-group-rail" ref={contentRef}>
                  {revealed ? children : null}
                </div>
              ) : (
                <div className="stream-prose-block thinking-text" ref={contentRef}>
                  {revealed ? <Markdown text={text} streaming={active} fade="thinking" /> : null}
                </div>
              )}
            </div>
          </ScrollFadeShell>
        </div>
      </div>
    </div>
  );
}

const actionLabels: Record<CoherentAction, () => string> = {
  edit: () => tr("编辑了文件", "edited files"),
  read: () => tr("读取了文件", "read files"),
  bash: () => tr("运行了命令", "ran commands"),
  tools: () => tr("使用了工具", "used tools"),
};

/** 英文逐项以逗号相接,韩文以空格相接,日文以顿号相接;中文直接连写。 */
function actionSeparator(locale: ReturnType<typeof useAppLocale>): string {
  if (locale === "en") return ", ";
  if (locale === "ko") return " ";
  return locale === "ja" ? "、" : "";
}

const actionIcons: Record<CoherentAction, ReactNode> = {
  edit: <Icon name="edit-file" size={14} />,
  read: <Icon name="read-file" size={14} />,
  bash: <Icon name="terminal" size={14} />,
  tools: <Icon name="tool" size={14} />,
};

/**
 * 连贯模式折叠标题:进行中是最新一段总结的标题,结束后汇总组内的编辑、读取、运行;
 * 没有工具时只写「思考」。
 */
function coherentTitle(entries: readonly CoherentEntry[], live: boolean, locale: ReturnType<typeof useAppLocale>): string {
  const fallback = tr("思考", "Thinking");
  if (live) {
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index]!;
      if (entry.type === "thinking") {
        const summaries = splitThinkingSummaries(entry.text, false);
        return summaries?.[summaries.length - 1] ?? splitThinkingTitle(entry.text, false)?.title ?? fallback;
      }
    }
    return fallback;
  }
  const actions = coherentActions(entries);
  if (actions.length === 0) return fallback;
  const sentence = actions.map((action) => actionLabels[action]()).join(actionSeparator(locale));
  return locale === "en" ? sentence.charAt(0).toUpperCase() + sentence.slice(1) : sentence;
}

function stageTitle(heading: ReturnType<typeof runningStageHeading>): string {
  switch (heading.kind) {
    case "title": return heading.text;
    case "failed": return tr("阶段执行失败", "Stage failed");
    case "stopped": return tr("阶段已中止", "Stage stopped");
    case "incomplete": return tr("阶段结果不完整", "Stage results incomplete");
    case "commands": return heading.count === 1 ? tr("运行了 1 条命令", "Ran 1 command") : trf("运行了 {0} 条命令", "Ran {0} commands", heading.count);
    case "tools": return heading.count === 1 ? tr("调用了 1 次工具", "Made 1 tool call") : trf("调用了 {0} 次工具", "Made {0} tool calls", heading.count);
  }
}

export function CoherentGroup({
  entries, stage, live, stopped = false, failed = false, showActivityIndicator, codexModern = false, children,
}: {
  entries: readonly CoherentEntry[];
  stage?: Extract<CoherentNode, { type: "group" }>["stage"];
  live: boolean;
  stopped?: boolean;
  failed?: boolean;
  showActivityIndicator: boolean;
  codexModern?: boolean;
  children?: ReactNode;
}) {
  const locale = useAppLocale();
  const tools = entries.flatMap(entry => entry.type === "tool" ? [entry.tool] : []);
  const firstAction = live ? undefined : coherentActions(entries)[0];
  const heading = stage ? stageTitle(runningStageHeading(stage, entries, { live, stopped, failed })) : coherentTitle(entries, live, locale);
  return (
    <Thinking
      text=""
      active={false}
      heading={heading}
      showActivityIndicator={showActivityIndicator}
      leadingIcon={
        <span className="coherent-group-icon" aria-hidden="true">
          {firstAction ? actionIcons[firstAction] : <Icon name="thinking" size={14} />}
        </span>
      }
      live={live}
      codexModern={!stage && codexModern}
      toolActivity={stage ? null : thinkingActivity(tools, live)}
    >
      {children}
    </Thinking>
  );
}

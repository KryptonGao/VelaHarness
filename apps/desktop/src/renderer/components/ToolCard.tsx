import type { AskUserQuestionRequest, ExecutionItemStatus, ToolActivity, ToolPlanItem, ToolTrace } from "@vela/shared";
import { isAgentToolName } from "@vela/shared";
import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type TransitionEvent } from "react";
import { QuestionContext } from "./QuestionContext";
import { LazyMount } from "./LazyMount";
import { ContentSwap } from "./BatchMotion";
import { ActivityIndicator } from "./ActivityIndicator";
import { AgentCallDetails } from "./AgentCallDetails";
import { Markdown } from "./Markdown";
import { ToolCallRecordDetails, type ToolRecordScope } from "./ToolCallRecordDetails";
import { McpToolDetails } from "./McpToolDetails";
import { OpenBackgroundOutputContext } from "./background-output-context";
import { RawToolResult, ToolCallDetails, ToolResultDetails } from "./ToolResultDetails";
import { browserResultJsonParts, displayTerminalOutput, isMcpDiscoveryTool, needsRawResultFallback, processFailed, splitMcpQuery } from "./tool-result-model";
import { ScrollFade } from "./ScrollFade";
import { TerminalCopyButton } from "./TerminalCopyButton";
import {
  AgentStatusMark,
  AgentTypeLabel,
  agentStatusLabel,
  findAgentInfo,
  useAgentRoster,
  useAgentWorkspace,
} from "./AgentPanel";
import { useFilePreview } from "./preview/FilePreviewContext";
import type { ThemedToken } from "./preview/highlighter";
import { QuestionCard, type QuestionReplyHandler } from "./QuestionCard";
import { VisualToolCard } from "./VisualToolCard";
import { WebToolCard } from "./WebToolCard";
import { FileTypeIcon } from "./FileTypeIcon";
import { sameMarks, type WordRange } from "./diff-words";
import { STREAMING_HIGHLIGHT_INTERVAL_MS, tokenStyle, useDiffHighlight, type HighlightedDiff } from "./diff-highlight";
import {
  compactLabelParts,
  compactSummaryParts,
  diffStat,
  collapseDiffContext,
  parseDisplayDiff,
  splitPath,
  totalDiffStat,
  isSkillRead,
  skillNameOf,
  toolCompactKind,
  type CompactLabelPart,
  type DisplayDiffRow,
} from "./tool-compact";
import { bashIntentDisplay } from "./bash-intent-label";
import { shouldFoldRun } from "./tool-sequence";
import { firstCodeLine, lastBrowserUrl, parsePageSnapshot, splitBrowserBody, summarizeBrowserCode } from "./browser-call";
import { foldRowId, foldSequenceId } from "./tool-fold-state";
import { usePlanEnded } from "./PlanLiveContext";
import { DurationLabel, ToolDurationLabel, useRunningSeconds, useToolDuration, useToolExpanded, useToolProcessDetails, useToolsDuration } from "./ToolProcessContext";
import type { ToolDisplay, ToolFold } from "../hooks/usePreferences";
import { localizeError, tr, trf } from "../locale";
import { fileManagerName } from "../platform";
import { cardToolGroup } from "./tool-groups";
import { toolNameIcon } from "./tool-name-icon";

import { AgentHeadlineIcon, BashSubject, BrowserHeadlineSteps, KindIcon, subjectOf, subjectIsCode, agentToolTitle, isMainRecipient, todoFocus, toolKind, type ToolKind } from "./ToolHeadline";
import { Icon } from "./icons";

const kindLabels: Record<ToolKind, string> = {
  browser: "Browser REPL",
  bash: "Bash",
  read: "Read",
  edit: "Edit",
  write: "Write",
  other: "Tool",
};

/** 按 toolCallId 查找待回答的问题;ask_user_question 卡片用。 */
export type QuestionLookup = (toolCallId: string) => AskUserQuestionRequest | null;

/**
 * 消息工具列表入口。连续的可折叠工具达到阈值(卡片 RUN_MIN 个,紧凑 >1 个)时折叠成一组(fold 为 none 时逐个展示),
 * 其余工具(计划、目标、提问等)照常逐张展示,并打断连续区间。
 */
export const ToolList = memo(function ToolList({
  tools,
  getQuestion,
  onReplyQuestion,
  display = "card",
  fold = "message",
  arrivalKey,
}: {
  tools: ToolTrace[];
  getQuestion?: QuestionLookup;
  onReplyQuestion?: QuestionReplyHandler;
  display?: ToolDisplay;
  fold?: ToolFold;
  /** 入场动画的标记；直接挂在列表上，保证列表仍是消息块的直接子节点。 */
  arrivalKey?: string;
}) {
  const segments = useMemo(() => splitToolRuns(tools), [tools]);
  const compact = display === "compact";
  return (
    <div className={compact ? "tool-card-list is-compact" : "tool-card-list"} data-arrival-key={arrivalKey}>
      {segments.map((segment) =>
        isStandaloneTool(segment[0].name) ? (
          segment.map((tool) => (
            <ToolCard
              key={tool.id}
              tool={tool}
              getQuestion={getQuestion}
              onReplyQuestion={onReplyQuestion}
              compact={compact}
            />
          ))
        ) : shouldFoldRun(segment.length, display, fold) ? (
          compact ? <CompactToolGroup key={segment[0].id} tools={segment} /> : <ToolRunGroup key={segment[0].id} tools={segment} />
        ) : compact ? (
          segment.map((tool) => <CompactToolLine key={tool.id} tool={tool} />)
        ) : (
          segment.map((tool) => (
            <ToolCard key={tool.id} tool={tool} getQuestion={getQuestion} onReplyQuestion={onReplyQuestion} />
          ))
        ),
      )}
    </div>
  );
});

/** 不参与折叠的工具;browser_repl_reset 只有一条确认说明，紧凑行没有展开入口，所以也走卡片。 */
function isStandaloneTool(name: string): boolean {
  return toolKind(name) === "other" || name === "browser_repl_reset";
}

/** 按连续的可折叠工具切段;非折叠类工具自成一段。 */
function splitToolRuns(tools: ToolTrace[]): ToolTrace[][] {
  const segments: ToolTrace[][] = [];
  let run: ToolTrace[] = [];
  for (const tool of tools) {
    if (isStandaloneTool(tool.name)) {
      if (run.length > 0) segments.push(run);
      run = [];
      segments.push([tool]);
    } else {
      run.push(tool);
    }
  }
  if (run.length > 0) segments.push(run);
  return segments;
}

interface ToolCardProps {
  recordScope?: ToolRecordScope;
  staged?: boolean;
  missingResult?: boolean;
  tool: ToolTrace;
  getQuestion?: QuestionLookup;
  onReplyQuestion?: QuestionReplyHandler;
  compact?: boolean;
}

/** 入口分发:提问和子代理各自有卡片,其余走通用折叠卡片。 */
export const ToolCard = memo(function ToolCard(props: ToolCardProps) {
  useContext(QuestionContext);
  if (props.missingResult || props.tool.activity?.mcp) return <GenericToolCard {...props} />;
  if (props.tool.name === "ask_user_question") {
    return (
      <QuestionCard
        tool={props.tool}
        request={props.getQuestion?.(props.tool.id) ?? null}
        onReply={props.onReplyQuestion ?? (() => undefined)}
        compact={props.compact}
      />
    );
  }
  if (isAgentToolName(props.tool.name)) return <AgentToolCard {...props} />;
  if (props.tool.name === "browser_repl") return <BrowserReplCard {...props} />;
  if (props.staged && (props.tool.name === "web_search" || props.tool.name === "web_fetch")) return <GenericToolCard {...props} />;
  if (props.tool.name === "web_fetch") return null;
  if (props.tool.name === "web_search") return <WebToolCard tool={props.tool} compact={props.compact} />;
  if (props.tool.name === "show_visual") return <VisualToolCard tool={props.tool} />;
  return <GenericToolCard {...props} />;
});

function useExpandSettle(open: boolean) {
  const [settled, setSettled] = useState(open);
  const initial = useRef(true);

  useEffect(() => {
    if (!open) {
      setSettled(false);
      initial.current = false;
      return;
    }
    if (initial.current) {
      initial.current = false;
      setSettled(true);
      return;
    }
    const timer = window.setTimeout(() => setSettled(true), 280);
    return () => window.clearTimeout(timer);
  }, [open]);

  function onTransitionEnd(event: TransitionEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.propertyName !== "grid-template-rows") return;
    if (open) setSettled(true);
  }

  return { settled: open && settled, onTransitionEnd };
}

function ToolCollapse({
  open,
  onTransitionEnd,
  children,
}: {
  open: boolean;
  onTransitionEnd?: (event: TransitionEvent<HTMLDivElement>) => void;
  children: () => ReactNode;
}) {
  return (
    <div className="tool-collapse" onTransitionEnd={onTransitionEnd}>
      <div className="tool-collapse-inner" inert={open ? undefined : true}>
        <LazyMount open={open}>{children}</LazyMount>
      </div>
    </div>
  );
}

function AgentToolCard({ tool, compact = false, recordScope }: ToolCardProps) {
  const [open, setOpen] = useToolExpanded(foldRowId(tool.id), compact);
  const { onTransitionEnd } = useExpandSettle(open);
  const { openAgent } = useAgentWorkspace();
  const roster = useAgentRoster();
  const activity = tool.activity ?? {};
  const live = findAgentInfo(roster, activity.agentId, activity.agentPath);
  const isMessage = tool.name === "send_message";
  const title = agentToolTitle(live, activity, tool.name);
  const profile = live?.customProfile ?? activity.customProfile;
  const mainAgent = isMainRecipient(live, activity);
  const targetId = isMessage && mainAgent ? null : live?.id ?? activity.agentId ?? null;
  const avatarId = profile?.icon ?? targetId ?? activity.agentPath;
  const canOpen = Boolean(targetId);
  const openInPane = (): void => {
    if (targetId) openAgent(targetId);
  };
  const toggle = (): void => setOpen((value) => !value);
  const onTitleClick = canOpen ? openInPane : toggle;
  const summaryLabel = open ? tr("收起", "Collapse") : tr("展开", "Expand");
  const titleText = live ? `${title} · ${agentStatusLabel(live.status)}` : title;
  const summary = <>
    <AgentCallDetails tool={tool} agent={live} />
    {recordScope && <ToolCallRecordDetails scope={recordScope} tool={tool} />}
  </>;

  if (compact) {
    return (
      <div className={`tool-compact-item tool-kind-other agent-compact${open ? " open" : ""}`}>
        <div className="tool-compact-line agent-compact-line" onClick={toggle}>
          <button
            className="agent-compact-toggle is-lead"
            type="button"
            aria-expanded={open}
            title={summaryLabel}
            aria-label={summaryLabel}
          >
            <span className="tool-compact-icon" aria-hidden="true">
              <AgentHeadlineIcon mainAgent={mainAgent} avatarId={avatarId} name={tool.name} />
            </span>
          </button>
          <span className="tool-summary-segments">
            <button
              className={`agent-compact-name${isMessage ? "" : " is-identifier"}`}
              type="button"
              aria-expanded={canOpen ? undefined : open}
              title={canOpen ? trf("在右侧查看 {0}", "Open {0} in pane", live?.name ?? activity.agentPath ?? activity.agentId ?? title) : summaryLabel}
              onClick={(event) => {
                event.stopPropagation();
                onTitleClick();
              }}
            >
              <span className="overflow-fade-text">{title}</span>
            </button>
            <button
              className="agent-compact-toggle is-tail"
              type="button"
              aria-expanded={open}
              title={summaryLabel}
              aria-label={summaryLabel}
            >
              {!isMessage && <AgentTypeLabel className="tool-compact-action" kind={live?.kind ?? activity.agent} profile={profile} />}
              <Icon name="chevron-right" size={12} className="tool-compact-chevron" />
              {live ? (
                <AgentStatusMark status={live.status} />
              ) : (
                <CompactStatus running={tool.status === "running"} />
              )}
            </button>
          </span>
          {/* 耗时排在箭头之后靠右,箭头才不会被耗时的 auto 外边距推到右边。 */}
          <ToolDurationLabel tool={tool} />
        </div>
        <ToolCollapse open={open} onTransitionEnd={onTransitionEnd}>
        {() => <>
          <div className="tool-compact-out agent-compact-out">{summary}</div>
          </>}
      </ToolCollapse>
      </div>
    );
  }

  return (
    <article className={`tool-card tool-kind-other is-task is-${tool.status}${open ? " open" : ""}${canOpen ? " is-openable" : ""}`}>
      <div className="tool-card-top">
        <button
          className="tool-card-head"
          type="button"
          aria-expanded={canOpen ? undefined : open}
          title={canOpen ? titleText : summaryLabel}
          onClick={onTitleClick}
        >
          <span className="tool-card-icon" aria-hidden="true">
            <AgentHeadlineIcon mainAgent={mainAgent} avatarId={avatarId} name={tool.name} size={22} />
          </span>
          <span className="tool-card-main">
            <span className="tool-card-name">{title}</span>
            {!isMessage && <AgentTypeLabel className="tool-kind-label" kind={live?.kind ?? activity.agent} profile={profile} />}
          </span>
          {live ? <AgentStatusMark status={live.status} /> : <StatusMark status={tool.status} compact />}
        </button>
        <button
          className="tool-card-open"
          type="button"
          aria-expanded={open}
          title={summaryLabel}
          aria-label={summaryLabel}
          onClick={toggle}
        >
          <Icon name="chevron-right" size={12} className="tool-chevron" />
        </button>
        {canOpen ? (
          <button
            className="tool-card-open"
            type="button"
            title={tr("在右侧打开运行", "Open run in pane")}
            aria-label={tr("在右侧打开运行", "Open run in pane")}
            onClick={openInPane}
          >
            <Icon name="external" size={12} />
          </button>
        ) : null}
      </div>
      <ToolCollapse open={open} onTransitionEnd={onTransitionEnd}>
        {() => <>
        <div className="tool-card-body agent-summary">
          {summary}
          {canOpen ? (
            <span className="agent-open-hint">
              {live && live.status === "running"
                ? tr("运行中 · 点击查看完整过程", "Running · click to watch")
                : tr("查看完整运行 ↗", "Open full run ↗")}
            </span>
          ) : null}
        </div>
        </>}
      </ToolCollapse>
    </article>
  );
}

function GenericToolCard({ tool, compact = false, recordScope, missingResult }: ToolCardProps) {
  const [open, setOpen] = useToolExpanded(foldRowId(tool.id), compact);
  const preview = useFilePreview();
  const activity = tool.activity ?? {};
  const mcp = activity.mcp;
  const openBackgroundOutput = useContext(OpenBackgroundOutputContext);
  const backgroundRead = !mcp && tool.name === "bash_output";
  const shellRead = backgroundRead && activity.presentation?.kind === "shell" ? activity.presentation : undefined;
  const discovery = !mcp && isMcpDiscoveryTool(tool.name);
  const discoveryServer = discovery ? mcpDiscoveryServer(activity.presentation) : undefined;
  const kind = mcp ? "other" : toolKind(tool.name);
  const skillRead = !mcp && isSkillRead(tool);
  const skillName = skillRead ? skillNameOf(tool) : "";
  const subject = mcp ? { name: mcp.tool, dir: "" } : skillName ? { name: skillName, dir: "" } : subjectOf(kind, activity, tool.name);
  const group = mcp ? null : cardToolGroup(tool.name);
  const planEnded = usePlanEnded(tool.id);
  const planFirst = !missingResult && (tool.name === "update_todos" ? todoFocus(activity.plan) : activity.plan?.[0]);
  const stat = diffStat(activity.diff) ?? streamingStat(activity);
  const lines = kind === "read" ? readLineCount(activity.body) : null;
  const previewPath = kind === "bash" || mcp ? null : activity.path?.trim() || null;
  const canPreview = Boolean(preview && previewPath);
  const bashIntent = !mcp && kind === "bash" ? bashIntentDisplay(activity.command) : null;
  const status = missingResult ? "unrecorded" : tool.status;

  return (
    <article className={`tool-card tool-kind-${kind}${mcp || discovery ? " is-mcp" : ""}${bashIntent ? " is-intent" : ""}${group ? ` tool-group-${group}` : ""} is-${status}${open ? " open" : ""}`}>
      <div className="tool-card-top">
        <button
          className="tool-card-head"
          type="button"
          aria-expanded={open}
          title={mcp ? `${mcp.server} · ${mcp.tool}` : activity.command || activity.path || kindLabels[kind]}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="tool-card-icon" aria-hidden="true">
            {mcp || discovery ? <Icon name="mcp" size={14} /> : <GroupIcon name={tool.name} fallback={<KindIcon kind={kind} command={activity.command} skill={skillRead} />} />}
          </span>
          <span className="tool-summary-segments">
            <span className="tool-kind-label"><span className="tool-summary-text">{mcp || discovery ? "MCP" : skillRead ? tr("技能", "Skill") : bashIntent?.label ?? toolLabel(tool.name, kind)}</span></span>
            <span className="tool-card-main">
              <span className={`tool-card-name${subject.dir ? "" : " grow"}${subjectIsCode(kind, activity) ? " is-code" : ""}${planFirst ? " has-plan-icon" : ""}`}>
                {planFirst ? <PlanStatusIcon status={planFirst.status} ended={planEnded} className="plan-status-inline" /> : null}
                <span className={planFirst ? "tool-summary-text tool-card-name-text" : "tool-summary-text"}>{subject.name}</span>
              </span>
              {subject.dir ? <span className={`tool-card-dir${kind === "read" || kind === "edit" || kind === "write" || bashIntent?.kind === "delete" ? " is-file-path" : ""}`}><span className="tool-summary-text">{subject.dir}</span></span> : null}
            </span>
            {mcp || discoveryServer ? <span className="tool-mcp-source" aria-label={trf("MCP 服务器：{0}", "MCP server: {0}", (mcp?.server ?? discoveryServer)!)}><span className="overflow-fade-text">{mcp?.server ?? discoveryServer}</span></span> : null}
            {missingResult ? <span className="tool-lines">{tr("结果未记录", "Result not recorded")}</span> : stat ? (
              <span className="tool-stat">
                {stat.added > 0 ? <span className="tool-stat-add">+{stat.added}</span> : null}
                {stat.removed > 0 ? <span className="tool-stat-del">−{stat.removed}</span> : null}
              </span>
            ) : lines !== null ? (
              <span className="tool-lines">{trf("{0} 行", "{0} lines", lines)}</span>
            ) : null}
            {kind === "write" && status === "done" ? <span className="tool-file-created-dot" aria-hidden="true" /> : null}
            {bashIntent?.kind === "delete" && status === "done" ? <span className="tool-file-created-dot is-deleted" aria-hidden="true" /> : null}
          </span>
          {!compact && !missingResult && <StatusMark status={tool.status} />}
          <Icon name="chevron-right" size={12} className="tool-chevron" />
          {compact ? <ToolDurationLabel tool={tool} /> : null}
          {compact && !missingResult && <StatusMark status={tool.status} compact />}
        </button>
        {canPreview ? (
          <button
            className="tool-card-open"
            type="button"
            title={tr("在侧栏预览", "Preview in sidebar")}
            aria-label={`${tr("预览", "Preview")} ${subject.name}`}
            onClick={() => preview?.openFile(previewPath ?? "")}
          >
            <Icon name="eye" size={12} />
          </button>
        ) : null}
      </div>
      <ToolCollapse open={open}>
        {() => <>
        <div className="tool-card-body">
          {missingResult ? <ScrollFade className="tool-details-scroll" ariaLabel={tr("工具详情，可在区域内滚动", "Tool details, scrollable")}>
            <ToolCallDetails activity={activity} toolName={tool.name} />
            {activity.diff && <pre className="tool-result-raw-text">{activity.diff}</pre>}
          </ScrollFade> : backgroundRead ? <BashView
            onDetails={openBackgroundOutput && tool.status !== "running" ? () => openBackgroundOutput(tool) : undefined}
            command={shellRead?.shell.command ?? activity.command}
            output={tool.status === "error" ? activity.body : shellRead ? shellRead.output : tool.status === "running" ? undefined : activity.body}
            running={tool.status === "running"}
            failed={tool.status === "error" || processFailed(shellRead?.shell.status, shellRead?.shell.exitCode)}
          /> : mcp ? <McpToolDetails tool={tool} recordScope={recordScope} /> : kind === "bash" && !activity.presentation ? <ToolBody kind={kind} activity={activity} status={tool.status} toolName={tool.name} toolId={tool.id} /> : <ScrollFade
            className="tool-details-scroll"
            ariaLabel={tr("工具详情，可在区域内滚动", "Tool details, scrollable")}
          >
            <ToolBody kind={kind} activity={activity} status={tool.status} toolName={tool.name} toolId={tool.id} />
          </ScrollFade>}
          {(!mcp || missingResult) && recordScope && <ToolCallRecordDetails scope={recordScope} tool={tool} />}
        </div>
        </>}
      </ToolCollapse>
    </article>
  );
}

/** `tab.snapshot()` 的结果:页面标题和地址在上,下面一行一个元素(角色 + 名称),引用编号只作弱提示。 */
function BrowserSnapshotView({ snapshot }: { snapshot: NonNullable<ReturnType<typeof parsePageSnapshot>> }) {
  return (
    <div className="browser-snapshot">
      {snapshot.title || snapshot.url ? (
        <div className="browser-snapshot-head">
          {snapshot.title ? <strong>{snapshot.title}</strong> : null}
          {snapshot.url ? <span>{snapshot.url}</span> : null}
        </div>
      ) : null}
      <ul className="browser-snapshot-list" aria-label={trf("页面元素，共 {0} 个", "Page elements, {0} total", snapshot.nodes.length)}>
        {snapshot.nodes.map((node, index) => (
          <li key={index} title={node.ref}>
            <code className="browser-snapshot-role">{node.role}</code>
            <span className="browser-snapshot-name">{node.name}</span>
          </li>
        ))}
      </ul>
      {snapshot.extra.length > 0 ? <pre className="browser-snapshot-extra">{snapshot.extra.join("\n")}</pre> : null}
    </div>
  );
}

function BrowserOutput({ output, tool }: { output: string; tool: ToolTrace }) {
  const activity = tool.activity;
  const presentation = activity?.presentation;
  const parts = useMemo(() => {
    if (tool.status === "error") return undefined;
    if (presentation?.kind === "json") return [{ body: output, presentation }];
    return browserResultJsonParts(output)?.map(({ body, ...result }) => ({
      body, presentation: { kind: "json", version: 1, source: "result", ...result } as const,
    }));
  }, [output, presentation, tool.status]);
  if (!parts) return <pre className="browser-call-text">{output || tr("执行失败", "Execution failed")}</pre>;
  return <>{parts.map(({ body, presentation }, index) => {
    const snapshot = parsePageSnapshot(presentation.value);
    return snapshot ? <BrowserSnapshotView key={index} snapshot={snapshot} />
      : <ToolResultDetails key={index} activity={{ ...activity, body: body || undefined, presentation }} status={tool.status} toolName={tool.name} />;
  })}</>;
}

/**
 * Browser REPL 专属样式:不再显示一行 `browser_repl`,而是把代码归纳成「打开 → 截图」这样的动作芯片,
 * 展开后是 REPL 代码、文字输出和带地址栏的截图缩略图。
 */
function BrowserReplCard({ tool, compact = false, recordScope }: ToolCardProps) {
  const [open, setOpen] = useToolExpanded(foldRowId(tool.id), compact);
  const [zoomed, setZoomed] = useState<number | null>(null);
  const activity = tool.activity ?? {};
  const running = tool.status === "running";
  const failed = tool.status === "error";
  const steps = useMemo(() => summarizeBrowserCode(activity.command), [activity.command]);
  const { screenshots, output } = useMemo(() => splitBrowserBody(activity.body), [activity.body]);
  const url = useMemo(() => lastBrowserUrl(activity.command), [activity.command]);
  const preview = firstCodeLine(activity.command);

  return (
    <article className={`browser-call${compact ? " is-compact" : ""} is-${tool.status}${open ? " open" : ""}`}>
      <button
        className="browser-call-head"
        type="button"
        aria-expanded={open}
        aria-label={open ? tr("收起浏览器调用", "Hide browser call") : tr("展开浏览器调用", "Show browser call")}
        title={preview || "Browser REPL"}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="browser-call-badge" aria-hidden="true">
          <Icon name="globe" size={14} />
        </span>
        <span className="tool-summary-segments">
          <BrowserHeadlineSteps steps={steps} />
          {screenshots.length > 0 ? (
            <span className="browser-call-shots" aria-label={trf("{0} 张截图", "{0} screenshots", screenshots.length)}>
              <Icon name="eye" size={12} />
              {screenshots.length}
            </span>
          ) : null}
        </span>
        <Icon name="chevron-right" size={12} className="tool-compact-chevron browser-call-chevron" />
        <ToolDurationLabel tool={tool} />
        {compact ? <CompactStatus running={running} /> : <StatusMark status={tool.status} />}
      </button>
      <ToolCollapse open={open}>
        {() => (
          <div className="browser-call-body">
            {activity.command ? (
              <ScrollFade className="tool-details-scroll" ariaLabel={tr("浏览器脚本，可在区域内滚动", "Browser script, scrollable")}>
                <pre className="browser-call-code"><span className="browser-call-prompt" aria-hidden="true">›</span>{activity.command}</pre>
              </ScrollFade>
            ) : null}
            {output || activity.presentation?.kind === "json" ? (
              <div className={`browser-call-output${failed ? " failed" : ""}`}>
                <ScrollFade className="tool-details-scroll" contentClassName="browser-output-parts" ariaLabel={tr("浏览器输出，可在区域内滚动", "Browser output, scrollable")}>
                  <BrowserOutput output={output} tool={tool} />
                </ScrollFade>
              </div>
            ) : running ? (
              <div className="browser-call-wait">{tr("正在执行", "Running…")}</div>
            ) : !screenshots.length ? (
              <div className="browser-call-wait">{tr("无输出", "No output")}</div>
            ) : null}
            {recordScope && <ToolCallRecordDetails scope={recordScope} tool={tool} />}
            {screenshots.length > 0 ? (
              <div className="browser-call-frames">
                {screenshots.map((src, index) => (
                  <figure className={`browser-call-frame${zoomed === index ? " zoomed" : ""}`} key={index}>
                    <div className="browser-call-chrome" aria-hidden="true">
                      <span /><span /><span />
                      <em>{url ? url.replace(/^https?:\/\//, "") : "Browser"}</em>
                    </div>
                    <button
                      className="browser-call-shot"
                      type="button"
                      title={zoomed === index ? tr("缩小", "Shrink") : tr("放大", "Enlarge")}
                      onClick={() => setZoomed((value) => (value === index ? null : index))}
                    >
                      <img src={src} alt={tr("浏览器截图", "Browser screenshot")} />
                    </button>
                  </figure>
                ))}
              </div>
            ) : null}
          </div>
        )}
      </ToolCollapse>
    </article>
  );
}

/** 分组节点每次渲染都会新建 tools 数组;内容没变(同长度、同一批工具对象)时不必重渲染整组。 */
function sameTools(previous: readonly ToolTrace[], next: readonly ToolTrace[]): boolean {
  return previous === next || (previous.length === next.length && previous.every((tool, index) => tool === next[index]));
}

/** 一组连续工具的折叠卡片,展开后内部还是原来的 ToolCard。 */
export const ToolRunGroup = memo(function ToolRunGroup({ tools }: { tools: ToolTrace[] }) {
  const [open, setOpen] = useState(false);
  // 折叠时跟踪最新一个还在跑(或最后一个)的工具,让标题行保持实时。
  const current =
    [...tools].reverse().find((tool) => tool.status === "running") ?? tools[tools.length - 1];
  const activity = current.activity ?? {};
  const kindCounts = new Map<ToolKind, number>();
  for (const tool of tools) {
    const kind = toolKind(tool.name);
    kindCounts.set(kind, (kindCounts.get(kind) ?? 0) + 1);
  }
  const uniform = kindCounts.size === 1 ? [...kindCounts.keys()][0] : null;
  const failed = tools.filter((tool) => tool.status === "error").length;
  const stat = totalDiffStat(tools);
  const subject = subjectOf(toolKind(current.name), activity, current.name);
  const currentIntent = toolKind(current.name) === "bash" ? bashIntentDisplay(activity.command) : null;
  const subjectText = currentIntent
    ? [currentIntent.label, currentIntent.name, currentIntent.dir].filter(Boolean).join(" ")
    : subject.name;
  const detail = activity.command?.trim() || activity.path?.trim() || "";
  const breakdown = [...kindCounts].map(([kind, count]) => `${toolKindLabel(kind)} ×${count}`).join(" · ");

  return (
    <article
      className={`tool-run tool-kind-${uniform ?? "other"}${open ? " open" : ""}${
        current.status === "running" ? " is-running" : ""
      }`}
    >
      <button
        className="tool-run-head"
        type="button"
        aria-expanded={open}
        title={detail ? `${breakdown}\n${detail}` : breakdown}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="tool-card-icon" aria-hidden="true">
          {uniform ? <KindIcon kind={uniform} command={uniform === "bash" && tools.every((tool) => bashIntentDisplay(tool.activity?.command)?.kind === currentIntent?.kind) ? activity.command : undefined} /> : <Icon name="stack" size={14} />}
        </span>
        <span className="tool-kind-label"><span className="tool-summary-text">{uniform ? toolKindLabel(uniform) : tr("工具", "Tools")}</span></span>
        <span className="tool-run-count"><span className="tool-summary-text">×{tools.length}</span></span>
        <span className="tool-run-subject"><span className="tool-summary-text">{subjectText}</span></span>
        {failed > 0 ? <span className="tool-run-failed">{trf("{0} 失败", "{0} failed", failed)}</span> : null}
        {stat ? (
          <span className="tool-stat">
            {stat.added > 0 ? <span className="tool-stat-add">+{stat.added}</span> : null}
            {stat.removed > 0 ? <span className="tool-stat-del">−{stat.removed}</span> : null}
          </span>
        ) : null}
        <StatusMark status={current.status === "running" ? "running" : failed > 0 ? "error" : "done"} />
        <Icon name="chevron-right" size={12} className="tool-run-chevron" />
      </button>
      <ToolCollapse open={open}>
        {() => <>
        <div className="tool-run-body">
          {tools.map((tool) => (
            <ToolCard key={tool.id} tool={tool} />
          ))}
        </div>
        </>}
      </ToolCollapse>
    </article>
  );
}, (previous, next) => sameTools(previous.tools, next.tools));

/** 紧凑模式:同一段超过 1 个工具时折叠成一行摘要,点击展开逐行明细。 */
export const CompactToolGroup = memo(function CompactToolGroup({ tools, sequenceId = tools[0]?.id }: { tools: ToolTrace[]; sequenceId?: string }) {
  const [open, setOpen] = useToolExpanded(foldSequenceId(sequenceId));
  const details = useToolProcessDetails();
  const duration = useToolsDuration(tools);
  const running = tools.some((tool) => tool.status === "running");
  const failed = tools.filter((tool) => tool.status === "error").length;
  const parts = compactSummaryParts(tools);
  const stat = totalDiffStat(tools);
  const uniform = parts.length === 1 ? parts[0].kind : null;
  const labelParts = compactLabelParts(tools);
  const label = labelParts.map((part) => compactPartLabel(part)).join(" · ");
  // bash 里混着列目录、搜索等不同含义时,每行仍要自己的动作词和图标。
  const mixedBash = uniform === "bash" && labelParts.length > 1;
  // 读文件里混着技能说明(SKILL.md)时同理,技能行要保留自己的动作词和图标。
  const mixedRead = uniform === "read" && labelParts.length > 1;
  const allSkills = labelParts.length === 1 && labelParts[0].kind === "skill";
  const fileTools = tools.filter((tool) => toolCompactKind(tool.name) === uniform && tool.activity?.path);
  const uniqueFileTools = fileTools.filter((tool, index) => (
    fileTools.findIndex((candidate) => candidate.activity?.path?.replaceAll("\\", "/") === tool.activity?.path?.replaceAll("\\", "/")) === index
  ));
  const samples = uniform === "bash"
    ? []
    : uniqueFileTools.map((tool) => splitPath(tool.activity?.path ?? "").name).slice(0, 2);
  const extraSamples = Math.max(0, uniqueFileTools.length - samples.length);
  const firstBash = uniform === "bash" ? subjectOf("bash", tools[0]?.activity ?? {}, "bash") : null;
  const sampleLabel = firstBash
    ? [firstBash.name, firstBash.dir].filter(Boolean).join(" ")
    : samples.length > 0
      ? `${samples.join(", ")}${extraSamples > 0 ? ` +${extraSamples}` : ""}`
      : "";
  const accessibleLabel = sampleLabel ? `${label} · ${sampleLabel}` : label;
  const fileDiffGroup = uniform === "edit" || uniform === "write";

  return (
    <div
      className={`tool-compact-group tool-kind-${uniform ?? "other"}${open ? " open" : ""}${
        running ? " is-running" : ""
      }`}
    >
      <button
        className="tool-compact-summary"
        type="button"
        aria-expanded={open}
        title={accessibleLabel}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="tool-compact-icon" aria-hidden="true">
          {uniform ? <KindIcon kind={uniform} command={uniform === "bash" ? tools[0]?.activity?.command : undefined} skill={allSkills} /> : <Icon name="stack" size={14} />}
        </span>
        <span className="tool-summary-segments">
          <span className="tool-compact-label">{label}</span>
          {sampleLabel && !(open && fileDiffGroup) ? <span className={`tool-compact-sample${firstBash && subjectIsCode("bash", tools[0]?.activity ?? {}) ? " is-code" : ""}`}>{sampleLabel}</span> : null}
          {failed > 0 ? <span className="tool-compact-failed">{trf("{0} 失败", "{0} failed", failed)}</span> : null}
          {stat && !(open && fileDiffGroup) ? (
            <span className="tool-compact-stat">
              {stat.added > 0 ? <span className="tool-stat-add">+{stat.added}</span> : null}
              {stat.removed > 0 ? <span className="tool-stat-del">−{stat.removed}</span> : null}
            </span>
          ) : null}
        </span>
        <Icon name="chevron-right" size={12} className="tool-compact-chevron" />
        {details ? (
          <span className="tool-compact-steps">
            {trf("{0} 步", "{0} steps", tools.length)}<DurationLabel duration={duration} />
          </span>
        ) : null}
        {running ? <ActivityIndicator /> : null}
      </button>
      <ToolCollapse open={open}>
        {() => <>
        <div className="tool-compact-lines">
          {tools.map((tool) => (
            <CompactToolLine key={tool.id} tool={tool} hideAction={Boolean(uniform) && !mixedBash && !mixedRead} hideIcon={Boolean(uniform) && !mixedBash && !mixedRead} />
          ))}
        </div>
        </>}
      </ToolCollapse>
    </div>
  );
}, (previous, next) => previous.sequenceId === next.sequenceId && sameTools(previous.tools, next.tools));

function compactPartLabel({ kind, count }: CompactLabelPart): string {
  if (kind === "list") return trf("已列出 {0} 个目录", count === 1 ? "Listed {0} directory" : "Listed {0} directories", count);
  if (kind === "search") return trf("已搜索 {0} 次", count === 1 ? "Ran {0} search" : "Ran {0} searches", count);
  if (kind === "edit") return trf("已编辑 {0} 个文件", count === 1 ? "Edited {0} file" : "Edited {0} files", count);
  if (kind === "write") return trf("已创建 {0} 个文件", count === 1 ? "Created {0} file" : "Created {0} files", count);
  if (kind === "delete") return trf("已删除 {0} 个文件", count === 1 ? "Deleted {0} file" : "Deleted {0} files", count);
  if (kind === "read") return trf("已读取 {0} 个文件", count === 1 ? "Read {0} file" : "Read {0} files", count);
  if (kind === "skill") return trf("已读取 {0} 个技能", count === 1 ? "Read {0} skill" : "Read {0} skills", count);
  return trf("已运行 {0} 条命令", count === 1 ? "Ran {0} command" : "Ran {0} commands", count);
}

/** 紧凑模式的一行:文件名打开右侧预览，增减行数和箭头展开差异，bash 点击整行展开输出。 */
export const CompactToolLine = memo(function CompactToolLine({
  tool,
  recordScope,
  hideAction = false,
  hideIcon = false,
}: {
  tool: ToolTrace;
  recordScope?: ToolRecordScope;
  hideAction?: boolean;
  hideIcon?: boolean;
}) {
  const preview = useFilePreview();
  const [open, setOpen] = useToolExpanded(foldRowId(tool.id));
  // 流式写入期间用户主动折叠 diff;流式结束后清除,下次再写入时重新自动展开。
  const [streamCollapsed, setStreamCollapsed] = useState(false);
  const streamActive = tool.status === "running" && Boolean(tool.activity?.streaming);
  useEffect(() => {
    if (!streamActive) setStreamCollapsed(false);
  }, [streamActive]);
  const toolDuration = useToolDuration(tool);
  const elapsedSeconds = useRunningSeconds(tool);
  const kind = toolKind(tool.name);
  const skillRead = isSkillRead(tool);
  const skillName = skillRead ? skillNameOf(tool) : "";
  if (tool.name === "browser_repl") return <BrowserReplCard tool={tool} compact recordScope={recordScope} />;
  const activity = tool.activity ?? {};
  const subject = subjectOf(kind, activity, tool.name);
  const bashIntent = kind === "bash" ? bashIntentDisplay(activity.command) : null;
  // 后台启动的 bash 返回的是 shell 快照，不是命令输出。
  const backgroundStart = kind === "bash" && activity.presentation?.kind === "shell";
  const stat = diffStat(activity.diff) ?? streamingStat(activity);
  const running = tool.status === "running";
  const failed = tool.status === "error";
  const fileChange = kind === "edit" || kind === "write";
  const hasFileDetails = fileChange || Boolean(recordScope);
  const hasCompactDiff = fileChange && Boolean(activity.diff) && !failed;
  // 参数还在流式生成时自动展开 diff，让内容边写边出现；用户折叠过则尊重折叠。
  const streamingNow = running && Boolean(activity.streaming);
  const detailOpen = streamingNow && hasCompactDiff ? !streamCollapsed : open;
  // 流式期间 detailOpen 不一定等于 open,所以按当前实际显示的状态取反。
  const toggleDetail = (): void => {
    setOpen(!detailOpen);
    setStreamCollapsed(detailOpen);
  };
  const isDiffPreview = hasCompactDiff && detailOpen;
  const previewPath = kind === "bash" ? null : activity.path?.trim() || null;
  const fileIconPath = kind === "bash" ? null : previewPath ?? subject.name;
  const canPreview = Boolean(preview && previewPath);

  if (kind === "bash") {
    return (
      <div className={`tool-compact-item tool-kind-bash${open ? " open" : ""}`}>
        <button
          className="tool-compact-line"
          type="button"
          aria-expanded={open}
          aria-label={open ? tr("收起命令和输出", "Hide command and output") : tr("展开命令和输出", "Show command and output")}
          title={activity.command?.trim() || subject.name}
          onClick={() => setOpen((value) => !value)}
        >
          {!hideIcon ? (
            <span className="tool-compact-icon" aria-hidden="true">
              <KindIcon kind={kind} command={activity.command} />
            </span>
          ) : null}
          <span className="tool-summary-segments">
            {!hideAction ? <span className="tool-compact-action">{backgroundStart ? tr("已在后台运行", "Ran in background") : elapsedSeconds !== null ? trf("命令已运行 {0} 秒", "Command running for {0}s", elapsedSeconds) : bashIntent?.action ?? ranAction(toolDuration)}</span> : null}
            {bashIntent?.kind === "delete" ? (
              <>
                {bashIntent.path ? <FileTypeIcon path={bashIntent.path} /> : null}
                <span className="tool-compact-name is-static overflow-fade-text">{bashIntent.name}</span>
                {bashIntent.dir ? <span className="tool-compact-dir is-file-path">{bashIntent.dir}</span> : null}
              </>
            ) : <BashSubject activity={activity} />}
            {bashIntent?.kind === "delete" && tool.status === "done" ? <span className="tool-file-created-dot is-deleted" aria-hidden="true" /> : null}
          </span>
          <Icon name="chevron-right" size={12} className="tool-compact-chevron" />
          <ToolDurationLabel tool={tool} />
          <CompactStatus running={running} />
        </button>
        <ToolCollapse open={open}>
        {() => <>
          <div className="tool-compact-out">
            {activity.presentation ? (
              <ScrollFade className="tool-details-scroll" ariaLabel={tr("命令和输出，可在区域内滚动", "Command and output, scrollable")}>
                <ToolResultDetails activity={activity} status={tool.status} toolName={tool.name} />
              </ScrollFade>
            ) : <BashView command={activity.command} output={activity.body} running={running} failed={failed} />}
            {recordScope && <ToolCallRecordDetails scope={recordScope} tool={tool} />}
          </div>
          </>}
      </ToolCollapse>
      </div>
    );
  }

  const visibleStat = isDiffPreview ? null : stat;
  const added = visibleStat?.added ? `+${visibleStat.added}` : "";
  const removed = visibleStat?.removed ? `−${visibleStat.removed}` : "";
  const statText = [added, removed].filter(Boolean).join(" ");
  const statBadge = visibleStat ? (
    <span className="tool-compact-stat">
      {added ? <span className="tool-stat-add">{added}</span> : null}
      {removed ? <span className="tool-stat-del">{removed}</span> : null}
    </span>
  ) : null;
  const detailLabel = fileChange
    ? detailOpen ? tr("收起文件差异", "Hide file diff") : tr("展开文件差异", "Show file diff")
    : detailOpen ? tr("收起", "Collapse") : tr("展开", "Expand");

  return (
    <div className={`tool-compact-item tool-kind-${kind}${hasFileDetails && detailOpen ? " open" : ""}`}>
      <div className="tool-compact-line">
        {!hideIcon ? (
          <span className="tool-compact-icon" aria-hidden="true">
            <KindIcon kind={kind} skill={skillRead} />
          </span>
        ) : null}
        <span className="tool-summary-segments">
          {!hideAction ? (
            hasFileDetails ? (
              <button
                className="tool-compact-text-toggle tool-compact-action-toggle"
                type="button"
                aria-expanded={detailOpen}
                onClick={toggleDetail}
              >
                <span className="tool-compact-action">{compactAction(kind, running && Boolean(activity.streaming), skillRead, skillName)}</span>
              </button>
            ) : (
              <span className="tool-compact-action">{compactAction(kind, running && Boolean(activity.streaming), skillRead, skillName)}</span>
            )
          ) : null}
          {fileIconPath ? <FileTypeIcon path={fileIconPath} /> : null}
          {canPreview ? (
            <button
              className="tool-compact-name"
              type="button"
              title={`${tr("预览", "Preview")} ${previewPath ?? ""}`}
              onClick={() => preview?.openFile(previewPath ?? "")}
            >
              <span className="overflow-fade-text">{skillName || subject.name}</span>
            </button>
          ) : (
            <span className="tool-compact-name is-static overflow-fade-text">{skillName || subject.name}</span>
          )}
          {skillName ? <span className="tool-compact-action">{skillActionParts().after}</span> : null}
          {skillName ? null : hasFileDetails && subject.dir ? (
            <button
              className="tool-compact-text-toggle tool-compact-path-toggle is-file-path"
              type="button"
              aria-expanded={detailOpen}
              title={subject.dir}
              onClick={toggleDetail}
            >
              <span className="tool-compact-dir">{subject.dir}</span>
            </button>
          ) : !hasFileDetails ? (
            <span className={`tool-compact-dir${kind === "read" ? " is-file-path" : ""}`}>{subject.dir}</span>
          ) : null}
          {hasFileDetails ? (
            <button
              className="tool-compact-detail-toggle"
              type="button"
              aria-expanded={detailOpen}
              aria-label={statText ? `${detailLabel} (${statText})` : detailLabel}
              title={fileChange ? detailOpen ? tr("收起差异", "Hide diff") : tr("查看差异", "View diff") : detailLabel}
              onClick={toggleDetail}
            >
              {statBadge}
              {kind === "write" && tool.status === "done" ? <span className="tool-file-created-dot" aria-hidden="true" /> : null}
              <Icon name="chevron-right" size={12} className="tool-compact-chevron" />
            </button>
          ) : statBadge}
        </span>
        <ToolDurationLabel tool={tool} />
        <CompactStatus running={running} />
      </div>
      {hasFileDetails ? (
        <ToolCollapse open={detailOpen}>
        {() => <>
          <div className={`tool-compact-file-detail${isDiffPreview ? " has-diff-preview" : ""}`}>
            {hasCompactDiff && activity.diff ? (
              <CompactDiffCard
                fileName={subject.name}
                filePath={previewPath ?? undefined}
                diff={activity.diff}
                note={activity.body}
                streaming={streamingNow}
                showLineNumbers={kind !== "edit" || !activity.streaming}
              />
            ) : (
              <ScrollFade className="tool-details-scroll" ariaLabel={tr("工具详情，可在区域内滚动", "Tool details, scrollable")}>
                <ToolBody kind={kind} activity={activity} status={tool.status} toolName={tool.name} toolId={tool.id} />
              </ScrollFade>
            )}
            {recordScope && <ToolCallRecordDetails scope={recordScope} tool={tool} />}
          </div>
          </>}
      </ToolCollapse>
      ) : null}
    </div>
  );
});

/** 参数还在流式生成时的行数：+新增 −删除，随内容增长，完成后由真实 diff 取代。 */
function streamingStat(activity: ToolActivity): { added: number; removed: number } | null {
  const streaming = activity.streaming;
  if (!streaming || (streaming.added === 0 && streaming.removed === 0)) return null;
  return streaming;
}

/** 普通命令耗时超过 3 秒时，把耗时（四舍五入到秒）写进动作文案。 */
function ranAction(durationMs: number | null): string {
  if (durationMs === null || durationMs <= 3000) return tr("已运行", "Ran");
  return trf("已在 {0} 秒内运行", "Ran in {0}s", Math.round(durationMs / 1000));
}

/** 「已读取 {技能名} 技能」拆成技能名前后两段,技能名本身单独渲染成可点击的文件名。 */
function skillActionParts(): { before: string; after: string } {
  const marker = "\u0000";
  const [before = "", after = ""] = trf("已读取 {0} 技能", "Read {0} skill", marker).split(marker);
  return { before: before.trim(), after: after.trim() };
}

function compactAction(kind: ToolKind, streaming = false, skill = false, skillName = ""): string {
  if (skill) return skillName ? skillActionParts().before : tr("已读取技能", "Read skill");
  if (streaming && kind === "write") return tr("正在创建", "Creating");
  if (streaming && kind === "edit") return tr("正在编辑", "Editing");
  if (kind === "write") return tr("已创建", "Created");
  if (kind === "edit") return tr("已编辑", "Edited");
  if (kind === "read") return tr("已读取", "Read");
  return tr("已运行", "Ran");
}

/** Only running calls show a status indicator; finished calls take no space. */
function CompactStatus({ running }: { running: boolean }) {
  const key = running ? "running" : "done";
  return <ContentSwap inline hideWhenEmpty className={`tool-status-swap compact is-${key}`} motionKey={key}>
    {running ? <ActivityIndicator /> : null}
  </ContentSwap>;
}

function CompactDiffCard({ fileName, filePath, diff, note, streaming = false, showLineNumbers = true }: { fileName: string; filePath?: string; diff: string; note?: string; streaming?: boolean; showLineNumbers?: boolean }) {
  const [copied, setCopied] = useState(false);
  const stat = diffStat(diff);

  return (
    <section className="compact-diff-card" aria-label={trf("{0} 的文件差异", "{0} file diff", fileName)}>
      <header className="compact-diff-card-head">
        {filePath
          ? <button
              className="compact-diff-card-name is-link"
              type="button"
              title={trf("在{0}中显示", "Show in {0}", fileManagerName(window.vela?.platform ?? "darwin"))}
              onClick={() => { void window.vela?.revealFile(filePath).catch(() => undefined); }}
            ><span className="overflow-fade-text">{fileName}</span></button>
          : <span className="compact-diff-card-name overflow-fade-text" title={fileName}>{fileName}</span>}
        {stat ? (
          <span className="compact-diff-card-stat">
            {stat.added > 0 ? <span className="tool-stat-add">+{stat.added}</span> : null}
            {stat.removed > 0 ? <span className="tool-stat-del">-{stat.removed}</span> : null}
          </span>
        ) : null}
        <button
          className="compact-diff-card-copy"
          type="button"
          aria-label={copied ? tr("已复制差异", "Diff copied") : tr("复制差异", "Copy diff")}
          title={copied ? tr("已复制", "Copied") : tr("复制差异", "Copy diff")}
          onClick={() => {
            void navigator.clipboard.writeText(diff).then(
              () => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1400);
              },
              () => setCopied(false),
            );
          }}
        >
          {copied ? <Icon name="check" size={14} /> : <Icon name="copy" size={14} />}
        </button>
      </header>
      {note ? <ToolMarkdown text={note} className="compact-diff-card-note" /> : null}
      <CompactDiffView diff={diff} path={filePath} followEnd={streaming} showLineNumbers={showLineNumbers} />
    </section>
  );
}

/** 紧凑 diff 保留改动附近的上下文,长段未改内容自动折叠。 */
function CompactDiffView({ diff, path, followEnd = false, showLineNumbers = true }: { diff: string; path?: string; followEnd?: boolean; showLineNumbers?: boolean }) {
  return (
    <ScrollFade
      followEnd={followEnd}
      fade={false}
      lockAxis
      className="compact-diff-scroll-shell"
      contentClassName="compact-diff-scroll-content"
      ariaLabel={tr("文件差异，可在区域内滚动", "File diff, scrollable")}
    >
      <DiffView diff={diff} path={path} compact focusFirstChange={!followEnd} showLineNumbers={showLineNumbers} streaming={followEnd} />
    </ScrollFade>
  );
}

/** 任务结束时停在进行中的那一项:实线外圈,中间三个点;还没开始的待办保持虚线圈。 */
type PlanMarkStatus = ExecutionItemStatus | "stopped";

function planMarkStatus(status: ExecutionItemStatus, ended: boolean): PlanMarkStatus {
  return ended && status === "in_progress" ? "stopped" : status;
}

/** 执行项的标记,与运行视图待办清单一致:待办虚线圈、进行中转圈、完成实心勾、结束时停在进行中的实线圈加三点。 */
export function PlanStatusIcon({ status, ended = false, className }: { status: ExecutionItemStatus; ended?: boolean; className?: string }) {
  const mark = planMarkStatus(status, ended);
  return (
    <span
      className={`run-todo-mark plan-status-icon${className ? ` ${className}` : ""}`}
      data-status={mark}
      aria-hidden="true"
    >
      {mark === "completed" ? <Icon name="check" size={10} /> : mark === "stopped" ? <PlanEndedDots /> : null}
    </span>
  );
}

export function PlanEndedDots() {
  return <Icon name="more" size={12} />;
}

/** update_plan / update_todos 展开后的清单:与运行视图待办清单同一套标记和文字样式。 */
function PlanChecklist({ items, ended }: { items: ToolPlanItem[]; ended: boolean }) {
  return (
    <div className="plan-checklist run-todo-list" role="list">
      {items.map((item, index) => (
        <div className="plan-checklist-item" data-status={planMarkStatus(item.status, ended)} role="listitem" key={`${index}-${item.text}`}>
          <PlanStatusIcon status={item.status} ended={ended} />
          <span className="plan-checklist-text run-todo-text">{item.text}</span>
        </div>
      ))}
    </div>
  );
}

function ToolMarkdown({ text, className = "tool-note" }: { text: string; className?: string }) {
  return <div className={`tool-markdown ${className}`}><Markdown text={text} /></div>;
}

function ToolBody({
  kind,
  activity,
  status,
  toolName,
  toolId,
}: {
  kind: ToolKind;
  activity: ToolActivity;
  status: ToolTrace["status"];
  toolName?: string;
  toolId?: string;
}) {
  const planEnded = usePlanEnded(toolId);
  if (activity.presentation) return <ToolResultDetails activity={activity} status={status} toolName={toolName} />;
  if (needsRawResultFallback(toolName, status, Boolean(activity.presentation))) return <RawToolResult activity={activity} status={status} />;
  if (kind === "browser") {
    const body = activity.body ?? "";
    const pattern = /!\[Browser screenshot\]\((data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+)\)/g;
    const screenshots = [...body.matchAll(pattern)].map((match) => match[1]);
    const output = body.replace(pattern, "").trim();
    return <>
      {activity.command ? <pre className="tool-note">{activity.command}</pre> : null}
      {output ? <ToolMarkdown text={output} /> : null}
      {screenshots.map((src, index) => <img key={index} src={src} alt={tr("浏览器截图", "Browser screenshot")} style={{ maxWidth: "100%", height: "auto" }} />)}
    </>;
  }
  if (kind === "bash") {
    return (
      <BashView
        command={activity.command}
        output={activity.body}
        running={status === "running"}
        failed={status === "error"}
      />
    );
  }
  if (status === "error") {
    return <ToolMarkdown className="tool-error" text={activity.body ? localizeError(activity.body) : tr("执行失败", "Execution failed")} />;
  }
  if (activity.plan && activity.plan.length > 0) return <PlanChecklist items={activity.plan} ended={planEnded} />;
  if (kind === "read") return <ReadView body={activity.body} running={status === "running"} />;
  if (kind === "edit" || kind === "write") {
    return (
      <>
        {activity.body && activity.diff ? <ToolMarkdown text={activity.body} /> : null}
        {activity.diff ? (
          <DiffView diff={activity.diff} path={activity.path} showLineNumbers={kind !== "edit" || !activity.streaming} streaming={status === "running" && Boolean(activity.streaming)} />
        ) : activity.body ? (
          <ToolMarkdown text={activity.body} />
        ) : status === "running" ? (
          <p className="tool-wait">{kind === "edit" ? tr("正在修改", "Editing…") : tr("正在写入", "Writing…")}</p>
        ) : (
          <p className="tool-wait">{tr("没有差异", "No diff")}</p>
        )}
      </>
    );
  }
  if (activity.body) return <ToolMarkdown text={activity.body} />;
  if (status === "running") return <p className="tool-wait">{tr("正在执行", "Running…")}</p>;
  return null;
}

export function BashView({
  command,
  output,
  running,
  failed,
  onDetails,
}: {
  onDetails?: () => void;
  command?: string;
  output?: string;
  running: boolean;
  failed: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const cmdRef = useRef<HTMLSpanElement>(null);
  // 命令默认只显示两行;只有被截断时才可点击展开。
  useLayoutEffect(() => {
    const el = cmdRef.current;
    if (!el) return;
    const measure = (): void => {
      if (!expanded) setOverflowing(el.scrollHeight > el.clientHeight + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [command, expanded]);
  const canToggle = overflowing || expanded;
  const detailsButton = onDetails ? <button type="button" className="tool-terminal-action tool-terminal-details" title={tr("详细信息", "Details")} aria-label={tr("详细信息", "Details")} onClick={onDetails}>
    <Icon name="info" size={14} />
  </button> : null;
  const commandText = (
    <span
      ref={cmdRef}
      className="tool-terminal-cmd-text"
      role={canToggle ? "button" : undefined}
      tabIndex={canToggle ? 0 : undefined}
      aria-expanded={canToggle ? expanded : undefined}
      onClick={canToggle ? () => setExpanded((value) => !value) : undefined}
      onKeyDown={canToggle ? (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        setExpanded((value) => !value);
      } : undefined}
    >{command}</span>
  );
  return (
    <div className={`tool-terminal is-boxed${failed ? " failed" : ""}${onDetails ? " has-details" : ""}`}>
      {command ? (
        <div className={`tool-terminal-cmd${canToggle ? " is-toggle" : ""}${expanded ? " is-expanded" : ""}`}>
          <span className="tool-terminal-prompt">$</span>
          {expanded ? (
            <ScrollFade
              className="tool-terminal-cmd-scroll"
              contentClassName="tool-terminal-cmd-content"
              ariaLabel={tr("完整命令，可在区域内滚动", "Full command, scrollable")}
            >
              {commandText}
            </ScrollFade>
          ) : commandText}
          <TerminalCopyButton text={command} label={tr("复制命令", "Copy command")} doneLabel={tr("已复制命令", "Command copied")} />
        </div>
      ) : null}
      {output ? (
        <div className="tool-terminal-output">
          <ScrollFade
            className="tool-terminal-scroll"
            contentClassName="tool-terminal-out-content"
            ariaLabel={tr("命令输出，可在区域内滚动", "Command output, scrollable")}
          >
            <pre className="tool-terminal-out">{displayTerminalOutput(output)}</pre>
          </ScrollFade>
          <TerminalCopyButton text={output} label={tr("复制输出", "Copy output")} doneLabel={tr("已复制输出", "Output copied")} />
          {detailsButton}
        </div>
      ) : (
        <div className="tool-terminal-wait">{running ? tr("运行中", "Running") : tr("无输出", "No output")}{detailsButton}</div>
      )}
    </div>
  );
}

function ReadView({ body, running }: { body?: string; running: boolean }) {
  if (!body) return <p className="tool-wait">{running ? tr("正在读取", "Reading…") : tr("文件是空的", "File is empty")}</p>;
  if (body.startsWith("Read image file")) return <pre className="tool-note">{body}</pre>;
  const presented = presentRead(body);
  if (presented.lines.length === 0) return <p className="tool-wait">{tr("文件是空的", "File is empty")}</p>;
  return (
    <div className="tool-sheet">
      {presented.lines.map((line, index) => (
        <div className="tool-code-line" key={index}>
          <span className="tool-gutter">{presented.start + index}</span>
          <span className="tool-code-text">{line || " "}</span>
        </div>
      ))}
      {presented.notice ? <div className="tool-sheet-note">{presented.notice}</div> : null}
    </div>
  );
}

function DiffView({ diff, path, compact = false, focusFirstChange = false, showLineNumbers = true, streaming = false }: { diff: string; path?: string; compact?: boolean; focusFirstChange?: boolean; showLineNumbers?: boolean; /** 差异还在流式增长:语法高亮改为节流,并按行文本校验沿用的旧结果。 */ streaming?: boolean }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const parsed = useMemo(() => parseDisplayDiff(diff), [diff]);
  const rows = useMemo(() => (compact ? collapseDiffContext(parsed.rows) : parsed.rows), [parsed, compact]);
  const highlight = useDiffHighlight(path, parsed.oldLines, parsed.newLines, streaming ? STREAMING_HIGHLIGHT_INTERVAL_MS : 0);
  useLayoutEffect(() => {
    if (!compact || !focusFirstChange) return;
    const sheet = sheetRef.current;
    const viewport = sheet?.closest<HTMLElement>(".thinking-scroll-viewport");
    const changed = sheet?.querySelector<HTMLElement>(".tool-diff-line.add, .tool-diff-line.del");
    if (!viewport || !changed) return;
    // 首处增删放在第二个可见行；按视觉行高留上下文，避免长行换行把改动挤出视口。
    const style = getComputedStyle(changed);
    const lineHeight = Math.max(parseFloat(style.lineHeight) || 0, parseFloat(style.minHeight) || 0);
    viewport.scrollTop += changed.getBoundingClientRect().top - viewport.getBoundingClientRect().top - lineHeight;
  }, [compact, focusFirstChange]);
  if (rows.length === 0) return <p className="tool-wait">{tr("没有差异", "No diff")}</p>;
  return (
    <div ref={sheetRef} className={`tool-sheet${compact ? " tool-sheet-compact-diff" : ""}`}>
      {rows.map((row, index) => (
        <DiffLine key={index} row={row} compact={compact} showLineNumbers={showLineNumbers} tokens={rowTokens(row, highlight, streaming)} />
      ))}
    </div>
  );
}

/** 流式写入时每次增量都会重新解析出全新的行对象;内容没变的行跳过重渲染,只有新增和变化的行更新。 */
const DiffLine = memo(function DiffLine({ row, compact, showLineNumbers, tokens }: { row: DisplayDiffRow; compact: boolean; showLineNumbers: boolean; tokens: ThemedToken[] | null }) {
  if (row.kind === "gap") {
    return (
      <div className={`tool-diff-gap${compact ? " is-compact" : ""}`}>
        {compact ? null : row.text}
      </div>
    );
  }
  return (
    <div className={`tool-code-line tool-diff-line ${row.kind}`}>
      <span className="tool-gutter">
        <span className="tool-sign">{row.kind === "add" ? "+" : row.kind === "del" ? "−" : ""}</span>
        {/* Streamed edit numbers are fragment-local, not file positions (even after interruption). */}
        {showLineNumbers ? row.gutter : null}
      </span>
      <span className="tool-code-text">{renderCode(row.text, tokens, row.marks)}</span>
    </div>
  );
}, (previous, next) =>
  previous.tokens === next.tokens
  && previous.compact === next.compact
  && previous.showLineNumbers === next.showLineNumbers
  && previous.row.kind === next.row.kind
  && previous.row.text === next.row.text
  && previous.row.gutter === next.row.gutter
  && sameMarks(previous.row.marks, next.row.marks));

/** 渲染一行代码:有语法 token 就逐段着色;改动的字词再包一层更深的底色(跨 token 的相邻片段合成一块)。 */
function renderCode(text: string, tokens: ThemedToken[] | null, marks: WordRange[] | undefined): ReactNode {
  if (!marks || marks.length === 0) {
    return tokens
      ? tokens.map((token, tokenIndex) => <span key={tokenIndex} style={tokenStyle(token)}>{token.content}</span>)
      : text || " ";
  }
  const slices: Array<{ content: string; changed: boolean; style?: CSSProperties }> = [];
  let offset = 0;
  for (const token of tokens ?? [{ content: text } as ThemedToken]) {
    const end = offset + token.content.length;
    const style = tokens ? tokenStyle(token) : undefined;
    let cursor = offset;
    const push = (to: number, changed: boolean) => {
      if (to > cursor) slices.push({ content: token.content.slice(cursor - offset, to - offset), changed, ...(style ? { style } : {}) });
      cursor = Math.max(cursor, to);
    };
    for (const [from, to] of marks) {
      if (to <= cursor || from >= end) continue;
      push(Math.max(from, cursor), false);
      push(Math.min(to, end), true);
    }
    push(end, false);
    offset = end;
  }
  const output: ReactNode[] = [];
  for (let index = 0; index < slices.length;) {
    const changed = slices[index]!.changed;
    const group: ReactNode[] = [];
    for (; index < slices.length && slices[index]!.changed === changed; index += 1) {
      const slice = slices[index]!;
      group.push(slice.style ? <span key={index} style={slice.style}>{slice.content}</span> : slice.content);
    }
    output.push(changed ? <span key={`w${index}`} className="tool-diff-word">{group}</span> : group);
  }
  return output;
}

/** 上下文行取新侧 token;两侧内容一致,缺哪侧用哪侧兜底。 */
function rowTokens(row: DisplayDiffRow, highlight: HighlightedDiff | null, verify = false): ThemedToken[] | null {
  if (!highlight) return null;
  const tokens = row.kind === "add" ? highlight.new?.[row.newIndex] ?? null
    : row.kind === "del" ? highlight.old?.[row.oldIndex] ?? null
    : row.kind === "ctx" ? highlight.new?.[row.newIndex] ?? highlight.old?.[row.oldIndex] ?? null
    : null;
  // 流式增长时高亮结果可能比内容旧:文字对不上的行(新到的、还在变的)先显示纯文本。
  if (verify && tokens && tokens.map((token) => token.content).join("") !== row.text) return null;
  return tokens;
}

/** Keep running feedback without a trailing failure icon. */
function StatusMark({ status, compact = false }: { status: ToolTrace["status"]; compact?: boolean }) {
  return <ContentSwap inline hideWhenEmpty className={`tool-status-swap is-${status}`} motionKey={status}>
    {status === "running" ? (compact ? <ActivityIndicator /> : <span className="tool-spinner" role="status" aria-label={tr("运行中", "Running")} />) : null}
  </ContentSwap>;
}

function GroupIcon({ name, fallback }: { name: string; fallback: ReactNode }): ReactNode {
  return toolNameIcon(name) ?? fallback;
}

function toolLabel(name: string, kind: ToolKind): string {
  if (name === "submit_plan") return tr("计划", "Plan");
  if (name === "update_plan") return tr("执行清单", "Execution");
  if (name === "update_todos") return tr("待办", "Todos");
  if (name === "submit_outcome") return tr("交付", "Outcome");
  if (name === "recommend_actions") return tr("推荐操作", "Recommended actions");
  if (name === "show_visual") return tr("可视化视图", "Made a visual");
  if (cardToolGroup(name) === "schedule") return tr("定时任务", "Schedule");
  if (cardToolGroup(name) === "memory") return tr("记忆", "Memory");
  if (name === "record_goal_validation") return tr("验证", "Validation");
  if (name === "update_goal") return tr("目标", "Goal");
  if (name === "complete_step") return tr("步骤", "Step");
  if (name === "web_search") return tr("网页搜索", "Web search");
  if (name === "web_fetch") return tr("网页抓取", "Web fetch");
  if (name === "bash_output") return tr("后台输出", "Background output");
  if (name === "bash_kill") return tr("结束后台命令", "Stop background");
  return toolKindLabel(kind);
}

function toolKindLabel(kind: ToolKind): string {
  if (kind === "other") return tr("工具", "Tool");
  return kindLabels[kind];
}

function mcpDiscoveryServer(presentation: ToolActivity["presentation"]): string | undefined {
  if (presentation?.kind === "discovery") return presentation.query ? splitMcpQuery(presentation.query).server : undefined;
  return presentation?.kind === "resource" && typeof presentation.server === "string" && presentation.server ? presentation.server : undefined;
}

function readLineCount(body: string | undefined): number | null {
  if (!body || body.startsWith("Read image file")) return null;
  const presented = presentRead(body);
  return presented.lines.length;
}

interface PresentedRead {
  lines: string[];
  notice: string | null;
  start: number;
}

function presentRead(body: string): PresentedRead {
  const matched = body.match(
    /\n\n\[(Showing lines (\d+)-\d+ of \d+[\s\S]*?|\d+ more lines in file\. Use offset=\d+ to continue\.)\]$/,
  );
  if (!matched || matched.index === undefined) {
    return { lines: splitLines(body), notice: null, start: 1 };
  }
  const start = matched[2] ? Number(matched[2]) : 1;
  return { lines: splitLines(body.slice(0, matched.index)), notice: matched[1] ?? null, start };
}

function splitLines(text: string): string[] {
  if (!text) return [];
  const lines = text.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

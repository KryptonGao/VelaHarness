import {
  useEffect, useLayoutEffect, useMemo, useRef, useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { AgentInfo, AppState, TraceNode } from "@vela/shared";
import { AgentRosterMenu } from "../AgentRosterMenu";
import { LiquidGlassSlider } from "../liquid-glass";
import type { MessageStore } from "../../hooks/message-store";
import { useSubagentTrace } from "../../hooks/useSubagentTrace";
import { useTrace } from "../../hooks/useTrace";
import { useEntryArrival } from "../../hooks/useEntryArrival";
import { tr, trf } from "../../locale";
import {
  traceMetrics,
  traceTimeline,
  slowestTraceNode,
  traceRangeRows,
  parseToolSummary,
  matchesTraceFilter,
  traceFilters,
  type TimelineMode,
  type TraceFilter,
  type TraceRange,
} from "./trace-model";
import {
  TraceIcon,
  TraceInspector,
  TraceStatusBadge,
  kindLabel,
  durationLabel,
  timeLabel,
} from "./TraceInspector";
import { Icon } from "../icons";

const rowHeight = 34;
// Reserve the lane labels (52px) and the right gutter (8px) outside the scale.
const timelinePadding = 60;
// Pointer travel before a press on the timeline turns into a range drag, so
// plain clicks on bars keep selecting events.
const dragThreshold = 4;
const timelineGutter = 52;
// Short type names for the event rows; the inspector keeps the long forms.
const rowKindLabel = (kind: TraceNode["kind"]) =>
  ({
    system: tr("系统", "System"),
    user: tr("用户", "User"),
    thinking: tr("思考", "Thinking"),
    assistant: tr("助手", "Assistant"),
    "tool-call": tr("工具", "Tool"),
    "tool-result": tr("结果", "Result"),
    error: tr("异常", "Error"),
    state: tr("状态", "State"),
  })[kind];
const filterLabel = (filter: TraceFilter) =>
  ({
    all: tr("全部", "All"),
    user: tr("用户", "User"),
    assistant: tr("助手", "Assistant"),
    thinking: tr("思考", "Thinking"),
    tool: tr("工具", "Tools"),
    error: tr("异常", "Errors"),
  })[filter];
// Steps at or above this duration are called out in the row.
const slowStepMs = 1000;
function TraceRowMain({ node }: { node: TraceNode }) {
  const tool = node.mcp?.tool ?? node.toolName;
  const args = node.kind === "tool-call" ? parseToolSummary(node.summary) : null;
  return (
    <span className="trace-row-main">
      {tool ? (
        <span className={`trace-tool${node.mcp ? " mcp" : ""}`}>{tool}</span>
      ) : null}
      {args ? (
        <span className="trace-args">
          <span className="trace-args-primary">{args.primary}</span>
          {args.rest.slice(0, 2).map((arg) => (
            <span className="trace-arg" key={arg.key}>
              <b>{arg.key}</b> {arg.value}
            </span>
          ))}
        </span>
      ) : (
        <span className="trace-row-text">{node.summary}</span>
      )}
    </span>
  );
}
const zoomLabel = (zoom: number) =>
  `${Number.isInteger(zoom) ? zoom : zoom.toFixed(1)}×`;
interface TraceViewProps {
  state: AppState | null;
  agents?: readonly AgentInfo[];
  messageStore?: MessageStore;
  onConversation: () => void;
  onAbort: () => Promise<void>;
  pendingInteraction: boolean;
}

export function TraceView(props: TraceViewProps) {
  return <ConversationTrace key={props.state?.activeConversationId} {...props} />;
}

function ConversationTrace({ state, agents = state?.agents ?? [], messageStore, onConversation, onAbort, pendingInteraction }: TraceViewProps) {
  const conversationId = state?.activeConversationId ?? null;
  const [agentId, setAgentId] = useState<string | null>(null);
  const agent = agents.find((item) => item.id === agentId && item.kind !== "root") ?? null;
  const main = useTrace(conversationId);
  const child = useSubagentTrace({ conversationId, agent, mainTrace: main.trace, messageStore });
  const { trace, loading, error } = agent ? child : main;
  const scope = JSON.stringify([conversationId, agent?.id ?? null]);
  const [selected, setSelected] = useState<string | null>(null),
    [inspector, setInspector] = useState(true),
    [mode, setMode] = useState<TimelineMode>("sequence"),
    [filter, setFilter] = useState<TraceFilter>("all");
  const [scroll, setScroll] = useState({ top: 0, height: 500 }),
    [timelineWindow, setTimelineWindow] = useState({ left: 0, width: 900 }),
    [follow, setFollow] = useState(true),
    [now, setNow] = useState(Date.now),
    [zoom, setZoom] = useState(1),
    [range, setRange] = useState<TraceRange | null>(null);
  const list = useRef<HTMLDivElement>(null),
    timeline = useRef<HTMLDivElement>(null),
    followRef = useRef(true),
    zoomAnchor = useRef<number | null>(null),
    lastScaleKey = useRef<string | null>(null);
  const selectionPause = useRef(false);
  const rangeDrag = useRef<{ x: number; active: boolean } | null>(null),
    suppressClick = useRef(false);
  const running =
    trace.nodes.some((n) => n.status === "Running") ||
    (agent ? agent.status === "running" : state?.session.status === "streaming");
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [running]);
  const initialSystem = trace.nodes.find((n) => n.kind === "system");
  const nodes = useMemo(
    () => trace.nodes.filter((n) => n.id !== initialSystem?.id),
    [trace.nodes, initialSystem?.id],
  );
  const rows = useMemo(
    () =>
      filter === "all" ? nodes : nodes.filter((n) => matchesTraceFilter(n, filter)),
    [nodes, filter],
  );
  const filterCounts = useMemo(
    () =>
      Object.fromEntries(
        traceFilters.map((f) => [f, nodes.filter((n) => matchesTraceFilter(n, f)).length]),
      ) as Record<TraceFilter, number>,
    [nodes],
  );
  const indexById = useMemo(
    () => new Map(rows.map((n, i) => [n.id, i])),
    [rows],
  );
  const geometry = useMemo(
    () => traceTimeline(
      trace.nodes, trace.requests, mode, now, zoom,
      Math.max(1, timelineWindow.width - timelinePadding),
    ),
    [trace.nodes, trace.requests, mode, now, zoom, timelineWindow.width],
  );
  const arrivalKeys = useMemo(() => [
    ...rows.map((node) => `row:${node.id}`),
    ...geometry.bars.map((bar) => `bar:${bar.node.id}`),
  ], [rows, geometry.bars]);
  const rangeRows = useMemo(
    () =>
      range
        ? traceRangeRows(geometry.bars, geometry.width, range, indexById)
        : null,
    [range, geometry.bars, geometry.width, indexById],
  );
  useLayoutEffect(() => {
    setRange(null);
    setSelected(null);
    setFilter("all");
    setZoom(1);
    setFollow(true);
    selectionPause.current = false;
    followRef.current = true;
    zoomAnchor.current = null;
    if (timeline.current) timeline.current.scrollLeft = 0;
  }, [scope]);
  useEffect(() => {
    if (!range) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRange(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [range === null]);
  const selectedBar = geometry.bars.find((b) => b.node.id === selected);
  const selectedNode =
    trace.nodes.find((n) => n.id === selected) ??
    selectedBar?.node ??
    initialSystem ??
    trace.nodes[0] ??
    null;
  const metrics = useMemo(() => traceMetrics(trace.requests), [trace.requests]);
  // The fit floor keeps over-long traces wider than the viewport at zoom 1, so
  // only promise a full-trace fit when resetting would actually fit.
  const fitsViewport =
    geometry.width / zoom <= Math.max(1, timelineWindow.width - timelinePadding) + 1;
  const fitLabel = fitsViewport
    ? tr("适应宽度，展示完整过程", "Fit width to show the full trace")
    : tr("最小比例尺，轨迹过长时需横向滚动", "Minimum scale; long traces scroll horizontally");
  useLayoutEffect(() => {
    const element = list.current,
      chart = timeline.current;
    if (!element || !chart) return;
    const measure = () => {
      setScroll((s) => ({ ...s, height: element.clientHeight }));
      setTimelineWindow({ left: chart.scrollLeft, width: chart.clientWidth });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(chart);
    return () => observer.disconnect();
  }, []);
  // Keep the visible time range centered while zooming, then refresh the window
  // so ruler and group labels match what is actually visible. Reposition only
  // when the scale actually changes: a running trace keeps growing the canvas
  // at zoom 1 once the fit floor kicks in, and that must not snap the user's
  // horizontal scroll back to the start.
  useLayoutEffect(() => {
    const chart = timeline.current;
    if (!chart) return;
    const key = `${zoom}:${mode}`;
    if (lastScaleKey.current !== key) {
      lastScaleKey.current = key;
      if (zoom === 1) {
        chart.scrollLeft = 0;
        zoomAnchor.current = null;
      } else if (zoomAnchor.current !== null) {
        chart.scrollLeft = Math.max(
          0,
          zoomAnchor.current * geometry.width - chart.clientWidth / 2,
        );
        zoomAnchor.current = null;
      }
    }
    setTimelineWindow((window) =>
      window.left === chart.scrollLeft && window.width === chart.clientWidth
        ? window
        : { left: chart.scrollLeft, width: chart.clientWidth },
    );
  }, [zoom, mode, geometry.width]);
  const rangeFraction = (clientX: number, canvas: HTMLElement) =>
    Math.min(
      1,
      Math.max(
        0,
        (clientX - canvas.getBoundingClientRect().left - timelineGutter) /
          Math.max(1, geometry.width),
      ),
    );
  // Jump the event list to the first row of the selected span.
  const jumpToRange = (rows: { first: number }) => {
    selectionPause.current = true;
    followRef.current = false;
    setFollow(false);
    if (list.current) list.current.scrollTop = rows.first * rowHeight;
  };
  const endRangeDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = rangeDrag.current;
    rangeDrag.current = null;
    if (!drag) return;
    if (!drag.active) {
      // A plain press on empty timeline space dismisses the selection.
      if (!(e.target as HTMLElement).closest(".trace-bar")) setRange(null);
      return;
    }
    suppressClick.current = true;
    setTimeout(() => (suppressClick.current = false), 0);
    const finalRange = range;
    const rows = finalRange
      ? traceRangeRows(geometry.bars, geometry.width, finalRange, indexById)
      : null;
    if (rows) jumpToRange(rows);
    else setRange(null);
  };
  const applyZoom = (next: number) => {
    const chart = timeline.current;
    if (chart && geometry.width > 0 && next !== zoom)
      zoomAnchor.current =
        (chart.scrollLeft + chart.clientWidth / 2) / geometry.width;
    setZoom(next);
  };
  useLayoutEffect(() => {
    if (followRef.current && list.current)
      list.current.scrollTop = list.current.scrollHeight;
  }, [rows.length, trace.version, scope]);
  const choose = (node: TraceNode) => {
    selectionPause.current = true;
    setSelected(node.id);
    setInspector(true);
    followRef.current = false;
    setFollow(false);
    const bar = geometry.bars.find((b) => b.node.id === node.id);
    const index = indexById.get(bar?.sourceNodeId ?? node.id),
      scroller = list.current;
    if (index !== undefined && scroller) {
      const y = index * rowHeight;
      if (
        y < scroller.scrollTop ||
        y + rowHeight > scroller.scrollTop + scroller.clientHeight
      )
        scroller.scrollTop = Math.max(0, y - scroller.clientHeight / 2);
    }
    const chart = timeline.current;
    if (
      bar &&
      chart &&
      (bar.x < chart.scrollLeft ||
        bar.x + bar.width > chart.scrollLeft + chart.clientWidth - 48)
    )
      chart.scrollLeft = Math.max(0, bar.x - chart.clientWidth / 2 + 48);
  };
  const start = Math.max(0, Math.floor(scroll.top / rowHeight) - 8),
    end = Math.min(
      rows.length,
      Math.ceil((scroll.top + scroll.height) / rowHeight) + 8,
    );
  const turns = trace.nodes.reduce((max, n) => Math.max(max, n.turn), 0),
    calls = trace.nodes.filter((n) => n.kind === "tool-call").length;
  const slowest = slowestTraceNode(geometry.bars.map((b) => b.node), trace.requests);
  // Keep ruler labels roughly 140px apart; a fixed tick count bunches or
  // scatters once the zoom slider changes the canvas width.
  const tickCount = Math.max(2, Math.min(200, Math.round(geometry.width / 140)));
  const timeTicks = Array.from({ length: tickCount + 1 }, (_, i) => ({
    x: (geometry.width * i) / tickCount,
    label: durationLabel(geometry.duration * (i / tickCount)),
  }));
  const groupSize = geometry.width / geometry.groups;
  const groupStart = Math.max(
      0,
      Math.floor(timelineWindow.left / groupSize) - 1,
    ),
    groupEnd = Math.min(
      geometry.groups,
      Math.ceil((timelineWindow.left + timelineWindow.width) / groupSize) + 1,
    );
  const ticks =
    mode === "sequence"
      ? []
      : mode === "duration"
      ? timeTicks
      : Array.from({ length: groupEnd - groupStart }, (_, i) => ({
          x: (i + groupStart) * groupSize + 8,
          label: `${mode === "turn" ? tr("轮次", "Turn") : tr("请求", "Request")} #${i + groupStart + 1}`,
        }));
  const arrivalRef = useEntryArrival(scope, arrivalKeys);
  const zoomSliderProps = {
    min: 1, max: 8, step: 0.5, value: zoom, disabled: !nodes.length,
    "aria-label": tr("调整比例尺", "Adjust scale"),
    "aria-valuetext": zoomLabel(zoom),
    title: tr("拖动调整时间轴比例尺", "Drag to scale the timeline"),
  };
  return (
    <section
      ref={arrivalRef}
      className="trace-view"
      aria-label={tr("Agent 执行轨迹", "Agent execution trace")}
    >
      <div className="trace-toolbar">
        <AgentRosterMenu agents={agents} activeId={agent?.id ?? null} onSelect={setAgentId} onSelectRoot={() => setAgentId(null)} />
        <div
          className="trace-dimensions"
          role="group"
          aria-label={tr("时间轴尺度", "Timeline scale")}
        >
          {(["duration", "turn", "request"] as TimelineMode[]).map((m) => (
            <button
              aria-pressed={mode === m}
              onClick={() => {
                setMode((current) => current === m ? "sequence" : m);
                setRange(null);
                if (timeline.current) timeline.current.scrollLeft = 0;
              }}
              key={m}
            >
              {m === "duration"
                ? tr("时长", "Duration")
                : m === "turn"
                  ? tr("轮次", "Turns")
                  : tr("调用", "Calls")}
            </button>
          ))}
        </div>
        <span className="trace-scale-hint">
          {mode === "sequence"
            ? tr("等宽事件 · 按记录顺序", "Equal events · recorded order")
            : mode !== "duration"
            ? tr(
                "等宽区段 · 非真实时间比例",
                "Equal segments · not to time scale",
              )
            : trace.nodes.some((n) => n.historical)
              ? tr(
                  "历史事件包含记录时间；缺失耗时未估算",
                  "Historical timestamps; missing durations are not estimated",
                )
              : tr("实际时间", "Elapsed time")}
        </span>
        <div className="trace-toolbar-actions">
          {rangeRows ? (
            <span className="trace-range-chip" role="status">
              {trf("已选 {0} 个事件", "{0} events selected", rangeRows.count)}
              <button
                aria-label={tr("清除框选", "Clear selection")}
                title={tr("清除框选", "Clear selection")}
                onClick={() => setRange(null)}
              >
                ×
              </button>
            </span>
          ) : null}
          <div
            className="trace-scale-control"
            role="group"
            aria-label={tr("时间轴缩放", "Timeline zoom")}
          >
            <Icon name="ruler" size={14} />
            <LiquidGlassSlider {...zoomSliderProps} className="trace-scale-glass" onValueChange={applyZoom}
              fallback={<input {...zoomSliderProps} className="trace-scale-input" type="range" onChange={(event) => applyZoom(Number(event.currentTarget.value))} />}
            />
            <button
              className="trace-scale-value"
              disabled={zoom === 1}
              title={fitLabel}
              aria-label={fitLabel}
              onClick={() => applyZoom(1)}
            >
              {zoomLabel(zoom)}
            </button>
          </div>
          {running && !agent ? (
            <button className="trace-stop" onClick={() => void onAbort()}>
              {tr("停止运行", "Stop")}
            </button>
          ) : null}
          <button
            className="trace-icon-button"
            aria-label={
              inspector
                ? tr("关闭详情", "Close inspector")
                : tr("打开详情", "Open inspector")
            }
            title={
              inspector
                ? tr("关闭详情", "Close inspector")
                : tr("打开详情", "Open inspector")
            }
            aria-pressed={inspector}
            onClick={() => setInspector((v) => !v)}
          >
            <Icon name="panel-right" size={16} />
          </button>
        </div>
      </div>
      <div
        className={`trace-timeline${mode === "sequence" ? " trace-timeline-sequence" : ""}`}
        ref={timeline}
        onScroll={(e) =>
          setTimelineWindow({
            left: e.currentTarget.scrollLeft,
            width: e.currentTarget.clientWidth,
          })
        }
        aria-label={tr("执行时间轴", "Execution timeline")}
      >
        <div
          className="trace-timeline-canvas"
          style={{ width: geometry.width + timelinePadding }}
          title={
            nodes.length && !range
              ? tr("拖动框选一段，下方列表跳转到对应事件", "Drag to select a span and jump to it in the list")
              : undefined
          }
          onPointerDown={(e) => {
            if (e.button !== 0 || !nodes.length) return;
            rangeDrag.current = { x: e.clientX, active: false };
          }}
          onPointerMove={(e) => {
            const drag = rangeDrag.current;
            if (!drag) return;
            const canvas = e.currentTarget;
            if (!drag.active) {
              if (Math.abs(e.clientX - drag.x) < dragThreshold) return;
              drag.active = true;
              canvas.setPointerCapture(e.pointerId);
              const origin = rangeFraction(drag.x, canvas);
              setRange({ from: origin, to: origin });
            }
            // Scroll the strip while dragging into its edges, so a span wider
            // than the viewport can still be selected at high zoom.
            const chart = timeline.current;
            if (chart) {
              const edge = chart.getBoundingClientRect();
              if (e.clientX > edge.right - 24) chart.scrollLeft += 16;
              else if (e.clientX < edge.left + timelineGutter + 24) chart.scrollLeft -= 16;
            }
            const to = rangeFraction(e.clientX, canvas);
            setRange((r) => (r ? { ...r, to } : r));
          }}
          onPointerUp={endRangeDrag}
          onPointerCancel={() => {
            rangeDrag.current = null;
          }}
          onClickCapture={(e) => {
            if (suppressClick.current) {
              e.stopPropagation();
              e.preventDefault();
            }
          }}
        >
          {range ? (
            <div
              className="trace-range"
              style={{
                left:
                  timelineGutter + Math.min(range.from, range.to) * geometry.width,
                width: Math.abs(range.to - range.from) * geometry.width,
              }}
            />
          ) : null}
          {mode !== "sequence" ? <div className="trace-ruler">
            {ticks.map((t, i) => (
              <span key={i} style={{
                left: t.x + 52,
                transform: mode === "duration" && i === ticks.length - 1
                  ? "translateX(-100%)"
                  : undefined,
              }}>
                {t.label}
              </span>
            ))}
          </div> : null}
          {[tr("输入", "Input"), tr("模型", "Model"), tr("工具", "Tools")].map(
            (label, lane) => (
              <div
                className="trace-lane"
                key={lane}
                style={{ height: mode === "sequence" ? 14 : geometry.rows[lane]! * 14 + 8 }}
              >
                <span className="trace-lane-label">{label}</span>
                {geometry.bars
                  .filter(
                    (b) =>
                      b.lane === lane &&
                      b.x + b.width >= timelineWindow.left - 100 &&
                      b.x <= timelineWindow.left + timelineWindow.width + 100,
                  )
                  .map((b) => (
                    <button
                      key={b.node.id}
                      data-arrival-key={`bar:${b.node.id}`}
                      className={`trace-bar trace-kind-${b.node.kind}${b.node.status === "Failed" ? " failed" : ""}${b.node.status === "Interrupted" ? " interrupted" : ""}${b.node.status === "Running" ? " running" : ""}${selectedNode?.id === b.node.id ? " selected" : ""}`}
                      style={{
                        left: b.x + 52,
                        width: b.width,
                        top: b.row * 14 + 4,
                      }}
                      onClick={() => choose(b.node)}
                      aria-label={`${b.sourceNodeId ? tr("模型请求", "Model request") : kindLabel(b.node.kind)} · ${b.node.toolName ?? ""} ${b.node.summary}`}
                      aria-pressed={selectedNode?.id === b.node.id}
                      title={`${b.sourceNodeId ? tr("模型请求", "Model request") : kindLabel(b.node.kind)} ${b.node.toolName ?? ""}\n${b.node.summary}\n${timeLabel(b.node.startedAt)} · ${durationLabel(b.node.durationMs)}`}
                    />
                  ))}
              </div>
            ),
          )}
        </div>
      </div>
      {pendingInteraction && !agent ? (
        <div className="trace-interaction-notice" role="status">
          <span>
            {tr(
              "Agent 正在等待批准或回答",
              "Agent is waiting for approval or an answer",
            )}
          </span>
          <button onClick={onConversation}>
            {tr("切换到对话处理", "Open conversation")}
          </button>
        </div>
      ) : null}
      {trace.warning || error ? (
        <div className="trace-warning" role="alert">
          {trace.warning ?? error}
        </div>
      ) : null}
      <div className="trace-body">
        <div className="trace-list-pane">
          {nodes.length ? (
            <div
              className="trace-filters"
              role="group"
              aria-label={tr("筛选事件", "Filter events")}
            >
              {traceFilters.map((f) => (
                <button
                  key={f}
                  className={`trace-filter trace-filter-${f}`}
                  aria-pressed={filter === f}
                  onClick={() => {
                    setFilter(f);
                    setRange(null);
                  }}
                >
                  {f !== "all" ? <i aria-hidden="true" /> : null}
                  {filterLabel(f)}
                  <em>{filterCounts[f]}</em>
                </button>
              ))}
            </div>
          ) : null}
          {(!agent || initialSystem) && <button
            className={`trace-system-row${selectedNode?.id === initialSystem?.id ? " selected" : ""}`}
            disabled={!initialSystem}
            onClick={() => {
              if (initialSystem) choose(initialSystem);
            }}
          >
            <span className="trace-kind trace-kind-system">
              <TraceIcon kind="system" />
            </span>
            <span>{tr("初始系统提示词", "Initial system prompt")}</span>
            <span className="trace-muted">
              {initialSystem
                ? tr("提示词与工具", "Prompt & tools")
                : tr("首次请求后记录", "Recorded on first request")}
            </span>
          </button>}
          <div
            className="trace-list"
            ref={list}
            role="listbox"
            aria-label={tr("执行事件", "Execution events")}
            tabIndex={0}
            aria-activedescendant={
              selectedNode &&
              indexById.has(selectedNode.id) &&
              indexById.get(selectedNode.id)! >= start &&
              indexById.get(selectedNode.id)! < end
                ? `trace-row-${selectedNode.id}`
                : undefined
            }
            onKeyDown={(e) => {
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key))
                return;
              e.preventDefault();
              const index = selectedNode
                ? (indexById.get(selectedNode.id) ?? -1)
                : -1;
              const next =
                e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? rows.length - 1
                    : Math.max(
                        0,
                        Math.min(
                          rows.length - 1,
                          index + (e.key === "ArrowDown" ? 1 : -1),
                        ),
                      );
              if (rows[next]) choose(rows[next]!);
            }}
            onScroll={(e) => {
              const el = e.currentTarget;
              setScroll({ top: el.scrollTop, height: el.clientHeight });
              if (!selectionPause.current) {
                const pinned =
                  el.scrollHeight - el.scrollTop - el.clientHeight < 24;
                followRef.current = pinned;
                setFollow(pinned);
              }
            }}
            onWheel={(e) => {
              selectionPause.current = false;
              if (e.deltaY < 0) {
                followRef.current = false;
                setFollow(false);
              }
            }}
            onPointerDown={() => {
              selectionPause.current = false;
              followRef.current = false;
              setFollow(false);
            }}
          >
            {loading && !nodes.length ? (
              <div className="trace-empty">
                <span className="trace-spinner" />
                {tr("正在加载轨迹…", "Loading trace…")}
              </div>
            ) : !nodes.length && agent ? (
              <div className="trace-empty">{tr("没有可展示的运行记录。", "No run output to show.")}</div>
            ) : !nodes.length ? (
              <div className="trace-empty">
                <TraceIcon kind="thinking" size={24} />
                <strong>
                  {tr(
                    "准备观察 Agent 的执行过程",
                    "Ready to observe the agent",
                  )}
                </strong>
                <p>
                  {tr(
                    "发送任务后，思考、工具调用和返回会实时出现在这里。",
                    "Thinking, tool calls and results appear here as the task runs.",
                  )}
                </p>
                <button onClick={onConversation}>
                  {tr("到对话中开始任务", "Start a task in conversation")}
                </button>
              </div>
            ) : !rows.length ? (
              <div className="trace-empty">
                {tr("没有符合条件的事件", "No matching events")}
              </div>
            ) : (
              <div
                className="trace-list-spacer"
                style={{ height: rows.length * rowHeight }}
              >
                {rows.slice(start, end).map((node, i) => {
                  const index = start + i;
                  const firstOfTurn =
                    node.turn > 0 && rows[index - 1]?.turn !== node.turn;
                  const failed = node.status === "Failed" || node.kind === "error";
                  const slow =
                    node.kind !== "tool-result" &&
                    node.durationMs !== null &&
                    node.durationMs >= slowStepMs;
                  const showDuration =
                    node.kind !== "user" &&
                    node.durationMs !== 0 &&
                    !(node.kind === "tool-result" && node.durationMs === null);
                  return (
                    <div
                      id={`trace-row-${node.id}`}
                      key={node.id}
                      data-arrival-key={`row:${node.id}`}
                      role="option"
                      aria-selected={selectedNode?.id === node.id}
                      aria-posinset={index + 1}
                      aria-setsize={rows.length}
                      className={`trace-row trace-row-${node.kind}${failed ? " failed" : ""}${
                        selectedNode?.id === node.id ? " selected" : ""
                      }${
                        rangeRows && index >= rangeRows.first && index <= rangeRows.last
                          ? " in-range"
                          : ""
                      }`}
                      style={{ top: index * rowHeight }}
                      onClick={() => choose(node)}
                    >
                      <span className={`trace-sequence${firstOfTurn ? " first" : ""}`}>
                        {firstOfTurn ? `#${node.turn}` : ""}
                      </span>
                      <span
                        className={`trace-kind trace-type trace-kind-${node.kind}`}
                        title={kindLabel(node.kind)}
                      >
                        <TraceIcon kind={node.kind} />
                        <span>{rowKindLabel(node.kind)}</span>
                      </span>
                      <TraceRowMain node={node} />
                      {node.status !== "Completed" ? (
                        <TraceStatusBadge node={node} />
                      ) : null}
                      {showDuration ? (
                        <span className={`trace-row-duration${slow ? " slow" : ""}`}>
                          {node.durationMs === null
                            ? "—"
                            : durationLabel(node.durationMs)}
                        </span>
                      ) : (
                        <span className="trace-row-duration" />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          {!follow && rows.length ? (
            <button
              className="trace-follow"
              onClick={() => {
                selectionPause.current = false;
                followRef.current = true;
                setFollow(true);
                if (list.current)
                  list.current.scrollTop = list.current.scrollHeight;
              }}
            >
              {tr("回到最新", "Jump to latest")} ↓
            </button>
          ) : null}
        </div>
        {inspector && selectedNode && conversationId ? (
          <TraceInspector
            key={`${scope}:${selectedNode.id}`}
            conversationId={conversationId}
            localDetails={agent ? child.getDetails(selectedBar?.sourceNodeId ?? selectedNode.id) : undefined}
            node={selectedNode}
            sourceNodeId={selectedBar?.sourceNodeId}
            onClose={() => setInspector(false)}
          />
        ) : null}
      </div>
      <footer className="trace-summary">
        <span>
          {turns} {tr("轮", "turns")}
        </span>
        <span>
          {trace.requests.length} {tr("步", "steps")}
        </span>
        <span>
          {calls} {tr("调用", "calls")}
        </span>
        <span>
          {metrics.speed === null
            ? "—"
            : Math.round(metrics.speed).toLocaleString()}{" "}
          tok/s
        </span>
        <span>
          {metrics.tokens === null
            ? "—"
            : Intl.NumberFormat("en-US", {
                notation: "compact",
                maximumFractionDigits: 1,
              }).format(metrics.tokens)}{" "}
          tok
        </span>
        <span>
          {tr("缓存命中", "Cache hit")}{" "}
          {metrics.cache === null ? "—" : `${Math.round(metrics.cache * 100)}%`}
        </span>
        {!agent && <span>
          {tr("上下文", "Context")}{" "}
          {state?.context.percent == null
            ? "—"
            : `${state.context.percent.toFixed(0)}%`}
        </span>}
        <button
          disabled={!slowest}
          onClick={() => {
            const node = trace.nodes.find((n) => n.id === slowest) ?? geometry.bars.find((b) => b.node.id === slowest)?.node;
            if (node) choose(node);
          }}
        >
          {tr("定位最慢步骤", "Slowest step")}
        </button>
      </footer>
    </section>
  );
}

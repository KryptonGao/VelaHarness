import type { BackgroundShellItem, BackgroundShellOutput, BackgroundShellStatus, ToolTrace } from "@vela/shared";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { MessageStore } from "../hooks/message-store";
import { useMessages } from "../hooks/useMessages";
import { useSecondClock } from "../hooks/useSecondClock";
import { useStoredState } from "../hooks/useStoredState";
import { tr, trf } from "../locale";
import { formatElapsed } from "./AgentPanel";
import { collectBackgroundTasks, type BackgroundTask } from "./background-task-model";
import { processFailed } from "./tool-result-model";
import { ShellProcessDetails, ToolCallDetails, ToolResultDetails } from "./ToolResultDetails";
import { Icon } from "./icons";
import { ScrollFade } from "./ScrollFade";
import "../background-tasks.css";

export type BackgroundTaskSelection =
  | { view: "list"; lastRead?: ToolTrace }
  | { view: "record"; lastRead: ToolTrace }
  | { view: "shell"; id: string; startedAt: number; lastRead?: ToolTrace };

interface BackgroundTasksPanelProps {
  conversationId: string | null;
  shells: readonly BackgroundShellItem[];
  messageStore?: MessageStore;
  selection?: BackgroundTaskSelection;
  onSelect: (selection: BackgroundTaskSelection) => void;
}

const finishedLabels: Record<Exclude<BackgroundShellStatus, "running">, [string, string]> = {
  exited: ["已结束", "Exited"], failed: ["失败", "Failed"], killed: ["已停止", "Stopped"], timed_out: ["超时", "Timed out"],
};

function finishedText(status?: string): string {
  return status && Object.hasOwn(finishedLabels, status) ? tr(...finishedLabels[status as keyof typeof finishedLabels]) : tr("已结束", "Finished");
}

function savedOutput(tool: ToolTrace) {
  const value = tool.activity?.presentation;
  return value?.kind === "shell" && tool.status !== "error" ? value.output : tool.activity?.body;
}

function useShellOutput(conversationId: string | null, shell: BackgroundShellItem | undefined, enabled: boolean) {
  const [output, setOutput] = useState<BackgroundShellOutput | null>();
  const id = shell?.id, status = shell?.status;
  useEffect(() => {
    const api = window.vela;
    if (!enabled || !api || !conversationId || !id) return;
    let active = true;
    const load = () => {
      void api.getBackgroundShellOutput(conversationId, id).then(next => {
        if (active) setOutput(current => current && next && current.output === next.output && current.truncated === next.truncated ? current : next);
      }).catch(() => { if (active) setOutput(current => current ?? null); });
    };
    load();
    const timer = status === "running" ? window.setInterval(load, 1000) : undefined;
    return () => { active = false; window.clearInterval(timer); };
  }, [enabled, conversationId, id, status]);
  return output;
}

function ShellOutput({ command, text, truncated, followEnd }: { command?: string; text?: string; truncated?: boolean; followEnd: boolean }) {
  const log = [truncated ? tr("…（前面的输出已省略）", "… (earlier output omitted)") : "", text?.replace(/\n$/, "")].filter(Boolean).join("\n");
  return <ScrollFade className="bg-task-preview" followEnd={followEnd} ariaLabel={tr("命令输出，可在区域内滚动", "Command output, scrollable")}>
    <pre className="bg-task-output">{command && <span className="bg-task-prompt">$ {command}</span>}{command && log ? "\n" : ""}{log}</pre>
  </ScrollFade>;
}

function TaskLabel({ command, shell }: { command: string; shell?: { id: string; exitCode?: number | null } }) {
  return <span className="bg-task-label">
    <span className="bg-task-command">{command}</span>
    {shell ? <span className="bg-task-meta">
      <span title={tr("Shell 标识", "Shell ID")}>{shell.id}</span>
      <span className={shell.exitCode != null && shell.exitCode !== 0 ? "is-failed" : undefined}>{trf("退出码 {0}", "Exit {0}", shell.exitCode ?? "—")}</span>
    </span> : null}
  </span>;
}

function TaskRow({ conversationId, task, now, onDetails }: { conversationId: string | null; task: BackgroundTask; now: number; onDetails: () => void }) {
  const { shell, command } = task;
  const live = task.kind === "process" ? task.shell : undefined;
  const running = live?.status === "running";
  const [open, setOpen] = useState(running);
  const [stopping, setStopping] = useState(false);
  const output = useShellOutput(conversationId, live, open);
  const end = running ? now : shell?.endedAt;
  const text = task.kind === "saved" ? savedOutput(task.tool) || tr("无输出", "No output") : output?.output;
  const truncated = task.kind === "saved" ? task.tool.activity?.presentation?.truncated : output?.truncated;
  async function stop() {
    if (!conversationId || !window.vela || !live) return;
    setStopping(true);
    try { await window.vela.killBackgroundShell(conversationId, live.id); }
    catch { /* 命令恰好已经结束时会被拒绝，以随后的状态事件为准。 */ }
    finally { setStopping(false); }
  }
  return <div className="bg-task" data-status={running ? "running" : "finished"}>
    <div className="bg-task-head">
      <button type="button" className="bg-task-toggle" aria-expanded={open} title={command} onClick={() => setOpen(value => !value)}>
        <span className="bg-task-chevron" data-open={open ? "true" : undefined}><Icon name="chevron-down" size={12} /></span>
        <TaskLabel command={command} shell={shell} />
        {!running && <span className={`bg-task-status${processFailed(shell?.status, shell?.exitCode) ? " is-failed" : ""}`}>{finishedText(shell?.status)}</span>}
        {end != null && shell?.startedAt != null && <span className="bg-task-time">{formatElapsed(end - shell.startedAt)}</span>}
      </button>
      <button type="button" className="bg-task-details" title={tr("详细信息", "Details")} aria-label={`${tr("详细信息", "Details")} · ${shell?.id ?? command}`} onClick={onDetails}><Icon name="info" size={14} /></button>
      {running && <button type="button" className="bg-task-stop" disabled={stopping} title={tr("停止", "Stop")} aria-label={tr("停止后台任务", "Stop background task")} onClick={() => void stop()}><Icon name="stop-square" size={12} /></button>}
    </div>
    {open && <ShellOutput command={shell?.command || (task.kind === "saved" ? task.tool.activity?.command : command)} text={text} truncated={truncated} followEnd={!!live} />}
  </div>;
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="bg-section">
      <button type="button" className="bg-section-head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className="bg-task-chevron" data-open={open ? "true" : undefined}><Icon name="chevron-down" size={12} /></span>
        <span>{title}</span>
        <span className="bg-section-count">{count}</span>
      </button>
      {open ? <div className="bg-section-body">{children}</div> : null}
    </section>
  );
}

function BackgroundDetailsPage({ children, onBack }: { children: ReactNode; onBack: () => void }) {
  return <div className="bg-tasks">
    <header className="bg-tasks-bar pane-info-header">
      <button type="button" className="bg-tasks-clear" onClick={onBack} title={tr("返回", "Back")} aria-label={tr("返回", "Back")}>
        <Icon name="arrow-left" size={14} />
      </button>
      <span className="bg-tasks-title">{tr("后台输出", "Background output")}</span>
    </header>
    {children}
  </div>;
}

export function BackgroundTasksPanel(props: BackgroundTasksPanelProps) {
  const { conversationId, selection, onSelect } = props;
  if (selection?.view === "record") {
    const tool = selection.lastRead;
    const activity = tool.activity ?? {};
    const value = activity.presentation;
    return <BackgroundDetailsPage key={tool.id} onBack={() => onSelect({ view: "list", lastRead: tool })}>
      {value ? <ToolResultDetails activity={activity} status={tool.status} toolName={tool.name} /> :
        <section className="tool-result-details tool-result-fallback"><ToolCallDetails activity={activity} status={tool.status} toolName={tool.name} /></section>}
    </BackgroundDetailsPage>;
  }
  return <BackgroundTaskList key={conversationId} {...props} />;
}

function LiveShellDetails({ conversationId, shell, tool }: { conversationId: string | null; shell: BackgroundShellItem; tool?: ToolTrace }) {
  const output = useShellOutput(conversationId, shell, true);
  const snapshot = tool?.activity?.presentation;
  const process = snapshot?.kind === "shell" ? { ...snapshot.shell, ...shell } : shell;
  return <section className="tool-result-details tool-result-shell">
    <ShellProcessDetails shell={process} output={output?.output} followEnd
      emptyOutput={output === undefined ? tr("加载中…", "Loading…") : output === null ? tr("加载失败", "Load failed") : tr("无输出", "No output")} />
    {output?.truncated && <p className="tool-result-muted">{tr("…（前面的输出已省略）", "… (earlier output omitted)")}</p>}
    <ToolCallDetails activity={tool?.activity ?? { command: shell.command }} status={tool?.status} toolName={tool?.name} />
  </section>;
}

function BackgroundTaskList({ conversationId, shells, messageStore, selection, onSelect }: BackgroundTasksPanelProps) {
  const messages = useMessages(messageStore, conversationId);
  const lastRead = selection?.lastRead;
  const [cleared, setCleared] = useStoredState<string[]>(`vela.backgroundTasks.cleared.${conversationId}`, [],
    (value): value is string[] => Array.isArray(value) && value.every(key => typeof key === "string"));
  const fallbackCommand = tr("后台输出", "Background output");
  const { running, finished } = useMemo(() => collectBackgroundTasks(shells, messages, lastRead, cleared, fallbackCommand), [shells, messages, lastRead, cleared, fallbackCommand]);
  const now = useSecondClock(running.length > 0 && selection?.view !== "shell");
  if (selection?.view === "shell") {
    const task = [...running, ...finished].find(task => task.kind === "process" && task.shell.id === selection.id && task.shell.startedAt === selection.startedAt);
    if (task?.kind === "process") return <BackgroundDetailsPage onBack={() => onSelect({ view: "list", lastRead })}>
      <LiveShellDetails key={task.key} conversationId={conversationId} shell={task.shell} tool={task.tool} />
    </BackgroundDetailsPage>;
  }
  const renderTask = (task: BackgroundTask) => <TaskRow key={task.key} conversationId={conversationId} task={task} now={now}
    onDetails={() => onSelect(task.kind === "saved" ? { view: "record", lastRead: task.tool } : { view: "shell", id: task.shell.id, startedAt: task.shell.startedAt, lastRead })} />;

  async function clear() {
    if (!conversationId) return;
    if (finished.some(task => task.kind === "process")) {
      try { await window.vela?.clearFinishedBackgroundShells(conversationId); } catch { return; }
    }
    const keys = finished.flatMap(task => task.kind === "process" && task.legacyKey ? [task.key, task.legacyKey] : [task.key]);
    setCleared(previous => [...new Set([...previous, ...keys])]);
  }

  return <div className="bg-tasks">
    <header className="bg-tasks-bar pane-info-header">
      <span className="bg-tasks-title">{tr("后台任务", "Background tasks")}</span>
      <button type="button" className="bg-tasks-clear" disabled={!finished.length} title={tr("清除已结束的任务", "Clear finished tasks")}
        aria-label={tr("清除已结束的任务", "Clear finished tasks")} onClick={() => void clear()}><Icon name="trash" size={14} /></button>
    </header>
    {!running.length && !finished.length && <p className="bg-tasks-empty">{tr("暂无后台任务", "No background tasks")}</p>}
    {running.length > 0 && <Section title={tr("运行中", "Running")} count={running.length}>{running.map(renderTask)}</Section>}
    {finished.length > 0 && <Section title={tr("已结束", "Finished")} count={finished.length}>{finished.map(renderTask)}</Section>}
  </div>;
}

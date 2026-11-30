import type { BackgroundShellItem, ToolPresentation, ToolTrace } from "@vela/shared";
import type { UiMessage } from "../hooks/useSession";

type ShellSnapshot = Extract<ToolPresentation, { kind: "shell" }>["shell"];
export type BackgroundTask = { key: string; command: string; order: number } & (
  | { kind: "process"; shell: BackgroundShellItem; tool?: ToolTrace; legacyKey?: string }
  | { kind: "saved"; shell?: ShellSnapshot; tool: ToolTrace }
);

const shellKey = (shell: ShellSnapshot) => JSON.stringify(["shell", shell.id, shell.startedAt]);
const callKey = (tool: ToolTrace) => JSON.stringify(["call", tool.id]);

export function collectBackgroundTasks(shells: readonly BackgroundShellItem[], messages: readonly UiMessage[], lastRead: ToolTrace | undefined, cleared: readonly string[], fallbackCommand: string) {
  const processes = new Map<string, Extract<BackgroundTask, { kind: "process" }>>(shells.map(shell => [shell.id, { kind: "process", key: shellKey(shell), shell, command: shell.command, order: shell.endedAt ?? shell.startedAt }]));
  const saved = new Map<string, BackgroundTask & { kind: "saved" }>();
  const legacyKeys = new Map<string, string>();
  function add(tool: ToolTrace, timestamp: number) {
    if (tool.status === "running") return;
    const value = tool.activity?.presentation;
    const shell = value?.kind === "shell" ? value.shell : undefined;
    if (!shell && tool.name !== "bash_output") return;
    const process = shell && processes.get(shell.id);
    if (shell && process && (shell.startedAt == null || shell.startedAt === process.shell.startedAt)) {
      if (shell.startedAt == null) legacyKeys.set(process.key, callKey(tool));
      const previous = process.tool?.activity.presentation;
      const exact = shell.startedAt === process.shell.startedAt;
      const plausibleLegacy = (!shell.command || shell.command === process.command) && (!timestamp || timestamp >= process.shell.startedAt);
      if ((exact || plausibleLegacy) && (!previous || (value?.source !== "request" || previous.source === "request") &&
          (exact || previous.kind !== "shell" || previous.shell.startedAt == null))) process.tool = tool;
      return;
    }
    const group = shell ? shellKey(shell) : callKey(tool);
    const previous = saved.get(group);
    if (previous && value?.source === "request") return;
    saved.delete(group);
    saved.set(group, { kind: "saved", key: shell?.startedAt != null ? group : callKey(tool), shell, tool,
      command: shell?.command || previous?.command || tool.activity?.command || shell?.id || fallbackCommand,
      order: shell?.endedAt ?? timestamp });
  }
  let found = false;
  for (const message of messages) for (const tool of message.tools) {
    add(tool, message.sourceTimestamp ?? message.turnCompletedAt ?? message.turnStartedAt ?? 0);
    if (tool.id === lastRead?.id) found = true;
  }
  if (lastRead && !found) add(lastRead, 0);
  const hidden = new Set(cleared);
  const running: BackgroundTask[] = [];
  const finished: BackgroundTask[] = [];
  for (const task of processes.values()) {
    if (task.shell.status === "running") running.push(task);
    else if (!hidden.has(task.key)) finished.push({ ...task, legacyKey: legacyKeys.get(task.key) });
  }
  for (const task of [...saved.values()].reverse()) if (!hidden.has(task.key)) finished.push(task);
  finished.sort((left, right) => right.order - left.order);
  return { running, finished };
}

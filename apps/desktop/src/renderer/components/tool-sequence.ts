import { parseRunningSummary, visualToolName, type RunningSummary, type ToolTrace } from "@vela/shared";
import type { ToolDisplay, ToolFold } from "../hooks/usePreferences";
import type { UiMessage } from "../hooks/useSession";
import { continuesThinkingSection, supportsThinkingGroups } from "../thinking-model";

/** 可折叠的工具种类,与 tool-compact 的 toolCompactKind 保持一致。 */
const foldableToolNames = new Set(["bash", "read", "edit", "write"]);

/** 同一段里连续工具达到该数量才折叠成一组。 */
export const RUN_MIN = 3;

/** 卡片模式至少 RUN_MIN 个才折叠;紧凑模式超过 1 个就折叠成摘要;fold 为 none 时从不折叠。 */
export function shouldFoldRun(length: number, display: ToolDisplay, fold: ToolFold = "message"): boolean {
  if (fold === "none") return false;
  return display === "compact" ? length > 1 : length >= RUN_MIN;
}

/** 失败的工具数;思考分组折叠时用它在标题后提示。 */
export function countFailedTools(tools: readonly ToolTrace[]): number {
  return tools.filter((tool) => tool.status === "error").length;
}

/** 按界面顺序拍平后的回合内容,用于跨 Assistant 消息做位置分组。 */
export type RunningStage = RunningSummary & { id: string };

export type ProcessItem =
  | { kind: "boundary"; messageId: string }
  | { kind: "stage"; id: string; messageId: string; stage: RunningStage | null }
  | { kind: "thinking"; id: string; messageId: string; text: string }
  | { kind: "text"; id: string; messageId: string; text: string; precedingText?: string; fullText?: string }
  | { kind: "tool"; id: string; messageId: string; tool: ToolTrace };

/** 渲染节点:单个内容,或一段被折叠的工具。 */
export type ProcessNode =
  | { type: "thinking"; id: string; messageId: string; text: string }
  | { type: "text"; id: string; messageId: string; text: string; precedingText?: string; fullText?: string }
  | { type: "tool"; id: string; messageId: string; tool: ToolTrace }
  | { type: "run"; id: string; messageId: string; tools: ToolTrace[] };

/**
 * 子代理运行流的分块:用户消息单独一块;fold 为 position 时相邻助理消息合成一块,
 * 让工具分组可以跨消息合并,其余取值每条助理消息自成一块。
 */
export type AgentStreamBlock = { id: string; role: "user" | "assistant"; messages: UiMessage[] };

export function groupAgentStream(messages: UiMessage[], fold: ToolFold = "message"): AgentStreamBlock[] {
  const blocks: AgentStreamBlock[] = [];
  let run: UiMessage[] = [];
  const flush = () => {
    if (run.length === 0) return;
    blocks.push({ id: run[0]!.id, role: "assistant", messages: run });
    run = [];
  };
  for (const message of messages) {
    if (message.role === "user" || fold !== "position") {
      flush();
      blocks.push({ id: message.id, role: message.role, messages: [message] });
      continue;
    }
    run.push(message);
  }
  flush();
  return blocks;
}

type CallItem = Extract<ProcessItem, { kind: "tool" | "stage" }>;

function isArgumentPreview(tool: ToolTrace): boolean {
  return tool.status === "running" && tool.resultRecorded === undefined && !!tool.activity?.streaming;
}

/** Intra-message marker order is retained even when multiple markers fall
 * between the same two real calls. Their IDs also anchor streaming prose. */
function orderedCalls(message: UiMessage): CallItem[] {
  const markers = new Map<number, CallItem[]>();
  if (supportsThinkingGroups(message)) {
    for (const marker of message.runningSummaries ?? []) {
      if (!marker || !Number.isInteger(marker.toolIndex) || marker.toolIndex < 0 || marker.toolIndex > message.tools.length) {
        markers.clear();
        markers.set(0, [{ kind: "stage", id: "", messageId: message.id, stage: null }]);
        break;
      }
      const summary = parseRunningSummary(marker.summary);
      const id = typeof marker.id === "string" ? marker.id.trim() : "";
      const stage = summary && id ? { id, ...summary } : null;
      const at = markers.get(marker.toolIndex) ?? [];
      at.push({ kind: "stage", id, messageId: message.id, stage });
      markers.set(marker.toolIndex, at);
    }
  }
  const calls: CallItem[] = [];
  const previews = markers.size ? message.tools.filter(isArgumentPreview) : [];
  const started = previews.length ? message.tools.filter(tool => !isArgumentPreview(tool)) : message.tools;
  for (let i = 0; i <= started.length; i++) {
    const at = markers.get(i);
    if (at) calls.push(...at);
    const tool = started[i];
    if (tool) calls.push({ kind: "tool", id: tool.id, messageId: message.id, tool });
  }
  for (const tool of previews) calls.push({ kind: "tool", id: tool.id, messageId: message.id, tool });
  return calls;
}

/** The fallback view omits markers while preserving the position of prose
 * emitted immediately after one. The stored message and tool records stay intact. */
export function withoutRunningSummaries(message: UiMessage): UiMessage {
  if (!message.runningSummaries?.length) return message;
  const view = { ...message, runningSummaries: undefined };
  if (!message.textPositions?.some(position => position.afterCallId)) return view;
  const previousTools = new Map<string, string | undefined>();
  let previous: string | undefined;
  for (const call of orderedCalls(message)) {
    if (call.kind === "stage") previousTools.set(call.id, previous);
    else previous = call.id;
  }
  view.textPositions = message.textPositions.map(position => {
    if (!position.afterCallId || !previousTools.has(position.afterCallId)) return position;
    return { end: position.end, afterCallId: previousTools.get(position.afterCallId) };
  });
  return view;
}

function textSegments(message: UiMessage, calls: CallItem[]): Map<number, string> {
  const positions = message.textPositions;
  if (supportsThinkingGroups(message) && positions?.length && positions.at(-1)?.end === message.text.length) {
    const anchors = new Map(calls.map((call, i) => [call.id, i + 1]));
    const segments = new Map<number, string>();
    let previousIndex = 0;
    let offset = 0;
    for (const position of positions) {
      const index = position.afterCallId === undefined ? 0 : anchors.get(position.afterCallId);
      if (index === undefined || index < previousIndex || !Number.isInteger(position.end) || position.end <= offset || position.end > message.text.length) break;
      segments.set(index, (segments.get(index) ?? "") + message.text.slice(offset, position.end));
      offset = position.end;
      previousIndex = index;
    }
    if (offset === message.text.length) return segments;
  }
  // Older messages have only one reply body. Keep trailing visuals after its caption.
  let index = calls.length;
  while (index > 0) {
    const call = calls[index - 1]!;
    if (call.kind !== "tool" || call.tool.name !== visualToolName) break;
    index--;
  }
  return new Map([[index, message.text]]);
}

/** 把一轮里的助理消息按界面顺序拍平:思考、工具、正文。 */
export function buildTurnItems(
  messages: UiMessage[],
  options: { includeText?: (message: UiMessage, segmentId: string) => boolean; includeTool?: (tool: ToolTrace, message: UiMessage) => boolean } = {},
): ProcessItem[] {
  const items: ProcessItem[] = [];
  let previous: UiMessage | undefined;
  for (const message of messages) {
    if (message.role === "user") {
      items.push({ kind: "boundary", messageId: message.id });
      previous = undefined;
      continue;
    }
    if (previous && !continuesThinkingSection(previous, message)) {
      items.push({ kind: "boundary", messageId: message.id });
    }
    previous = message;
    if (message.thinking) items.push({ kind: "thinking", id: message.id, messageId: message.id, text: message.thinking });

    const calls = orderedCalls(message);
    const text = message.text ? textSegments(message, calls) : undefined;
    let textOffset = 0;
    for (let index = 0; index <= calls.length; index++) {
      const segment = text?.get(index);
      if (segment) {
        const id = `${message.id}:text${textOffset ? `:${textOffset}` : ""}`;
        const precedingText = textOffset ? message.text.slice(0, textOffset) : undefined;
        textOffset += segment.length;
        items.push(options.includeText?.(message, id) === false
          ? { kind: "boundary", messageId: message.id }
          : { kind: "text", id, messageId: message.id, text: segment, precedingText, fullText: text!.size > 1 ? message.text : undefined });
      }
      const call = calls[index];
      if (!call) continue;
      items.push(call.kind === "tool" && options.includeTool?.(call.tool, message) === false
        ? { kind: "boundary", messageId: message.id }
        : call);
    }
    if (message.planIds?.length) items.push({ kind: "boundary", messageId: message.id });
  }
  return items;
}

/**
 * 位置关系分组:相邻的可折叠工具合成一段,中间不看消息边界。
 * 其余思考、可见正文和交互卡片等不可折叠工具仍打断工具折叠,阈值沿用卡片/紧凑规则。
 */
export function groupProcessItems(items: ProcessItem[], display: ToolDisplay): ProcessNode[] {
  const nodes: ProcessNode[] = [];
  let run: Extract<ProcessItem, { kind: "tool" }>[] = [];

  const flush = () => {
    if (run.length === 0) return;
    const tools = run.map((item) => item.tool);
    if (shouldFoldRun(tools.length, display)) {
      nodes.push({ type: "run", id: run[0]!.id, messageId: run[0]!.messageId, tools });
    } else {
      for (const item of run) {
        nodes.push({ type: "tool", id: item.id, messageId: item.messageId, tool: item.tool });
      }
    }
    run = [];
  };

  for (const item of items) {
    if (item.kind === "tool" && foldableToolNames.has(item.tool.name)) {
      run.push(item);
      continue;
    }
    flush();
    if (item.kind === "boundary" || item.kind === "stage") continue;
    if (item.kind === "tool") nodes.push({ type: "tool", id: item.id, messageId: item.messageId, tool: item.tool });
    else nodes.push({ type: item.kind, id: item.id, messageId: item.messageId, text: item.text });
  }
  flush();
  return nodes;
}

/** 连贯模式分组里的一项:一次思考总结,或一次工具调用。 */
export type CoherentEntry = Extract<ProcessNode, { type: "thinking" | "tool" }>;

export type CoherentNode =
  | { type: "group"; id: string; messageId: string; entries: CoherentEntry[]; stage?: RunningStage }
  | { type: "visual"; id: string; messageId: string; tool: ToolTrace }
  | Extract<ProcessNode, { type: "text" | "tool" }>;

const standaloneTools = new Set(["ask_user_question", "submit_plan", "submit_outcome", "recommend_actions", visualToolName]);

/** Both desktop views consume this sequence. A marker's id identifies its group
 * even as calls are appended and results replace the original trace in place. */
export function groupCoherentItems(items: ProcessItem[]): CoherentNode[] {
  const nodes: CoherentNode[] = [];
  let group: Extract<CoherentNode, { type: "group" }> | undefined;
  for (const item of items) {
    if (item.kind === "stage") {
      if (!item.stage) {
        if (group?.stage) group = undefined;
      } else if (group?.stage?.inProgress !== item.stage.inProgress || group.stage.completed !== item.stage.completed) {
        group = { type: "group", id: `stage:${item.stage.id}`, messageId: item.messageId, stage: item.stage, entries: [] };
        nodes.push(group);
      }
      continue;
    }
    if (item.kind === "boundary" || item.kind === "text") {
      group = undefined;
      if (item.kind === "text") nodes.push({ type: "text", id: item.id, messageId: item.messageId, text: item.text, precedingText: item.precedingText, fullText: item.fullText });
      continue;
    }
    if (item.kind === "tool" && group?.stage && isArgumentPreview(item.tool)) continue;
    if (item.kind === "tool" && !item.tool.activity?.mcp && standaloneTools.has(item.tool.name)) {
      group = undefined;
      nodes.push({ type: item.tool.name === visualToolName ? "visual" : "tool", id: item.id, messageId: item.messageId, tool: item.tool });
      continue;
    }
    if (item.kind === "thinking" && !item.text.trim()) continue;
    if (!group) {
      group = { type: "group", id: item.id, messageId: item.messageId, entries: [] };
      nodes.push(group);
    }
    group.entries.push(item.kind === "thinking"
      ? { type: "thinking", id: item.id, messageId: item.messageId, text: item.text }
      : { type: "tool", id: item.id, messageId: item.messageId, tool: item.tool });
  }
  return nodes.filter(node => node.type !== "group" || node.entries.length || node === group);
}

/** 折叠标题里列出的动作,编辑、读取、运行、使用工具,按固定顺序;写入文件算编辑,其余工具统称使用工具。 */
export type CoherentAction = "edit" | "read" | "bash" | "tools";

export function coherentActions(entries: readonly CoherentEntry[]): CoherentAction[] {
  const found = new Set<CoherentAction>();
  for (const entry of entries) {
    if (entry.type !== "tool") continue;
    const name = entry.tool.name;
    if (name === "edit" || name === "write") found.add("edit");
    else if (name === "read") found.add("read");
    else if (name === "bash") found.add("bash");
    else found.add("tools");
  }
  return (["edit", "read", "bash", "tools"] as const).filter((action) => found.has(action));
}

export type StageHeading =
  | { kind: "title"; text: string }
  | { kind: "failed" | "stopped" | "incomplete" | "commands" | "tools"; count: number };

// Match complete, observable claims. A successful command cannot validate the
// rest of a generated sentence (for example, a commit followed by a push).
const changeCheckTitle = /^(?:(?:checked|reviewed|inspected) (?:the )?changes|已(?:核对|核對|检查|檢查)(?:改动|改動|变更|變更)|変更を確認しました|변경 사항을 확인했습니다)$/iu;
const testRunTitle = /^(?:ran (?:the )?tests|已(?:运行|执行)测试|已(?:運行|執行)測試|テストを実行しました|테스트를 실행했습니다)$/iu;
// Deliberately limited to single commands and known display flags.
const inspectGitCommand = /^git +(?:diff|status)(?: +(?:--(?:cached|staged|short|branch|stat|name-only|name-status|no-color|porcelain)|-(?:s|b|sb)))*(?: +--(?: +[\w./-]+)+)?$/;
const testCommand = /^(?:pnpm|npm|yarn|bun)(?: +--filter +[\w@./-]+)? +(?:run +)?test(?::[\w:-]+)?$/;
const testResults = /(?:^|\s)(?:[1-9]\d* (?:passed|passing)|(?:pass|passed) +[1-9]\d*)\b/im;

// Git prints the local branch and abbreviated object ID when it makes a
// commit. A fast-forward push identifies that same object in the ref update.
const commitCommand = /^git +commit(?: +(?:-m|-am) +(?:[\w./:-]+|'[^'\r\n]*'|"[^"\x60$\\\r\n]*"))?$/;
const pushCommand = /^git +push(?: +(?:-u|--set-upstream))?(?: +[\w][\w./-]*(?: +[\w][\w./:-]*)?)?$/;
const commitReceipt = /^\[([\w./-]+)(?: \(root-commit\))? ([a-f\d]{7,64})\] .+/m;
const pushReceipt = /^To [^\r\n]+\r?\n +[a-f\d]{7,64}\.\.([a-f\d]{7,64}) +([\w./-]+) -> [\w./-]+[ \t]*\r?$/m;
const newBranchReceipt = /^To [^\r\n]+\r?\n +\* +\[new branch\] +([\w./-]+) -> [\w./-]+[ \t]*\r?$/m;

function committedAndPushed(tools: readonly ToolTrace[]): boolean {
  let commit: RegExpExecArray | null = null;
  for (const { name, activity } of tools) {
    if (name !== "bash" || activity.mcp) continue;
    const command = activity.command?.trim() ?? "";
    const body = activity.body ?? "";
    const parts = command.split(/ +&& +/);
    const paired = parts.length === 2 && commitCommand.test(parts[0]!) && pushCommand.test(parts[1]!);
    if (paired || commitCommand.test(command)) commit = commitReceipt.exec(body);
    if (commit && (paired || pushCommand.test(command))) {
      const update = pushReceipt.exec(body);
      if (update && (update[2] === commit[1] || update[2] === "HEAD")
        && (update[1]!.startsWith(commit[2]!) || commit[2]!.startsWith(update[1]!))) return true;
      // Git omits object IDs on a first push. Only recognize the freshly
      // committed branch with no intervening shell command.
      if (newBranchReceipt.exec(body)?.[1] === commit[1]) return true;
    }
    if (!commitCommand.test(command)) commit = null;
  }
  return false;
}

function supportsCompletedTitle(title: string, tools: readonly ToolTrace[]): boolean {
  const caption = title.trim().replace(/[.。]$/, "");
  if (/^(?:已提交(?:并|並)推送|committed and pushed)$/iu.test(caption)) return committedAndPushed(tools);
  if (changeCheckTitle.test(caption)) {
    return tools.some(tool => tool.name === "bash" && !tool.activity.mcp && inspectGitCommand.test(tool.activity.command?.trim() ?? ""));
  }
  if (testRunTitle.test(caption)) {
    return tools.some(tool => tool.name === "bash" && !tool.activity.mcp && testCommand.test(tool.activity.command?.trim() ?? "")
      && testResults.test(tool.activity.body ?? ""));
  }

  const read = /^(?:(?:read|checked) +|已(?:读取|讀取|核对|核對) *)(.+)$/iu.exec(caption);
  const edit = /^(?:(?:edited|updated) +|已(?:编辑|編輯|修改|更新) *)(.+)$/iu.exec(caption);
  const target = (read ?? edit)?.[1];
  if (!target) return false;
  const paths = new Set<string>();
  for (const { name, activity } of tools) {
    if (activity.mcp || !activity.path) continue;
    if (read ? name === "read" : name === "edit" || name === "write") paths.add(activity.path);
  }
  if (/^files$/i.test(target)) return paths.size >= 2;
  if (/^(?:file|文件|檔案)$/i.test(target)) return paths.size >= 1;
  return [...paths].some(path => target === path || target === path.split("/").at(-1));
}

export function runningStageHeading(
  stage: RunningStage,
  entries: readonly CoherentEntry[],
  state: { live: boolean; stopped: boolean; failed?: boolean },
): StageHeading {
  const tools = entries.flatMap(entry => entry.type === "tool" ? [entry.tool] : []);
  if (state.stopped) return { kind: "stopped", count: tools.length };
  const failures = countFailedTools(tools);
  if (failures || state.failed) return { kind: "failed", count: failures };
  if (state.live) return { kind: "title", text: stage.inProgress };
  if (!tools.length || tools.some(tool => tool.status !== "done" || tool.resultRecorded !== true)) {
    return { kind: "incomplete", count: tools.length };
  }
  if (supportsCompletedTitle(stage.completed, tools)) return { kind: "title", text: stage.completed };
  return { kind: tools.every(tool => tool.name === "bash" && !tool.activity.mcp) ? "commands" : "tools", count: tools.length };
}

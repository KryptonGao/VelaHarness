import {
  diffCounts,
  localizeZh,
  redactSensitive,
  relativePath,
  visualToolName,
  type AppLocale,
  type CheckpointTimeline,
  type ConversationExportOptions,
  type TraceNode,
  type TraceSnapshot,
  type TranscriptMessage,
  type TranscriptTool,
  type UiToolCall,
  toolCallsFromMessages,
} from "@vela/shared";
import { homedir } from "node:os";
import { renderExportHtml } from "./conversation-export-html";
import { escapeHtml } from "./conversation-export-prose";
import { exportAssistantText, UiExportNumbering, type UiExportContext, type UiStateReader } from "./intelligent-ui-export";

export interface ConversationExportInput {
  conversation: { id: string; title: string; cwd: string; createdAt: number; updatedAt: number };
  messages: readonly TranscriptMessage[];
  /** Null when the trace is excluded or unavailable. */
  trace: TraceSnapshot | null;
  /** Full text of failed trace nodes, by node id. */
  failureDetails?: ReadonlyMap<string, string>;
  /** Null when the workspace has no file checkpoints. */
  checkpoints: CheckpointTimeline | null;
  locale: AppLocale;
  appVersion: string;
  /** Reads the renderer's saved Intelligent UI state so exported UI shows the user's last inputs. */
  readUiState?: UiStateReader;
  exportedAt?: Date;
  homeDir?: string;
}

/** Renderer input is untrusted: only the known flags survive. */
export function parseExportOptions(raw: unknown): ConversationExportOptions {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (input.format !== "markdown" && input.format !== "html") throw new Error("导出格式不正确");
  return {
    format: input.format,
    includeTrace: input.includeTrace === true,
    includeThinking: input.includeThinking === true,
    includeDiffs: input.includeDiffs === true,
  };
}

/** What the exporter reads: the options plus nothing else, so the renderer cannot widen the output. */
export type ConversationExportSettings = ConversationExportOptions;

export type ExportBlock =
  | { t: "heading"; level: 1 | 2 | 3 | 4; text: string; id?: string }
  | { t: "text"; text: string }
  | { t: "message"; role: "user" | "assistant"; label: string; stamp: string; model?: string; body: string; thinking?: Block; extras: Block[] }
  | { t: "code"; lang: string; text: string }
  | { t: "list"; items: string[] }
  | { t: "table"; head: string[]; rows: string[][]; layout?: "metadata" | "overview" }
  | { t: "details"; summary: string; blocks: Block[] };

type Block = ExportBlock;

const bodyLimit = 4000;
const compactBodyLimit = 1200;
const failureLimit = 2000;
const timelineLimit = 1000;
const noBodyTools = new Set(["read", "update_plan", visualToolName]);

const pad = (value: number) => String(value).padStart(2, "0");

/** UTC, so a postmortem reads the same on every machine. */
export function exportTimestamp(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "–";
  const date = new Date(ms);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}Z`;
}

function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "–";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${pad(seconds % 60)}s`;
}

function clip(text: string, limit: number, label: (omitted: number) => string): string {
  return text.length > limit ? `${text.slice(0, limit)}\n${label(text.length - limit)}` : text;
}

interface FileTotals { path: string; added: number; removed: number; edits: number }

interface Turn {
  index: number;
  user: TranscriptMessage | null;
  assistants: TranscriptMessage[];
}

/** One turn per visible user message; assistant messages before the first user message form turn 0. */
function splitTurns(messages: readonly TranscriptMessage[]): Turn[] {
  const turns: Turn[] = [];
  for (const message of messages) {
    if (message.role === "user") turns.push({ index: turns.length, user: message, assistants: [] });
    else {
      if (turns.length === 0) turns.push({ index: 0, user: null, assistants: [] });
      turns.at(-1)!.assistants.push(message);
    }
  }
  return turns;
}

function toolHeadline(tool: TranscriptTool): string {
  const { activity } = tool;
  const name = activity.mcp ? `${activity.mcp.server}/${activity.mcp.tool}` : tool.name;
  const subject = activity.command?.split("\n")[0] ?? activity.path ?? activity.visual?.title ?? "";
  return subject ? `${name} · ${subject.length > 160 ? `${subject.slice(0, 160)}…` : subject}` : name;
}

/** Builds the document model once; both formats render the same blocks. */
function buildBlocks(input: ConversationExportInput, settings: ConversationExportSettings): Block[] {
  const t = (zh: string, en: string, ...args: unknown[]): string =>
    localizeZh(input.locale, zh, en).replace(/\{(\d+)\}/g, (match, index: string) => (args[Number(index)] === undefined ? match : String(args[Number(index)])));
  const clipLabel = (omitted: number) => `… ${t("输出已截断,省略 {0} 个字符", "output truncated, {0} characters omitted", omitted)}`;
  const turns = splitTurns(input.messages);
  const checkpointTurns = input.checkpoints?.turns ?? [];
  const blocks: Block[] = [];

  // Aggregate first: the overview and the per-file table need the totals before the turns are written.
  const files = new Map<string, FileTotals>();
  let toolCalls = 0;
  const failedTools: { turn: number; tool: TranscriptTool }[] = [];
  for (const turn of turns) {
    for (const message of turn.assistants) {
      for (const tool of message.tools) {
        toolCalls += 1;
        if (tool.status === "error") failedTools.push({ turn: turn.index, tool });
        if (tool.status !== "done" || (tool.name !== "edit" && tool.name !== "write") || !tool.activity.path) continue;
        const path = relativePath(tool.activity.path, input.conversation.cwd);
        const totals = files.get(path) ?? { path, added: 0, removed: 0, edits: 0 };
        const counts = tool.activity.diff ? diffCounts(tool.activity.diff) : { added: 0, removed: 0 };
        totals.added += counts.added;
        totals.removed += counts.removed;
        totals.edits += 1;
        files.set(path, totals);
      }
    }
  }
  const fileList = [...files.values()];
  const added = fileList.reduce((sum, file) => sum + file.added, 0);
  const removed = fileList.reduce((sum, file) => sum + file.removed, 0);
  const trace = settings.includeTrace ? input.trace : null;
  const failedNodes = trace?.nodes.filter(node => node.status === "Failed" || node.status === "Interrupted") ?? [];

  blocks.push({ t: "heading", level: 1, text: input.conversation.title.trim() || t("未命名对话", "Untitled chat") });
  blocks.push({
    t: "table", layout: "metadata",
    head: [t("项目", "Item"), t("内容", "Value")],
    rows: [
      [t("导出时间", "Exported"), exportTimestamp((input.exportedAt ?? new Date()).getTime())],
      [t("对话 ID", "Conversation ID"), input.conversation.id],
      [t("工作区", "Workspace"), input.conversation.cwd],
      [t("创建时间", "Created"), exportTimestamp(input.conversation.createdAt)],
      [t("更新时间", "Updated"), exportTimestamp(input.conversation.updatedAt)],
      ["Vela", input.appVersion],
    ],
  });

  const overview: string[][] = [
    [t("对话轮数", "Turns"), String(turns.filter(turn => turn.user).length)],
    [t("工具调用", "Tool calls"), String(toolCalls)],
    [t("失败的工具调用", "Failed tool calls"), String(failedTools.length)],
    [t("修改的文件", "Files changed"), String(fileList.length)],
    [t("新增 / 删除行", "Lines added / removed"), `+${added} / −${removed}`],
  ];
  if (trace) {
    const tokens = trace.requests.reduce((sum, request) => sum + (request.usage?.totalTokens ?? 0), 0);
    const spent = trace.requests.reduce((sum, request) => sum + (request.durationMs ?? 0), 0);
    overview.push([t("模型请求", "Model requests"), `${trace.requests.length} · ${duration(spent)}`]);
    overview.push([t("总 token", "Total tokens"), tokens.toLocaleString("en-US")]);
  }
  blocks.push({ t: "heading", level: 2, text: t("概览", "Overview") });
  blocks.push({ t: "table", layout: "overview", head: [t("项目", "Item"), t("内容", "Value")], rows: overview });

  if (failedTools.length > 0 || failedNodes.length > 0) {
    blocks.push({ t: "heading", level: 2, text: t("失败与中断", "Failures") });
    if (failedTools.length > 0) {
      blocks.push({
        t: "list",
        items: failedTools.map(({ turn, tool }) => {
          const reason = (tool.activity.body ?? "").replace(/\s+/g, " ").trim();
          return `${t("第 {0} 轮", "Turn {0}", turn + 1)} · ${toolHeadline(tool)}${reason ? ` — ${reason.length > 240 ? `${reason.slice(0, 240)}…` : reason}` : ""}`;
        }),
      });
    }
    for (const node of failedNodes) {
      const text = input.failureDetails?.get(node.id) ?? node.summary;
      blocks.push({
        t: "details",
        summary: `${t("第 {0} 轮", "Turn {0}", node.turn)} · ${node.kind}${node.toolName ? ` · ${node.toolName}` : ""} · ${node.status}`,
        blocks: [{ t: "code", lang: "", text: clip(text, failureLimit, clipLabel) }],
      });
    }
  }

  if (fileList.length > 0) {
    blocks.push({ t: "heading", level: 2, text: t("文件变更", "File changes") });
    blocks.push({
      t: "table",
      head: [t("文件", "File"), "+", "−", t("编辑次数", "Edits")],
      rows: fileList.map(file => [file.path, String(file.added), String(file.removed), String(file.edits)]),
    });
  }

  blocks.push({ t: "heading", level: 2, id: "conversation", text: t("对话记录", "Conversation") });
  const uiNumbering = new UiExportNumbering();
  const uiContext: UiExportContext = {
    conversationId: input.conversation.id,
    readUiState: input.readUiState,
    label: t("交互界面（静态文字版）", "Interactive UI (static text)"),
    omitted: t("[交互界面无法导出]", "[Interactive UI could not be exported]"),
    appOmitted: t("[沙盒微应用不会被导出]", "[Sandboxed micro-app is not exported]"),
    now: (input.exportedAt ?? new Date()).getTime(),
  };
  // 界面数据源只能取自会话里真实的工具调用：按消息顺序累积，和渲染层一致。
  const uiToolCalls: UiToolCall[] = [];
  for (const turn of turns) {
    blocks.push({ t: "heading", level: 3, id: `turn-${turn.index + 1}`, text: t("第 {0} 轮", "Turn {0}", turn.index + 1) });
    if (turn.user) {
      const images = turn.user.images?.length ?? 0;
      blocks.push({ t: "message", role: "user", label: t("用户", "User"), stamp: turn.user.timestamp === null ? "" : exportTimestamp(turn.user.timestamp), body: turn.user.text,
        extras: images ? [{ t: "text", text: t("[{0} 张图片已省略]", "[{0} image(s) omitted]", images) }] : [] });
    }
    for (const message of turn.assistants) {
      const uiMessageId = uiNumbering.next(message.text);
      uiToolCalls.push(...toolCallsFromMessages([message], 0));
      uiContext.toolCalls = uiToolCalls;
      // Use only the transcript field displayed by the client, never raw provider/trace reasoning.
      const thinking: Block | undefined = settings.includeThinking && message.thinking.trim()
        ? { t: "details", summary: t("思考过程", "Thinking"), blocks: [{ t: "text", text: message.thinking }] } : undefined;
      const body = message.text.trim() ? exportAssistantText(message.text, uiMessageId, uiContext) : "";
      const extras = message.tools.flatMap(tool => toolBlocks(tool, input.conversation.cwd, settings, clipLabel, t));
      if (thinking || body || extras.length) blocks.push({ t: "message", role: "assistant", label: t("助手", "Assistant"),
        stamp: message.timestamp === null ? "" : exportTimestamp(message.timestamp), model: message.model, body, thinking, extras });
    }
    const checkpoint = checkpointTurns[turn.index];
    if (checkpoint?.changedFiles && checkpoint.changedFiles.length > 0) {
      blocks.push({ t: "text", text: `**${t("本轮检查点记录的文件改动", "Files changed in this turn (checkpoint)")}**` });
      blocks.push({ t: "list", items: checkpoint.changedFiles });
    }
  }

  if (trace && settings.includeTrace) blocks.push(...traceBlocks(trace, t));
  return blocks;
}

function toolBlocks(
  tool: TranscriptTool,
  cwd: string,
  settings: ConversationExportSettings,
  clipLabel: (omitted: number) => string,
  t: (zh: string, en: string, ...args: unknown[]) => string,
): Block[] {
  const { activity } = tool;
  const mark = tool.status === "error" ? "✗" : "✓";
  const summary = `${mark} ${toolHeadline(tool)}`;
  if (tool.name === visualToolName && tool.status !== "error" && activity.visual) {
    return [{ t: "list", items: [`${summary} — ${t("[可视化视图已省略]", "[Visual preview omitted]")}`] }];
  }
  const inner: Block[] = [];
  if (activity.command && activity.command.includes("\n")) inner.push({ t: "code", lang: "bash", text: activity.command });
  if (settings.includeDiffs && activity.diff && (tool.name === "edit" || tool.name === "write")) {
    const path = activity.path ? relativePath(activity.path, cwd) : "";
    const counts = diffCounts(activity.diff);
    inner.push({ t: "text", text: `${path ? `\`${path}\` ` : ""}(+${counts.added} −${counts.removed})` });
    inner.push({ t: "code", lang: "diff", text: activity.diff });
  } else if (activity.body && !noBodyTools.has(tool.name)) {
    const limit = tool.name === "bash" || tool.status === "error" ? bodyLimit : compactBodyLimit;
    inner.push({ t: "code", lang: "", text: clip(activity.body, limit, clipLabel) });
  }
  return inner.length > 0 ? [{ t: "details", summary, blocks: inner }] : [{ t: "list", items: [summary] }];
}

function traceBlocks(trace: TraceSnapshot, t: (zh: string, en: string, ...args: unknown[]) => string): Block[] {
  const blocks: Block[] = [{ t: "heading", level: 2, text: t("轨迹", "Trace") }];
  if (trace.warning) blocks.push({ t: "text", text: trace.warning });
  if (trace.requests.length > 0) {
    blocks.push({ t: "heading", level: 3, text: t("模型请求", "Model requests") });
    blocks.push({
      t: "table",
      head: ["#", t("轮", "Turn"), t("模型", "Model"), t("状态", "Status"), t("耗时", "Duration"), t("首 token", "First token"), t("输入", "Input"), t("输出", "Output"), t("缓存读取", "Cache read")],
      rows: trace.requests.map(request => [
        String(request.number), String(request.turn), request.model, request.status, duration(request.durationMs), duration(request.firstTokenMs),
        request.usage ? String(request.usage.input) : "–", request.usage ? String(request.usage.output) : "–", request.usage ? String(request.usage.cacheRead) : "–",
      ]),
    });
  }
  const nodes: TraceNode[] = trace.nodes.filter(node => node.kind !== "state" || node.status !== "Completed");
  if (nodes.length > 0) {
    blocks.push({ t: "heading", level: 3, text: t("时间线", "Timeline") });
    if (nodes.length > timelineLimit) blocks.push({ t: "text", text: t("时间线过长,仅列出前 {0} 条", "Timeline truncated to the first {0} entries", timelineLimit) });
    blocks.push({
      t: "table",
      head: ["#", t("轮", "Turn"), t("类型", "Kind"), t("工具", "Tool"), t("状态", "Status"), t("耗时", "Duration"), t("摘要", "Summary")],
      rows: nodes.slice(0, timelineLimit).map(node => [
        String(node.sequence), String(node.turn), node.kind,
        node.mcp ? `${node.mcp.server}/${node.mcp.tool}` : (node.toolName ?? ""),
        node.status, duration(node.durationMs), node.summary.length > 160 ? `${node.summary.slice(0, 160)}…` : node.summary,
      ]),
    });
  }
  return blocks;
}

// ── Markdown ────────────────────────────────────────────────────────────────

/** A fence longer than any backtick run in the content, so output containing ``` cannot close it early. */
function fence(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(match => match[0].length));
  return "`".repeat(longest + 1);
}

const cell = (value: string) => value.replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");

function markdownBlock(block: Block): string {
  switch (block.t) {
    case "heading": return `${"#".repeat(block.level)} ${block.text.replace(/\s+/g, " ")}`;
    case "text": return block.text;
    case "message": {
      const stamp = block.stamp ? ` · ${block.stamp}` : "";
      const parts = block.thinking ? [markdownBlock(block.thinking)] : [];
      if (block.role === "user" || block.body) parts.push(`**${block.label}**${stamp}`);
      if (block.body.trim()) parts.push(block.role === "user" ? block.body.split("\n").map(line => `> ${line}`.trimEnd()).join("\n") : block.body);
      return [...parts, ...block.extras.map(markdownBlock)].join("\n\n");
    }
    case "code": { const f = fence(block.text); return `${f}${block.lang}\n${block.text}\n${f}`; }
    case "list": return block.items.map(item => `- ${item.replace(/\n/g, " ")}`).join("\n");
    case "table":
      return [`| ${block.head.map(cell).join(" | ")} |`, `| ${block.head.map(() => "---").join(" | ")} |`, ...block.rows.map(row => `| ${row.map(cell).join(" | ")} |`)].join("\n");
    case "details":
      return `<details>\n<summary>${escapeHtml(block.summary)}</summary>\n\n${block.blocks.map(markdownBlock).join("\n\n")}\n\n</details>`;
  }
}

/**
 * redactSensitive covers JSON keys, bearer headers and URL parameters. Exports also carry shell output and pasted
 * environments, so `NAME=value` assignments to secret-looking names and well-known token shapes are masked too.
 * The key must *end* in the secret word, so `max_tokens: 4096` survives.
 */
const assignedSecret = /\b([\w.-]*(?:token|secret|passwd|password|api[_-]?key|access[_-]?key|private[_-]?key))(\s*[=:]\s*)("[^"\n]*"|'[^'\n]*'|[^\s"',;]+)/gi;
const knownTokens = /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})/g;

function rewrite(text: string, input: ConversationExportInput): string {
  const home = input.homeDir ?? homedir();
  const redacted = (redactSensitive(text) as string)
    .replace(assignedSecret, (_match, key: string, separator: string) => `${key}${separator}••••••••`)
    .replace(knownTokens, "••••••••");
  return home.length > 1 ? redacted.split(home).join("~") : redacted;
}

/** Renders the conversation, its tool diffs and (optionally) the trace. Secrets and the home directory are scrubbed from the result. */
export function buildConversationExport(input: ConversationExportInput, settings: ConversationExportSettings): string {
  const blocks = buildBlocks(input, settings);
  const footer = localizeZh(input.locale, "由 Vela {0} 导出。导出内容经过自动脱敏,分享前请自行检查。", "Exported by Vela {0}. Content is redacted automatically; review it before sharing.").replace("{0}", input.appVersion);
  if (settings.format === "markdown") {
    return rewrite(`${blocks.map(markdownBlock).join("\n\n")}\n\n---\n\n*${footer}*\n`, input);
  }
  // Scrub each source field before Markdown tokenization or HTML escaping can split a credential.
  return renderExportHtml(blocks, input.locale, footer, value => rewrite(value, input));
}

/** `<title>-<UTC date>.md|html`, with characters that are unsafe in file names replaced. */
export function conversationExportFileName(title: string, format: ConversationExportSettings["format"], date = new Date()): string {
  const slug = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).trim() || "chat";
  return `${slug}-${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}.${format === "markdown" ? "md" : "html"}`;
}

import { Fragment, useMemo, type ReactNode } from "react";
import { visualToolName, type ToolTrace } from "@vela/shared";
import type { ToolDisplay, ToolFold } from "../hooks/usePreferences";
import type { UiMessage } from "../hooks/useSession";
import { partitionThinkingGroups } from "../thinking-model";
import { AssistantMarkdown } from "./intelligent-ui/AssistantMarkdown";
import type { QuestionReplyHandler } from "./QuestionCard";
import { CoherentGroup, Thinking } from "./Thinking";
import { useThinkingGroupMode } from "./ThinkingGroupModeContext";
import { CompactToolGroup, CompactToolLine, ToolCard, ToolList, ToolRunGroup, type QuestionLookup } from "./ToolCard";
import { toolCompactKind } from "./tool-compact";
import { buildTurnItems, groupCoherentItems, groupProcessItems } from "./tool-sequence";

interface SequenceProps {
  conversationId?: string | null;
  agentId?: string;
  messages: UiMessage[];
  activeAssistantId?: string;
  stopped?: boolean;
  failed?: boolean;
  entering?: Set<string>;
  includeText?: (message: UiMessage, segmentId: string) => boolean;
  includeTool?: (tool: ToolTrace, message: UiMessage) => boolean;
  toolDisplay: ToolDisplay;
  toolFold?: ToolFold;
  getQuestion?: QuestionLookup;
  onReplyQuestion?: QuestionReplyHandler;
}

/** Both chat surfaces pass one turn and the original assistant identities. */
export function ToolSequence(props: SequenceProps) {
  const sections = useMemo(() => partitionThinkingGroups(props.messages), [props.messages]);
  const last = props.messages.at(-1);
  const active = props.activeAssistantId ? props.messages.find(message => message.id === props.activeAssistantId) : undefined;
  return <>{sections.map(section => (
    <ModelToolSequence {...props} key={section.id} messages={section.messages} gpt={section.coherent}
      running={Boolean(active && (active.turnStartedAt === undefined || section.messages[0]?.turnStartedAt === undefined
        || active.turnStartedAt === section.messages[0]?.turnStartedAt))}
      activeAssistantId={section.messages.some(message => message.id === props.activeAssistantId) ? props.activeAssistantId : undefined}
      stopped={section.messages.some(message => message.turnStopped) || (section.messages.at(-1) === last && props.stopped)}
      failed={section.messages.some(message => message.turnFailed) || (section.messages.at(-1) === last && props.failed)} />
  ))}</>;
}

function ModelToolSequence({
  messages, conversationId, agentId, gpt, running, activeAssistantId, entering, includeText, includeTool, toolDisplay, toolFold,
  getQuestion, onReplyQuestion, stopped, failed,
}: SequenceProps & { gpt: boolean; running: boolean }) {
  const fallbackStyle = useThinkingGroupMode();
  const recordScope = useMemo(() => conversationId ? { conversationId, agentId } : undefined, [conversationId, agentId]);
  const compact = toolDisplay === "compact";
  const items = useMemo(() => buildTurnItems(messages, { includeText, includeTool }), [messages, includeText, includeTool]);
  const nodes = useMemo(() => gpt ? groupCoherentItems(items) : toolFold === "position" ? groupProcessItems(items, toolDisplay) : [], [gpt, items, toolDisplay, toolFold]);
  const active = activeAssistantId ? messages.find(message => message.id === activeAssistantId) : undefined;
  const renderTool = (tool: ToolTrace, staged = false, live = false) => {
    const missingResult = staged && ((tool.status === "done" && tool.resultRecorded !== true) || (tool.status === "running" && !live));
    const scope = staged ? recordScope : undefined;
    return compact && !missingResult && toolCompactKind(tool.name)
      ? <CompactToolLine key={tool.id} tool={tool} recordScope={scope} />
      : <ToolCard key={tool.id} tool={tool} getQuestion={getQuestion} onReplyQuestion={onReplyQuestion}
          compact={compact} staged={staged} missingResult={missingResult} recordScope={scope} />;
  };
  const wrap = (id: string, messageId: string, kind: string, content: ReactNode) => (
    <div key={id} data-arrival-key={`${messageId}:${kind}`} className={entering?.has(messageId) ? "message-enter" : undefined}>{content}</div>
  );

  // A neighbouring GPT response must not change another model's tool-fold preference.
  if (!gpt && toolFold !== "position") {
    return <>{messages.map(message => {
      const tools = message.tools.filter(tool => includeTool?.(tool, message) ?? true);
      const beforeText = tools.filter(tool => tool.name !== visualToolName);
      return <Fragment key={message.id}>
        {message.thinking && <Thinking text={message.thinking} active={active === message && !message.text} messageId={message.id} showActivityIndicator={compact} />}
        {beforeText.length > 0 && <ToolList tools={beforeText} display={toolDisplay} fold={toolFold} getQuestion={getQuestion} onReplyQuestion={onReplyQuestion} />}
        {message.text && (includeText?.(message, `${message.id}:text`) ?? true) && <div className="agent-reply-prose"><AssistantMarkdown text={message.text} messageId={message.id} streaming={active === message} /></div>}
        {tools.filter(tool => tool.name === visualToolName).map(tool => renderTool(tool))}
      </Fragment>;
    })}</>;
  }

  return <>{nodes.map((node, index) => {
    if (node.type === "group") {
      const tools = node.entries.flatMap(entry => entry.type === "tool" ? [entry.tool] : []);
      const unresolved = tools.some(tool => tool.resultRecorded === false || tool.status === "running");
      const terminal = unresolved || index === nodes.length - 1;
      const live = running && !failed && !stopped && (tools.some(tool => tool.status === "running")
        || Boolean(active && index === nodes.length - 1 && (node.stage || !active.text)));
      if (!live && !tools.length && !node.stage) return null;
      return wrap(node.id, node.messageId, "thinking", (
        <CoherentGroup entries={node.entries} stage={node.stage} live={live} stopped={terminal && stopped}
          failed={terminal && failed} showActivityIndicator={compact} codexModern={fallbackStyle === "codex-modern"}>
          {!!tools.length && <div className={compact ? "tool-card-list is-compact" : "tool-card-list"}>{tools.map(tool => renderTool(tool, !!node.stage, live))}</div>}
        </CoherentGroup>
      ));
    }
    if (node.type === "text") return wrap(node.id, node.messageId, "text", (
      <div className="agent-reply-prose"><AssistantMarkdown text={node.text} precedingText={node.precedingText} fullText={node.fullText} messageId={node.messageId} streaming={node.messageId === activeAssistantId} /></div>
    ));
    if (node.type === "thinking") return wrap(node.id, node.messageId, "thinking", (
      <Thinking text={node.text} active={node.messageId === activeAssistantId && !active?.text && !active?.tools.length} messageId={node.messageId} showActivityIndicator={compact} />
    ));
    const content = node.type !== "run" ? renderTool(node.tool) : compact
      ? <CompactToolGroup tools={node.tools} sequenceId={node.id} />
      : <ToolRunGroup tools={node.tools} />;
    return <div key={node.id} data-arrival-key={`${node.messageId}:tools`} className={compact ? "tool-card-list is-compact" : "tool-card-list"}>{content}</div>;
  })}</>;
}

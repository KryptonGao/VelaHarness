import type { AgentControlAction, AgentInfo } from "@vela/shared";
import { webChatMessages } from "./web-chat-messages";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { AgentRosterMenu } from "./AgentRosterMenu";
import { AgentHeaderMetric } from "./AgentHeaderMetric";
import { useEntryArrival } from "../hooks/useEntryArrival";
import type { ToolDisplay, ToolFold } from "../hooks/usePreferences";
import { useFrameTask } from "../hooks/useFrameTask";
import { emptyMessages, type MessageStore } from "../hooks/message-store";
import { useMessages } from "../hooks/useMessages";
import type { UiMessage } from "../hooks/useSession";
import { tr, useAppLocale } from "../locale";
import { agentNameFromReference } from "../agent-roster";
import { ActivityIndicator } from "./ActivityIndicator";
import { AgentAvatar, MainAgentAvatar } from "./AgentAvatar";
import { AgentComposer } from "./AgentComposer";
import {
  AgentElapsed, AgentModelTag, AgentTypeLabel, agentKindLabel, findAgentInfo, useAgentClock,
} from "./AgentPanel";
import { Markdown } from "./Markdown";
import { UserMessageBubble } from "./UserMessageBubble";
import { AssistantMarkdown } from "./intelligent-ui/AssistantMarkdown";
import { Thinking } from "./Thinking";
import { ToolSequence } from "./ToolSequence";
import { useThinkingDisplayMessages } from "./ThinkingGroupModeContext";
import { supportsThinkingGroups } from "../thinking-model";
import { ToolList } from "./ToolCard";
import { groupAgentStream } from "./tool-sequence";
import { JumpOrb } from "./JumpOrb";
import type { OrbActivity } from "./jump-orb";
import { shouldShowJumpToLatest } from "./chat-scroll";
import { Icon } from "./icons";

interface AgentPaneProps {
  agent: AgentInfo;
  agents: readonly AgentInfo[];
  messages?: UiMessage[];
  changeSummary?: ReactNode;
  messageStore?: MessageStore;
  conversationId?: string | null;
  toolDisplay?: ToolDisplay;
  /** 工具折叠方式；与主对话保持一致，默认按 Assistant 消息分组。 */
  toolFold?: ToolFold;
  /** 隐藏时卸载内容与订阅，外壳保留滚动位置。 */
  visible?: boolean;
  onSwitch: (agentId: string) => void;
  onBackToDirectory?: () => void;
  /** 首次展示某个 agent 时回填历史消息。 */
  ensureMessages: (agentId: string) => void;
  /** 暂停、继续或取消某个子代理。 */
  onControl: (agentId: string, action: AgentControlAction) => void;
  /** 用户直接给这个子代理发消息；失败时抛出。 */
  onSend: (agentId: string, text: string) => Promise<void>;
}

/**
 * 右侧 Agent Pane：展示选中子代理自己的完整运行流（消息、thinking、工具调用、
 * 状态与最终结论），主对话保持独立滚动互不影响。宽度由共享的拖拽条调整。
 */
type AgentFollow = { pinned: boolean; scrollTop: number };
function agentPaneEqual(prev: AgentPaneProps, next: AgentPaneProps): boolean {
  // 隐藏的面板只在身份(agent / 会话)变化时才需要重算 scope;其余 props 随 agents 流式刷新,不必理会。
  // 重新显示时 visible 变化会触发完整渲染,拿到最新 props。
  if (prev.visible === false && next.visible === false) {
    return prev.agent.id === next.agent.id && prev.conversationId === next.conversationId;
  }
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]) as Set<keyof AgentPaneProps>;
  for (const key of keys) if (!Object.is(prev[key], next[key])) return false;
  return true;
}

export const AgentPane = memo(function AgentPane(props: AgentPaneProps) {
  const follow = useRef<AgentFollow>({ pinned: true, scrollTop: 0 });
  const scope = JSON.stringify([props.conversationId, props.agent.id]);
  const previousScope = useRef(scope);
  if (previousScope.current !== scope) {
    previousScope.current = scope;
    follow.current = { pinned: true, scrollTop: 0 };
  }
  if (props.visible === false) return null;
  return <VisibleAgentPane {...props} follow={follow} />;
}, agentPaneEqual);

function VisibleAgentPane({
  agent, agents, messages: providedMessages, changeSummary, messageStore, conversationId = null,
  toolDisplay, toolFold = "message", onSwitch, onBackToDirectory, ensureMessages, onControl, onSend, follow,
}: AgentPaneProps & { follow: MutableRefObject<AgentFollow> }) {
  const storedMessages = useMessages(messageStore, conversationId, agent.id);
  const messages = webChatMessages(useThinkingDisplayMessages(messageStore ? storedMessages : providedMessages ?? emptyMessages));
  const positional = toolFold === "position" || messages.some(supportsThinkingGroups);
  const streamBlocks = useMemo(() => groupAgentStream(messages, positional ? "position" : toolFold), [messages, positional, toolFold]);
  const lastMessageId = messages.length > 0 ? messages[messages.length - 1]!.id : null;
  const agentId = agent.id;
  const scrollRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const streaming = agent.status === "running";
  const now = useAgentClock([agent]);
  const arrivalKeys = useMemo(() => {
    const keys: string[] = [];
    for (const message of messages) {
      keys.push(message.id);
      if (message.thinking) keys.push(`${message.id}:thinking`);
      if (message.tools.length) keys.push(`${message.id}:tools`);
      if (message.text) keys.push(`${message.id}:text`);
    }
    return keys;
  }, [messages]);

  useEffect(() => {
    ensureMessages(agentId);
  }, [agentId, ensureMessages]);

  // 回到最新按钮的圆球状态与主对话一致:有 bash 在跑 = 运行命令;还没写出正文 = 思考;其余显示箭头。
  const activeAssistant = streaming ? [...messages].reverse().find((message) => message.role === "assistant") : undefined;
  const runningBash = activeAssistant?.tools.find((tool) => (tool.name === "bash" || tool.name === "edit" || tool.name === "write") && tool.status === "running");
  const jumpActivity: OrbActivity | undefined = !activeAssistant
    ? undefined
    : runningBash ? "command" : !activeAssistant.text ? "thinking" : undefined;
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const syncJumpToLatest = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    setShowJumpToLatest(shouldShowJumpToLatest({
      following: follow.current.pinned,
      distanceFromBottom: node.scrollHeight - node.scrollTop - node.clientHeight,
    }));
  }, [follow]);
  const jumpToLatest = (): void => {
    const node = scrollRef.current;
    if (!node) return;
    follow.current.pinned = true;
    node.scrollTop = node.scrollHeight;
    setShowJumpToLatest(false);
  };

  // Restore before painting; save on unmount so tab switching keeps the viewport.
  const scheduleFollow = useFrameTask(() => {
    const node = scrollRef.current;
    if (node && follow.current.pinned) node.scrollTop = node.scrollHeight;
    syncJumpToLatest();
  });
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    node.scrollTop = follow.current.pinned ? node.scrollHeight
      : Math.min(follow.current.scrollTop, Math.max(0, node.scrollHeight - node.clientHeight));
    const observer = new ResizeObserver(scheduleFollow);
    const observeContent = () => { for (const child of node.children) observer.observe(child); };
    observeContent();
    const mutations = new MutationObserver(observeContent);
    mutations.observe(node, { childList: true });
    observer.observe(node);
    return () => {
      follow.current.scrollTop = node.scrollTop;
      observer.disconnect();
      mutations.disconnect();
    };
  }, [follow, scheduleFollow]);

  useLayoutEffect(scheduleFollow, [scheduleFollow, messages]);

  // 输入框浮在面板底部：把它的高度告诉滚动区和回到最新按钮，正文才不会被它盖住。
  useLayoutEffect(() => {
    const dock = dockRef.current;
    const pane = dock?.parentElement;
    if (!dock || !pane) return;
    const measure = () => {
      const height = dock.getBoundingClientRect().height;
      if (height > 0) pane.style.setProperty("--composer-clearance", `${Math.ceil(height + 36)}px`);
      scheduleFollow();
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    return () => { observer.disconnect(); pane.style.removeProperty("--composer-clearance"); };
  }, [scheduleFollow]);

  const onScroll = (): void => {
    const node = scrollRef.current;
    if (!node) return;
    const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
    follow.current.pinned = distance <= 32;
    follow.current.scrollTop = node.scrollTop;
    syncJumpToLatest();
  };

  const arrivalRef = useEntryArrival(agentId, arrivalKeys, 0, false);
  return (
    <section
      ref={arrivalRef}
      className="agent-pane"
      data-tool-display={toolDisplay ?? "card"}
      aria-label={`${tr("子代理", "Subagent")} ${agent.name}`}
    >
      <header className="agent-pane-header pane-info-header">
        <div className="agent-pane-title">
          {onBackToDirectory && <button type="button" className="view-icon-btn agent-directory-back" onClick={onBackToDirectory}
            title={tr("返回子代理目录", "Back to subagent directory")} aria-label={tr("返回子代理目录", "Back to subagent directory")}>
            <Icon name="arrow-left" size={16} />
          </button>}
          <AgentAvatar agentId={agent.id} icon={agent.customProfile?.icon} />
          <AgentModelTag model={agent.model} thinkingLevel={agent.effectiveThinkingLevel ?? agent.thinkingLevel} showMissing />
          <AgentTypeLabel className="agent-kind" kind={agent.kind} profile={agent.customProfile} />
        </div>
        <div className="agent-pane-actions">
          <span className="agent-run-stats">
            <AgentHeaderMetric key={agent.id} agent={agent} />
            <AgentElapsed agent={agent} now={now} />
          </span>
          <AgentRosterMenu agents={agents} activeId={agentId} onSelect={onSwitch} onControl={onControl} />
        </div>
      </header>
      <div className="agent-pane-scroll" ref={scrollRef} onScroll={onScroll}>
        {agent.historyIncomplete ? (
          <p className="agent-history-notice">
            {tr("此历史会话仅保留任务、工具步骤摘要和最终结论；思考与完整工具输出未保存。",
              "This historical session retains only the task, tool summaries, and final result. Thinking and full tool output were not saved.")}
          </p>
        ) : null}
        {messages.length === 0 ? (
          agent.finalText ? (
            <div className="agent-stream">
              <article className="assistant-block">
                <div className="agent-reply-prose">
                  <AssistantMarkdown messageId={`${agentId}:final`} text={agent.finalText} />
                </div>
              </article>
            </div>
          ) : (
            <div className="agent-pane-empty">
              {streaming ? (
                <>
                  <ActivityIndicator activity="thinking" />
                  <p>{tr("子代理正在启动…", "Subagent is starting…")}</p>
                </>
              ) : (
                <p>{tr("没有可展示的运行记录。", "No run output to show.")}</p>
              )}
            </div>
          )
        ) : (
          <div className="agent-stream">
            {streamBlocks.map((block) => block.messages.length === 1 && !(block.role === "assistant" && supportsThinkingGroups(block.messages[0]!)) ? (
              <AgentStreamMessage
                key={`${agentId}:${block.id}`}
                message={block.messages[0]!}
                senderAgent={findAgentInfo(agents, undefined, block.messages[0]!.inputSender)}
                streaming={streaming && block.messages[0]!.id === lastMessageId}
                toolDisplay={toolDisplay}
                toolFold={toolFold}
              />
            ) : (
              <article key={`${agentId}:${block.id}`} className="assistant-block" data-arrival-key={block.id}>
                <ToolSequence conversationId={conversationId} agentId={agent.id} messages={block.messages} activeAssistantId={streaming ? lastMessageId ?? undefined : undefined}
                  stopped={block.messages.at(-1)?.id === lastMessageId && agent.status === "aborted"}
                  failed={block.messages.at(-1)?.id === lastMessageId && agent.status === "failed"}
                  toolDisplay={toolDisplay ?? "card"} toolFold={toolFold} />
              </article>
            ))}
          </div>
        )}
      </div>
      <button
        type="button"
        className="chat-jump-latest"
        data-visible={showJumpToLatest ? "true" : "false"}
        data-activity={jumpActivity}
        tabIndex={showJumpToLatest ? 0 : -1}
        aria-hidden={!showJumpToLatest}
        onClick={jumpToLatest}
        aria-label={tr("回到最新", "Jump to latest")}
        title={tr("回到最新", "Jump to latest")}
      >
        <JumpOrb activity={jumpActivity} commandKey={runningBash?.id} running={showJumpToLatest} />
      </button>
      <AgentComposer key={agentId} ref={dockRef} agent={agent} onSend={onSend} changeSummary={changeSummary} />
    </section>
  );
}

function agentInputDisplayText(text: string, sender?: string): string {
  if (!sender?.startsWith("/root/")) return text;
  const notice = /^\[子代理 ([^\]\r\n]+) (?:已完成|已停止|失败)\](?:\r?\n){2}/.exec(text);
  if (!notice || notice[1] !== sender) return text;
  const body = text.slice(notice[0].length);
  const report = /^\[([^\]\r\n]+) · (?:explore|general)\](?:\r?\n){2}/.exec(body);
  return report?.[1] === sender ? body.slice(report[0].length) : body;
}

const AgentStreamMessage = memo(function AgentStreamMessage({
  message,
  senderAgent,
  streaming,
  toolDisplay,
  toolFold,
}: {
  message: UiMessage;
  senderAgent: AgentInfo | null;
  streaming: boolean;
  toolDisplay?: ToolDisplay;
  toolFold?: ToolFold;
}) {
  useAppLocale();
  if (message.role === "user") {
    const sender = message.inputSender;
    const Bubble = sender === "user" ? UserMessageBubble : "div";
    const body = agentInputDisplayText(message.text, sender);
    const label = sender === "/root" ? agentKindLabel("root") : sender === "user" ? tr("用户", "User")
      : senderAgent?.name ?? agentNameFromReference(sender);
    return (
      <article className="agent-stream-message is-user" data-arrival-key={message.id}>
        <Bubble className="agent-stream-user">
          {label && (
            <div className="agent-input-sender">
              {sender === "/root" ? <MainAgentAvatar /> : senderAgent && sender !== "user"
                ? <AgentAvatar agentId={senderAgent.id} icon={senderAgent.customProfile?.icon} size={20} />
                : <Icon name={sender === "user" ? "user" : "subagent"} size={16} />}
              <span>{label}</span>
            </div>
          )}
          {body ? <Markdown text={body} /> : null}
        </Bubble>
      </article>
    );
  }
  const thinkingActive = streaming && !message.text;
  const tools = message.tools.length > 0 ? (
    <ToolList tools={message.tools} display={toolDisplay} fold={toolFold} arrivalKey={`${message.id}:tools`} />
  ) : null;
  return (
    <article className="assistant-block" data-arrival-key={message.id}>
      {message.thinking ? (
        <div data-arrival-key={`${message.id}:thinking`}>
          <Thinking messageId={message.id} text={message.thinking} active={thinkingActive} showActivityIndicator={toolDisplay === "compact"} />
        </div>
      ) : null}
      {tools}
      {message.text ? (
        <div className="agent-reply-prose" data-arrival-key={`${message.id}:text`}>
          <AssistantMarkdown messageId={message.id} text={message.text} streaming={streaming} />
        </div>
      ) : null}
    </article>
  );
});

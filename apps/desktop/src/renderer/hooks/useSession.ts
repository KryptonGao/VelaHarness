import type {
  AgentInfo,
  AssistantTextPosition,
  AgentRuntimeStreamEvent,
  AgentControlAction,
  AgentStatus,
  AgentUsage,
  AgentStreamEvent,
  AppState,
  AskUserQuestionRequest,
  BackgroundShellItem,
  BranchConversationOptions,
  ImageAttachment,
  InteractionMode,
  ModelRef,
  PlanExecutionContextStrategy,
  RuntimeInstructionMode,
  ToolActivity,
  ToolStep,
  ToolTrace,
  TranscriptMessage,
} from "@vela/shared";
import { agentStatuses, emptyAgentUsage, parseCustomSubagentIdentity, parseOutcomeSubmission, parseRecommendedActions, parseRunningSummary, parseToolPresentation, parseVisualDemo, thinkingLevels } from "@vela/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createMessageStore, emptyMessages, messageScope, type MessageStore } from "./message-store";
import { createDelegatedEditQueue } from "./delegated-edits";
import { uiStateStore } from "../components/intelligent-ui/ui-state-instance";
import { applyPlanDraft, type PlanDraft } from "../plan-draft";
import { reconcileAgents } from "../agent-roster";
import { noteToolStart } from "../components/tool-running-clock";
import { localizeError, tr } from "../locale";
import { showToast } from "../toast";
import { parseProviderError } from "../components/provider-error";
import { alignEntryIds } from "../components/search-jump";
import { didCompleteTask, noSound, streamNotificationSound, type NotifySound } from "../notification-sounds";

const emptyShells: BackgroundShellItem[] = [];

function withoutConversation<T>(current: Record<string, T>, id: string): Record<string, T> {
  if (!(id in current)) return current;
  const next = { ...current };
  delete next[id];
  return next;
}

export interface UiMessage {
  /** SDK identity for matching an agent stream to its persisted message/request. */
  sourceTimestamp?: number;
  assistantEnded?: boolean;
  id: string;
  /** Session entry the message was saved as; messages created in this run get it from hydrateEntryIds. */
  entryId?: string;
  role: "user" | "assistant";
  inputSender?: string;
  /** assistant 消息实际来源的 SDK 模型标识；未知时不以当前选择代替。 */
  model?: string;
  provider?: string;
  /** 渲染时按来源 provider/model 从目录解析的显示名称。 */
  modelName?: string;
  text: string;
  thinking: string;
  tools: ToolTrace[];
  runningSummaries?: TranscriptMessage["runningSummaries"];
  textPositions?: AssistantTextPosition[];
  turnFailed?: boolean;
  /** role 为 user 时随消息发出的图片附件。 */
  images?: ImageAttachment[];
  /** 这条 assistant 消息里 <proposed_plan> 对应的 revision id；聊天里据此显示 Plan Preview。 */
  planIds?: string[];
  turnStartedAt?: number;
  turnCompletedAt?: number;
  /** 用户中途停止了这一轮。 */
  turnStopped?: boolean;
  /** 这条消息写入会话文件的时间;实时消息在完成时补上。 */
  timestamp?: number;
  /** 历史恢复的消息不能被当成新完成的思考再次自动总结。 */
  historical?: boolean;
}

/** 每个对话独立保存界面上的消息,切换对话时互不影响。 */
export type MessageBuckets = Record<string, UiMessage[]>;

/** conversationId -> agentId -> 子代理自己的消息流，供右侧 Agent Pane 渲染。 */
export type AgentMessageBuckets = Record<string, Record<string, UiMessage[]>>;

type StreamUpdate = Exclude<AgentStreamEvent, { type: "state" | "trace" | "async_compaction" | "session_history" }>;
type RewindResult = { state: AppState; messages: TranscriptMessage[] };
// 主区和 Panel 可以同时查看同一对话；本地发送与回退也须同步，后端流由各视图自行订阅。
const transcriptListeners = new Set<(source: MessageStore, id: string, messages: UiMessage[], rewind?: RewindResult) => void>();

/** fixedConversationId 用于始终绑定同一对话的面板；宿主以该 ID 作为组件 key。 */
export function useSession(notify: NotifySound = noSound, fixedConversationId?: string, visible = true) {
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const [state, setRawState] = useState<AppState | null>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const scopeRef = useRef(fixedConversationId);
  scopeRef.current = fixedConversationId;
  const stateRequest = useRef(0);
  const mounted = useRef(true);
  // 操作仍可能返回主聊天的全局快照；固定面板只接收自己的状态。
  const setState = useCallback((next: AppState) => {
    const scope = scopeRef.current;
    const request = ++stateRequest.current;
    if (!scope || next.activeConversationId === scope) {
      if (mounted.current) setRawState(next);
      return;
    }
    return window.vela?.getState(scope).then(scoped => {
      if (mounted.current && request === stateRequest.current) setRawState(scoped);
    }).catch(() => {});
  }, []);
  const [messageStore] = useState(createMessageStore);
  const [delegatedEdits] = useState(createDelegatedEditQueue);
  // Only restored history is needed by App to reconstruct legacy agent tabs.
  const [agentHistory, setAgentHistory] = useState<MessageBuckets>({});
  // Only structured provider diagnostics belong to a conversation. Action failures are events, not saved UI state.
  const [errors, setErrors] = useState<Record<string, string>>({});
  const reportSendError = useCallback((id: string, message: string, announce = true) => {
    if (parseProviderError(message)) setErrors(current => ({ ...current, [id]: message }));
    else if (announce) showToast(message, { kind: "error" });
  }, []);
  /** conversationId -> 该对话当前待回答的问题(同一对话一次只有一个)。 */
  const [questions, setQuestions] = useState<Record<string, AskUserQuestionRequest>>({});
  /** conversationId -> 该对话的常驻 agent 树快照。 */
  const [agents, setAgents] = useState<Record<string, AgentInfo[]>>({});
  /** conversationId -> 该对话的后台命令快照。 */
  const [backgroundShells, setBackgroundShells] = useState<Record<string, BackgroundShellItem[]>>({});
  /** conversationId -> 正在流式接收的 <proposed_plan> 草稿。 */
  const [planDrafts, setPlanDrafts] = useState<Record<string, PlanDraft | null>>({});
  /** 当前对话开始生成新方案时指向它，用来打开 Plan Document。 */
  const [planFocus, setPlanFocus] = useState<{ planId: string; nonce: number } | null>(null);
  const activeConversationId = state?.activeConversationId ?? null;
  const activeIdRef = useRef<string | null>(null);
  const bucketsRef = useRef<MessageBuckets>({});
  // Replace the token on eviction or rewind so an older asynchronous read cannot put its history back.
  const transcriptVersions = useRef<Record<string, { unloaded: boolean }>>({});
  const agentBucketsRef = useRef<AgentMessageBuckets>({});
  const questionsRef = useRef<Record<string, AskUserQuestionRequest>>({});
  const statusesRef = useRef<Record<string, AppState["session"]["status"]>>({});
  const turnStartedAtRef = useRef<Record<string, number>>({});
  const completionBlockedRef = useRef<Record<string, boolean>>({});
  const stoppedRef = useRef<Record<string, boolean>>({});
  activeIdRef.current = activeConversationId;
  questionsRef.current = questions;

  const setBuckets = useCallback((update: (current: MessageBuckets) => MessageBuckets) => {
    const current = bucketsRef.current;
    let next = update(current);
    for (const id of Object.keys(next)) {
      if (next[id] === current[id]) continue;
      const messages = delegatedEdits.apply(id, next[id]!);
      if (messages !== next[id]) next = { ...next, [id]: messages };
      messageStore.publish(messageScope(id), trimEmptyAssistant(messages));
    }
    bucketsRef.current = next;
  }, [messageStore, delegatedEdits]);

  const shareMessages = useCallback((id: string) => {
    for (const listener of transcriptListeners) listener(messageStore, id, bucketsRef.current[id] ?? []);
  }, [messageStore]);

  const setAgentBuckets = useCallback((update: (current: AgentMessageBuckets) => AgentMessageBuckets) => {
    const current = agentBucketsRef.current;
    const next = update(current);
    agentBucketsRef.current = next;
    for (const id of Object.keys(next)) {
      if (next[id] === current[id]) continue;
      const agentIds = new Set([...Object.keys(current[id] ?? {}), ...Object.keys(next[id] ?? {})]);
      for (const agentId of agentIds) {
        if (next[id]?.[agentId] !== current[id]?.[agentId]) {
          messageStore.publish(messageScope(id, agentId), next[id]?.[agentId] ?? emptyMessages);
        }
      }
    }
  }, [messageStore]);

  /** 流式事件只会改一个子代理：直接更新并发布这一个 scope，不遍历所有对话和代理。 */
  const applyAgentEvent = useCallback((conversationId: string, agentId: string, event: AgentRuntimeStreamEvent) => {
    const current = agentBucketsRef.current;
    const next = applyAgentStreamEvent(current, conversationId, agentId, event);
    agentBucketsRef.current = next;
    const messages = next[conversationId]?.[agentId];
    if (messages !== current[conversationId]?.[agentId]) messageStore.publish(messageScope(conversationId, agentId), messages ?? emptyMessages);
    if (delegatedEdits.record(conversationId, agentId, event)) {
      setBuckets(root => {
        const before = root[conversationId];
        if (!before) return root;
        const after = delegatedEdits.apply(conversationId, before);
        return before === after ? root : { ...root, [conversationId]: after };
      });
    }
  }, [messageStore, delegatedEdits, setBuckets]);

  /** 从主进程读取对话完整历史;本地已有消息(可能正在流式)时不覆盖。 */
  const loadTranscript = useCallback(async (id: string) => {
    const api = window.vela;
    if (!api || !visibleRef.current || bucketsRef.current[id]?.length) return;
    const version = transcriptVersions.current[id];
    if (version?.unloaded) return;
    try {
      const transcript = await api.getMessages(id);
      if (version !== transcriptVersions.current[id]) return;
      const restored = transcript.map(toUiMessage);
      if (restored.length && !bucketsRef.current[id]?.length) {
        setAgentHistory(current => ({ ...current, [id]: restored }));
      }
      setBuckets((current) => {
        if (current[id]?.length) return current;
        if (transcript.length === 0) return current;
        const startedAt = turnStartedAtRef.current[id];
        return { ...current, [id]: startedAt ? stampLastAssistant(restored, { startedAt }) : restored };
      });
    } catch {
      // 恢复失败时保持空列表,不影响新消息收发。
    }
  }, [setBuckets]);

  useEffect(() => {
    if (visible && fixedConversationId) void loadTranscript(fixedConversationId);
  }, [fixedConversationId, loadTranscript, visible]);

  /** 从主进程读取某个子代理的消息历史;已回填过则跳过,实时流先到时历史排在它前面。 */
  const loadAgentMessages = useCallback(async (conversationId: string, agentId: string) => {
    const api = window.vela;
    if (!api) return;
    if (hasAgentHistory(agentBucketsRef.current[conversationId]?.[agentId])) return;
    const version = transcriptVersions.current[conversationId];
    try {
      const transcript = await api.getAgentMessages(conversationId, agentId);
      if (version !== transcriptVersions.current[conversationId] || transcript.length === 0) return;
      setAgentBuckets((current) => {
        const merged = mergeAgentHistory(current[conversationId]?.[agentId], transcript.map(toUiMessage));
        if (!merged) return current;
        return {
          ...current,
          [conversationId]: { ...(current[conversationId] ?? {}), [agentId]: merged },
        };
      });
    } catch {
      // 读取失败时保留实时流,不影响 Pane 展示。
    }
  }, [setAgentBuckets]);

  useEffect(() => {
    const api = window.vela;
    if (!api) return;

    let active = true;
    mounted.current = true;
    let receivedStateEvent = false;
    const acceptState = (next: AppState) => {
      const id = next.activeConversationId;
      const scoped = !fixedConversationId || fixedConversationId === id;
      if (scoped && id && next.agents) setAgents((current) => withAgents(current, id, sanitizeAgents(next.agents!)));
      if (scoped && id && next.backgroundShells) setBackgroundShells((current) => ({ ...current, [id]: next.backgroundShells! }));
      let completedStream = false;
      // 后台对话也需要记录完成时间，否则切回时会把离开的时间算进用时。
      for (const conversation of next.conversations) {
        const timing = conversation.id === id ? next.session : conversation;
        const conversationId = conversation.id;
        const status = timing.status;
        const previous = statusesRef.current[conversationId];
        if (didCompleteTask(previous, status, Boolean(completionBlockedRef.current[conversationId]))) {
          notifyRef.current("complete");
        }
        if (status === "streaming" && previous !== "streaming") {
          setErrors((current) => current[conversationId] ? { ...current, [conversationId]: "" } : current);
          const startedAt = timing.turnStartedAt ?? Date.now();
          turnStartedAtRef.current[conversationId] = startedAt;
          completionBlockedRef.current[conversationId] = false;
          stoppedRef.current[conversationId] = false;
          setBuckets((current) => updateLastAssistant(current, conversationId, { startedAt }));
        } else if (previous === "streaming" && status !== "streaming") {
          completedStream = true;
          const stopped = Boolean(stoppedRef.current[conversationId]);
          if (status === "ready" && (!completionBlockedRef.current[conversationId] || stopped)) {
            const completedAt = timing.turnCompletedAt ?? Date.now();
            const startedAt = timing.turnStartedAt ?? turnStartedAtRef.current[conversationId] ?? completedAt;
            setBuckets((current) => updateLastAssistant(current, conversationId, { startedAt, completedAt, stopped }));
          } else if (status === "ready") {
            // 中止或失败也要留下回复时间,操作行右侧才有值可显示。
            setBuckets((current) => updateLastAssistant(current, conversationId, { timestamp: timing.turnCompletedAt ?? Date.now() }));
          }
          delete turnStartedAtRef.current[conversationId];
          delete completionBlockedRef.current[conversationId];
          delete stoppedRef.current[conversationId];
        }
        statusesRef.current[conversationId] = status;
      }
      // Publish final text/timing before ready state can collapse or summarize it.
      if (completedStream) messageStore.flush();
      setState(next);
    };

    void api.getState(fixedConversationId).then((next) => {
      if (!active || receivedStateEvent) return;
      acceptState(next);
      // 应用重启后界面消息桶是空的,从持久化会话恢复当前对话的历史。
      if (next.activeConversationId) void loadTranscript(next.activeConversationId);
    });

    const unsubscribe = api.onEvent((event) => {
      if (fixedConversationId && "conversationId" in event && event.conversationId !== fixedConversationId) return;
      const sound = streamNotificationSound(event);
      if (sound) notifyRef.current(sound);
      if (event.type === "trace") return;
      if (event.type === "session_history") {
        const id = event.conversationId;
        if (event.messages) {
          const version = transcriptVersions.current[id];
          if (version) version.unloaded = false;
          const history = event.messages.map(toUiMessage);
          setBuckets(current => ({ ...current, [id]: history }));
          setAgentHistory(current => ({ ...current, [id]: history }));
        } else {
          transcriptVersions.current[id] = { unloaded: !event.removed };
          bucketsRef.current = withoutConversation(bucketsRef.current, id);
          messageStore.removeConversation(id);
          agentBucketsRef.current = withoutConversation(agentBucketsRef.current, id);
          delegatedEdits.clear(id);
          setAgentHistory(current => withoutConversation(current, id));
          setAgents(current => withoutConversation(current, id));
          setBackgroundShells(current => withoutConversation(current, id));
          setPlanDrafts(current => withoutConversation(current, id));
        }
        return;
      }
      if (event.type === "state") {
        receivedStateEvent = true;
        acceptState(event.state);
        // 会话可能比界面晚就绪。桶还是空的就再读一次历史，避免启动竞态丢掉工具内容。
        const id = fixedConversationId ?? event.state.activeConversationId;
        if (id) void loadTranscript(id);
        return;
      }
      if (event.type === "async_compaction") {
        setRawState((current) => current?.activeConversationId === event.conversationId ? {
          ...current,
          context: {
            ...current.context,
            asyncCompactAt: event.asyncCompaction === null ? null : current.context.asyncCompactAt,
            asyncCompaction: event.asyncCompaction,
          },
        } : current);
        return;
      }
      if (event.type === "error") {
        completionBlockedRef.current[event.conversationId] = true;
        // The main subscription receives all events; a workbench viewing the same chat must not announce it twice.
        reportSendError(event.conversationId, event.message, !fixedConversationId);
        setBuckets((current) => appendAssistantError(current, event.conversationId, event.message));
        messageStore.flush();
        return;
      }
      if (event.type === "agents") {
        const next = sanitizeAgents(event.agents);
        setAgents((current) => withAgents(current, event.conversationId, next));
        return;
      }
      if (event.type === "background_shells") {
        setBackgroundShells((current) => ({ ...current, [event.conversationId]: event.shells }));
        return;
      }
      if (event.type === "agent_event") {
        const streamEvent = sanitizeAgentEvent(event.event);
        if (!streamEvent) return;
        applyAgentEvent(event.conversationId, event.agentId, streamEvent);
        return;
      }
      if (event.type === "proposed_plan_start" || event.type === "proposed_plan_delta" || event.type === "proposed_plan_end") {
        setPlanDrafts((current) => ({
          ...current,
          [event.conversationId]: applyPlanDraft(current[event.conversationId] ?? null, event),
        }));
        const planId = event.type === "proposed_plan_end" ? event.plan.id : event.planId;
        setBuckets((current) => attachPlanToLastAssistant(current, event.conversationId, planId, turnStartedAtRef.current[event.conversationId]));
        // 开始生成时把 Plan Document 带到前台；完成后保留用户手动关闭的选择。
        if (event.type === "proposed_plan_start" && event.conversationId === activeIdRef.current) {
          setPlanFocus((current) => ({ planId: event.planId, nonce: (current?.nonce ?? 0) + 1 }));
        }
        return;
      }
      setBuckets((current) => applyStreamEvent(current, event, turnStartedAtRef.current[event.conversationId]));
    });

    const unsubscribeQuestions = api.onQuestionEvent((event) => {
      if (event.type === "request") {
        const request = event.request;
        if (fixedConversationId && request.conversationId !== fixedConversationId) return;
        notifyRef.current("question");
        setQuestions((current) => ({ ...current, [request.conversationId]: request }));
        return;
      }
      setQuestions((current) => {
        const pending = Object.entries(current).find(([, request]) => request.id === event.id);
        if (!pending) return current;
        const next = { ...current };
        delete next[pending[0]];
        return next;
      });
    });

    return () => {
      active = false;
      mounted.current = false;
      stateRequest.current += 1;
      unsubscribe();
      unsubscribeQuestions();
      messageStore.flush();
    };
  }, [applyAgentEvent, delegatedEdits, fixedConversationId, loadTranscript, messageStore, reportSendError, setBuckets, setState]);

  /**
   * 返回 false 表示这条消息没有留下(没进对话、也没进排队),输入框据此把文字和附件放回去。
   * 普通发送一旦失败,用户消息和错误提示都已在对话里,不会再放回输入框:
   * 整轮对话可能已经跑了很久才报错,放回去会让人重复发送。
   */
  const send = useCallback(async (text: string, images?: ImageAttachment[], deliverAs?: RuntimeInstructionMode): Promise<boolean> => {
    const api = window.vela;
    const id = activeIdRef.current;
    if (!api || !id) return false;
    const attachments = images && images.length > 0 ? images : undefined;
    setErrors((current) => ({ ...current, [id]: "" }));
    if (deliverAs) {
      // 运行中追加指令:不在对话里预建消息,待处理条由快照驱动;
      // 真正被模型消费时主进程再广播 user_message。
      try {
        setState(await api.prompt(text, images, id, deliverAs));
      } catch (error) {
        const message = error instanceof Error ? localizeError(error.message) : tr("发送失败", "Failed to send message");
        reportSendError(id, message);
        return false;
      }
      return true;
    }
    completionBlockedRef.current[id] = false;
    setBuckets((current) => ({
      ...current,
      [id]: [
        ...(current[id] ?? []),
        { id: crypto.randomUUID(), role: "user", text, images: attachments, thinking: "", tools: [], timestamp: Date.now() },
        { id: crypto.randomUUID(), role: "assistant", text: "", thinking: "", tools: [] },
      ],
    }));
    shareMessages(id);
    try {
      const next = await api.prompt(text, images, id);
      setState(next);
      return true;
    } catch (error) {
      const message = error instanceof Error ? localizeError(error.message) : tr("发送失败", "Failed to send message");
      completionBlockedRef.current[id] = true;
      reportSendError(id, message);
      setBuckets((current) => appendAssistantError(current, id, message));
      return true;
    }
  }, [reportSendError, shareMessages]);

  /** 撤销一条尚未被模型消费的排队/调整指令。 */
  const removeInstruction = useCallback(async (instructionId: string) => {
    const api = window.vela;
    const id = activeIdRef.current;
    if (!api || !id) return;
    try {
      setState(await api.removeInstruction(instructionId, id));
    } catch (error) {
      const message = error instanceof Error ? localizeError(error.message) : tr("无法撤销指令", "Could not remove the instruction");
      showToast(message, { kind: "error" });
    }
  }, []);

  /** 把队列里的一条消息改成立即发送,不等当前任务完成。 */
  const promoteInstruction = useCallback(async (instructionId: string) => {
    const api = window.vela;
    const id = activeIdRef.current;
    if (!api || !id) return;
    try {
      setState(await api.promoteInstruction(instructionId, id));
    } catch (error) {
      const message = error instanceof Error ? localizeError(error.message) : tr("无法立即发送", "Could not send the message now");
      showToast(message, { kind: "error" });
    }
  }, []);

  const abort = useCallback(async () => {
    const api = window.vela;
    const id = activeIdRef.current;
    if (!api || !id) return;
    completionBlockedRef.current[id] = true;
    stoppedRef.current[id] = true;
    const next = await api.abort(id);
    setState(next);
  }, []);

  const modeSeqRef = useRef(0);
  const setMode = useCallback(async (mode: InteractionMode) => {
    const api = window.vela;
    const id = activeIdRef.current;
    if (!api || !id) return;
    const seq = ++modeSeqRef.current;
    setErrors((current) => (current[id] ? { ...current, [id]: "" } : current));
    try {
      const next = await api.setInteractionMode(mode, id);
      if (seq === modeSeqRef.current && activeIdRef.current === id) await setState(next);
    } catch (error) {
      if (seq !== modeSeqRef.current) return;
      const message = error instanceof Error ? error.message : "无法切换模式";
      showToast(message, { kind: "error" });
    }
  }, [setState]);

  const executePlan = useCallback(async (strategy: PlanExecutionContextStrategy) => {
    const api = window.vela;
    const id = activeIdRef.current;
    if (!api || !id) return;
    setErrors((current) => ({ ...current, [id]: "" }));
    try {
      setState(await api.executePlan(id, strategy));
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法执行计划";
      showToast(message, { kind: "error" });
    }
  }, []);

  const resumeGoal = useCallback(async () => {
    const api = window.vela;
    const id = activeIdRef.current;
    if (!api || !id) return;
    setErrors((current) => ({ ...current, [id]: "" }));
    try {
      setState(await api.resumeGoal(id));
    } catch (error) {
      const message = error instanceof Error ? error.message : "无法继续目标";
      showToast(message, { kind: "error" });
    }
  }, []);

  /** 新建一个对话并切换过去;当前对话保留在侧边栏里。 */
  const newChat = useCallback(async (cwd?: string): Promise<string | null> => {
    const api = window.vela;
    if (!api) return null;
    try {
      const next = await api.createConversation(cwd);
      setState(next);
      return next.activeConversationId ?? null;
    } catch (error) {
      showToast(error instanceof Error ? error.message : "新建对话失败", { kind: "error" });
      return null;
    }
  }, []);

  /**
   * Messages created in this run have no session entry id until they are read back. Search hits
   * point at entries, so before jumping to one, give the loaded messages theirs.
   */
  const hydrateEntryIds = useCallback(async (id: string) => {
    const api = window.vela;
    const loaded = bucketsRef.current[id];
    if (!api || !loaded?.length || loaded.some(message => message.entryId)) return;
    try {
      const version = transcriptVersions.current[id];
      const saved = await api.getMessages(id);
      if (version !== transcriptVersions.current[id]) return;
      setBuckets(current => {
        const list = current[id];
        if (!list) return current;
        const aligned = alignEntryIds(list, saved);
        return aligned === list ? current : { ...current, [id]: aligned as UiMessage[] };
      });
    } catch {
      // The jump falls back to opening the chat at its latest message.
    }
  }, [setBuckets]);

  const switchTo = useCallback(async (id: string) => {
    const api = window.vela;
    if (!api) return;
    try {
      setState(await api.switchConversation(id));
      void loadTranscript(id);
    } catch {
      // 对话可能已失效(例如主进程刚重启),列表刷新后自然消失。
    }
  }, [loadTranscript]);

  /** 归档一个对话;若归档的是当前对话,主进程会自动切到最近的未归档对话。 */
  const rename = useCallback(async (id: string, title: string) => {
    const api = window.vela;
    if (!api) throw new Error("会话服务不可用");
    // 让编辑器保留输入并显示失败，成功后由同一状态更新列表和聊天头部。
    setState(await api.renameConversation(id, title));
  }, []);

  const archive = useCallback(async (id: string) => {
    const api = window.vela;
    if (!api) return false;
    try {
      const next = await api.archiveConversation(id);
      setState(next);
      if (next.activeConversationId) void loadTranscript(next.activeConversationId);
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : "操作失败", { kind: "error" });
      return false;
    }
  }, [loadTranscript]);

  const unarchive = useCallback(async (id: string) => {
    const api = window.vela;
    if (!api) return;
    try {
      setState(await api.unarchiveConversation(id));
      showToast(tr("对话已恢复到侧边栏", "Chat restored to the sidebar"), { icon: "check" });
    } catch (error) {
      showToast(error instanceof Error ? error.message : "操作失败", { kind: "error" });
    }
  }, []);

  /** 从检查点分叉出新对话并切换过去；失败时抛出，由调用方展示。 */
  const forkCheckpoint = useCallback(async (turnIndex: number, options?: BranchConversationOptions) => {
    const api = window.vela;
    const id = activeIdRef.current;
    if (!api || !id) throw new Error(tr("对话不存在或已结束", "Chat not found or already ended."));
    const next = await api.branchConversation(id, turnIndex, options);
    // 分支沿用分支点之前的交互界面状态，复制快照而不是共享。
    if (next.activeConversationId) uiStateStore.copyConversation(id, next.activeConversationId);
    setState(next);
    if (next.activeConversationId) void loadTranscript(next.activeConversationId);
  }, [loadTranscript]);

  /** 从某一轮回复处分支出新对话并切换过去;turnIndex 是可见用户消息的序号。 */
  const branch = useCallback(async (turnIndex: number) => {
    const id = activeIdRef.current;
    if (!window.vela || !id) return;
    try {
      await forkCheckpoint(turnIndex);
    } catch (error) {
      const message = error instanceof Error
        ? localizeError(error.message)
        : tr("无法分支到新聊天", "Could not branch to a new chat");
      showToast(message, { kind: "error" });
    }
  }, [forkCheckpoint]);

  /** 回退后用主进程返回的历史替换本地消息与子代理状态。 */
  const acceptRewind = useCallback((id: string, result: RewindResult) => {
    delegatedEdits.clear(id);
    transcriptVersions.current[id] = { unloaded: false };
    setState(result.state);
    const history = result.messages.map(toUiMessage);
    setBuckets(current => ({ ...current, [id]: history }));
    setAgentHistory(current => ({ ...current, [id]: history }));
    completionBlockedRef.current[id] = false;
    delete turnStartedAtRef.current[id];
    delete statusesRef.current[id];
    setAgentBuckets(current => ({ ...current, [id]: {} }));
    setPlanDrafts(current => ({ ...current, [id]: null }));
    if (activeIdRef.current === id) setPlanFocus(null);
    return history;
  }, [delegatedEdits, setAgentBuckets, setBuckets, setState]);

  useEffect(() => {
    const listener = (source: MessageStore, id: string, messages: UiMessage[], rewind?: RewindResult) => {
      if (source === messageStore || (fixedConversationId && fixedConversationId !== id)) return;
      if (rewind) acceptRewind(id, rewind);
      else {
        transcriptVersions.current[id] = { unloaded: false };
        setBuckets(current => ({ ...current, [id]: messages }));
      }
    };
    transcriptListeners.add(listener);
    return () => { transcriptListeners.delete(listener); };
  }, [acceptRewind, fixedConversationId, messageStore, setBuckets]);

  const applyRewind = useCallback((id: string, result: RewindResult) => {
    const history = acceptRewind(id, result);
    for (const listener of transcriptListeners) listener(messageStore, id, history, result);
    return history;
  }, [acceptRewind, messageStore]);

  /** 回到第 turnIndex 轮之后（-1 为对话开始）；失败时抛出，由检查点面板展示。 */
  const restoreCheckpoint = useCallback(async (turnIndex: number) => {
    const api = window.vela;
    const id = activeIdRef.current;
    if (!api || !id) throw new Error(tr("对话不存在或已结束", "Chat not found or already ended."));
    setErrors(current => ({ ...current, [id]: "" }));
    applyRewind(id, await api.restoreCheckpoint(id, turnIndex));
  }, [applyRewind]);

  const edit = useCallback(async (turnIndex: number, text: string, images?: ImageAttachment[]) => {
    const api = window.vela;
    const id = activeIdRef.current;
    if (!api || !id) throw new Error(tr("对话不存在或已结束", "Chat not found or already ended."));
    if (!text.trim() && !images?.length) throw new Error(tr("消息不能为空", "Message cannot be empty."));
    if (text.length > 100_000) throw new Error(tr("消息过长", "Message is too long."));
    setErrors(current => ({ ...current, [id]: "" }));
    const history = applyRewind(id, await api.rewindConversation(id, turnIndex));
    setBuckets(current => ({ ...current, [id]: [
      ...history,
      { id: crypto.randomUUID(), role: "user", text, images, thinking: "", tools: [], timestamp: Date.now() },
      { id: crypto.randomUUID(), role: "assistant", text: "", thinking: "", tools: [] },
    ] }));
    shareMessages(id);
    // The editor closes after the rewind succeeds. Stream events fill the new assistant block.
    void api.prompt(text, images, id).then(setState, error => {
      const message = error instanceof Error ? localizeError(error.message) : tr("发送失败", "Failed to send message");
      completionBlockedRef.current[id] = true;
      reportSendError(id, message);
      setBuckets(current => appendAssistantError(current, id, message));
    });
  }, [applyRewind, reportSendError, shareMessages]);

  const sendError = activeConversationId ? errors[activeConversationId] || null : null;
  /** 按工具调用 id 找到对应的问题请求,消息流里的提问卡片用它判断是否可交互。 */
  const getQuestion = useCallback(
    (toolCallId: string): AskUserQuestionRequest | null => {
      for (const request of Object.values(questionsRef.current)) {
        if (request.toolCallId === toolCallId) return request;
      }
      return null;
    },
    [],
  );

  /** 返回 false 表示回答没送达(例如问题已被中止);提问卡片据此恢复选项,由用户重试或跳过。 */
  const replyQuestion = useCallback(async (id: string, answer: string | null): Promise<boolean> => {
    const api = window.vela;
    if (!api) return false;
    try {
      await api.replyQuestion(id, answer);
      return true;
    } catch {
      return false;
    }
  }, []);

  /** 右侧 Pane 首次展示某个 agent 时回填历史；已有实时流时跳过。 */
  const ensureAgentMessages = useCallback(
    (agentId: string) => {
      const conversationId = activeIdRef.current;
      if (!conversationId) return;
      void loadAgentMessages(conversationId, agentId);
    },
    [loadAgentMessages],
  );

  /** 暂停、继续或取消当前对话里的一个子代理；状态变化随 agents 事件回来。 */
  const controlAgent = useCallback(async (agentId: string, action: AgentControlAction) => {
    const conversationId = activeIdRef.current;
    const api = window.vela;
    if (!conversationId || !api) return;
    try {
      await api.controlAgent(conversationId, agentId, action);
    } catch {
      // 子代理恰好已经结束时操作会被拒绝，界面以随后的状态事件为准。
    }
  }, []);

  /** 用户直接给子代理发消息；失败时抛出，由输入框把草稿放回去。 */
  const sendAgentMessage = useCallback(async (agentId: string, text: string) => {
    const conversationId = activeIdRef.current;
    const api = window.vela;
    if (!conversationId || !api) throw new Error("会话还没有准备好");
    await api.sendAgentMessage(conversationId, agentId, text);
  }, []);

  const activeAgents = useMemo(
    () => (activeConversationId ? agents[activeConversationId] ?? state?.agents ?? [] : []),
    [activeConversationId, agents, state?.agents],
  );
  const activeBackgroundShells = useMemo(
    () => (activeConversationId ? backgroundShells[activeConversationId] ?? state?.backgroundShells ?? emptyShells : emptyShells),
    [activeConversationId, backgroundShells, state?.backgroundShells],
  );
  const waitingConversationIds = useMemo(() => Object.keys(questions), [questions]);

  return {
    available: typeof window.vela !== "undefined",
    state,
    messageStore,
    /** 读取某个对话的历史消息（Resident 的隐藏会话不在对话列表里，需要单独载入）。 */
    ensureTranscript: loadTranscript,
    agentHistory: activeConversationId ? agentHistory[activeConversationId] ?? emptyMessages : emptyMessages,
    conversations: state?.conversations ?? [],
    activeConversationId,
    waitingConversationIds,
    agents: activeAgents,
    backgroundShells: activeBackgroundShells,
    /** 当前对话正在流式生成的方案草稿；没有时为 null。 */
    planDraft: activeConversationId ? planDrafts[activeConversationId] ?? null : null,
    /** 当前对话刚开始生成新方案时指向它，用来打开 Plan Document。 */
    planFocus,
    sendError,
    question:
      activeConversationId && questions[activeConversationId]
        ? questions[activeConversationId]
        : null,
    getQuestion,
    replyQuestion,
    ensureAgentMessages,
    controlAgent,
    sendAgentMessage,
    send,
    removeInstruction,
    promoteInstruction,
    edit,
    abort,
    setMode,
    executePlan,
    resumeGoal,
    newChat,
    switchTo,
    archive,
    rename,
    unarchive,
    hydrateEntryIds,
    branch,
    forkCheckpoint,
    restoreCheckpoint,
    setAppState: setState,
  };
}

/** 子代理消息桶里是否已有回填的历史(toUiMessage 产出的消息带 historical)。 */
function hasAgentHistory(messages: readonly UiMessage[] | undefined): boolean {
  return Boolean(messages?.some((message) => message.historical));
}

/** A window can start receiving results while its initial history read is in flight.
 * Restore the saved call positions, then reconcile newer events by their SDK call IDs. */
export function mergeAgentHistory(live: readonly UiMessage[] | undefined, history: readonly UiMessage[]): UiMessage[] | null {
  if (hasAgentHistory(live)) return null;
  if (!live?.length) return [...history];
  const result = [...history];
  const owners = new Map<string, number>();
  for (const [index, message] of history.entries()) {
    for (const call of [...message.tools, ...(message.runningSummaries ?? [])]) {
      owners.set(call.id, owners.has(call.id) ? -1 : index);
    }
  }
  const lastUser = history.findLast(message => message.role === "user");
  for (const [i, message] of live.entries()) {
    if (i === 0 && message.role === "user" && lastUser?.text === message.text && lastUser.inputSender === message.inputSender
      && (lastUser.sourceTimestamp === undefined || message.sourceTimestamp === undefined || lastUser.sourceTimestamp === message.sourceTimestamp)) continue;
    const call = message.tools[0] ?? message.runningSummaries?.[0];
    const source = message.tools[0]?.sourceEntryId;
    const index = source ? history.findIndex(saved => saved.entryId === source) : call && owners.get(call.id);
    if (index === undefined || index < 0) {
      result.push(message);
      continue;
    }
    const saved = result[index]!;
    const tools = [...saved.tools];
    for (const current of message.tools) {
      const position = tools.findIndex(tool => tool.id === current.id);
      if (position < 0) tools.push(current);
      else if (!tools[position]!.resultRecorded) tools[position] = { ...tools[position], ...current };
    }
    const markers = new Map(saved.runningSummaries?.map(marker => [marker.id, marker]));
    for (const marker of message.runningSummaries ?? []) markers.set(marker.id, marker);
    result[index] = {
      ...message, ...saved, id: message.id, tools,
      ...(markers.size ? { runningSummaries: [...markers.values()] } : {}),
      ...(message.turnStopped ? { turnStopped: true } : {}),
      ...(message.turnFailed ? { turnFailed: true } : {}),
    };
  }
  return result;
}

export function toUiMessage(message: TranscriptMessage): UiMessage {
  return {
    id: message.id,
    ...(message.entryId ? { entryId: message.entryId } : {}),
    role: message.role,
    inputSender: message.inputSender,
    ...(message.role === "assistant" ? modelMetadata(message) : {}),
    text: message.text,
    thinking: message.thinking,
    tools: message.tools.map((tool) => ({ ...tool, ...(message.entryId && { sourceEntryId: message.entryId }), activity: sanitizeActivity(tool.activity) })),
    images: message.images ? message.images.map((image) => ({ ...image })) : undefined,
    planIds: message.planIds ? [...message.planIds] : undefined,
    timestamp: message.timestamp ?? undefined,
    turnStartedAt: message.turnStartedAt,
    turnCompletedAt: message.turnCompletedAt,
    ...(message.runningSummaries?.length ? { runningSummaries: message.runningSummaries } : {}),
    ...agentTimestamp(message),
    historical: true,
  };
}

/**
 * 把 plan revision 挂到当前对话最后一条 assistant 消息上，供 turn 渲染 Plan Preview。
 * 历史恢复时由 transcript 重建同样的关联。
 */
export function attachPlanToLastAssistant(
  buckets: MessageBuckets,
  conversationId: string,
  planId: string,
  startedAt?: number,
): MessageBuckets {
  const messages = buckets[conversationId] ?? [];
  const message = messages.at(-1);
  // 计划可能是这一轮唯一的输出；不能丢掉它，也不能挂到上一轮的回复。
  if (message?.role !== "assistant") {
    const next = ensureAssistant(messages, startedAt);
    next[next.length - 1]!.planIds = [planId];
    return { ...buckets, [conversationId]: next };
  }
  if (message.planIds?.includes(planId)) return buckets;
  const next = [...messages];
  next[next.length - 1] = { ...message, planIds: [...(message.planIds ?? []), planId] };
  return { ...buckets, [conversationId]: next };
}

function updateLastAssistant(
  buckets: MessageBuckets,
  id: string,
  timing: { startedAt?: number; completedAt?: number; timestamp?: number; stopped?: boolean },
): MessageBuckets {
  const messages = buckets[id] ?? [];
  const next = stampLastAssistant(messages, timing);
  return next === messages ? buckets : { ...buckets, [id]: next };
}

export function stampLastAssistant(
  messages: UiMessage[],
  timing: { startedAt?: number; completedAt?: number; timestamp?: number; stopped?: boolean },
): UiMessage[] {
  const ending = timing.completedAt !== undefined || timing.timestamp !== undefined;
  const turnMessages = ending ? trimEmptyAssistant(messages) : messages;
  const last = turnMessages.at(-1);
  if (last?.role !== "assistant") return turnMessages;
  return turnMessages.with(-1, {
    ...last,
    ...(timing.startedAt !== undefined
      ? { turnStartedAt: timing.startedAt, turnCompletedAt: undefined }
      : {}),
    ...(timing.completedAt !== undefined
      ? { turnCompletedAt: timing.completedAt, timestamp: timing.completedAt }
      : {}),
    ...(timing.stopped ? { turnStopped: true } : {}),
    ...(timing.timestamp !== undefined ? { timestamp: timing.timestamp } : {}),
  });
}

export function applyStreamEvent(buckets: MessageBuckets, event: StreamUpdate, startedAt?: number): MessageBuckets {
  const id = event.conversationId;
  const next = applyToMessages(buckets[id] ?? [], event, startedAt);
  return next === buckets[id] ? buckets : { ...buckets, [id]: next };
}

function applyToMessages(messages: UiMessage[], event: StreamUpdate, startedAt?: number): UiMessage[] {
  if (event.type === "user_message") {
    return [
      ...(event.interruptsTurn === true && messages.at(-1)?.role === "assistant" ? stampLastAssistant(messages, { stopped: true, completedAt: Date.now() }) : messages),
      { id: crypto.randomUUID(), role: "user", text: event.text, thinking: "", tools: [], timestamp: Date.now() },
      { id: crypto.randomUUID(), role: "assistant", text: "", thinking: "", tools: [], turnStartedAt: startedAt },
    ];
  }
  // agent 循环每一步都是独立的 assistant 消息,收到边界就另起一块,
  // 与退出重进后按步骤分块的持久化视图保持一致。
  if (event.type === "assistant_start") {
    const last = messages[messages.length - 1];
    // 发送时预建或上一轮遗留的空 assistant 块直接复用,避免出现两个空气泡。
    if (last?.role === "assistant" && !last.text && !last.thinking && last.tools.length === 0
      && !last.runningSummaries?.length && !last.planIds?.length && !last.turnStopped && !last.turnFailed) {
      const next = applyAssistantMetadata(messages, event);
      if (startedAt === undefined || last.turnStartedAt === startedAt) return next;
      return [...next.slice(0, -1), { ...next.at(-1)!, turnStartedAt: startedAt }];
    }
    return [
      ...messages,
      { id: crypto.randomUUID(), role: "assistant", text: "", thinking: "", tools: [], turnStartedAt: startedAt, ...modelMetadata(event) },
    ];
  }
  if (event.type === "assistant_update" || event.type === "assistant_end") return applyAssistantMetadata(messages, event);
  return isProcessEvent(event) ? applyProcessEvent(messages, event, startedAt) : messages;
}

type ProcessEvent = Extract<AgentRuntimeStreamEvent, { type: "text_delta" | "thinking_delta" | "running_summary" | "tool_start" | "tool_output" | "tool_end" }>;

function isProcessEvent(event: { type: string }): event is ProcessEvent {
  return event.type === "text_delta" || event.type === "thinking_delta" || event.type === "running_summary" ||
    event.type === "tool_start" || event.type === "tool_output" || event.type === "tool_end";
}

function applyProcessEvent(messages: UiMessage[], event: ProcessEvent, startedAt?: number): UiMessage[] {
  if (event.type === "running_summary") {
    // The local validator can retract a marker after later calls have started.
    const ownsMarker = (message: UiMessage) => message.runningSummaries?.some(marker => marker.id === event.id);
    const owner = event.summary === null ? messages.findLastIndex(message => ownsMarker(message))
      : messages.length && ownsMarker(messages.at(-1)!) ? messages.length - 1 : -1;
    const next = owner < 0 ? ensureAssistant(messages, startedAt) : messages.with(owner, { ...messages[owner]! });
    const message = next[owner < 0 ? next.length - 1 : owner]!;
    const marker = { id: event.id, toolIndex: event.toolIndex, summary: parseRunningSummary(event.summary) };
    const markers = message.runningSummaries ?? [];
    message.runningSummaries = owner < 0 ? [...markers, marker] : markers.map(existing => existing.id === marker.id ? marker : existing);
    return next;
  }
  if (event.type === "text_delta" || event.type === "thinking_delta") {
    const next = ensureAssistant(messages, startedAt);
    const message = next.at(-1)!;
    if (event.type === "text_delta") message.text += event.delta;
    else message.thinking += event.delta;
    return next;
  }

  // A result may arrive after another assistant message, stage, or user interaction.
  // A fresh start belongs to this assistant. Some providers reuse a call ID in a later turn.
  const owner = event.type === "tool_start"
    ? messages.at(-1)?.role === "assistant" ? messages.length - 1 : -1
    : messages.findLastIndex(message => message.tools.some(tool => tool.id === event.toolCallId));
  if (event.type === "tool_output" && owner < 0) return messages;
  const next = owner < 0 ? ensureAssistant(messages, startedAt) : messages.with(owner, { ...messages[owner]! });
  const message = next[owner < 0 ? next.length - 1 : owner]!;
  const position = message.tools.findIndex(tool => tool.id === event.toolCallId);
  const previous = message.tools[position];
  const activity = sanitizeActivity(event.activity);
  if (event.type === "tool_start") {
    if (previous && previous.status !== "running") return messages;
    noteToolStart(event.toolCallId);
    const provisional = Boolean(activity.streaming);
    const started: ToolTrace = {
      ...previous, id: event.toolCallId, name: event.toolName, status: "running", activity,
      ...(event.sourceEntryId && { sourceEntryId: event.sourceEntryId }),
      ...(!provisional ? { resultRecorded: false } : {}),
    };
    if (previous) {
      activity.diff ??= previous.activity.diff;
      activity.streaming ??= previous.activity.streaming;
    }
    const calls = [...message.tools];
    if (previous) calls.splice(position, 1);
    // Edit previews can arrive while earlier calls are still being decoded. Keep the
    // actual starts in execution order, ahead of previews that have yet to start.
    const firstPreview = calls.findIndex(tool => tool.status === "running" && tool.resultRecorded === undefined && tool.activity.streaming);
    const index = previous && (provisional || previous.resultRecorded !== undefined) ? position
      : !provisional && firstPreview >= 0 ? firstPreview : calls.length;
    calls.splice(index, 0, started);
    message.tools = calls;
  } else if (event.type === "tool_output") {
    if (previous?.status !== "running") return messages;
    message.tools = message.tools.with(position, { ...previous, activity: mergeActivity(previous.activity, activity) });
  } else {
    const finished: ToolTrace = {
      ...previous, id: event.toolCallId, name: event.toolName || previous?.name || "",
      status: event.isError ? "error" : "done", resultRecorded: true,
      activity: { ...activity, command: activity.command ?? previous?.activity.command, path: activity.path ?? previous?.activity.path, mcp: activity.mcp ?? previous?.activity.mcp },
    };
    message.tools = previous ? message.tools.with(position, finished) : [...message.tools, finished];
  }
  return next;
}

/** 子代理运行流和主对话用同一套消息结构，只是按 agentId 分桶。 */
export function applyAgentStreamEvent(
  buckets: AgentMessageBuckets,
  conversationId: string,
  agentId: string,
  event: AgentRuntimeStreamEvent,
): AgentMessageBuckets {
  const conversation = buckets[conversationId] ?? {};
  const messages = conversation[agentId] ?? [];
  return {
    ...buckets,
    [conversationId]: { ...conversation, [agentId]: applyAgentToMessages(messages, event) },
  };
}

function applyAgentToMessages(messages: UiMessage[], event: AgentRuntimeStreamEvent): UiMessage[] {
  if (event.type === "user_message") {
    const last = messages[messages.length - 1];
    if (last?.role === "user" && last.text === event.text && last.inputSender === event.inputSender && last.sourceTimestamp === event.sourceTimestamp) return messages;
    return [...messages, { id: crypto.randomUUID(), role: "user", text: event.text, inputSender: event.inputSender, ...agentTimestamp(event), thinking: "", tools: [] }];
  }
  if (event.type === "assistant_start") {
    const last = messages[messages.length - 1];
    if (last?.role === "assistant" && !last.historical && !last.text && !last.thinking && last.tools.length === 0
      && !last.runningSummaries?.length && !last.turnStopped && !last.turnFailed) {
      return [...messages.slice(0, -1), { ...last, ...modelMetadata(event), ...agentTimestamp(event) }];
    }
    return [...messages, { id: crypto.randomUUID(), role: "assistant", text: "", thinking: "", tools: [], ...modelMetadata(event), ...agentTimestamp(event) }];
  }
  if (event.type === "assistant_end" || event.type === "assistant_update") {
    if (event.type === "assistant_update") return applyAssistantMetadata(messages, event);
    const next = ensureAssistant(messages);
    Object.assign(next[next.length - 1]!, modelMetadata(event), agentTimestamp(event), { assistantEnded: true });
    return next;
  }
  if (event.type === "error") return appendToMessages(messages, event.message);
  return isProcessEvent(event) ? applyProcessEvent(messages, event) : messages;
}

function agentTimestamp(value: { sourceTimestamp?: unknown }) {
  return typeof value.sourceTimestamp === "number" && Number.isFinite(value.sourceTimestamp) ? { sourceTimestamp: value.sourceTimestamp } : {};
}

type AssistantMetadata = { model?: unknown; provider?: unknown; modelName?: unknown; turnStopped?: unknown; turnFailed?: unknown; textPositions?: unknown };

function validTextPosition(value: unknown): value is AssistantTextPosition {
  if (!value || typeof value !== "object") return false;
  const { end, afterCallId } = value as Partial<AssistantTextPosition>;
  return typeof end === "number" && Number.isSafeInteger(end) && end > 0 &&
    (afterCallId === undefined || typeof afterCallId === "string");
}

function modelMetadata(value: AssistantMetadata) {
  return {
    ...(typeof value.model === "string" ? { model: value.model } : {}),
    ...(typeof value.provider === "string" ? { provider: value.provider } : {}),
    ...(typeof value.modelName === "string" ? { modelName: value.modelName } : {}),
    ...(Array.isArray(value.textPositions) && value.textPositions.every(validTextPosition) ? { textPositions: value.textPositions } : {}),
    ...(value.turnStopped === true ? { turnStopped: true } : {}),
    ...(value.turnFailed === true ? { turnFailed: true } : {}),
  };
}

function applyAssistantMetadata(messages: UiMessage[], value: AssistantMetadata): UiMessage[] {
  const metadata = modelMetadata(value);
  const last = messages.at(-1);
  if (Object.entries(metadata).every(([key, field]) => last?.[key as keyof AssistantMetadata] === field)) return messages;
  const next = ensureAssistant(messages);
  Object.assign(next[next.length - 1]!, metadata);
  return next;
}

function ensureAssistant(messages: UiMessage[], startedAt?: number): UiMessage[] {
  const last = messages[messages.length - 1];
  if (last?.role === "assistant") return [...messages.slice(0, -1), { ...last }];
  return [
    ...messages,
    { id: crypto.randomUUID(), role: "assistant", text: "", thinking: "", tools: [], turnStartedAt: startedAt },
  ];
}

function sanitizeActivity(value: ToolActivity | undefined): ToolActivity {
  const steps = sanitizeSteps(value?.steps);
  const plan = sanitizePlanItems(value?.plan);
  return {
    command: typeof value?.command === "string" ? value.command : undefined,
    path: typeof value?.path === "string" ? value.path : undefined,
    body: typeof value?.body === "string" ? value.body : undefined,
    diff: typeof value?.diff === "string" ? value.diff : undefined,
    plan,
    outcome: parseOutcomeSubmission(value?.outcome) ?? undefined,
    recommendedActions: parseRecommendedActions(value?.recommendedActions) ?? undefined,
    visual: parseVisualDemo(value?.visual) ?? undefined,
    agent: value?.agent === "explore" || value?.agent === "general" ? value.agent : undefined,
    customProfile: parseCustomSubagentIdentity(value?.customProfile),
    agentPrompt: typeof value?.agentPrompt === "string" ? value.agentPrompt : undefined,
    agentId: typeof value?.agentId === "string" ? value.agentId : undefined,
    model: sanitizeModelRef(value?.model) ?? undefined,
    thinkingLevel: thinkingLevels.find(level => level === value?.thinkingLevel),
    agentPath: typeof value?.agentPath === "string" ? value.agentPath : undefined,
    steps,
    mcp: typeof value?.mcp?.server === "string" && value.mcp.server.trim() &&
      typeof value.mcp.tool === "string" && value.mcp.tool.trim()
      ? { server: value.mcp.server, tool: value.mcp.tool }
      : undefined,
    mutated: value?.mutated === true ? true : undefined,
    streaming: sanitizeStreaming(value?.streaming),
    presentation: parseToolPresentation(value?.presentation),
  };
}

function sanitizeStreaming(value: ToolActivity["streaming"]): ToolActivity["streaming"] {
  if (!value || typeof value !== "object") return undefined;
  const added = Number.isFinite(value.added) ? Math.max(0, Math.floor(value.added)) : 0;
  const removed = Number.isFinite(value.removed) ? Math.max(0, Math.floor(value.removed)) : 0;
  return { added, removed };
}

function sanitizePlanItems(value: ToolActivity["plan"]): ToolActivity["plan"] {
  if (!Array.isArray(value)) return undefined;
  const items: NonNullable<ToolActivity["plan"]> = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const text = typeof item.text === "string" ? item.text : "";
    if (!text.trim()) continue;
    const status = item.status === "completed" || item.status === "in_progress" ? item.status : "pending";
    items.push({ text, status });
  }
  return items.length > 0 ? items.slice(-60) : undefined;
}

function sanitizeSteps(value: ToolActivity["steps"]): ToolActivity["steps"] {
  if (!Array.isArray(value)) return undefined;
  const steps: ToolStep[] = [];
  for (const step of value) {
    if (!step || typeof step !== "object") continue;
    const id = typeof step.id === "string" ? step.id.trim() : "";
    const name = typeof step.name === "string" ? step.name.trim() : "";
    const summary = typeof step.summary === "string" ? step.summary : "";
    const status = step.status === "running" || step.status === "done" || step.status === "error" ? step.status : null;
    if (!id || !name || !status) continue;
    steps.push({ id, name, summary, status });
  }
  return steps.length > 0 ? steps.slice(-40) : undefined;
}

function finiteOr0(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function sanitizeUsage(value: unknown): AgentUsage {
  if (!value || typeof value !== "object") return { ...emptyAgentUsage };
  const record = value as Record<string, unknown>;
  return {
    input: finiteOr0(record.input), output: finiteOr0(record.output),
    cacheRead: finiteOr0(record.cacheRead), cacheWrite: finiteOr0(record.cacheWrite),
    total: finiteOr0(record.total),
  };
}

/** 写入某个对话的 agent 快照；内容没变时返回原 state，避免无谓的重渲染。 */
function withAgents(
  current: Record<string, AgentInfo[]>,
  conversationId: string,
  next: AgentInfo[],
): Record<string, AgentInfo[]> {
  const reconciled = reconcileAgents(current[conversationId], next);
  return reconciled === current[conversationId] ? current : { ...current, [conversationId]: reconciled };
}

/** 主进程推来的 agent 快照在渲染层再校验一次，坏数据直接丢掉。 */
function sanitizeModelRef(value: unknown): ModelRef | null {
  if (!value || typeof value !== "object") return null;
  const { provider, modelId } = value as Record<string, unknown>;
  return typeof provider === "string" && provider && typeof modelId === "string" && modelId ? { provider, modelId } : null;
}

export function sanitizeAgents(value: unknown): AgentInfo[] {
  if (!Array.isArray(value)) return [];
  const result: AgentInfo[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id : "";
    const path = typeof record.path === "string" ? record.path : "";
    const kind = record.kind === "explore" || record.kind === "general" || record.kind === "root"
      ? record.kind
      : null;
    const status =
      typeof record.status === "string" && (agentStatuses as readonly string[]).includes(record.status)
        ? (record.status as AgentStatus)
        : null;
    if (!id || !path || !kind || !status) continue;
    result.push({
      id,
      historyIncomplete: record.historyIncomplete === true,
      parentId: typeof record.parentId === "string" ? record.parentId : null,
      path,
      name: typeof record.name === "string" ? record.name : "",
      kind,
      customProfile: parseCustomSubagentIdentity(record.customProfile),
      status,
      depth: typeof record.depth === "number" ? record.depth : 0,
      task: typeof record.task === "string" ? record.task : "",
      steps: sanitizeSteps(record.steps as ToolActivity["steps"]) ?? [],
      mutated: record.mutated === true,
      finalText: typeof record.finalText === "string" ? record.finalText : null,
      error: typeof record.error === "string" ? record.error : null,
      usage: sanitizeUsage(record.usage),
      outputSpeed: finiteOr0(record.outputSpeed) || undefined,
      activeMs: finiteOr0(record.activeMs),
      runningSince: typeof record.runningSince === "number" && Number.isFinite(record.runningSince) ? record.runningSince : null,
      pauseRequested: record.pauseRequested === true,
      model: sanitizeModelRef(record.model),
      thinkingLevel: thinkingLevels.find(level => level === record.thinkingLevel),
      effectiveThinkingLevel: thinkingLevels.find(level => level === record.effectiveThinkingLevel),
      createdAt: typeof record.createdAt === "number" ? record.createdAt : 0,
      updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : 0,
    });
  }
  return result;
}

/** 子代理会话事件来自 IPC，渲染前再校验一次形状。 */
export function sanitizeAgentEvent(value: unknown): AgentRuntimeStreamEvent | null {
  if (!value || typeof value !== "object") return null;
  const event = value as Record<string, unknown>;
  const type = event.type;
  if (type === "user_message") {
    return typeof event.text === "string"
      ? { type, text: event.text, ...agentTimestamp(event), ...(typeof event.inputSender === "string" ? { inputSender: event.inputSender } : {}) }
      : null;
  }
  if (type === "assistant_start" || type === "assistant_update" || type === "assistant_end") return { type, ...modelMetadata(event), ...agentTimestamp(event) };
  if (type === "text_delta" || type === "thinking_delta") {
    return typeof event.delta === "string" ? { type, delta: event.delta } : null;
  }
  if (type === "error") {
    return typeof event.message === "string" ? { type, message: event.message } : null;
  }
  if (type === "running_summary") {
    return typeof event.id === "string" && event.id && typeof event.toolIndex === "number" &&
      Number.isSafeInteger(event.toolIndex) && event.toolIndex >= 0
      ? { type, id: event.id, toolIndex: event.toolIndex, summary: parseRunningSummary(event.summary) }
      : null;
  }
  if (type === "tool_start") {
    const toolCallId = typeof event.toolCallId === "string" ? event.toolCallId : "";
    const toolName = typeof event.toolName === "string" ? event.toolName : "";
    if (!toolCallId || !toolName) return null;
    return { type, toolCallId, toolName, activity: sanitizeActivity(event.activity as ToolActivity),
      ...(typeof event.sourceEntryId === "string" && { sourceEntryId: event.sourceEntryId }) };
  }
  if (type === "tool_output") {
    const toolCallId = typeof event.toolCallId === "string" ? event.toolCallId : "";
    if (!toolCallId) return null;
    return { type, toolCallId, activity: sanitizeActivity(event.activity as ToolActivity) };
  }
  if (type === "tool_end") {
    const toolCallId = typeof event.toolCallId === "string" ? event.toolCallId : "";
    const toolName = typeof event.toolName === "string" ? event.toolName : "";
    if (!toolCallId) return null;
    return { type, toolCallId, toolName, isError: event.isError === true, activity: sanitizeActivity(event.activity as ToolActivity),
      ...(typeof event.rootToolCallId === "string" && event.rootToolCallId ? { rootToolCallId: event.rootToolCallId } : {}) };
  }
  return null;
}

function mergeActivity(current: ToolActivity | undefined, patch: ToolActivity): ToolActivity {
  const base = current ?? {};
  return {
    command: patch.command ?? base.command,
    path: patch.path ?? base.path,
    body: patch.body ?? base.body,
    diff: patch.diff ?? base.diff,
    plan: patch.plan ?? base.plan,
    outcome: patch.outcome ?? base.outcome,
    recommendedActions: patch.recommendedActions ?? base.recommendedActions,
    visual: patch.visual ?? base.visual,
    agent: patch.agent ?? base.agent,
    customProfile: patch.customProfile ?? base.customProfile,
    agentPrompt: patch.agentPrompt ?? base.agentPrompt,
    agentId: patch.agentId ?? base.agentId,
    agentPath: patch.agentPath ?? base.agentPath,
    model: patch.model ?? base.model,
    thinkingLevel: patch.thinkingLevel ?? base.thinkingLevel,
    steps: patch.steps ?? base.steps,
    mcp: patch.mcp ?? base.mcp,
    mutated: patch.mutated ?? base.mutated,
    streaming: patch.streaming ?? base.streaming,
    presentation: patch.presentation ?? base.presentation,
  };
}

function appendAssistantError(buckets: MessageBuckets, id: string, message: string): MessageBuckets {
  return { ...buckets, [id]: appendToMessages(buckets[id] ?? [], message) };
}

function appendToMessages(messages: UiMessage[], message: string): UiMessage[] {
  const next = ensureAssistant(messages);
  const last = next[next.length - 1];
  if (!last || last.role !== "assistant") return next;
  last.turnFailed = true;
  if (last.text.includes(message)) return next;
  last.text = last.text ? `${last.text}\n\n${message}` : message;
  return next;
}

/** Hide placeholder replies without reallocating completed history. */
function trimEmptyAssistant(messages: UiMessage[]): UiMessage[] {
  let end = messages.length;
  while (end > 0) {
    const last = messages[end - 1]!;
    if (last.role !== "assistant" || last.text || last.thinking || last.tools.length || last.planIds?.length || last.runningSummaries?.length || last.turnFailed || last.turnStopped) break;
    end -= 1;
  }
  return end === messages.length ? messages : messages.slice(0, end);
}

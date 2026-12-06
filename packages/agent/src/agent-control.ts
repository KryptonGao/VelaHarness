import { toolResultIsError } from "./tool-activity";
import { scheduledTaskClockType } from "./scheduled-task-tools";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import {
  defineTool,
  type AgentSession,
  type AgentSessionEvent,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { emptyAgentUsage, isAgentBusy, runningSummaryToolName, thinkingLevels, type CustomSubagentProfile, type ThinkingLevel, type SubagentModelRef, type AgentInfo, type AgentStatus, type AgentUsage, type ModelRef, type SubagentKind, type SubagentLimits, type SubagentNamingStyle } from "@vela/shared";
import { thinkingLevelsFor } from "./thinking-level";
import { artisticAgentName } from "./subagent-naming";
import { randomUUID } from "node:crypto";
import { Type, type Static } from "typebox";
import { normalizeStoredAgents, storedAgentInfo, type StoredAgent } from "./agent-history";
import {
  clipText,
  findCustomSubagent,
  followupTaskToolName,
  formatAgentReport,
  lastAssistantText,
  rememberStep,
  sendMessageToolName,
  spawnAgentToolName,
  stepSummary,
} from "./subagent";

/** 子代理最多嵌套几层：/root 之外还能再挂 3 层。 */
export const maxAgentDepth = 3;

/** 一个对话里同时存在的子代理上限；未提供 limits 时的默认值，用户可在用量限制里调整。 */
export const maxAgentsPerTree = 16;

/** 同一时刻允许并发运行的子代理回合计。 */
export const maxConcurrentAgents = 4;

const mutatingToolNames = new Set(["bash", "edit", "write", "browser_repl"]);

const sendMessageParameters = Type.Object({
  agent_id: Type.String({ description: "The target agent's id or path, such as /root/backend" }),
  message: Type.String({ description: "The message to deliver. For interrupt, say what to stop and what to do next." }),
  mode: Type.Union([Type.Literal("queue"), Type.Literal("interrupt")], {
    description: "Choose explicitly for each message: queue if the current work is still useful or you are unsure; interrupt only to stop the current subagent turn.",
  }),
});

type SendMessageParams = Static<typeof sendMessageParameters>;
type MessageMode = SendMessageParams["mode"];
type MessageDelivery = "queued" | "scheduled" | "paused" | "interrupt_requested";
type MessageReceipt = AgentInfo & { mode: MessageMode; delivery: MessageDelivery };

/** 子代理继承父上下文的策略：不继承、全量、或最近 N 轮。 */
export type ContextFork = "none" | "all" | number;

export interface AgentSessionRequest {
  agentId: string;
  /** 恢复子会话时沿用已有消息，不再 fork 父上下文。 */
  sessionFile?: string | null;
  parentId: string;
  parentPath: string;
  parentSession: AgentSession;
  kind: SubagentKind;
  customProfile?: CustomSubagentProfile;
  name: string;
  path: string;
  forkMessages: AgentMessage[];
  fork?: ContextFork;
  /** 派生时从模型池选定的模型；缺省沿用父代理的模型。宿主应再核对它仍在池里且可用。 */
  model?: ModelRef | null;
  thinkingLevel?: ThinkingLevel;
  onThinkingLevelResolved?: (level: ThinkingLevel) => void;
  /** 控制面为这个子代理生成的 agent 树工具；运行时并入沙箱工具后注册。 */
  customTools: ToolDefinition[];
  /**
   * 每次工具调用前由运行时的扩展等待；用户暂停该子代理时，它在这里挂起直到继续或取消。
   * 返回 false 表示子代理已被取消，这次工具调用不应再执行。
   */
  beforeToolCall?: () => Promise<boolean>;
}

/** 发给 root 对话会话的消息：子代理结论，或子代理主动发的消息。 */
export interface AgentRootMessage {
  kind: "result" | "message";
  agentId: string;
  path: string;
  agentKind: SubagentKind;
  status?: Exclude<AgentStatus, "idle" | "running" | "paused">;
  text: string;
  /** 派生时要求成功完成也唤醒空闲的主代理；默认只记录进上下文，失败才唤醒。 */
  notify?: boolean;
  /** 用户直接发给这个子代理的消息（agentId/path 是接收方）；只告知主代理，不唤醒。 */
  fromUser?: boolean;
}

export interface AgentControlHost {
  /** 用父会话的模型、权限和指令创建一个独立 Pi 会话。 */
  createChildSession(input: AgentSessionRequest): Promise<AgentSession>;
  disposeChildSession?(session: AgentSession): Promise<void>;
  /** Cancels host activity that can start before the SDK has a streaming AbortSignal. */
  cancelChildActivity?(agentId: string): void;
  toolMutates?(session: AgentSession, toolName: string): boolean;
  /** 把子代理结论或消息投递给 root 会话；由运行时决定唤醒还是排队。 */
  deliverToRoot(input: { conversationId: string; message: AgentRootMessage }): void;
  /** 子代理会话的原始事件；运行时翻译成界面事件，供右侧 Agent Pane 实时渲染。 */
  onAgentEvent(input: { conversationId: string; agentId: string; event: AgentSessionEvent; rootToolCallId?: string }): void;
}

export interface AgentControlOptions {
  conversationId: string;
  host: AgentControlHost;
  onChange?: (agents: AgentInfo[]) => void;
  restoredAgents?: StoredAgent[];
  /** 每次派生前读取，设置改动立即生效；缺省时用 maxAgentsPerTree，且允许嵌套。 */
  limits?: () => SubagentLimits;
  /** 每次派生前读取：允许模型自选的、当前可用的子代理模型池；缺省或为空时不开放选择。 */
  modelPool?: () => SubagentModelRef[];
  namingStyle?: () => SubagentNamingStyle;
  customSubagents?: () => readonly CustomSubagentProfile[];
}

interface AgentTaskOutcome {
  status: Exclude<AgentStatus, "idle" | "running" | "paused">;
  text: string;
  error: string | null;
  interrupted?: true;
}

interface AgentTask {
  text: string;
  sender: string;
  mode?: MessageMode;
  rootToolCallId?: string;
  /** 入队时的中断代际；abortAll 之后旧任务直接作废。 */
  generation: number;
  /**
   * 结果被当场消费时返回 true（followup_task 的调用方拿到了结论），
   * 这时不再把同一结论重复投递给父代理。
   */
  consume: ((outcome: AgentTaskOutcome) => boolean) | null;
}

interface ActiveAgentTask extends AgentTask {
  stopReason?: "interrupt" | "cancel";
  abortDrain?: Promise<void>;
  interruptOnResume?: boolean;
  phase: "preflight" | "started" | "settled";
}

interface ManagedAgent {
  info: AgentInfo;
  customProfile?: CustomSubagentProfile;
  session: AgentSession | null;
  /** 会话创建中/已创建的 Promise；子代理可以在父会话就绪前入队等待。 */
  sessionPromise: Promise<AgentSession> | null;
  unsubscribe: (() => void) | null;
  queue: AgentTask[];
  activeTask?: ActiveAgentTask;
  pendingInput?: AgentTask;
  firstOutputAt?: number;
  processing: boolean;
  disposed: boolean;
  /** 用户请求暂停；到下一次工具调用前生效，继续或取消时清除。 */
  paused: boolean;
  /** 当前是否占着全局并发槽位；暂停期间让出，继续时重新排队抢。 */
  slot: boolean;
  /** 正在进行中的抢槽位请求；多处同时要槽位时共用同一次 acquire，避免重复占用。 */
  slotPending: Promise<void> | null;
  /** 当前正阻塞在多少个 followup_task 上；大于 0 时让出并发槽位，否则后代拿不到槽位会互相等死。 */
  waits: number;
  /** 挂在暂停点上等待继续或取消的调用。 */
  resumeWaiters: Array<() => void>;
  /** abortAll 递增；旧代际的排队任务不再执行。 */
  generation: number;
  fork: ContextFork;
  /** 成功完成时也唤醒空闲的主代理。 */
  notify: boolean;
  sessionFile: string | null;
}

/**
 * 一个对话的 agent 树控制面：统一登记 root 与所有子代理，管父子关系、路径、
 * 状态、并发限制和消息投递。每个子代理是一个独立 Pi AgentSession，会话本身
 * 只负责跑回合，不知道自己在树里的位置。
 */
export class AgentControl {
  private readonly agents = new Map<string, ManagedAgent>();
  private readonly semaphore = new Semaphore(maxConcurrentAgents);
  /** 进行中的 followup_task 等待关系：caller 阻塞到 target 完成；用来在等待成环前拒绝。 */
  private readonly waitEdges = new Set<{ caller: ManagedAgent; target: ManagedAgent }>();

  constructor(private readonly options: AgentControlOptions) {
    for (const stored of normalizeStoredAgents(options.restoredAgents)) {
      const info = storedAgentInfo(stored);
      this.agents.set(info.id, {
        info, customProfile: stored.profileDefinition, sessionFile: stored.sessionFile, session: null, sessionPromise: null, unsubscribe: null,
        queue: [], processing: false,
        disposed: false, paused: false, slot: false, slotPending: null, waits: 0, resumeWaiters: [], generation: 0, fork: "none", notify: false,
      });
    }
  }

  /** 登记对话主会话为树根；root 的回合由运行时驱动，控制面只维护它的节点。 */
  registerRoot(session: AgentSession): AgentInfo {
    const now = Date.now();
    const info: AgentInfo = {
      id: this.options.conversationId,
      parentId: null,
      path: "/root",
      name: "root",
      kind: "root",
      status: "idle",
      depth: 0,
      task: "",
      steps: [],
      mutated: false,
      finalText: null,
      error: null,
      usage: { ...emptyAgentUsage },
      activeMs: 0,
      runningSince: null,
      pauseRequested: false,
      createdAt: now,
      updatedAt: now,
    };
    this.agents.set(info.id, {
      info,
      session,
      sessionPromise: Promise.resolve(session),
      unsubscribe: null,
      queue: [],
      processing: false,
      disposed: false,
      paused: false,
      slot: false,
      slotPending: null,
      waits: 0,
      resumeWaiters: [],
      generation: 0,
      fork: "none",
      notify: false,
      sessionFile: null,
    });
    this.emit();
    return cloneAgent(info);
  }

  /** Actual child turns (including paused ones) or session creation, not historical nodes or tasks awaiting a slot. */
  hasRunningChildren(): boolean {
    for (const agent of this.agents.values()) {
      if (agent.info.kind !== "root" && (agent.activeTask || (agent.processing && !agent.session))) return true;
    }
    return false;
  }

  /** Includes children awaiting a concurrency slot or paused with queued input. */
  hasPendingChildWork(): boolean {
    for (const agent of this.agents.values()) {
      if (agent.info.kind !== "root" && (agent.processing || agent.queue.length || isAgentBusy(agent.info.status))) return true;
    }
    return false;
  }

  /** 当前整棵树的快照；界面增量更新和测试都用它。 */
  list(): AgentInfo[] {
    return this.snapshot();
  }

  storedAgents(): StoredAgent[] {
    return [...this.agents.values()].filter((agent) => agent.info.kind !== "root")
      .map((agent) => ({ ...cloneAgent(agent.info), ...(agent.customProfile && { profileDefinition: agent.customProfile }), sessionFile: agent.sessionFile }));
  }

  /** 按 agentId 取会话，用于读取该子代理自己的消息历史。root 也可取。 */
  getSession(agentId: string): AgentSession | null {
    return this.agents.get(agentId)?.session ?? null;
  }

  /** root 的回合状态由运行时同步过来，界面上的 agent 树据此保持一致。 */
  setRootStatus(status: AgentStatus): void {
    const root = this.agents.get(this.options.conversationId);
    if (!root || root.info.kind !== "root" || root.info.status === status) return;
    root.info.status = status;
    root.info.updatedAt = Date.now();
    this.emit();
  }

  /** 为某个 agent 生成绑定调用方的 agent 树工具；子代理用同一组工具继续分派。 */
  createAgentTools(callerId: string): ToolDefinition[] {
    const spawnAgent = defineTool({
      name: spawnAgentToolName,
      label: "派生子代理",
      description:
        "Start a persistent subagent. Subagents are costly (each runs its own model loop), so use this only for large, clearly separable work, never for a few reads, one search, small edits, or re-checking your own work; prefer doing it yourself. It returns the agent id and path immediately without waiting for the result. Choose a built-in agent or a listed custom profile. Use the returned id or path to address the agent; fork decides how much of the parent context is inherited: none (default), all, or the most recent N turns. When the subagent fails, you are woken automatically; a successful conclusion is only recorded and you see it on your next turn. Set notify_on_finish to true when you will end your turn and want to be woken to report its result; use followup_task when you need to wait for the result.",
      promptSnippet: "Start a persistent subagent for large, separable work only (explore, general, or a listed custom profile); returns the agent id immediately",
      parameters: Type.Object({
        agent: Type.String({
          description: "explore (read-only), general (can modify files and run commands), or the name of a listed custom subagent",
        }),
        task: Type.String({ description: "The task to hand to the subagent, including the goal, scope, and completion criteria" }),
        name: Type.Optional(
          Type.String({ description: "In practical naming mode, suggest a short English module or role name, e.g. database or test-review. In artistic mode this field is required: use the short English or romanized name of a different real person whose work fits this particular task (up to 24 characters)." }),
        ),
        fork: Type.Optional(
          Type.Union([Type.Literal("none"), Type.Literal("all"), Type.Number()], {
            description: "Parent context to inherit: none inherits nothing (default), all inherits everything, a number means the most recent N turns",
          }),
        ),
        notify_on_finish: Type.Optional(
          Type.Boolean({ description: "Also wake you when the subagent finishes successfully while you are idle. Default false; failures always wake you." }),
        ),
        reasoning_effort: Type.Optional(Type.Union(thinkingLevels.map(level => Type.Literal(level)), {
          description: "Reasoning effort for the subagent. Choose an allowed level for its model, or omit to inherit the closest allowed level.",
        })),
        model: Type.Optional(
          Type.String({ description: "Choose a provider/modelId from the allowed subagent model list using the task, model capabilities, and any user descriptions. Omit to inherit your own model if no listed model is a better fit or no list is provided." }),
        ),
      }),
      execute: async (toolCallId, params) => {
        const info = this.spawn(callerId, {
          kind: params.agent,
          task: params.task,
          name: params.name,
          fork: params.fork,
          notify: params.notify_on_finish,
          model: params.model,
          thinkingLevel: params.reasoning_effort,
        }, toolCallId);
        return {
          content: [{ type: "text", text: spawnText(info, params.fork ?? "none") }],
          details: {
            agentId: info.id,
            path: info.path,
            kind: info.kind,
            ...(info.customProfile && { customProfile: info.customProfile }),
            status: info.status,
            model: info.model ?? null,
            thinkingLevel: info.thinkingLevel,
          },
        };
      },
    });

    const sendMessage = defineTool({
      name: sendMessageToolName,
      label: "发消息给子代理",
      description: [
        "Send by id or path without waiting. You, the sending model, must choose mode explicitly on every call, not the user or recipient. First ask: If they finish the current turn, will that work still be useful?",
        "queue: Yes, or you are unsure. Add information, requirements, or next steps in arrival order. Example: 'After the tests finish, list the failing cases.'",
        "interrupt: No: the direction is wrong, the task was withdrawn, or continuing risks incorrect edits. Say what to stop and what to do next. Example: 'Wrong target directory. Stop writing and verify the workspace first.' Never interrupt just to hurry someone up.",
        "A running target's receipt means cancellation was requested, not a confirmed stop. The same session handles the priority message after the old turn and its tools finish. No queue clearing, descendant cancellation, or rollback. Idle targets are scheduled immediately; user-paused targets only receive mail until resumed. Never interrupt the main agent.",
      ].join("\n"),
      promptSnippet: "Send without waiting; explicitly choose queue for useful ongoing work (or when unsure) or interrupt to stop a misdirected subagent turn",
      parameters: sendMessageParameters,
      prepareArguments: (raw): SendMessageParams => {
        const params = raw as SendMessageParams;
        return params && params.mode === undefined ? { ...params, mode: "queue" } : params;
      },
      execute: async (toolCallId, params) => {
        const info = this.send(callerId, params.agent_id, params.message, toolCallId, params.mode);
        return {
          content: [{ type: "text", text: messageReceiptText(info) }],
          details: {
            agentId: info.id, path: info.path, kind: info.kind, status: info.status, mode: info.mode, delivery: info.delivery,
            ...(info.customProfile && { customProfile: info.customProfile }),
            model: info.model, thinkingLevel: info.effectiveThinkingLevel ?? info.thinkingLevel,
          },
        };
      },
    });

    const followupTask = defineTool({
      name: followupTaskToolName,
      label: "追加任务并等待",
      description:
        "Add a task for a subagent and wait for it to finish, then return its final conclusion. Use it when you need the subagent's result to continue; use send_message when you do not need to wait. If that task is interrupted, this returns an interrupted outcome, not the replacement task's result. It can only target subagents, never the main agent.",
      promptSnippet: "Add a task for a subagent and wait for it to finish; returns the final conclusion",
      parameters: Type.Object({
        agent_id: Type.String({ description: "The target subagent's id or path, such as /root/backend" }),
        task: Type.String({ description: "The additional task, including the goal and completion criteria" }),
      }),
      execute: async (toolCallId, params, signal) => {
        const result = await this.followup(callerId, params.agent_id, params.task, signal, toolCallId);
        return {
          content: [{ type: "text", text: result.text }],
          details: {
            agentId: result.agent.id,
            path: result.agent.path,
            kind: result.agent.kind,
            ...(result.agent.customProfile && { customProfile: result.agent.customProfile }),
            status: result.status,
            ...(result.interrupted && { interrupted: true }),
            model: result.agent.model,
            thinkingLevel: result.agent.effectiveThinkingLevel ?? result.agent.thinkingLevel,
            steps: result.agent.steps,
            mutated: result.agent.mutated,
            finalText: result.agent.finalText ?? "",
          },
        };
      },
    });

    return [spawnAgent, sendMessage, followupTask];
  }

  /** 创建一个子代理节点并立刻返回；会话创建和首个任务在后台完成。 */
  spawn(
    callerId: string,
    input: { kind: string; task: string; name?: string; fork?: ContextFork; notify?: boolean; model?: string; thinkingLevel?: ThinkingLevel },
    toolCallId?: string,
  ): AgentInfo {
    const caller = this.requireAgent(callerId);
    const rootToolCallId = this.taskRootToolCallId(caller, toolCallId);
    const profiles = this.options.customSubagents?.() ?? [];
    const profile = findCustomSubagent(input.kind, profiles);
    const kind = profile?.permission ?? input.kind;
    if (kind !== "explore" && kind !== "general") {
      const names = ["explore", "general", ...profiles.map(item => item.name)];
      throw new Error(`Unknown subagent ${JSON.stringify(input.kind)}. Available agents: ${names.join(", ")}.`);
    }
    if (caller.info.kind === "explore" && kind !== "explore") {
      throw new Error("查阅子代理只能创建 explore 子代理。");
    }
    const limits = this.options.limits?.() ?? { maxSubagents: maxAgentsPerTree, allowNested: true };
    if (caller.info.kind !== "root" && !limits.allowNested) {
      throw new Error("当前设置不允许子代理再创建子代理，请把任务交回给上一级。");
    }
    const depth = caller.info.depth + 1;
    if (depth > maxAgentDepth) {
      throw new Error(`子代理最多嵌套 ${maxAgentDepth} 层，不能再往下创建。`);
    }
    if (limits.maxSubagents <= 0) {
      throw new Error("当前设置不允许创建子代理。");
    }
    if (this.activeChildCount() >= limits.maxSubagents) {
      throw new Error(`一个对话最多同时存在 ${limits.maxSubagents} 个子代理（所有层级合计），请先停止一部分或等它们结束。`);
    }
    const task = input.task.trim();
    if (!task) throw new Error("任务不能为空。");
    const choice = profile?.model ?? this.resolveModel(input.model, input.thinkingLevel, caller);
    const thinkingLevel = profile?.model?.thinkingLevel ?? input.thinkingLevel;
    const model = choice ? { provider: choice.provider, modelId: choice.modelId } : null;
    const name = this.uniqueName(caller, kind, input.name, profile?.name);
    const path = `${caller.info.path}/${name}`;
    const now = Date.now();
    const info: AgentInfo = {
      id: randomUUID(),
      parentId: caller.info.id,
      path,
      name,
      kind,
      ...(profile && { customProfile: { name: profile.name, icon: profile.icon } }),
      status: "idle",
      depth,
      task: oneLine(task, 160),
      steps: [],
      mutated: false,
      finalText: null,
      error: null,
      usage: { ...emptyAgentUsage },
      activeMs: 0,
      runningSince: null,
      pauseRequested: false,
      model,
      ...(thinkingLevel && { thinkingLevel }),
      createdAt: now,
      updatedAt: now,
    };
    const agent: ManagedAgent = {
      info,
      ...(profile && { customProfile: structuredClone(profile) }),
      session: null,
      sessionPromise: null,
      unsubscribe: null,
      queue: [],
      processing: false,
      disposed: false,
      paused: false,
      slot: false,
      slotPending: null,
      waits: 0,
      resumeWaiters: [],
      generation: 0,
      fork: input.fork ?? "none",
      notify: input.notify === true,
      sessionFile: null,
    };
    this.agents.set(info.id, agent);
    this.emit();
    this.enqueue(agent, { text: task, sender: caller.info.path, rootToolCallId, generation: agent.generation, consume: null });
    return cloneAgent(info);
  }

  /**
   * 把工具参数里的 provider/modelId 对到模型池。没写就沿用父代理（null）；
   * 池为空或写的不在池里就报错，并列出可选项，让模型自己改正。
   */
  private resolveModel(raw: string | undefined, thinkingLevel: ThinkingLevel | undefined, caller: ManagedAgent): SubagentModelRef | null {
    const pool = this.options.modelPool?.() ?? [];
    const choice = this.poolModel(raw, pool);
    const parentModel = caller.session?.model;
    const effective = choice ?? pool.find(ref => ref.provider === parentModel?.provider && ref.modelId === parentModel.id);
    const levels = effective?.thinkingLevels ?? (parentModel && !choice ? thinkingLevelsFor(parentModel) : undefined);
    if (levels?.length === 0 || (thinkingLevel !== undefined && !levels?.includes(thinkingLevel))) {
      throw new Error(`Invalid reasoning_effort for this model. Allowed levels: ${levels?.join(", ") || "none"}.`);
    }
    return choice;
  }

  private poolModel(raw: string | undefined, pool: SubagentModelRef[]): SubagentModelRef | null {
    const text = raw?.trim();
    if (!text) return null;
    if (pool.length === 0) throw new Error("没有开放子代理模型选择，请省略 model 参数，子代理会使用你自己的模型。");
    const exact = pool.find((ref) => `${ref.provider}/${ref.modelId}` === text);
    const loose = exact ? [exact] : pool.filter((ref) => ref.modelId === text);
    if (loose.length === 1 && loose[0]) return loose[0];
    const options = pool.map((ref) => `${ref.provider}/${ref.modelId}`).join("、");
    throw new Error(loose.length > 1
      ? `模型 ${text} 在多个提供方下都有，请写成 provider/modelId。可选：${options}。`
      : `模型 ${text} 不在允许的子代理模型池里。可选：${options}。`);
  }

  private taskRootToolCallId(caller: ManagedAgent, toolCallId?: string): string | undefined {
    return caller.info.kind === "root" ? toolCallId : caller.activeTask?.rootToolCallId;
  }

  /** 给目标代理投递消息，立即返回；目标是 root 时交给运行时决定唤醒方式。 */
  send(callerId: string, targetRef: string, message: string, toolCallId?: string, mode: MessageMode = "queue"): MessageReceipt {
    const caller = this.requireAgent(callerId);
    const target = this.requireTarget(caller, targetRef);
    const text = message.trim();
    if (!text) throw new Error("消息不能为空。");
    if (mode !== "queue" && mode !== "interrupt") throw new Error('send_message.mode must be "queue" or "interrupt".');
    if (target.info.kind === "root") {
      if (mode === "interrupt") throw new Error("不能打断主代理；给主代理发消息请用 queue。");
      this.options.host.deliverToRoot({
        conversationId: this.options.conversationId,
        message: {
          kind: "message",
          agentId: caller.info.id,
          path: caller.info.path,
          agentKind: caller.info.kind as SubagentKind,
          text,
        },
      });
      return { ...cloneAgent(target.info), mode, delivery: "queued" };
    }
    const turn = target.activeTask;
    let delivery: MessageDelivery = target.paused ? "paused"
      : mode === "queue" && (turn || target.queue.length) ? "queued" : "scheduled";
    this.enqueue(target, {
      text, sender: caller.info.path, rootToolCallId: this.taskRootToolCallId(caller, toolCallId),
      mode, generation: target.generation, consume: null,
    });
    if (mode === "interrupt" && turn) {
      if (target.paused) turn.interruptOnResume = true;
      else if (this.stopTurn(target, turn, "interrupt")) delivery = "interrupt_requested";
    }
    return { ...cloneAgent(target.info), mode, delivery };
  }

  /**
   * 用户直接给子代理发消息：入队等当前回合结束后处理，立即返回。
   * 先静默告知主代理（wake: false，只写进上下文），否则它会收到一份自己没派发过的结论。
   * 没有保存会话文件的历史子代理重建后是空上下文，拒绝发送。
   */
  sendFromUser(agentId: string, message: string): AgentInfo {
    const target = this.requireChild(agentId);
    const text = message.trim();
    if (!text) throw new Error("消息不能为空。");
    if (target.info.historyIncomplete && !target.session) {
      throw new Error("这个历史子代理没有保存完整会话，无法继续对话。");
    }
    this.options.host.deliverToRoot({
      conversationId: this.options.conversationId,
      message: {
        kind: "message",
        agentId: target.info.id,
        path: target.info.path,
        agentKind: target.info.kind as SubagentKind,
        text,
        fromUser: true,
      },
    });
    this.enqueue(target, { text, sender: "user", generation: target.generation, consume: null });
    return cloneAgent(target.info);
  }

  /** 追加任务并等待目标代理完成该回合，返回格式化的最终结论。 */
  async followup(
    callerId: string,
    targetRef: string,
    task: string,
    signal: AbortSignal | undefined,
    toolCallId?: string,
  ): Promise<AgentTaskOutcome & { agent: AgentInfo }> {
    const caller = this.requireAgent(callerId);
    const target = this.requireTarget(caller, targetRef);
    if (target.info.kind === "root") {
      throw new Error("followup_task 不能等待主代理；给主代理发消息请用 send_message。");
    }
    const text = task.trim();
    if (!text) throw new Error("任务不能为空。");
    if (target.disposed) throw new Error("这个子代理已经结束。");
    if (this.waitsOn(target, caller)) {
      throw new Error(`不能等待 ${target.info.path}：它正在（直接或间接）等待你，互相等待会造成死锁。请改用 send_message，或等它先完成。`);
    }
    const edge = { caller, target };
    this.waitEdges.add(edge);
    this.beginWait(caller);
    let abandoned = false;
    const outcome = await new Promise<AgentTaskOutcome & { agent: AgentInfo }>((resolve) => {
      let settled = false;
      const finish = (value: AgentTaskOutcome): boolean => {
        if (settled) return false;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        resolve({ ...value, agent: cloneAgent(target.info) });
        return true;
      };
      const onAbort = (): void => {
        abandoned = true;
        finish(stoppedOutcome());
      };
      if (signal?.aborted) onAbort();
      else signal?.addEventListener("abort", onAbort, { once: true });
      this.enqueue(target, {
        text,
        sender: caller.info.path,
        rootToolCallId: this.taskRootToolCallId(caller, toolCallId),
        generation: target.generation,
        consume: (value) => (abandoned ? false : finish(value)),
      });
    }).finally(() => {
      this.waitEdges.delete(edge);
    });
    await this.endWait(caller);
    return outcome;
  }

  /** from 是否已经（直接或经由别的代理）在等 to；是的话 to 再去等 from 就成环。 */
  private waitsOn(from: ManagedAgent, to: ManagedAgent): boolean {
    const seen = new Set<ManagedAgent>();
    const frontier = [from];
    while (frontier.length > 0) {
      const current = frontier.pop();
      if (!current || seen.has(current)) continue;
      seen.add(current);
      for (const edge of this.waitEdges) {
        if (edge.caller !== current) continue;
        if (edge.target === to) return true;
        frontier.push(edge.target);
      }
    }
    return false;
  }

  /** 开始阻塞等待：让出并发槽位，否则它的后代（需要槽位才能跑）会和它互相等死。 */
  private beginWait(agent: ManagedAgent): void {
    agent.waits += 1;
    this.releaseSlot(agent);
  }

  /** 等待结束：最后一个等待返回前重新抢回槽位，再继续这个回合。root 不占槽位。 */
  private async endWait(agent: ManagedAgent): Promise<void> {
    agent.waits -= 1;
    if (agent.waits === 0 && agent.activeTask && !agent.activeTask.stopReason && agent.info.status !== "paused" && !agent.disposed) {
      await this.ensureSlot(agent);
    }
  }

  private releaseSlot(agent: ManagedAgent): void {
    if (!agent.slot) return;
    agent.slot = false;
    this.semaphore.release();
  }

  private ensureSlot(agent: ManagedAgent): Promise<void> {
    if (agent.slot) return Promise.resolve();
    agent.slotPending ??= this.semaphore.acquire().then(() => {
      agent.slot = true;
      agent.slotPending = null;
    });
    return agent.slotPending;
  }

  /** 停止子代理树上所有子代理；root 的停止由运行时处理。 */
  abortAll(): void {
    for (const agent of this.agents.values()) {
      if (agent.info.kind === "root" || agent.disposed) continue;
      this.abortAgent(agent);
      if (!agent.activeTask) agent.info.status = "aborted";
    }
    this.emit();
  }

  /**
   * 请求暂停一个正在运行的子代理。模型输出无法中途冻结，所以在它下一次调用工具前停下；
   * 在此之前状态保持 running 并标记 pauseRequested。已暂停或没在跑的代理会报错。
   */
  pause(agentId: string): AgentInfo {
    const agent = this.requireChild(agentId);
    if (agent.info.status !== "running" || !agent.activeTask) throw new Error("只能暂停正在运行的子代理。");
    if (agent.paused) throw new Error("这个子代理已经在暂停了。");
    agent.paused = true;
    agent.info.pauseRequested = true;
    agent.info.updatedAt = Date.now();
    this.emit();
    return cloneAgent(agent.info);
  }

  /** 继续被暂停（或还没停下的暂停请求）的子代理。 */
  resume(agentId: string): AgentInfo {
    const agent = this.requireChild(agentId);
    if (!agent.paused) throw new Error("这个子代理没有被暂停。");
    agent.paused = false;
    agent.info.pauseRequested = false;
    agent.info.updatedAt = Date.now();
    const turn = agent.activeTask;
    if (turn?.interruptOnResume) this.stopTurn(agent, turn, "interrupt");
    this.releasePauseWaiters(agent);
    if (!turn) {
      agent.info.status = "idle";
      void this.processQueue(agent);
    }
    this.emit();
    return cloneAgent(agent.info);
  }

  /**
   * 取消一个子代理在做的事，并连带取消它派出的所有后代：后代的结论会回投给它，
   * 留着只会让它被重新唤醒。已完成的代理保持原状，之后仍可接收新消息。
   */
  cancel(agentId: string): AgentInfo {
    const target = this.requireChild(agentId);
    const doomed = this.descendantsOf(target);
    let touched = false;
    for (const agent of [target, ...doomed]) {
      if (agent.disposed || !(isAgentBusy(agent.info.status) || agent.queue.length > 0 || agent.processing)) continue;
      touched = true;
      this.abortAgent(agent);
      if (!agent.activeTask) agent.info.status = "aborted";
    }
    if (!touched) throw new Error("这个子代理没有在运行。");
    this.emit();
    return cloneAgent(target.info);
  }

  /** 释放整棵树：销毁子会话并了结还在排队的等待者。root 会话由运行时负责。 */
  dispose(): Promise<void> {
    const closing: Promise<void>[] = [];
    for (const agent of this.agents.values()) {
      if (agent.info.kind === "root") continue;
      agent.disposed = true;
      this.options.host.cancelChildActivity?.(agent.info.id);
      agent.unsubscribe?.();
      agent.unsubscribe = null;
      if (agent.session) {
        if (this.options.host.disposeChildSession) closing.push(this.options.host.disposeChildSession(agent.session));
        else agent.session.dispose();
      }
      if (!agent.session && agent.sessionPromise) closing.push(agent.sessionPromise.then(() => undefined, () => undefined));
      agent.session = null;
      while (agent.queue.length > 0) {
        const task = agent.queue.shift();
        task?.consume?.({ status: "aborted", text: "", error: null });
      }
    }
    this.agents.clear();
    return Promise.allSettled(closing).then(() => undefined);
  }

  /** 终止一个代理当前和排队中的工作；调用方负责 emit。 */
  private abortAgent(agent: ManagedAgent): void {
    agent.generation += 1;
    agent.paused = false;
    agent.info.pauseRequested = false;
    if (agent.activeTask) this.stopTurn(agent, agent.activeTask, "cancel");
    else this.options.host.cancelChildActivity?.(agent.info.id);
    this.releasePauseWaiters(agent);
    while (agent.queue.length > 0) {
      const task = agent.queue.shift();
      task?.consume?.({ status: "aborted", text: "", error: null });
    }
  }

  private stopTurn(agent: ManagedAgent, turn: ActiveAgentTask, reason: "interrupt" | "cancel"): boolean {
    const session = agent.session;
    if (agent.activeTask !== turn || !session) return false;
    if (turn.stopReason) return true;
    if (turn.phase === "settled" || (turn.phase === "started" && session.isIdle)) return false;
    turn.stopReason = reason;
    this.options.host.cancelChildActivity?.(agent.info.id);
    if (!session.isIdle) turn.abortDrain = session.abort();
    return true;
  }

  private releasePauseWaiters(agent: ManagedAgent): void {
    const waiters = agent.resumeWaiters.splice(0);
    for (const wake of waiters) wake();
  }

  private requireChild(agentId: string): ManagedAgent {
    const agent = this.requireAgent(agentId);
    if (agent.info.kind === "root") throw new Error("不能对主代理做这个操作。");
    if (agent.disposed) throw new Error("这个子代理已经结束。");
    return agent;
  }

  private descendantsOf(root: ManagedAgent): ManagedAgent[] {
    const result: ManagedAgent[] = [];
    const frontier = [root.info.id];
    while (frontier.length > 0) {
      const parentId = frontier.pop();
      for (const agent of this.agents.values()) {
        if (agent.info.parentId !== parentId || agent.info.kind === "root") continue;
        result.push(agent);
        frontier.push(agent.info.id);
      }
    }
    return result;
  }

  private requireAgent(agentId: string): ManagedAgent {
    const agent = this.agents.get(agentId);
    if (!agent) throw new Error("agent 不存在或已结束。");
    return agent;
  }

  /** 目标可以按 id、路径（/root/backend）或唯一名字寻址；explore 只能碰 explore。 */
  private requireTarget(caller: ManagedAgent, ref: string): ManagedAgent {
    const target = this.resolve(ref);
    if (!target) throw new Error(`找不到子代理 ${ref}。可以用 id 或路径（如 /root/backend）。`);
    if (target.info.id === caller.info.id) throw new Error("不能给自己发消息。");
    if (caller.info.kind === "explore" && target.info.kind !== "explore") {
      throw new Error("查阅子代理只能和 explore 子代理通信。");
    }
    return target;
  }

  private resolve(ref: string): ManagedAgent | null {
    const text = ref.trim();
    if (!text) return null;
    const direct = this.agents.get(text);
    if (direct) return direct;
    const values = [...this.agents.values()];
    const byPath = values.find((agent) => agent.info.path === text);
    if (byPath) return byPath;
    const byName = values.filter((agent) => agent.info.name === text);
    return byName.length === 1 ? byName[0] ?? null : null;
  }

  /**
   * 还没结束的子代理数：刚派生待启动的、运行或暂停中的、还有排队任务的。
   * 已完成、失败或停止的子代理留在树里供查看和 followup，不占上限。
   */
  private activeChildCount(): number {
    let count = 0;
    for (const agent of this.agents.values()) {
      if (agent.info.kind === "root" || agent.disposed) continue;
      if (agent.info.status === "idle" || isAgentBusy(agent.info.status) || agent.processing || agent.queue.length > 0) {
        count += 1;
      }
    }
    return count;
  }

  reservedNames(parentId: string): string[] {
    const artistic = this.options.namingStyle?.() === "artistic";
    return Array.from(this.agents.values(), agent => agent.info)
      .filter(info => artistic || info.parentId === parentId).map(info => info.name);
  }

  private uniqueName(parent: ManagedAgent, kind: SubagentKind, raw?: string, profileName?: string): string {
    const taken = new Set(this.reservedNames(parent.info.id).map(name => name.toLowerCase()));
    if (this.options.namingStyle?.() === "artistic") {
      const name = artisticAgentName(raw);
      if (taken.has(name.toLowerCase())) {
        throw new Error(`Artistic name "${name}" is already in use in this conversation. Retry spawn_agent with a different person whose work fits the task.`);
      }
      return name;
    }
    const base = slug(raw) || slug(profileName) || (kind === "explore" ? "research" : "implementation");
    let name = base;
    for (let index = 2; taken.has(name.toLowerCase()); index++) name = `${base}-${index}`;
    return name;
  }

  private enqueue(agent: ManagedAgent, task: AgentTask): void {
    if (agent.disposed) {
      task.consume?.({ status: "aborted", text: "", error: null });
      return;
    }
    const firstNormal = task.mode === "interrupt" ? agent.queue.findIndex(queued => queued.mode !== "interrupt") : -1;
    if (firstNormal < 0) agent.queue.push(task);
    else agent.queue.splice(firstNormal, 0, task);
    void this.processQueue(agent);
  }

  /** 每个 agent 一个串行 worker：队列里的任务依次跑，跑之前先抢全局并发槽位。 */
  private async processQueue(agent: ManagedAgent): Promise<void> {
    if (agent.processing || agent.disposed || agent.paused) return;
    agent.processing = true;
    try {
      let session: AgentSession;
      try {
        session = await this.ensureSession(agent);
      } catch (error) {
        this.failAgent(agent, error);
        return;
      }
      while (agent.queue.length > 0 && !agent.disposed && !agent.paused) {
        await this.ensureSlot(agent);
        try {
          const task = agent.queue.shift();
          if (!task) break;
          if (agent.disposed || task.generation !== agent.generation) {
            task.consume?.({ status: "aborted", text: "", error: null });
            continue;
          }
          const outcome = await this.runTask(agent, task, session);
          const consumed = task.consume?.(outcome) ?? false;
          // 被用户中止的回合没有有效结论，不再回投父代理。
          if (!consumed && outcome.status !== "aborted" && task.generation === agent.generation && !agent.disposed) {
            this.deliverToParent(agent, outcome, task.rootToolCallId);
          }
        } finally {
          // 暂停或等待期间槽位已经让出；只有还占着的才归还。
          this.releaseSlot(agent);
        }
      }
    } finally {
      agent.processing = false;
      if (agent.queue.length > 0 && !agent.disposed && !agent.paused && agent.session) void this.processQueue(agent);
    }
  }

  private async ensureSession(agent: ManagedAgent): Promise<AgentSession> {
    if (agent.session) return agent.session;
    agent.sessionPromise ??= this.createChildSessionFor(agent);
    return agent.sessionPromise;
  }

  /** 创建子会话前先等父会话就绪，支持子代理再派子代理时晚于父代理启动。 */
  private async createChildSessionFor(agent: ManagedAgent): Promise<AgentSession> {
    if (agent.info.customProfile && !agent.customProfile) {
      throw new Error("The original custom subagent configuration is missing from this conversation’s history.");
    }
    const parent = agent.info.parentId ? this.agents.get(agent.info.parentId) ?? null : null;
    if (!parent) throw new Error("父代理不存在，无法创建子代理。");
    const parentSession = await this.ensureSession(parent);
    if (agent.disposed) throw new Error("子代理已结束。");
    const session = await this.options.host.createChildSession({
      agentId: agent.info.id,
      parentId: parent.info.id,
      parentPath: parent.info.path,
      parentSession,
      kind: agent.info.kind as SubagentKind,
      customProfile: agent.customProfile,
      name: agent.info.name,
      path: agent.info.path,
      forkMessages: selectForkMessages(parentSession.messages, agent.fork),
      fork: agent.fork,
      model: agent.info.model ?? null,
      thinkingLevel: agent.info.thinkingLevel,
      onThinkingLevelResolved: level => { agent.info.effectiveThinkingLevel = level; },
      customTools: this.createAgentTools(agent.info.id),
      beforeToolCall: () => this.checkpoint(agent),
      sessionFile: agent.sessionFile,
    });
    if (agent.disposed) {
      if (this.options.host.disposeChildSession) await this.options.host.disposeChildSession(session);
      else session.dispose();
      throw new Error("子代理已结束。");
    }
    // Keep the displayed model and effort together when a restored child resumes on a fallback model.
    if (session.model) {
      agent.info.model = { provider: session.model.provider, modelId: session.model.id };
    }
    agent.session = session;
    agent.sessionFile = session.sessionManager?.getSessionFile() ?? null;
    agent.unsubscribe = session.subscribe((event) => this.handleSessionEvent(agent, event));
    this.emit();
    return session;
  }

  private handleSessionEvent(agent: ManagedAgent, event: AgentSessionEvent): void {
    if (event.type === "agent_settled" && agent.activeTask) agent.activeTask.phase = "settled";
    const input = agent.pendingInput;
    if (event.type === "message_end" && event.message.role === "user" && input) {
      // Pi persists this same message immediately after notifying subscribers.
      // Keep attribution with the input through replay and forks, outside its prompt text.
      Object.assign(event.message, {
        inputSender: input.sender,
        ...(input.rootToolCallId !== undefined ? { rootToolCallId: input.rootToolCallId } : {}),
      });
      delete agent.pendingInput;
    }
    this.options.host.onAgentEvent({
      conversationId: this.options.conversationId,
      agentId: agent.info.id,
      event,
      rootToolCallId: agent.activeTask?.rootToolCallId,
    });
    if (event.type === "message_start" && event.message.role === "assistant") delete agent.firstOutputAt;
    if (event.type === "message_update" && agent.firstOutputAt === undefined) {
      const update = event.assistantMessageEvent;
      if ((update.type === "text_delta" || update.type === "thinking_delta" || update.type === "toolcall_delta") && update.delta) {
        agent.firstOutputAt = performance.now();
      }
    }
    if (event.type === "message_end" && event.message.role === "assistant") {
      const elapsed = agent.firstOutputAt === undefined ? 0 : performance.now() - agent.firstOutputAt;
      delete agent.firstOutputAt;
      const output = event.message.usage?.output ?? 0;
      // As in the main chat, discard near-instant/buffered samples rather than showing a spurious rate.
      const measured = elapsed >= 200 && Number.isFinite(output) && output > 0;
      if (measured) agent.info.outputSpeed = output * 1000 / elapsed;
      if (this.refreshUsage(agent) || measured) {
        agent.info.updatedAt = Date.now();
        this.emit();
      }
      return;
    }
    if (event.type === "tool_execution_start") {
      if (event.toolName === runningSummaryToolName) return;
      rememberStep(agent.info.steps, {
        id: event.toolCallId,
        name: event.toolName,
        summary: stepSummary(event.toolName, event.args),
        status: "running",
      });
      agent.info.updatedAt = Date.now();
      this.emit();
      return;
    }
    if (event.type === "tool_execution_end") {
      if (event.toolName === runningSummaryToolName) return;
      const current = agent.info.steps.find((item) => item.id === event.toolCallId);
      rememberStep(agent.info.steps, {
        id: event.toolCallId,
        name: event.toolName,
        summary: current?.summary ?? event.toolName,
        status: toolResultIsError(event.toolName, event.result, event.isError) ? "error" : "done",
      });
      if (mutatingToolNames.has(event.toolName) || (agent.session && this.options.host.toolMutates?.(agent.session, event.toolName))) agent.info.mutated = true;
      agent.info.updatedAt = Date.now();
      this.emit();
    }
  }

  private async runTask(
    agent: ManagedAgent,
    task: AgentTask,
    session: AgentSession,
  ): Promise<AgentTaskOutcome> {
    const turn: ActiveAgentTask = { ...task, phase: "preflight" };
    agent.activeTask = turn;
    agent.info.pauseRequested = false;
    agent.info.status = "running";
    this.beginRun(agent);
    agent.info.task = oneLine(task.text, 160);
    agent.info.error = null;
    agent.info.finalText = null;
    agent.info.updatedAt = Date.now();
    this.emit();

    let failure = "";
    agent.pendingInput = task;
    try {
      await session.prompt(task.text, {
        expandPromptTemplates: false,
        preflightResult: disposition => {
          if (disposition !== "started" || agent.activeTask !== turn) return;
          turn.phase = "started";
          if (turn.stopReason && !turn.abortDrain) turn.abortDrain = session.abort();
        },
      });
    } catch (error) {
      if (!turn.stopReason) failure = error instanceof Error ? error.message : "子代理执行失败";
    } finally {
      turn.phase = "settled";
      if (turn.abortDrain) await turn.abortDrain;
      delete agent.pendingInput;
      delete agent.activeTask;
    }
    const interrupted = turn.stopReason === "interrupt";
    const text = interrupted ? "" : lastAssistantText(session.messages);
    const sessionError = !failure && !turn.stopReason ? session.agent.state.errorMessage?.trim() ?? "" : "";
    const errorText = failure || sessionError;
    const status: AgentTaskOutcome["status"] = turn.stopReason ? "aborted" : errorText ? "failed" : "completed";

    agent.paused = agent.paused && agent.queue.length > 0;
    agent.info.pauseRequested = false;
    this.endRun(agent);
    this.refreshUsage(agent);
    agent.info.status = agent.paused ? "paused" : status;
    agent.info.error = status === "failed" ? errorText || "子代理执行失败" : null;
    agent.info.finalText = text || null;
    agent.info.updatedAt = Date.now();
    this.emit();

    if (interrupted) return { status, interrupted: true, text: `${agent.info.path} 的这轮任务已被打断，已停止。`, error: null };
    const report = formatAgentReport({
      agent: agent.info.kind,
      path: agent.info.path,
      text,
      failure: errorText,
      stopped: Boolean(turn.stopReason),
    });
    return { status, text: report.text, error: errorText || null };
  }

  private beginRun(agent: ManagedAgent): void {
    agent.info.runningSince ??= Date.now();
  }

  private endRun(agent: ManagedAgent): void {
    if (agent.info.runningSince === null) return;
    agent.info.activeMs += Math.max(0, Date.now() - agent.info.runningSince);
    agent.info.runningSince = null;
  }

  /** 从会话统计刷新累计 token；返回是否有变化。统计不可用时保持原值。 */
  private refreshUsage(agent: ManagedAgent): boolean {
    let tokens: AgentUsage | null = null;
    try {
      const stats = agent.session?.getSessionStats().tokens;
      if (stats) {
        tokens = {
          input: stats.input, output: stats.output,
          cacheRead: stats.cacheRead, cacheWrite: stats.cacheWrite, total: stats.total,
        };
      }
    } catch {
      return false;
    }
    if (!tokens) return false;
    const current = agent.info.usage;
    if (current.input === tokens.input && current.output === tokens.output
      && current.cacheRead === tokens.cacheRead && current.cacheWrite === tokens.cacheWrite
      && current.total === tokens.total) return false;
    agent.info.usage = tokens;
    return true;
  }

  /**
   * 工具调用前的暂停点。暂停时让出并发槽位、停表，挂起到继续或取消；
   * 继续后重新抢槽位再放行；取消时返回 false，让这次工具调用被拦下，由已触发的 abort 收尾。
   */
  private async checkpoint(agent: ManagedAgent): Promise<boolean> {
    const turn = agent.activeTask;
    if (!turn || turn.stopReason || agent.disposed) return false;
    if (!agent.paused) return true;
    this.endRun(agent);
    agent.info.status = "paused";
    agent.info.pauseRequested = false;
    agent.info.updatedAt = Date.now();
    this.releaseSlot(agent);
    this.emit();
    while (agent.paused && !turn.stopReason && !agent.disposed) {
      await new Promise<void>((resolve) => agent.resumeWaiters.push(resolve));
    }
    if (turn.stopReason || agent.disposed) return false;
    // 暂停期间还有并行的 followup_task 在等时，槽位由等待结束时领回。
    if (agent.waits === 0) await this.ensureSlot(agent);
    if (turn.stopReason || agent.disposed) return false;
    agent.info.status = "running";
    this.beginRun(agent);
    agent.info.updatedAt = Date.now();
    this.emit();
    return true;
  }

  /** 会话创建失败：整条队列一起失败，等结果的调用方和父代理都收到原因。 */
  private failAgent(agent: ManagedAgent, error: unknown): void {
    const message = error instanceof Error ? error.message : "子代理启动失败";
    agent.info.status = "failed";
    agent.info.error = message;
    agent.info.updatedAt = Date.now();
    this.emit();
    const origins = new Set<string | undefined>();
    for (const task of agent.queue.splice(0)) {
      origins.add(task.rootToolCallId);
      task.consume?.({ status: "failed", text: "", error: message });
    }
    this.deliverToParent(agent, { status: "failed", text: message, error: message }, origins.size === 1 ? [...origins][0] : undefined);
  }

  /** 子代理回合结束后投递结论：root 走宿主唤醒，其他代理排进对方的队列。 */
  private deliverToParent(agent: ManagedAgent, outcome: AgentTaskOutcome, rootToolCallId: string | undefined): void {
    if (agent.info.kind === "root") return;
    const parent = agent.info.parentId ? this.agents.get(agent.info.parentId) ?? null : null;
    if (!parent) return;
    if (parent.info.kind === "root") {
      this.options.host.deliverToRoot({
        conversationId: this.options.conversationId,
        message: {
          kind: "result",
          agentId: agent.info.id,
          path: agent.info.path,
          agentKind: agent.info.kind as SubagentKind,
          status: outcome.status,
          text: outcome.text,
          notify: agent.notify,
        },
      });
      return;
    }
    const label = outcome.status === "completed" ? "已完成" : outcome.status === "aborted" ? "已停止" : "失败";
    this.enqueue(parent, {
      sender: agent.info.path,
      text: `[子代理 ${agent.info.path} ${label}]\n\n${outcome.text}`,
      rootToolCallId,
      generation: parent.generation,
      consume: null,
    });
  }

  private emit(): void {
    this.options.onChange?.(this.snapshot());
  }

  private snapshot(): AgentInfo[] {
    return [...this.agents.values()].map((agent) => cloneAgent(agent.info));
  }
}

/** 简单的 FIFO 并发信号量；release 直接把槽位交给下一个等待者。 */
class Semaphore {
  private available: number;
  private readonly waiters: Array<() => void> = [];

  constructor(limit: number) {
    this.available = limit;
  }

  async acquire(): Promise<void> {
    if (this.available > 0) {
      this.available -= 1;
      return;
    }
    await new Promise<void>((resolve) => this.waiters.push(resolve));
  }

  release(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.available += 1;
  }
}

const forkableRoles = new Set(["user", "assistant", "toolResult", "custom", "bashExecution"]);

/**
 * 从父代理当前上下文里挑选 fork 给子代理的消息。
 * none 不继承；all 全量；数字表示最近 N 轮（用户消息为一轮边界）。
 * 末尾未配对的工具调用会被丢掉，避免子会话带着半个回合去请求模型。
 */
export function selectForkMessages(
  messages: readonly AgentMessage[],
  fork: ContextFork,
): AgentMessage[] {
  if (fork === "none") return [];
  const forkable = messages.filter((message) => forkableRoles.has(message.role) &&
    !(message.role === "custom" && message.customType === scheduledTaskClockType));
  const sliced = typeof fork === "number" ? sliceLastTurns(forkable, fork) : forkable;
  return trimUnresolvedTail(sliced);
}

function sliceLastTurns(messages: AgentMessage[], turns: number): AgentMessage[] {
  const count = Math.floor(turns);
  if (!Number.isFinite(count) || count <= 0) return [];
  let remaining = count;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role !== "user") continue;
    remaining -= 1;
    if (remaining <= 0) return messages.slice(index);
  }
  return [...messages];
}

/** 从尾部去掉带未完成 toolCall 的 assistant 消息。 */
function trimUnresolvedTail(messages: AgentMessage[]): AgentMessage[] {
  const result = [...messages];
  while (result.length > 0) {
    const last = result[result.length - 1];
    if (!last || last.role !== "assistant") break;
    const calls = last.content
      .filter((part) => part.type === "toolCall")
      .map((part) => part.id);
    if (calls.length === 0) break;
    const resolved = new Set(
      result.filter((message) => message.role === "toolResult").map((message) => message.toolCallId),
    );
    if (calls.every((id) => resolved.has(id))) break;
    result.pop();
  }
  return result;
}

function messageReceiptText(info: MessageReceipt): string {
  switch (info.delivery) {
    case "interrupt_requested": return `已请求打断 ${info.path} 的当前回合；等该回合和工具收尾后，会优先处理新消息。`;
    case "paused": return `${info.path} 已收件；用户已请求暂停，只有用户继续后才会处理。`;
    case "scheduled": return info.status === "aborted" ? `${info.path} 的旧回合已停止，已调度新消息。` : `已为 ${info.path} 调度新消息。`;
    case "queued": return `已把消息发给 ${info.path}，按队列顺序处理。`;
  }
}

function stoppedOutcome(): AgentTaskOutcome {
  return { status: "aborted", text: "子代理已停止。", error: null };
}

function spawnText(info: AgentInfo, fork: ContextFork): string {
  return [
    `已启动子代理 ${info.path}（${info.customProfile?.name ?? info.kind}，fork=${String(fork)}${info.model ? `，model=${info.model.provider}/${info.model.modelId}` : ""}）。`,
    "它在后台独立执行；失败会唤醒你，成功的结论只记入上下文（传 notify_on_finish 才会唤醒）。需要等结果时用 followup_task，补充要求用 send_message。",
  ].join("\n");
}

function cloneAgent(info: AgentInfo): AgentInfo {
  return { ...info, steps: info.steps.map((step) => ({ ...step })) };
}

function oneLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return clipText(line, max).text;
}

function slug(raw: string | undefined): string {
  if (!raw) return "";
  const segment = raw.toLowerCase().replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+/, "").slice(0, 24).replace(/-+$/, "");
  return /[a-z]/.test(segment) ? segment : "";
}

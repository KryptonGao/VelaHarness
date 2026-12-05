import { backgroundShellToolNames, recommendedActionsToolName, runningSummaryToolName, visualToolName, type InteractionMode, type RecipeStageSubmission, type SubagentKind } from "@vela/shared";
import { runningSummaryUnavailableReason } from "./running-summary";
import { defaultToolNames } from "@vela/tools";
import { browserAnnotationToolNames, browserToolNames } from "./browser-use";
import { defaultToolPolicy, modeToolNames, type ToolAuthorizationResult, type ToolPolicyCall } from "./interaction";
import { isMcpTool } from "./mcp-session";
import { memoryDisabledDenial, memoryReadToolName, memoryToolNames, memoryUpdateToolName } from "./memory-tools";
import { recipeStageSubagentDenial } from "./recipe-stage";
import { residentToolNames } from "./resident-tools";
import { scheduledTaskToolNames } from "./scheduled-task-tools";
import { webFetchToolName, webSearchToolName, webToolNames, webToolsDisabledDenial } from "./web-tools";
import { agentToolNames, agentToolNamesFor } from "./subagent";

/** 决定工具组合所需的对话状态。 */
export interface ToolLoadoutConversation {
  id?: string;
  snapshot: { mode: InteractionMode; executionPlan: unknown };
  recipeExecution?: unknown;
  scheduledTaskConversation?: boolean;
  backgroundExecution?: boolean;
  recipeStageSideEffect?: RecipeStageSubmission["sideEffect"];
}

export interface ToolLoadoutOptions {
  scheduledTasks: boolean;
  browser: boolean;
  /** 批注工具可用：随浏览器工具一起提供。 */
  browserAnnotations?: boolean;
  /** 后台命令可用：主代理在非 Plan 模式获得 bash_output / bash_kill。 */
  background?: boolean;
  memoryEnabled: () => boolean;
  runningSummary?: (entry: ToolLoadoutConversation) => boolean;
  /** 网页搜索与抓取当前是否可用；开关、提供商和密钥都就绪才为 true。 */
  web?: () => { search: boolean; fetch: boolean };
  /** 运行视图是否开启:开启后主代理额外提供 update_todos,并要求先提交待办清单。 */
  runView?: () => boolean;
  /** 推荐操作是否开启:开启后主代理在非 Plan 模式获得 recommend_actions。 */
  recommendedActions?: () => boolean;
  /** 可视化演示是否开启:开启后主代理在对话模式下获得 show_visual。 */
  visualDemo?: () => boolean;
  /** 常驻 Agent 的会话：没有文件与命令工具，只有协调工具。 */
  resident?: { isResident(entry: ToolLoadoutConversation): boolean };
}

const residentTools = ["ask_user_question", ...residentToolNames];
const residentDenial = "常驻 Agent 不能读写文件或执行命令；请用 delegate_workspace_task 在工作区里创建后台任务";

const memoryUpdateDenial = "当前模式或执行环境不允许写入长期记忆（Plan、子代理、定时任务、后台执行和配方执行只能读取）";

const isAgentTool = (name: string) => (agentToolNames as readonly string[]).includes(name);
const isMemoryTool = (name: string) => (memoryToolNames as readonly string[]).includes(name);
const isWebTool = (name: string) => (webToolNames as readonly string[]).includes(name);

/**
 * 原生工具（不含 MCP）的注册、激活与执行授权。
 * 工具始终注册，模式、配方阶段和记忆开关只影响激活哪些以及执行前是否放行。
 */
export class ToolLoadout {
  constructor(private readonly options: ToolLoadoutOptions) {}

  /** 根会话注册的全部原生工具；defaultTools 只选择激活组合，不限制注册表。 */
  registered(): string[] {
    return [
      ...defaultToolNames,
      ...modeToolNames,
      ...(this.options.runningSummary ? [runningSummaryToolName] : []),
      ...agentToolNames,
      ...memoryToolNames,
      ...(this.options.web ? webToolNames : []),
      ...(this.options.scheduledTasks ? scheduledTaskToolNames : []),
      ...this.browserNames(),
      ...(this.options.background ? backgroundShellToolNames : []),
      ...(this.options.resident ? residentToolNames : []),
    ];
  }

  /** 浏览器工具：REPL 随浏览器可用，批注工具另有开关。 */
  private browserNames(): string[] {
    return this.options.browser ? [...browserToolNames, ...(this.options.browserAnnotations ? browserAnnotationToolNames : [])] : [];
  }

  isResident(entry: ToolLoadoutConversation): boolean {
    return this.options.resident?.isResident(entry) === true;
  }

  /** 定时任务和配方执行没有人盯着界面,不要求待办清单。 */
  private runViewFor(entry?: ToolLoadoutConversation): boolean {
    return this.options.runView?.() === true && !(entry?.scheduledTaskConversation || entry?.backgroundExecution || entry?.recipeExecution);
  }

  /** 推荐操作只给有人看着的主代理对话；定时任务和配方执行没有人点按钮。 */
  private recommendedActionsFor(mode: InteractionMode, entry?: ToolLoadoutConversation): boolean {
    return this.options.recommendedActions?.() === true && mode !== "plan" && !(entry?.scheduledTaskConversation || entry?.backgroundExecution || entry?.recipeExecution);
  }

  /** 内联可视化演示在桌面端主对话的 agent / plan / goal 模式都可用。 */
  private visualDemoFor(entry?: ToolLoadoutConversation): boolean {
    return this.options.visualDemo?.() === true && !(entry?.scheduledTaskConversation || entry?.backgroundExecution || entry?.recipeExecution);
  }

  /** 模式决定的原生工具；传入对话时附带它可用的记忆工具。 */
  native(mode: InteractionMode, plan: boolean, entry?: ToolLoadoutConversation): string[] {
    if (entry && this.isResident(entry)) return [...residentTools, ...this.summaryTools(entry)];
    const scheduled = this.options.scheduledTasks ? (mode === "plan" ? ["list_scheduled_tasks"] : scheduledTaskToolNames) : [];
    const tools = [...defaultToolPolicy.availableTools(mode, plan, this.runViewFor(entry)), ...scheduled];
    if (this.recommendedActionsFor(mode, entry)) tools.push(recommendedActionsToolName);
    if (this.visualDemoFor(entry)) tools.push(visualToolName);
    if (entry) tools.push(...this.memory(entry), ...this.web(), ...this.summaryTools(entry));
    if (this.options.background && mode !== "plan") tools.push(...backgroundShellToolNames);
    return tools;
  }

  /** 对话自身的原生工具加浏览器工具，不考虑配方阶段。 */
  private conversation(entry: ToolLoadoutConversation): string[] {
    const tools = this.native(entry.snapshot.mode, entry.snapshot.executionPlan !== null, entry);
    if (this.options.browser && entry.snapshot.mode !== "plan") tools.push(...this.browserNames());
    return tools;
  }

  /**
   * 根会话当前应激活的原生工具：配方阶段不提供子任务和浏览器，只读阶段只留查阅工具。
   * MCP 桥也用它做激活计算和执行前的原生工具闸门，两边必须一致。
   */
  active(entry: ToolLoadoutConversation): string[] {
    if (this.isResident(entry)) return [...residentTools, ...this.summaryTools(entry)];
    if (entry.recipeStageSideEffect === "read_only") return this.readOnlyStage(entry);
    if (entry.recipeStageSideEffect) {
      return this.native(entry.snapshot.mode, entry.snapshot.executionPlan !== null, entry).filter(name => !isAgentTool(name));
    }
    return this.conversation(entry);
  }

  readOnlyStage(entry: ToolLoadoutConversation): string[] {
    return ["read", "bash", "ask_user_question", ...this.memory(entry), ...this.web(), ...this.summaryTools(entry)];
  }

  private summaryTools(entry: ToolLoadoutConversation): string[] {
    return this.options.runningSummary?.(entry) ? [runningSummaryToolName] : [];
  }

  /** 子代理的原生工具：按类型取 agent 工具，记忆只读，浏览器只给 general。 */
  child(kind: SubagentKind, runningSummary = false): string[] {
    return [
      ...agentToolNamesFor(kind),
      ...(runningSummary ? [runningSummaryToolName] : []),
      ...(this.options.memoryEnabled() ? [memoryReadToolName] : []),
      ...this.web(),
      ...(kind === "general" ? this.browserNames() : []),
    ];
  }

  /** 网页工具只读：Plan、子代理、配方只读阶段都可用，按能力是否就绪激活。 */
  web(): string[] {
    const ready = this.options.web?.();
    if (!ready) return [];
    return [...(ready.search ? [webSearchToolName] : []), ...(ready.fetch ? [webFetchToolName] : [])];
  }

  /**
   * 按权限矩阵决定激活哪些记忆工具：主代理的 Agent / Goal 模式读写都提供，
   * Plan、子代理、定时任务和配方执行只提供 memory_read。
   */
  memory(entry: ToolLoadoutConversation): string[] {
    if (!this.options.memoryEnabled()) return [];
    return this.canUpdateMemory(entry) ? [...memoryToolNames] : [memoryReadToolName];
  }

  /** 只有主代理在非 Plan 且非后台执行的环境里可以写入长期记忆。 */
  canUpdateMemory(entry: ToolLoadoutConversation): boolean {
    if (!this.options.memoryEnabled()) return false;
    return !(entry.snapshot.mode === "plan" || entry.recipeExecution || entry.scheduledTaskConversation || entry.backgroundExecution);
  }

  /** 根会话执行工具前的最后一道闸。 */
  authorize(call: ToolPolicyCall, entry: ToolLoadoutConversation): ToolAuthorizationResult {
    if (call.toolName === runningSummaryToolName) {
      return this.options.runningSummary?.(entry) ? { allowed: true } : { allowed: false, reason: runningSummaryUnavailableReason };
    }
    if (this.isResident(entry)) return residentTools.includes(call.toolName) ? { allowed: true } : { allowed: false, reason: residentDenial };
    if ((residentToolNames as readonly string[]).includes(call.toolName)) return { allowed: false, reason: "这个工具只属于常驻 Agent" };
    if (call.toolName === recommendedActionsToolName && !this.recommendedActionsFor(entry.snapshot.mode, entry)) {
      return { allowed: false, reason: "推荐操作当前不可用" };
    }
    if (call.toolName === visualToolName && !this.visualDemoFor(entry)) {
      return { allowed: false, reason: "可视化视图当前不可用" };
    }
    if (isMemoryTool(call.toolName) && !this.options.memoryEnabled()) return { allowed: false, reason: memoryDisabledDenial };
    if (entry.recipeStageSideEffect && isAgentTool(call.toolName)) return { allowed: false, reason: recipeStageSubagentDenial };
    if (call.toolName === memoryUpdateToolName && !this.canUpdateMemory(entry)) return { allowed: false, reason: memoryUpdateDenial };
    if (isWebTool(call.toolName)) return this.web().includes(call.toolName) ? { allowed: true } : { allowed: false, reason: webToolsDisabledDenial };
    if (entry.recipeStageSideEffect === "read_only") return defaultToolPolicy.authorizeCall({ ...call, mode: "plan" });
    if (isMcpTool(call.toolName)) return { allowed: true };
    if (this.options.scheduledTasks && call.toolName === "list_scheduled_tasks") return { allowed: true };
    return defaultToolPolicy.authorizeCall(call);
  }
}

import { AgentRuntime, parseInputPredictionInput, parseThinkingSummaryInput, type RuntimeEvent } from "@vela/agent";
import {
  IpcChannel,
  agentControlActions,
  customModelApis,
  parseCostConversion,
  parseCustomReasoningEfforts,
  type AgentControlAction,
  type AgentStreamEvent,
  type AppState,
  type AskUserQuestionEvent,
  type AuthMethodType,
  type BranchConversationOptions,
  type CustomModelApi,
  type CustomModelInput,
  type ImageAttachment,
  type InteractionMode,
  isAgentBusy,
  isAgentToolName,
  isInteractionMode,
  isRunningSummaryMode,
  isRuntimeInstructionMode,
  isUiPreference,
  isMarketplaceId,
  type ModelAuthEvent,
  type PlanExecutionContextStrategy,
  type PromptInput,
} from "@vela/shared";
import { BrowserWindow, ipcMain, shell } from "electron";
import { parseAgentSettings, parseId, parseThinkingLevel } from "./agent-settings";
import { StateThrottle } from "./state-throttle";
import { StreamCoalescer } from "./stream-coalescer";

const maxPromptLength = 100_000;
const maxImageCount = 10;
const maxImageBytes = 10 * 1024 * 1024;
const maxImageBase64Length = 4 * Math.ceil(maxImageBytes / 3);
const mutatingToolNames = new Set(["bash", "edit", "write", "browser_repl"]);

function toolMutatedWorkspace(toolName: string, mutated: boolean | undefined): boolean {
  if (mutatingToolNames.has(toolName)) return true;
  if (toolName.startsWith("mcp__")) return mutated === true;
  return isAgentToolName(toolName) && mutated === true;
}

export interface SessionHostHooks {
  /** bash、edit、write，或改动了工作区的 task 结束后调用，用于刷新 Git 状态。 */
  onAgentMutation?: () => void;
  /** 新建对话时应使用的工作区目录。 */
  currentCwd: () => string;
  /** 当前明确选择的工作区；null 表示未选择，执行目录仍可有效。 */
  currentWorkspace?: () => string | null;
  /** 不在对话列表里显示的后台对话（常驻 Agent 的持久会话）。 */
  hiddenConversation?: (id: string) => boolean;
  /** 对话被收起后清理它的会话 worktree(仅限没有任何改动的)。 */
  onArchived?: (id: string) => Promise<void>;
  /** 对话取消归档前确保它的会话 worktree 在位。 */
  beforeUnarchive?: (id: string) => Promise<void>;
}

export class SessionHost {
  /** 已经触发过 Git 刷新的子代理 id，避免状态事件重复刷新。 */
  private readonly mutatedAgents = new Set<string>();
  /** 合并子代理连续的 text/thinking delta，减少 IPC 条数。 */
  private readonly coalescer = new StreamCoalescer((event) => this.sendToWindows(event));
  /** 工具事件与子代理用量触发的状态广播做尾部节流，状态/错误变化仍立即广播。 */
  private readonly stateThrottle = new StateThrottle(() => this.broadcast({ type: "state", state: this.currentState() }));

  /** Runtime 的生命周期归 RuntimeHost；这里只持有自己的订阅，dispose 时取消。 */
  private readonly unsubscribers: (() => void)[];
  private disposed = false;

  constructor(
    private readonly runtime: AgentRuntime,
    private readonly hooks: SessionHostHooks,
  ) {
    this.unsubscribers = [
      this.runtime.subscribe((event) => {
        this.onRuntimeEvent(event);
      }),
      this.runtime.subscribeAuth((event) => {
        this.onModelEvent(event);
      }),
      this.runtime.subscribeQuestions((event) => {
        this.broadcastQuestion(event);
      }),
    ];
  }

  register(): void {
    ipcMain.handle(IpcChannel.getState, (_event, rawId: unknown) => this.currentState(parseOptionalConversationId(rawId)));
    ipcMain.handle(IpcChannel.prompt, async (_event, raw: unknown) => {
      let conversationId = this.runtime.activeConversationId;
      try {
        const input = parsePromptInput(raw);
        if (input.conversationId) conversationId = input.conversationId;
        if (!conversationId) throw new Error("还没有可用的对话");
        await this.runtime.prompt(conversationId, input.text, input.images, input.deliverAs);
      } catch (error) {
        const message = error instanceof Error ? error.message : "发送失败";
        this.broadcast({ type: "error", conversationId: conversationId ?? "", message });
      }
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.abort, async (_event, rawId: unknown) => {
      await this.runtime.abort(parseOptionalConversationId(rawId));
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.sessionSetMode, async (_event, rawMode: unknown, rawId: unknown) => {
      const conversationId = resolveConversationId(this.runtime.activeConversationId, rawId);
      try {
        await this.runtime.setMode(conversationId, parseInteractionMode(rawMode));
      } catch (error) {
        const message = error instanceof Error ? error.message : "无法切换模式";
        this.broadcast({ type: "error", conversationId, message });
      }
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.sessionExecutePlan, async (_event, rawId: unknown, rawStrategy: unknown) => {
      const conversationId = resolveConversationId(this.runtime.activeConversationId, rawId);
      try {
        await this.runtime.executePlan(conversationId, parsePlanExecutionStrategy(rawStrategy));
      } catch (error) {
        const message = error instanceof Error ? error.message : "无法执行计划";
        this.broadcast({ type: "error", conversationId, message });
      }
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.sessionResumeGoal, async (_event, rawId: unknown) => {
      const conversationId = resolveConversationId(this.runtime.activeConversationId, rawId);
      try {
        await this.runtime.resumeGoal(conversationId);
      } catch (error) {
        const message = error instanceof Error ? error.message : "无法继续目标";
        this.broadcast({ type: "error", conversationId, message });
      }
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.sessionCompact, async (_event, rawId: unknown, rawInstructions: unknown) => {
      const conversationId = resolveConversationId(this.runtime.activeConversationId, rawId);
      try {
        const instructions = typeof rawInstructions === "string" ? rawInstructions.slice(0, 2000) : undefined;
        await this.runtime.compactConversation(conversationId, instructions);
        return { error: null };
      } catch (error) {
        return { error: error instanceof Error ? error.message : "无法压缩上下文" };
      }
    });
    ipcMain.handle(IpcChannel.sessionRemoveInstruction, async (_event, rawInstruction: unknown, rawId: unknown) => {
      const conversationId = resolveConversationId(this.runtime.activeConversationId, rawId);
      try {
        await this.runtime.removeInstruction(conversationId, parseId(rawInstruction, "指令"));
      } catch (error) {
        const message = error instanceof Error ? error.message : "无法撤销指令";
        this.broadcast({ type: "error", conversationId, message });
      }
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.sessionPromoteInstruction, async (_event, rawInstruction: unknown, rawId: unknown) => {
      const conversationId = resolveConversationId(this.runtime.activeConversationId, rawId);
      try {
        await this.runtime.promoteInstruction(conversationId, parseId(rawInstruction, "指令"));
      } catch (error) {
        const message = error instanceof Error ? error.message : "无法立即发送";
        this.broadcast({ type: "error", conversationId, message });
      }
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.sessionCreate, async (_event, rawCwd: unknown, rawOptions: unknown) => {
      if (rawOptions !== undefined && (!rawOptions || typeof rawOptions !== "object" ||
        ("activate" in rawOptions && typeof rawOptions.activate !== "boolean"))) throw new Error("新建对话参数不正确");
      const activate = (rawOptions as { activate?: boolean } | undefined)?.activate !== false;
      let cwd = this.hooks.currentCwd();
      if (rawCwd !== undefined) {
        if (typeof rawCwd !== "string" ||
          !this.runtime.listConversations().some(conversation => (conversation.cwd === rawCwd || conversation.worktree?.repository === rawCwd) && conversation.hasWorkspace !== false)) {
          throw new Error("工作区不存在");
        }
        cwd = rawCwd;
      }
      const hasWorkspace = rawCwd !== undefined || !this.hooks.currentWorkspace || this.hooks.currentWorkspace() !== null;
      const snapshot = await this.runtime.createConversation(cwd, { hasWorkspace, activate });
      if (!activate && !snapshot.id) throw new Error(snapshot.error || "新建对话失败");
      return this.currentState(activate ? undefined : snapshot.id ?? undefined);
    });
    const panelOwners = new WeakSet<Electron.WebContents>();
    ipcMain.handle(IpcChannel.sessionPanels, (event, rawIds: unknown) => {
      if (!Array.isArray(rawIds)) throw new Error("Invalid chat panels");
      const ids = rawIds.map(id => parseConversationId(id, "对话"));
      const owner = event.sender;
      if (!panelOwners.has(owner)) {
        panelOwners.add(owner);
        const release = () => { void this.runtime.setPanelConversations(owner, []); };
        owner.on("did-navigate", release);
        owner.on("render-process-gone", release);
        owner.once("destroyed", release);
      }
      return this.runtime.setPanelConversations(owner, ids);
    });
    ipcMain.handle(IpcChannel.sessionSwitch, async (_event, rawId: unknown) => {
      await this.runtime.switchConversation(parseConversationId(rawId, "对话"));
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.sessionRename, async (_event, rawId: unknown, rawTitle: unknown) => {
      await this.runtime.renameConversation(parseConversationId(rawId, "对话"), rawTitle);
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.sessionArchive, async (_event, rawId: unknown) => {
      const id = parseConversationId(rawId, "对话");
      await this.runtime.archiveConversation(id);
      await this.hooks.onArchived?.(id).catch(() => undefined);
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.sessionUnarchive, async (_event, rawId: unknown) => {
      const id = parseConversationId(rawId, "对话");
      await this.hooks.beforeUnarchive?.(id);
      await this.runtime.unarchiveConversation(id);
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.sessionBranch, async (_event, rawId: unknown, rawTurn: unknown, rawOptions: unknown) => {
      const options = parseBranchOptions(rawOptions);
      await this.runtime.branchConversation(parseConversationId(rawId, "对话"), parseTurnIndex(rawTurn), options);
      if (options.restoreFiles) this.hooks.onAgentMutation?.();
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.sessionCheckpoints, (_event, rawId: unknown) => this.runtime.getCheckpoints(parseConversationId(rawId, "对话")));
    ipcMain.handle(IpcChannel.checkpointStorage, () => this.runtime.getCheckpointStorage());
    ipcMain.handle(IpcChannel.checkpointStorageClean, () => this.runtime.cleanCheckpointStorage());
    ipcMain.handle(IpcChannel.checkpointStorageDelete, () => this.runtime.deleteCheckpointStorage());
    ipcMain.handle(IpcChannel.checkpointSettingsGet, () => this.runtime.getCheckpointSettings());
    ipcMain.handle(IpcChannel.checkpointSettingsSet, (_event, raw: unknown) => this.runtime.setCheckpointSettings(raw));
    ipcMain.handle(IpcChannel.sessionDeleteCheckpoints, (_event, rawId: unknown, rawTurn: unknown) =>
      this.runtime.deleteCheckpoints(parseConversationId(rawId, "对话"), parseTurnIndex(rawTurn)));
    ipcMain.handle(IpcChannel.sessionRestoreCheckpoint, async (_event, rawId: unknown, rawTurn: unknown) => {
      const id = parseConversationId(rawId, "对话");
      // -1 回到对话开始之前。
      await this.runtime.restoreCheckpoint(id, rawTurn === -1 ? -1 : parseTurnIndex(rawTurn));
      this.hooks.onAgentMutation?.();
      return { state: this.currentState(), messages: this.runtime.getMessages(id, { includeDelegatedEdits: true }) };
    });
    ipcMain.handle(IpcChannel.sessionRewind, async (_event, rawId: unknown, rawTurn: unknown) => {
      const id = parseConversationId(rawId, "对话");
      await this.runtime.rewindConversation(id, parseTurnIndex(rawTurn));
      this.hooks.onAgentMutation?.();
      return { state: this.currentState(), messages: this.runtime.getMessages(id, { includeDelegatedEdits: true }) };
    });
    ipcMain.handle(IpcChannel.sessionTrace, (_event, rawId: unknown) => this.runtime.getTrace(parseConversationId(rawId, "对话")));
    ipcMain.handle(IpcChannel.sessionUsage, (_event, rawId: unknown) => this.runtime.getTraceUsage(parseConversationId(rawId, "对话")));
    ipcMain.handle(IpcChannel.sessionToolCallRecord, (_event, rawConversation: unknown, rawCall: unknown, rawAgent?: unknown, rawEntry?: unknown) =>
      this.runtime.getToolCallRecord(parseConversationId(rawConversation, "对话"), parseId(rawCall, "工具调用"),
        rawAgent == null ? undefined : parseId(rawAgent, "Agent"), rawEntry == null ? undefined : parseId(rawEntry, "消息条目")));
    ipcMain.handle(IpcChannel.sessionTraceDetails, (_event, rawId: unknown, rawNode: unknown) => this.runtime.getTraceDetails(parseConversationId(rawId, "对话"), parseId(rawNode, "轨迹节点")));
    ipcMain.handle(IpcChannel.sessionMessages, (_event, rawId: unknown) => {
      return this.runtime.getMessages(parseConversationId(rawId, "对话"), { includeDelegatedEdits: true });
    });
    ipcMain.handle(IpcChannel.sessionSummarizeThinking, (_event, raw: unknown) => {
      return this.runtime.summarizeThinking(parseThinkingSummaryInput(raw));
    });
    ipcMain.handle(IpcChannel.sessionPredictInput, (_event, raw: unknown) => {
      return this.runtime.predictInput(parseInputPredictionInput(raw));
    });
    ipcMain.handle(IpcChannel.sideChatSend, (event, raw: unknown) => {
      const sender = event.sender;
      // 增量只发回发起请求的窗口；窗口关闭后停止推送，请求自然结束。
      return this.runtime.sideChat(raw, (update) => {
        if (!sender.isDestroyed()) sender.send(IpcChannel.sideChatEvent, update);
      });
    });
    ipcMain.handle(IpcChannel.sideChatCancel, (_event, requestId: unknown) => this.runtime.cancelSideChat(requestId));
    ipcMain.handle(IpcChannel.sessionHandoffDraft, (_event, raw: unknown) => this.runtime.generateHandoffPack(raw));
    ipcMain.handle(IpcChannel.sessionHandoffCancel, (_event, requestId: unknown) => this.runtime.cancelHandoff(requestId));
    ipcMain.handle(IpcChannel.sessionMemoryDistill, (_event, raw: unknown) => this.runtime.distillProjectMemory(raw));
    ipcMain.handle(IpcChannel.sessionMemoryDistillCancel, (_event, requestId: unknown) => this.runtime.cancelMemoryDistill(requestId));
    ipcMain.handle(IpcChannel.sessionAgentControl, (_event, rawConversation: unknown, rawAgent: unknown, rawAction: unknown) => {
      if (typeof rawAction !== "string" || !(agentControlActions as readonly string[]).includes(rawAction)) {
        throw new Error("不支持这个子代理操作");
      }
      this.runtime.controlAgent(
        parseConversationId(rawConversation, "对话"),
        parseId(rawAgent, "Agent"),
        rawAction as AgentControlAction,
      );
    });
    ipcMain.handle(IpcChannel.sessionAgentSend, (_event, rawConversation: unknown, rawAgent: unknown, rawText: unknown) => {
      const text = typeof rawText === "string" ? rawText.trim() : "";
      if (!text) throw new Error("消息不能为空");
      if (text.length > maxPromptLength) throw new Error("消息过长");
      this.runtime.sendAgentMessage(
        parseConversationId(rawConversation, "对话"),
        parseId(rawAgent, "Agent"),
        text,
      );
    });
    ipcMain.handle(IpcChannel.sessionBackgroundShellOutput, (_event, rawConversation: unknown, rawShell: unknown) =>
      this.runtime.getBackgroundShellOutput(parseConversationId(rawConversation, "对话"), parseId(rawShell, "后台任务")));
    ipcMain.handle(IpcChannel.sessionBackgroundShellKill, (_event, rawConversation: unknown, rawShell: unknown) =>
      this.runtime.killBackgroundShell(parseConversationId(rawConversation, "对话"), parseId(rawShell, "后台任务")));
    ipcMain.handle(IpcChannel.sessionBackgroundShellClear, (_event, rawConversation: unknown) =>
      this.runtime.clearFinishedBackgroundShells(parseConversationId(rawConversation, "对话")));
    ipcMain.handle(IpcChannel.sessionAgentMessages, (_event, rawConversation: unknown, rawAgent: unknown, scope: unknown) => {
      return this.runtime.getAgentMessages(
        parseConversationId(rawConversation, "对话"),
        parseId(rawAgent, "Agent"),
        scope === "owned" ? scope : undefined,
      );
    });
    ipcMain.handle(IpcChannel.getCatalog, () => this.runtime.getCatalog());
    ipcMain.handle(IpcChannel.refreshCatalog, () => this.runtime.refreshCatalog());
    ipcMain.handle(IpcChannel.subagentCodexSpeedTiers, () => this.runtime.getSubagentCodexSpeedTiers());
    ipcMain.handle(IpcChannel.codexSpeedTiers, (_event, provider: unknown, model: unknown) =>
      this.runtime.getCodexSpeedTiers(parseId(provider, "提供方"), parseId(model, "模型")));
    ipcMain.handle(IpcChannel.setCodexSpeed, async (_event, provider: unknown, model: unknown, speed: unknown, rawConversation: unknown) => {
      const conversationId = parseOptionalConversationId(rawConversation);
      await this.runtime.setCodexSpeed(parseId(provider, "提供方"), parseId(model, "模型"), speed, conversationId);
      return this.currentState(conversationId);
    });
    ipcMain.handle(IpcChannel.setSubagentCodexSpeed, async (_event, speed: unknown, rawConversation: unknown) => {
      const conversationId = parseConversationId(rawConversation, "对话");
      await this.runtime.setSubagentCodexSpeed(speed, conversationId);
      return this.currentState(conversationId);
    });
    ipcMain.handle(IpcChannel.usageLimits, (_event, provider: unknown) => this.runtime.getUsageLimits(parseId(provider, "提供方")));
    ipcMain.handle(IpcChannel.selectModel, async (_event, provider: unknown, id: unknown, rawConversation: unknown) => {
      const conversationId = parseOptionalConversationId(rawConversation);
      await this.runtime.selectModel(parseId(provider, "提供方"), parseId(id, "模型"), conversationId);
      return this.currentState(conversationId);
    });
    ipcMain.handle(IpcChannel.setThinkingLevel, async (_event, level: unknown, rawConversation: unknown) => {
      const conversationId = parseOptionalConversationId(rawConversation);
      await this.runtime.setThinkingLevel(parseThinkingLevel(level), conversationId);
      return this.currentState(conversationId);
    });
    ipcMain.handle(IpcChannel.addModel, async (_event, raw: unknown) => {
      await this.runtime.addModel(parseCustomModel(raw));
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.addProviderAccount, (_event, id: unknown) => this.runtime.addProviderAccount(parseId(id, "提供方")));
    ipcMain.handle(IpcChannel.setProviderNote, async (_event, id: unknown, note: unknown) => {
      if (typeof note !== "string") throw new Error("供应商备注不正确");
      await this.runtime.setProviderNote(parseId(id, "提供方"), note);
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.setProviderCatalogMode, async (_event, id: unknown, mode: unknown) => {
      if (mode !== "latest" && mode !== "merged") throw new Error("模型设置不正确");
      await this.runtime.setProviderCatalogMode(parseId(id, "提供方"), mode);
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.removeProviderAccount, async (_event, id: unknown) => {
      await this.runtime.removeProviderAccount(parseId(id, "提供方"));
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.registerModel, async (_event, raw: unknown) => {
      await this.runtime.registerModel(parseCustomModel(raw));
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.getAgentSettings, () => this.runtime.getAgentSettings());
    ipcMain.handle(IpcChannel.saveAgentSettings, async (_event, raw: unknown) => {
      return this.runtime.saveAgentSettings(parseAgentSettings(raw));
    });
    ipcMain.handle(IpcChannel.saveCustomSubagents, (_event, profiles: unknown, previous?: unknown) =>
      this.runtime.saveCustomSubagents(profiles, previous));
    ipcMain.handle(IpcChannel.getIntelligentUi, () => this.runtime.getIntelligentUiSettings());
    ipcMain.handle(IpcChannel.getRunningSummaryMode, () => this.runtime.getRunningSummaryMode());
    ipcMain.handle(IpcChannel.setRunningSummaryMode, (_event, raw: unknown) => {
      if (!isRunningSummaryMode(raw)) throw new Error("GPT 实时分组模式无效");
      const mode = this.runtime.setRunningSummaryMode(raw);
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(IpcChannel.runningSummaryModeChanged, mode);
      }
      return mode;
    });
    ipcMain.handle(IpcChannel.setIntelligentUi, (_event, raw: unknown) => {
      if (!isUiPreference(raw)) throw new Error("Intelligent UI 偏好不正确");
      return this.runtime.setIntelligentUiPreference(raw);
    });
    ipcMain.handle(IpcChannel.setIntelligentUiMicroApps, (_event, raw: unknown) => {
      if (typeof raw !== "boolean") throw new Error("Intelligent UI 微应用设置不正确");
      return this.runtime.setIntelligentUiMicroApps(raw);
    });
    ipcMain.handle(IpcChannel.setRunView, (_event, raw: unknown) => {
      if (typeof raw !== "boolean") throw new Error("运行视图设置不正确");
      this.runtime.setRunView(raw);
    });
    ipcMain.handle(IpcChannel.setRecommendedActions, (_event, raw: unknown) => {
      if (typeof raw !== "boolean") throw new Error("推荐操作设置不正确");
      this.runtime.setRecommendedActions(raw);
    });
    ipcMain.handle(IpcChannel.getContextLimit, () => this.runtime.getContextLimit());
    ipcMain.handle(IpcChannel.setContextLimit, (_event, raw: unknown) => this.runtime.setContextLimit(raw));
    ipcMain.handle(IpcChannel.getConversationContextLimit, (_event, id: unknown) => this.runtime.getConversationContextLimit(id));
    ipcMain.handle(IpcChannel.setConversationContextLimit, (_event, id: unknown, raw: unknown) => this.runtime.setConversationContextLimit(id, raw));
    ipcMain.handle(IpcChannel.getTaskBudget, () => this.runtime.getTaskBudgetSettings());
    ipcMain.handle(IpcChannel.setTaskBudget, (_event, raw: unknown) => this.runtime.setTaskBudgetSettings(raw));
    ipcMain.handle(IpcChannel.getConversationTaskBudget, (_event, id: unknown) => this.runtime.getConversationTaskBudget(id));
    ipcMain.handle(IpcChannel.setConversationTaskBudget, (_event, id: unknown, raw: unknown) => this.runtime.setConversationTaskBudget(id, raw));
    ipcMain.handle(IpcChannel.getModelPrices, () => this.runtime.getModelPrices());
    ipcMain.handle(IpcChannel.setModelPrices, (_event, raw: unknown) => this.runtime.setModelPrices(raw));
    ipcMain.handle(IpcChannel.estimateTaskCost, (_event, id: unknown, conversion: unknown) =>
      this.runtime.estimateTaskCost(id, parseCostConversion(conversion)));
    ipcMain.handle(IpcChannel.listSkills, () => this.runtime.listSkills(this.hooks.currentCwd()));
    ipcMain.handle(IpcChannel.listCustomCommands, (_event, rawConversationId?: unknown) => {
      const conversationId = rawConversationId == null ? undefined : parseId(rawConversationId, "对话");
      const hasFallbackWorkspace = !this.hooks.currentWorkspace || this.hooks.currentWorkspace() !== null;
      return this.runtime.listCustomCommandsForConversation(conversationId, this.hooks.currentCwd(), hasFallbackWorkspace);
    });
    ipcMain.handle(IpcChannel.scanExternalSkills, () => this.runtime.scanExternalSkills(this.hooks.currentCwd()));
    ipcMain.handle(IpcChannel.migrateSkills, (_event, raw: unknown) => {
      return this.runtime.migrateSkills(this.hooks.currentCwd(), parseSkillIds(raw));
    });
    ipcMain.handle(IpcChannel.setSkillEnabled, (_event, rawName: unknown, rawEnabled: unknown) => {
      if (typeof rawEnabled !== "boolean") throw new Error("Skill 不正确");
      return this.runtime.setSkillEnabled(this.hooks.currentCwd(), parseSkillName(rawName), rawEnabled);
    });
    ipcMain.handle(IpcChannel.deleteSkill, (_event, rawName: unknown, rawLocation: unknown) => {
      return this.runtime.deleteSkill(this.hooks.currentCwd(), parseSkillName(rawName), parseSkillLocation(rawLocation));
    });
    ipcMain.handle(IpcChannel.installMarketplaceSkill, (_event, rawId: unknown) => {
      // 目录由云端提供，新上架的 Skill 不在内置目录里；这里只校验 id 的格式，存在与否由安装时的签名 manifest 决定。
      if (!isMarketplaceId(rawId)) throw new Error("Skill 不正确");
      return this.runtime.installMarketplaceSkill(this.hooks.currentCwd(), rawId);
    });
    ipcMain.handle(IpcChannel.loadMarketplace, () => this.runtime.loadMarketplace());
    ipcMain.handle(IpcChannel.openSkillsDir, async () => {
      const error = await shell.openPath(this.runtime.skillsDirectory());
      if (error) throw new Error(error);
    });
    ipcMain.handle(IpcChannel.removeModel, async (_event, provider: unknown, id: unknown) => {
      await this.runtime.removeModel(parseId(provider, "提供方"), parseId(id, "模型"));
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.logout, async (_event, providerId: unknown) => {
      await this.runtime.logout(parseId(providerId, "提供方"));
      return this.currentState();
    });
    ipcMain.handle(IpcChannel.login, async (_event, providerId: unknown, type: unknown) => {
      openedLoginUrls.clear();
      const cancelled = (await this.runtime.login(parseId(providerId, "提供方"), parseAuthType(type))) === "cancelled";
      return { state: this.currentState(), cancelled };
    });
    ipcMain.handle(IpcChannel.replyLogin, (_event, promptId: unknown, value: unknown) => {
      this.runtime.replyLogin(parseId(promptId, "登录步骤"), parseLoginReply(value));
    });
    ipcMain.handle(IpcChannel.cancelLogin, () => {
      this.runtime.cancelLogin();
    });
    ipcMain.handle(IpcChannel.questionReply, (_event, rawId: unknown, rawAnswer: unknown) => {
      this.runtime.replyQuestion(parseId(rawId, "问题"), parseQuestionAnswer(rawAnswer));
    });
  }

  /** 只释放自身的订阅、节流和事件传输；Runtime 由创建它的 RuntimeHost 关闭。幂等。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    this.stateThrottle.cancel();
    this.coalescer.flush();
  }

  currentState(conversationId?: string): AppState {
    const activeId = conversationId ?? this.runtime.activeConversationId;
    return {
      session: this.runtime.getSnapshot(conversationId),
      context: this.runtime.getUsage(activeId),
      conversations: this.hooks.hiddenConversation
        ? this.runtime.listConversations().filter(conversation => !this.hooks.hiddenConversation!(conversation.id))
        : this.runtime.listConversations(),
      activeConversationId: activeId,
      agents: this.runtime.getAgents(activeId),
      backgroundShells: this.runtime.getBackgroundShells(activeId),
    };
  }

  private onRuntimeEvent(event: RuntimeEvent): void {
    // 这些事件只供主进程协调使用，不广播给渲染层。
    if (event.type === "prompt_end" || event.type === "prompt_idle" || event.type === "task_budget") return;
    // 工具调用计数由 Runtime 在真实开始执行时记录，这里只负责转发。

    if (event.type === "status") {
      this.stateThrottle.now();
      return;
    }

    this.broadcast(event);
    if (event.type === "async_compaction" || (event.type === "trace" && event.agentRequests?.length)) {
      this.stateThrottle.request();
      return;
    }
    if (event.type === "agents") {
      // 子代理改完工作区后刷新 Git；同一个代理只触发一次。
      for (const agent of event.agents) {
        if (agent.kind === "root" || !agent.mutated || isAgentBusy(agent.status)) continue;
        if (this.mutatedAgents.has(agent.id)) continue;
        this.mutatedAgents.add(agent.id);
        this.hooks.onAgentMutation?.();
      }
      return;
    }
    if (event.type === "tool_start" || event.type === "tool_end" || event.type === "error") {
      if (event.type === "tool_end" && toolMutatedWorkspace(event.toolName, event.activity.mutated)) {
        this.hooks.onAgentMutation?.();
      }
      if (event.type === "error") this.stateThrottle.now();
      else this.stateThrottle.request();
    }
  }

  private onModelEvent(event: ModelAuthEvent): void {
    if (event.type === "notice") {
      const url = event.notice.type === "auth_url"
        ? event.notice.url
        : event.notice.type === "device_code"
          ? event.notice.verificationUri
          : null;
      if (url) openLoginUrl(url);
    }
    this.broadcastModel(event);
  }

  private broadcastModel(event: ModelAuthEvent): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
      win.webContents.send(IpcChannel.modelEvent, event);
    }
  }

  private broadcastQuestion(event: AskUserQuestionEvent): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
      win.webContents.send(IpcChannel.questionEvent, event);
    }
  }

  private broadcast(event: AgentStreamEvent): void {
    this.coalescer.push(event);
  }

  private sendToWindows(event: AgentStreamEvent): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || win.webContents.isDestroyed()) continue;
      win.webContents.send(IpcChannel.event, event);
    }
  }
}

const openedLoginUrls = new Set<string>();

function openLoginUrl(url: string): void {
  if (openedLoginUrls.has(url)) return;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return;
    openedLoginUrls.add(parsed.toString());
    void shell.openExternal(parsed.toString());
  } catch {
    // 登录提示里的地址不合法时，留给界面上的链接。
  }
}


function parseConversationId(value: unknown, label: string): string {
  const text = parseId(value, label);
  if (!/^[0-9a-f-]{8,64}$/i.test(text)) throw new Error(`${label}不正确`);
  return text;
}

function parseOptionalConversationId(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  return parseConversationId(value, "对话");
}

function resolveConversationId(activeId: string | null, rawId: unknown): string {
  if (rawId === null || rawId === undefined) {
    if (!activeId) throw new Error("还没有可用的对话");
    return activeId;
  }
  return parseConversationId(rawId, "对话");
}

function parseInteractionMode(value: unknown): InteractionMode {
  if (typeof value !== "string" || !isInteractionMode(value)) throw new Error("不支持这个模式");
  return value;
}

function parsePlanExecutionStrategy(value: unknown): PlanExecutionContextStrategy {
  if (value === undefined || value === null || value === "") return "continue";
  if (value === "continue" || value === "fresh") return value;
  throw new Error("不支持的计划执行方式");
}




function parseSkillIds(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 200) throw new Error("请选择要迁移的 Skill");
  const ids: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") throw new Error("Skill 不正确");
    const id = item.trim();
    const match = /^(codex|claude):(user|project):(.+)$/.exec(id);
    const relativeDir = match?.[3];
    if (!match || !relativeDir || id.length > 400 || id.includes("\\") || id.includes("\0")) {
      throw new Error("Skill 不正确");
    }
    if (relativeDir.split("/").some((part) => part === "" || part === "." || part === "..")) {
      throw new Error("Skill 不正确");
    }
    ids.push(id);
  }
  return [...new Set(ids)];
}

function parseSkillName(value: unknown): string {
  if (typeof value !== "string") throw new Error("Skill 不正确");
  const name = value.trim();
  if (!name || name.length > 200 || /[\u0000-\u001f\u007f]/.test(name)) throw new Error("Skill 不正确");
  return name;
}

function parseSkillLocation(value: unknown): string {
  if (typeof value !== "string") throw new Error("Skill 不正确");
  const location = value.trim();
  if (!location || location.length > 4096 || !location.endsWith(".md") || location.includes("\0")) {
    throw new Error("Skill 不正确");
  }
  return location;
}

function parseAuthType(value: unknown): AuthMethodType {
  if (value === "api_key" || value === "oauth") return value;
  throw new Error("不支持这个登录方式");
}

function parseLoginReply(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw new Error("登录回复不正确");
  if (value.length > 8000) throw new Error("输入过长");
  return value;
}

function parseQuestionAnswer(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw new Error("回答不正确");
  const answer = value.trim();
  if (!answer || answer.length > 4000) throw new Error("回答不正确");
  return answer;
}

function parseBranchOptions(value: unknown): BranchConversationOptions {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("分支参数不正确");
  const { restoreFiles, latestPrompt } = value as Record<string, unknown>;
  if (restoreFiles !== undefined && typeof restoreFiles !== "boolean") throw new Error("分支参数不正确");
  if (latestPrompt !== undefined && typeof latestPrompt !== "boolean") throw new Error("分支参数不正确");
  return { restoreFiles: restoreFiles === true, ...(latestPrompt === true ? { latestPrompt: true } : {}) };
}

function parseTurnIndex(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100_000) {
    throw new Error("回复位置不正确");
  }
  return value;
}

function parseCustomModel(raw: unknown): CustomModelInput {
  if (!raw || typeof raw !== "object") throw new Error("模型参数不正确");
  const record = raw as Record<string, unknown>;
  const api = record.api;
  if (typeof api !== "string" || !(customModelApis as readonly string[]).includes(api)) {
    throw new Error("不支持这个接口类型");
  }
  return {
    providerId: requiredText(record.providerId, "提供方"),
    providerName: optionalText(record.providerName),
    baseUrl: requiredText(record.baseUrl, "接口地址"),
    api: api as CustomModelApi,
    apiKey: optionalText(record.apiKey),
    modelId: requiredText(record.modelId, "模型 ID"),
    modelName: optionalText(record.modelName),
    reasoning: record.reasoning === true,
    reasoningEfforts: parseCustomReasoningEfforts(record.reasoningEfforts),
    contextWindow: optionalCount(record.contextWindow),
    maxTokens: optionalCount(record.maxTokens),
  };
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`需要填写${label}`);
  return value;
}

function optionalText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function optionalCount(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "number") throw new Error("数字参数不正确");
  return value;
}

function parsePromptInput(raw: unknown): PromptInput {
  if (!raw || typeof raw !== "object") throw new Error("消息必须是字符串");
  const record = raw as Record<string, unknown>;
  const text = typeof record.text === "string" ? record.text.trim() : "";
  if (!text) throw new Error("消息不能为空");
  if (text.length > maxPromptLength) throw new Error("消息过长");
  if (record.deliverAs !== undefined && !isRuntimeInstructionMode(record.deliverAs)) {
    throw new Error("投递方式不正确");
  }
  return {
    text,
    images: parseImages(record.images),
    conversationId: record.conversationId === undefined
      ? undefined
      : parseConversationId(record.conversationId, "对话"),
    deliverAs: isRuntimeInstructionMode(record.deliverAs) ? record.deliverAs : undefined,
  };
}

function parseImages(raw: unknown): ImageAttachment[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error("图片附件不正确");
  if (raw.length > maxImageCount) throw new Error("图片附件过多");
  // 渲染层已将剪贴板图片归一化，但单个附件仍可能损坏或格式不受支持；
  // 这时跳过该附件而不是让整条消息发送失败。
  const images: ImageAttachment[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const image = entry as Record<string, unknown>;
    if (image.type !== "image" || typeof image.data !== "string" || !image.data) continue;
    if (image.data.length > maxImageBase64Length) continue;
    const mimeType = detectImageMimeType(image.data);
    if (!mimeType) continue;
    images.push({ type: "image", data: image.data, mimeType });
  }
  return images;
}

/** Clipboard MIME labels can vary; the bytes are authoritative for supported image formats. */
function detectImageMimeType(data: string): string | null {
  const bytes = Buffer.from(data.slice(0, 32), "base64");
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 6).toString("ascii") === "GIF87a" || bytes.subarray(0, 6).toString("ascii") === "GIF89a") {
    return "image/gif";
  }
  if (bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  return null;
}

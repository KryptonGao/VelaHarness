export * from "./hooks";
import type { HooksApi } from "./hooks";
export * from "./pr-inbox";
export * from "./mcp";
export * from "./memory";
export * from "./web-tools";
import type { WebToolsApi } from "./web-tools";
export * from "./speech";
import type { SpeechApi } from "./speech";
export * from "./handoff";
export * from "./task-budget";
export * from "./model-pricing";
export * from "./codex-usage";
import type { CodexUsageReport } from "./codex-usage";
export * from "./task-cost";
export * from "./context-limit";

export const systemPromptProfiles = ["v1", "v2", "v2-visual", "codex"] as const;
export type SystemPromptProfile = (typeof systemPromptProfiles)[number];
/** legacy: the prompt is rebuilt every turn. modular: a base sealed at the first send plus live runtime records. */
export const promptAssemblyModes = ["legacy", "modular"] as const;
export type PromptAssemblyMode = (typeof promptAssemblyModes)[number];

export const projectInstructionFileModes = ["auto", "agents", "claude", "both"] as const;
export type ProjectInstructionFiles = (typeof projectInstructionFileModes)[number];
export interface ProjectInstructionSettings {
  enabled: boolean;
  files: ProjectInstructionFiles;
}
export const defaultProjectInstructionSettings: Readonly<ProjectInstructionSettings> = Object.freeze({ enabled: true, files: "auto" });

export function parseProjectInstructionSettings(raw: unknown): ProjectInstructionSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Object.hasOwn(raw, "enabled") || !Object.hasOwn(raw, "files")) throw new Error("设置不正确");
  const { enabled, files } = raw as Record<string, unknown>;
  const selected = projectInstructionFileModes.find(mode => mode === files);
  if (typeof enabled !== "boolean" || !selected) throw new Error("设置不正确");
  return { enabled, files: selected };
}
import type { ContextLimitSettings, ConversationContextLimit } from "./context-limit";
import type { MarketplaceSkillEntry, MarketplaceSkillId } from "./marketplace-protocol";
import type { ConversationTaskBudget, TaskBudgetSettings, TaskBudgetState } from "./task-budget";
import type { CostConversion, CostExchangeRate, ModelCost, ModelPrice } from "./model-pricing";
import type { ProviderCatalogMode } from "./provider-profiles";
import type { TaskCostForecast } from "./task-cost";
export * from "./outcome";
export * from "./recommended-actions";
export * from "./running-summary";
import type { AssistantTextPosition, RunningSummaryMarker, RunningSummaryMode } from "./running-summary";
import type { OutcomeSubmission } from "./outcome";
import type { RecommendedActions } from "./recommended-actions";
export * from "./tool-diff";
export * from "./tool-presentation";
import type { ToolPresentation } from "./tool-presentation";
export * from "./verification";
import type { HandoffDraftRequest, HandoffPack } from "./handoff";
export * from "./scheduled-tasks";
export * from "./agent-inbox";
export * from "./resident-agent";
export * from "./task-recipes";
export * from "./race";
export * from "./conversation-search";
export * from "./conflict";
export * from "./recipe-validation";
export * from "./recipe-workflow";
export * from "./plugin";
import type { PluginApi } from "./plugin";
import type { McpApi } from "./mcp";
import type { MemoryApi, MemoryDistillDraft, MemoryDistillRequest, MemoryLoadReport } from "./memory";
import type { IntelligentUiState, UiPreference } from "./intelligent-ui";
import type { UiSandboxCapability, UiSandboxIssueResult } from "./intelligent-ui-sandbox";
export * from "./trace";
export * from "./redaction";
export * from "./logging";
import type { LogsApi } from "./logging";
export * from "./updates";
export * from "./storage";
export * from "./release-notes";
export * from "./side-chat";
export * from "./workspace-overview";
import type { WorkspaceOverviewApi } from "./workspace-overview";
export * from "./intelligent-ui";
export * from "./intelligent-ui-expression";
export * from "./intelligent-ui-components";
export * from "./intelligent-ui-parser";
export * from "./intelligent-ui-state";
export * from "./intelligent-ui-source";
export * from "./intelligent-ui-data";
export * from "./intelligent-ui-sandbox";
export * from "./intelligent-ui-metrics";
export * from "./visual-demo";
import type { VisualDemo } from "./visual-demo";
export * from "./custom-commands";
import type { CustomCommandCatalog } from "./custom-commands";
export * from "./custom-subagents";
import type { CustomSubagentIdentity, CustomSubagentProfile } from "./custom-subagents";
import type { UpdatesApi } from "./updates";
import type { ReleaseNotesApi } from "./release-notes";
import type { TraceSnapshot, TraceDetails, TraceUpdate } from "./trace";
export const conversationTitleMaxLength = 120;

export const IpcChannel = {
  getState: "session:get-state",
  prompt: "session:prompt",
  abort: "session:abort",
  sessionCreate: "session:create",
  sessionSwitch: "session:switch",
  sessionPanels: "session:panels",
  sessionArchive: "session:archive",
  sessionRename: "session:rename",
  sessionUnarchive: "session:unarchive",
  sessionBranch: "session:branch",
  sessionRewind: "session:rewind",
  sessionCheckpoints: "session:checkpoints",
  sessionRestoreCheckpoint: "session:restore-checkpoint",
  checkpointStorage: "storage:checkpoints",
  checkpointStorageClean: "storage:clean-checkpoints",
  checkpointStorageDelete: "storage:delete-checkpoints",
  checkpointSettingsGet: "storage:checkpoint-settings-get",
  checkpointSettingsSet: "storage:checkpoint-settings-set",
  sessionDeleteCheckpoints: "session:delete-checkpoints",
  sessionMessages: "session:messages",
  sessionSummarizeThinking: "session:summarize-thinking",
  sessionPredictInput: "session:predict-input",
  sideChatSend: "side-chat:send",
  sideChatCancel: "side-chat:cancel",
  sideChatEvent: "side-chat:event",
  sideChatThreadsList: "side-chat:threads-list",
  sideChatThreadsSave: "side-chat:threads-save",
  sideChatThreadsRemove: "side-chat:threads-remove",
  sessionHandoffDraft: "session:handoff-draft",
  sessionHandoffCancel: "session:handoff-cancel",
  sessionMemoryDistill: "session:memory-distill",
  sessionMemoryDistillCancel: "session:memory-distill-cancel",
  sessionTrace: "session:trace",
  sessionUsage: "session:usage",
  codexAppUsage: "usage:codex-app",
  sessionTraceDetails: "session:trace-details",
  sessionToolCallRecord: "session:tool-call-record",
  sessionExport: "session:export",
  sessionSetMode: "session:set-mode",
  sessionExecutePlan: "session:execute-plan",
  sessionResumeGoal: "session:resume-goal",
  sessionCompact: "session:compact",
  sessionRemoveInstruction: "session:instruction-remove",
  sessionPromoteInstruction: "session:instruction-promote",
  event: "session:event",
  getCatalog: "models:get-catalog",
  refreshCatalog: "models:refresh-catalog",
  usageLimits: "models:usage-limits",
  codexSpeedTiers: "models:codex-speed-tiers",
  subagentCodexSpeedTiers: "models:subagent-codex-speed-tiers",
  setCodexSpeed: "models:set-codex-speed",
  setSubagentCodexSpeed: "models:set-subagent-codex-speed",
  selectModel: "models:select",
  setThinkingLevel: "models:thinking",
  addModel: "models:add",
  removeModel: "models:remove",
  logout: "models:logout",
  login: "models:login",
  replyLogin: "models:login-reply",
  cancelLogin: "models:login-cancel",
  modelEvent: "models:event",
  workspaceOpenDialog: "workspace:open-dialog",
  workspaceGetState: "workspace:get-state",
  workspaceSelect: "workspace:select",
  workspaceClose: "workspace:close",
  workspaceRemoveRecent: "workspace:remove-recent",
  workspacePickFolder: "workspace:pick-folder",
  workspaceUpdate: "workspace:update",
  workspaceEvent: "workspace:event",
  envGet: "env:get",
  envList: "env:list",
  envSet: "env:set",
  envHandoff: "env:handoff",
  gitGetStatus: "git:get-status",
  gitListBranches: "git:list-branches",
  gitSwitchBranch: "git:switch-branch",
  gitCreateBranch: "git:create-branch",
  gitFileDiff: "git:file-diff",
  gitStage: "git:stage",
  gitUnstage: "git:unstage",
  gitDiscard: "git:discard",
  gitOpenFile: "git:open-file",
  gitRevealFile: "git:reveal-file",
  gitEvent: "git:event",
  prGet: "pr:get",
  prOpen: "pr:open",
  prCreate: "pr:create",
  prDetail: "pr:detail",
  prTemplates: "pr:templates",
  prScope: "pr:scope",
  prCreateNative: "pr:create-native",
  gitCommit: "git:commit",
  gitStagedDiff: "git:staged-diff",
  gitSetIdentity: "git:set-identity",
  gitFetch: "git:fetch",
  gitPull: "git:pull",
  gitPush: "git:push",
  gitCommitAndPush: "git:commit-and-push",
  gitGraph: "git:graph",
  gitCommitDetail: "git:commit-detail",
  gitSearchCommits: "git:search-commits",
  gitOperations: "git:operations",
  gitOperationRefresh: "git:operation-refresh",
  gitGuard: "git:guard",
  gitApplyHunks: "git:apply-hunks",
  gitUndoCommit: "git:undo-commit",
  gitBranchDetail: "git:branch-detail",
  gitRenameBranch: "git:rename-branch",
  gitDeleteBranch: "git:delete-branch",
  gitCompareRefs: "git:compare-refs",
  gitRemoteAdd: "git:remote-add",
  gitRemoteSetUrl: "git:remote-set-url",
  gitRemoteRemove: "git:remote-remove",
  gitRemoteRename: "git:remote-rename",
  gitSetUpstream: "git:set-upstream",
  gitConflictFile: "git:conflict-file",
  gitConflictResolve: "git:conflict-resolve",
  gitOperationControl: "git:operation-control",
  gitStashList: "git:stash-list",
  gitStashCreate: "git:stash-create",
  gitStashApply: "git:stash-apply",
  gitStashDrop: "git:stash-drop",
  gitStashDiff: "git:stash-diff",
  gitWorktreeList: "git:worktree-list",
  gitWorktreeCreate: "git:worktree-create",
  gitWorktreeRemove: "git:worktree-remove",
  gitWorktreePrune: "git:worktree-prune",
  prUpdate: "pr:update",
  prReady: "pr:ready",
  prLinkIssues: "pr:link-issues",
  prEditOptions: "pr:edit-options",
  gitPullWithStrategy: "git:pull-strategy",
  gitForcePush: "git:force-push",
  gitHistoryOpPreview: "git:history-op-preview",
  gitHistoryOp: "git:history-op",
  gitRewritePreview: "git:rewrite-preview",
  gitRewrite: "git:rewrite",
  gitReflog: "git:reflog",
  gitRecoveryPreview: "git:recovery-preview",
  gitRecovery: "git:recovery",
  gitCreateBranchAt: "git:create-branch-at",
  gitTagList: "git:tag-list",
  gitTagCreate: "git:tag-create",
  gitTagDelete: "git:tag-delete",
  gitReleaseList: "git:release-list",
  gitReleaseCreate: "git:release-create",
  gitReleaseScope: "git:release-scope",
  prReviewThreads: "pr:review-threads",
  prComment: "pr:comment",
  prReview: "pr:review",
  prResolveThread: "pr:resolve-thread",
  prMergePreview: "pr:merge-preview",
  prMerge: "pr:merge",
  prClose: "pr:close",
  aiText: "ai:text",
  aiTextCancel: "ai:text-cancel",
  sandboxGetMode: "sandbox:get-mode",
  sandboxSetMode: "sandbox:set-mode",
  sandboxApprovalEvent: "sandbox:approval-event",
  sandboxApprovalReply: "sandbox:approval-reply",
  sandboxRecordsList: "sandbox:records-list",
  sandboxRecordsRemove: "sandbox:records-remove",
  sandboxRecordsClear: "sandbox:records-clear",
  questionEvent: "session:question-event",
  questionReply: "session:question-reply",
  sessionAgentMessages: "session:agent-messages",
  sessionAgentControl: "session:agent-control",
  sessionAgentSend: "session:agent-send",
  sessionBackgroundShellOutput: "session:background-shell-output",
  sessionBackgroundShellKill: "session:background-shell-kill",
  sessionBackgroundShellClear: "session:background-shell-clear",
  appPickAttachments: "app:pick-attachments",
  appHydrateAttachments: "app:hydrate-attachments",
  appListOpenTargets: "app:list-open-targets",
  appOpenInTarget: "app:open-in-target",
  appMenuAction: "app:menu-action",
  appSetLocale: "app:set-locale",
  appSetAppearance: "app:set-appearance",
  appSetShortcuts: "app:set-shortcuts",
  appUiStorageLoad: "app:ui-storage-load",
  appUiStorageWrite: "app:ui-storage-write",
  appUiStorageWriteSync: "app:ui-storage-write-sync",
  appIsDevelopment: "app:is-development",
  appWindowFocus: "app:window-focus",
  appWindowFocusChange: "app:window-focus-change",
  appSyncProductionConversations: "app:sync-production-conversations",
  appSyncPreview: "app:sync-production-preview",
  appSyncRun: "app:sync-production-run",
  appSyncBatches: "app:sync-production-batches",
  appSyncRollback: "app:sync-production-rollback",
  appDevInfo: "app:dev-info",
  appDevOpenDevTools: "app:dev-open-devtools",
  appDevReloadWindow: "app:dev-reload-window",
  appDevRestartMain: "app:dev-restart-main",
  workspaceFileRead: "workspace:file-read",
  workspaceFileList: "workspace:file-list",
  workspaceSearch: "workspace:code-search",
  getAgentSettings: "agent:get-settings",
  saveAgentSettings: "agent:save-settings",
  saveCustomSubagents: "agent:save-custom-subagents",
  getIntelligentUi: "intelligent-ui:get",
  setIntelligentUi: "intelligent-ui:set",
  setIntelligentUiMicroApps: "intelligent-ui:set-micro-apps",
  getRunningSummaryMode: "running-summary:mode:get",
  setRunningSummaryMode: "running-summary:mode:set",
  runningSummaryModeChanged: "running-summary:mode:changed",
  setRunView: "run-view:set",
  setRecommendedActions: "recommended-actions:set",
  getTaskBudget: "task-budget:get",
  setTaskBudget: "task-budget:set",
  getContextLimit: "context-limit:get",
  setContextLimit: "context-limit:set",
  getConversationContextLimit: "context-limit:get-conversation",
  setConversationContextLimit: "context-limit:set-conversation",
  getConversationTaskBudget: "task-budget:get-conversation",
  setConversationTaskBudget: "task-budget:set-conversation",
  getModelPrices: "model-prices:get",
  getCostExchangeRate: "model-prices:exchange-rate",
  setModelPrices: "model-prices:set",
  estimateTaskCost: "task-budget:estimate-cost",
  uiSandboxIssue: "intelligent-ui:sandbox-issue",
  uiSandboxRedeem: "intelligent-ui:sandbox-redeem",
  uiSandboxRevoke: "intelligent-ui:sandbox-revoke",
  listSkills: "skills:list",
  listCustomCommands: "commands:list",
  openSkillsDir: "skills:open-dir",
  scanExternalSkills: "skills:scan-external",
  migrateSkills: "skills:migrate",
  setSkillEnabled: "skills:set-enabled",
  deleteSkill: "skills:delete",
  installMarketplaceSkill: "skills:install-marketplace",
  loadMarketplace: "skills:load-marketplace",
  registerModel: "models:register",
  addProviderAccount: "models:add-provider-account",
  removeProviderAccount: "models:remove-provider-account",
  setProviderNote: "models:set-provider-note",
  setProviderCatalogMode: "models:set-provider-catalog-mode",
  terminalCreate: "terminal:create",
  terminalWrite: "terminal:write",
  terminalResize: "terminal:resize",
  terminalClose: "terminal:close",
  terminalCloseStatus: "terminal:close-status",
  terminalEvent: "terminal:event",
  memoryList: "memory:list",
  memorySetEnabled: "memory:set-enabled",
  memoryRead: "memory:read",
  memorySave: "memory:save",
  memoryRemove: "memory:remove",
  webToolsGet: "web-tools:get",
  webToolsSave: "web-tools:save",
  webToolsSetKey: "web-tools:set-key",
  webToolsTest: "web-tools:test",
  speechGet: "speech:get",
  speechSetKey: "speech:set-key",
  speechSynthesize: "speech:synthesize",
  speechTranscribe: "speech:transcribe",
} as const;

import type { AppLocale } from "./i18n";
export * from "./i18n";

export interface ThinkingSummaryModel {
  provider: string;
  id: string;
}

/** 独立总结一段已完成的思考，不写入聊天上下文。 */
export interface ThinkingSummaryInput {
  conversationId: string;
  text: string;
  locale: AppLocale;
  /** 不指定时使用该对话当前选定的模型。 */
  model?: ThinkingSummaryModel;
}

/** 根据对话末尾预测用户接下来可能输入的内容；独立调用，不写入聊天上下文。 */
export interface InputPredictionInput {
  conversationId: string;
  locale: AppLocale;
  /** 不指定时使用该对话当前选定的模型。 */
  model?: ThinkingSummaryModel;
}

export const thinkingLevels = ["off", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"] as const;

/** Ultra 不改推理预算：它沿用模型实际的最高强度，并让模型更积极地启用 SubAgent。 */
export const ultraThinkingLevel = "ultra" as const;

export type ThinkingLevel = (typeof thinkingLevels)[number];

export const thinkingLevelLabel: Record<ThinkingLevel, string> = {
  off: "关闭",
  minimal: "最低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最高",
  ultra: "Ultra",
};

export const skillOrigins = ["user", "project", "agents", "builtin"] as const;

export type SkillOrigin = (typeof skillOrigins)[number];

export interface SkillSummary {
  name: string;
  description: string;
  /** SKILL.md 的绝对路径。 */
  location: string;
  origin: SkillOrigin;
  /** 为真时模型不会自动选用，只能通过 /skill:名称 展开。 */
  disableModelInvocation: boolean;
  /** 为假时不会被加载，模型和 /skill:名称 都无法使用；可在设置里重新启用。 */
  enabled: boolean;
  /** 为真时可以从设置里删除；只有 Vela 用户 Skill 目录内的 Skill 可删。 */
  canDelete: boolean;
}

export * from "./marketplace-protocol";
export * from "./marketplace-config";
export { marketplaceSkills } from "./marketplace-builtin";

/** 市场目录的加载结果：云端失败或验签不过时回退到内置目录，此时 installs 为 null。 */
export interface MarketplaceListing {
  skills: MarketplaceSkillEntry[];
  source: "cloud" | "builtin";
  /** 各 Skill 的安装次数；没有数据就不显示。 */
  installs: Record<string, number> | null;
}

const marketplaceDevelopers: Record<string, string> = {
  anthropics: "Anthropic",
  "vercel-labs": "Vercel",
  mattpocock: "Matt Pocock",
  obra: "obra",
};

/** 开发者名称：取上游仓库所有者，已知的换成通用写法。 */
export function marketplaceDeveloper(entry: { source: string }): string {
  const owner = entry.source.split("/")[0] ?? entry.source;
  return marketplaceDevelopers[owner] ?? owner;
}

export function marketplaceHomepage(entry: { source: string }): string {
  return `https://github.com/${entry.source}`;
}

export function marketplaceSkillCommand(entry: { source: string; skill: string }): string {
  return `npx skills add ${entry.source} --skill ${entry.skill}`;
}

export interface SkillDiagnostic {
  type: "warning" | "error" | "collision";
  message: string;
  path: string | null;
}

export interface SkillCatalog {
  /** 用户 Skill 目录，即 ~/.vela/skills。 */
  skillsDir: string;
  skills: SkillSummary[];
  diagnostics: SkillDiagnostic[];
}

export const externalSkillSources = ["codex", "claude"] as const;

export type ExternalSkillSource = (typeof externalSkillSources)[number];

export const externalSkillScopes = ["user", "project"] as const;

export type ExternalSkillScope = (typeof externalSkillScopes)[number];

/** new: 尚未进入 Vela。present: 用户目录已有同名副本。loaded: 已从其他 Vela 会读取的位置加载。 */
export const externalSkillStates = ["new", "present", "loaded"] as const;

export type ExternalSkillState = (typeof externalSkillStates)[number];

export interface ExternalSkillCandidate {
  id: string;
  name: string;
  description: string;
  source: ExternalSkillSource;
  scope: ExternalSkillScope;
  /** 迁移后在 ~/.vela/skills 下使用的目录名。 */
  directoryName: string;
  /** SKILL.md 的绝对路径。 */
  location: string;
  state: ExternalSkillState;
  /** 为 false 时文件已经在 Vela 用户目录中，不能再迁移。 */
  selectable: boolean;
}

export interface ExternalSkillSourceScan {
  source: ExternalSkillSource;
  scope: ExternalSkillScope;
  root: string;
  present: boolean;
}

export interface ExternalSkillScan {
  skills: ExternalSkillCandidate[];
  sources: ExternalSkillSourceScan[];
}

export const skillMigrationSkipReasons = ["not-found", "unsafe", "already-local", "duplicate", "failed"] as const;

export type SkillMigrationSkipReason = (typeof skillMigrationSkipReasons)[number];

export interface SkillMigrationEntry {
  id: string;
  name: string;
  destination: string;
}

export interface SkillMigrationSkip {
  id: string;
  name: string;
  reason: SkillMigrationSkipReason;
  message: string | null;
}

export interface SkillMigrationResult {
  copied: SkillMigrationEntry[];
  replaced: SkillMigrationEntry[];
  skipped: SkillMigrationSkip[];
}

/** 新建对话取用设置里的默认模型,还是沿用上一次在对话中使用的模型与思考强度。 */
export type NewConversationSelection = "default" | "lastUsed";

/** 一个模型的引用：提供方 id + 模型 id。 */
export interface ModelRef {
  provider: string;
  modelId: string;
}

export interface SubagentModelRef extends ModelRef {
  /** User-supplied notes for the parent when choosing a model. */
  description?: string;
  /** Omitted to allow all levels supported by the model, including future additions. */
  thinkingLevels?: ThinkingLevel[];
}

export const maxSubagentModelDescriptionLength = 500;

export function parseSubagentModelDescription(value: unknown, strict = true): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string") {
    const text = value.replace(/\r\n?/g, "\n").trim();
    if (text.length <= maxSubagentModelDescriptionLength) return text || undefined;
  }
  // Ignore a damaged note when reading disk without removing an otherwise valid model.
  if (!strict) return undefined;
  throw new Error(`子代理模型简介必须是不超过 ${maxSubagentModelDescriptionLength} 个字符的文本`);
}

export function parseSubagentThinkingLevels(value: unknown): ThinkingLevel[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.length || value.some(level => !thinkingLevels.includes(level))) {
    throw new Error("子代理模型推理强度不正确");
  }
  return thinkingLevels.filter(level => value.includes(level));
}

/** 子代理模型池最多放这么多个模型。 */
export const maxSubagentModels = 32;

export type SubagentNamingStyle = "practical" | "artistic";

export function parseSubagentNamingStyle(value: unknown, strict = true): SubagentNamingStyle | undefined {
  if (value === "practical" || value === "artistic") return value;
  if (value === undefined || !strict) return undefined;
  throw new Error("子代理命名风格不正确");
}

/** Conversation defaults and preferences for newly spawned subagents. */
export interface AgentSettings {
  provider: string | null;
  modelId: string | null;
  thinkingLevel: ThinkingLevel;
  newConversationSelection: NewConversationSelection;
  instructions: string;
  projectInstructions?: ProjectInstructionSettings;
  /**
   * 允许模型在派生子代理时自行选择的模型池；空表示不开放选择，子代理沿用父代理的模型。
   * 保存时缺省表示保持原值。
   */
  subagentModels?: SubagentModelRef[];
  /** Omit on save to preserve the current style. Existing agents are never renamed. */
  subagentNamingStyle?: SubagentNamingStyle;
  /** User-defined profiles, edited independently through saveCustomSubagents. */
  customSubagents?: CustomSubagentProfile[];
}

export const customModelApis = [
  "openai-completions",
  "openai-responses",
  "anthropic-messages",
  "google-generative-ai",
] as const;

export const customReasoningLevels = ["low", "medium", "high", "xhigh", "max"] as const;
export type CustomReasoningEffort = (typeof customReasoningLevels)[number];

export function parseCustomReasoningEfforts(value: unknown): CustomReasoningEffort[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some(item => !customReasoningLevels.includes(item))) {
    throw new Error("不支持这个思考强度");
  }
  return customReasoningLevels.filter(level => value.includes(level));
}

export type CustomModelApi = (typeof customModelApis)[number];

export type AuthMethodType = "api_key" | "oauth";

export type AuthSource =
  | "stored"
  | "runtime"
  | "environment"
  | "fallback"
  | "models_json_key"
  | "models_json_command";

export type CodexSpeedTier = "priority" | "ultrafast";
export type CodexSpeed = "standard" | CodexSpeedTier;

export function isCodexSpeed(value: unknown): value is CodexSpeed {
  return value === "standard" || value === "priority" || value === "ultrafast";
}

export interface ModelSummary {
  provider: string;
  providerName: string;
  id: string;
  name: string;
  reasoning: boolean;
  /** 模型能读图片输入。Pi 没给出输入类型时缺省。 */
  vision?: boolean;
  contextWindow: number;
  /** Pi's current rates in USD per million tokens, before local pricing overrides. */
  cost?: ModelCost;
  available: boolean;
  custom: boolean;
  reasoningEfforts?: CustomReasoningEffort[];
  thinkingLevels: ThinkingLevel[];
}

export interface AuthMethodSummary {
  type: AuthMethodType;
  label: string;
}

export interface ProviderEndpoint {
  baseUrl: string;
  api: string;
}

export { maxProviderNoteLength, parseProviderProfile, type ProviderCatalogMode, type ProviderProfile } from "./provider-profiles";

export function providerDisplayName(provider: Pick<ProviderSummary, "name" | "note">): string {
  return provider.note ? `${provider.name} · ${provider.note}` : provider.name;
}

export interface ProviderSummary {
  /** Original Pi provider for an additional built-in account. */
  builtinId?: string;
  note?: string;
  /** Present only for providers with both a bundled and a Pi catalog. */
  catalogMode?: ProviderCatalogMode;
  id: string;
  name: string;
  authenticated: boolean;
  stored: boolean;
  custom: boolean;
  authSource: AuthSource | null;
  methods: AuthMethodSummary[];
  endpoint: ProviderEndpoint | null;
  modelCount: number;
}

export interface ModelCatalog {
  providers: ProviderSummary[];
  models: ModelSummary[];
  error: string | null;
}

/** 手动从 Pi 重新获取模型列表的结果。 */
export interface ModelRefreshResult {
  catalog: ModelCatalog;
  /** 设置了 PI_OFFLINE，没有联网。 */
  offline: boolean;
  /** Providers whose catalog refresh failed. */
  errors: { provider: string; message: string }[];
}

/** 订阅账号的一个额度窗口（如 5 小时、每周）。 */
export interface UsageLimitWindow {
  /** 窗口长度（分钟）；5 小时为 300，每周为 10080。 */
  windowMinutes: number;
  /** 已用百分比，0–100。 */
  usedPercent: number;
  /** 重置时间（毫秒时间戳），未知为 null。 */
  resetsAt: number | null;
}

/** GPT（ChatGPT 登录）订阅额度；没有额度信息的账号 windows 为空。 */
export interface UsageLimits {
  provider: string;
  /** 订阅计划，如 plus、pro。 */
  plan: string | null;
  /** 按窗口从短到长排列。 */
  windows: UsageLimitWindow[];
  fetchedAt: number;
}

export interface CustomModelInput {
  providerId: string;
  providerName: string;
  baseUrl: string;
  api: CustomModelApi;
  apiKey: string;
  modelId: string;
  modelName: string;
  reasoning: boolean;
  /** When provided, these efforts define the model’s reasoning capability. */
  reasoningEfforts?: CustomReasoningEffort[];
  contextWindow: number | null;
  maxTokens: number | null;
}

export interface AuthLink {
  url: string;
  label?: string;
}

export type AuthNotice =
  | { type: "info"; message: string; links?: AuthLink[] }
  | { type: "auth_url"; url: string; instructions?: string }
  | { type: "device_code"; userCode: string; verificationUri: string; expiresInSeconds?: number }
  | { type: "progress"; message: string };

export type AuthPrompt =
  | { type: "text" | "secret" | "manual_code"; message: string; placeholder?: string }
  | { type: "select"; message: string; options: { id: string; label: string; description?: string }[] };

export interface AuthPromptRequest {
  id: string;
  prompt: AuthPrompt;
}

export type ModelAuthEvent =
  | { type: "notice"; notice: AuthNotice }
  | { type: "prompt"; request: AuthPromptRequest }
  | { type: "cleared" }
  /** 后台从 Pi 远程目录拉到了新的模型清单,界面需要重新读取 catalog。 */
  | { type: "catalog" };

export interface LoginResult {
  state: AppState;
  cancelled: boolean;
}

export type SessionStatus = "starting" | "ready" | "streaming" | "error";

export const interactionModes = ["agent", "plan", "goal"] as const;

export type InteractionMode = (typeof interactionModes)[number];

export function isInteractionMode(value: string): value is InteractionMode {
  return (interactionModes as readonly string[]).includes(value);
}

export const proposedPlanStatuses = ["draft", "approved", "superseded"] as const;

export type ProposedPlanStatus = (typeof proposedPlanStatuses)[number];

/**
 * 一份待实施的完整方案。Plan 是稳定的设计规格，不是执行清单；
 * 每次修改都生成新的 revision，旧 revision 保持原样。
 */
export interface ProposedPlanItem {
  id: string;
  /** 完整的 Markdown 实施方案。 */
  markdown: string;
  /** 从 1 开始的修订号；同一对话内单调递增。 */
  revision: number;
  /** 上一版 revision 的 id；首版为 null。 */
  supersedes: string | null;
  status: ProposedPlanStatus;
  /** 规划开始时用户提出的原始目标，供 fresh 执行上下文使用。 */
  objective: string | null;
  createdAt: number;
  approvedAt: number | null;
}

export const executionItemStatuses = ["pending", "in_progress", "completed"] as const;

export type ExecutionItemStatus = (typeof executionItemStatuses)[number];

export interface ExecutionPlanItem {
  id: string;
  text: string;
  status: ExecutionItemStatus;
}

/** 执行进度清单；绑定它所依据的 ProposedPlan revision，执行中可动态调整。 */
export interface ExecutionPlan {
  id: string;
  sourcePlanId: string;
  items: ExecutionPlanItem[];
  updatedAt: number;
}

/** continue 沿用规划上下文；fresh 用原始目标 + 已批准方案开新的执行上下文。 */
export type PlanExecutionContextStrategy = "continue" | "fresh";

export const goalStatuses = ["active", "paused", "complete"] as const;

export type GoalStatus = (typeof goalStatuses)[number];

export const goalValidationCategories = ["diff", "test", "build", "typecheck", "regression", "other"] as const;

export type GoalValidationCategory = (typeof goalValidationCategories)[number];

export type GoalValidationRisk = "low" | "medium" | "high";

export interface GoalValidationCheck {
  toolCallId: string;
  category: GoalValidationCategory;
  command: string;
  result: "passed" | "failed";
  output: string;
  completedAt: number;
  /** Goal 内 bash 调用的递增序号，用于判断检查后是否还有未记录的命令。 */
  sequence: number;
  /** 该命令执行时的工作区修订序号。 */
  workRevision: number;
}

export interface GoalValidationSkipped {
  category: GoalValidationCategory;
  reason: string;
}

export interface GoalValidationKnownIssue {
  toolCallId: string;
  reason: string;
}

export interface GoalValidation {
  risk: GoalValidationRisk;
  status: "passed" | "known_issues" | "skipped";
  workRevision: number;
  checkedAt: number;
  checks: GoalValidationCheck[];
  skipped: GoalValidationSkipped[];
  knownIssues: GoalValidationKnownIssue[];
}

export interface ConversationGoal {
  id: string;
  objective: string;
  status: GoalStatus;
  /** 进展，或暂停原因。没有时为空。 */
  note: string | null;
  /** 检测到潜在工作区修改时递增，用来识别验证是否已过期。 */
  workRevision: number;
  validation: GoalValidation | null;
  updatedAt: number;
}

/**
 * 运行中追加指令的投递方式:
 * - queue 排队发送:当前任务自然结束、且没有待处理阻塞时执行;
 * - steer 调整当前任务:在最早可达的执行边界注入,优先于下一步工作。
 */
export type RuntimeInstructionMode = "queue" | "steer";

export function isRuntimeInstructionMode(value: unknown): value is RuntimeInstructionMode {
  return value === "queue" || value === "steer";
}

/** 已提交、尚未被模型消费的运行中指令(排队或调整)。 */
export interface RuntimeInstruction {
  id: string;
  mode: RuntimeInstructionMode;
  text: string;
  createdAt: number;
}

export interface SessionSnapshot {
  /** Conversation-scoped execution policy captured by a task recipe. */
  sandboxMode?: SandboxMode;
  id: string | null;
  title: string;
  status: SessionStatus;
  cwd: string;
  model: string | null;
  modelProvider: string | null;
  modelId: string | null;
  modelReady: boolean;
  codexSpeed?: CodexSpeed;
  /** Explicit tier for supported child models in this conversation only; unset means standard. */
  subagentCodexSpeed?: CodexSpeed;
  thinkingLevel: ThinkingLevel;
  thinkingLevels: ThinkingLevel[];
  tools: string[];
  mode: InteractionMode;
  /** 最新的 ProposedPlan revision；没有提交过计划时为 null。 */
  proposedPlan: ProposedPlanItem | null;
  /** 全部 revision，按提交顺序排列，供历史查看。 */
  planRevisions: ProposedPlanItem[];
  /** 当前激活的执行计划；执行中才会创建。 */
  executionPlan: ExecutionPlan | null;
  goal: ConversationGoal | null;
  /** 最近一次执行加载的记忆来源状态；只含元数据，不含正文。 */
  memory: MemoryLoadReport[];
  error: string | null;
  /** 用户已提交、等待执行的运行中指令;投递或撤销后从这里移除。 */
  pendingInstructions: RuntimeInstruction[];
  turnStartedAt?: number;
  turnCompletedAt?: number;
  /** 当前任务的用量上限状态（含子代理）；未启用或没有进行中的任务时为 null。 */
  taskBudget?: TaskBudgetState | null;
}

/**
 * 绑定到会话的 git worktree。会话的 cwd 就是 worktree 目录(工具、终端都在里面运行),
 * 工作区归属仍是 repository,所以侧边栏分组和最近列表不会多出一个"新工作区"。
 */
export interface ConversationWorktree {
  /**
   * 创建 worktree 时用户所在的源 checkout 根目录:会话所属的工作区,也是改动交接的目的地。
   * 它可以是主检出,也可以是另一个 feature worktree;基线 baseSha 取自它的 HEAD。
   */
  repository: string;
  /**
   * 执行 `git worktree add/remove/prune` 的位置,即仓库的主检出。源 checkout 被删掉后
   * 仍然可用;旧数据没有这个字段时回退到 repository。
   */
  managedFrom?: string;
  /** 创建时的提交;交接改动与对比都以它为基线。 */
  baseSha: string;
  /** 默认 detached HEAD 为 null;在 worktree 里建了分支后才有值。 */
  branch: string | null;
}

/** 侧边栏会话列表里的一条对话,绑定创建时的工作区目录。 */
export interface ConversationSummary {
  id: string;
  title: string;
  status: SessionStatus;
  /** 0 表示尚未发送消息，不加入侧边栏；旧数据缺省时仍显示。 */
  messageCount?: number;
  cwd: string;
  /** 会话实际的工作区归属；执行目录与默认目录相同也可以关联工作区。 */
  hasWorkspace?: boolean;
  /** 会话运行在受管 worktree 里时的信息;本地会话没有。 */
  worktree?: ConversationWorktree;
  createdAt: number;
  updatedAt: number;
  /** 非空表示已归档(不显示在侧边栏),值为归档时间。 */
  archivedAt: number | null;
  turnStartedAt?: number;
  turnCompletedAt?: number;
}

/** 上下文占用的分段，顺序与右侧栏色条一致。 */
export const contextCategories = ["system", "tools", "rules", "skills", "conversation"] as const;

export type ContextCategory = (typeof contextCategories)[number];

export type ContextSegments = Record<ContextCategory, number>;

export const asyncCompactionEnabledKey = "vela.asyncCompaction.enabled";

export interface AsyncCompactionMetrics {
  beforeTokens: number;
  afterTokens: number;
  durationMs: number;
}

export interface AsyncCompactionUpdate {
  status: "idle" | "running" | "ready" | "waiting";
  lastCompaction?: AsyncCompactionMetrics | null;
}

export type AsyncCompactionStreamEvent = {
  type: "async_compaction";
  conversationId: string;
  asyncCompaction: AsyncCompactionUpdate | null;
};

export interface ContextUsage {
  messageCount: number;
  toolCallCount: number;
  /** 用户消息数，即对话轮数。 */
  turnCount: number;
  /** agent 循环里已经生成的 assistant 消息数，即步数。 */
  stepCount: number;
  /** 当前占用的 token 估计。模型回报过用量时，分段会按这个总量对齐。 */
  tokens: number;
  /** 当前模型的上下文窗口。还没选模型时为空。 */
  contextWindow: number | null;
  /** 占窗口的百分比，0–100 以上都可能。窗口未知时为空。 */
  percent: number | null;
  segments: ContextSegments;
  /** 本次会话主代理与已记录的子代理累计计费 token（输入 + 输出 + 缓存读写）。无用量时为空。 */
  sessionTokens: number | null;
  /** 主代理提示词缓存命中率 0–1；提供方既不上报缓存读取也不上报写入时为空。 */
  cacheHitRate: number | null;
  /** 本次运行累计的输出速度（tokens/秒，不含首字等待）；还没测到用量或耗时时为空。 */
  outputSpeed: number | null;
  /** 模型自身的上下文窗口(不受对话上限影响);未知时为空。 */
  modelContextWindow?: number | null;
  /** 这个对话生效的上下文上限(token);没有上限时为空。 */
  contextLimit?: number | null;
  /** 占用超过这个 token 数时会自动压缩;压缩关闭或窗口未知时为空。 */
  compactAt?: number | null;
  asyncCompactAt?: number | null;
  asyncCompaction?: AsyncCompactionUpdate | null;
}

export interface AppState {
  session: SessionSnapshot;
  context: ContextUsage;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  /** 当前对话的 agent 树，供重启或渲染层重载后回填。 */
  agents?: AgentInfo[];
  /** 当前对话的后台命令，供重启或渲染层重载后回填。 */
  backgroundShells?: BackgroundShellItem[];
}

export const subagentKinds = ["explore", "general"] as const;

export type SubagentKind = (typeof subagentKinds)[number];

/** agent 树 API 的工具名；root 与子代理共享。 */
export const agentToolNames = ["spawn_agent", "send_message", "followup_task"] as const;

export function isAgentToolName(name: string): boolean {
  return (agentToolNames as readonly string[]).includes(name);
}

export const agentStatuses = ["idle", "running", "paused", "completed", "failed", "aborted"] as const;

export type AgentStatus = (typeof agentStatuses)[number];

/** running 和 paused 都占着一个未结束的回合：暂停的代理只是停在工具调用之前，会话还在。 */
export function isAgentBusy(status: AgentStatus): boolean {
  return status === "running" || status === "paused";
}

/** 用户能对单个子代理做的操作；pause 在下一次工具调用前生效。 */
export const agentControlActions = ["pause", "resume", "cancel"] as const;

export type AgentControlAction = (typeof agentControlActions)[number];

/** 一个代理会话累计计费的 token。 */
export interface AgentUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
}

export const emptyAgentUsage: Readonly<AgentUsage> = Object.freeze({
  input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0,
});

/** 已累计的运行耗时：不含暂停和排队等待，运行中再加上当前这一段。 */
export function agentElapsedMs(agent: Pick<AgentInfo, "activeMs" | "runningSince">, now: number): number {
  return agent.activeMs + (agent.runningSince === null ? 0 : Math.max(0, now - agent.runningSince));
}

/** root 是对话主代理；其余是子代理树里的节点。 */
export type AgentKind = SubagentKind | "root";

/** 控制面维护的一个常驻 agent 的快照；子代理是独立会话，完成后仍可继续收消息。 */
export interface AgentInfo {
  /** 旧版未保存独立会话，仅能恢复任务、步骤摘要和结论。 */
  historyIncomplete?: boolean;
  /** agent 标识，也是子代理目标寻址的首选 id。 */
  id: string;
  /** 父 agent 的 id；root 为 null。 */
  parentId: string | null;
  /** 树内路径，如 /root/backend/database。 */
  path: string;
  /** 路径最后一段的展示名。 */
  name: string;
  kind: AgentKind;
  customProfile?: CustomSubagentIdentity;
  status: AgentStatus;
  /** root 为 0，子代理逐层 +1。 */
  depth: number;
  /** 最近一次任务的目标摘要。 */
  task: string;
  /** 已经跑过的工具步骤；控制面保留最近若干条。 */
  steps: ToolStep[];
  /** 是否可能改动了工作区，供 Git 刷新和 Goal 修订判断。 */
  mutated: boolean;
  /** 最近一次回合的最终结论。 */
  finalText: string | null;
  /** 最近一次失败原因。 */
  error: string | null;
  /** 累计 token；root 不统计。 */
  usage: AgentUsage;
  /** Output tokens/s for this agent's last measured assistant response, excluding time to first output. */
  outputSpeed?: number;
  /** 已结束的运行片段累计耗时（毫秒）。 */
  activeMs: number;
  /** 当前运行片段的开始时间；不在运行（含暂停、排队）时为 null。 */
  runningSince: number | null;
  /** 已请求暂停但当前模型输出还没结束；到下一次工具调用前才会真正停下。 */
  pauseRequested: boolean;
  /** 派生时从模型池里选定的模型；缺省表示沿用父代理的模型。 */
  model?: ModelRef | null;
  /** Requested at spawn. Omitted to inherit on session creation. */
  thinkingLevel?: ThinkingLevel;
  /** Vela effort in the created session, including Ultra. */
  effectiveThinkingLevel?: ThinkingLevel;
  createdAt: number;
  updatedAt: number;
}

export interface ToolStep {
  id: string;
  name: string;
  summary: string;
  status: "running" | "done" | "error";
}

/** update_plan 提交的一条执行项；界面据此渲染图标与引导线。 */
export interface ToolPlanItem {
  text: string;
  status: ExecutionItemStatus;
}

/** 一条工具调用在对话里展示的内容。正文已经截断；steps 只保留最近若干条。 */
export interface ToolActivity {
  /** 有界、经校验的结构化结果；缺失时沿用 body 原文。 */
  presentation?: ToolPresentation;
  /** MCP identity for the tool card and restored history. */
  mcp?: { server: string; tool: string };
  /** bash 要执行的命令 */
  command?: string;
  /** read / edit / write 的文件路径 */
  path?: string;
  /** bash 输出、read 的文件正文，或失败原因 */
  body?: string;
  /** edit / write 的展示用 diff。行首是 +、- 或空格，后面跟行号。 */
  diff?: string;
  /** update_plan 的结构化执行清单 */
  plan?: ToolPlanItem[];
  /** submit_outcome 的需求归属，事实由本轮工具记录推导。 */
  outcome?: OutcomeSubmission;
  /** recommend_actions 的推荐操作，界面在本轮回复末尾渲染成卡片。 */
  recommendedActions?: RecommendedActions;
  /** show_visual 的内联 HTML/CSS/SVG 可视化演示片段。 */
  visual?: VisualDemo;
  /** 本次发给子代理的原始 task / message；body 单独存放本次调用返回的文本。 */
  agentPrompt?: string;
  /** task 子代理类型 */
  agent?: SubagentKind;
  customProfile?: CustomSubagentIdentity;
  /** 常驻子代理的 id 和路径，供界面把卡片关联到 agent 列表。 */
  agentId?: string;
  agentPath?: string;
  /** spawn_agent 时从模型池选定的模型；没选（沿用父代理）时缺省。 */
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  /** task 子代理已经跑过的工具步骤 */
  steps?: ToolStep[];
  /** task 是否可能改动了工作区，供 Git 刷新判断 */
  mutated?: boolean;
  /** edit / write 的参数还在流式生成时的实时行数；参数完整、开始执行后不再带这个字段。 */
  streaming?: { added: number; removed: number };
}

export interface DelegatedFileEdit {
  agentId: string;
  toolCallId: string;
  path: string;
  diff?: string;
}

/** The SDK arguments and, once recorded, the result of one original call. */
export interface ToolCallRecord {
  arguments: unknown;
  result?: unknown;
}

export interface ToolTrace {
  /** Assistant entry that declared this call, even when a provider reuses its call ID. */
  sourceEntryId?: string;
  /** A result was observed for this call, independently of whether it succeeded. */
  resultRecorded?: boolean;
  id: string;
  name: string;
  status: "running" | "done" | "error";
  activity: ToolActivity;
  delegatedEdits?: DelegatedFileEdit[];
}

/** 持久化会话恢复出的历史消息,结构与渲染层 UiMessage 对齐。 */
export interface TranscriptTool extends ToolTrace {
  status: "done" | "error";
}

export interface TranscriptMessage {
  /** Original SDK message timestamp, when supplied on an owned trace read. */
  sourceTimestamp?: number;
  /** Sender of an attributed subagent input: "user" or the sending agent's absolute path. */
  inputSender?: string;
  rootToolCallId?: string;
  id: string;
  /** Session entry the message was read from; absent for messages that were never persisted. */
  entryId?: string;
  role: "user" | "assistant";
  /** assistant 消息实际来源的 SDK 模型标识；旧历史可能没有。 */
  model?: string;
  provider?: string;
  modelName?: string;
  runningSummaries?: RunningSummaryMarker[];
  textPositions?: AssistantTextPosition[];
  turnFailed?: boolean;
  text: string;
  thinking: string;
  tools: TranscriptTool[];
  /** role 为 user 时随消息发出的图片附件。 */
  images?: ImageAttachment[];
  /** 这条 assistant 消息里 <proposed_plan> 对应的 revision id；用于历史里的 Plan Preview。 */
  planIds?: string[];
  /** 这条消息写入会话文件的时间(毫秒);没有持久化条目时为 null。 */
  timestamp: number | null;
  /** 主进程记录并持久化的整轮处理时间。 */
  turnStartedAt?: number;
  turnCompletedAt?: number;
  /** 用户中途停止了这一轮。 */
  turnStopped?: boolean;
}

/** 回到某个检查点（撤销其后各轮）能否安全执行，以及会影响什么。 */
export interface CheckpointRestorePreview {
  available: boolean;
  /** 不可用的原因，例如文件在之后被手动修改，或这轮没有完整的文件检查点。 */
  reason?: string;
  /** 会被移除的轮数。 */
  removedTurns: number;
  /** 会被恢复的工作区相对路径。 */
  files: string[];
}

/** 检查点时间轴上的一轮；turnIndex 与 branchConversation / rewindConversation 一致。 */
export interface ConversationCheckpoint {
  turnIndex: number;
  text: string;
  timestamp: number | null;
  /** 这一轮开始时记录的文件检查点改了哪些文件；排队消息与上一轮共用检查点时为 null。 */
  changedFiles: string[] | null;
  /** 回到这一轮之后；最后一轮就是当前状态，为 null。 */
  restore: CheckpointRestorePreview | null;
}

export interface CheckpointTimeline {
  conversationId: string;
  /** 回到对话开始之前；还没有消息时为 null。 */
  start: CheckpointRestorePreview | null;
  turns: ConversationCheckpoint[];
}

/** 把对话导出成可分享的文档：Markdown 或单文件 HTML，可附带轨迹和文件 diff，便于写复盘。 */
export interface ConversationExportOptions {
  format: "markdown" | "html";
  /** 附上模型请求表和轨迹时间线。 */
  includeTrace: boolean;
  /** 附上思考过程；默认不导出。 */
  includeThinking: boolean;
  /** 附上 edit / write 工具产生的文件 diff。 */
  includeDiffs: boolean;
}

export interface ConversationExportResult {
  path: string;
}

/** 检查点占用的磁盘空间；多个对话共用的同一份文件内容只算一次。 */
export interface CheckpointStorageUsage {
  bytes: number;
  conversations: number;
  points: number;
}

/** 检查点的保留策略：每个对话保留最近的若干轮，所有对话合计的不同文件版本不超过上限。 */
export const checkpointRetention = { maxPointsPerConversation: 50, maxBytes: 4 * 1024 ** 3 } as const;

export interface CheckpointCleanResult {
  freedBytes: number;
  removedPoints: number;
  usage: CheckpointStorageUsage;
}

/** 文件检查点的全局开关；关闭后新的轮次不再记录文件，已有记录保留。 */
export interface CheckpointSettings {
  enabled: boolean;
}

export const defaultCheckpointSettings: Readonly<CheckpointSettings> = Object.freeze({ enabled: true });

/** 解析并校验设置；非法输入抛错。 */
export function parseCheckpointSettings(raw: unknown): CheckpointSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("检查点设置不正确");
  const { enabled } = raw as Record<string, unknown>;
  if (typeof enabled !== "boolean") throw new Error("检查点开关必须是布尔值");
  return { enabled };
}

/** 读取磁盘上的设置：损坏时回到默认（开启），不会悄悄丢掉回退能力。 */
export function readCheckpointSettings(raw: unknown): CheckpointSettings {
  try { return parseCheckpointSettings(raw); } catch { return { ...defaultCheckpointSettings }; }
}

/** 删除某个对话的检查点记录后的结果。 */
export interface CheckpointDeleteResult {
  removedPoints: number;
  freedBytes: number;
}

/** 从检查点分叉；restoreFiles 会把工作区文件恢复到这一轮之后，原对话后续轮次的改动随之撤销。 */
export interface BranchConversationOptions {
  restoreFiles?: boolean;
  /** Seal the branch with the current defaults on its next send instead of copying the source's locked prompt. */
  latestPrompt?: boolean;
}

export type AgentStreamEvent =
  | TraceUpdate
  | AsyncCompactionStreamEvent
  | { type: "state"; state: AppState }
  | { type: "session_history"; conversationId: string; messages: TranscriptMessage[] | null; removed?: true }
  | { type: "text_delta"; conversationId: string; delta: string }
  | { type: "thinking_delta"; conversationId: string; delta: string }
  /** agent 循环每一步都是一条独立的 assistant 消息;该事件标记一条新消息开始,渲染层据此另起一块。 */
  | { type: "assistant_start"; conversationId: string; model?: string; provider?: string; modelName?: string }
  /** 更新/结束时补齐这条 assistant 消息的来源，不创建新消息。 */
  | { type: "assistant_update" | "assistant_end"; textPositions?: AssistantTextPosition[]; turnFailed?: boolean; turnStopped?: boolean; conversationId: string; model?: string; provider?: string; modelName?: string }
  | ({ type: "running_summary"; conversationId: string } & RunningSummaryMarker)
  | { type: "tool_start"; sourceEntryId?: string; conversationId: string; toolCallId: string; toolName: string; activity: ToolActivity }
  | { type: "tool_output"; conversationId: string; toolCallId: string; activity: ToolActivity }
  | { type: "tool_end"; conversationId: string; toolCallId: string; toolName: string; isError: boolean; activity: ToolActivity }
  /** 常驻 agent 树的完整快照；每次状态、步骤或结论变化时推送。 */
  | { type: "agents"; conversationId: string; agents: AgentInfo[] }
  /** 后台命令的完整快照；命令启动或结束时推送。 */
  | { type: "background_shells"; conversationId: string; shells: BackgroundShellItem[] }
  /** 某个子代理自己的运行流；带 agentId，供右侧 Agent Pane 实时渲染。 */
  | { type: "agent_event"; conversationId: string; agentId: string; event: AgentRuntimeStreamEvent }
  | { type: "user_message"; conversationId: string; text: string; interruptsTurn?: boolean }
  /** Plan 模式输出的 <proposed_plan> 块，流式解析成独立事件。 */
  | { type: "proposed_plan_start"; conversationId: string; planId: string; revision: number }
  | { type: "proposed_plan_delta"; conversationId: string; planId: string; delta: string }
  | { type: "proposed_plan_end"; conversationId: string; plan: ProposedPlanItem }
  | { type: "error"; conversationId: string; message: string };

/** 子代理会话的实时事件；形状与主对话一致，只是用 agentId 代替 conversationId。 */
export type AgentRuntimeStreamEvent =
  | { type: "user_message"; text: string; inputSender?: string; sourceTimestamp?: number; rootToolCallId?: string }
  | { type: "assistant_start"; model?: string; provider?: string; modelName?: string; sourceTimestamp?: number }
  | { type: "assistant_update" | "assistant_end"; textPositions?: AssistantTextPosition[]; turnFailed?: boolean; turnStopped?: boolean; model?: string; provider?: string; modelName?: string; sourceTimestamp?: number }
  | { type: "text_delta"; delta: string }
  | { type: "thinking_delta"; delta: string }
  | ({ type: "running_summary" } & RunningSummaryMarker)
  | { type: "tool_start"; sourceEntryId?: string; toolCallId: string; toolName: string; activity: ToolActivity }
  | { type: "tool_output"; toolCallId: string; activity: ToolActivity }
  | { type: "tool_end"; toolCallId: string; toolName: string; isError: boolean; activity: ToolActivity; rootToolCallId?: string }
  | { type: "error"; message: string };

// ---------- Workspace ----------

export interface WorkspaceRecent {
  /** 主要文件夹:同时是会话 cwd 与工作区的身份。 */
  path: string;
  name: string;
  /** 用户自定义的显示名;没有时界面用 name。 */
  displayName?: string;
  lastUsedAt: number;
  /** 主要文件夹之外的附加文件夹(按添加顺序)。 */
  folders?: string[];
}

/** 一个工作区除主要文件夹外最多可附加的文件夹数。 */
export const maxWorkspaceFolders = 10;

/** 编辑一个工作区。path 可以是它的主要文件夹或任一附加文件夹。 */
export interface WorkspaceUpdateInput {
  path: string;
  /** 自定义显示名;null 或与主要文件夹同名时恢复默认。 */
  name: string | null;
  /** 工作区的全部文件夹,第一个是主要文件夹。 */
  folders: string[];
}

export interface WorkspaceState {
  /** 当前工作区的主要文件夹;agent、git、终端都以它为根。 */
  current: string | null;
  /** 当前目录是会话的 worktree 时,它所属的仓库(工作区身份);否则为 null。 */
  repository?: string | null;
  /** 当前工作区的附加文件夹,不含主要文件夹;未选择工作区时为空。 */
  folders: string[];
  recents: WorkspaceRecent[];
}

export type ExecutionEnvironmentKind = "local" | "sandbox" | "remote" | "worktree";

/** 当前已实现、可以切换的执行环境(沙箱/远程仍是占位)。 */
export type SelectableEnvironmentKind = "local" | "worktree";

export interface ExecutionEnvironment {
  kind: ExecutionEnvironmentKind;
  label: string;
  path: string;
  available: boolean;
  /** worktree 环境:所属仓库与创建时的提交。 */
  worktree?: ConversationWorktree;
}

/** 把 worktree 里的改动交接回本地仓库的结果。 */
export interface WorktreeHandoffResult {
  ok: boolean;
  /** applied=已应用;empty=没有改动;conflict=本地有冲突,什么都没动;error=其他失败(见 message)。 */
  status: "applied" | "empty" | "conflict" | "error";
  /** 仅 error 时是给人看的原因。 */
  message: string;
  /** 交接的文件数。 */
  files: number;
  /** 无法干净应用时冲突或被占用的文件。 */
  conflicts: string[];
}

export interface WorktreeRemoveResult {
  ok: boolean;
  message: string;
  /** 因为还有未交接的改动而被拒绝时的文件数。 */
  changeCount: number | null;
}

export interface WorkspaceEvent {
  type: "changed";
  workspace: WorkspaceState;
  environment: ExecutionEnvironment | null;
}

// ---------- Git ----------

export interface GitRepoInfo {
  /** 仓库根目录,可能与工作区不同(工作区可以是仓库子目录) */
  root: string;
  name: string;
  remoteUrl: string | null;
  /** 工作区相对仓库根的子目录;工作区即仓库根时为 null */
  subdir: string | null;
  /** 仓库是否还没有初始提交 */
  empty: boolean;
}

/** 冲突状态单独表达,便于界面区分文本冲突与其他文件变化。 */
export type GitFileStatus =
  | "modified"
  | "added"
  | "deleted"
  | "renamed"
  | "untracked"
  | "conflicted";

/** 改动所在区域:索引(已暂存)或工作区(未暂存)。 */
export type GitChangeScope = "index" | "worktree";

export interface GitFileChange {
  /** 相对仓库根目录的路径 */
  path: string;
  oldPath: string | null;
  /** 综合展示状态,冲突优先 */
  status: GitFileStatus;
  /** 索引区改动状态;没有索引改动时为 null */
  indexStatus: GitFileStatus | null;
  /** 工作区改动状态;没有工作区改动时为 null */
  worktreeStatus: GitFileStatus | null;
  addedLines: number;
  deletedLines: number;
  indexAddedLines: number;
  indexDeletedLines: number;
  worktreeAddedLines: number;
  worktreeDeletedLines: number;
}

export interface GitRemote {
  name: string;
  fetchUrl: string;
  pushUrl: string;
  /** 能识别为 github.com 仓库时的 owner/repo;否则为 null */
  slug: string | null;
}

export interface GitIdentity {
  name: string | null;
  email: string | null;
  /** 姓名和邮箱都能解析到时为真 */
  configured: boolean;
}

/** 进行中的 Git 操作;首期只用于识别并限制普通提交流程。 */
export type GitInProgressOperation = "merge" | "rebase" | "cherry-pick" | "revert";

export interface GitOperationState {
  kind: GitInProgressOperation;
  conflictedPaths: string[];
}

export interface GitStatusSnapshot {
  /** Workspace directory used to collect this snapshot. Older cached snapshots may omit it. */
  workspace?: string;
  /** null 表示当前工作区不是 Git 仓库 */
  repo: GitRepoInfo | null;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  detached: boolean;
  files: GitFileChange[];
  addedLines: number;
  deletedLines: number;
  /** 最近一次成功 Fetch 的时间(毫秒);从未成功时为 null */
  lastFetchAt: number | null;
  /** 进行中的 merge/rebase/cherry-pick/revert */
  operation: GitOperationState | null;
  identity: GitIdentity;
  remotes: GitRemote[];
}

export interface BranchSummary {
  name: string;
  current: boolean;
  remote: boolean;
  /** 本地分支的 upstream;远程分支为 null */
  upstream: string | null;
  /** 已被某个 worktree 检出时,该 worktree 的路径 */
  worktreePath: string | null;
  lastCommitSha: string | null;
  lastCommitAt: number | null;
}

export interface GitEvent {
  type: "status-changed";
  /** 状态来源工作区路径;旧事件可能缺失 */
  workspace?: string | null;
}

// ---------- 版本控制:提交与历史 ----------

export type GitRefKind = "head" | "local" | "remote" | "tag";

export interface GitRefLabel {
  name: string;
  kind: GitRefKind;
}

export interface GitCommitSummary {
  sha: string;
  shortSha: string;
  parents: string[];
  subject: string;
  authorName: string;
  authorEmail: string;
  authorAt: number;
  committerName: string;
  committerAt: number;
  refs: GitRefLabel[];
  /** 相对 upstream 是否已推送;没有 upstream 时为 null */
  pushed: boolean | null;
  /** 父提交在本地缺失(浅克隆边界) */
  boundary: boolean;
}

export type GitGraphScope = "current" | "all-local";

export interface GitGraphQuery {
  scope: GitGraphScope;
  limit: number;
  skip: number;
  /** 续页时传入上一页的 snapshotId,保持同一历史快照 */
  snapshotId?: string | null;
}

/** 一次提交图的快照分页;同一 snapshotId 内分页保持拓扑一致。 */
export interface GitGraphSlice {
  snapshotId: string;
  commits: GitCommitSummary[];
  hasMore: boolean;
  /** 页尾仍未加载的父提交,用于延续标记 */
  pendingParents: string[];
  /** 因浅克隆缺失的历史边界 */
  shallowBoundary: string[];
}

export interface GitCommitSearchResult {
  commits: GitCommitSummary[];
  hasMore: boolean;
}

export interface GitCommitFileChange {
  path: string;
  oldPath: string | null;
  status: GitFileStatus;
  addedLines: number;
  deletedLines: number;
}

export interface GitCommitDetail {
  commit: GitCommitSummary;
  body: string;
  files: GitCommitFileChange[];
  diff: string;
  /** diff 超过上限被截断,只包含前一部分文件 */
  diffTruncated?: boolean;
  /** 本次 Diff 的相对父提交;根提交为 null */
  parentSha: string | null;
  isRoot: boolean;
  /** 供 Merge 提交切换父提交 */
  parents: string[];
}

// ---------- 版本控制:同步与提交操作 ----------

export interface GitRemoteTarget {
  remote: string;
  branch: string;
}

export interface GitCommitInput {
  title: string;
  body: string;
  /** 为真时先暂存这些路径再提交(「全部暂存并提交」);普通提交为 null */
  stagePaths: string[] | null;
  /** 为真时修正最近一次提交,而不是新建提交(CT-04) */
  amend?: boolean;
}

export interface GitCommitResult {
  ok: boolean;
  sha: string | null;
  shortSha: string | null;
  branch: string | null;
  /** 失败原因或 hook 输出摘要 */
  message: string;
  /** 命令原始输出,供展开查看 */
  output: string;
  /** amend 时被修正的提交 SHA;普通提交为 null */
  amendedSha?: string | null;
  /** amend 时被修正的提交此前是否已推送到 upstream;未知为 null */
  amendedPushed?: boolean | null;
}

/** 撤销最近一次提交时文件变化的保留位置(CT-05)。 */
export type GitUndoCommitMode = "keep-index" | "keep-worktree";

export interface GitUndoCommitInput {
  mode: GitUndoCommitMode;
}

export interface GitUndoCommitResult {
  ok: boolean;
  /** 被撤销的提交 */
  sha: string | null;
  shortSha: string | null;
  subject: string | null;
  mode: GitUndoCommitMode;
  message: string;
}

/** Push 被拒绝时的分类,便于给出具体恢复动作。 */
export type GitPushOutcome =
  | "ok"
  | "up-to-date"
  | "network"
  | "auth"
  | "permission"
  | "protected"
  | "stale"
  | "failed"
  | "unconfirmed";

export interface GitPushInput {
  remote: string;
  branch: string;
  /** 首次发布时建立 upstream */
  setUpstream: boolean;
}

export interface GitSyncResult {
  outcome: GitPushOutcome;
  ok: boolean;
  message: string;
  /** 结果已通过网络/远程引用核对;超时或取消后为 false */
  confirmed: boolean;
  remote: string | null;
  branch: string | null;
}

export interface GitFetchResult {
  ok: boolean;
  remote: string;
  at: number;
  message: string;
}

export type GitPullOutcome =
  | "fast-forward"
  | "up-to-date"
  | "diverged"
  | "dirty"
  | "failed"
  | "merged"
  | "rebased"
  | "conflicted"
  | "in-progress";

export interface GitPullResult {
  outcome: GitPullOutcome;
  ok: boolean;
  message: string;
  /** 实际使用的同步策略;缺省视为 ff-only */
  strategy?: GitPullStrategy;
  /** 出现冲突需要按冲突流程处理 */
  conflicted?: boolean;
  conflictedPaths?: string[];
  /** 命令结束后仍进行中的 Git 操作 */
  operation?: GitOperationState | null;
}

// ---------- 版本控制:代码块暂存与差异显示 (P1) ----------

/** 代码块操作方向:暂存到索引 / 从索引取消暂存 / 丢弃工作区内容。 */
export type GitHunkAction = "stage" | "unstage" | "discard";

export interface GitHunkApplyInput {
  /** 相对仓库根的单个文件路径 */
  path: string;
  action: GitHunkAction;
  /**
   * 由选中代码块组成的单文件补丁(unified diff,含文件头)。
   * 服务端会重新读取该文件的最新 Diff,确认补丁是当前内容的子集后才应用,
   * 内容已变化时拒绝执行并要求刷新。
   */
  patch: string;
}

/** Diff 显示选项:只影响展示与代码块选择,不改变实际提交内容。 */
export interface GitDiffOptions {
  /** 忽略空白差异(展示层使用 git -w 输出) */
  ignoreWhitespace?: boolean;
}

// ---------- 版本控制:远程管理 (P1) ----------

export interface GitRemoteInput {
  name: string;
  url: string;
  /** 仅为 push 单独配置的 URL;为空时与 fetch URL 相同 */
  pushUrl?: string | null;
}

export interface GitRemoteChange {
  ok: boolean;
  message: string;
  remotes: GitRemote[];
}

/** 分支与上游的跟踪关系;清除时 upstream 为 null。 */
export interface GitUpstreamInput {
  branch: string;
  /** 形如 origin/main;null 表示取消跟踪 */
  upstream: string | null;
}

// ---------- 版本控制:分支维护与比较 (P1) ----------

export interface GitBranchDetail {
  name: string;
  current: boolean;
  upstream: string | null;
  /** 已被其他 worktree 检出时的路径 */
  worktreePath: string | null;
  /** 已合入的目标(upstream 或当前 HEAD);未合并为 null */
  mergedInto: string | null;
  /** 相对 upstream 或同名远程分支的未推送提交数;无法判断为 null */
  unpushedCount: number | null;
  /** 同名远程分支(用于分别处理本地/远程删除) */
  remoteBranch: { remote: string; branch: string } | null;
  lastCommitSha: string | null;
  lastCommitAt: number | null;
  /** 只有一个提交且没有父提交(撤销等操作会清空历史) */
  rootCommit: boolean;
  subject: string | null;
}

export interface GitBranchDeleteInput {
  name: string;
  /** 已合并或用户确认后强制删除 */
  force?: boolean;
  /** 同时删除远程同名分支;必须显式指定远程 */
  remote?: string | null;
}

export interface GitBranchDeleteResult {
  ok: boolean;
  message: string;
  deletedLocal: boolean;
  deletedRemote: boolean;
}

export interface GitCompareCommit {
  sha: string;
  shortSha: string;
  subject: string;
  authorName: string;
  authorAt: number;
}

export interface GitCompareFile {
  path: string;
  oldPath: string | null;
  status: GitFileStatus;
  addedLines: number;
  deletedLines: number;
}

/** 任意两个 ref(分支名或提交 SHA)之间的差异;方向固定为 base → head。 */
export interface GitCompareResult {
  base: string;
  head: string;
  baseSha: string | null;
  headSha: string | null;
  mergeBase: string | null;
  commits: GitCompareCommit[];
  files: GitCompareFile[];
  fileCount: number;
  addedLines: number;
  deletedLines: number;
  /** base...head 的完整 Diff,供逐文件查看 */
  diff: string;
  diffTruncated: boolean;
  error: string | null;
}

// ---------- 版本控制:冲突处理 (P1, CF-01) ----------

export interface GitConflictFile {
  path: string;
  /** 共同祖先版本(:1);不存在时为 null */
  base: string | null;
  /** 当前分支版本(:2) */
  ours: string | null;
  /** 合并进来的版本(:3) */
  theirs: string | null;
  /** 工作区当前内容,可能仍带冲突标记 */
  merged: string;
  hasMarkers: boolean;
  binary: boolean;
  /** 编辑结果写入失败等读取状态 */
  error: string | null;
}

export interface GitConflictResolveInput {
  path: string;
  /** 用户确认的合并结果;写入工作区并 git add */
  content: string;
}

export interface GitConflictResolveResult {
  ok: boolean;
  message: string;
  /** 解决后仍未处理的冲突文件数 */
  remaining: number;
}

export type GitOperationControlAction = "continue" | "abort";

export interface GitOperationControlResult {
  ok: boolean;
  action: GitOperationControlAction;
  message: string;
  /** 执行后的真实操作状态:仍进行中(client 需继续处理)或 null(已完成) */
  operation: GitOperationState | null;
  /** 冲突文件数;operation 为 null 时为空数组 */
  conflictedPaths: string[];
}

// ---------- 版本控制:Stash (P1, ST-01) ----------

export interface GitStashEntry {
  /** 形如 stash@{0},可直接作为后续操作的 id */
  id: string;
  index: number;
  message: string;
  /** 创建时所在分支;取不到为 null */
  branch: string | null;
  at: number | null;
  /** 提交对象 SHA,便于定位 */
  sha: string | null;
}

export interface GitStashCreateInput {
  message: string;
  /** 一并保存未跟踪文件 */
  includeUntracked?: boolean;
  /** 只保存指定路径;为空表示全部改动 */
  paths?: string[] | null;
}

export interface GitStashCreateResult {
  ok: boolean;
  message: string;
  stash: GitStashEntry | null;
  /** 没有可保存的改动 */
  empty: boolean;
}

export type GitStashApplyMode = "apply" | "pop";

export interface GitStashApplyInput {
  id: string;
  mode: GitStashApplyMode;
}

export interface GitStashApplyResult {
  ok: boolean;
  message: string;
  /** 应用后出现冲突 */
  conflicted: boolean;
  conflictedPaths: string[];
  /** pop 失败时 stash 条目保留,供用户继续处理 */
  kept: boolean;
}

// ---------- 版本控制:Worktree (P1, WT-01) ----------

export interface GitWorktreeInfo {
  path: string;
  /** 是否为当前工作区所在路径 */
  current: boolean;
  bare: boolean;
  detached: boolean;
  locked: boolean;
  /** git 认为可以清理(目录已缺失) */
  prunable: boolean;
  /** 目录已不存在 */
  missing: boolean;
  /** 位于 Vela 受管 worktree 根目录下 */
  managed: boolean;
  head: string | null;
  shortHead: string | null;
  branch: string | null;
  /** 未提交改动的文件数;目录缺失时为 null */
  changeCount: number | null;
  /** 未跟踪文件数,便于判断清理影响 */
  untrackedCount: number | null;
}

export interface GitWorktreeCreateInput {
  /** 目标分支;newBranch 为真时是待创建的分支名 */
  branch: string;
  /** 为真时基于 startPoint 创建新分支 */
  newBranch: boolean;
  startPoint?: string | null;
  /** 目标路径;为空时由服务端在受管目录下生成 */
  path?: string | null;
}

export interface GitWorktreeCreateResult {
  ok: boolean;
  message: string;
  path: string | null;
  branch: string | null;
}

export interface GitWorktreeRemoveInput {
  path: string;
  /** 目录有未保存内容时必须显式确认;为假时拒绝删除并报告状态 */
  force?: boolean;
}

export interface GitWorktreeRemoveResult {
  ok: boolean;
  message: string;
  /** 因存在未保存内容而未删除 */
  blocked: boolean;
  changeCount: number | null;
}

export interface GitWorktreePruneResult {
  ok: boolean;
  message: string;
  /** 被清理的记录 */
  pruned: string[];
}

// ---------- 版本控制:历史操作 (P2, HI-02–HI-04) ----------

/** 从指定提交创建分支:只新增引用,不移动 HEAD,也不改动工作区。 */
export interface GitBranchAtInput {
  name: string;
  /** 起点提交(必填);不改变当前 HEAD 与未提交内容 */
  startPoint: string;
  /** 创建后是否切换过去;默认 false */
  checkout?: boolean;
}

export interface GitBranchAtResult {
  ok: boolean;
  message: string;
  branch: string;
  startPoint: string;
  startShortSha: string | null;
  /** 创建后是否已切换(未切换时当前分支与未提交内容不变) */
  checkedOut: boolean;
  currentBranch: string | null;
  currentHead: string | null;
  /** 未提交改动是否原样保留 */
  worktreeUntouched: boolean;
  changeCount: number;
}

export type GitHistoryAction = "revert" | "cherry-pick";

export interface GitHistoryOpInput {
  action: GitHistoryAction;
  /** 要撤销或拣选的提交 */
  sha: string;
  /** Revert 合并提交时指定的父提交序号(1 起);非合并提交必须为空 */
  mainline?: number | null;
}

export interface GitHistoryCommitRef {
  sha: string;
  shortSha: string;
  subject: string;
  authorName: string;
  authorAt: number;
}

/** 执行前的范围预览:改哪些文件、落在哪个分支、是否需要处理冲突。 */
export interface GitHistoryOpPreview {
  action: GitHistoryAction;
  commit: GitHistoryCommitRef;
  /** 当前分支(操作目标);detached 时为 null */
  branch: string | null;
  head: string | null;
  isMerge: boolean;
  parents: string[];
  /** revert: 会被回退的文件;cherry-pick: 会被引入的文件 */
  files: GitCommitFileChange[];
  fileCount: number;
  addedLines: number;
  deletedLines: number;
  /** 工作区/索引是否有未提交改动 */
  dirty: boolean;
  /** 该提交是否已经在当前分支上(重复操作提示) */
  alreadyApplied: boolean;
  /** 可执行;为假时 reason 说明原因 */
  ok: boolean;
  reason: string | null;
  error: string | null;
}

export interface GitHistoryOpResult {
  ok: boolean;
  action: GitHistoryAction;
  message: string;
  /** 新产生的撤销/拣选提交 */
  sha: string | null;
  shortSha: string | null;
  /** 需要用户继续处理的冲突 */
  conflicted: boolean;
  conflictedPaths: string[];
  operation: GitOperationState | null;
  output: string;
}

// ---------- 版本控制:提交整理与 Reflog (P2, CT-06/HI-06) ----------

export type GitRewriteAction = "fixup" | "squash";

export interface GitRewriteCommitRef {
  sha: string;
  shortSha: string;
  subject: string;
  authorName: string;
  authorAt: number;
}

export interface GitRewritePreviewInput {
  action: GitRewriteAction;
  /** 被整理的提交(会并入目标提交,自身消失) */
  sourceSha: string;
  /** 保留的目标提交;必须与 source 同分支且早于 source */
  targetSha: string;
  /** squash 的新提交信息;为空表示沿用目标提交信息 */
  message?: string | null;
}

export interface GitRewritePreview {
  action: GitRewriteAction;
  source: GitRewriteCommitRef;
  target: GitRewriteCommitRef;
  branch: string | null;
  head: string | null;
  /** 会被重写的提交(含 source,不含 target 之前的历史) */
  rewritten: GitRewriteCommitRef[];
  rewrittenCount: number;
  /** 其中已经推送到 upstream 的提交数 */
  pushedCount: number;
  /** 有未提交改动时先要求处理 */
  dirty: boolean;
  /** 预览是否可执行;为假时 reason 说明原因 */
  ok: boolean;
  reason: string | null;
  /** 整理后的预期提交数(相对当前) */
  expectedCount: number;
  error: string | null;
}

export interface GitRewriteInput extends GitRewritePreviewInput {}

export interface GitRewriteResult {
  ok: boolean;
  action: GitRewriteAction;
  message: string;
  head: string | null;
  shortHead: string | null;
  rewrittenCount: number;
  /** 历史被重写且含已推送提交:需要另行同步(SY-04),不自动强推 */
  pushedCount: number;
  output: string;
}

/** Reflog 记录(HEAD 引用日志),用于恢复被 reset/重写丢失的提交。 */
export interface GitReflogEntry {
  /** 形如 HEAD@{3},可直接作为恢复目标 */
  id: string;
  index: number;
  sha: string;
  shortSha: string;
  /** commit / reset / rebase (finish) / checkout 等 reflog 动作 */
  action: string;
  message: string;
  at: number | null;
  /** 从当前 HEAD 可达 */
  reachable: boolean;
  /** 是否就是当前 HEAD */
  current: boolean;
  /** 该提交是否被某个分支或 tag 引用 */
  refs: string[];
}

export interface GitReflogQuery {
  limit?: number | null;
  /** 匹配动作、说明、SHA 或引用 */
  text?: string | null;
}

export interface GitReflogSnapshot {
  entries: GitReflogEntry[];
  /** 匹配条件的记录总数 */
  total: number;
  truncated: boolean;
  head: string | null;
  branch: string | null;
  error: string | null;
}

/**
 * 恢复方式:
 * - branch: 从目标提交新建分支(优先方案,不移动现有引用);
 * - reset-soft: 移动当前分支到目标,文件变化保留在索引;
 * - reset-mixed: 移动当前分支到目标,文件变化保留在工作区。
 */
export type GitRecoveryMode = "branch" | "reset-soft" | "reset-mixed";

export interface GitRecoveryPreviewInput {
  /** Reflog 条目 id 或提交 SHA */
  target: string;
  mode: GitRecoveryMode;
  /** mode 为 branch 时的新分支名 */
  branchName?: string | null;
}

export interface GitRecoveryPreview {
  target: GitReflogEntry;
  mode: GitRecoveryMode;
  branchName: string | null;
  head: string | null;
  branch: string | null;
  /** 会被移动/新建的引用 */
  refName: string;
  /** 相对当前 HEAD 会被丢弃的提交(reset 模式) */
  discarded: GitRewriteCommitRef[];
  /** 当前未提交改动文件数 */
  changeCount: number;
  /** 恢复后现有内容的保留位置说明 */
  keepNote: string;
  /** 需要用户明确确认(reset 会移动当前分支) */
  requiresConfirm: boolean;
  /** 可执行;为假时 reason 说明原因 */
  ok: boolean;
  reason: string | null;
  error: string | null;
}

export interface GitRecoveryResult {
  ok: boolean;
  mode: GitRecoveryMode;
  message: string;
  head: string | null;
  shortHead: string | null;
  branch: string | null;
  /** branch 模式新建的分支名 */
  createdBranch: string | null;
  /** reset 后保留在当前索引/工作区的文件数 */
  changeCount: number;
  conflictedPaths: string[];
  output: string;
}

// ---------- 版本控制:同步策略与安全强推 (P2, SY-03/SY-04) ----------

export type GitPullStrategy = "ff-only" | "merge" | "rebase";

export interface GitPullInput {
  /** 显式选择同步策略;缺省仍为 P0 的仅快进 */
  strategy: GitPullStrategy;
}

export interface GitForcePushInput {
  remote: string;
  branch: string;
  /** 预览时核对过的远程引用;实际推送前重新 Fetch,变化即拒绝 */
  expectedRemoteSha: string;
}

export interface GitForcePushCommitRef {
  sha: string;
  shortSha: string;
  subject: string;
  authorName: string;
  authorAt: number;
}

/** 显式安全强推前的核对结果:远程是否变化、覆盖了哪些提交。 */
export interface GitForcePushPreview {
  ok: boolean;
  remote: string;
  branch: string;
  localSha: string | null;
  localShortSha: string | null;
  /** 重新 Fetch 后读到的远程引用 */
  remoteSha: string | null;
  /** 本地领先远程的提交(推送后会出现在远程) */
  ahead: GitForcePushCommitRef[];
  /** 远程领先或分叉、会被覆盖的提交 */
  overwritten: GitForcePushCommitRef[];
  /** 完好的快进推送,不需要强推 */
  fastForward: boolean;
  /** 上次预览后远程引用已变化 */
  stale: boolean;
  upstream: string | null;
  message: string;
  error: string | null;
}

export interface GitForcePushResult {
  ok: boolean;
  outcome: GitPushOutcome;
  message: string;
  remote: string | null;
  branch: string | null;
  remoteSha: string | null;
  /** 远程引用已变化,拒绝覆盖 */
  stale: boolean;
  confirmed: boolean;
}

// ---------- 版本控制:Tag 与 Release (P2, RL-01) ----------

export interface GitTagInfo {
  name: string;
  sha: string;
  shortSha: string;
  /** annotated(带 tag 对象与说明) */
  annotated: boolean;
  taggerName: string | null;
  at: number | null;
  subject: string | null;
  message: string | null;
  /** 目标提交所在的分支名(取不到为 null) */
  targetSubject: string | null;
  /** 已推送到某个远程 */
  pushed: boolean | null;
  remotes: string[];
}

export interface GitTagListResult {
  ok: boolean;
  message: string;
  tags: GitTagInfo[];
  total: number;
  truncated: boolean;
}

export interface GitTagCreateInput {
  name: string;
  /** 目标提交;为空表示 HEAD */
  target?: string | null;
  /** 带说明则创建 annotated tag */
  message?: string | null;
  /** 创建后推送;必须显式指定远程 */
  push?: boolean;
  remote?: string | null;
}

export interface GitTagCreateResult {
  ok: boolean;
  message: string;
  tag: GitTagInfo | null;
  pushed: boolean;
  output: string;
}

export interface GitReleaseInfo {
  tagName: string;
  name: string | null;
  url: string;
  draft: boolean;
  prerelease: boolean;
  isLatest: boolean;
  createdAt: number | null;
  publishedAt: number | null;
  body: string;
  author: string | null;
}

export interface GitReleaseListResult {
  ok: boolean;
  message: string;
  ghAvailable: boolean;
  releases: GitReleaseInfo[];
  /** 本地存在但还没有 Release 的 tag */
  tagsWithoutRelease: string[];
}

export interface GitReleaseCreateInput {
  tagName: string;
  name?: string | null;
  body: string;
  draft: boolean;
  prerelease: boolean;
  /** 目标提交;tag 不存在时用于创建 tag */
  target?: string | null;
}

export interface GitReleaseCreateResult {
  ok: boolean;
  message: string;
  release: GitReleaseInfo | null;
}

export interface GitReleaseTagOption {
  name: string;
  sha: string;
  shortSha: string;
  at: number | null;
  subject: string | null;
  /** 已经存在 Release */
  released: boolean;
}

/** AI-12:按指定版本区间收集的可核对数据。 */
export interface GitReleaseNotesScope {
  /** 上一版本 tag;首个版本为 null */
  baseTag: string | null;
  /** 本次发布目标 tag(或计划创建的 tag 名) */
  targetTag: string;
  baseSha: string | null;
  headSha: string | null;
  commits: GitReleaseCommitRef[];
  commitCount: number;
  pullRequests: GitReleasePullRef[];
  contributors: string[];
  fileCount: number;
  addedLines: number;
  deletedLines: number;
  diff: string;
  diffTruncated: boolean;
  /** 上一版本的 Release 说明,供延续风格 */
  previousNotes: string | null;
  /** 人工填写说明:保留其来源 */
  manualNotes: string | null;
  /** 区间数据读取失败的原因;为空表示数据可用 */
  error: string | null;
}

export interface GitReleaseCommitRef {
  sha: string;
  shortSha: string;
  subject: string;
  authorName: string;
  authorAt: number;
  /** 是否为合并提交(避免把 merge 提交当成条目) */
  merge: boolean;
}

export interface GitReleasePullRef {
  number: number;
  title: string;
  author: string | null;
  url: string;
  mergedAt: number | null;
}

// ---------- 版本控制:操作记录 ----------

export type GitOperationType =
  | "stage"
  | "unstage"
  | "discard"
  | "commit"
  | "push"
  | "commit-push"
  | "fetch"
  | "pull"
  | "pr-create"
  | "amend"
  | "undo-commit"
  | "stash"
  | "worktree"
  | "branch"
  | "remote"
  | "conflict"
  | "pr-update"
  | "revert"
  | "cherry-pick"
  | "history-rewrite"
  | "reflog-recover"
  | "force-push"
  | "tag"
  | "release"
  | "pr-review"
  | "pr-merge";

export type GitOperationStepStatus = "pending" | "running" | "success" | "failed" | "skipped";

export interface GitOperationStep {
  id: string;
  label: string;
  status: GitOperationStepStatus;
  detail: string | null;
}

export type GitOperationStatus = "running" | "success" | "failed" | "partial" | "unconfirmed";

export interface GitOperationRecord {
  id: string;
  type: GitOperationType;
  workspace: string | null;
  repoRoot: string | null;
  branch: string | null;
  expectedHead: string | null;
  status: GitOperationStatus;
  steps: GitOperationStep[];
  startedAt: number;
  completedAt: number | null;
  resultSha: string | null;
  resultUrl: string | null;
  prNumber: number | null;
  error: string | null;
}

export interface GitOperationSnapshot {
  running: GitOperationRecord[];
  recent: GitOperationRecord[];
  /** 当前过滤条件下匹配的记录总数;未启用过滤时与 recent 长度一致 */
  total?: number;
}

/** 操作记录检索条件(OP-04);全部为空时返回该工作区的最近记录。 */
export interface GitOperationQuery {
  /** 匹配类型标签、分支、工作区路径、SHA、PR 编号与错误文本 */
  text?: string | null;
  types?: GitOperationType[] | null;
  statuses?: GitOperationStatus[] | null;
  /** 起始时间(毫秒,含) */
  since?: number | null;
  /** 结束时间(毫秒,含) */
  until?: number | null;
  limit?: number | null;
}

/** 当前工作树是否允许改动文件/索引;Agent 执行期间首期只读。 */
export interface GitGuardState {
  agentRunning: boolean;
  conversationId: string | null;
  reason: string | null;
}

// ---------- 版本控制:AI 文案 ----------

export type AiTextKind = "commit" | "pr" | "release";

export type AiTextAction = "generate" | "polish" | "adjust" | "regenerate";

/** 文案格式偏好;默认 plain。 */
export type AiTextStyle = "plain" | "conventional" | "chinese" | "english";

export interface AiTextSnapshot {
  kind: AiTextKind;
  /** 渲染层生成的快照键,用于识别结果是否已失效 */
  key: string;
  workspace: string | null;
  repoRoot: string | null;
  branch: string | null;
  head: string | null;
  /** PR 目标 base */
  base: string | null;
  /** commit 依据的已暂存文件 */
  stagedPaths: string[];
  /** 「全部暂存并提交」准备模式下的拟暂存文件 */
  plannedPaths: string[];
  diff: string;
  diffTruncated: boolean;
  fileCount: number;
  addedLines: number;
  deletedLines: number;
  commits: { sha: string; subject: string }[];
  recentCommitTitles: string[];
  template: string | null;
  taskGoal: string | null;
  userNote: string | null;
  /** 记录过验证命令及结果;无记录时不能把验证写成已完成 */
  verificationNotes: string | null;
  /** AI-12:发布目标 tag / 版本区间起点 / 关联 PR / 上一版说明 / 人工说明 */
  releaseTag?: string | null;
  baseTag?: string | null;
  pullRequests?: { number: number; title: string; author: string | null; url: string }[];
  previousNotes?: string | null;
  manualNotes?: string | null;
  locale: AppLocale;
  style: AiTextStyle;
}

export interface AiTextRequest {
  requestId: string;
  kind: AiTextKind;
  action: AiTextAction;
  snapshot: AiTextSnapshot;
  title: string;
  body: string;
  instruction: string | null;
}

export interface AiTextResult {
  requestId: string;
  title: string;
  body: string;
  modelLabel: string | null;
  /** 实际使用的输入范围描述,如「依据已暂存的 4 个文件」 */
  scopeLabel: string;
  /** 与请求的 snapshot.key 对应,用于过期判断 */
  snapshotKey: string;
  cancelled: boolean;
}

// ---------- 工作区文件预览 ----------

export type WorkspaceFileContentKind = "text" | "image" | "binary" | "missing" | "too-large";

export interface WorkspaceFileContent {
  /** 相对预览基准根(仓库根 ?? 工作区)、以 / 分隔的规范路径;基准根之外的文件为绝对路径 */
  path: string;
  absolutePath: string;
  kind: WorkspaceFileContentKind;
  /** Sandboxed document URL, only for previewable HTML inside a registered workspace folder. */
  htmlPreviewUrl?: string;
  /** text 为文件内容;image 为 data URL;其余为 null */
  content: string | null;
  size: number;
  /** 文本超出单次读取上限被截断 */
  truncated: boolean;
}

export interface WorkspaceFileList {
  root: string;
  files: string[];
  truncated: boolean;
}

export interface WorkspaceSearchMatch {
  path: string;
  line: number;
  text: string;
}

export interface WorkspaceSearchResult {
  query: string;
  matches: WorkspaceSearchMatch[];
  truncated: boolean;
}

// ---------- 集成终端 ----------

export interface TerminalCreateOptions {
  /** 渲染层生成,同一 id 在同一个 webContents 内只会有一个 PTY 会话 */
  id: string;
  cols: number;
  rows: number;
}

export interface TerminalSessionInfo {
  id: string;
  /** 实际启动的 shell 可执行文件路径 */
  shell: string;
  /** shell 启动目录 */
  cwd: string;
}

/** idle 可直接关闭；busy 需渲染层确认；unavailable 不可关闭或询问。 */
export type TerminalCloseStatus = "idle" | "busy" | "unavailable";

/** 终端输出与退出事件,经 terminal:event 推送到渲染层。 */
export type TerminalEvent =
  | { type: "output"; id: string; data: string }
  | { type: "exit"; id: string; exitCode: number; signal: number };

// ---------- Pull Request ----------

export type PrState = "open" | "draft" | "closed" | "merged";

export type PrChecksSummary = "passing" | "failing" | "pending" | "none";

export interface PrSummary {
  number: number;
  title: string;
  url: string;
  state: PrState;
  isDraft: boolean;
  reviewDecision: string | null;
  approvals: number;
  checks: PrChecksSummary;
  baseRefName: string;
  headRefName: string;
  /** 目标仓库 owner/repo */
  baseRepo: string | null;
  /** 来源仓库 owner/repo;与 baseRepo 不同表示来自 fork */
  headRepo: string | null;
  author: string | null;
  labels: string[];
  /** 当前请求的审阅者(含团队) */
  reviewers: string[];
  assignees: string[];
  /** 描述中以 Closes/Fixes 关联、合并后会自动关闭的 Issue 编号 */
  closingIssues: number[];
  updatedAt: number | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  body: string;
}

/** 检查的单项状态;跳过/取消与失败区分。 */
export type PrCheckState = "passing" | "failing" | "pending" | "skipped" | "cancelled" | "unknown";

export interface PrCheckDetail {
  name: string;
  workflow: string | null;
  state: PrCheckState;
  link: string | null;
  description: string | null;
}

/** PR 查询的互斥状态,避免把认证失败当成「暂无 PR」。 */
export type PrAccessState =
  | "ok"
  | "no-pr"
  | "no-gh"
  | "unauthenticated"
  | "permission"
  | "offline"
  | "failed";

export interface PrRepoRef {
  owner: string;
  name: string;
  host: string;
  baseRepo: string;
}

/** fork 工作流里各远程的实际角色(SY-02):来源仓库、目标仓库与推送远程分别识别。 */
export interface PrForkInfo {
  /** PR 目标(base)远程名 */
  baseRemote: string | null;
  /** 目标仓库 owner/repo */
  baseRepo: string | null;
  /** 推送与 PR 来源(head)远程名 */
  headRemote: string | null;
  /** 来源仓库 owner/repo */
  headRepo: string | null;
  /** 来源与目标仓库不同 */
  isFork: boolean;
  /** 已配置的 GitHub 远程;用于在界面里显式选择仓库 */
  remotes: { remote: string; repo: string | null; url: string }[];
}

export interface PullRequestInfo {
  status: PrAccessState;
  ghAvailable: boolean;
  reason: string | null;
  /** 数据已过期(刷新失败时保留上次结果) */
  stale: boolean;
  checkedAt: number;
  pr: PrSummary | null;
  /** 同分支但已关闭/已合并的 PR,与当前开放 PR 区分 */
  otherBranchPrs: PrSummary[];
  /** 检查明细;pr 为空时为空数组 */
  checks: PrCheckDetail[];
  repo: PrRepoRef | null;
  /** 推导出的默认 base 分支 */
  defaultBase: string | null;
  baseOptions: string[];
  /** 与当前分支对应的推送远程 */
  headRemote: string | null;
  /** fork/多远程上下文;仓库无法识别时为 null */
  fork: PrForkInfo | null;
}

// ---------- Pull Request:编辑与维护 (P1) ----------

export interface PrUpdateInput {
  number: number;
  /** 为 null 时保持原标题 */
  title?: string | null;
  /** 为 null 时保持原描述 */
  body?: string | null;
  addReviewers?: string[];
  removeReviewers?: string[];
  addLabels?: string[];
  removeLabels?: string[];
}

export interface PrUpdateResult {
  ok: boolean;
  message: string;
  pr: PrSummary | null;
  /** 实际提交给 gh 的修改项摘要,供界面核对 */
  changes: string[];
}

export interface PrEditOptions {
  labels: string[];
  /** 可请求审阅的协作者 */
  reviewers: string[];
  assignees: string[];
}

// ---------- Pull Request:评论与审阅线程 (P2, PR-06) ----------

export type PrReviewState =
  | "approved"
  | "changes_requested"
  | "commented"
  | "dismissed"
  | "pending"
  | "unknown";

/** 一条审阅评论;带 path/line 的属于某个代码版本。 */
export interface PrReviewComment {
  id: string;
  author: string | null;
  body: string;
  createdAt: number | null;
  url: string | null;
  /** 代码行评论的文件路径;会话评论为 null */
  path: string | null;
  line: number | null;
  /** 评论所针对的代码版本 */
  commitSha: string | null;
  /** 该行已经不是最新版本,GitHub 标记为 outdated */
  outdated: boolean;
  diffHunk: string | null;
  isReview: boolean;
  state: PrReviewState | null;
  replies: PrReviewComment[];
}

/** 一个审阅线程(含回复),线程可被解决/重新打开。 */
export interface PrReviewThread {
  /** GraphQL node id;解决线程时使用 */
  id: string;
  path: string | null;
  line: number | null;
  commitSha: string | null;
  outdated: boolean;
  resolved: boolean;
  resolvable: boolean;
  resolvedBy: string | null;
  comments: PrReviewComment[];
}

/** 一条审阅结论;过期批准单独标记,不能被当成当前批准。 */
export interface PrReviewSummary {
  author: string | null;
  state: PrReviewState;
  /** GitHub 原始状态文本 */
  rawState: string | null;
  body: string;
  submittedAt: number | null;
  url: string | null;
  /** 审阅时的代码版本 */
  commitSha: string | null;
  /** 之后又有了新提交,该审阅已过期 */
  outdated: boolean;
}

export interface PrReviewThreadsResult {
  ok: boolean;
  message: string;
  threads: PrReviewThread[];
  reviews: PrReviewSummary[];
  reviewDecision: string | null;
  /** 尚未提交结论的审阅请求 */
  pendingReviewers: string[];
  /** 当前 PR head 的代码版本 */
  headSha: string | null;
  /** 上一版 head(用于判断审阅是否过期);无记录为 null */
  previousHeadSha: string | null;
}

export interface PrCommentInput {
  number: number;
  body: string;
}

export type PrReviewEvent = "approve" | "request-changes" | "comment";

export interface PrReviewInput {
  number: number;
  event: PrReviewEvent;
  body?: string | null;
  /** 明确审阅的代码版本;缺省为当前 head */
  commitSha?: string | null;
}

export interface PrReviewMutationResult {
  ok: boolean;
  message: string;
  review: PrReviewSummary | null;
  /** 变更后的线程与审阅结论 */
  threads: PrReviewThread[] | null;
  reviews: PrReviewSummary[] | null;
  reviewDecision: string | null;
}

export interface PrThreadResolveInput {
  /** 线程 node id */
  threadId: string;
  resolved: boolean;
}

export interface PrThreadResolveResult {
  ok: boolean;
  message: string;
  threadId: string;
  resolved: boolean;
}

// ---------- Pull Request:合并与关闭 (P2, PR-07) ----------

export type PrMergeMethod = "merge" | "squash" | "rebase";

/** 合并前核对:依据 GitHub 当前规则与预期 head,不凭检查全绿判断。 */
export interface PrMergePreview {
  ok: boolean;
  message: string;
  number: number;
  url: string | null;
  state: PrState | null;
  isDraft: boolean;
  baseRefName: string | null;
  headRefName: string | null;
  /** GitHub 当前 head 的提交版本 */
  headSha: string | null;
  /** 本地记录的预期 head;为 null 表示尚未记录 */
  expectedHeadSha: string | null;
  /** head 与预期一致 */
  headMatches: boolean;
  mergeable: "mergeable" | "conflicting" | "unknown";
  mergeStateStatus: string | null;
  /** 仓库允许的合并方式 */
  allowedMethods: PrMergeMethod[];
  defaultMethod: PrMergeMethod | null;
  reviewDecision: string | null;
  approvals: number;
  /** 最近一次审阅结论;含已过期标记 */
  reviews: PrReviewSummary[];
  checks: PrChecksSummary;
  /** 阻止合并的条件说明(逐条列出) */
  blockers: string[];
  canMerge: boolean;
  /** 规则校验说明:检查全绿不等于可合并 */
  rulesNote: string | null;
}

export interface PrMergeInput {
  number: number;
  method: PrMergeMethod;
  /** 预览时核对过的 head;与 GitHub 当前 head 不一致时拒绝合并 */
  expectedHeadSha: string;
  /** gh 的 --delete-branch 会同时删除本地与远程分支;界面需明确说明 */
  deleteBranch?: boolean;
  subject?: string | null;
  body?: string | null;
}

export interface PrMergeResult {
  ok: boolean;
  message: string;
  merged: boolean;
  /** 因 head 或规则变化而未合并 */
  blocked: boolean;
  pr: PrSummary | null;
}

export interface PrCloseInput {
  number: number;
  /** 关闭前写入的说明 */
  comment?: string | null;
  /** gh 的 --delete-branch 会同时删除本地与远程分支 */
  deleteBranch?: boolean;
}

export interface PrCloseResult {
  ok: boolean;
  message: string;
  pr: PrSummary | null;
}

export type PrIssueLinkMode = "reference" | "close";

export interface PrIssueLinkInput {
  number: number;
  issues: number[];
  /** reference 只建立关联;close 会在合并后自动关闭 Issue */
  mode: PrIssueLinkMode;
}

// ---------- Pull Request:创建与范围 ----------

export interface PrTemplateInfo {
  path: string;
  name: string;
  body: string;
}

export interface PrScopeCommit {
  sha: string;
  subject: string;
  authorName: string;
}

export interface PrCompareScope {
  base: string;
  head: string;
  baseRepo: string | null;
  headRepo: string | null;
  commits: PrScopeCommit[];
  fileCount: number;
  addedLines: number;
  deletedLines: number;
  /** head 是否已推送到远程 */
  headPushed: boolean;
  /** 尚未推送的提交数 */
  unpushedCount: number;
  pushTarget: GitRemoteTarget | null;
  /** 没有可比较的变更 */
  empty: boolean;
  /** base...head 的完整 Diff,供 AI 文案使用 */
  diff: string;
  diffTruncated: boolean;
  error: string | null;
}

export interface PrCreateInput {
  baseRepo: string;
  base: string;
  headRepo: string;
  head: string;
  title: string;
  body: string;
  draft: boolean;
  /** 为真时先推送 head 再创建 */
  pushFirst: boolean;
  /** 使用的模板路径,仅用于记录 */
  templatePath: string | null;
}

export type PrCreateStep = "push" | "create";

export interface PrCreateResult {
  ok: boolean;
  /** 失败时停留的步骤,便于只重试该步骤 */
  step: PrCreateStep;
  pushed: boolean;
  pr: PrSummary | null;
  url: string | null;
  number: number | null;
  message: string;
  /** 超时或结果不明,需要查询确认而不是重试 */
  unconfirmed: boolean;
}

// ---------- Sandbox 权限 ----------

/**
 * ask:逐条审批;smart:由当前对话模型判断风险,仅风险操作审批;full:直接放行。
 */
export type SandboxMode = "ask" | "smart" | "full";

/** Host-only context for a conversation-specific permission decision. */
export interface SandboxExecutionContext {
  sandboxMode?: SandboxMode | null;
  conversationId?: string;
}

/** 构造沙箱工具时的上下文；background 只给主代理开启，子代理的 bash 始终同步。 */
export interface ToolFactoryContext extends SandboxExecutionContext {
  background?: boolean;
}

/** 后台命令的配套工具名；启动靠 bash 的 run_in_background。 */
export const backgroundShellToolNames = ["bash_output", "bash_kill"] as const;

export type BackgroundShellStatus = "running" | "exited" | "failed" | "killed" | "timed_out";

/** 后台命令结束事件；notify 为 false 表示是主动终止或会话关闭，不需要唤醒主代理。 */
export interface BackgroundShellExit {
  conversationId: string;
  id: string;
  command: string;
  status: Exclude<BackgroundShellStatus, "running">;
  exitCode: number | null;
  durationMs: number;
  /** 结束时尚未被读取的输出末尾。 */
  output: string;
  /** 输出因超出保留上限或读取上限被截掉了开头。 */
  truncated: boolean;
  notify: boolean;
  /** 主代理启动时要求结束后被唤醒；未要求时，空闲的主代理只在命令失败时才被唤醒。 */
  wakeOnExit: boolean;
}

/** 界面展示用的后台命令快照，不含输出。 */
export interface BackgroundShellItem {
  id: string;
  command: string;
  status: BackgroundShellStatus;
  exitCode: number | null;
  startedAt: number;
  endedAt: number | null;
}

/** 后台命令输出的末尾；truncated 表示开头被截掉了。 */
export interface BackgroundShellOutput {
  output: string;
  truncated: boolean;
}

/** 运行时需要的后台命令能力：订阅结束事件，会话关闭时清理；list 与 subscribeChanges 供界面展示。 */
export interface BackgroundShellEvents {
  subscribe(listener: (event: BackgroundShellExit) => void): () => void;
  killConversation(conversationId: string): void;
  list?(conversationId: string): BackgroundShellItem[];
  /** 读取输出末尾，不移动主代理的读取游标。 */
  peek?(conversationId: string, id: string): BackgroundShellOutput;
  kill?(conversationId: string, id: string): Promise<boolean>;
  /** 清掉已结束的命令记录；运行中的不受影响。 */
  clearFinished?(conversationId: string): void;
  /** 命令启动或结束时通知；监听者按 conversationId 重新读取 list。 */
  subscribeChanges?(listener: (conversationId: string) => void): () => void;
}

/** delegate：常驻 Agent 请求在某个工作区创建后台任务。 */
export type SandboxApprovalKind = "bash" | "edit" | "write" | "mkdir" | "browser_repl" | "mcp" | "delegate" | "web";

export interface SandboxMcpContext {
  server: string;
  tool: string;
  description: string;
  parameters: unknown;
}

/** 交给模型判断的一次操作。workspace 为工作区边界,insideWorkspace 表明是否越界。 */
export interface SandboxRiskInput extends SandboxExecutionContext {
  /** Host-only cancellation; never sent through IPC. */
  signal?: { readonly aborted: boolean; addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }): void; removeEventListener(type: "abort", listener: () => void): void };
  mcp?: SandboxMcpContext;
  kind: SandboxApprovalKind;
  command: string | null;
  path: string | null;
  cwd: string | null;
  workspace: string | null;
  insideWorkspace: boolean;
}

/** unknown 表示模型不可用、超时或输出无法识别,调用方应按风险操作处理。 */
export type SandboxRiskVerdict = "safe" | "risky" | "unknown";

export type SandboxRiskEvaluator = (input: SandboxRiskInput) => Promise<SandboxRiskVerdict>;

/** 某个项目里「始终允许」和「永远拒绝」记下的规则,设置页据此展示和删除。 */
export interface SandboxProjectRecord {
  /** 项目的真实路径,同时是记录的键。 */
  workspace: string;
  allow: string[];
  deny: string[];
}

export interface SandboxApprovalRequest {
  conversationId?: string;
  mcp?: SandboxMcpContext;
  /** 「始终允许」会为当前项目记下的规则;缺省时界面不提供该按钮。由主进程根据请求本身生成,回复时不信任界面传来的规则。 */
  suggestedAllow?: string[];
  /** 「永远拒绝」会为当前项目记下的规则;缺省时界面不提供该按钮。 */
  suggestedDeny?: string[];
  id: string;
  kind: SandboxApprovalKind;
  command: string | null;
  path: string | null;
  cwd: string | null;
  createdAt: number;
}

export type SandboxApprovalEvent =
  | { type: "request"; request: SandboxApprovalRequest }
  | { type: "resolved"; id: string; allowed: boolean };

// ---------- AskUserQuestion 提问 ----------

export interface QuestionOption {
  label: string;
  description?: string;
}

/** agent 向用户提出的一个待回答问题,答复前工具调用保持挂起。 */
export interface AskUserQuestionRequest {
  id: string;
  conversationId: string;
  /** 发起提问的工具调用 id,界面用它把问题卡片定位到消息流里的对应工具。 */
  toolCallId: string;
  question: string;
  options: QuestionOption[];
  /** 为 true 时界面提供自由输入回答。 */
  allowFreeText: boolean;
  createdAt: number;
}

/** answer 为 null 表示用户跳过或会话中断。 */
export type AskUserQuestionEvent =
  | { type: "request"; request: AskUserQuestionRequest }
  | { type: "resolved"; id: string; answer: string | null };

// ---------- Prompt 附件 ----------

export interface ImageAttachment {
  type: "image";
  /** base64,不含 data: 前缀 */
  data: string;
  mimeType: string;
}

export interface PromptInput {
  text: string;
  images: ImageAttachment[];
  /** 目标对话;缺省时主进程使用当前激活的对话。 */
  conversationId?: string;
  /** 会话运行中追加时的投递方式;缺省表示开始新一轮用户消息。 */
  deliverAs?: RuntimeInstructionMode;
}

// ---------- 附件 ----------

export type AttachmentPickKind = "file" | "image";

/** 应用菜单里指向渲染层的动作;主进程通过 app:menu-action 转发。 */
export const MENU_ACTIONS = [
  "new-chat", "new-tab", "toggle-settings",
  "toggle-sidebar", "toggle-info",
  "go-back", "go-forward", "go-home",
  "open-scheduled-tasks", "open-recipes", "open-agent-inbox", "open-pr-inbox",
  "open-terminal", "open-files", "open-browser", "open-changes",
  "archive-chat", "side-chat", "next-tab", "prev-tab", "next-chat", "prev-chat", "next-attention-chat",
] as const;
export type MenuAction = (typeof MENU_ACTIONS)[number];

export function isMenuAction(value: unknown): value is MenuAction {
  return typeof value === "string" && (MENU_ACTIONS as readonly string[]).includes(value);
}

export interface FileAttachmentPayload {
  path: string;
  name: string;
  kind: "file" | "image";
  /** kind 为 image 时提供 base64 图片数据 */
  image: ImageAttachment | null;
}

// ---------- 用本机 App 打开工作区 ----------

export const openTargetKinds = ["file-manager", "editor", "terminal"] as const;

export type OpenTargetKind = (typeof openTargetKinds)[number];

/** 主进程检测到的、可用于打开工作区目录的本机 App。 */
export interface OpenTarget {
  id: string;
  name: string;
  kind: OpenTargetKind;
  /** App 图标 data URL;取不到时为 null,界面回退到通用图标。 */
  icon: string | null;
}

export interface ConversationSyncResult {
  imported: number;
  existing: number;
  unavailable: number;
}

/** 开发版可从正式版资料目录同步的范围；所有范围都只读取正式版。 */
export const productionSyncCategories = ["conversations", "settings", "models", "skills", "mcp", "memory"] as const;

export type ProductionSyncCategory = (typeof productionSyncCategories)[number];

export interface ProductionSyncCategoryResult {
  category: ProductionSyncCategory;
  /** 预览时为「将导入」，同步后为「已导入」。 */
  imported: number;
  /** 开发版已有同名项目，保持原样。 */
  existing: number;
  unavailable: number;
  /** 该范围预览失败的原因；有错误时不能同步。 */
  error?: string;
}

export interface ProductionSyncPreview {
  categories: ProductionSyncCategoryResult[];
  total: number;
  /** 脱敏时被清空密钥的提供方或 MCP 服务器数量，需要在开发版重新填写。 */
  needsCredentials: number;
}

export interface ProductionSyncResult extends ProductionSyncPreview {
  /** 没有任何改动时为 null。 */
  batch: string | null;
  /** 部分设置在开发版重启后才会生效。 */
  restartRequired: boolean;
}

export interface ProductionSyncBatch {
  id: string;
  createdAt: number;
  status: "applying" | "applied";
  categories: ProductionSyncCategoryResult[];
  total: number;
}

export interface ProductionSyncRollbackResult {
  batch: string;
  reverted: number;
  /** 同步之后又被修改过的项目，撤销时保持现状。 */
  kept: number;
  restartRequired: boolean;
}

/** 开发版诊断信息，用于贴进 issue。 */
export interface DevToolsInfo {
  name: string;
  version: string;
  commit: string | null;
  branch: string | null;
  /** 工作区有未提交改动；无法判断时为 null。 */
  dirty: boolean | null;
  electron: string;
  chrome: string;
  node: string;
  v8: string;
  platform: string;
  arch: string;
  osRelease: string;
  home: string;
}

export interface DevelopmentApi {
  syncProductionConversations(): Promise<ConversationSyncResult>;
  previewProductionSync(categories: readonly ProductionSyncCategory[]): Promise<ProductionSyncPreview>;
  runProductionSync(categories: readonly ProductionSyncCategory[]): Promise<ProductionSyncResult>;
  listProductionSyncBatches(): Promise<ProductionSyncBatch[]>;
  rollbackProductionSync(batch: string): Promise<ProductionSyncRollbackResult>;
  getDevToolsInfo(): Promise<DevToolsInfo>;
  openDevTools(): Promise<void>;
  reloadWindow(): Promise<void>;
  /** 重启 main process；成功时进程会退出，只有失败才会返回错误。 */
  restartMain(): Promise<void>;
}

export interface VelaApi extends McpApi, PluginApi, HooksApi {
  prInbox: import("./pr-inbox").PrInboxApi;
  /** 工作区总览页:按路径读取任一已登记工作区的 Git 概况。 */
  workspaceOverview?: WorkspaceOverviewApi;
  /** 设置页的长期记忆管理入口；Agent 工具由运行时单独提供。 */
  memory: MemoryApi;
  /** 设置页的网页搜索与抓取提供商；密钥只能写入，不能读回。 */
  webTools: WebToolsApi;
  /** 回复朗读（DeepSeek TTS）；密钥只能写入，不能读回。 */
  speech: SpeechApi;
  /** 侧边聊天：不带工具的轻量对话，带入长期记忆。 */
  sideChat?: import("./side-chat").SideChatApi;
  /** 仅开发版提供。 */
  development?: DevelopmentApi;
  taskRecipes?: import("./task-recipes").TaskRecipesApi;
  races?: import("./race").RacesApi;
  /** Full-text search over every chat: messages, tool output, archived chats. */
  conversationSearch?: import("./conversation-search").ConversationSearchApi;
  conflicts?: import("./conflict").ConflictsApi;
  scheduledTasks?: import("./scheduled-tasks").ScheduledTasksApi;
  agentInbox?: import("./agent-inbox").AgentInboxApi;
  resident?: import("./resident-agent").ResidentAgentApi;
  /** 应用日志：写入、级别设置与诊断包导出。 */
  logs?: LogsApi;
  /** 磁盘占用概览，以及轨迹、日志和缓存的清理。 */
  storage?: import("./storage").StorageApi;
  /** 应用内更新：从 GitHub Release 检查、下载并校验新版本。 */
  updates?: UpdatesApi;
  /** 随安装包发布的版本说明（按界面语言），用于引导里的「新到港」。 */
  releaseNotes?: ReleaseNotesApi;
  browser?: import("./browser").BrowserPanelApi;
  platform: string;
  getZoomFactor(): number;
  /** Present in the desktop app; browser-only previews use localStorage. */
  uiStorage?: {
    getItem(key: string): string | null | undefined;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
  };
  setLocale(locale: AppLocale): void;
  /** 把应用的明暗选择同步给系统外观,让原生毛玻璃材质与界面明暗一致。 */
  setAppearance(appearance: "system" | "light" | "dark"): void;
  /** 把用户自定义的菜单加速键(动作 → Electron 加速键)同步给主进程;空对象表示暂时全部停用。 */
  setShortcuts(accelerators: Partial<Record<MenuAction, string>>): void;
  /** 本窗口当前是否为系统的活动窗口;焦点在内嵌浏览器里时仍算活动。 */
  isWindowFocused?(): boolean;
  /** 窗口得到或失去系统焦点时回调,返回取消订阅函数。 */
  onWindowFocusChange?(listener: (focused: boolean) => void): () => void;
  getState(conversationId?: string): Promise<AppState>;
  prompt(text: string, images?: ImageAttachment[], conversationId?: string, deliverAs?: RuntimeInstructionMode): Promise<AppState>;
  /** 撤销一条尚未被模型消费的运行中指令。 */
  removeInstruction(instructionId: string, conversationId?: string): Promise<AppState>;
  /** Turn a queued instruction into an immediate steer, keeping its text and images. */
  promoteInstruction(instructionId: string, conversationId?: string): Promise<AppState>;
  abort(conversationId?: string): Promise<AppState>;
  setInteractionMode(mode: InteractionMode, conversationId?: string): Promise<AppState>;
  /** 批准当前 Plan revision，并开始执行；strategy 决定复用规划上下文还是开新的执行上下文。 */
  executePlan(conversationId?: string, strategy?: PlanExecutionContextStrategy): Promise<AppState>;
  /** 把暂停中的目标重新设为进行中，并自动续跑。 */
  resumeGoal(conversationId?: string): Promise<AppState>;
  /** `/compact`：手动压缩对话上下文。失败时 error 为原因，成功为 null；状态通过 state 事件推送。 */
  compactConversation(conversationId?: string, instructions?: string): Promise<{ error: string | null }>;
  /** 新建对话；activate 为 false 时返回新对话状态，保留主聊天与工作区。 */
  createConversation(cwd?: string, options?: { activate?: boolean }): Promise<AppState>;
  switchConversation(id: string): Promise<AppState>;
  setPanelConversations(ids: string[]): Promise<void>;
  /** 手动名称持久化，并优先于自动标题。 */
  renameConversation(id: string, title: string): Promise<AppState>;
  /** 归档一个对话;侧边栏不再显示,历史保留,可在设置的归档列表里搜索恢复。 */
  archiveConversation(id: string): Promise<AppState>;
  /** 从某一轮回复处分支:复制该轮及之前的历史到新对话并切换过去。 */
  branchConversation(conversationId: string, turnIndex: number, options?: BranchConversationOptions): Promise<AppState>;
  rewindConversation(conversationId: string, turnIndex: number): Promise<{ state: AppState; messages: TranscriptMessage[] }>;
  /** 读取检查点时间轴：每一轮能否回退、会恢复哪些文件。 */
  getCheckpoints(conversationId: string): Promise<CheckpointTimeline>;
  /** 弹出保存对话框并导出对话；取消保存时返回 null。 */
  exportConversation(conversationId: string, options: ConversationExportOptions): Promise<ConversationExportResult | null>;
  /** 回到第 turnIndex 轮之后（-1 表示对话开始），移除其后各轮并恢复文件。 */
  restoreCheckpoint(conversationId: string, turnIndex: number): Promise<{ state: AppState; messages: TranscriptMessage[] }>;
  /** 检查点占用的磁盘空间。 */
  getCheckpointStorage(): Promise<CheckpointStorageUsage>;
  /** 合并重复文件、删除超出保留策略的旧检查点和无人引用的文件。 */
  cleanCheckpointStorage(): Promise<CheckpointCleanResult>;
  /** 删除所有已完成的检查点记录（正在运行的对话除外），并回收不再被引用的文件。 */
  deleteCheckpointStorage(): Promise<CheckpointCleanResult>;
  getCheckpointSettings(): Promise<CheckpointSettings>;
  setCheckpointSettings(settings: CheckpointSettings): Promise<CheckpointSettings>;
  /** 删除某个对话第 turnIndex 轮及更早的检查点记录；之后这些轮次不能再回退。 */
  deleteCheckpoints(conversationId: string, turnIndex: number): Promise<CheckpointDeleteResult>;
  /** 取消归档,对话回到侧边栏。 */
  unarchiveConversation(id: string): Promise<AppState>;
  /** 读取某个对话的完整历史(用于应用重启后恢复界面消息)。 */
  getMessages(conversationId: string): Promise<TranscriptMessage[]>;
  getToolCallRecord(conversationId: string, toolCallId: string, agentId?: string, sourceEntryId?: string): Promise<ToolCallRecord | null>;
  summarizeThinking(input: ThinkingSummaryInput): Promise<string>;
  /** 预测用户的下一条输入；没有合适的预测时返回空字符串。 */
  predictInput(input: InputPredictionInput): Promise<string>;
  /** 整理对话的交接包草稿：事实由记录推导，语义部分由模型整理；只读，不修改对话。 */
  draftHandoff(request: HandoffDraftRequest): Promise<HandoffPack>;
  cancelHandoff(requestId: string): Promise<void>;
  /** 从对话经验提炼项目隐含规范与约束，返回 Diff 预览草稿，确认后再写入项目 MEMORY.md。 */
  distillMemory(request: MemoryDistillRequest): Promise<MemoryDistillDraft>;
  cancelMemoryDistill(requestId: string): Promise<void>;
  getTrace(conversationId: string): Promise<TraceSnapshot>;
  /** 只含模型请求与用量（nodes 恒为空）；不会载入完整轨迹。 */
  getTraceUsage(conversationId: string): Promise<TraceSnapshot>;
  getCodexAppUsage(): Promise<CodexUsageReport>;
  getTraceDetails(conversationId: string, nodeId: string): Promise<TraceDetails | null>;
  /** 读取某个常驻子代理自己的消息历史(用于打开右侧 Agent Pane 时回填)。 */
  getAgentMessages(conversationId: string, agentId: string, scope?: "owned"): Promise<TranscriptMessage[]>;
  /** 暂停、继续或取消单个子代理；取消会连带它派出的子代理。 */
  controlAgent(conversationId: string, agentId: string, action: AgentControlAction): Promise<void>;
  /** 用户直接给某个子代理发消息；排在它当前回合之后处理，并静默告知主代理。 */
  sendAgentMessage(conversationId: string, agentId: string, text: string): Promise<void>;
  /** 读取某个后台命令的输出末尾；命令已被清掉时为 null。 */
  getBackgroundShellOutput(conversationId: string, shellId: string): Promise<BackgroundShellOutput | null>;
  /** 终止一个运行中的后台命令；状态变化随 background_shells 事件回来。 */
  killBackgroundShell(conversationId: string, shellId: string): Promise<void>;
  /** 清掉当前对话已结束的后台命令。 */
  clearFinishedBackgroundShells(conversationId: string): Promise<void>;
  onEvent(listener: (event: AgentStreamEvent) => void): () => void;
  getCatalog(): Promise<ModelCatalog>;
  /** 立即从 Pi 重新获取模型列表，忽略 4 小时的检查间隔。 */
  refreshCatalog(): Promise<ModelRefreshResult>;
  /** 读取订阅额度；不支持或没有登录时返回 null，网络等临时失败会抛错。 */
  getCodexSpeedTiers(provider: string, model: string): Promise<CodexSpeedTier[]>;
  getSubagentCodexSpeedTiers(): Promise<CodexSpeedTier[]>;
  setCodexSpeed(provider: string, model: string, speed: CodexSpeed, conversationId?: string): Promise<AppState>;
  setSubagentCodexSpeed(speed: CodexSpeed, conversationId: string): Promise<AppState>;
  getUsageLimits(provider: string): Promise<UsageLimits | null>;
  selectModel(provider: string, id: string, conversationId?: string): Promise<AppState>;
  setThinkingLevel(level: ThinkingLevel, conversationId?: string): Promise<AppState>;
  addModel(input: CustomModelInput): Promise<AppState>;
  /** 测试并登记自定义模型,不切换当前对话,也不改默认模型。 */
  registerModel(input: CustomModelInput): Promise<AppState>;
  addProviderAccount(builtinId: string): Promise<string>;
  removeProviderAccount(id: string): Promise<AppState>;
  setProviderNote(id: string, note: string): Promise<AppState>;
  setProviderCatalogMode(id: string, mode: ProviderCatalogMode): Promise<AppState>;
  removeModel(provider: string, id: string): Promise<AppState>;
  getAgentSettings(): Promise<AgentSettings>;
  saveAgentSettings(settings: AgentSettings): Promise<AgentSettings>;
  saveCustomSubagents(profiles: CustomSubagentProfile[], previous?: CustomSubagentProfile[]): Promise<AgentSettings>;
  /** Intelligent UI 偏好：决定模型是否被告知可以生成交互界面。 */
  getIntelligentUi(): Promise<IntelligentUiState>;
  setIntelligentUi(preference: UiPreference): Promise<IntelligentUiState>;
  /** 沙盒微应用开关（默认开启，IUI-14）。 */
  setIntelligentUiMicroApps(enabled: boolean): Promise<IntelligentUiState>;
  getRunningSummaryMode(): Promise<RunningSummaryMode>;
  setRunningSummaryMode(mode: RunningSummaryMode): Promise<RunningSummaryMode>;
  onRunningSummaryModeChanged(listener: (mode: RunningSummaryMode) => void): () => void;
  /** 同步「运行视图」开关:开启后要求模型提交待办清单。偏好存在渲染层,这里只镜像给运行时。 */
  setRunView(enabled: boolean): Promise<void>;
  /** 同步「推荐操作」开关:开启后模型可在一轮结束时调用 recommend_actions。 */
  setRecommendedActions(enabled: boolean): Promise<void>;
  /** 任务用量上限：时间与 Token，统计包含子代理。 */
  getTaskBudget(): Promise<TaskBudgetSettings>;
  setTaskBudget(settings: TaskBudgetSettings): Promise<TaskBudgetSettings>;
  /** 单个对话的上下文长度上限:对所有对话生效,立即作用于已打开的对话。 */
  getContextLimit(): Promise<ContextLimitSettings>;
  setContextLimit(settings: ContextLimitSettings): Promise<ContextLimitSettings>;
  /** 单个对话的上下文上限:只对该对话生效;传 null 恢复沿用全局设置。 */
  getConversationContextLimit(conversationId: string): Promise<ConversationContextLimit>;
  setConversationContextLimit(conversationId: string, settings: ContextLimitSettings | null): Promise<ConversationContextLimit>;
  /** 单个对话的用量上限：只对该对话生效；传 null 恢复沿用全局设置。 */
  getConversationTaskBudget(conversationId: string): Promise<ConversationTaskBudget>;
  setConversationTaskBudget(conversationId: string, settings: TaskBudgetSettings | null): Promise<ConversationTaskBudget>;
  /** 模型价格同步给主进程：费用上限和开跑前预估在主进程里计算，需要知道价格。 */
  getModelPrices(): Promise<ModelPrice[] | null>;
  getCostExchangeRate(): Promise<CostExchangeRate | null>;
  setModelPrices(prices: ModelPrice[]): Promise<void>;
  /** 开跑前按同类历史任务预估这个对话下一次任务的费用；样本不足时为 null。 */
  estimateTaskCost(conversationId: string, conversion?: CostConversion): Promise<TaskCostForecast | null>;
  /** 沙盒应用申请 capability：Main 发放一次性、限定大小的令牌（IUI-14）。 */
  uiSandboxIssue(appKey: string, capability: UiSandboxCapability, size: number): Promise<UiSandboxIssueResult>;
  /** 用户确认后兑换令牌；令牌立即作废。 */
  uiSandboxRedeem(token: string, appKey: string, capability: UiSandboxCapability, size: number): Promise<{ ok: boolean }>;
  /** 应用停止或卸载时撤销它未使用的令牌。 */
  uiSandboxRevoke(appKey: string): Promise<void>;
  listSkills(): Promise<SkillCatalog>;
  listCustomCommands(conversationId?: string): Promise<CustomCommandCatalog>;
  openSkillsDirectory(): Promise<void>;
  scanExternalSkills(): Promise<ExternalSkillScan>;
  migrateSkills(ids: string[]): Promise<SkillMigrationResult>;
  /** 启用或停用一个 Skill，返回更新后的目录；已打开的对话会在空闲时重新加载。 */
  setSkillEnabled(name: string, enabled: boolean): Promise<SkillCatalog>;
  /** 删除 Vela 用户 Skill 目录里的一个 Skill，返回更新后的目录。 */
  deleteSkill(name: string, location: string): Promise<SkillCatalog>;
  /** 从市场把一个 Skill 下载到 Vela 用户 Skill 目录，返回更新后的目录。 */
  installMarketplaceSkill(id: MarketplaceSkillId): Promise<SkillCatalog>;
  loadMarketplace(): Promise<MarketplaceListing>;
  logout(providerId: string): Promise<AppState>;
  login(providerId: string, type: AuthMethodType): Promise<LoginResult>;
  replyLogin(promptId: string, value: string | null): Promise<void>;
  cancelLogin(): Promise<void>;
  onModelEvent(listener: (event: ModelAuthEvent) => void): () => void;
  openWorkspaceDialog(): Promise<WorkspaceState>;
  getWorkspaceState(): Promise<WorkspaceState>;
  selectWorkspace(path: string): Promise<WorkspaceState>;
  closeWorkspace(): Promise<WorkspaceState>;
  removeRecentWorkspace(path: string): Promise<WorkspaceState>;
  /** 弹出系统对话框选择一个文件夹,不改动任何工作区;取消时返回 null。 */
  pickWorkspaceFolder(): Promise<string | null>;
  updateWorkspace(input: WorkspaceUpdateInput): Promise<WorkspaceState>;
  getEnvironment(): Promise<ExecutionEnvironment | null>;
  listEnvironments(): Promise<ExecutionEnvironment[]>;
  /** 在所选环境里开一个新对话(空的旧对话会被收起);worktree 环境为它创建独立的 detached worktree。 */
  setEnvironment(kind: SelectableEnvironmentKind): Promise<ExecutionEnvironment>;
  /** 把当前会话 worktree 里的改动交接回本地仓库工作区,不提交。 */
  handoffWorktree(): Promise<WorktreeHandoffResult>;
  onWorkspaceEvent(listener: (event: WorkspaceEvent) => void): () => void;
  getGitStatus(): Promise<GitStatusSnapshot | null>;
  listBranches(): Promise<BranchSummary[]>;
  switchBranch(name: string, options?: { createTracking?: boolean }): Promise<GitStatusSnapshot | null>;
  createBranch(name: string, startPoint?: string | null): Promise<GitStatusSnapshot | null>;
  getFileDiff(path: string, scope: GitChangeScope, options?: GitDiffOptions): Promise<string>;
  /** 暂存/取消暂存/丢弃单个代码块;补丁需与最新 Diff 一致,否则拒绝并要求刷新。 */
  applyHunks(input: GitHunkApplyInput): Promise<GitStatusSnapshot | null>;
  /** 撤销最近一次未推送的提交;文件变化保留到索引或工作区。 */
  undoLastCommit(input: GitUndoCommitInput): Promise<GitUndoCommitResult>;
  /** 删除分支前的核对信息:合并状态、worktree 占用、未推送提交与远程分支。 */
  getBranchDetail(name: string): Promise<GitBranchDetail>;
  renameBranch(name: string, nextName: string): Promise<GitStatusSnapshot | null>;
  deleteBranch(input: GitBranchDeleteInput): Promise<GitBranchDeleteResult>;
  /** 比较任意两个 ref(分支或提交 SHA),方向为 base → head。 */
  compareRefs(base: string, head: string, options?: GitDiffOptions): Promise<GitCompareResult>;
  addRemote(input: GitRemoteInput): Promise<GitRemoteChange>;
  setRemoteUrl(name: string, url: string, pushUrl?: string | null): Promise<GitRemoteChange>;
  removeRemote(name: string): Promise<GitRemoteChange>;
  renameRemote(name: string, nextName: string): Promise<GitRemoteChange>;
  /** 设置或清除本地分支的上游跟踪关系。 */
  setUpstream(input: GitUpstreamInput): Promise<GitStatusSnapshot | null>;
  /** 读取冲突文件的三方内容(:1/:2/:3)与当前工作区内容。 */
  getConflictFile(path: string): Promise<GitConflictFile>;
  /** 写入解决后的内容并暂存该文件。 */
  resolveConflict(input: GitConflictResolveInput): Promise<GitConflictResolveResult>;
  /** 继续或中止进行中的 merge/rebase/cherry-pick/revert。 */
  controlGitOperation(action: GitOperationControlAction): Promise<GitOperationControlResult>;
  listStashes(): Promise<GitStashEntry[]>;
  /** 保存当前改动到 Stash;失败时不动工作区。 */
  createStash(input: GitStashCreateInput): Promise<GitStashCreateResult>;
  applyStash(input: GitStashApplyInput): Promise<GitStashApplyResult>;
  dropStash(id: string): Promise<{ ok: boolean; message: string; stashes: GitStashEntry[] }>;
  getStashDiff(id: string): Promise<string>;
  listWorktrees(): Promise<GitWorktreeInfo[]>;
  createWorktree(input: GitWorktreeCreateInput): Promise<GitWorktreeCreateResult>;
  removeWorktree(input: GitWorktreeRemoveInput): Promise<GitWorktreeRemoveResult>;
  pruneWorktrees(): Promise<GitWorktreePruneResult>;
  /** 已暂存内容的完整 Diff,供 Commit Message AI 使用。 */
  getStagedDiff(): Promise<string>;
  /** 显式把姓名/邮箱写入仓库级 Git 配置;绝不修改全局配置。 */
  setGitIdentity(name: string, email: string): Promise<void>;
  stageFiles(paths: string[]): Promise<GitStatusSnapshot | null>;
  unstageFiles(paths: string[]): Promise<GitStatusSnapshot | null>;
  discardFiles(paths: string[], options?: { untracked?: boolean }): Promise<GitStatusSnapshot | null>;
  openFile(absolutePath: string): Promise<void>;
  /** 在系统文件管理器中定位文件;相对路径按当前工作区解析。 */
  revealFile(path: string): Promise<void>;
  /** 用索引内容创建提交;Hooks 与签名按仓库配置执行。 */
  commit(input: GitCommitInput): Promise<GitCommitResult>;
  /** 校验草稿与当前作者身份,提交前由界面调用。 */
  getGitGuard(): Promise<GitGuardState>;
  fetchRemote(remote?: string | null): Promise<GitFetchResult>;
  pullLatest(): Promise<GitPullResult>;
  pushBranch(input: GitPushInput): Promise<GitSyncResult>;
  commitAndPush(input: GitCommitInput, target: GitPushInput): Promise<{ commit: GitCommitResult; push: GitSyncResult | null }>;
  getCommitGraph(query: GitGraphQuery): Promise<GitGraphSlice>;
  getCommitDetail(sha: string, parentSha?: string | null, options?: GitDiffOptions): Promise<GitCommitDetail>;
  searchCommits(query: string, scope: GitGraphScope, limit?: number): Promise<GitCommitSearchResult>;
  getOperationRecords(query?: GitOperationQuery): Promise<GitOperationSnapshot>;
  refreshOperation(id: string): Promise<GitOperationRecord | null>;
  /** 生成 Commit Message 或 PR 文案;结果是可编辑草稿,不执行任何 Git/GitHub 操作。 */
  generateTextAssist(input: AiTextRequest): Promise<AiTextResult>;
  cancelTextAssist(requestId: string): Promise<void>;
  /** PR 详情与检查明细;与 getPullRequest 相比多返回检查项和 base 候选。 */
  getPullRequestDetail(): Promise<PullRequestInfo>;
  listPrTemplates(): Promise<PrTemplateInfo[]>;
  getPrScope(base: string, head?: string | null): Promise<PrCompareScope>;
  createPullRequestNative(input: PrCreateInput): Promise<PrCreateResult>;
  /** 编辑现有 PR 的标题/描述与 Reviewer/标签;只更新选定 PR。 */
  updatePullRequest(input: PrUpdateInput): Promise<PrUpdateResult>;
  /** Draft 转 Ready for review。 */
  markPullRequestReady(number: number): Promise<PrUpdateResult>;
  /** 按 reference/close 两种语义关联 Issue;close 会在合并后自动关闭。 */
  linkPullRequestIssues(input: PrIssueLinkInput): Promise<PrUpdateResult>;
  /** 读取仓库可用的标签与协作者,供编辑 PR 时选择。 */
  getPullRequestEditOptions(): Promise<PrEditOptions>;
  // ---- P2:审阅协作、合并与关闭 (PR-06/PR-07) ----
  /** 读取 PR 的评论、审阅线程与审阅结论;定位到对应代码版本。 */
  getPullRequestReviewThreads(number?: number | null): Promise<PrReviewThreadsResult>;
  /** 在 PR 会话里发表评论。 */
  commentPullRequest(input: PrCommentInput): Promise<PrReviewMutationResult>;
  /** 提交审阅:批准 / 请求修改 / 仅评论;AI 候选不自动提交。 */
  reviewPullRequest(input: PrReviewInput): Promise<PrReviewMutationResult>;
  /** 解决或重新打开一个审阅线程。 */
  resolvePullRequestThread(input: PrThreadResolveInput): Promise<PrThreadResolveResult>;
  /** 合并前核对规则与预期 head;不凭检查全绿判断可合并。 */
  getPullRequestMergePreview(number?: number | null): Promise<PrMergePreview>;
  /** 按核对过的 head 合并 PR;head 或规则变化时拒绝。 */
  mergePullRequest(input: PrMergeInput): Promise<PrMergeResult>;
  /** 关闭 PR(不删除分支内容)。 */
  closePullRequest(input: PrCloseInput): Promise<PrCloseResult>;
  // ---- P2:历史操作、提交整理与恢复 (HI-02–HI-04/HI-06/CT-06) ----
  /** 从指定历史提交创建分支;不改变当前 HEAD 与未提交内容。 */
  createBranchAt(input: GitBranchAtInput): Promise<GitBranchAtResult>;
  /** Revert / Cherry-pick 前的范围预览。 */
  previewHistoryOp(input: GitHistoryOpInput): Promise<GitHistoryOpPreview>;
  /** 执行 Revert / Cherry-pick;冲突时返回需要处理的文件。 */
  runHistoryOp(input: GitHistoryOpInput): Promise<GitHistoryOpResult>;
  /** Fixup / Squash 前的范围预览与影响说明。 */
  previewRewrite(input: GitRewritePreviewInput): Promise<GitRewritePreview>;
  /** 执行 Fixup / Squash;不自动推送重写后的历史。 */
  runRewrite(input: GitRewriteInput): Promise<GitRewriteResult>;
  /** 读取 HEAD reflog。 */
  getReflog(query?: GitReflogQuery): Promise<GitReflogSnapshot>;
  /** Reflog 恢复前的预览:新分支 / reset 的影响范围。 */
  previewRecovery(input: GitRecoveryPreviewInput): Promise<GitRecoveryPreview>;
  /** 执行 Reflog 恢复;优先使用新分支保留现有内容。 */
  runRecovery(input: GitRecoveryPreviewInput): Promise<GitRecoveryResult>;
  // ---- P2:高级同步与安全强推 (SY-03/SY-04) ----
  /** 显式选择同步策略 Pull;冲突进入处理流程。 */
  pullWithStrategy(input: GitPullInput): Promise<GitPullResult>;
  /** 强推前核对远程引用与覆盖范围;远程已变化时返回 stale。 */
  previewForcePush(remote: string, branch: string): Promise<GitForcePushPreview>;
  /** 显式安全强推(--force-with-lease);远程变化时拒绝。 */
  forcePushBranch(input: GitForcePushInput): Promise<GitForcePushResult>;
  // ---- P2:Tag 与 Release (RL-01) ----
  /** 列出标签及其推送状态。 */
  listTags(): Promise<GitTagListResult>;
  /** 创建轻量/附注标签,可选推送到指定远程。 */
  createTag(input: GitTagCreateInput): Promise<GitTagCreateResult>;
  /** 删除标签(本地与远程分开处理)。 */
  deleteTag(name: string, remote?: string | null): Promise<GitTagCreateResult>;
  /** 列出 GitHub Release 与尚无 Release 的本地标签。 */
  listReleases(): Promise<GitReleaseListResult>;
  /** 创建 Release;指向选定提交/版本。 */
  createRelease(input: GitReleaseCreateInput): Promise<GitReleaseCreateResult>;
  /** AI-12:按版本区间收集发布说明依据。 */
  getReleaseNotesScope(baseTag: string | null, targetTag: string): Promise<GitReleaseNotesScope>;
  /** 读取文件用于侧栏预览;支持任意本地文件(相对路径按工作区解析),非法路径会被拒绝。 */
  readWorkspaceFile(path: string): Promise<WorkspaceFileContent>;
  /** 列出工作区内全部未忽略文件(git 仓库走 ls-files),用于目录树与文件名搜索。 */
  listWorkspaceFiles(): Promise<WorkspaceFileList>;
  /** 在工作区内做代码内容搜索(git 仓库走 git grep,否则本地扫描)。 */
  searchWorkspaceCode(query: string): Promise<WorkspaceSearchResult>;
  onGitEvent(listener: (event: GitEvent) => void): () => void;
  /** 在工作区目录启动一个交互式终端；同一 id 已存在时返回既有会话。 */
  createTerminal(options: TerminalCreateOptions): Promise<TerminalSessionInfo>;
  /** 把键盘输入写入终端。 */
  writeTerminal(id: string, data: string): void;
  /** 面板尺寸变化时同步 PTY 窗口大小。 */
  resizeTerminal(id: string, cols: number, rows: number): void;
  /** 仅检测关闭状态，不弹窗或结束会话；探测失败保守返回 busy。 */
  getTerminalCloseStatus(id: string): Promise<TerminalCloseStatus>;
  /** 关闭终端并结束 shell 进程。 */
  closeTerminal(id: string): void;
  onTerminalEvent(listener: (event: TerminalEvent) => void): () => void;
  getPullRequest(): Promise<PullRequestInfo>;
  openPullRequest(url: string): Promise<void>;
  createPullRequest(): Promise<void>;
  getSandboxMode(): Promise<SandboxMode>;
  setSandboxMode(mode: SandboxMode): Promise<SandboxMode>;
  /** 各项目里「始终允许」和「永远拒绝」记下的规则。 */
  listApprovalRecords(): Promise<SandboxProjectRecord[]>;
  /** 删除一条记录,返回最新列表。 */
  removeApprovalRecord(workspace: string, list: "allow" | "deny", rule: string): Promise<SandboxProjectRecord[]>;
  /** 清空一个项目的全部记录,返回最新列表。 */
  clearApprovalRecords(workspace: string): Promise<SandboxProjectRecord[]>;
  /** always 为 true 时同时记住这次选择:允许记为「始终允许」,拒绝记为「永远拒绝」,只对当前项目生效。 */
  replyApproval(id: string, allowed: boolean, always?: boolean): Promise<void>;
  onApprovalEvent(listener: (event: SandboxApprovalEvent) => void): () => void;
  /** 回答 agent 提出的问题;answer 为 null 表示跳过。 */
  replyQuestion(id: string, answer: string | null): Promise<void>;
  onQuestionEvent(listener: (event: AskUserQuestionEvent) => void): () => void;
  /** 订阅应用菜单动作(新建会话、打开设置等);返回取消订阅函数。 */
  onMenuAction(listener: (action: MenuAction) => void): () => void;
  pickAttachments(kind: AttachmentPickKind): Promise<FileAttachmentPayload[]>;
  hydrateAttachments(paths: string[]): Promise<FileAttachmentPayload[]>;
  /** 列出本机可用于打开工作区的 App;macOS 之外返回空列表。 */
  listOpenTargets(): Promise<OpenTarget[]>;
  /** 用指定目标打开目录;targetId 来自 listOpenTargets。 */
  openInTarget(targetId: string, path: string): Promise<void>;
  /** file 为渲染层的 DOM File 对象(shared 包无 DOM lib,类型放宽为 unknown) */
  pathForFile(file: unknown): string;
}

export * from "./browser";
export * from "./browser-annotation";

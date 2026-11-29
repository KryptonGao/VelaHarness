export {
  AgentRuntime,
  RunConversationError,
  type AgentRuntimeOptions,
  type BackgroundExecution,
  type LaneRequest,
  type LaneResult,
  type RunConversationErrorCode,
  type RunConversationInfo,
  type RunConversationInput,
  type RunReport,
  type RunTokenUsage,
  type RuntimeEvent,
  type WaitForIdleOptions,
} from "./runtime";
export { ModelConfigReadOnlyError, type ModelDirectoryOptions } from "./model-directory";
export {
  MemoryError,
  MemoryService,
  memoryDirectoryName,
  memoryFileName,
  memoryLockSuffix,
  memoryRevision,
  type MemoryServiceOptions,
} from "./memory";
export {
  createMemoryContextExtension,
  memoryContextBlock,
  memoryContextTitle,
  memoryTargetsFor,
  type MemoryContextExtensionOptions,
  type MemoryContextWorkspace,
} from "./memory-context";
export {
  createMemoryTools,
  memoryInstructions,
  memoryReadOnlyInstructions,
  memoryReadToolName,
  memoryToolNames,
  memoryUpdateToolName,
  type MemoryToolOptions,
  type MemoryToolWorkspace,
  type MemoryWritePermission,
} from "./memory-tools";
export {
  MemoryDistiller,
  formatDistilledAddition,
  memoryDistillSystemPrompt,
  parseMemoryDistillOutput,
  sliceMessagesUpToTurn,
  transcriptForMemoryDistill,
  type MemoryDistillEntry,
  type MemoryDistillInput,
  type MemoryDistillParsed,
  type MemoryDistillUsageRequest,
} from "./memory-distill";
export type {
  MemoryDistillCategory,
  MemoryDistillDraft,
  MemoryDistillRequest,
  MemoryDocument,
  MemoryErrorCode,
  MemoryLoadReport,
  MemoryLoadStatus,
  MemoryScope,
  MemorySourceLoad,
  MemoryTarget,
} from "@vela/shared";
export { PluginRegistry, builtInPlugins } from "./mcp/plugin-registry";
export { OAuthMCPManager } from "./mcp/oauth";
export { PluginMCPManager } from "./mcp/manager";
export {
  WebToolsError,
  WebToolsService,
  isPrivateHost,
  parseFetchUrl,
  parseWebProvider,
  parseWebToolsConfig,
  readPath as readWebToolsPath,
  type WebFetchResponse,
  type WebSearchHit,
  type WebSearchResponse,
  type WebToolsServiceOptions,
} from "./web-tools-service";
export {
  createWebTools,
  formatFetchResult,
  formatSearchResults,
  webFetchToolName,
  webSearchToolName,
  webToolNames,
  webToolsInstructions,
  type WebToolOptions,
  type WebToolPermission,
} from "./web-tools";
export { MemoryCredentialStore, type CredentialStore } from "./mcp/credentials";
export { parseThinkingSummaryInput } from "./thinking-summary";
export { parseInputPredictionInput } from "./input-prediction";
export { parseSideChatRequest, SideChatService, sideChatHistory, sideChatSystemPrompt } from "./side-chat";
export {
  HandoffPackGenerator,
  buildHandoffFacts,
  classifyVerification,
  mergeHandoff,
  parseExitCode,
  parseHandoffSemantic,
  transcriptForHandoff,
  type HandoffFacts,
  type HandoffFactsInput,
} from "./handoff-pack";
export { parseAiTextRequest, TextAssistService, parseGeneratedText, splitDiff } from "./text-assist";
export { createBrowserTools, createBrowserAnnotationTools, browserToolNames, browserAnnotationToolNames, browserUseInstructions, browserAnnotationInstructions, type BrowserReplService, type BrowserAnnotationService, type BrowserAnnotationCall, type BrowserReplPermission, type BrowserReplContent } from "./browser-use";
export { systemPromptProfileFrom, systemPromptProfiles, type SystemPromptProfile } from "./system-prompt";
export { promptAssemblyFrom, promptAssemblyModes, type PromptAssemblyMode, type PromptAssemblyStatus } from "./prompt-assembly";
export { promptSnapshotPath } from "./prompt-snapshot";
export { createResidentTools, residentInstructions, residentToolNames, type ResidentToolHost, type ResidentInboxSummary, type ResidentDelegateResult } from "./resident-tools";
export { loadCustomCommands, parseCommandMarkdown, type LoadCustomCommandsOptions, type ParsedCommandMarkdown } from "./custom-commands";

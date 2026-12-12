import { type Api, type AuthEvent, type AuthInteraction, type AuthPrompt, type AuthType, type Model } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import {
  customModelApis,
  defaultProjectInstructionSettings,
  maxProviderNoteLength,
  parseCatalogCost,
  parseProjectInstructionSettings,
  type ProjectInstructionSettings,
  parseProviderProfile,
  type ProviderCatalogMode,
  type ProviderProfile,
  providerDisplayName,
  customReasoningLevels,
  parseCustomReasoningEfforts,
  thinkingLevels,
  type AuthMethodSummary,
  type AuthNotice,
  type AuthPromptRequest,
  type AuthSource,
  type AgentSettings,
  type CustomSubagentProfile,
  parseCustomSubagents,
  type CustomModelApi,
  type CustomModelInput,
  type ModelAuthEvent,
  type ModelCatalog,
  type ModelRefreshResult,
  isCodexSpeed,
  type CodexSpeed,
  type CodexSpeedTier,
  type UsageLimits,
  type UsageLimitWindow,
  type ModelSummary,
  type SubagentModelRef,
  type SubagentNamingStyle,
  parseSubagentNamingStyle,
  parseSubagentModelDescription,
  parseSubagentThinkingLevels,
  type NewConversationSelection,
  maxSubagentModels,
  type ProviderSummary,
  type ThinkingLevel,
} from "@vela/shared";
import { parseCodexSpeedCatalog } from "./codex-speed";
import { createProviderAccount } from "./provider-account";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { clampThinkingLevelFor, thinkingLevelsFor } from "./thinking-level";
import { chmod, copyFile, link, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const defaultThinkingLevel: ThinkingLevel = "medium";
const disabledProjectInstructionSettings: Readonly<ProjectInstructionSettings> = { ...defaultProjectInstructionSettings, enabled: false };

export interface ModelSelection {
  provider: string | null;
  modelId: string | null;
  thinkingLevel: ThinkingLevel;
  newConversationSelection: NewConversationSelection;
  instructions: string;
  projectInstructions: ProjectInstructionSettings;
  /** 允许模型派生子代理时自行选择的模型池。 */
  subagentModels: SubagentModelRef[];
  subagentNamingStyle: SubagentNamingStyle;
  customSubagents: CustomSubagentProfile[];
}

/** 上一次在对话中使用过的模型、思考强度与速度。 */
interface LastUsedSelection {
  provider: string | null;
  modelId: string | null;
  thinkingLevel: ThinkingLevel;
  codexSpeed?: CodexSpeed;
  subagentCodexSpeed?: CodexSpeed;
}

const maxInstructionLength = 4000;

interface PendingPrompt {
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}

interface ModelsFile {
  providers: Record<string, ProviderRecord>;
  rest: Record<string, unknown>;
}

interface ProviderRecord {
  name?: string;
  baseUrl?: string;
  api?: string;
  apiKey?: string;
  models?: ModelRecord[];
  [key: string]: unknown;
}

interface ModelRecord {
  id: string;
  name?: string;
  api?: string;
  reasoning?: boolean;
  contextWindow?: number;
  maxTokens?: number;
  [key: string]: unknown;
}

/**
 * 把「模型配置」与「运行数据」分开：auth.json / models.json / selection.json 从 configDir 读取，
 * 模型目录缓存写进独立的 cacheDir。默认不提供时与桌面行为一致（全部在同一个目录）。
 */
export interface ModelDirectoryOptions {
  configDir: string;
  cacheDir?: string;
  /** 禁止修改模型定义、默认选择以及手动登录 / 登出；OAuth 自动刷新仍可更新 auth.json。 */
  readOnlyConfig?: boolean;
  /** 启动时是否异步刷新远程模型目录；默认 true。 */
  refreshCatalogOnStart?: boolean;
}

export class ModelConfigReadOnlyError extends Error {
  constructor() {
    super("模型配置为只读，不能修改");
    this.name = "ModelConfigReadOnlyError";
  }
}

export class ModelDirectory {
  readonly runtime: ModelRuntime;
  /** 为 false 时 refreshCatalogFromNetwork 不联网。 */
  readonly refreshOnStart: boolean;
  private readonly readOnly: boolean;
  selection: ModelSelection = {
    provider: null,
    modelId: null,
    thinkingLevel: defaultThinkingLevel,
    newConversationSelection: "lastUsed",
    instructions: "",
    projectInstructions: { ...defaultProjectInstructionSettings },
    subagentModels: [],
    subagentNamingStyle: "practical",
    customSubagents: [],
  };

  private lastUsed: LastUsedSelection = {
    provider: null,
    modelId: null,
    thinkingLevel: defaultThinkingLevel,
  };

  private readonly speedCatalogs = new Map<string, { accountId: string; expires: number; result: Promise<Map<string, CodexSpeedTier[]>> }>();
  private profiles = new Map<string, ProviderProfile>();
  private readonly authListeners = new Set<(event: ModelAuthEvent) => void>();
  private readonly pending = new Map<string, PendingPrompt>();
  private loginAbort: AbortController | null = null;

  private constructor(
    private readonly dir: string,
    runtime: ModelRuntime,
    options: Pick<ModelDirectoryOptions, "readOnlyConfig" | "refreshCatalogOnStart"> = {},
  ) {
    this.runtime = runtime;
    this.readOnly = options.readOnlyConfig === true;
    this.refreshOnStart = options.refreshCatalogOnStart !== false;
  }

  static async open(dir: string, options?: ModelDirectoryOptions): Promise<ModelDirectory> {
    const configDir = options?.configDir ?? dir;
    const cacheDir = options?.cacheDir;
    // 只读配置不由我们创建目录；目录缺失时 Pi 的凭据存储会补一个空的 auth.json（{}），
    // 其余配置文件（models.json / selection.json）不会被创建或改动。
    if (!options?.readOnlyConfig) await mkdir(configDir, { recursive: true });
    let modelsStorePath: string | undefined;
    if (cacheDir) {
      await mkdir(cacheDir, { recursive: true, mode: 0o700 });
      modelsStorePath = join(cacheDir, "models-store.json");
      // 源目录里已有的模型缓存复制一份到独立目录，离线也能使用；之后的写入只落在 cacheDir。
      try { await copyFile(join(configDir, "models-store.json"), modelsStorePath, constants.COPYFILE_EXCL); }
      catch { /* 没有源缓存，或缓存已存在 */ }
    }
    const runtime = await ModelRuntime.create({
      authPath: join(configDir, "auth.json"),
      modelsPath: join(configDir, "models.json"),
      ...(modelsStorePath ? { modelsStorePath } : {}),
      allowModelNetwork: false,
    });
    const directory = new ModelDirectory(configDir, runtime, options);
    await directory.loadProviderProfiles();
    const stored = await directory.readSelection();
    directory.selection = stored.selection;
    directory.lastUsed = stored.lastUsed;
    return directory;
  }

  /**
   * Refresh configured providers in the background after the host subscribes to events.
   * Pi applies the account's catalog mode before models.json overrides.
   */
  refreshCatalogFromNetwork(): void {
    if (!this.refreshOnStart) return;
    // PI_OFFLINE 是 Pi 的全局离线开关，设了就完全不联网。
    if (process.env.PI_OFFLINE !== undefined) return;
    void this.runtime
      .refresh({ allowNetwork: true })
      .then(() => {
        this.emit({ type: "catalog" });
      })
      .catch(() => {
        // 远程目录不可用时保留内置快照，不影响正常使用。
      });
  }

  /**
   * Manual refresh bypasses Pi's four-hour interval.
   * Each provider reports its own errors without blocking the others.
   */
  async refreshCatalogNow(): Promise<ModelRefreshResult> {
    if (process.env.PI_OFFLINE !== undefined) return { catalog: await this.catalog(), offline: true, errors: [] };
    const result = await this.runtime.refresh({ allowNetwork: true, force: true });
    this.emit({ type: "catalog" });
    const errors = [...result.errors].map(([provider, error]) => ({ provider, message: error.message }));
    return { catalog: await this.catalog(), offline: false, errors };
  }

  /**
   * 读取 ChatGPT 订阅（openai-codex）的 5 小时 / 每周额度。
   * 用 Pi 解析并按需刷新过的登录令牌请求 ChatGPT 的 wham/usage；窗口按时长而不是 primary/secondary 归类，
   * 只有周额度的计划（如 Pro）只会得到一个窗口。
   * 返回 null 表示这个提供方没有额度可读（不是 GPT 订阅、没登录、离线模式）；网络或服务端的临时失败会抛错，
   * 让界面保留上一次的数值，而不是把圆环藏起来。
   */
  async usageLimits(providerId: string): Promise<UsageLimits | null> {
    if ((this.profiles.get(providerId)?.account?.builtinId ?? providerId) !== codexProviderId || process.env.PI_OFFLINE !== undefined) return null;
    const result = await this.runtime.getAuth(providerId);
    const token = result?.auth.apiKey;
    const accountId = token ? chatgptAccountId(token) : null;
    if (!token || !accountId) return null;
    let failure: unknown;
    // chatgpt.com 偶尔在 TLS 握手时就断开连接，重试一次通常就恢复。
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 800));
      try {
        const response = await fetch(codexUsageUrl, {
          headers: { Authorization: `Bearer ${token}`, "chatgpt-account-id": accountId, originator: "pi", Accept: "application/json" },
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error(`额度接口返回 ${response.status}`);
        return parseCodexUsage(providerId, await response.json(), Date.now());
      } catch (error) {
        failure = error;
      }
    }
    throw failure instanceof Error ? failure : new Error("无法读取额度");
  }

  async codexSpeedTiers(provider: string, model: string): Promise<CodexSpeedTier[]> {
    if ((this.profiles.get(provider)?.account?.builtinId ?? provider) !== codexProviderId ||
        this.runtime.getModel(provider, model)?.api !== "openai-codex-responses" || process.env.PI_OFFLINE !== undefined) return [];
    const credentials = await this.runtime.listCredentials();
    if (!credentials.some(credential => credential.providerId === provider && credential.type === "oauth")) return [];
    const token = (await this.runtime.getAuth(provider))?.auth.apiKey;
    const accountId = token && chatgptAccountId(token);
    if (!token || !accountId) return [];
    let cached = this.speedCatalogs.get(provider);
    if (!cached || cached.accountId !== accountId || cached.expires <= Date.now()) {
      const result = fetch(codexModelsUrl, {
        headers: { Authorization: `Bearer ${token}`, "ChatGPT-Account-Id": accountId, originator: "codex_cli_rs", Accept: "application/json" },
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      }).then(async response => {
        if (!response.ok) throw new Error(`Codex model catalog HTTP ${response.status}`);
        return parseCodexSpeedCatalog(await response.json());
      });
      cached = { accountId, expires: Date.now() + 5 * 60_000, result };
      this.speedCatalogs.set(provider, cached);
    }
    try {
      return (await cached.result).get(model) ?? [];
    } catch (error) {
      if (this.speedCatalogs.get(provider) === cached) this.speedCatalogs.delete(provider);
      throw error;
    }
  }

  subscribeAuth(listener: (event: ModelAuthEvent) => void): () => void {
    this.authListeners.add(listener);
    return () => {
      this.authListeners.delete(listener);
    };
  }

  async catalog(): Promise<ModelCatalog> {
    const custom = await this.readCustomKeys();
    const stored = new Set((await this.runtime.listCredentials()).map((item) => item.providerId));
    const available = new Set(this.runtime.getAvailableSnapshot().map(modelKey));
    const file = await this.readModelsFile();
    const providers: ProviderSummary[] = [];
    const models: ModelSummary[] = [];

    for (const provider of this.runtime.getProviders()) {
      const methods = authMethods(provider.auth);
      const status = this.runtime.getProviderAuthStatus(provider.id);
      const endpoint = customEndpoint(file.providers[provider.id]);
      const customProvider = provider.id in file.providers;
      const providerModels = provider.getModels();
      if (methods.length === 0 && !status.configured && !customProvider) continue;
      // This is Vela's chat catalog. Pi 1.0 also supplies classifier-only providers.
      const profile = this.profiles.get(provider.id);
      const catalogMode = this.runtime.getProviderCatalogMode(provider.id);
      if (providerModels.length === 0 && !customProvider && !profile?.account && !(catalogMode && status.configured)) continue;

      const name = this.providerName(provider.id);
      providers.push({
        id: provider.id, name,
        ...(profile?.account && { builtinId: profile.account.builtinId }),
        ...(profile?.note && { note: profile.note }),
        ...(catalogMode && { catalogMode }),
        authenticated: status.configured,
        stored: stored.has(provider.id),
        custom: customProvider,
        authSource: isAuthSource(status.source) ? status.source : null,
        methods,
        endpoint,
        modelCount: providerModels.length,
      });

      for (const model of providerModels) {
        models.push(summarizeModel(model, providerDisplayName({ name, note: profile?.note }), available.has(modelKey(model)), custom.has(modelKey(model))));
      }
    }

    providers.sort((a, b) => Number(b.authenticated) - Number(a.authenticated) || a.name.localeCompare(b.name, "zh"));
    models.sort((a, b) => a.providerName.localeCompare(b.providerName, "zh") || a.name.localeCompare(b.name, "zh"));
    return { providers, models, error: this.runtime.getError() ?? null };
  }

  modelForSelection(): Model<Api> | undefined {
    const { provider, modelId } = this.selection;
    if (!provider || !modelId) return undefined;
    return this.runtime.getModel(provider, modelId);
  }

  /** Model IDs may themselves contain slashes (e.g. OpenRouter). */
  catalogCost(key: string) {
    const separator = key.indexOf("/");
    if (separator < 1) return undefined;
    return parseCatalogCost(this.runtime.getModel(key.slice(0, separator), key.slice(separator + 1))?.cost);
  }

  availableSelection(): Model<Api> | undefined {
    const model = this.modelForSelection();
    if (!model || !this.isAvailable(model)) return undefined;
    return model;
  }

  /** 「沿用上次使用」时,上一次用过的、当前仍然可用的模型。 */
  availableLastUsed(): Model<Api> | undefined {
    const { provider, modelId } = this.lastUsed;
    if (!provider || !modelId) return undefined;
    const model = this.runtime.getModel(provider, modelId);
    if (!model || !this.isAvailable(model)) return undefined;
    return model;
  }

  lastUsedThinkingLevel(): ThinkingLevel {
    return this.lastUsed.thinkingLevel;
  }

  lastUsedCodexSpeed(): CodexSpeed | undefined {
    return this.lastUsed.codexSpeed;
  }

  lastUsedSubagentCodexSpeed(): CodexSpeed | undefined {
    return this.lastUsed.subagentCodexSpeed;
  }

  async rememberLastUsed(provider: string, modelId: string, thinkingLevel: ThinkingLevel,
    { codexSpeed, subagentCodexSpeed }: Pick<LastUsedSelection, "codexSpeed" | "subagentCodexSpeed"> = {}): Promise<void> {
    if (
      this.lastUsed.provider === provider &&
      this.lastUsed.modelId === modelId &&
      this.lastUsed.thinkingLevel === thinkingLevel &&
      this.lastUsed.codexSpeed === codexSpeed &&
      this.lastUsed.subagentCodexSpeed === subagentCodexSpeed
    ) {
      return;
    }
    this.lastUsed = { provider, modelId, thinkingLevel, codexSpeed, subagentCodexSpeed };
    if (this.readOnly) return;
    await this.writeSelection();
  }

  /** 界面显示名。不同供应商下有同名可用模型时,加上供应商名以示区分。 */
  displayName(model: Model<Api>): string {
    const name = baseName(model);
    const key = name.toLowerCase();
    const clash = this.runtime
      .getAvailableSnapshot()
      .some((item) => item.provider !== model.provider && baseName(item).toLowerCase() === key);
    if (!clash) return name;
    return `${providerDisplayName({ name: this.providerName(model.provider), note: this.profiles.get(model.provider)?.note })} · ${name}`;
  }

  isAvailable(model: { provider: string; id: string }): boolean {
    return this.runtime.getAvailableSnapshot().some((item) => item.provider === model.provider && item.id === model.id);
  }

  async select(providerId: string, modelId: string): Promise<Model<Api>> {
    this.assertWritable();
    const model = this.runtime.getModel(providerId, modelId);
    if (!model) throw new Error("找不到这个模型");
    if (!this.isAvailable(model)) throw new Error("这个模型还不能使用，请先登录或填写密钥");
    this.selection = {
      ...this.selection,
      provider: model.provider,
      modelId: model.id,
      thinkingLevel: clampLevel(model, this.selection.thinkingLevel),
    };
    await this.writeSelection();
    return model;
  }

  async setThinkingLevel(level: ThinkingLevel, model: Model<Api> | undefined): Promise<ThinkingLevel> {
    this.assertWritable();
    const next = model ? clampLevel(model, level) : level;
    this.selection = { ...this.selection, thinkingLevel: next };
    await this.writeSelection();
    return next;
  }

  getSettings(): AgentSettings {
    return {
      provider: this.selection.provider,
      modelId: this.selection.modelId,
      thinkingLevel: this.selection.thinkingLevel,
      newConversationSelection: this.selection.newConversationSelection,
      instructions: this.selection.instructions,
      projectInstructions: { ...this.selection.projectInstructions },
      subagentModels: structuredClone(this.selection.subagentModels),
      subagentNamingStyle: this.selection.subagentNamingStyle,
      customSubagents: structuredClone(this.selection.customSubagents),
    };
  }

  /** 模型池里当前仍然可用的模型（按池内顺序）；子代理派生时只能从这里选。 */
  availableSubagentModels() {
    const result: { model: Model<Api>; thinkingLevels: ThinkingLevel[]; description?: string }[] = [];
    for (const ref of this.selection.subagentModels) {
      const model = this.runtime.getModel(ref.provider, ref.modelId);
      if (model && this.isAvailable(model)) {
        const levels = thinkingLevelsFor(model).filter(level => !ref.thinkingLevels || ref.thinkingLevels.includes(level));
        result.push({ model, thinkingLevels: levels, ...(ref.description && { description: ref.description }) });
      }
    }
    return result;
  }

  /** 写入新建对话的默认值,不改已经打开的会话。 */
  async saveSettings(input: AgentSettings): Promise<AgentSettings> {
    this.assertWritable();
    if (!isThinkingLevel(input.thinkingLevel)) throw new Error("不支持这个思考强度");
    const newConversationSelection = isNewConversationSelection(input.newConversationSelection)
      ? input.newConversationSelection
      : "lastUsed";
    const instructions = normalizeInstructions(input.instructions);
    const projectInstructions = Object.hasOwn(input, "projectInstructions")
      ? parseProjectInstructionSettings(input.projectInstructions)
      : this.selection.projectInstructions;
    const hasProvider = Boolean(input.provider);
    const hasModel = Boolean(input.modelId);
    if (hasProvider !== hasModel) throw new Error("需要同时选择提供方和模型");

    let provider: string | null = null;
    let modelId: string | null = null;
    let thinkingLevel: ThinkingLevel = input.thinkingLevel;
    if (input.provider && input.modelId) {
      const model = this.runtime.getModel(input.provider, input.modelId);
      if (!model) throw new Error("找不到这个模型");
      if (!this.isAvailable(model)) throw new Error("这个模型还不能使用，请先登录或填写密钥");
      provider = model.provider;
      modelId = model.id;
      thinkingLevel = clampLevel(model, input.thinkingLevel);
    }

    const subagentModels = input.subagentModels === undefined
      ? this.selection.subagentModels
      : normalizeModelRefs(input.subagentModels, true);
    const subagentNamingStyle = parseSubagentNamingStyle(input.subagentNamingStyle) ?? this.selection.subagentNamingStyle;
    const next = { ...this.selection, provider, modelId, thinkingLevel, newConversationSelection, instructions, projectInstructions, subagentModels, subagentNamingStyle };
    const poolChanged = !isDeepStrictEqual(this.selection.subagentModels, subagentModels);
    await this.writeSelection(next);
    this.selection = next;
    if (poolChanged) this.emit({ type: "catalog" });
    return this.getSettings();
  }

  async saveCustomSubagents(input: unknown, previous?: unknown): Promise<AgentSettings> {
    this.assertWritable();
    let profiles = parseCustomSubagents(input);
    if (previous !== undefined) {
      const base = new Map(parseCustomSubagents(previous).map(profile => [profile.id, profile]));
      const updates = new Map(profiles.map(profile => [profile.id, profile]));
      const current = new Map(this.selection.customSubagents.map(profile => [profile.id, profile]));
      for (const id of new Set([...base.keys(), ...updates.keys()])) {
        const before = base.get(id);
        const after = updates.get(id);
        if (isDeepStrictEqual(before, after) || isDeepStrictEqual(current.get(id), after)) continue;
        if (!isDeepStrictEqual(current.get(id), before)) {
          throw new Error("自定义子代理已被其他窗口修改，请重新检查");
        }
        if (after) current.set(id, after);
        else current.delete(id);
      }
      profiles = parseCustomSubagents([...current.values()]);
    }
    await this.writeSelection({ ...this.selection, customSubagents: profiles });
    this.selection.customSubagents = profiles;
    return this.getSettings();
  }

  requireAvailable(providerId: string, modelId: string): Model<Api> {
    const model = this.runtime.getModel(providerId, modelId);
    if (!model) throw new Error("找不到这个模型");
    if (!this.isAvailable(model)) throw new Error("这个模型还不能使用，请先登录或填写密钥");
    return model;
  }

  async addCustom(input: CustomModelInput): Promise<{ providerId: string; modelId: string }> {
    this.assertWritable();
    const providerId = parseProviderId(input.providerId);
    const modelId = parseModelId(input.modelId);
    const baseUrl = parseHttpUrl(input.baseUrl);
    const api = parseApi(input.api);
    const providerName = optionalText(input.providerName, "提供方名称", 80);
    const modelName = optionalText(input.modelName, "模型名称", 120);
    const contextWindow = optionalCount(input.contextWindow, "上下文长度");
    const maxTokens = optionalCount(input.maxTokens, "输出上限");
    const apiKey = input.apiKey.trim();
    if (apiKey.length > 8000) throw new Error("密钥过长");

    const existingProvider = this.runtime.getProvider(providerId);
    const file = await this.readModelsFile();
    const current = file.providers[providerId];
    if (existingProvider && !current) {
      throw new Error("这是内置提供方，请使用登录，不要把它写成自定义接口");
    }
    if (!current && !apiKey) throw new Error("新接口需要填写密钥");

    const efforts = parseCustomReasoningEfforts(input.reasoningEfforts);
    const existingMap = this.runtime.getModel(providerId, modelId)?.thinkingLevelMap;
    let thinkingLevelMap: Model<Api>["thinkingLevelMap"];
    if (efforts) {
      thinkingLevelMap = { off: null, minimal: null };
      for (const level of customReasoningLevels) {
        const wireValue = level === "xhigh" ? level : existingMap?.[level] ?? level;
        thinkingLevelMap[level] = efforts.includes(level) ? wireValue : null;
      }
    } else if (existingMap?.xhigh === "extra" || existingMap?.xhigh === "extra high") {
      thinkingLevelMap = { ...existingMap, xhigh: "xhigh" };
    }
    const nextProvider: ProviderRecord = {
      ...(current ?? {}),
      baseUrl,
      api,
      models: upsertModel(current?.models ?? [], {
        id: modelId,
        ...(modelName ? { name: modelName } : {}),
        api,
        reasoning: efforts ? efforts.length > 0 : input.reasoning,
        ...(thinkingLevelMap && { thinkingLevelMap }),
        ...(contextWindow ? { contextWindow } : {}),
        ...(maxTokens ? { maxTokens } : {}),
      }),
    };
    if (providerName) nextProvider.name = providerName;
    else if (!nextProvider.name) delete nextProvider.name;
    if (apiKey) nextProvider.apiKey = apiKey;
    else if (!nextProvider.apiKey) throw new Error("这个接口还没有密钥");

    file.providers[providerId] = nextProvider;
    await this.writeModelsFile(file);
    await this.reloadModels();
    const loaded = this.runtime.getModel(providerId, modelId);
    if (!loaded) throw new Error(this.runtime.getError() ?? "模型没有加载成功");
    return { providerId, modelId };
  }

  async removeCustom(providerId: string, modelId: string): Promise<void> {
    this.assertWritable();
    const file = await this.readModelsFile();
    const current = file.providers[providerId];
    const models = current?.models ?? [];
    if (!current || !models.some((model) => model.id === modelId)) {
      throw new Error("只能删除在这里添加的模型");
    }
    const remaining = models.filter((model) => model.id !== modelId);
    if (remaining.length === 0 && isManagedProvider(current)) {
      file.providers = Object.fromEntries(Object.entries(file.providers).filter(([id]) => id !== providerId));
    }
    else file.providers[providerId] = { ...current, models: remaining };
    await this.writeModelsFile(file);
    await this.reloadModels();
    if (!file.providers[providerId] && this.profiles.has(providerId)) {
      await this.writeProviderProfile(providerId, undefined);
    }
    if (this.selection.provider === providerId && this.selection.modelId === modelId) {
      this.selection = { ...this.selection, provider: null, modelId: null };
      await this.writeSelection();
    }
  }

  private providerName(id: string): string {
    const name = this.runtime.getProvider(id)?.name || id;
    return id === "openai-codex" && name === "OpenAI Codex (legacy)" ? "OpenAI Codex OAuth" : name;
  }

  private async loadProviderProfiles(): Promise<void> {
    let raw: string;
    try { raw = await readFile(join(this.dir, "provider-profiles.json"), "utf8"); }
    catch (error) { if (isMissingFile(error)) return; throw error; }
    for (const [id, value] of Object.entries(JSON.parse(raw) as Record<string, unknown>)) {
      const profile = parseProviderProfile(id, value);
      if (!profile) continue;
      const { account } = profile;
      if (account) {
        if (this.runtime.getProvider(id) || !this.runtime.getProvider(account.builtinId)) continue;
        this.runtime.registerNativeProvider(await createProviderAccount(account.builtinId, id,
          `${this.providerName(account.builtinId)} #${account.number}`));
      }
      this.profiles.set(id, profile);
    }
    if ([...this.profiles.values()].some(profile => profile.account)) await this.reloadModels();
    for (const [id, profile] of this.profiles) {
      if (profile.catalogMode && this.runtime.getProviderCatalogMode(id)) {
        await this.runtime.setProviderCatalogMode(id, profile.catalogMode);
      }
    }
  }

  private async writeProviderProfile(id: string, profile: ProviderProfile | undefined): Promise<void> {
    const next = new Map(this.profiles);
    if (profile?.account || profile?.note || profile?.catalogMode) next.set(id, profile);
    else if (!next.delete(id)) return;
    await writePrivateJson(join(this.dir, "provider-profiles.json"), Object.fromEntries(next));
    this.profiles = next;
    const mode = next.get(id)?.catalogMode ?? "latest";
    const current = this.runtime.getProviderCatalogMode(id);
    if (current && current !== mode) await this.runtime.setProviderCatalogMode(id, mode);
  }

  async addProviderAccount(builtinId: string): Promise<string> {
    this.assertWritable();
    const base = this.runtime.getProvider(builtinId);
    if (!base || this.profiles.get(builtinId)?.account || (await this.readModelsFile()).providers[builtinId] ||
        !authMethods(base.auth).length) throw new Error("找不到这个内置提供方");
    if (!this.runtime.getProviderAuthStatus(builtinId).configured && !this.profiles.get(builtinId)?.note) return builtinId;

    const numbers = [...this.profiles.values()].flatMap(({ account }) => account?.builtinId === builtinId ? [account.number] : []);
    const number = Math.max(1, ...numbers) + 1;
    const id = `${builtinId}@${randomUUID()}`;
    const provider = await createProviderAccount(builtinId, id, `${this.providerName(builtinId)} #${number}`);
    await this.writeProviderProfile(id, { account: { builtinId, number } });
    this.runtime.registerNativeProvider(provider);
    this.emit({ type: "catalog" });
    return id;
  }

  async setProviderNote(id: string, value: string): Promise<void> {
    this.assertWritable();
    if (!this.runtime.getProvider(id)) throw new Error("找不到这个提供方");
    const note = optionalText(value, "供应商备注", maxProviderNoteLength);
    await this.writeProviderProfile(id, { ...this.profiles.get(id), note });
    this.emit({ type: "catalog" });
  }

  async setProviderCatalogMode(id: string, mode: ProviderCatalogMode): Promise<void> {
    this.assertWritable();
    const current = this.runtime.getProviderCatalogMode(id);
    if (!current || (mode !== "latest" && mode !== "merged")) throw new Error("模型设置不正确");
    if (current === mode) return;
    await this.writeProviderProfile(id, { ...this.profiles.get(id), catalogMode: mode === "merged" ? mode : undefined });
    this.emit({ type: "catalog" });
  }

  async removeProviderAccount(id: string): Promise<void> {
    this.assertWritable();
    if ((await this.readModelsFile()).providers[id]) throw new Error("只能移除内置提供方账号");
    const account = this.profiles.get(id)?.account;
    this.speedCatalogs.delete(id);
    await this.runtime.logout(id);
    await this.writeProviderProfile(id, undefined);
    if (account) {
      this.runtime.unregisterProvider(id);
      if (this.selection.provider === id) {
        this.selection = { ...this.selection, provider: null, modelId: null };
        await this.writeSelection();
      }
    }
    this.emit({ type: "catalog" });
  }

  async logout(providerId: string): Promise<void> {
    this.assertWritable();
    this.speedCatalogs.delete(providerId);
    await this.runtime.logout(providerId);
    this.emit({ type: "catalog" });
  }

  async login(providerId: string, type: AuthType): Promise<"ok" | "cancelled"> {
    this.assertWritable();
    if (this.loginAbort) throw new Error("已有一个登录在进行");
    const provider = this.runtime.getProvider(providerId);
    if (!provider) throw new Error("找不到这个提供方");
    if (type === "oauth" && !provider.auth.oauth) {
      throw new Error("这个提供方不支持登录");
    }
    if (type === "api_key" && !provider.auth.apiKey?.login) throw new Error("这个提供方不支持填写密钥");

    const abort = new AbortController();
    this.loginAbort = abort;
    try {
      const builtinId = this.profiles.get(providerId)?.account?.builtinId ?? providerId;
      const installationId = builtinId === "openai" && type === "oauth"
        ? await openAIInstallationId(this.dir)
        : undefined;
      await this.runtime.login(providerId, type, this.interaction(abort.signal),
        installationId ? { agentName: "Vela", getDeviceId: () => installationId } : undefined);
      this.speedCatalogs.delete(providerId);
      this.emit({ type: "catalog" });
      return abort.signal.aborted ? "cancelled" : "ok";
    } catch (error) {
      if (abort.signal.aborted || isCancelled(error)) return "cancelled";
      throw error;
    } finally {
      this.rejectPending(new LoginCancelled());
      this.loginAbort = null;
      this.emit({ type: "cleared" });
    }
  }

  replyLogin(promptId: string, value: string | null): void {
    const pending = this.pending.get(promptId);
    if (!pending) return;
    if (value === null) {
      pending.reject(new LoginCancelled());
      this.loginAbort?.abort();
      return;
    }
    pending.resolve(value);
  }

  cancelLogin(): void {
    this.loginAbort?.abort();
    this.rejectPending(new LoginCancelled());
  }

  private interaction(signal: AbortSignal): AuthInteraction {
    return {
      signal,
      notify: (event) => {
        const notice = toNotice(event);
        if (notice) this.emit({ type: "notice", notice });
      },
      prompt: (prompt) => this.ask(prompt, signal),
    };
  }

  private ask(prompt: AuthPrompt, loginSignal: AbortSignal): Promise<string> {
    if (prompt.signal?.aborted || loginSignal.aborted) return Promise.reject(new LoginCancelled());
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const finish = (error?: Error, value?: string) => {
        if (!this.pending.delete(id)) return;
        prompt.signal?.removeEventListener("abort", onPromptAbort);
        loginSignal.removeEventListener("abort", onLoginAbort);
        this.emit({ type: "cleared" });
        if (error) reject(error);
        else resolve(value ?? "");
      };
      const onPromptAbort = () => finish(new PromptClosed());
      const onLoginAbort = () => finish(new LoginCancelled());
      this.pending.set(id, {
        resolve: (value) => finish(undefined, value),
        reject: (error) => finish(error),
      });
      prompt.signal?.addEventListener("abort", onPromptAbort, { once: true });
      loginSignal.addEventListener("abort", onLoginAbort, { once: true });
      this.emit({ type: "prompt", request: { id, prompt: serializePrompt(prompt) } });
    });
  }

  private rejectPending(error: Error): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      pending.reject(error);
    }
  }

  private emit(event: ModelAuthEvent): void {
    for (const listener of this.authListeners) listener(event);
  }

  private async reloadModels(): Promise<void> {
    await this.runtime.refresh({ allowNetwork: false });
  }

  private async readSelection(): Promise<{ selection: ModelSelection; lastUsed: LastUsedSelection }> {
    const fallback = { selection: this.selection, lastUsed: this.lastUsed };
    try {
      const parsed = JSON.parse(await readFile(this.selectionPath, "utf8")) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("selection.json 格式不正确");
      const record = parsed as Record<string, unknown>;
      const provider = typeof record.provider === "string" ? record.provider : null;
      const modelId = typeof record.modelId === "string" ? record.modelId : null;
      const thinkingLevel = typeof record.thinkingLevel === "string" && isThinkingLevel(record.thinkingLevel)
        ? record.thinkingLevel
        : defaultThinkingLevel;
      const newConversationSelection =
        typeof record.newConversationSelection === "string" && isNewConversationSelection(record.newConversationSelection)
          ? record.newConversationSelection
          : "lastUsed";
      return {
        selection: {
          provider, modelId, thinkingLevel, newConversationSelection,
          instructions: readInstructions(record.instructions),
          projectInstructions: readProjectInstructionSettings(record.projectInstructions),
          subagentModels: normalizeModelRefs(record.subagentModels, false),
          subagentNamingStyle: parseSubagentNamingStyle(record.subagentNamingStyle, false) ?? "practical",
          customSubagents: parseCustomSubagents(record.customSubagents, false),
        },
        lastUsed: readLastUsed(record.lastUsed),
      };
    } catch (error) {
      if (isMissingFile(error)) return fallback;
      return { ...fallback, selection: { ...fallback.selection, projectInstructions: { ...disabledProjectInstructionSettings } } };
    }
  }

  private async writeSelection(selection = this.selection): Promise<void> {
    const body: Record<string, unknown> = {
      thinkingLevel: selection.thinkingLevel,
      newConversationSelection: selection.newConversationSelection,
      instructions: selection.instructions,
      projectInstructions: selection.projectInstructions,
      subagentNamingStyle: selection.subagentNamingStyle,
    };
    if (selection.subagentModels.length > 0) body.subagentModels = selection.subagentModels;
    if (selection.customSubagents.length > 0) body.customSubagents = selection.customSubagents;
    if (selection.provider && selection.modelId) {
      body.provider = selection.provider;
      body.modelId = selection.modelId;
    }
    if (this.lastUsed.provider && this.lastUsed.modelId) {
      body.lastUsed = this.lastUsed;
    }
    await writePrivateJson(this.selectionPath, body);
  }

  private async readModelsFile(): Promise<ModelsFile> {
    try {
      const parsed = JSON.parse(await readFile(this.modelsPath, "utf8")) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("models.json 格式不正确");
      const providers = "providers" in parsed ? parsed.providers : undefined;
      if (providers === undefined) return { providers: {}, rest: parsed as Record<string, unknown> };
      if (!providers || typeof providers !== "object" || Array.isArray(providers)) throw new Error("models.json 格式不正确");
      const rest = { ...(parsed as Record<string, unknown>) };
      delete rest.providers;
      return { providers: providers as Record<string, ProviderRecord>, rest };
    } catch (error) {
      if (isMissingFile(error)) return { providers: {}, rest: {} };
      throw error instanceof Error ? error : new Error("无法读取模型配置");
    }
  }

  private async readCustomKeys(): Promise<Set<string>> {
    const file = await this.readModelsFile();
    const keys = new Set<string>();
    for (const [providerId, provider] of Object.entries(file.providers)) {
      for (const model of provider.models ?? []) {
        if (model && typeof model.id === "string") keys.add(`${providerId}\0${model.id}`);
      }
    }
    return keys;
  }

  private async writeModelsFile(file: ModelsFile): Promise<void> {
    await writePrivateJson(this.modelsPath, { ...file.rest, providers: file.providers });
  }

  private assertWritable(): void {
    if (this.readOnly) throw new ModelConfigReadOnlyError();
  }

  private get selectionPath(): string {
    return join(this.dir, "selection.json");
  }

  private get modelsPath(): string {
    return join(this.dir, "models.json");
  }
}

class LoginCancelled extends Error {
  constructor() {
    super("已取消登录");
    this.name = "LoginCancelled";
  }
}

class PromptClosed extends Error {
  constructor() {
    super("登录步骤已结束");
    this.name = "PromptClosed";
  }
}

function isCancelled(error: unknown): boolean {
  return error instanceof LoginCancelled || (error instanceof Error && /login cancelled/i.test(error.message));
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function isThinkingLevel(value: string): value is ThinkingLevel {
  return (thinkingLevels as readonly string[]).includes(value);
}

function isNewConversationSelection(value: string): value is NewConversationSelection {
  return value === "default" || value === "lastUsed";
}

/** 读取持久化的「上次使用」记录;缺字段或格式不对时按未记录处理。 */
function readLastUsed(value: unknown): LastUsedSelection {
  const empty: LastUsedSelection = { provider: null, modelId: null, thinkingLevel: defaultThinkingLevel };
  if (!value || typeof value !== "object") return empty;
  const record = value as Record<string, unknown>;
  const provider = typeof record.provider === "string" ? record.provider : null;
  const modelId = typeof record.modelId === "string" ? record.modelId : null;
  if (!provider || !modelId) return empty;
  const thinkingLevel = typeof record.thinkingLevel === "string" && isThinkingLevel(record.thinkingLevel)
    ? record.thinkingLevel
    : defaultThinkingLevel;
  return { provider, modelId, thinkingLevel,
    codexSpeed: isCodexSpeed(record.codexSpeed) ? record.codexSpeed : undefined,
    subagentCodexSpeed: isCodexSpeed(record.subagentCodexSpeed) ? record.subagentCodexSpeed : undefined,
  };
}

/** 读取模型池：去重、丢弃格式不对的项。strict 时（来自界面的保存）格式不对或超过上限直接报错。 */
function normalizeModelRefs(value: unknown, strict: boolean): SubagentModelRef[] {
  if (!Array.isArray(value)) {
    if (strict) throw new Error("子代理模型池格式不正确");
    return [];
  }
  const seen = new Set<string>();
  const result: SubagentModelRef[] = [];
  for (const item of value) {
    const record = item && typeof item === "object" ? item as Record<string, unknown> : null;
    const provider = typeof record?.provider === "string" ? record.provider : "";
    const modelId = typeof record?.modelId === "string" ? record.modelId : "";
    if (!provider || !modelId) {
      if (strict) throw new Error("子代理模型池格式不正确");
      continue;
    }
    const key = modelKey({ provider, id: modelId });
    if (seen.has(key)) continue;
    try {
      const levels = parseSubagentThinkingLevels(record?.thinkingLevels);
      const description = parseSubagentModelDescription(record?.description, strict);
      result.push({ provider, modelId, ...(levels && { thinkingLevels: levels }), ...(description && { description }) });
      seen.add(key);
    } catch (error) {
      if (strict) throw error;
    }
  }
  if (result.length > maxSubagentModels) {
    if (strict) throw new Error("子代理模型池里的模型太多");
    return result.slice(0, maxSubagentModels);
  }
  return result;
}

function readProjectInstructionSettings(value: unknown): ProjectInstructionSettings {
  if (value === undefined) return { ...defaultProjectInstructionSettings };
  try {
    return parseProjectInstructionSettings(value);
  } catch {
    return { ...disabledProjectInstructionSettings };
  }
}

function readInstructions(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").trim().slice(0, maxInstructionLength);
}

function normalizeInstructions(value: string): string {
  const text = value.replace(/\r\n/g, "\n").trim();
  if (text.length > maxInstructionLength) throw new Error("额外指令过长");
  return text;
}

const clampLevel = clampThinkingLevelFor;
const supportedLevels = thinkingLevelsFor;

function modelKey(model: { provider: string; id: string }): string {
  return `${model.provider}\0${model.id}`;
}

function baseName(model: { name?: string; provider: string; id: string }): string {
  return model.name?.trim() || `${model.provider}/${model.id}`;
}

function summarizeModel(model: Model<Api>, providerName: string, available: boolean, custom: boolean): ModelSummary {
  const levels = supportedLevels(model);
  const cost = parseCatalogCost(model.cost);
  return {
    provider: model.provider,
    providerName,
    id: model.id,
    name: model.name?.trim() || model.id,
    reasoning: model.reasoning,
    vision: model.input?.includes("image") ?? false,
    contextWindow: model.contextWindow,
    ...(cost && { cost }),
    available,
    custom,
    thinkingLevels: levels,
    ...(custom && { reasoningEfforts: customReasoningLevels.filter(level => levels.includes(level)) }),
  };
}

function authMethods(auth: { apiKey?: { name?: string; login?: unknown }; oauth?: { name?: string; loginLabel?: string } }): AuthMethodSummary[] {
  const methods: AuthMethodSummary[] = [];
  if (auth.apiKey?.login) methods.push({ type: "api_key", label: auth.apiKey.name || "API 密钥" });
  if (auth.oauth) methods.push({ type: "oauth", label: auth.oauth.loginLabel || auth.oauth.name || "登录" });
  return methods;
}

function customEndpoint(provider: ProviderRecord | undefined): ProviderSummary["endpoint"] {
  if (!provider?.baseUrl || !provider.api) return null;
  return { baseUrl: provider.baseUrl, api: provider.api };
}

function upsertModel(models: ModelRecord[], next: ModelRecord): ModelRecord[] {
  const index = models.findIndex((model) => model.id === next.id);
  if (index < 0) return [...models, next];
  return models.map((model, itemIndex) => (itemIndex === index ? { ...model, ...next } : model));
}

function isManagedProvider(provider: ProviderRecord): boolean {
  return Object.keys(provider).every((key) => key === "name" || key === "baseUrl" || key === "api" || key === "apiKey" || key === "models");
}

function parseProviderId(value: string): string {
  const id = value.trim();
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(id)) throw new Error("提供方名称只能包含字母、数字、点、下划线和短横线");
  return id;
}

function parseModelId(value: string): string {
  const id = value.trim();
  if (!id || id.length > 200 || /[\r\n]/.test(id)) throw new Error("模型 ID 不正确");
  return id;
}

function parseHttpUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("接口地址不正确");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("接口地址需要以 http 或 https 开头");
  return url.toString().replace(/\/$/, "");
}

function parseApi(value: string): CustomModelApi {
  if ((customModelApis as readonly string[]).includes(value)) return value as CustomModelApi;
  throw new Error("不支持这个接口类型");
}

function optionalText(value: string, label: string, max: number): string {
  const text = value.trim();
  if (text.length > max) throw new Error(`${label}过长`);
  return text;
}

function optionalCount(value: number | null, label: string): number | undefined {
  if (value === null) return undefined;
  if (!Number.isInteger(value) || value < 1 || value > 10_000_000) throw new Error(`${label}需要是正整数`);
  return value;
}

function toNotice(event: AuthEvent): AuthNotice | null {
  if (event.type === "progress") return { type: "progress", message: clip(event.message, 500) };
  if (event.type === "info") {
    return {
      type: "info",
      message: clip(event.message, 1000),
      links: event.links?.flatMap((link) => {
        const url = httpUrl(link.url);
        return url ? [{ url, label: link.label ? clip(link.label, 80) : undefined }] : [];
      }),
    };
  }
  if (event.type === "auth_url") {
    const url = httpUrl(event.url);
    if (!url) return null;
    return { type: "auth_url", url, instructions: event.instructions ? clip(event.instructions, 500) : undefined };
  }
  if (event.type === "device_code") {
    const verificationUri = httpUrl(event.verificationUri);
    if (!verificationUri || !event.userCode.trim()) return null;
    return {
      type: "device_code",
      userCode: clip(event.userCode.trim(), 80),
      verificationUri,
      expiresInSeconds: event.expiresInSeconds,
    };
  }
  return null;
}

function serializePrompt(prompt: AuthPrompt): AuthPromptRequest["prompt"] {
  if (prompt.type === "select") {
    return {
      type: "select",
      message: clip(prompt.message, 1000),
      options: prompt.options.slice(0, 50).map((option) => ({
        id: option.id,
        label: clip(option.label, 160),
        description: option.description ? clip(option.description, 300) : undefined,
      })),
    };
  }
  return {
    type: prompt.type,
    message: clip(prompt.message, 1000),
    placeholder: prompt.placeholder ? clip(prompt.placeholder, 200) : undefined,
  };
}

function httpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

async function openAIInstallationId(dir: string): Promise<string> {
  const path = join(dir, "openai-installation-id");
  try {
    return (await readFile(path, "utf8")).trim();
  } catch (error) {
    if (!isMissingFile(error)) throw error;
  }

  // Publish a complete ID atomically, even when two Vela processes first sign in together.
  const id = randomUUID();
  const temporary = `${path}.${id}.tmp`;
  await writeFile(temporary, id, { mode: 0o600, flag: "wx" });
  try {
    await link(temporary, path);
    return id;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    return (await readFile(path, "utf8")).trim();
  } finally {
    await unlink(temporary);
  }
}

async function writePrivateJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
  await chmod(path, 0o600);
}

function isAuthSource(value: string | undefined): value is AuthSource {
  return value === "stored"
    || value === "runtime"
    || value === "environment"
    || value === "fallback"
    || value === "models_json_key"
    || value === "models_json_command";
}

const codexProviderId = "openai-codex";
const codexUsageUrl = "https://chatgpt.com/backend-api/wham/usage";
// Codex filters the account's catalog by client version. Recheck new Pi models against this catalog on upgrades.
const codexModelsUrl = "https://chatgpt.com/backend-api/codex/models?client_version=0.177.1";

/** ChatGPT 访问令牌是 JWT，账号 ID 在 `https://api.openai.com/auth` 声明里。 */
function chatgptAccountId(token: string): string | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
    const claim = payload["https://api.openai.com/auth"] as { chatgpt_account_id?: unknown } | undefined;
    return typeof claim?.chatgpt_account_id === "string" ? claim.chatgpt_account_id : null;
  } catch {
    return null;
  }
}

/** 把 wham/usage 的返回整理成额度窗口；字段缺失或格式不符的窗口直接丢弃。导出供测试。 */
export function parseCodexUsage(provider: string, body: unknown, now: number): UsageLimits | null {
  if (!body || typeof body !== "object") return null;
  const record = body as { plan_type?: unknown; rate_limit?: { primary_window?: unknown; secondary_window?: unknown } | null };
  const windows: UsageLimitWindow[] = [];
  for (const raw of [record.rate_limit?.primary_window, record.rate_limit?.secondary_window]) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as { used_percent?: unknown; limit_window_seconds?: unknown; reset_at?: unknown; reset_after_seconds?: unknown };
    if (typeof item.used_percent !== "number" || !Number.isFinite(item.used_percent)) continue;
    if (typeof item.limit_window_seconds !== "number" || item.limit_window_seconds <= 0) continue;
    const resetsAt = typeof item.reset_at === "number" ? item.reset_at * 1000
      : typeof item.reset_after_seconds === "number" ? now + item.reset_after_seconds * 1000
      : null;
    windows.push({
      windowMinutes: Math.round(item.limit_window_seconds / 60),
      usedPercent: Math.min(100, Math.max(0, item.used_percent)),
      resetsAt,
    });
  }
  windows.sort((a, b) => a.windowMinutes - b.windowMinutes);
  return { provider, plan: typeof record.plan_type === "string" ? record.plan_type : null, windows, fetchedAt: now };
}

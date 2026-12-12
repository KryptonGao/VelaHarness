import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { getCurrentSystemPrompt, getSystemMessageText, type SystemMessage } from "@earendil-works/pi-ai";
import { formatSkillsForPrompt, type ExtensionFactory, type SessionManager } from "@earendil-works/pi-coding-agent";
import { promptAssemblyModes, type PromptAssemblyMode, type SystemPromptProfile } from "@vela/shared";
import {
  baseSections,
  compilePromptBase,
  liveModules,
  noImageInputText,
  runtimeContextRecord,
  runtimeContextType,
  runtimeContractText,
  type PromptSource,
} from "./prompt-modules";
import {
  createPromptSnapshot,
  promptSnapshotKind,
  promptSnapshotPath,
  promptSnapshotSchema,
  readPromptSnapshot,
  type PromptRole,
  type PromptSnapshot,
} from "./prompt-snapshot";

/**
 * Connects the modular prompt to a Pi session.
 *
 * Two hooks bracket the other prompt extensions: `resolve` runs first and decides whether this
 * session uses the legacy (live) prompt or a sealed base; `apply` runs last, seals the base on the
 * first generation if needed, replaces every prompt input with the sealed bytes, and moves the
 * live sections the other extensions wrote into a runtime context record.
 */

export { promptAssemblyModes, type PromptAssemblyMode } from "@vela/shared";

/** Marks that this session's base was sealed with this digest; survives rewind because it is never removed. */
export const promptSnapshotEntryType = "vela_prompt_snapshot";
/** Asks for a fresh seal on the next send even though the session already has history. */
export const promptSealRequestEntryType = "vela_prompt_seal_request";

/** 设置里的「自动」：VELA_PROMPT_ASSEMBLY 未设置或取值未知时使用。 */
export const autoPromptAssembly: PromptAssemblyMode = "modular";

export function promptAssemblyFrom(value: string | undefined): PromptAssemblyMode {
  const raw = value?.trim().toLowerCase();
  return promptAssemblyModes.find(mode => mode === raw) ?? autoPromptAssembly;
}

export type PromptAssemblyStatus =
  | { state: "draft" }
  | { state: "legacy" }
  | { state: "locked"; sha256: string; compiler: number; createdAt: string }
  | { state: "error"; message: string };

type Decision =
  | { mode: "legacy" }
  | { mode: "modular"; snapshot: PromptSnapshot }
  | { mode: "seal" }
  | { mode: "error"; message: string };

type Manager = Pick<SessionManager, "getSessionFile" | "getEntries" | "buildSessionProjection">;

export const missingSnapshotMessage = "This conversation's locked system prompt is missing or damaged. Its history is still readable; branch it to continue with the current prompt.";

function hasHistory(manager: Manager): boolean {
  return manager.buildSessionProjection().messages.some(message => message.role !== "system");
}

/**
 * Sealed sessions stay sealed whatever the flag says; nonempty legacy sessions stay legacy. Only a
 * session with no history (or an explicit seal request) is sealed, and only when `sealNew` allows it.
 */
export function decidePromptAssembly(manager: Manager, sealNew: boolean): Decision {
  const file = manager.getSessionFile();
  if (!file) return { mode: "legacy" };
  let marker: string | undefined;
  let markerIndex = -1;
  let requestIndex = -1;
  manager.getEntries().forEach((entry, index) => {
    if (entry.type !== "custom") return;
    if (entry.customType === promptSnapshotEntryType) {
      markerIndex = index;
      const data = entry.data as { sha256?: unknown } | undefined;
      marker = typeof data?.sha256 === "string" ? data.sha256 : undefined;
    } else if (entry.customType === promptSealRequestEntryType) requestIndex = index;
  });
  const read = readPromptSnapshot(promptSnapshotPath(file));
  if (read.status === "invalid") return { mode: "error", message: `${missingSnapshotMessage} (${read.reason})` };
  if (read.status === "ok") {
    if (markerIndex > requestIndex && marker && marker !== read.snapshot.base.sha256) {
      return { mode: "error", message: `${missingSnapshotMessage} (digest mismatch)` };
    }
    return { mode: "modular", snapshot: read.snapshot };
  }
  if (requestIndex > markerIndex) return { mode: "seal" };
  if (markerIndex >= 0) return { mode: "error", message: missingSnapshotMessage };
  return sealNew && !hasHistory(manager) ? { mode: "seal" } : { mode: "legacy" };
}

export interface PromptAssemblyOptions {
  role: () => PromptRole;
  profile: SystemPromptProfile;
  sessionManager: SessionManager;
  /** Whether a session without history may be sealed now (the rollout switch). */
  sealNew: () => boolean;
  /** Frozen inputs owned by the host, resolved at the moment of sealing. */
  frozenParts: (sections: Readonly<Record<string, string>>) => Record<string, string | undefined>;
  preambleSource: (preamble: string) => PromptSource;
  /** The visual-check profile's frozen rules assume image input; a model without it gets a live note. */
  visualCheck: boolean;
  /** Called when the run must not reach the provider; the extension also aborts it. */
  failure: (message: string) => void;
  onStatus?: (status: PromptAssemblyStatus) => void;
}

export interface PromptAssembly {
  /** Whether the other extensions should write their modular variants (sealed sessions only). */
  modular(): boolean;
  status(): PromptAssemblyStatus;
  /** The sealed base, once there is one. */
  snapshot(): PromptSnapshot | undefined;
  resolve: ExtensionFactory;
  apply: ExtensionFactory;
}

function hasToolChanges(message: SystemMessage): boolean {
  return Boolean(message.toolsAdded?.length || message.toolsRemoved?.length);
}

function scrubProjectContext(messages: AgentMessage[]): AgentMessage[] {
  return messages.flatMap<AgentMessage>((message, index) => {
    if (message.role !== "system" || !message.sections || !Object.hasOwn(message.sections, "project_context")) return [message];
    const { sections: { project_context: _retired, ...sections }, ...rest } = message;
    if (Object.keys(sections).length) return [{ ...rest, sections }];
    return index === 0 || hasToolChanges(rest) || rest.content.length ? [rest] : [];
  });
}

function projectPromptHead(messages: AgentMessage[], prompt: string): AgentMessage[] {
  const [first] = messages;
  const hasHead = first?.role === "system";
  let head: SystemMessage = { role: "system", content: prompt, timestamp: 0 };
  if (hasHead) {
    const { sections: _sections, ...rest } = first;
    head = getSystemMessageText(first) === prompt ? first : { ...rest, content: prompt };
  }
  return [head, ...(hasHead ? messages.slice(1) : messages).flatMap<AgentMessage>(message => {
    if (message.role !== "system") return [message];
    if (!hasToolChanges(message)) return [];
    const { sections: _sections, ...rest } = message;
    return [{ ...rest, content: "" }];
  })];
}

export function createPromptAssembly(options: PromptAssemblyOptions): PromptAssembly {
  let mode: "pending" | "legacy" | "modular" | "error" = "pending";
  let snapshot: PromptSnapshot | undefined;
  let lockedPrompt: string | undefined;
  let error: string | undefined;

  const status = (): PromptAssemblyStatus => {
    if (snapshot) return { state: "locked", sha256: snapshot.base.sha256, compiler: snapshot.base.compiler, createdAt: snapshot.createdAt };
    if (mode === "error") return { state: "error", message: error ?? missingSnapshotMessage };
    if (mode === "legacy") return { state: "legacy" };
    if (mode === "modular") return { state: "draft" };
    const decision = decidePromptAssembly(options.sessionManager, options.sealNew());
    return decision.mode === "modular" ? { state: "locked", sha256: decision.snapshot.base.sha256, compiler: decision.snapshot.base.compiler, createdAt: decision.snapshot.createdAt }
      : decision.mode === "error" ? { state: "error", message: decision.message }
        : decision.mode === "seal" ? { state: "draft" } : hasHistory(options.sessionManager) ? { state: "legacy" } : { state: "draft" };
  };
  const publish = () => options.onStatus?.(status());

  const seal = (sections: Record<string, string>, input: {
    preamble: string; cwd: string; skills: Parameters<typeof formatSkillsForPrompt>[0];
    selectedTools: string[]; hiddenTools: string[];
  }): PromptSnapshot => {
    const file = options.sessionManager.getSessionFile();
    if (!file) throw new Error("This conversation has no session file to lock its prompt to.");
    const path = promptSnapshotPath(file);
    const declared = input.selectedTools.filter(name => !input.hiddenTools.includes(name));
    const readers = ["read", "bash"] as const;
    const reader = readers.find(tool => declared.includes(tool))
      ?? (readers.some(tool => input.selectedTools.includes(tool)) ? "indirect" as const : undefined);
    const base = compilePromptBase({
      preamble: input.preamble,
      preambleSource: options.preambleSource(input.preamble),
      cwd: input.cwd,
      parts: {
        vela_runtime_contract: runtimeContractText,
        skills: reader && input.skills.length ? formatSkillsForPrompt(input.skills, reader).trim() : undefined,
        ...options.frozenParts(sections),
      },
    });
    const created = createPromptSnapshot(path, {
      kind: promptSnapshotKind, schema: promptSnapshotSchema, role: options.role(), profile: options.profile,
      createdAt: new Date().toISOString(), base,
    });
    options.sessionManager.appendCustomEntry(promptSnapshotEntryType, { sha256: created.base.sha256 });
    return created;
  };

  const resolve: ExtensionFactory = pi => {
    pi.on("before_agent_start", (event, ctx) => {
      event.systemPromptOptions.contextFiles = [];
      // Sealed stays sealed; a legacy session with history can never become sealed in place.
      if (mode === "modular" || (mode === "legacy" && hasHistory(options.sessionManager))) return;
      const decision = decidePromptAssembly(options.sessionManager, options.sealNew());
      if (decision.mode === "error") {
        mode = "error";
        error = decision.message;
        publish();
        options.failure(decision.message);
        ctx.abort();
        return;
      }
      mode = decision.mode === "legacy" ? "legacy" : "modular";
      snapshot = decision.mode === "modular" ? decision.snapshot : undefined;
      error = undefined;
      publish();
    });
  };

  const apply: ExtensionFactory = pi => {
    pi.on("context_with_system", ({ messages }) => {
      const hasRetiredContext = snapshot?.base.modules.some(module => module.id === "project_context") ||
        messages.some(message => message.role === "system" && message.sections && Object.hasOwn(message.sections, "project_context"));
      if (!hasRetiredContext && messages[0]?.role === "system" && getSystemMessageText(messages[0])) return;
      const scrubbed = scrubProjectContext(messages);
      const head = scrubbed[0];
      const prompt = lockedPrompt ?? (head?.role === "system" && getSystemMessageText(head)
        ? undefined : getCurrentSystemPrompt(scrubbed.filter(message => message.role === "system")));
      return { messages: prompt ? projectPromptHead(scrubbed, prompt) : scrubbed };
    });
    pi.on("before_agent_start", (event, ctx) => {
      const prompt = event.systemPromptOptions;
      prompt.contextFiles = [];
      delete prompt.sections.project_context;
      if (mode !== "modular") return;
      const live = new Map<string, string>();
      for (const module of liveModules) {
        const text = module.section ? prompt.sections[module.section]?.trim() : undefined;
        if (text) live.set(module.id, text);
      }
      // Pi's model section follows the current selection. Keep it out of the sealed prefix.
      const modelInfo: string[] = [];
      if (prompt.model) {
        const { name, id, provider } = prompt.model;
        modelInfo.push(`Current model: ${name} (id: ${id}, provider: ${provider}).`);
        prompt.model = undefined;
      }
      if (options.visualCheck && !ctx.model?.input.includes("image")) modelInfo.push(noImageInputText);
      if (modelInfo.length) live.set("model_capabilities", modelInfo.join("\n"));
      if (!snapshot) {
        try {
          snapshot = seal(prompt.sections, {
            preamble: prompt.customPrompt ?? "", cwd: prompt.cwd, skills: prompt.skills,
            selectedTools: prompt.selectedTools, hiddenTools: prompt.hiddenTools,
          });
        } catch (caught) {
          // Never send a prompt that is not on disk.
          const message = `Could not lock this conversation's system prompt: ${caught instanceof Error ? caught.message : String(caught)}`;
          mode = "error";
          error = message;
          publish();
          options.failure(message);
          ctx.abort();
          return;
        }
        publish();
      }
      const base = snapshot.base;
      // Every input Pi renders from is replaced, so the request head is exactly the sealed bytes.
      prompt.customPrompt = base.preamble;
      prompt.appendSystemPrompt = "";
      prompt.promptGuidelines = [];
      prompt.skills = [];
      prompt.cwd = base.cwd;
      prompt.sections = baseSections(base);
      lockedPrompt ??= event.systemPrompt;
      const history = options.sessionManager.buildSessionProjection().messages;
      const record = runtimeContextRecord(history, live);
      if (!record) return;
      const message = { customType: runtimeContextType, content: record.content, display: false, details: record.details };
      // State goes before the new work: Pi holds a message sent while the run is starting and writes it
      // ahead of the user's message. The first request instead keeps its system message at the head
      // of the transcript, so there the record follows the user's message.
      if (!history.some(entry => entry.role === "system")) return { message };
      pi.sendMessage(message, { triggerTurn: false });
    });
  };

  return {
    modular: () => mode === "modular",
    status,
    snapshot: () => snapshot,
    resolve,
    apply,
  };
}

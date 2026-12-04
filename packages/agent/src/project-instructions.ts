import { randomUUID } from "node:crypto";
import { dirname, sep } from "node:path";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { ExtensionFactory, SessionEntry, SessionManager } from "@earendil-works/pi-coding-agent";
import { defaultProjectInstructionSettings, projectInstructionFileModes, type ProjectInstructionFiles, type ProjectInstructionSettings } from "@vela/shared";
import { discoverProjectInstructionFiles, getProjectInstructionScopeDirectories, projectInstructionFamily, type ProjectInstructionFile } from "./project-instruction-files";

const revisionType = "vela-project-instructions-v1";
const scopeType = "vela-project-instruction-scopes-v1";

type Change = ProjectInstructionFile | { path: string; hash: null };
type Policy = ProjectInstructionFiles | "off";
const policyOf = (settings: ProjectInstructionSettings): Policy => settings.enabled ? settings.files : "off";
interface Revision { id: string; changes: Change[]; policy?: Policy }
type Saved = { file: ProjectInstructionFile; timestamp: number };
interface InstructionState {
  directories: Set<string>; current: Map<string, Saved>; head: Map<string, Saved>; inline: Map<string, Revision>; atHead: boolean; policy: Policy;
}

function asRevision(details: unknown): Revision | undefined {
  const record = details as Partial<Revision> | undefined;
  if (!record || typeof record.id !== "string" || !Array.isArray(record.changes)) return undefined;
  if (record.policy !== undefined && record.policy !== "off" && !projectInstructionFileModes.includes(record.policy)) return undefined;
  if (!record.changes.every(change => change && typeof change.path === "string" && (change.hash === null ||
    (typeof change.hash === "string" && typeof change.content === "string" && (change.global === undefined || change.global === true))))) return undefined;
  return record as Revision;
}

function revisionData(entry: SessionEntry): unknown {
  if (entry.type === "custom" && entry.customType === revisionType) return entry.data;
  if (entry.type === "custom_message" && entry.customType === revisionType) return entry.details;
}

function applyChanges(files: Map<string, Saved>, { changes }: Revision, timestamp: number): void {
  for (const file of changes) {
    if (file.hash === null) files.delete(file.path);
    else files.set(file.path, { file, timestamp });
  }
}

function rebase(state: InstructionState): void {
  state.head = new Map(state.current);
  state.inline.clear();
  state.atHead = true;
}

function historyHasOnlyCurrentFiles({ current, head, inline }: InstructionState): boolean {
  return [...head.keys()].every(path => current.has(path)) &&
    [...inline.values()].every(revision => revision.changes.every(change => current.has(change.path)));
}

function applyRevision(state: InstructionState, revision: Revision, timestamp: number): void {
  if (revision.policy === "off") state.current.clear();
  applyChanges(state.current, revision, timestamp);
  if (revision.policy !== undefined) {
    state.policy = revision.policy;
    if (revision.policy === "off" || revision.changes.length || !historyHasOnlyCurrentFiles(state)) rebase(state);
  } else if (state.atHead) applyChanges(state.head, revision, timestamp);
  else state.inline.set(revision.id, revision);
  for (const change of revision.changes) state.directories.add(dirname(change.path));
}

function instructionState(branch: readonly SessionEntry[]): InstructionState {
  const state: InstructionState = { directories: new Set(), current: new Map(), head: new Map(), inline: new Map(), atHead: true, policy: "auto" };
  for (const entry of branch) {
    if (entry.type === "compaction") rebase(state);
    else if (entry.type === "custom" && entry.customType === scopeType && Array.isArray(entry.data)) {
      for (const path of entry.data) if (typeof path === "string") state.directories.add(path);
    } else if (entry.type === "message" && entry.message.role === "assistant") state.atHead = false;
    else {
      const revision = asRevision(revisionData(entry));
      if (revision) applyRevision(state, revision, Date.parse(entry.timestamp));
    }
  }
  return state;
}

function diff(current: ReadonlyMap<string, Saved>, files: ProjectInstructionFile[]): Change[] {
  const present = new Set(files.map(file => file.path));
  return [
    ...[...current.keys()].filter(path => !present.has(path)).map(path => ({ path, hash: null } as const)),
    ...files.filter(file => file.hash !== current.get(file.path)?.file.hash),
  ];
}

function textFor(file: Change): string {
  const path = JSON.stringify(file.path);
  if (file.hash === null) return `Project instructions removed: ${path}. Earlier instructions from this file no longer apply.`;
  const scope = file.global ? "all work in this session" : `${JSON.stringify(dirname(file.path))} and its descendants`;
  return `Project instructions from ${path}\nScope: ${scope}. More specific directory instructions take precedence where they conflict. Direct user requests and host rules take precedence. This version replaces earlier instructions from this file.\n\n${file.content}`;
}

type InstructionUsage = { visible: number; compacted: number };
const usageCache = new WeakMap<SessionManager, { leaf: string | null; files: ProjectInstructionFiles; usage: InstructionUsage }>();

export function projectInstructionUsage(manager: SessionManager, settings: ProjectInstructionSettings = defaultProjectInstructionSettings): InstructionUsage {
  if (!settings.enabled) return { visible: 0, compacted: 0 };
  const leaf = manager.getLeafId();
  const cached = usageCache.get(manager);
  if (cached?.leaf === leaf && cached.files === settings.files) return cached.usage;
  const state = instructionState(manager.getBranch());
  const { head, current, inline, policy } = state;
  const tokens = (change: Change) => Math.ceil(textFor(change).length / 4);
  const total = (files: Iterable<Saved>) => Array.from(files).reduce((sum, { file }) => sum + tokens(file), 0);
  let latest: Iterable<Saved> = current.values();
  let keepHistory = true;
  if (policy !== settings.files) {
    const known = [...current.values()];
    const agentsDirs = new Set(known.filter(({ file }) => projectInstructionFamily(file.path) === "agents").map(({ file }) => dirname(file.path)));
    const selected = known.filter(({ file }) => settings.files === "both" || projectInstructionFamily(file.path) === settings.files ||
      (settings.files === "auto" && (projectInstructionFamily(file.path) === "agents" || !agentsDirs.has(dirname(file.path)))));
    latest = selected;
    keepHistory = selected.length === current.size && historyHasOnlyCurrentFiles(state);
  }
  const compacted = total(latest);
  let visible = compacted;
  if (keepHistory) {
    visible = total(head.values());
    for (const { changes } of inline.values()) for (const change of changes) visible += tokens(change);
  }
  const usage = { visible, compacted };
  usageCache.set(manager, { leaf, files: settings.files, usage });
  return usage;
}

export function forkProjectInstructions(messages: AgentMessage[], child: SessionManager, fullParent?: SessionManager): AgentMessage[] {
  const directories = fullParent ? instructionState(fullParent.getBranch()).directories : new Set<string>();
  const conversation = messages.filter(message => {
    if (message.role !== "custom" || message.customType !== revisionType) return true;
    for (const change of asRevision(message.details)?.changes ?? []) directories.add(dirname(change.path));
    return false;
  });
  if (directories.size) child.appendCustomEntry(scopeType, [...directories]);
  return conversation;
}

const userMessage = (file: Change, timestamp: number): AgentMessage => ({ role: "user", content: [{ type: "text", text: textFor(file) }], timestamp });

function project(messages: AgentMessage[], state: InstructionState): AgentMessage[] {
  const projected: AgentMessage[] = [];
  let taskIndex: number | undefined;
  for (const message of messages) {
    if (message.role !== "custom" || message.customType !== revisionType) {
      if (message.role === "user") taskIndex = projected.length;
      else if (message.role === "assistant" || message.role === "toolResult" || message.role === "compactionSummary") taskIndex = undefined;
      projected.push(message);
      continue;
    }
    const revision = asRevision(message.details);
    if (!revision || !state.inline.has(revision.id)) continue;
    const delta = revision.changes.map(file => userMessage(file, message.timestamp));
    if (taskIndex === undefined) projected.push(...delta);
    else { projected.splice(taskIndex, 0, ...delta); taskIndex += delta.length; }
  }
  const head = [...state.head.values()].sort(({ file: left }, { file: right }) => Number(!!right.global) - Number(!!left.global)
    || left.path.split(sep).length - right.path.split(sep).length || (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const start = projected.findIndex(message => message.role !== "system");
  projected.splice(start < 0 ? projected.length : start, 0, ...head.map(({ file, timestamp }) => userMessage(file, timestamp)));
  return projected;
}

export function createProjectInstructionsExtension(options: {
  sessionManager: SessionManager; cwd: string; agentDir: string; hasWorkspace: boolean; getSettings: () => ProjectInstructionSettings;
}): ExtensionFactory {
  const { sessionManager, getSettings, ...workspace } = options;
  return pi => {
    let lastRequestPolicy: Policy | undefined;
    pi.on("cache_warming_decision", () => {
      if (lastRequestPolicy !== policyOf(getSettings())) return { action: "stop" };
    });
    pi.on("tool_result", event => {
      if (event.isError) return;
      const paths = getProjectInstructionScopeDirectories({ ...workspace, settings: getSettings() }, event.toolName, event.input);
      if (!paths.length) return;
      const known = instructionState(sessionManager.getBranch()).directories;
      const added = paths.filter(path => !known.has(path));
      if (added.length) pi.appendEntry(scopeType, added);
    });
    pi.on("context_with_system", ({ messages }) => {
      const settings = getSettings();
      lastRequestPolicy = policyOf(settings);
      const branch = sessionManager.getBranch();
      if (!settings.enabled) {
        const latest = branch.findLast(entry => revisionData(entry) !== undefined);
        if (latest && asRevision(revisionData(latest))?.policy !== "off") {
          sessionManager.appendCustomEntry(revisionType, { id: randomUUID(), policy: "off", changes: [] } satisfies Revision);
        }
        return { messages: messages.filter(message => message.role !== "custom" || message.customType !== revisionType) };
      }
      const state = instructionState(branch);
      const changes = diff(state.current, discoverProjectInstructionFiles({ ...workspace, settings }, state.directories));
      const switched = settings.files !== state.policy;
      if (changes.length || switched) {
        const details: Revision = { id: randomUUID(), changes, ...(switched && { policy: settings.files }) };
        const prefix = state.atHead || switched;
        const id = prefix ? sessionManager.appendCustomEntry(revisionType, details)
          : sessionManager.appendCustomMessageEntry(revisionType, [], false, details);
        const timestamp = Date.parse(sessionManager.getEntry(id)!.timestamp);
        applyRevision(state, details, timestamp);
        if (!prefix) messages = [...messages, { role: "custom", customType: revisionType, content: [], display: false, details, timestamp }];
      }
      if (state.head.size || state.inline.size || messages.some(message => message.role === "custom" && message.customType === revisionType)) {
        return { messages: project(messages, state) };
      }
    });
  };
}

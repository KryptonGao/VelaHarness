import { isAgentToolName, type AgentInfo, type TranscriptMessage, type TranscriptTool } from "@vela/shared";

type LegacyDispatches = Map<string, TranscriptTool | null>;

export function attachDelegatedEdits(
  messages: TranscriptMessage[],
  agents: readonly Pick<AgentInfo, "id" | "path">[],
  readOwned: (agentId: string) => TranscriptMessage[],
): void {
  const rootTools = new Map<string, TranscriptTool | null>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const tool of message.tools) {
      if (!isAgentToolName(tool.name)) continue;
      delete tool.delegatedEdits;
      if (tool.id) rootTools.set(tool.id, rootTools.has(tool.id) ? null : tool);
    }
  }
  if (rootTools.size === 0) return;

  const legacyByAgent = new Map<string, LegacyDispatches>();
  for (const tool of rootTools.values()) {
    if (tool?.status !== "done" || tool.resultRecorded === false) continue;
    const { agentId, agentPrompt } = tool.activity;
    const prompt = agentPrompt?.trim();
    if (!agentId || !prompt) continue;
    const dispatches = legacyByAgent.get(agentId) ?? new Map<string, TranscriptTool | null>();
    dispatches.set(prompt, dispatches.has(prompt) ? null : tool);
    legacyByAgent.set(agentId, dispatches);
  }

  const readAgents = new Set<string>();
  for (const agent of agents) {
    if (!agent.id || agent.path === "/root" || readAgents.has(agent.id)) continue;
    readAgents.add(agent.id);
    let owned: TranscriptMessage[];
    try {
      owned = readOwned(agent.id);
    } catch {
      continue;
    }
    if (!Array.isArray(owned) || owned.length === 0) continue;

    const dispatches = legacyByAgent.get(agent.id);
    const legacyOwners = dispatches && matchLegacyInputs(owned, dispatches, /^\/root\/[^/]+$/.test(agent.path));
    const seen = new Set<string>();
    let owner: TranscriptTool | null | undefined;
    for (const message of owned) {
      if (message?.role === "user") {
        if (message.inputSender === "user") owner = undefined;
        else if (message.rootToolCallId !== undefined) owner = rootTools.get(message.rootToolCallId);
        else owner = legacyOwners?.get(message);
        continue;
      }
      if (message?.role !== "assistant") {
        owner = undefined;
        continue;
      }
      if (!owner || !Array.isArray(message.tools)) continue;
      for (const tool of message.tools) {
        if (tool?.resultRecorded !== true || tool.status !== "done" || (tool.name !== "edit" && tool.name !== "write")) continue;
        if (typeof tool.id !== "string" || !tool.id || seen.has(tool.id)) continue;
        const { path, diff } = tool.activity ?? {};
        if (typeof path !== "string" || !path.trim()) continue;
        seen.add(tool.id);
        (owner.delegatedEdits ??= []).push({ agentId: agent.id, toolCallId: tool.id, path, ...(typeof diff === "string" ? { diff } : {}) });
      }
    }
  }
}

function matchLegacyInputs(
  owned: TranscriptMessage[], dispatches: LegacyDispatches, allowSenderlessSpawn: boolean,
): Map<TranscriptMessage, TranscriptTool> {
  const candidates = new Map<TranscriptTool, TranscriptMessage | null>();
  const tagged = new Set<string>();
  let first = true;
  for (const message of owned) {
    if (message?.role !== "user") continue;
    const isFirst = first;
    first = false;
    if (message.inputSender === "user") continue;
    if (message.rootToolCallId !== undefined) {
      tagged.add(message.rootToolCallId);
      continue;
    }
    const tool = dispatches.get(message.text);
    if (!tool) continue;
    const senderlessSpawn = isFirst && allowSenderlessSpawn && message.inputSender === undefined && tool.name === "spawn_agent";
    if (message.inputSender !== "/root" && !senderlessSpawn) continue;
    candidates.set(tool, candidates.has(tool) ? null : message);
  }
  const owners = new Map<TranscriptMessage, TranscriptTool>();
  for (const [tool, input] of candidates) {
    if (input && !tagged.has(tool.id)) owners.set(input, tool);
  }
  return owners;
}

import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { recoverLegacyAgents, type StoredAgent } from "./agent-history";
import { cloneBranchedAgentSession } from "./branch-agent-session";

export interface AgentCheckpoint {
  agents: StoredAgent[];
  agentLeaves: Record<string, string | null>;
}

export function copyBranchAgents(options: {
  current: readonly StoredAgent[];
  messages: readonly AgentMessage[];
  targetId: string;
  targetDir: string;
  cwd: string;
  beforeTimestamp?: number;
  checkpoint?: AgentCheckpoint;
}): StoredAgent[] {
  const { current, messages, targetId, targetDir, cwd, beforeTimestamp, checkpoint } = options;
  const reports = new Map(recoverLegacyAgents(messages, targetId).map(agent => [agent.id, agent]));
  const retained = new Map(reports);
  for (const agent of current) {
    const existed = beforeTimestamp === undefined || (agent.createdAt > 0 && agent.createdAt < beforeTimestamp);
    if (reports.has(agent.id) || (!checkpoint && existed)) retained.set(agent.id, agent);
  }
  for (const agent of checkpoint?.agents ?? []) retained.set(agent.id, agent);
  const idsByPath = new Map(Array.from(retained.values(), agent => [agent.path, agent.id]));
  return Array.from(retained.values(), agent => {
    const leaf = checkpoint?.agentLeaves?.[agent.id];
    const selection = leaf !== undefined ? { leaf } : beforeTimestamp !== undefined ? { beforeTimestamp } : undefined;
    const copy = cloneBranchedAgentSession(agent, targetDir, cwd, selection);
    const report = reports.get(agent.id);
    if (!copy.sessionFile && report && selection?.beforeTimestamp !== undefined &&
        !(agent.updatedAt > 0 && agent.updatedAt < selection.beforeTimestamp)) Object.assign(copy, report);
    const parentPath = agent.path.slice(0, agent.path.lastIndexOf("/"));
    copy.parentId = agent.parentId && retained.has(agent.parentId) ? agent.parentId : idsByPath.get(parentPath) ?? targetId;
    return copy;
  });
}

export function rebaseAgentCheckpoint(checkpoint: AgentCheckpoint, copies: ReadonlyMap<string, StoredAgent>): AgentCheckpoint {
  const agents = (checkpoint.agents ?? []).flatMap(agent => {
    const copy = copies.get(agent.id);
    if (!copy) return [];
    const sessionFile = agent.sessionFile ? copy.sessionFile : null;
    return [{ ...agent, parentId: copy.parentId, sessionFile, ...(!sessionFile && { historyIncomplete: true }) }];
  });
  const agentLeaves = Object.fromEntries(agents.map(agent => [agent.id, agent.sessionFile ? checkpoint.agentLeaves?.[agent.id] ?? null : null]));
  return { agents, agentLeaves };
}

import { useMemo } from "react";
import type { AgentInfo } from "@vela/shared";
import type { MessageStore } from "../../hooks/message-store";
import { useMessages } from "../../hooks/useMessages";
import { useOwnedAgentMessages } from "../../hooks/useSubagentTrace";
import { trf } from "../../locale";
import { AgentAvatar } from "../AgentAvatar";
import { agentStateText } from "../AgentPanel";
import { Icon } from "../icons";
import { createLiveChangesSelector } from "../turn-changes";

function AgentDiffStats({ agent, conversationId, messageStore }: {
  agent: AgentInfo; conversationId: string | null; messageStore?: MessageStore;
}) {
  const stream = useMessages(messageStore, conversationId, agent.id);
  const { messages, loading, error } = useOwnedAgentMessages(conversationId, agent, stream);
  const selectChanges = useMemo(createLiveChangesSelector, []);
  const changes = useMemo(() => selectChanges(messages, null), [selectChanges, messages]);
  if (!changes && (loading || error)) return <span className="info-card-agent-diff" aria-busy={loading}>—</span>;
  const added = changes?.added ?? 0;
  const removed = changes?.removed ?? 0;
  return (
    <span className="info-card-agent-diff">
      <span className="info-card-added" data-zero={added === 0 || undefined} aria-label={trf("新增 {0} 行", "{0} lines added", added)}>+{added.toLocaleString("en-US")}</span>
      <span className="info-card-deleted" data-zero={removed === 0 || undefined} aria-label={trf("删除 {0} 行", "{0} lines removed", removed)}>−{removed.toLocaleString("en-US")}</span>
    </span>
  );
}

export function SubagentCardRows({ subagents, conversationId, messageStore, onOpenAgent, onOpenAgentDirectory }: {
  subagents: readonly AgentInfo[];
  conversationId: string | null;
  messageStore?: MessageStore;
  onOpenAgent: (agentId: string) => void;
  onOpenAgentDirectory?: () => void;
}) {
  const individual: AgentInfo[] = [];
  const grouped: AgentInfo[] = [];
  for (const agent of subagents) {
    if (subagents.length === 1 || agent.status === "running") individual.push(agent);
    else grouped.push(agent);
  }
  return (
    <div className="info-card-agent-rows">
      {individual.map(agent => (
        <button key={agent.id} type="button" className="info-card-row info-card-agent-row" title={agent.task || agent.name} onClick={() => onOpenAgent(agent.id)}>
          <AgentAvatar agentId={agent.id} icon={agent.customProfile?.icon} />
          <span className="info-card-row-main">{agent.name}</span>
          <AgentDiffStats agent={agent} conversationId={conversationId} messageStore={messageStore} />
          <span className={`info-card-chip is-${agent.status}`}>{agentStateText(agent)}</span>
        </button>
      ))}
      {grouped.length > 0 && (
        <button type="button" className="info-card-row info-card-agent-directory" disabled={!onOpenAgentDirectory} onClick={onOpenAgentDirectory}>
          <span className="info-card-agent-stack" aria-hidden="true">
            {grouped.slice(0, 4).map(agent => <AgentAvatar key={agent.id} agentId={agent.id} icon={agent.customProfile?.icon} />)}
          </span>
          <span className="info-card-row-main">{trf("查看所有子代理（{0}）", "View all subagents ({0})", subagents.length)}</span>
          <Icon name="chevron-right" size={12} />
        </button>
      )}
    </div>
  );
}

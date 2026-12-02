import { isAgentToolName, type AgentRuntimeStreamEvent, type DelegatedFileEdit } from "@vela/shared";
import type { UiMessage } from "./useSession";

export function createDelegatedEditQueue() {
  const pending = new Map<string, Map<string, DelegatedFileEdit[]>>();
  return {
    record(conversationId: string, agentId: string, event: AgentRuntimeStreamEvent): boolean {
      if (event.type !== "tool_end" || !event.rootToolCallId || event.isError ||
        (event.toolName !== "edit" && event.toolName !== "write") || !event.activity.path?.trim()) return false;
      const calls = pending.get(conversationId) ?? new Map<string, DelegatedFileEdit[]>();
      const edits = calls.get(event.rootToolCallId) ?? [];
      edits.push({ agentId, toolCallId: event.toolCallId, path: event.activity.path, diff: event.activity.diff });
      calls.set(event.rootToolCallId, edits);
      pending.set(conversationId, calls);
      return true;
    },
    apply(conversationId: string, messages: UiMessage[]): UiMessage[] {
      const calls = pending.get(conversationId);
      if (!calls) return messages;
      let next = messages;
      for (let index = messages.length - 1; index >= 0 && calls.size; index--) {
        const message = messages[index]!;
        let tools = message.tools;
        for (const [position, tool] of message.tools.entries()) {
          const edits = calls.get(tool.id);
          if (!edits || !isAgentToolName(tool.name)) continue;
          calls.delete(tool.id);
          const saved = tool.delegatedEdits ?? [];
          const additions: DelegatedFileEdit[] = [];
          for (const edit of edits) {
            const matches = (item: DelegatedFileEdit) => item.agentId === edit.agentId && item.toolCallId === edit.toolCallId;
            if (!saved.some(matches) && !additions.some(matches)) additions.push(edit);
          }
          if (!additions.length) continue;
          if (tools === message.tools) tools = [...tools];
          tools[position] = { ...tool, delegatedEdits: [...saved, ...additions] };
        }
        if (tools === message.tools) continue;
        if (next === messages) next = [...messages];
        next[index] = { ...message, tools };
      }
      if (!calls.size) pending.delete(conversationId);
      return next;
    },
    clear(conversationId: string) { pending.delete(conversationId); },
  };
}

import { recommendedActionsToolName, visualToolName } from "@vela/shared";
import type { UiMessage } from "../hooks/useSession";
import { supportsThinkingGroups } from "../thinking-model";
import { buildTurnItems, type ProcessItem } from "./tool-sequence";

const presentationTools = new Set([recommendedActionsToolName, visualToolName]);
type ReplyPart = Extract<ProcessItem, { kind: "text" | "tool" }>;

export interface FinalReply {
  id: string;
  text: string;
  timestamp?: number;
  parts: ReplyPart[];
}

/** Select the trailing reply using the same text and tool positions as the live log.
 * The compatibility path retains whole-message replies for unpositioned histories. */
export function selectFinalReplies(assistants: readonly UiMessage[]): FinalReply[] {
  const replies: FinalReply[] = [];
  const positionedTurn = assistants.some(message => supportsThinkingGroups(message)
    && (message.textPositions?.length || message.runningSummaries?.length));
  for (let index = assistants.length - 1; index >= 0; index--) {
    const message = assistants[index]!;
    const hasWork = message.tools.some(tool => !presentationTools.has(tool.name));
    const hasReply = message.text.trim() || message.tools.some(tool => tool.name === visualToolName);
    if (!hasReply) {
      if (hasWork && (positionedTurn || replies.length)) break;
      continue;
    }
    const positioned = positionedTurn && supportsThinkingGroups(message) && (!message.text || message.textPositions?.length);
    if (!positioned && hasWork && replies.length) break;
    const items = buildTurnItems([message]);
    const lastWork = positioned && hasWork
      ? items.findLastIndex(item => item.kind === "tool" && !presentationTools.has(item.tool.name)) : -1;
    const parts = items.slice(lastWork + 1).filter((item): item is ReplyPart =>
      item.kind === "text" || (item.kind === "tool" && item.tool.name === visualToolName),
    );
    if (parts.length) replies.push({ id: message.id, timestamp: message.timestamp, parts,
      text: parts.flatMap(part => part.kind === "text" ? [part.text] : []).join("") });
    if (hasWork) break;
  }
  return replies.reverse();
}

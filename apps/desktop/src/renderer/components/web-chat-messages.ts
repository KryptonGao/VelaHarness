import type { ToolTrace } from "@vela/shared";
import type { UiMessage } from "../hooks/useSession";
import { continuesThinkingSection } from "../thinking-model";
import { buildTurnItems, groupCoherentItems } from "./tool-sequence";

export type ChatSearch = ToolTrace & { searches?: ToolTrace[] };
const cache = new WeakMap<UiMessage[], UiMessage[]>();

/** A presentation-only projection. The trace, timing and transcript keep individual calls. */
export function webChatMessages(messages: UiMessage[]): UiMessage[] {
  const cached = cache.get(messages);
  if (cached) return cached;
  const hasWebTools = messages.some(message => message.tools.some(tool => tool.name === "web_search" || tool.name === "web_fetch"));
  if (!hasWebTools) return messages;
  const replacements = new Map<ToolTrace, ChatSearch | null>();
  const remapAnchor = new Map<string, string>();
  const anchored = new Set(messages.flatMap(message => message.textPositions?.map(part => part.afterCallId) ?? []));
  // Use the log's actual boundaries before projecting adjacent unmarked searches.
  // Marked groups keep the original calls, including fetches and failed searches.
  for (const node of groupCoherentItems(buildTurnItems(messages))) {
    if (node.type !== "group" || node.stage) continue;
    let run: ToolTrace[] = [];
    const flush = () => {
      if (run.length > 1) {
        const first = run[0]!;
        replacements.set(first, { ...first, searches: run, status: run.some(t => t.status === "running") ? "running" : "done" });
        for (const extra of run.slice(1)) {
          replacements.set(extra, null);
          if (anchored.has(extra.id)) remapAnchor.set(extra.id, first.id);
        }
      }
      run = [];
    };
    for (const entry of node.entries) {
      if (entry.type === "tool" && !entry.tool.activity.mcp) {
        const tool = entry.tool;
        if (tool.name === "web_search" && tool.status !== "error") {
          run.push(tool);
          continue;
        }
        if (tool.name === "web_fetch" || tool.name === "web_search") {
          // These cards hide themselves in the fallback view. Keep any trace
          // that serves as a position for prose in its original message.
          if (!anchored.has(tool.id)) replacements.set(tool, null);
          continue;
        }
      }
      flush();
    }
    flush();
  }
  const result = replacements.size ? messages.flatMap((message, index) => {
    if (!message.tools.some(tool => replacements.has(tool))) return [message];
    const tools = message.tools.flatMap(tool => replacements.has(tool) ? replacements.get(tool) ?? [] : tool);
    const markers = message.runningSummaries;
    const prior = messages[index - 1];
    const sourceBoundary = prior && !continuesThinkingSection(prior, message);
    if (!tools.length && !message.text && !message.thinking && !message.planIds?.length
      && !message.images?.length && !markers?.length && !sourceBoundary) return [];
    const runningSummaries = markers?.map(marker => {
      if (!Number.isInteger(marker.toolIndex) || marker.toolIndex < 0 || marker.toolIndex > message.tools.length) return marker;
      const removed = message.tools.slice(0, marker.toolIndex).filter(tool => replacements.get(tool) === null).length;
      return removed ? { ...marker, toolIndex: marker.toolIndex - removed } : marker;
    });
    const textPositions = message.textPositions?.map(part => {
      if (!part.afterCallId || !remapAnchor.has(part.afterCallId)) return part;
      const afterCallId = remapAnchor.get(part.afterCallId)!;
      // A merged search in a preceding assistant message leaves this prose at
      // the start of its own message.
      return tools.some(tool => tool.id === afterCallId) ? { ...part, afterCallId } : { end: part.end };
    });
    return [{ ...message, tools, ...(runningSummaries ? { runningSummaries } : {}), ...(textPositions ? { textPositions } : {}) }];
  }) : messages;
  cache.set(messages, result);
  return result;
}

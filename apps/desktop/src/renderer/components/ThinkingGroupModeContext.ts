import { createContext, useContext, useMemo, useRef } from "react";
import type { ThinkingGroupMode } from "../hooks/usePreferences";
import type { UiMessage } from "../hooks/useSession";
import { useRunningSummaryMode } from "../hooks/useRunningSummaryMode";
import { thinkingModelName, type ThinkingModelLabel } from "../thinking-model";
import { withoutRunningSummaries } from "./tool-sequence";

/** 思考分组方式由偏好决定,聊天视图和子代理面板各自读取,不必逐层传 prop。 */
export const ThinkingGroupModeContext = createContext<ThinkingGroupMode>("codex");

export function useThinkingGroupMode(): ThinkingGroupMode {
  return useContext(ThinkingGroupModeContext);
}

export const ThinkingModelCatalogContext = createContext<readonly ThinkingModelLabel[]>([]);

/** Project before turn, web-tool and final-reply caches so all surfaces use
 * the selected mode and the source model recorded for each assistant. */
export function useThinkingDisplayMessages(messages: UiMessage[]): UiMessage[] {
  const models = useContext(ThinkingModelCatalogContext);
  const showStages = useRunningSummaryMode() !== "off";
  const cache = useRef(new WeakMap<UiMessage, { name?: string; hideStages: boolean; message: UiMessage }>());
  return useMemo(() => messages.map(message => {
    const name = thinkingModelName(message, models);
    const rename = name !== undefined && name !== message.modelName;
    const hideStages = !showStages && !!message.runningSummaries?.length;
    if (!rename && !hideStages) return message;
    const previous = cache.current.get(message);
    if (previous && previous.name === name && previous.hideStages === hideStages) return previous.message;
    const named = rename ? { ...message, modelName: name } : message;
    const displayed = hideStages ? withoutRunningSummaries(named) : named;
    cache.current.set(message, { name, hideStages, message: displayed });
    return displayed;
  }), [messages, models, showStages]);
}

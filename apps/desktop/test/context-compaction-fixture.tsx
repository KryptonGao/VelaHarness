import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { AppLocale, AppState, AgentStreamEvent, ContextUsage, VelaApi } from "@vela/shared";
import { ContextTab } from "../src/renderer/components/ContextTab";
import { useSession } from "../src/renderer/hooks/useSession";
import { AppLocaleProvider, setActiveLocale } from "../src/renderer/locale";
import { isStreamEvent } from "../src/preload/stream-event";

const usage: ContextUsage = {
  messageCount: 240, toolCallCount: 42, turnCount: 12, stepCount: 53,
  tokens: 43_000, percent: 67.1875, contextWindow: 64_000, modelContextWindow: 128_000, compactAt: 48_000,
  cacheHitRate: 0.8, sessionTokens: 628_000, outputSpeed: 67,
  segments: { system: 1_200, tools: 3_500, rules: 800, skills: 500, conversation: 37_000 },
};

let state: AppState = {
  activeConversationId: "chat-a", context: usage, conversations: [],
  session: {
    id: "chat-a", title: "Context fixture", cwd: "/", status: "streaming", model: "Test", modelProvider: "fixture",
    modelId: "test", modelReady: true, mode: "agent", thinkingLevel: "off", thinkingLevels: [], tools: [],
    error: null, proposedPlan: null, planRevisions: [], executionPlan: null, goal: null, memory: [], pendingInstructions: [],
  },
};
const listeners = new Set<(event: AgentStreamEvent) => void>();
const limit = { limitTokens: 64_000 };
window.vela = {
  getState: async () => state,
  getMessages: async () => [],
  getConversationContextLimit: async () => ({ global: limit, override: null, effective: limit }),
  onQuestionEvent: () => () => {},
  onEvent: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
} satisfies Partial<VelaApi> as VelaApi;

function Fixture({ locale }: { locale: AppLocale }) {
  const { state: current } = useSession();
  return <AppLocaleProvider locale={locale}>
    <ContextTab conversationId={current?.activeConversationId ?? null} context={current?.context} />
  </AppLocaleProvider>;
}

const root = createRoot(document.getElementById("root")!);
function setLocale(locale: AppLocale) {
  setActiveLocale(locale);
  document.documentElement.lang = locale;
  flushSync(() => root.render(<Fixture locale={locale} />));
}
function emit(raw: unknown) {
  if (!isStreamEvent(raw)) throw new Error("Stream event rejected by preload guard");
  flushSync(() => { for (const listener of listeners) listener(raw); });
}
Object.assign(window, {
  setLocale, emit,
  setContext: (patch: Partial<ContextUsage>, id = "chat-a") => {
    state = { ...state, activeConversationId: id, session: { ...state.session, id }, context: { ...usage, ...patch } };
    emit({ type: "state", state });
  },
});
setLocale("en");

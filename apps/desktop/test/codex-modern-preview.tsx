/** Real components for the modern Codex grouping interaction checks. */
import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { AgentInfo, AppState, RunningSummaryMode, ToolTrace, VelaApi } from "@vela/shared";
import { usePreferences } from "../src/renderer/hooks/usePreferences";
import { RunningSummaryModeContext, useRuntimeRunningSummaryMode } from "../src/renderer/hooks/useRunningSummaryMode";
import { AppLocaleProvider, setActiveLocale } from "../src/renderer/locale";
import { CoherentGroup } from "../src/renderer/components/Thinking";
import { ToolList } from "../src/renderer/components/ToolCard";
import { AgentPane } from "../src/renderer/components/AgentPane";
import { ThinkingGroupModeContext } from "../src/renderer/components/ThinkingGroupModeContext";
import { ConversationDisplayPage } from "../src/renderer/components/settings/ConversationDisplayPage";
import { settingsCopy } from "../src/renderer/components/settings-copy";
import { ChatView } from "../src/renderer/components/ChatView";
import type { UiMessage } from "../src/renderer/hooks/useSession";
import type { ProjectApi } from "../src/renderer/hooks/useProject";
import type { useModels } from "../src/renderer/hooks/useModels";
import "../src/renderer/styles.css";

window.addEventListener("error", event => console.error(event.error?.stack ?? event.message));
const recordReads: { conversationId: string; toolId: string; agentId?: string; sourceEntryId?: string }[] = [];
Object.assign(window, { recordReads });
let summaryMode: RunningSummaryMode = "off";
const modeListeners = new Set<(mode: RunningSummaryMode) => void>();
window.vela = {
  getRunningSummaryMode: async () => summaryMode,
  setRunningSummaryMode: async (mode: RunningSummaryMode) => {
    summaryMode = mode;
    modeListeners.forEach(listener => listener(mode));
    return mode;
  },
  onRunningSummaryModeChanged: (listener: (mode: RunningSummaryMode) => void) => {
    modeListeners.add(listener);
    return () => modeListeners.delete(listener);
  },
  getToolCallRecord: async (conversationId: string, toolId: string, agentId?: string, sourceEntryId?: string) => {
    recordReads.push({ conversationId, toolId, agentId, sourceEntryId });
    return { arguments: { tags: ["checked"], pageSize: 17 }, result: { content: [{ type: "text", text: "raw-structured-output" }] } };
  },
  platform: "darwin", setLocale() {}, setRunView: async () => {}, setRecommendedActions: async () => {}, estimateTaskCost: async () => null,
  listOpenTargets: async () => [], listSkills: async () => ({ skills: [] }),
  getIntelligentUi: async () => ({ preference: "auto", microApps: false }),
  getAgentSettings: async () => ({ provider: null, modelId: null, thinkingLevel: "medium", newConversationSelection: "default", instructions: "" }),
} as unknown as VelaApi;

const tools: ToolTrace[] = [
  { id: "command", name: "bash", status: "done", activity: {
    command: "pwd && rg --files -g '*.swift' -g 'Package.swift'",
    body: Array.from({ length: 40 }, (_, i) => `OpenType/UI/Settings/SettingsView${i}.swift`).join("\n"),
  } },
  { id: "edit", name: "edit", status: "done", activity: { path: "src/SettingsView.tsx", diff: Array.from({ length: 35 }, (_, i) => `+${i + 1} const setting${i} = true;`).join("\n") } },
  { id: "legacy-write", name: "write", status: "done", resultRecorded: false, activity: { path: "old.txt" } },
  ...Array.from({ length: 19 }, (_, i): ToolTrace => ({ id: `read-${i}`, name: "read", status: "done", activity: { path: `src/SettingsStore${i}.swift`, body: "Content" } })),
];
const thought = "**Inspecting settings**\n\nThis summary stays out of the expanded Codex tool list.";
const agent = {
  id: "agent-1", parentId: "root", path: "/root/settings", name: "settings", kind: "worker",
  status: "completed", depth: 1, task: "Inspect settings", steps: [], mutated: false, finalText: null, error: null,
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, activeMs: 0, runningSince: null, pauseRequested: false, createdAt: 1, updatedAt: 1,
} as unknown as AgentInfo;
const noop = () => {};
const ready = async () => {};
const project = { sandboxMode: "ask", approval: null, workspace: null, git: null, environment: null, environments: [], openWorkspaceDialog: ready } as unknown as ProjectApi;
const models = { catalog: { models: [], providers: [] }, login: { active: false }, select: noop, setThinking: noop, add: noop, remove: noop,
  logout: noop, loginProvider: noop, replyLogin: noop, cancelLogin: noop, dismissLogin: noop } as unknown as ReturnType<typeof useModels>;
const state = {
  activeConversationId: "codex", conversations: [{ id: "codex", title: "Inspect settings", status: "ready" }],
  context: { messageCount: 3, toolCallCount: 22, turnCount: 1, stepCount: 1, tokens: 0, contextWindow: null, percent: null,
    segments: { system: 0, tools: 0, rules: 0, skills: 0, conversation: 0 }, sessionTokens: null, cacheHitRate: null, outputSpeed: null },
  session: { id: "codex", title: "Inspect settings", status: "ready", mode: "agent", modelReady: false, tools: [], thinkingLevels: [] },
} as unknown as AppState;

type StageState = "unmarked" | "started" | "tested" | "done" | "failed" | "stopped" | "missing" | "question";

const question = {
  id: "choose", toolCallId: "question", conversationId: "codex", createdAt: 1,
  question: "Use this change?", options: [{ label: "Use change" }], allowFreeText: false,
};

function markedMessages(stage: Exclude<StageState, "unmarked">): UiMessage[] {
  const source = { role: "assistant" as const, model: "team-model", provider: "internal", modelName: "Team GPT", text: "", thinking: "" };
  const inspected = stage !== "started" && stage !== "tested";
  const finishedTests = stage === "tested" || stage === "done" || stage === "failed" || stage === "question";
  const testCommand: ToolTrace = {
    id: "test-command", name: "bash", status: "running", resultRecorded: finishedTests, activity: { command: "pnpm test" },
  };
  if (stage === "failed") {
    testCommand.status = "error";
    testCommand.activity.body = "Assertion failed in app.test.ts";
  } else if (finishedTests || stage === "missing") {
    testCommand.status = "done";
    if (finishedTests) testCommand.activity.body = "4 passed";
  }
  const testTools: ToolTrace[] = [testCommand];
  if (stage === "missing" || stage === "stopped") {
    const status = testCommand.status;
    testTools.push(
      { id: "write-output", name: "write", status, resultRecorded: false, activity: { path: "tmp/test.log" } },
      { id: "clean-output", name: "bash", status, resultRecorded: false, activity: { command: "rm tmp/test.log" } },
      { id: "upload-output", name: "mcp__work__upload", status, resultRecorded: false, activity: { mcp: { server: "work", tool: "upload" } } },
    );
  }
  const messages: UiMessage[] = [
    {
      ...source, id: "inspect", runningSummaries: [{ id: "heading-1", toolIndex: 0, summary: { inProgress: "Checking changes", completed: "Checked changes" } }],
      tools: [
        { id: "inspect-command", name: "bash", status: inspected ? "done" : "running", resultRecorded: inspected,
          activity: { command: "git status --short", body: inspected ? " M src/app.ts" : undefined } },
        { id: "query", sourceEntryId: "entry-query", name: "mcp__work__search", status: "done", resultRecorded: true,
          activity: { mcp: { server: "work", tool: "search" }, body: "Search completed" } },
      ],
    },
    {
      ...source, id: "tests", turnStopped: stage === "stopped",
      runningSummaries: [{ id: "heading-2", toolIndex: 0, summary: { inProgress: "Running tests", completed: "Ran the tests" } }],
      tools: testTools,
    },
  ];
  if (stage === "question") {
    messages.push({ ...source, id: "ask", tools: [{ id: "question", name: "ask_user_question", status: "running", activity: { body: question.question } }] });
  }
  return messages;
}

function Fixture() {
  const preferences = usePreferences();
  const [live, setLive] = useState(false);
  const [model, setModel] = useState("gpt-6.1");
  const [settings, setSettings] = useState(false);
  const [chat, setChat] = useState(false);
  const [stage, setStage] = useState<StageState>("unmarked");
  Object.assign(window, {
    fixturePreferences: preferences,
    flushFixture: flushSync,
    updateFixture: (patch: { live?: boolean; model?: string; settings?: boolean; chat?: boolean; stage?: StageState }) => flushSync(() => {
      if (patch.live !== undefined) setLive(patch.live);
      if (patch.model !== undefined) setModel(patch.model);
      if (patch.settings !== undefined) setSettings(patch.settings);
      if (patch.chat !== undefined) setChat(patch.chat);
      if (patch.stage !== undefined) setStage(patch.stage);
    }),
  });
  setActiveLocale(preferences.locale);
  const entries = [
    { type: "thinking" as const, id: "thought", messageId: "message", text: thought },
    ...tools.map(tool => ({ type: "tool" as const, id: tool.id, messageId: "message", tool })),
  ];
  const modern = preferences.thinkingGroupMode === "codex-modern";
  const streaming = stage === "started" || stage === "tested" || stage === "question";
  const process: UiMessage[] = stage !== "unmarked" ? markedMessages(stage) : [
    { id: "process", role: "assistant", model, text: "", thinking: thought, tools },
  ];
  const messages: UiMessage[] = [
    { id: "user", role: "user", text: "Inspect settings", thinking: "", tools: [] },
    ...process,
  ];
  if (!streaming) {
    const { model, provider, modelName } = process[0]!;
    messages.push({ id: "reply", role: "assistant", model, provider, modelName, text: "Finished.", thinking: "", tools: [] });
  }
  const child: AgentInfo = { ...agent, status: streaming ? "running" : stage === "stopped" ? "aborted" : "completed" };
  if (chat) return <AppLocaleProvider locale={preferences.locale}>
    <ThinkingGroupModeContext.Provider value={preferences.thinkingGroupMode}>
      <div id="main-chat" style={{ display: "flex", height: "100vh" }}>
        <ChatView embedded messages={messages} state={{ ...state, session: { ...state.session, status: streaming ? "streaming" : "ready" } }} project={project} models={models} toolDisplay={preferences.toolDisplay} sendError={null} platform="darwin"
          rightCollapsed onToggleRight={noop} onSend={ready} onAbort={ready} onMode={noop}
          getQuestion={id => id === question.toolCallId ? question : null} onReplyQuestion={noop} onBranch={noop} onRemoveInstruction={ready}
          showNewTab={false} onNewTab={noop} onOpenChanges={noop} />
      </div>
    </ThinkingGroupModeContext.Provider>
  </AppLocaleProvider>;
  return <AppLocaleProvider locale={preferences.locale}>
    {settings ? <ConversationDisplayPage preferences={preferences} copy={settingsCopy(preferences.locale)} catalog={null} /> : null}
    <main className="main-chat-view" data-tool-display={preferences.toolDisplay} style={{ width: "100%", maxWidth: 800, padding: 24, position: "relative", height: "auto" }}>
      <div style={{ position: "relative", zIndex: 2 }}>
      <article className="assistant-block" id="direct">
        <CoherentGroup entries={entries} live={live} showActivityIndicator codexModern={modern}>
          <ToolList tools={tools} display={preferences.toolDisplay} fold="none" />
        </CoherentGroup>
      </article>
      <ThinkingGroupModeContext.Provider value={preferences.thinkingGroupMode}>
        <div id="agent" className="workbench-panel" style={{ height: 400, display: "flex", position: "relative", inset: "auto", width: "100%" }}>
          <AgentPane conversationId="codex" agent={child} agents={[child]} messages={messages} onSwitch={noop} ensureMessages={noop} onControl={noop} toolDisplay={preferences.toolDisplay} />
        </div>
      </ThinkingGroupModeContext.Provider>
      </div>
    </main>
  </AppLocaleProvider>;
}

function RuntimeMode({ children }: { children: ReactNode }) {
  return <RunningSummaryModeContext.Provider value={useRuntimeRunningSummaryMode()}>{children}</RunningSummaryModeContext.Provider>;
}

createRoot(document.getElementById("root")!).render(<RuntimeMode><Fixture /></RuntimeMode>);

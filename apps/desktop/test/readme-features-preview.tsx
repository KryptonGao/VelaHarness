/** README scenes for Intelligent UI, split workbench and collapsible messages. Isolated sample data only. */
import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import type { AppState, ConversationSummary, VelaApi } from "@vela/shared";
import { Sidebar } from "../src/renderer/components/Sidebar";
import { ChatView } from "../src/renderer/components/ChatView";
import { WorkbenchPanel, type WorkbenchTab } from "../src/renderer/components/WorkbenchPanel";
import { AgentWorkspaceProvider } from "../src/renderer/components/AgentPanel";
import { FilePreviewProvider, useFilePreview } from "../src/renderer/components/preview/FilePreviewContext";
import { UiHostProvider, type UiHost } from "../src/renderer/components/intelligent-ui/UiRuntime";
import type { useModels } from "../src/renderer/hooks/useModels";
import type { ProjectApi } from "../src/renderer/hooks/useProject";
import type { UiMessage } from "../src/renderer/hooks/useSession";
import { AppLocaleProvider, setActiveLocale } from "../src/renderer/locale";
import "../src/renderer/styles.css";
import "../src/renderer/components/intelligent-ui/intelligent-ui.css";

const params = new URLSearchParams(location.search);
const scene = params.get("scene") ?? "intelligent-ui";
setActiveLocale("en");
document.documentElement.dataset.scheme = params.get("theme") ?? "light";

const cwd = "/projects/papertrail";
const title = "Keep view filters";
const base = Date.parse("2026-11-25T10:24:00+08:00");
const noop = () => {};
const noopSubscription = () => noop;

const files: Record<string, string> = {
  "src/projects/filter-query.ts": `export function readFilters(params: URLSearchParams) {
  return {
    q: params.get("q") ?? "",
    status: params.get("status"),
    sort: params.get("sort") ?? "updated",
  };
}

export function serializeFilters(filters: ReturnType<typeof readFilters>) {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("status", filters.status);
  if (filters.sort) params.set("sort", filters.sort);
  return params;
}
`,
  "src/projects/view-switch.ts": `import { serializeFilters, readFilters } from "./filter-query";

export function switchView(view: View) {
  const query = serializeFilters(readFilters(new URLSearchParams(location.search)));
  navigate(\`/projects/\${view}?\$\{query\}\`);
}
`,
};

const longPrompt = [
  "Keep the search, status, and sort filters when moving between the List and Board views.",
  "Check Back and Forward navigation too.",
  "",
  "Please inspect the current URL parser, the List page, and the Board page.",
  "The filters should survive a view switch, a refresh, and history navigation.",
  "Do not change saved views or the server APIs.",
  "",
  "Acceptance:",
  "- Switching views keeps q, status, and sort in the URL.",
  "- Back and Forward restore the filters from each history entry.",
  "- Unknown values fall back to the defaults.",
  "- Add focused navigation tests for the three filters.",
  "",
  "If a shared parser already exists, reuse it instead of adding a second copy.",
  "Keep the change small and explain any remaining risk before editing.",
  "",
  "Please also check these cases before you start:",
  "- Empty search with an active status filter.",
  "- Sort set to an unknown value.",
  "- Switching views twice in a row.",
  "- Opening a Board URL that already contains the query.",
  "- Using the browser Back button after three view switches.",
  "- Reloading the page on the Board view.",
  "",
  "Keep the existing visual layout. This task is only about preserving filters.",
  "If you find a second parser, leave a short note in the reply and reuse the shared one.",
].join("\n");

const intelligentUi = [
  "The List and Board views can share one parser. Compare the two approaches before changing navigation.",
  "",
  "```vela-ui",
  '{"op":"begin","id":"filters","version":1,"title":"Keep filters across views"}',
  '{"op":"state","name":"approach","kind":"string","initial":"shared","options":["shared","local"]}',
  '{"op":"node","id":"root","type":"column","props":{}}',
  '{"op":"node","id":"seg","parent":"root","type":"segmented","props":{"bind":"approach","label":"Approach","options":[{"value":"shared","label":"Shared parser"},{"value":"local","label":"Per-view state"}]}}',
  '{"op":"node","id":"tbl","parent":"root","type":"table","props":{"caption":"What stays in the URL","columns":[{"key":"event","label":"Event"},{"key":"shared","label":"Shared parser"},{"key":"local","label":"Per-view state"}],"rows":[{"event":"Switch List → Board","shared":"Keeps q, status, sort","local":"Drops the query"},{"event":"Back / Forward","shared":"Restores each entry","local":"Uses the last view only"},{"event":"Refresh","shared":"Reads the URL","local":"Resets to defaults"}]}}',
  '{"op":"node","id":"note","parent":"root","type":"caption","props":{"text":"Filters, sorting and the comparison stay local until you send a choice back to the agent."}}',
  '{"op":"node","id":"go","parent":"root","type":"button","props":{"label":"Use the shared parser","variant":"primary","action":{"type":"submit_to_agent","text":"Implement the shared URL parser and keep the current filters.","include":["approach"]}}}',
  '{"op":"commit"}',
  "```",
].join("\n");

const intelligentMessages: UiMessage[] = [
  { id: "user", role: "user", text: "Compare keeping filters in a shared URL parser versus local view state.", thinking: "", tools: [], timestamp: base },
  { id: "reply", role: "assistant", text: intelligentUi, thinking: "", tools: [], timestamp: base + 18000, historical: true },
];

const collapsedMessages: UiMessage[] = [
  { id: "user", role: "user", text: longPrompt, thinking: "", tools: [], timestamp: base },
  { id: "reply", role: "assistant", text: "I’ll keep the query in the URL so List and Board share the same filters. Back and Forward can then restore each entry.", thinking: "", tools: [], timestamp: base + 12000, historical: true },
];

const workbenchMessages: UiMessage[] = [
  { id: "user", role: "user", text: "Keep the search, status, and sort filters when switching views.", thinking: "", tools: [], timestamp: base },
  { id: "reply", role: "assistant", text: "The shared parser is in `filter-query.ts`. I’ll keep `view-switch.ts` writing that query on every navigation.", thinking: "", tools: [], timestamp: base + 16000, historical: true },
];

window.vela = {
  platform: "darwin", setLocale: noop, listOpenTargets: async () => [],
  listSkills: async () => ({ skills: [] }),
  getAgentSettings: async () => ({ provider: null, modelId: null, thinkingLevel: "high", newConversationSelection: "default", instructions: "" }),
  onWorkspaceEvent: noopSubscription, onGitEvent: noopSubscription, onEvent: noopSubscription,
  pickAttachments: async () => [], hydrateAttachments: async () => [],
  estimateTaskCost: async () => null,
  readWorkspaceFile: async (path: string) => {
    const content = files[path];
    if (!content) throw new Error(`missing ${path}`);
    return { path, absolutePath: `${cwd}/${path}`, kind: "text", content, size: content.length, truncated: false };
  },
  listWorkspaceFiles: async () => ({ root: cwd, files: Object.keys(files) }),
} as unknown as VelaApi;

const models = {
  catalog: { models: [], providers: [], error: null }, login: { active: false }, select: noop, setThinking: noop,
  add: noop, remove: noop, logout: noop, loginProvider: noop, replyLogin: noop, cancelLogin: noop, dismissLogin: noop,
} as unknown as ReturnType<typeof useModels>;
const project = {
  workspace: { current: cwd, recents: [] }, approval: null, environment: { kind: "local", label: "Local", path: cwd, available: true },
  environments: [], sandboxMode: "ask", git: null, openWorkspaceDialog: async () => {}, replyApproval: noop, listBranches: async () => [],
} as unknown as ProjectApi;
const conversations: ConversationSummary[] = [title, "Search shortcut", "Board docs"].map((item, i) => ({
  id: `demo-${i}`, title: item, cwd, status: "ready", createdAt: base - i * 3600000, updatedAt: base - i * 3600000, archivedAt: null,
}));
const resize = { widths: { left: 216, right: 300, workbench: scene === "workbench" ? 860 : 640 }, startResize: noop, nudge: noop, reset: noop };
const state: AppState = {
  activeConversationId: "demo-0", conversations, agents: [],
  session: {
    id: "demo-0", title, cwd, status: "ready", model: "Demo Model", modelProvider: "demo", modelId: "demo-model", modelReady: true,
    tools: ["read", "edit", "bash"], mode: "agent", thinkingLevel: "high", thinkingLevels: ["off", "low", "medium", "high"],
    proposedPlan: null, planRevisions: [], executionPlan: null, goal: null, error: null,
  },
  context: { tokens: 18400, contextWindow: 128000, percent: 14.375, messageCount: 4, toolCallCount: 3, turnCount: 1, stepCount: 3,
    segments: { system: 2400, tools: 1800, rules: 600, skills: 0, conversation: 13600 }, sessionTokens: 61600, cacheHitRate: 0.8, outputSpeed: 132 },
};

const splitLayout = {
  root: { id: "split-2", axis: "x" as const, ratio: 0.5, a: { pane: "pane-1" }, b: { pane: "pane-2" } },
  panes: [
    { id: "pane-1", tabs: ["file:src/projects/filter-query.ts"], selected: "file:src/projects/filter-query.ts" },
    { id: "pane-2", tabs: ["file:src/projects/view-switch.ts"], selected: "file:src/projects/view-switch.ts" },
  ],
  focused: "pane-1",
  maximized: null,
  sequence: 2,
};

if (scene === "workbench") {
  try { localStorage.setItem("vela.workbench.layouts", JSON.stringify({ "readme-split": splitLayout })); } catch { /* Preview still opens a single pane. */ }
}

function OpenPreviewFiles({ paths }: { paths: string[] }) {
  const preview = useFilePreview();
  useEffect(() => { for (const path of paths) preview?.openFile(path); }, [preview, paths]);
  return null;
}

function Fixture() {
  const tabs = useMemo<WorkbenchTab[]>(() => scene === "workbench" ? [
    { id: "file:src/projects/filter-query.ts", kind: "file", label: "filter-query.ts", title: "src/projects/filter-query.ts", path: "src/projects/filter-query.ts" },
    { id: "file:src/projects/view-switch.ts", kind: "file", label: "view-switch.ts", title: "src/projects/view-switch.ts", path: "src/projects/view-switch.ts" },
  ] : [], []);
  const [activeId, setActiveId] = useState<string | null>(tabs[0]?.id ?? null);
  const messages = scene === "intelligent-ui" ? intelligentMessages : scene === "collapsed" ? collapsedMessages : workbenchMessages;
  const uiHost = useMemo<UiHost>(() => ({
    conversationId: "demo-0",
    stableMessageId: id => id === "reply" ? "u1" : null,
    canSubmit: true, agentBusy: false, submit: async () => {}, openLink: () => false,
  }), []);
  return <div className={`vela-window platform-darwin ${scene === "workbench" ? "left-collapsed" : "right-collapsed"}`} style={{ height: "100vh", "--sidebar-left-width": "216px", "--workbench-width": scene === "workbench" ? "860px" : "640px" } as React.CSSProperties}>
    <Sidebar collapsed={scene === "workbench"} platform="darwin" resize={resize}
      conversations={conversations} activeConversationId="demo-0" settingsOpen={false} settingsLabel="Settings"
      onOpenSettings={noop} onNewChat={noop} onSwitchConversation={noop} onArchiveConversation={noop} onRenameConversation={noop} />
    <div className="main-stage"><div className="main-stage-pane">
      <AgentWorkspaceProvider agents={[]} activeAgentId={null} openAgent={noop} closeAgent={noop}>
        <UiHostProvider value={uiHost}>
          <ChatView messages={messages} state={state} project={project}
            sendError={null} platform="darwin" rightCollapsed={scene !== "workbench"} floatingInfo environmentCollapsed toolDisplay="compact" toolFold="message"
            models={models} onToggleRight={noop} onRenameConversation={noop}
            onSend={async () => {}} onAbort={async () => {}} onMode={noop} getQuestion={() => null} onReplyQuestion={noop}
            onBranch={noop} showNewTab={tabs.length === 0} onNewTab={noop} onOpenChanges={noop} />
        </UiHostProvider>
      </AgentWorkspaceProvider>
      {scene === "workbench" ? <WorkbenchPanel splitEnabled rememberLayout layoutKey="readme-split" tabs={tabs} activeTabId={activeId}
        contextOpen={false} leftOpen resize={resize} project={project} busy={false} execution={null} onRevise={noop} onExecutePlan={noop}
        initialDiffPath={null} initialDiffPathRequestKey={0} agents={[]} getAgentMessages={() => []}
        conversationId="demo-0" toolDisplay="compact" ensureAgentMessages={noop} onOpenAgent={noop} onNewTab={noop}
        onStartAction={noop} gitAvailable={false} onActivateTab={tab => setActiveId(tab.id)}
        onCloseTab={tab => { setActiveId(tabs.find(item => item.id !== tab.id)?.id ?? null); }} /> : null}
    </div></div>
  </div>;
}

createRoot(document.getElementById("root")!).render(
  <AppLocaleProvider locale="en"><FilePreviewProvider workspaceKey={cwd}><OpenPreviewFiles paths={scene === "workbench" ? Object.keys(files) : []} /><Fixture /></FilePreviewProvider></AppLocaleProvider>,
);

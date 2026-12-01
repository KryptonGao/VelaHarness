/** 信息卡片模式 fixture：目标、待办、产出、变更、子代理俱全。内存 IPC，不碰文件系统和模型。 */
import React from "react";
import { createRoot } from "react-dom/client";
import { emptyAgentUsage, type AgentInfo, type AgentStreamEvent, type AppState, type ProposedPlanItem, type VelaApi } from "@vela/shared";
import { App } from "../src/renderer/App";
import "../src/renderer/styles.css";
import "../src/renderer/info-cards.css";

localStorage.setItem("vela.onboarding.complete", "true");
localStorage.setItem("vela.locale", "zh-CN");
const params = new URLSearchParams(location.search);
localStorage.setItem("vela.infoLayout", params.get("layout") ?? "cards");
if (params.has("reset")) { localStorage.removeItem("vela.infoCards"); }
localStorage.setItem("vela.environmentCollapsed", "false");
const planFixture = params.has("plan");
const subagentFixture = params.has("subagents");
const fixtureId = subagentFixture ? `subagents-${params.get("layout")}` : "fixture";
const subagentRoster: AgentInfo[] = [];
const addAgent = (id: string, status: AgentInfo["status"], parent?: AgentInfo): AgentInfo => {
  const timestamp = Date.now() - 10_000 + subagentRoster.length * 1000;
  const agent: AgentInfo = {
    id, name: id, status, parentId: parent?.id ?? null, path: parent ? `${parent.path}/${id}` : "/root",
    depth: parent ? parent.depth + 1 : 0, kind: parent ? "general" : "root", task: `Task for ${id}`,
    steps: [], mutated: false, finalText: null, error: null, usage: { ...emptyAgentUsage }, activeMs: 1000,
    runningSince: status === "running" ? Date.now() : null, pauseRequested: false, createdAt: timestamp, updatedAt: timestamp,
  };
  subagentRoster.push(agent);
  return agent;
};
if (subagentFixture) {
  const root = addAgent("Root", "running");
  addAgent("Idle", "idle", root);
  const parent = addAgent("No edits", "running", root);
  addAgent("Paused", "paused", root);
  addAgent("Nested editor", "running", parent);
  addAgent("Completed", "completed", root);
  addAgent("Failed", "failed", root);
  addAgent("Aborted", "aborted", root);
}
const plans: ProposedPlanItem[] = [1, 2].map(revision => ({
  id: `plan-${revision}`, revision, supersedes: revision === 2 ? "plan-1" : null,
  status: revision === 2 ? "draft" : "superseded", objective: "在右侧 Panel 审查本轮文件变更",
  markdown: `# ${revision === 2 ? "在右侧 Panel 审查本轮文件变更" : "第一版审查方案"}\n\n## 概述\n\n点击对话流中的计划卡片，或悬浮 RepoCard 的计划标题，在右侧 Panel 查看完整计划。\n\n## 接入与交互\n\n- 对话展示计划标题与概述。\n- RepoCard 展示最新计划。\n- 点击历史卡片打开对应修订。\n\n## 验证\n\n检查折叠过程、不同信息布局和流式生成。`,
  createdAt: revision, approvedAt: null,
}));
const state: AppState = {
  activeConversationId: fixtureId,
  conversations: [],
  session: {
    id: fixtureId, title: planFixture ? "Plan 展示与右侧面板" : "悬浮信息布局", status: "ready", cwd: "/workspace/VelaHarness",
    model: "Preview model", modelProvider: params.has("quota") ? "openai-codex" : "preview", modelId: "preview", modelReady: true,
    thinkingLevel: "medium", thinkingLevels: ["off", "medium"], tools: ["read", "edit", "write", "bash", "grep", "web_search", "web_fetch", "update_todos"], mode: planFixture ? "plan" : "agent",
    proposedPlan: planFixture ? plans[1]! : null, planRevisions: planFixture ? plans : [], executionPlan: null, error: null,
    goal: { id: "goal-1", objective: "把右侧栏做成可自由排序的卡片模式", status: "active", note: null, workRevision: 1, validation: null, updatedAt: 1 },
  },
  context: {
    messageCount: 24, toolCallCount: 8, turnCount: 12, stepCount: 12,
    tokens: 28_100, contextWindow: 1_000_000, percent: 2.81,
    segments: { system: 8100, tools: 6000, rules: 3000, skills: 4000, conversation: 7000 },
    sessionTokens: 64_000, cacheHitRate: 0.9, outputSpeed: 120,
  },
  agents: subagentFixture ? subagentRoster : params.has("agents") ? ([["explore-1", "explore", "running", "梳理右栏结构"], ["general-1", "general", "completed", "补 i18n 文案"]] as const).map(([id, kind, status, task], index) => ({
    id, parentId: null, path: `/root/${id}`, name: id, kind, status, depth: 1, task, steps: [], mutated: false, finalText: null, error: null,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, activeMs: 1000, runningSince: status === "running" ? Date.now() : null,
    pauseRequested: false, createdAt: index, updatedAt: index,
  })) as never : undefined,
};
const file = (path: string, added: number, deleted: number) => ({ path, oldPath: null, status: "modified", indexStatus: null, worktreeStatus: "modified",
  addedLines: added, deletedLines: deleted, indexAddedLines: 0, indexDeletedLines: 0, worktreeAddedLines: added, worktreeDeletedLines: deleted });
const changedFiles = [file("apps/desktop/src/renderer/components/info-cards/InfoCardStack.tsx", 412, 0), file("apps/desktop/src/renderer/styles.css", 48, 21),
  file("apps/desktop/src/renderer/App.tsx", 9, 2), file("packages/shared/src/i18n-messages/ja.ts", 20, 0), file("docs/design/right-rail-cards.html", 700, 0)];
const tool = (id: string, name: string, activity: object) => ({ id, name, status: "done", activity });
const noopSubscription = () => () => {};
const eventListeners = new Set<(event: AgentStreamEvent) => void>();
const emit = (event: AgentStreamEvent) => { for (const listener of eventListeners) listener(event); };
let branchName = "main";
const gitSnapshot = () => ({ repo: { name: "VelaHarness", root: "/workspace/VelaHarness" }, branch: branchName,
  upstream: `origin/${branchName}`, files: changedFiles, addedLines: 1189, deletedLines: 23, ahead: 0, behind: 0, detached: false, lastFetchAt: null, operation: null,
  identity: { name: "tester", email: null, configured: true } });
window.vela = {
  platform: "darwin", setLocale: () => {}, setRunView: () => {}, setRecommendedActions: () => {}, setShortcuts: () => {}, setAppearance: () => {},
  getState: async () => state,
  getMessages: async () => planFixture ? plans.flatMap((plan, index) => [
    { id: `u-${index}`, role: "user", text: index ? "补齐计划入口" : "设计审查方案", thinking: "", tools: [] },
    { id: `a-${index}`, role: "assistant", text: params.has("only") ? "" : "已确定方案，提交计划如下。", thinking: "检查了现有面板与消息结构。", tools: [], planIds: [plan.id], turnStartedAt: 1000, turnCompletedAt: 4000, timestamp: 4000 },
  ]) : [
    { id: "u-0", role: "user", text: "增加界面新模式：右侧一系列卡片，可以用户自由排序", thinking: "", tools: [] },
    { id: "a-0", role: "assistant", text: params.has("table")
      ? "以下为项目概览。\n\n| 项目 | 数值 |\n| --- | ---: |\n| 文件总数 | 24 |"
      : "好的，我先梳理现有右栏，再把卡片注册表和拖拽排序做出来。", thinking: "", turnStartedAt: 1000, turnCompletedAt: 4000, timestamp: 4000, tools: [
      tool("t-1", "update_todos", { plan: [
        { text: "梳理现有右栏结构", status: "completed" }, { text: "定义卡片注册表与布局模型", status: "completed" },
        { text: "实现拖拽排序与持久化", status: "in_progress" }, { text: "补 i18n 与测试", status: "pending" } ] }),
      tool("t-2", "write", { path: "docs/design/right-rail-cards.html" }),
      tool("t-3", "write", { path: "apps/desktop/src/renderer/components/info-cards/InfoCardStack.tsx" }),
    ] },
  ],
  ...(subagentFixture && {
    getAgentMessages: (async (conversationId, agentId, scope) => conversationId === fixtureId && agentId === "Nested editor" && scope === "owned"
      ? [{ id: "nested-message", role: "assistant", text: "", thinking: "", timestamp: 1000,
        tools: [{ id: "nested-edit", name: "edit", status: "done", resultRecorded: true,
          activity: { path: "src/example.ts", diff: "-1 before\n+1 after\n+2 another" } }],
      }] : []) satisfies VelaApi["getAgentMessages"],
  }),
  listOpenTargets: async () => [],
  getCatalog: async () => ({ models: [], providers: [] }),
  getUsageLimits: async (provider: string) => params.has("quota") ? { provider, plan: "plus", fetchedAt: Date.now(),
    windows: [{ windowMinutes: 300, usedPercent: 25, resetsAt: null }] } : null,
  getAgentSettings: async () => ({ provider: null, modelId: null, thinkingLevel: "medium", newConversationSelection: "default", instructions: "" }),
  listSkills: async () => ({ skillsDir: "/workspace/skills", skills: [], diagnostics: [] }),
  getWorkspaceState: async () => ({ current: "/workspace/VelaHarness", folders: [], recents: [{ path: "/workspace/VelaHarness", name: "VelaHarness" }] }),
  getEnvironment: async () => null,
  listEnvironments: async () => [],
  getGitStatus: async () => params.has("nogit") ? { ...gitSnapshot(), repo: null } : gitSnapshot(),
  listBranches: async () => Array.from({ length: Number(params.get("branches") ?? 0) }, (_, index) => {
    const name = index === 0 ? "main" : `feature/branch-${index}`;
    return { name, current: name === branchName, remote: false };
  }),
  switchBranch: async (name: string) => { branchName = name; return gitSnapshot(); },
  getPullRequest: async () => null, getSandboxMode: async () => "ask",
  onEvent: (listener: (event: AgentStreamEvent) => void) => { eventListeners.add(listener); return () => eventListeners.delete(listener); },
  onQuestionEvent: noopSubscription, onModelEvent: noopSubscription,
  onWorkspaceEvent: noopSubscription, onGitEvent: noopSubscription, onApprovalEvent: noopSubscription, onMenuAction: noopSubscription,
} as unknown as VelaApi;
createRoot(document.getElementById("root")!).render(<App />);

if (subagentFixture) {
  const setSubagentRoster = (phase: "mixed" | "transitioned" | "grouped-only" | "running-only" | "single-completed" | "root-only") => {
    const agents = subagentRoster.flatMap((agent): AgentInfo[] => {
      if (agent.kind === "root" || phase === "mixed") return [agent];
      if (phase === "root-only") return [];
      if (phase === "single-completed") return agent.id === "Completed" ? [agent] : [];
      if (phase === "grouped-only") return agent.id === "Idle" || agent.id === "Aborted" ? [agent] : [];
      if (phase === "running-only") return agent.status === "running" ? [agent] : [];
      if (agent.id === "Paused") return [{ ...agent, status: "running", runningSince: Date.now() }];
      if (agent.id === "Nested editor") return [{ ...agent, status: "completed", runningSince: null }];
      return [agent];
    });
    state.agents = agents;
    emit({ type: "agents", conversationId: fixtureId, agents });
  };
  Object.assign(window, { setSubagentRoster });
}

if (planFixture) {
  const streamButton = document.createElement("button");
  streamButton.textContent = "模拟生成新计划";
  streamButton.style.cssText = "position:fixed;bottom:8px;left:8px;z-index:9999;padding:6px;background:#eee;color:#222";
  document.body.append(streamButton);
  streamButton.onclick = () => {
    const conversationId = "fixture";
    const createdAt = Date.now();
    const nextPlan: ProposedPlanItem = { ...plans[1]!, id: `stream-${createdAt}`, revision: 3, createdAt, supersedes: "plan-2", markdown: "# 流式计划入口\n\n## 概述\n\n只有计划输出时，聊天卡片和 RepoCard 仍可打开右侧文档。" };
    state.session = { ...state.session, status: "streaming", turnStartedAt: createdAt };
    state.conversations = [{ ...state.session } as never];
    emit({ type: "state", state: { ...state } });
    emit({ type: "user_message", conversationId, text: "生成新计划" });
    emit({ type: "assistant_start", conversationId });
    emit({ type: "proposed_plan_start", conversationId, planId: nextPlan.id, revision: 3 });
    emit({ type: "proposed_plan_delta", conversationId, planId: nextPlan.id, delta: nextPlan.markdown });
    window.setTimeout(() => {
      state.session = { ...state.session, proposedPlan: nextPlan, planRevisions: [...plans, nextPlan] };
      emit({ type: "state", state: { ...state } });
      emit({ type: "proposed_plan_end", conversationId, plan: nextPlan });
      state.session = { ...state.session, status: "ready", turnCompletedAt: Date.now() };
      state.conversations = [{ ...state.session } as never];
      emit({ type: "state", state: { ...state } });
    }, 2000);
  };
}

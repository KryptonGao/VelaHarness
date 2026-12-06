import assert from "node:assert/strict";
import { defaultTaskBudgetSettings, setLogSinks, type LogEntry } from "@vela/shared";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { AgentRuntime } from "../src/runtime.ts";
import { ConversationStore, type StoredConversation } from "../src/conversation-store.ts";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { lastSentModel, sentModelEntryType } from "../src/session-persistence.ts";

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "vela-conversation-persist-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "conversations.json");
  return { root, file };
}

function stored(id = "chat-a"): StoredConversation {
  return { id, cwd: "/tmp/workspace", title: "测试对话", createdAt: 1, updatedAt: 2,
    messageCount: 0, toolCallCount: 0, sessionFile: null, instructions: "", mode: "agent",
    plans: [], latestProposedPlanId: null, executionPlans: [], activeExecutionPlanId: null,
    goal: null, archivedAt: null };
}

describe("conversation persistence", () => {
  it("resolves models on the selected branch for legacy, routed and interrupted sends", () => {
    const manager = SessionManager.inMemory();
    const send = () => manager.appendMessage({ role: "user", content: "hello", timestamp: 1 });
    const reply = (provider: string) => manager.appendMessage({ role: "assistant", provider, model: "shared", content: [], timestamp: 2 } as never);
    manager.appendModelChange("default", "shared");
    assert.equal(lastSentModel(manager), undefined, "an empty chat still uses new-chat settings");
    send();
    const legacy = reply("legacy");
    manager.appendModelChange("other", "shared");
    assert.deepEqual(lastSentModel(manager), { provider: "legacy", modelId: "shared" });
    send(); // Interrupted before the first assistant token, with no send marker in old files.
    assert.deepEqual(lastSentModel(manager), { provider: "other", modelId: "shared" });
    const selected = { provider: "account", modelId: "router" };
    manager.appendCustomEntry(sentModelEntryType, selected);
    send();
    reply("physical");
    assert.deepEqual(lastSentModel(manager), selected);
    manager.branch(legacy);
    assert.deepEqual(lastSentModel(manager), { provider: "legacy", modelId: "shared" });
  });

  it("bounds idle sessions while retaining the selection, visible panels and background work", { timeout: 15000 }, async t => {
    const root = await mkdtemp(join(tmpdir(), "vela-session-cache-"));
    const running = new Set<string>();
    let shellChanged: (id: string) => void = () => {};
    const runtime = new AgentRuntime({
      cwd: root, agentDir: root, modelDirectory: { configDir: root, refreshCatalogOnStart: false },
      backgroundShells: {
        subscribe: () => () => {}, killConversation: () => {},
        subscribeChanges(listener) { shellChanged = listener; return () => {}; },
        list: id => running.has(id) ? [{ id: "shell", command: "build", status: "running", exitCode: null, startedAt: 1, endedAt: null }] : [],
      },
    });
    t.after(async () => { await runtime.dispose(); await rm(root, { recursive: true, force: true }); });
    const entries = (runtime as unknown as { conversations: Map<string, {
      session: object | null; sessionManager: SessionManager | null; promptAssembly?: object;
    }> }).conversations;
    const create = async () => (await runtime.createConversation(root)).id!;
    const panel = await create(), background = await create(), first = await create();
    await runtime.addModel({ providerId: "cache-fixture", providerName: "Fixture", modelId: "chat-model", modelName: "Chat model",
      api: "openai-completions", baseUrl: "http://127.0.0.1:1/v1", apiKey: "fixture", reasoning: true, contextWindow: 32768, maxTokens: 4096 });
    await runtime.selectModel("cache-fixture", "chat-model", first);
    await runtime.setThinkingLevel("high", first);
    const owner = {};
    await runtime.setPanelConversations(owner, [panel]);
    running.add(background);
    entries.get(first)!.sessionManager!.appendMessage({ role: "user", content: "saved original", timestamp: 1 });
    await runtime.setMode(first, "plan");
    const saved = runtime.getMessages(first);
    const waitForUnload = (id: string) => new Promise<void>(resolve => {
      const stop = runtime.subscribe(event => {
        if (event.type !== "session_history" || event.conversationId !== id || event.messages !== null) return;
        stop();
        resolve();
      });
    });
    const evicted = waitForUnload(first);
    const recent = [];
    for (let i = 0; i < 4; i++) recent.push(await create());
    await evicted;
    assert.equal(entries.get(first)?.session, null);
    assert.equal(entries.get(first)?.sessionManager, null);
    assert.equal(entries.get(first)?.promptAssembly, undefined);
    assert.ok(entries.get(panel)?.session);
    assert.ok(entries.get(background)?.session);
    assert.ok(recent.every(id => entries.get(id)?.session));
    assert.deepEqual(runtime.getMessages(first).map(m => m.entryId), saved.map(m => m.entryId));
    assert.equal(entries.get(first)?.sessionManager, null, "reading history must not pin the SDK manager");

    // Revisiting a warm chat changes eviction order. The oldest untouched chat goes next.
    await runtime.switchConversation(recent[0]!);
    const nextEvicted = waitForUnload(recent[1]!);
    const state = await runtime.switchConversation(first);
    await nextEvicted;
    assert.equal(state.id, first);
    assert.equal(state.mode, "plan");
    assert.equal(state.modelId, "chat-model");
    assert.equal(state.thinkingLevel, "high");
    assert.equal(runtime.getMessages(first)[0]?.text, "saved original");
    assert.ok(entries.get(recent[0]!)?.session);
    const closedPanel = waitForUnload(panel);
    await runtime.setPanelConversations(owner, []);
    await closedPanel;
    const finishedShell = waitForUnload(background);
    running.delete(background);
    shellChanged(background);
    await finishedShell;
    assert.equal([...entries.values()].filter(entry => entry.session).length, 4);
    await runtime.setPanelConversations(owner, [panel]);
    assert.ok(entries.get(panel)?.session);
    assert.equal(runtime.activeConversationId, first);
  });

  it("uses the configured new-chat fallback when a historical model is unavailable", async t => {
    const { root } = await fixture(t);
    const options = { cwd: root, agentDir: root, modelDirectory: { configDir: root, refreshCatalogOnStart: false } };
    const runtime = new AgentRuntime(options);
    t.after(() => runtime.dispose());
    const model = { providerName: "Fixture", modelName: "Shared", modelId: "shared", api: "openai-completions" as const,
      baseUrl: "http://127.0.0.1:1/v1", apiKey: "fixture", reasoning: false, contextWindow: null, maxTokens: null };
    await runtime.registerModel({ ...model, providerId: "test-default" });
    await runtime.registerModel({ ...model, providerId: "test-last" });
    await runtime.saveAgentSettings({ ...await runtime.getAgentSettings(), provider: "test-default", modelId: "shared", newConversationSelection: "lastUsed" });
    const id = (await runtime.createConversation(root)).id!;
    const manager = (runtime as unknown as { conversations: Map<string, { sessionManager: SessionManager }> }).conversations.get(id)!.sessionManager;
    manager.appendMessage({ role: "user", content: "hello", timestamp: 1 });
    manager.appendMessage({ role: "assistant", provider: "removed-account", model: "shared", content: [], timestamp: 2 } as never);
    await runtime.selectModel("test-last", "shared", id);
    await runtime.dispose();
    const restored = new AgentRuntime(options);
    t.after(() => restored.dispose());
    const chat = await restored.switchConversation(id);
    assert.equal(chat.modelReady, true);
    assert.equal(chat.modelProvider, "test-last");
  });

  it("keeps workspace association distinct for the same cwd through updates, switching and restart", async t => {
    const { root, file } = await fixture(t);
    const notifications: Array<[string, boolean]> = [];
    const runtime = new AgentRuntime({ cwd: root, agentDir: root, onActiveCwd: (cwd, assigned) => notifications.push([cwd, assigned]) });
    t.after(() => runtime.dispose());
    await runtime.createConversation(root, { hasWorkspace: false });
    const standaloneId = runtime.activeConversationId!;
    runtime.addUsage(standaloneId, 1, 0);
    await runtime.createConversation(root, { hasWorkspace: true });
    const selectedId = runtime.activeConversationId!;
    runtime.addUsage(selectedId, 1, 0);
    await runtime.renameConversation(selectedId, "Hello");
    assert.equal(runtime.listConversations().find(chat => chat.id === selectedId)?.hasWorkspace, true);
    assert.equal(runtime.listConversations().find(chat => chat.id === standaloneId)?.hasWorkspace, false);
    await runtime.switchWorkspace(root, false);
    assert.equal(runtime.activeConversationId, standaloneId);
    assert.deepEqual(notifications.at(-1), [root, false]);
    await runtime.switchWorkspace(root, true);
    assert.equal(runtime.activeConversationId, selectedId);
    assert.deepEqual(notifications.at(-1), [root, true]);
    await runtime.dispose();
    const disk = JSON.parse(await readFile(file, "utf8")).conversations as StoredConversation[];
    assert.equal(disk.find(chat => chat.id === standaloneId)?.hasWorkspace, false);
    assert.equal(disk.find(chat => chat.id === selectedId)?.hasWorkspace, true);
    const restored = new AgentRuntime({ cwd: root, agentDir: root, isWorkspaceCwd: () => false });
    t.after(() => restored.dispose());
    await restored.switchWorkspace(root, true);
    assert.equal(restored.activeConversationId, selectedId);
    assert.equal(restored.listConversations().find(chat => chat.id === selectedId)?.hasWorkspace, true);
    await restored.switchWorkspace(root, false);
    assert.equal(restored.activeConversationId, standaloneId);
    assert.equal(restored.listConversations().find(chat => chat.id === standaloneId)?.hasWorkspace, false);
  });

  it("keeps a conversation bound to its worktree through listing, notifications and restart", async t => {
    const { root, file } = await fixture(t);
    const worktreeDir = join(root, "worktrees", "app-abc123");
    await mkdir(worktreeDir, { recursive: true });
    const binding = { repository: root, baseSha: "a".repeat(40), branch: null };
    const notifications: Array<[string, boolean, string | null | undefined]> = [];
    const runtime = new AgentRuntime({ cwd: root, agentDir: root, onActiveCwd: (cwd, assigned, repository) => notifications.push([cwd, assigned, repository]) });
    t.after(() => runtime.dispose());
    await runtime.createConversation(root);
    const localId = runtime.activeConversationId!;
    runtime.addUsage(localId, 1, 0);
    await runtime.createConversation(worktreeDir, { worktree: binding });
    const boundId = runtime.activeConversationId!;
    runtime.addUsage(boundId, 1, 0);

    const summary = runtime.listConversations().find(chat => chat.id === boundId)!;
    assert.deepEqual(summary.worktree, binding);
    assert.equal(summary.cwd, worktreeDir);
    assert.equal(runtime.listConversations().find(chat => chat.id === localId)?.worktree, undefined);
    // 宿主据此把工作区身份留在仓库上,而 cwd 是 worktree。
    assert.deepEqual(notifications.at(-1), [worktreeDir, true, root]);

    // 回到仓库的工作区时选中的是本地对话,不会误入某个 worktree 对话。
    await runtime.switchWorkspace(root, true);
    assert.equal(runtime.activeConversationId, localId);
    assert.deepEqual(notifications.at(-1), [root, true, null]);
    await runtime.switchConversation(boundId);
    assert.deepEqual(notifications.at(-1), [worktreeDir, true, root]);
    await runtime.dispose();

    const disk = JSON.parse(await readFile(file, "utf8")).conversations as StoredConversation[];
    assert.deepEqual(disk.find(chat => chat.id === boundId)?.worktree, binding);
    assert.equal(disk.find(chat => chat.id === localId)?.worktree, undefined);
    const restored = new AgentRuntime({ cwd: root, agentDir: root });
    t.after(() => restored.dispose());
    await restored.listConversations();
    await restored.switchWorkspace(worktreeDir, true);
    assert.equal(restored.activeConversationId, boundId);
    assert.deepEqual(restored.listConversations().find(chat => chat.id === boundId)?.worktree, binding);
  });

  it("inherits unassigned workspace association when branching a conversation", async t => {
    const { root } = await fixture(t);
    const runtime = new AgentRuntime({ cwd: root, agentDir: root });
    t.after(() => runtime.dispose());
    await runtime.createConversation(root, { hasWorkspace: false });
    const sourceId = runtime.activeConversationId!;
    const manager = (runtime as unknown as { conversations: Map<string, { sessionManager: SessionManager }> }).conversations.get(sourceId)!.sessionManager;
    manager.appendMessage({ role: "user", content: "hello", timestamp: Date.now() });
    manager.appendMessage({ role: "assistant", content: [{ type: "text", text: "Hello" }], timestamp: Date.now(), stopReason: "stop" } as never);
    runtime.addUsage(sourceId, 1, 0);
    await runtime.branchConversation(sourceId, 0);
    assert.notEqual(runtime.activeConversationId, sourceId);
    assert.equal(runtime.listConversations().find(chat => chat.id === runtime.activeConversationId)?.hasWorkspace, false);
  });

  it("migrates legacy workspace association once and preserves explicit saved values", async t => {
    const { root, file } = await fixture(t);
    const standalone = join(root, "Contents");
    await mkdir(standalone);
    const runtime = new AgentRuntime({ cwd: root, agentDir: root });
    t.after(() => runtime.dispose());
    await runtime.createConversation(root);
    const selectedId = runtime.activeConversationId!;
    await runtime.createConversation(standalone, { hasWorkspace: false });
    const standaloneId = runtime.activeConversationId!;
    await runtime.createConversation(root, { hasWorkspace: false });
    const explicitId = runtime.activeConversationId!;
    await runtime.dispose();
    const payload = JSON.parse(await readFile(file, "utf8"));
    for (const chat of payload.conversations) if (chat.id !== explicitId) delete chat.hasWorkspace;
    await writeFile(file, JSON.stringify(payload));
    const restored = new AgentRuntime({ cwd: root, agentDir: root, isWorkspaceCwd: cwd => cwd === root });
    t.after(() => restored.dispose());
    await restored.switchConversation(selectedId);
    assert.equal(restored.listConversations().find(chat => chat.id === selectedId)?.hasWorkspace, true);
    assert.equal(restored.listConversations().find(chat => chat.id === standaloneId)?.hasWorkspace, false);
    assert.equal(restored.listConversations().find(chat => chat.id === explicitId)?.hasWorkspace, false);
    const disk = JSON.parse(await readFile(file, "utf8")).conversations as StoredConversation[];
    assert.equal(disk.find(chat => chat.id === selectedId)?.hasWorkspace, true);
    assert.equal(disk.find(chat => chat.id === standaloneId)?.hasWorkspace, false);
    assert.equal(disk.find(chat => chat.id === explicitId)?.hasWorkspace, false);
  });

  it("preserves the independent subagent switch through clone, save, import and legacy migration", async t => {
    const { root, file } = await fixture(t);
    const store = new ConversationStore(file);
    const budget = { ...defaultTaskBudgetSettings, subagentsEnabled: false, maxSubagents: 6, allowNestedSubagents: false };
    const source = { ...stored(), taskBudget: budget };
    store.put(structuredClone(source));
    store.flushSync();
    const restored = new ConversationStore(file);
    await restored.load();
    assert.deepEqual(restored.get(source.id)?.taskBudget, budget);
    restored.update(source.id, { title: "改名不影响开关" });
    restored.flushSync();
    assert.deepEqual(JSON.parse(await readFile(file, "utf8")).conversations[0].taskBudget, budget);

    const imported = new ConversationStore(join(root, "imported.json"));
    assert.equal(imported.importMissing([structuredClone(source)]), 1);
    assert.deepEqual(imported.get(source.id)?.taskBudget, budget);
    const { subagentsEnabled: _unused, ...legacyBudget } = budget;
    await writeFile(file, JSON.stringify({ version: 2, conversations: [{ ...source, taskBudget: legacyBudget }] }));
    const migrated = new ConversationStore(file);
    await migrated.load();
    assert.deepEqual(migrated.get(source.id)?.taskBudget, { ...budget, subagentsEnabled: true });
  });

  it("finishes a debounced write before shutdown can skip it", async t => {
    const { file } = await fixture(t);
    const store = new ConversationStore(file);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    store.put(stored());
    t.mock.timers.tick(400);
    assert.equal(JSON.parse(readFileSync(file, "utf8")).conversations[0].id, "chat-a");
    store.update("chat-a", { archivedAt: 100 });
    store.flushSync();
    assert.equal(JSON.parse(readFileSync(file, "utf8")).conversations[0].archivedAt, 100);
  });

  it("retries a failed save at shutdown without needing another change", async t => {
    const { file } = await fixture(t);
    const store = new ConversationStore(file);
    await mkdir(file);
    const errors: LogEntry[] = [];
    setLogSinks([]);
    setLogSinks([{ write: entry => { if (entry.level === "error") errors.push(entry); } }]);
    t.after(() => setLogSinks([]));
    store.put(stored());
    store.flushSync();
    assert.equal(errors.length, 1);
    await rm(file, { recursive: true });
    store.flushSync();
    assert.equal(JSON.parse(await readFile(file, "utf8")).conversations[0].id, "chat-a");
  });

  it("does not let a stale instance undo another instance's archive or remove its new chats", async t => {
    const { file } = await fixture(t);
    const first = new ConversationStore(file);
    first.put(stored()); first.flushSync();
    const second = new ConversationStore(file);
    await second.load();
    first.update("chat-a", { archivedAt: 100 }); first.flushSync();
    first.put(stored("chat-b")); first.flushSync();
    second.update("chat-a", { title: "新标题" }); second.flushSync();
    second.update("chat-a", { messageCount: 2 }); second.flushSync();
    const restored = new ConversationStore(file);
    await restored.load();
    assert.equal(restored.get("chat-a")?.archivedAt, 100);
    assert.equal(restored.get("chat-a")?.title, "新标题");
    assert.equal(restored.get("chat-a")?.messageCount, 2);
    assert.ok(restored.get("chat-b"));
  });

  it("preserves a corrupt index instead of overwriting it with defaults", async t => {
    const { file } = await fixture(t);
    await writeFile(file, "damaged index");
    const store = new ConversationStore(file);
    await store.load();
    t.mock.method(console, "error", () => {});
    store.put(stored()); store.flushSync();
    assert.equal(await readFile(file, "utf8"), "damaged index");
  });

  it("does not apply restart normalization to an active goal during a later save", async t => {
    const { file } = await fixture(t);
    const store = new ConversationStore(file);
    store.put(stored()); store.flushSync();
    const payload = JSON.parse(await readFile(file, "utf8"));
    payload.conversations[0].goal = { id: "goal-a", status: "active" };
    await writeFile(file, JSON.stringify(payload));
    store.update("chat-a", { title: "更新标题" }); store.flushSync();
    assert.equal(JSON.parse(await readFile(file, "utf8")).conversations[0].goal.status, "active");
  });

  it("archives and unarchives on disk before returning, without relying on dispose", async t => {
    const { root, file } = await fixture(t);
    const cwd = join(root, "workspace"); await mkdir(cwd);
    const runtime = new AgentRuntime({ cwd, agentDir: root });
    t.after(() => runtime.dispose());
    await runtime.createConversation(cwd);
    const id = runtime.activeConversationId!;
    await runtime.archiveConversation(id);
    const archived = JSON.parse(await readFile(file, "utf8")).conversations.find((entry: StoredConversation) => entry.id === id);
    assert.ok(archived.archivedAt > 0);
    const restored = new AgentRuntime({ cwd, agentDir: root });
    t.after(() => restored.dispose());
    await restored.createConversation(cwd);
    assert.equal(restored.listConversations().find(entry => entry.id === id)?.archivedAt, archived.archivedAt);
    await restored.unarchiveConversation(id);
    assert.equal(JSON.parse(await readFile(file, "utf8")).conversations.find((entry: StoredConversation) => entry.id === id).archivedAt, null);
  });
});

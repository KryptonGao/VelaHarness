import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { compact, createAgentSession, DefaultResourceLoader, ModelRuntime, prepareCompaction, SessionManager, SettingsManager,
  type AgentSession, type AgentSessionEvent, type CompactionCommitContext, type CompactionPreparation, type CompactionResult, type ExtensionFactory,
} from "@earendil-works/pi-coding-agent";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import { createAssistantMessageEventStream, getCurrentSystemMessage, getCurrentTools, getSystemMessageText, type AssistantMessage, type Context, type ToolCall } from "@earendil-works/pi-ai";
import type { SystemPromptProfile } from "@vela/shared";
import { AgentRuntime, type RuntimeEvent } from "../src/runtime.ts";
import { TraceRecorder } from "../src/trace.ts";
import { ModelDirectory } from "../src/model-directory.ts";
import type { AgentSessionRequest } from "../src/agent-control.ts";
import { SandboxPermissionManager } from "../../workspace/src/sandbox-permission-manager.ts";
import { createSandboxedToolDefinitions } from "../../workspace/src/sandbox-tools.ts";

async function fixture(t: TestContext, systemPromptProfile?: SystemPromptProfile) {
  const root = await mkdtemp(join(tmpdir(), "vela-pi-sdk-"));
  const cwd = join(root, "workspace");
  const agentDir = join(root, "agent");
  await mkdir(cwd);
  await mkdir(join(agentDir, "extensions"), { recursive: true });
  await writeFile(join(agentDir, "extensions", "input.js"), `export default pi => {
    pi.on("input", event => {
      if (event.text === "consume") return { action: "handled" };
      if (event.text === "transform") return { action: "transform", text: "transformed input" };
      return { action: "continue" };
    });
  };`);
  const permission = new SandboxPermissionManager(join(root, "permissions.json"));
  await permission.setMode("ask");
  const runtime = new AgentRuntime({ cwd, agentDir, systemPromptProfile,
    toolFactory: cwd => createSandboxedToolDefinitions({ cwd, workspace: cwd, permission }) });
  const approvalIds: string[] = [];
  permission.subscribe(event => { if (event.type === "request") approvalIds.push(event.request.id); });
  t.after(async () => { for (const id of approvalIds) permission.reply(id, false); runtime.dispose(); await rm(root, { recursive: true, force: true }); });
  await runtime.createConversation(cwd);
  const id = runtime.activeConversationId!;
  // Prevent the independent title service from making a provider request.
  await runtime.renameConversation(id, "SDK compatibility");
  await runtime.addModel({ providerId: "compat-local", providerName: "Compatibility fixture", modelId: "compat-model",
    modelName: "Compatibility fixture", api: "openai-completions", baseUrl: "http://127.0.0.1:1/v1",
    apiKey: "synthetic-test-key", reasoning: false, contextWindow: 32768, maxTokens: 4096 });
  const internals = runtime as unknown as {
    conversations: Map<string, { session: AgentSession }>;
    trace(id: string): TraceRecorder;
    createChildSession(entry: unknown, input: AgentSessionRequest): Promise<AgentSession>;
  };
  const session = internals.conversations.get(id)!.session;
  assert.ok(session.extensionRunner.hasHandlers("input"), "fixture input extension must be loaded");
  const events: RuntimeEvent[] = [];
  // The runtime itself counts real tool executions; hosts no longer do.
  runtime.subscribe(event => { events.push(event); });
  const requests: Context[] = [];
  function script(replies: Array<string | ToolCall[]>, target = session) {
    let invocation = 0;
    const stream: StreamFn = (model, context) => {
      requests.push(structuredClone(context));
      const reply = replies[invocation++];
      assert.ok(reply !== undefined, "unexpected extra model request");
      const message: AssistantMessage = { role: "assistant", api: model.api, provider: model.provider, model: model.id,
        content: typeof reply === "string" ? [{ type: "text", text: reply }] : reply,
        stopReason: typeof reply === "string" ? "stop" : "toolUse", timestamp: Date.now(),
        usage: { input: 100, output: 10, cacheRead: 20, cacheWrite: 0, totalTokens: 130,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      const output = createAssistantMessageEventStream();
      output.push({ type: "start", partial: message });
      if (typeof reply === "string") output.push({ type: "text_delta", contentIndex: 0, delta: reply, partial: message });
      else reply.forEach((toolCall, contentIndex) => output.push({ type: "toolcall_end", contentIndex, toolCall, partial: message }));
      output.push({ type: "done", reason: message.stopReason === "stop" ? "stop" : "toolUse", message });
      return output;
    };
    target.agent.streamFunction = target === session ? internals.trace(id).wrapStream(stream) : stream;
  }
  const child = (input: AgentSessionRequest) => internals.createChildSession(internals.conversations.get(id), input);
  return { runtime, id, session, events, requests, permission, script, child, root, cwd, agentDir };
}

const call = (id: string, name: string, args: Record<string, unknown>): ToolCall => ({ type: "toolCall", id, name, arguments: args });
const userTexts = (context: Context) => context.messages.filter(message => message.role === "user")
  .map(message => typeof message.content === "string" ? message.content : message.content.filter(part => part.type === "text").map(part => part.text).join(""));

async function compactionFixture(context: TestContext, factories: ExtensionFactory[]) {
  const root = await mkdtemp(join(tmpdir(), "vela-pi-compact-"));
  const cwd = join(root, "workspace");
  const agentDir = join(root, "agent");
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(cwd);
  await mkdir(agentDir);
  const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false, reserveTokens: 512, keepRecentTokens: 50 } });
  const resourceLoader = new DefaultResourceLoader({ cwd, agentDir, settingsManager, noExtensions: true,
    noContextFiles: true, noSkills: true, noPromptTemplates: true, noThemes: true,
    extensionFactories: factories.map((factory, index) => ({ name: `compaction-${index}`, factory })) });
  await resourceLoader.reload();
  const modelRuntime = await ModelRuntime.create({ authPath: join(agentDir, "auth.json"), modelsPath: null,
    allowModelNetwork: false, refreshOnCreate: false });
  modelRuntime.registerProvider("compact-fixture", { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions",
    apiKey: "synthetic-test-key", models: [{ id: "test", name: "Compaction test", reasoning: false, input: ["text"],
      contextWindow: 8192, maxTokens: 1024, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
  const model = modelRuntime.getModel("compact-fixture", "test")!;
  const usage = { input: 100, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 105,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  const answer = (text: string, input = 100): AssistantMessage => ({ role: "assistant", api: model.api, provider: model.provider,
    model: model.id, content: [{ type: "text", text }], stopReason: "stop", timestamp: Date.now(),
    usage: { ...usage, input, totalTokens: input + usage.output } });
  const manager = SessionManager.inMemory(cwd);
  const firstUser = manager.appendMessage({ role: "user", content: "original history", timestamp: Date.now() });
  manager.appendMessage(answer("earlier response"));
  manager.appendMessage({ role: "user", content: "recent history ".repeat(30), timestamp: Date.now() });
  manager.appendMessage(answer("recent response"));
  const { session } = await createAgentSession({ cwd, agentDir, model, modelRuntime, resourceLoader, settingsManager,
    sessionManager: manager, noTools: "all" });
  context.after(() => session.dispose());
  const events: AgentSessionEvent[] = [];
  session.subscribe(event => events.push(event));
  const requests: Context[] = [];
  function script(...replies: AssistantMessage[]) {
    session.agent.streamFunction = (_model, request) => {
      requests.push(structuredClone(request));
      const message = replies.shift();
      assert.ok(message, "unexpected extra model request");
      const stream = createAssistantMessageEventStream();
      stream.push({ type: "start", partial: message });
      stream.push({ type: "done", reason: "stop", message });
      return stream;
    };
  }
  const preparation: CompactionPreparation | undefined = prepareCompaction(manager.getBranch(), settingsManager.getCompactionSettings(model));
  assert.ok(preparation);
  return { session, manager, firstUser, answer, preparation, events, requests, script };
}

describe("Pi compaction commit compatibility", () => {
  for (const changed of [false, true]) {
    it(changed ? "guards final turn_end drafts and preserves unrelated entries on rejection" : "appends approved turn_end compaction and refreshes before emitting", async context => {
      const fixture = await compactionFixture(context, [
        pi => { pi.on("turn_end", event => ({ entries: [...event.entries,
          { type: "compaction", summary: "original summary", firstKeptEntryId: event.messageEntryId }] })); },
        pi => { pi.on("turn_end", async event => {
          await Promise.resolve();
          const drafts = event.entries.map(draft => changed && draft.type === "compaction" ? { ...draft, summary: "modified summary" } : draft);
          return { entries: [...drafts, { type: "custom", customType: "unrelated" }] };
        }); },
      ]);
      const seen: Array<{ summary: string; context: CompactionCommitContext }> = [];
      let deferred = false;
      fixture.session.setCompactionCommitGuard((draft, commit) => {
        seen.push({ summary: draft.summary, context: commit });
        queueMicrotask(() => { deferred = true; });
        return draft.summary === "original summary";
      });
      const refreshed: boolean[] = [];
      fixture.session.subscribe(event => {
        if (event.type === "entry_appended" && event.entry.type === "compaction") {
          refreshed.push(!deferred && fixture.session.messages.some(message => message.role === "compactionSummary" && message.summary === "original summary"));
        }
      });
      fixture.script(fixture.answer("finished"));
      await fixture.session.prompt("try the turn boundary");
      assert.equal(seen.length, 1);
      assert.equal(seen[0]?.summary, changed ? "modified summary" : "original summary");
      assert.equal(seen[0]?.context.source, "turn_end");
      assert.deepEqual(seen[0]?.context.drafts.map(draft => draft.type), ["compaction", "custom"]);
      const appended = fixture.events.flatMap(event => event.type === "entry_appended" ? [event.entry] : []);
      const boundaryEntries = fixture.manager.getBranch().filter(entry => entry.type === "compaction" || entry.type === "custom");
      assert.deepEqual(boundaryEntries.map(entry => entry.type), changed ? ["custom"] : ["compaction", "custom"]);
      assert.deepEqual(appended.filter(entry => entry.type === "compaction" || entry.type === "custom"), boundaryEntries);
      assert.deepEqual(refreshed, changed ? [] : [true]);
      assert.ok(!fixture.events.some(event => event.type === "compaction_start" || event.type === "compaction_end"));
    });
  }

  for (const reason of ["manual", "threshold"] as const) {
    it(`guards the final ${reason} extension result and falls back using current history`, async context => {
      let editHistory!: () => void;
      const fixture = await compactionFixture(context, [
        pi => { pi.on("session_before_compact", ({ preparation }) => ({ compaction: {
          summary: "stale summary", firstKeptEntryId: preparation.firstKeptEntryId, tokensBefore: preparation.tokensBefore,
        } })); },
        pi => { pi.on("session_before_compact", async () => { await Promise.resolve(); editHistory(); }); },
      ]);
      let editedEntry: string | undefined;
      editHistory = () => { editedEntry = fixture.manager.appendContextEdit(fixture.firstUser, { content: "edited history" }); };
      const guarded: Array<{ source: string; reason?: string; summary: string; leaf: string | null }> = [];
      fixture.session.setCompactionCommitGuard((draft, commit) => {
        guarded.push({ source: commit.source, reason: commit.source === "session_before_compact" ? commit.reason : undefined,
          summary: draft.summary, leaf: fixture.manager.getLeafId() });
        return fixture.manager.getLeafId() !== editedEntry;
      });
      if (reason === "manual") {
        fixture.script(fixture.answer("fresh summary"));
        await fixture.session.compact();
      } else {
        fixture.session.setAutoCompactionEnabled(true);
        fixture.script(fixture.answer("threshold response", 8000), fixture.answer("fresh summary"));
        await fixture.session.prompt("trigger threshold compaction");
      }
      assert.ok(editedEntry);
      assert.deepEqual(guarded, [{ source: "session_before_compact", reason, summary: "stale summary", leaf: editedEntry }]);
      assert.match(userTexts(fixture.requests.at(-1)!).join("\n"), /edited history/);
      assert.doesNotMatch(userTexts(fixture.requests.at(-1)!).join("\n"), /original history/);
      const compactions = fixture.manager.getBranch().filter(entry => entry.type === "compaction");
      assert.deepEqual(compactions.map(entry => [entry.summary, entry.fromHook]), [["fresh summary", false]]);
      assert.deepEqual(fixture.events.flatMap(event => event.type === "entry_appended" && event.entry.type === "compaction" ? [event.entry] : []), compactions);
    });
  }

  for (const source of ["turn_end", "manual", "threshold"] as const) {
    for (const approved of [true, false]) {
      it(`${source} ${approved ? "carries" : "does not carry"} file-operation details into the next Pi preparation`, async context => {
        const result = { summary: "file operations", details: { readFiles: ["read.txt"], modifiedFiles: ["edited.txt"] }, preservePiDetails: true as const };
        const reportedTokensBefore = 7;
        let fromExtension: boolean | undefined;
        const fixture = await compactionFixture(context, [pi => {
          if (source === "turn_end") {
            pi.on("turn_end", event => ({ entries: [...event.entries,
              { ...result, type: "compaction", firstKeptEntryId: event.messageEntryId }] }));
          } else {
            pi.on("session_before_compact", ({ preparation }) => ({ compaction: {
              ...result, firstKeptEntryId: preparation.firstKeptEntryId, tokensBefore: reportedTokensBefore,
            } }));
            pi.on("session_compact", event => { fromExtension = event.fromExtension; });
          }
        }]);
        if (approved) fixture.session.setCompactionCommitGuard(draft => draft.preservePiDetails === true);
        if (source === "manual") {
          await fixture.session.compact();
        } else {
          if (source === "threshold") fixture.session.setAutoCompactionEnabled(true);
          fixture.script(fixture.answer("finished", source === "threshold" ? 8000 : 100));
          await fixture.session.prompt("trigger compaction");
        }
        const saved = fixture.manager.getBranch().find(entry => entry.type === "compaction");
        assert.ok(saved);
        assert.equal(saved.fromHook, !approved);
        assert.equal(fromExtension, source === "turn_end" ? undefined : true);
        if (!approved && source !== "turn_end") assert.equal(saved.tokensBefore, reportedTokensBefore);
        for (const message of ["first later turn", "second later turn"]) {
          fixture.manager.appendMessage({ role: "user", content: `${message} `.repeat(30), timestamp: Date.now() });
          fixture.manager.appendMessage(fixture.answer("later response"));
        }
        const next = prepareCompaction(fixture.manager.getBranch(), fixture.session.settingsManager.getCompactionSettings(fixture.session.model));
        assert.ok(next);
        assert.deepEqual([...next.fileOps.read], approved ? result.details.readFiles : []);
        assert.deepEqual([...next.fileOps.edited], approved ? result.details.modifiedFiles : []);
      });
    }
  }

  it("keeps cumulative Pi file lists across two reused summaries and a built-in compaction", async context => {
    let candidate: (CompactionResult & { preservePiDetails: true }) | undefined;
    const fixture = await compactionFixture(context, [pi => {
      pi.on("session_before_compact", () => candidate ? { compaction: candidate } : undefined);
    }]);
    fixture.session.setCompactionCommitGuard(draft => draft.preservePiDetails === true);
    const model = fixture.session.model!;
    const settings = fixture.session.settingsManager.getCompactionSettings(model);
    const expected = { readFiles: [] as string[], modifiedFiles: [] as string[] };
    for (const round of [1, 2, 3]) {
      const readPath = `read-${round}.txt`;
      const editPath = `edit-${round}.txt`;
      const calls = [call(`read-${round}`, "read", { path: readPath }), call(`edit-${round}`, "edit", { path: editPath })];
      fixture.manager.appendMessage({ role: "user", content: "Inspect and edit files", timestamp: Date.now() });
      fixture.manager.appendMessage({ ...fixture.answer(""), content: calls, stopReason: "toolUse" });
      for (const tool of calls) fixture.manager.appendMessage({ role: "toolResult", toolCallId: tool.id, toolName: tool.name,
        content: [{ type: "text", text: "done" }], isError: false, timestamp: Date.now() });
      fixture.manager.appendMessage(fixture.answer("File work complete"));
      fixture.manager.appendMessage({ role: "user", content: "retained conversation ".repeat(30), timestamp: Date.now() });
      fixture.manager.appendMessage(fixture.answer("Recent response"));

      fixture.script(fixture.answer(`summary ${round}`));
      if (round < 3) {
        const preparation = prepareCompaction(fixture.manager.getBranch(), settings);
        assert.ok(preparation);
        const result = await compact(preparation, model, undefined, undefined, undefined, undefined, undefined, fixture.session.agent.streamFunction);
        candidate = { ...result, preservePiDetails: true };
      } else {
        candidate = undefined;
      }
      expected.readFiles.push(readPath);
      expected.modifiedFiles.push(editPath);
      assert.deepEqual((await fixture.session.compact()).details, expected);
      const entry = fixture.manager.getBranch().at(-1);
      assert.ok(entry?.type === "compaction");
      assert.equal(entry.fromHook, false);
      assert.deepEqual(entry.details, expected);
    }
  });

  for (const reason of ["manual", "threshold"] as const) {
    it(`uses the live projected tokensBefore for approved native ${reason} compaction`, async context => {
      let launchTokensBefore: number;
      let eventTokensBefore: number | undefined;
      let liveTokensBefore: number | undefined;
      let appendTail!: () => void;
      const fixture = await compactionFixture(context, [
        pi => { pi.on("session_before_compact", ({ preparation }) => {
          eventTokensBefore = preparation.tokensBefore;
          return { compaction: { summary: "native summary", firstKeptEntryId: preparation.firstKeptEntryId,
            tokensBefore: launchTokensBefore, preservePiDetails: true } };
        }); },
        pi => { pi.on("session_before_compact", async () => { await Promise.resolve(); appendTail(); }); },
      ]);
      launchTokensBefore = fixture.preparation.tokensBefore;
      appendTail = () => {
        fixture.manager.appendMessage({ role: "user", content: "new tail content ".repeat(12), timestamp: Date.now() });
        liveTokensBefore = prepareCompaction(fixture.manager.getBranch(), fixture.session.settingsManager.getCompactionSettings(fixture.session.model))?.tokensBefore;
      };
      const seen: unknown[] = [];
      fixture.session.setCompactionCommitGuard((draft, commit) => {
        const tokensBefore = "tokensBefore" in draft ? draft.tokensBefore : undefined;
        seen.push(tokensBefore);
        return commit.source === "session_before_compact" && draft.preservePiDetails === true && tokensBefore === launchTokensBefore;
      });
      if (reason === "manual") {
        assert.equal((await fixture.session.compact()).tokensBefore, liveTokensBefore);
      } else {
        fixture.session.setAutoCompactionEnabled(true);
        fixture.script(fixture.answer("threshold response", 8000));
        await fixture.session.prompt("trigger threshold compaction");
      }
      assert.deepEqual(seen, [launchTokensBefore]);
      assert.ok(liveTokensBefore);
      assert.notEqual(liveTokensBefore, launchTokensBefore);
      assert.notEqual(liveTokensBefore, eventTokensBefore);
      const entries = fixture.manager.getBranch().filter(entry => entry.type === "compaction");
      assert.deepEqual(entries.map(entry => entry.tokensBefore), [liveTokensBefore]);
      const completed = fixture.events.filter(event => event.type === "compaction_end");
      assert.deepEqual(completed.map(event => [event.reason, event.result?.tokensBefore]), [[reason, liveTokensBefore]]);
    });
  }

  it("observes the exact accepted foreground entry even if another branch has the same summary", async context => {
    const extensionEntries: string[] = [];
    const fixture = await compactionFixture(context, [pi => {
      pi.on("session_before_compact", ({ preparation }) => ({ compaction: {
        summary: "identical summary", firstKeptEntryId: preparation.firstKeptEntryId, tokensBefore: 7,
      } }));
      pi.on("session_compact", event => { extensionEntries.push(event.compactionEntry.id); });
    }]);
    const previousLeaf = fixture.manager.getLeafId()!;
    const oldEntry = fixture.manager.appendCompaction("identical summary", fixture.preparation.firstKeptEntryId, 100);
    fixture.manager.branch(previousLeaf);
    let afterGuard = false;
    fixture.session.setCompactionCommitGuard(() => {
      queueMicrotask(() => { afterGuard = true; });
      return true;
    });
    const observed: Array<{ entryId: string; afterGuard: boolean; beforeExtension: boolean }> = [];
    fixture.session.subscribe(event => {
      if (event.type === "entry_appended" && event.entry.type === "compaction") {
        observed.push({ entryId: event.entry.id, afterGuard, beforeExtension: extensionEntries.length === 0 });
      }
    });
    assert.equal((await fixture.session.compact()).tokensBefore, 7);
    const newEntry = fixture.manager.getLeafId()!;
    assert.notEqual(newEntry, oldEntry);
    assert.deepEqual(observed, [{ entryId: newEntry, afterGuard: false, beforeExtension: true }]);
    assert.deepEqual(extensionEntries, [newEntry]);
    assert.equal(fixture.requests.length, 0);
  });
});

describe("released Pi SDK compatibility", () => {
  it("preserves real running queues, input dispositions, sandbox denial, Trace and usage", { timeout: 15_000 }, async t => {
    const f = await fixture(t);
    f.script([[call("denied-shell", "bash", { command: "printf should-not-run" })], "steered reply", "follow-up reply"]);
    let approval!: (id: string) => void;
    const requested = new Promise<string>(resolve => { approval = resolve; });
    f.permission.subscribe(event => { if (event.type === "request") approval(event.request.id); });
    const running = f.runtime.prompt(f.id, "start");
    const approvalId = await requested;
    await f.runtime.prompt(f.id, "consume", undefined, "steer");
    await f.runtime.prompt(f.id, "consume", undefined, "queue");
    assert.deepEqual(f.runtime.getSnapshot().pendingInstructions, []);
    await f.runtime.prompt(f.id, "transform", undefined, "steer");
    await f.runtime.prompt(f.id, "after task", undefined, "queue");
    assert.equal(f.runtime.getSnapshot().pendingInstructions.length, 2);
    f.permission.reply(approvalId, false);
    await running;
    assert.equal(f.requests.length, 3);
    assert.ok(userTexts(f.requests[1]!).includes("transformed input"));
    assert.equal(userTexts(f.requests[1]!).includes("after task"), false);
    assert.ok(userTexts(f.requests[2]!).includes("after task"));
    assert.equal(f.events.filter(event => event.type === "user_message").some(event => event.text === "consume"), false);
    assert.equal(f.runtime.getUsage(f.id).messageCount, 3);
    assert.equal(f.runtime.getUsage(f.id).toolCallCount, 1);
    assert.ok((f.runtime.getUsage(f.id).sessionTokens ?? 0) > 0);
    assert.ok(f.runtime.getUsage(f.id).tokens > 0);
    assert.ok(f.events.some(event => event.type === "tool_end" && event.isError));
    const result = f.session.messages.find(message => message.role === "toolResult");
    assert.ok(result?.role === "toolResult" && result.isError);
    assert.match(JSON.stringify(result.content), /用户拒绝/);
    assert.equal((await f.runtime.getTrace(f.id)).requests.length, 3);
    assert.deepEqual(f.runtime.getSnapshot().pendingInstructions, []);
  });

  it("keeps mode loadouts and blocks Plan mutations before sandbox approval", async t => {
    const f = await fixture(t);
    const forbidden = ["codemode", "generate_image"];
    const registry = f.session.getAllTools().map(tool => tool.name);
    assert.ok(forbidden.every(name => !registry.includes(name)));
    assert.ok(!f.session.getActiveToolNames().includes("tool_search"), "MCP discovery stays inactive without enabled servers");
    const work = ["read", "bash", "edit", "write", "spawn_agent", "send_message", "followup_task", "submit_outcome", "ask_user_question", "show_visual"];
    const memory = ["memory_read", "memory_update"];
    function checkLoadout(expected: string[]) {
      // Vela orders the display list. Pi retains active tools in their previous order for prompt caching.
      assert.deepEqual(f.runtime.getSnapshot(f.id).tools, expected);
      assert.deepEqual(f.session.getActiveToolNames().sort(), expected.toSorted());
    }
    checkLoadout([...work, ...memory]);
    await f.runtime.setMode(f.id, "goal");
    checkLoadout([...work.filter(name => name !== "ask_user_question" && name !== "submit_outcome" && name !== "show_visual"), "record_goal_validation", "submit_outcome", "update_goal", "show_visual", ...memory]);
    await f.runtime.setMode(f.id, "plan");
    checkLoadout(["read", "bash", "ask_user_question", "show_visual", "memory_read"]);
    // Even if a tool was activated externally, the final mode guard must reject it.
    f.session.setActiveToolsByName(["read", "bash", "write", "ask_user_question"]);
    let approvals = 0;
    f.permission.subscribe(event => { if (event.type === "request") { approvals++; f.permission.reply(event.request.id, true); } });
    f.script([[call("plan-write", "write", { path: "forbidden.txt", content: "must not exist" }),
      call("plan-shell", "bash", { command: "touch forbidden-shell.txt" })], "Plan complete"]);
    await f.runtime.prompt(f.id, "plan safely");
    assert.equal(approvals, 0);
    assert.ok(f.session.messages.filter(message => message.role === "toolResult").every(message => message.isError));
    await assert.rejects(readFile(join(f.cwd, "forbidden.txt")), { code: "ENOENT" });
    await assert.rejects(readFile(join(f.cwd, "forbidden-shell.txt")), { code: "ENOENT" });
    await f.runtime.setMode(f.id, "agent");
    checkLoadout([...work, ...memory]);
  });

  it("keeps the Codex instructions and declared tools in sync from Run View through Plan approval and Goal completion", async t => {
    const f = await fixture(t, "codex");
    const step = "Review the requested behavior";
    function checkRequest(checklist: "update_plan" | "update_todos" | null) {
      const messages = f.requests.at(-1)!.messages;
      const prompt = getSystemMessageText(getCurrentSystemMessage(messages)!);
      const names = getCurrentTools(messages).map(tool => tool.name);
      assert.match(prompt, /As a coding agent in Vela/);
      for (const tool of ["update_plan", "update_todos"]) {
        assert.equal(names.includes(tool), tool === checklist, tool);
        assert.equal(prompt.includes(tool), tool === checklist, tool);
      }
      return prompt;
    }

    f.runtime.setRunView(true);
    f.script([[call("todo", "update_todos", { todos: [{ step, status: "completed" }] })], "Reviewed."]);
    await f.runtime.prompt(f.id, "Review the requested behavior.");
    assert.match(checkRequest("update_todos"), /2-7 concrete items/);

    await f.runtime.setMode(f.id, "plan");
    f.script(["<proposed_plan>\n# Review\n\nDocument the requested behavior.\n</proposed_plan>"]);
    await f.runtime.prompt(f.id, "Propose a plan.");
    assert.match(checkRequest(null), /<proposed_plan>/);
    assert.doesNotMatch(checkRequest(null), /High-quality plans|no more than 10 lines|Run View/);

    f.script([[call("execute", "update_plan", { plan: [{ step, status: "in_progress" }] })], "Review started."]);
    await f.runtime.executePlan(f.id);
    assert.match(checkRequest("update_plan"), /before your first change/);
    assert.equal(f.runtime.getSnapshot(f.id).executionPlan?.items[0]?.status, "in_progress");

    await f.runtime.setMode(f.id, "goal");
    f.script([
      [call("finish-step", "update_plan", { plan: [{ step, status: "completed" }] })],
      [call("validate", "record_goal_validation", { risk: "low", checks: [], knownIssues: [],
        skipped: ["diff", "test", "build", "typecheck", "regression"].map(category => ({ category, reason: "Text-only review with no file changes." })) })],
      [call("finish-goal", "update_goal", { status: "complete" })],
      "Reviewed.",
    ]);
    await f.runtime.prompt(f.id, "Finish the approved review.");
    assert.match(checkRequest("update_plan"), /must call record_goal_validation/);
    const snapshot = f.runtime.getSnapshot(f.id);
    assert.equal(snapshot.executionPlan?.items[0]?.status, "completed");
    assert.equal(snapshot.goal?.status, "complete");

    f.runtime.setRunView(false);
    await f.runtime.setMode(f.id, "agent");
    f.script(["Done."]);
    await f.runtime.prompt(f.id, "Summarize.");
    assert.doesNotMatch(checkRequest("update_plan"), /Run View/);
  });

  it("preserves approval and error results for a real bash command with a nonzero exit", async t => {
    const f = await fixture(t);
    let approvals = 0;
    f.permission.subscribe(event => { if (event.type === "request") { approvals++; f.permission.reply(event.request.id, true); } });
    f.script([[call("failed-shell", "bash", { command: "printf failure-output; exit 7" })], "failure reported"]);
    await f.runtime.prompt(f.id, "run failing command");
    assert.equal(approvals, 1);
    const ended = f.events.find(event => event.type === "tool_end");
    assert.ok(ended?.type === "tool_end" && ended.isError);
    assert.match(ended.activity.body ?? "", /failure-output/);
    const result = f.session.messages.find(message => message.role === "toolResult");
    assert.ok(result?.role === "toolResult" && result.isError);
    assert.match(JSON.stringify(result.content), /code 7/);
    assert.equal(f.runtime.getUsage(f.id).toolCallCount, 1);
  });

  it("keeps a real explore session read-only and restores its independent history", async t => {
    const f = await fixture(t);
    const input: AgentSessionRequest = { agentId: "explore-fixture", parentId: f.id, parentPath: "/root", parentSession: f.session,
      kind: "explore", name: "fixture", path: "/root/fixture", forkMessages: [], customTools: [] };
    const child = await f.child(input);
    t.after(() => child.dispose());
    assert.equal(child.model?.provider, f.session.model?.provider);
    assert.equal(child.model?.id, f.session.model?.id);
    assert.deepEqual(child.getActiveToolNames(), ["read", "bash", "memory_read"]);
    let approvals = 0;
    f.permission.subscribe(event => { if (event.type === "request") { approvals++; f.permission.reply(event.request.id, true); } });
    f.script([[call("explore-mutation", "bash", { command: "touch explore-forbidden.txt" })], "read-only report"], child);
    await child.prompt("inspect only");
    assert.equal(approvals, 0);
    await assert.rejects(readFile(join(f.cwd, "explore-forbidden.txt")), { code: "ENOENT" });
    assert.ok(child.messages.some(message => message.role === "toolResult" && message.isError));
    const sessionFile = child.sessionManager.getSessionFile();
    assert.ok(sessionFile);
    child.dispose();
    const restored = await f.child({ ...input, sessionFile });
    t.after(() => restored.dispose());
    assert.equal(restored.sessionId, child.sessionId);
    assert.match(JSON.stringify(restored.messages), /read-only report/);
    assert.deepEqual(restored.getActiveToolNames(), ["read", "bash", "memory_read"]);
  });

  it("reports unavailable fixed models and efforts before a custom child makes a request", async t => {
    const f = await fixture(t);
    const input: AgentSessionRequest = { agentId: "custom-scout", parentId: f.id, parentPath: "/root", parentSession: f.session,
      kind: "explore", name: "scout", path: "/root/scout", forkMessages: [], customTools: [] };
    const profile = { id: "scout", name: "Scout", icon: "scout", permission: "explore" as const, description: "", systemPrompt: "" };
    await assert.rejects(f.child({ ...input, customProfile: { ...profile,
      model: { provider: "compat-local", modelId: "removed-model", thinkingLevel: "off" } } }), /找不到这个模型/);
    await assert.rejects(f.child({ ...input, customProfile: { ...profile,
      model: { provider: "compat-local", modelId: "compat-model", thinkingLevel: "high" } } }), /no longer supports reasoning effort high/);
    assert.equal(f.requests.length, 0);
  });

  it("reopens synthetic legacy API-key and Codex OAuth credentials without changing the selected provider", async t => {
    const root = await mkdtemp(join(tmpdir(), "vela-pi-auth-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const credentials = { anthropic: { type: "api_key", key: "synthetic-legacy-key" },
      "openai-codex": { type: "oauth", access: "synthetic-access", refresh: "synthetic-refresh", expires: Date.now() + 86400000, accountId: "synthetic-account" } };
    const auth = `${JSON.stringify(credentials)}\n`;
    await writeFile(join(root, "auth.json"), auth);
    await writeFile(join(root, "selection.json"), JSON.stringify({ provider: "openai-codex", modelId: "gpt-5.4", thinkingLevel: "medium" }));
    const directory = await ModelDirectory.open(root);
    assert.equal(directory.selection.provider, "openai-codex");
    assert.equal(directory.selection.modelId, "gpt-5.4");
    const stored = await directory.runtime.listCredentials();
    assert.ok(stored.some(item => item.providerId === "anthropic"));
    assert.ok(stored.some(item => item.providerId === "openai-codex"));
    assert.equal(await readFile(join(root, "auth.json"), "utf8"), auth);
    const catalog = await directory.catalog();
    assert.equal(catalog.providers.some(provider => provider.id === "typesafe"), false);
    assert.deepEqual(catalog.providers.find(provider => provider.id === "openai")?.methods.map(method => method.type), ["api_key", "oauth"]);
    assert.ok(catalog.providers.find(provider => provider.id === "openai-codex")?.methods.some(method => method.type === "oauth"));
    assert.equal(await readFile(join(root, "auth.json"), "utf8"), auth);
  });

  it("signs in through OpenAI with a stable Vela identity and keeps the credential after a cancelled reconnect", async t => {
    const root = await mkdtemp(join(tmpdir(), "vela-chatgpt-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    // Exercise Pi's manual redirect flow without reserving the user's OAuth callback port.
    const listen = Server.prototype.listen;
    t.mock.method(Server.prototype, "listen", function (this: Server, _port: number, host: string, ready: () => void) {
      return Reflect.apply(listen, this, [0, host, ready]);
    });
    const exchange = t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
      assert.equal(String(url), "https://auth.openai.com/api/accounts/oauth/token");
      const body = new URLSearchParams(String(init.body));
      assert.equal(body.get("client_id"), "test-client");
      assert.equal(body.get("code"), "test-code");
      return Response.json({ access_token: hostIds.length > 2 ? "second-access" : "test-access", refresh_token: "test-refresh", id_token: "test-id",
        scope: "chatgpt.tokens.use.direct", expires_in: 3600 });
    });
    const hostIds: string[] = [];
    for (const scenario of ["initial", "cancel", "additional"]) {
      const directory = await ModelDirectory.open(root);
      const providerId = scenario === "additional" ? await directory.addProviderAccount("openai") : "openai";
      let redirect: URL;
      directory.subscribeAuth(event => {
        if (event.type === "notice" && event.notice.type === "auth_url") {
          const params = new URL(event.notice.url).searchParams;
          assert.equal(params.get("agent_name_hint"), "Vela");
          const hostId = params.get("ext_agent_host_id") ?? "";
          assert.match(hostId, /^urn:uuid:[0-9a-f-]{36}$/);
          hostIds.push(hostId);
          redirect = new URL(params.get("redirect_uri")!);
          redirect.search = new URLSearchParams({ state: params.get("state")!, code: "test-code", client_id: "test-client" }).toString();
        } else if (event.type === "prompt") {
          directory.replyLogin(event.request.id, scenario === "cancel" ? null : redirect.href);
        }
      });
      assert.equal(await directory.login(providerId, "oauth"), scenario === "cancel" ? "cancelled" : "ok");
      if (scenario === "additional") assert.equal((await directory.runtime.getAuth(providerId))?.auth.apiKey, "second-access");
      assert.equal((await directory.runtime.getAuth("openai"))?.auth.apiKey, "test-access");
    }
    assert.equal(exchange.mock.callCount(), 2);
    assert.equal(hostIds.length, 3);
    assert.equal(new Set(hostIds).size, 1);
  });
});

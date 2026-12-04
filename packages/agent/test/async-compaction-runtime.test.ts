import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createAssistantMessageEventStream, type AssistantMessage, type ToolCall, type TranscriptContext } from "@earendil-works/pi-ai";
import { SessionManager, type AgentSession, type AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { RecipeRun } from "@vela/shared";
import { Type } from "typebox";
import { AgentRuntime } from "../src/runtime.ts";

const providerId = "async-compaction-fixture";
const windowTokens = 20_000;
const backgroundInput = 14_000;
const foregroundInput = 16_500;
const backgroundSummary = "Previously: fixture history was summarized.";
const defaultSummary = "Pi generated a new default foreground summary.";
const toolText = "unique fixture tool result";
const childText = "unique completed subagent result";
const tailUser = "unique user message appended during summarization";

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.flatMap(block => block?.type === "text" && typeof block.text === "string" ? [block.text] : []).join("");
}

async function until(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, `Timed out waiting for ${label}`);
    await delay(5);
  }
}

function latch() {
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  return { wait, release };
}

type Reply = { content: string | ToolCall[]; input?: number; wait?: Promise<void>; error?: string };

async function fixture(test: TestContext, options: { alternateModel?: boolean; recipe?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), "vela-async-compaction-runtime-"));
  const cwd = join(root, "workspace");
  const agentDir = join(root, "agent");
  await mkdir(cwd);
  await mkdir(agentDir);
  const toolCalls: string[] = [];
  const runtime = new AgentRuntime({ cwd, agentDir, toolFactory: () => ["read", "edit"].map(name => ({
    name, label: `Fixture ${name}`, description: "Produces one synthetic tool result",
    parameters: Type.Object({ path: Type.Optional(Type.String()) }),
    execute: async toolCallId => {
      toolCalls.push(toolCallId);
      return { content: [{ type: "text", text: toolText }], details: {} };
    },
  })) });
  const gates: ReturnType<typeof latch>[] = [];
  test.after(async () => {
    for (const gate of gates) gate.release();
    await runtime.dispose();
    await rm(root, { recursive: true, force: true });
  });
  await runtime.createConversation(cwd);
  let id = runtime.activeConversationId!;
  const modelInput = (modelId: string) => ({ providerId, providerName: "Async compaction fixture", modelId,
    modelName: modelId, api: "openai-completions" as const, baseUrl: "http://127.0.0.1:1/v1", apiKey: "synthetic-test-key",
    reasoning: false, contextWindow: windowTokens, maxTokens: 2_048 });
  await runtime.addModel(modelInput("fixture-model"));
  if (options.alternateModel) await runtime.registerModel(modelInput("alternate-model"));
  let run: RecipeRun | undefined;
  if (options.recipe) {
    id = randomUUID();
    run = recipeRun(id, cwd);
    await runtime.createRecipeConversation(run);
  }
  await runtime.renameConversation(id, "Async compaction fixture");
  const internals = runtime as unknown as { conversations: Map<string, { session: AgentSession }> };
  const session = internals.conversations.get(id)!.session;
  const provider = session.modelRuntime.getProvider(providerId)!;
  assert.ok(provider);
  session.settingsManager.applyOverrides({ compaction: { enabled: true, reserveTokens: 4_000, keepRecentTokens: 64 }, retry: { enabled: false } });
  assert.deepEqual(session.settingsManager.getCompactionSettings(session.model), {
    enabled: true, reserveTokens: 4_000, keepRecentTokens: 64,
  });
  const events: AgentSessionEvent[] = [];
  session.subscribe(event => events.push(event));
  const normalReplies: Reply[] = [];
  const summaryReplies: Reply[] = [];
  const normalRequests: TranscriptContext[] = [];
  const summaryRequests: TranscriptContext[] = [];
  const summaryModels: string[] = [];
  const unexpectedRequests: string[] = [];
  provider.streamSimple = (model, request) => {
    const summary = request.messages.some(message => {
      const text = message.role === "user" && textOf(message.content);
      return text && (text.startsWith("# Conversation\n") || text.startsWith("<conversation>\n"));
    });
    (summary ? summaryRequests : normalRequests).push(structuredClone(request));
    if (summary) summaryModels.push(model.id);
    const scripted = (summary ? summaryReplies : normalReplies).shift();
    if (!scripted) unexpectedRequests.push(summary ? "summary" : "normal");
    const reply = scripted ?? { content: "", error: "Unexpected fixture request" };
    const input = reply.input ?? 100;
    const message: AssistantMessage = {
      role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
      content: typeof reply.content === "string" ? [{ type: "text", text: reply.content }] : reply.content,
      stopReason: reply.error ? "error" : typeof reply.content === "string" ? "stop" : "toolUse",
      ...(reply.error && { errorMessage: reply.error }),
      usage: { input, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: input + 5,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    };
    const stream = createAssistantMessageEventStream();
    const finish = () => {
      if (reply.error) {
        stream.push({ type: "error", reason: "error", error: message });
        return;
      }
      stream.push({ type: "start", partial: message });
      if (typeof reply.content === "string") stream.push({ type: "text_delta", contentIndex: 0, delta: reply.content, partial: message });
      else reply.content.forEach((toolCall, contentIndex) => stream.push({ type: "toolcall_end", contentIndex, toolCall, partial: message }));
      stream.push({ type: "done", reason: typeof reply.content === "string" ? "stop" : "toolUse", message });
    };
    if (reply.wait) void reply.wait.then(finish);
    else finish();
    return stream;
  };
  const status = () => runtime.getUsage(id).asyncCompaction?.status;
  const compactions = () => session.sessionManager.getBranch().filter(entry => entry.type === "compaction");
  const gatedSummary = (reply: Omit<Reply, "wait"> = { content: backgroundSummary }) => {
    const gate = latch();
    gates.push(gate);
    summaryReplies.push({ ...reply, wait: gate.wait });
    return gate.release;
  };
  const seed = async (input = backgroundInput) => {
    normalReplies.push({ content: "Earliest response" }, { content: "Anchor response", input });
    const prompt = (text: string) => run ? runtime.submitRecipe({ ...run, expandedPrompt: text }) : runtime.prompt(id, text);
    await prompt("Old history that the summary should replace. ".repeat(12));
    await prompt("Retain this recent conversation anchor. ".repeat(10));
    assert.deepEqual(unexpectedRequests, []);
  };
  const expectAllRequests = (normal: number, summaries: number) => {
    assert.equal(normalRequests.length, normal);
    assert.equal(summaryRequests.length, summaries);
    assert.deepEqual(unexpectedRequests, []);
    assert.deepEqual(normalReplies, []);
    assert.deepEqual(summaryReplies, []);
  };
  const expectSummary = (text: string) => {
    const entries = compactions();
    assert.equal(entries.length, 1);
    assert.ok(entries[0].summary.includes(text), `Expected ${JSON.stringify(entries[0].summary)} to contain ${JSON.stringify(text)}`);
  };
  return { runtime, id, session, events, toolCalls, normalReplies, summaryReplies, normalRequests, summaryRequests,
    summaryModels, status, compactions, gatedSummary, seed, expectAllRequests, expectSummary, run };
}

function recipeRun(conversationId: string, workspace: string): RecipeRun {
  const now = Date.now();
  const recipeId = randomUUID();
  return {
    id: randomUUID(), requestId: randomUUID(), inputDigest: "fixture", recipeId, conversationId, workspace, mode: "agent",
    values: {}, additionalInstructions: "", expandedPrompt: "Inspect fixture history",
    resolvedContext: { name: "Fixture", path: workspace, paths: {} },
    resolvedExecution: { model: { provider: providerId, id: "fixture-model" }, thinkingLevel: "off", sandboxMode: "ask" },
    conversationBound: true, sendIntentAt: now, startedAt: now, finishedAt: null, status: "running", error: null,
    recipeSnapshot: {
      id: recipeId, name: "Fixture Recipe", origin: "user", revision: 1, createdAt: now, updatedAt: now,
      description: "", tags: [], defaultMode: "agent", parameters: [], objectiveTemplate: "Check history",
      workflowTemplate: "Inspect conversation history", deliverableTemplate: "Report result",
      stages: [{ id: "inspect", name: "Inspect", instructions: "Inspect", sideEffect: "read_only", retryLimit: 0, approvalRequired: false }],
    },
  };
}

function assertTail(session: SessionManager): void {
  const messages = session.buildSessionProjection().messages;
  assert.equal(messages.filter(message => message.role === "user" && textOf(message.content) === tailUser).length, 1);
  assert.equal(messages.filter(message => message.role === "toolResult" && textOf(message.content) === toolText).length, 1);
  assert.equal(messages.filter(message => message.role === "custom" && message.customType === "vela_agent_result" && textOf(message.content) === childText).length, 1);
}

describe("async compaction with AgentRuntime and Pi", () => {
  it("leaves the main tool loop running and persists the unduplicated tail across reopen", async test => {
    const fixtureRuntime = await fixture(test);
    const { runtime, id, session, status, compactions, expectAllRequests } = fixtureRuntime;
    runtime.setAsyncCompactionEnabled(true);
    assert.equal(runtime.getUsage(id).asyncCompactAt, 13_000);
    const finishSummary = fixtureRuntime.gatedSummary();
    await fixtureRuntime.seed();
    await until(() => fixtureRuntime.summaryRequests.length === 1, "slow summary request");
    assert.equal(status(), "running");
    fixtureRuntime.normalReplies.push({ content: [{ type: "toolCall", id: "test-tool-call", name: "read", arguments: {} }] },
      { content: "The model continued after the tool" });
    await runtime.prompt(id, tailUser);
    assert.deepEqual(fixtureRuntime.toolCalls, ["test-tool-call"]);
    assert.ok(fixtureRuntime.normalRequests[3]?.messages.some(message => message.role === "toolResult" && textOf(message.content) === toolText));
    assert.equal(status(), "running");
    assert.deepEqual(compactions(), []);
    await session.sendCustomMessage({ customType: "vela_agent_result", display: false, content: childText }, { triggerTurn: false });
    finishSummary();
    await until(() => status() === "ready", "ready summary");
    assert.deepEqual(compactions(), []);
    fixtureRuntime.normalReplies.push({ content: "Next turn committed the candidate" });
    await runtime.prompt(id, "Cross the next turn boundary");
    fixtureRuntime.expectSummary(backgroundSummary);
    assert.equal(compactions()[0]?.fromHook, false);
    assert.equal(status(), "idle");
    assert.ok(runtime.getUsage(id).asyncCompaction?.lastCompaction);
    assertTail(session.sessionManager);
    const path = session.sessionManager.getSessionFile();
    assert.ok(path);
    const reopened = SessionManager.open(path);
    assertTail(reopened);
    assert.deepEqual(JSON.parse(JSON.stringify(reopened.buildSessionProjection().messages)),
      JSON.parse(JSON.stringify(session.sessionManager.buildSessionProjection().messages)));
    fixtureRuntime.normalReplies.push({ content: "Used the compacted context" });
    await runtime.prompt(id, "Read from the compacted context");
    const messages = fixtureRuntime.normalRequests[5]?.messages;
    assert.ok(messages);
    for (const text of [tailUser, toolText, childText]) {
      assert.equal(messages.filter(message => textOf(message.content) === text).length, 1, text);
    }
    assert.ok(messages.some(message => message.role === "user" && textOf(message.content).includes(backgroundSummary)));
    expectAllRequests(6, 1);
  });

  it("restores exact current instructions on the tool continuation that adopts a background summary", async test => {
    const { runtime, id, session, status, seed, gatedSummary, normalReplies, normalRequests, summaryRequests, expectSummary, expectAllRequests } = await fixture(test);
    const cwd = session.sessionManager.getCwd();
    const original = "Label fixture output `ivory`.";
    const revised = "Label fixture output `amber`.";
    const scoped = "Keep the nested fixture's CRLF.\r\n\r\n";
    await mkdir(join(cwd, "part"));
    await writeFile(join(cwd, "part", "CLAUDE.md"), scoped);
    await writeFile(join(cwd, "AGENTS.md"), original);
    runtime.setAsyncCompactionEnabled(true);
    const finishSummary = gatedSummary();
    await seed();
    await writeFile(join(cwd, "AGENTS.md"), revised);
    finishSummary();
    await until(() => status() !== "running", "background summary generation");
    assert.equal(status(), "ready", `summary calls: ${summaryRequests.length}, compactions: ${session.sessionManager.getBranch().filter(entry => entry.type === "compaction").length}`);
    normalReplies.push({ content: [{ type: "toolCall", id: "read-part", name: "read", arguments: { path: "part/note.txt" } }] }, { content: "Read the scoped instructions" });
    await runtime.prompt(id, "Inspect the nested note");
    expectSummary(backgroundSummary);
    expectAllRequests(4, 1);
    assert.ok(!JSON.stringify(summaryRequests).includes(original));
    const followUp = normalRequests[3]!.messages;
    assert.ok(followUp.some(message => message.role === "user" && textOf(message.content).includes(backgroundSummary)));
    for (const file of [revised, scoped]) assert.equal(followUp.filter(message => message.role === "user" && textOf(message.content).endsWith(file)).length, 1);
    assert.ok(!JSON.stringify(followUp).includes(original));
  });

  it("reuses a ready compatible candidate for manual foreground compaction", async test => {
    const fixtureRuntime = await fixture(test);
    const { runtime, id, status, compactions, events, expectAllRequests } = fixtureRuntime;
    runtime.setAsyncCompactionEnabled(true);
    const finishSummary = fixtureRuntime.gatedSummary();
    await fixtureRuntime.seed();
    finishSummary();
    await until(() => status() === "ready", "manual foreground candidate");
    await runtime.compactConversation(id);
    fixtureRuntime.expectSummary(backgroundSummary);
    assert.equal(compactions()[0]?.fromHook, false);
    assert.ok(events.some(event => event.type === "entry_appended" && event.entry.id === compactions()[0]?.id));
    expectAllRequests(2, 1);
  });

  it("carries summarized file operations into the next default compaction", async test => {
    const fixtureRuntime = await fixture(test);
    const { runtime, id, session, status, compactions, expectAllRequests } = fixtureRuntime;
    const readPath = "inspected.txt";
    const editPath = "updated.txt";
    fixtureRuntime.normalReplies.push({ content: [
      { type: "toolCall", id: "read-before-compaction", name: "read", arguments: { path: readPath } },
      { type: "toolCall", id: "edit-before-compaction", name: "edit", arguments: { path: editPath } },
    ] }, { content: "Finished the file work" });
    await runtime.prompt(id, "Read one file and update another");
    assert.deepEqual(fixtureRuntime.toolCalls.toSorted(), ["edit-before-compaction", "read-before-compaction"]);

    runtime.setAsyncCompactionEnabled(true);
    const finishSummary = fixtureRuntime.gatedSummary();
    fixtureRuntime.summaryReplies.push({ content: "The retained turn continued after the file work" });
    await fixtureRuntime.seed();
    finishSummary();
    await until(() => status() === "ready", "summary containing file operations");
    await runtime.compactConversation(id);
    fixtureRuntime.expectSummary(backgroundSummary);
    assert.equal(compactions()[0]?.fromHook, false);
    const projection = session.sessionManager.buildSessionProjection();
    assert.ok(!projection.messages.some(message => message.role === "assistant" && message.content.some(block =>
      block.type === "toolCall" && (block.id === "read-before-compaction" || block.id === "edit-before-compaction"))));

    fixtureRuntime.normalReplies.push({ content: "Completed the next unrelated turn" });
    await runtime.prompt(id, "Here is more unrelated history to keep. ".repeat(12));
    fixtureRuntime.summaryReplies.push({ content: defaultSummary });
    await runtime.compactConversation(id);
    const [first, second] = compactions();
    assert.equal(compactions().length, 2);
    const { readFiles, modifiedFiles } = first.details as { readFiles: string[]; modifiedFiles: string[] };
    assert.deepEqual({ readFiles, modifiedFiles }, { readFiles: [readPath], modifiedFiles: [editPath] });
    assert.deepEqual(second.details, { readFiles: [readPath], modifiedFiles: [editPath] });
    assert.ok(second.summary.includes(defaultSummary));
    expectAllRequests(5, 3);
  });

  it("waits for an in-flight summary at the foreground threshold and reuses it", async test => {
    const fixtureRuntime = await fixture(test);
    const { runtime, id, status, compactions, expectAllRequests } = fixtureRuntime;
    runtime.setAsyncCompactionEnabled(true);
    const finishSummary = fixtureRuntime.gatedSummary();
    await fixtureRuntime.seed();
    fixtureRuntime.normalReplies.push({ content: "Foreground threshold reached", input: foregroundInput });
    const prompt = runtime.prompt(id, "Finish this turn near the effective limit");
    try {
      await until(() => status() === "waiting", "foreground wait status");
      assert.deepEqual(compactions(), []);
    } finally {
      finishSummary();
      await prompt;
    }
    fixtureRuntime.expectSummary(backgroundSummary);
    assert.equal(compactions()[0]?.fromHook, false);
    expectAllRequests(3, 1);
  });

  it("falls back to Pi foreground generation if a ready candidate no longer fits the tail", async test => {
    const fixtureRuntime = await fixture(test);
    const { runtime, id, session, status, compactions, expectAllRequests } = fixtureRuntime;
    runtime.setAsyncCompactionEnabled(true);
    const finishSummary = fixtureRuntime.gatedSummary();
    await fixtureRuntime.seed();
    finishSummary();
    await until(() => status() === "ready", "candidate before large tail");
    await session.sendCustomMessage({ customType: "fixture-large-tail", display: false, content: "Large new tail ".repeat(6_000) }, { triggerTurn: false });
    await session.sendCustomMessage({ customType: "fixture-latest", display: false, content: "Latest retained content. ".repeat(20) }, { triggerTurn: false });
    fixtureRuntime.summaryReplies.push({ content: defaultSummary });
    await runtime.compactConversation(id);
    fixtureRuntime.expectSummary(defaultSummary);
    assert.equal(compactions()[0]?.fromHook, false);
    expectAllRequests(2, 2);
  });

  it("falls back to Pi generation if the in-flight summary fails during a foreground wait", async test => {
    const fixtureRuntime = await fixture(test);
    const { runtime, id, status, compactions, expectAllRequests } = fixtureRuntime;
    runtime.setAsyncCompactionEnabled(true);
    const failSummary = fixtureRuntime.gatedSummary({ content: "", error: "Synthetic permanent summary failure" });
    await fixtureRuntime.seed();
    fixtureRuntime.summaryReplies.push({ content: defaultSummary });
    fixtureRuntime.normalReplies.push({ content: "Foreground threshold reached", input: foregroundInput });
    const prompt = runtime.prompt(id, "Finish this turn after summary failure");
    try {
      await until(() => status() === "waiting", "foreground wait before provider failure");
    } finally {
      failSummary();
      await prompt;
    }
    fixtureRuntime.expectSummary(defaultSummary);
    assert.equal(compactions()[0]?.fromHook, false);
    expectAllRequests(3, 2);
  });

  it("is off by default and does not reuse a candidate once disabled", async test => {
    const fixtureRuntime = await fixture(test);
    const { runtime, id, status, compactions, expectAllRequests } = fixtureRuntime;
    assert.equal(status(), undefined);
    await fixtureRuntime.seed();
    expectAllRequests(2, 0);
    runtime.setAsyncCompactionEnabled(true);
    const finishSummary = fixtureRuntime.gatedSummary();
    fixtureRuntime.normalReplies.push({ content: "Background compaction is now enabled", input: backgroundInput });
    await runtime.prompt(id, "Try another turn with the toggle enabled");
    finishSummary();
    await until(() => status() === "ready", "candidate before disabling");
    runtime.setAsyncCompactionEnabled(false);
    assert.equal(status(), undefined);
    assert.deepEqual(compactions(), []);
    fixtureRuntime.summaryReplies.push({ content: defaultSummary });
    await runtime.compactConversation(id);
    fixtureRuntime.expectSummary(defaultSummary);
    expectAllRequests(3, 2);
  });

  it("drops a ready candidate when the user stops and does not apply it on the next prompt", async test => {
    const fixtureRuntime = await fixture(test);
    const { runtime, id, status, compactions, expectAllRequests } = fixtureRuntime;
    runtime.setAsyncCompactionEnabled(true);
    const finishSummary = fixtureRuntime.gatedSummary();
    await fixtureRuntime.seed();
    finishSummary();
    await until(() => status() === "ready", "candidate before stop");
    await runtime.abort(id);
    assert.equal(status(), "idle");
    assert.deepEqual(compactions(), []);
    fixtureRuntime.gatedSummary({ content: "A new summary can start after resuming" });
    fixtureRuntime.normalReplies.push({ content: "Resumed without the stopped candidate" });
    await runtime.prompt(id, "Resume on the original context");
    await until(() => fixtureRuntime.summaryRequests.length === 2, "summary from resumed task");
    assert.equal(status(), "running");
    assert.deepEqual(compactions(), []);
    expectAllRequests(3, 2);
  });

  it("discards a ready candidate on a model switch and uses the new model for foreground generation", async test => {
    const fixtureRuntime = await fixture(test, { alternateModel: true });
    const { runtime, id, session, status, compactions, expectAllRequests } = fixtureRuntime;
    runtime.setAsyncCompactionEnabled(true);
    const finishSummary = fixtureRuntime.gatedSummary();
    await fixtureRuntime.seed();
    finishSummary();
    await until(() => status() === "ready", "candidate from the original model");
    await runtime.selectModel(providerId, "alternate-model", id);
    assert.equal(session.model?.id, "alternate-model");
    assert.equal(status(), "idle");
    assert.deepEqual(compactions(), []);
    session.settingsManager.applyOverrides({ compaction: { reserveTokens: 4_000, keepRecentTokens: 64 } });
    fixtureRuntime.summaryReplies.push({ content: defaultSummary });
    await runtime.compactConversation(id);
    fixtureRuntime.expectSummary(defaultSummary);
    assert.deepEqual(fixtureRuntime.summaryModels, ["fixture-model", "alternate-model"]);
    expectAllRequests(2, 2);
  });

  it("does not apply a ready candidate or start automatic compaction during a structured Recipe stage", async test => {
    const fixtureRuntime = await fixture(test, { recipe: true });
    const { runtime, session, status, compactions, expectAllRequests, run } = fixtureRuntime;
    assert.ok(run);
    runtime.setAsyncCompactionEnabled(true);
    const finishSummary = fixtureRuntime.gatedSummary();
    await fixtureRuntime.seed();
    finishSummary();
    await until(() => status() === "ready", "candidate before structured Recipe stage");
    await runtime.beginRecipeWorkflow(run);
    try {
      fixtureRuntime.normalReplies.push({ content: "Stage finished without compaction", input: foregroundInput });
      const result = await runtime.submitRecipe(run, {
        id: "inspect", name: "Inspect", prompt: "Inspect without rewriting history", attempt: 1, sideEffect: "read_only",
      });
      assert.equal(result.status, "responded");
      assert.deepEqual(compactions(), []);
      assert.equal(status(), "idle");
      assert.equal(session.settingsManager.getCompactionEnabled(), true);
      expectAllRequests(3, 1);
    } finally {
      runtime.finishRecipeWorkflow(run);
    }
  });
});

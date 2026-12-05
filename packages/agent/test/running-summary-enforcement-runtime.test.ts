import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { runningSummaryToolName } from "@vela/shared";
import { Type } from "typebox";
import { AgentRuntime, type RuntimeEvent } from "../src/runtime.ts";

type Call = { id: string; name: string; args: Record<string, unknown> };
type Reply = string | Call[] | { before: string; calls: Call[] } | { error: string };
type WireBody = {
  model: string;
  tools?: Array<{ function: { name: string } }>;
  messages: Array<{ role: string; content?: string | Array<{ type: string; text?: string }> }>;
};
type ProviderStep = Reply | ((request: WireBody) => Reply);
const titles = { inProgress: "Checking files", completed: "Checked files" };
const stage = (id: string, args = titles): Call => ({ id, name: runningSummaryToolName, args });
const command = (id: string): Call => ({ id, name: "bash", args: { command: id } });
const work = [command("first"), command("second")];

function providerReply(reply: Reply, model: string): Response {
  if (typeof reply === "object" && "error" in reply) {
    return Response.json({ error: { message: reply.error } }, { status: 400 });
  }
  const calls = typeof reply === "string" ? undefined : Array.isArray(reply) ? reply : reply.calls;
  const before = typeof reply === "object" && "before" in reply ? reply.before : undefined;
  const delta = calls ? { role: "assistant", content: before, tool_calls: calls.map((call, index) => ({
    index, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.args) },
  })) } : { role: "assistant", content: reply };
  const chunk = { id: "fixture", object: "chat.completion.chunk", created: 1, model };
  const data = [{ delta, finish_reason: null }, { delta: {}, finish_reason: calls ? "tool_calls" : "stop" }]
    .map(choice => `data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, ...choice }] })}\n\n`).join("");
  return new Response(data + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
}

/** Actual AgentRuntime, persisted Pi session and provider encoder. Only HTTP
 * transport and bash are fakes, so a repeated action has an observable effect. */
async function fixture(test: TestContext, modelName = "Custom GPT alias") {
  const dir = await mkdtemp(join(tmpdir(), "vela-running-stages-"));
  const effects: string[] = [];
  const toolsAtRequest: string[][] = [];
  const effectsAtRequest: number[] = [];
  let replies: ProviderStep[] = [];
  test.mock.method(globalThis, "fetch", async (...args: Parameters<typeof fetch>) => {
    const request = new Request(...args);
    assert.equal(request.url, "https://stages.invalid/v1/chat/completions");
    const body = await request.json() as WireBody;
    toolsAtRequest.push((body.tools ?? []).map(tool => tool.function.name));
    effectsAtRequest.push(effects.length);
    const step = replies.shift();
    return providerReply(typeof step === "function" ? step(body) : step ?? "Unexpected request", body.model);
  });
  const runtime = new AgentRuntime({
    cwd: dir, agentDir: dir, promptAssembly: "modular", modelDirectory: { configDir: dir, refreshCatalogOnStart: false },
    toolFactory: () => [defineTool({
      name: "bash", label: "Record action", description: "Record a fixture action",
      parameters: Type.Object({ command: Type.String() }),
      async execute(id, { command }) {
        effects.push(`${id}=${command}`);
        return { content: [{ type: "text", text: command }], details: {} };
      },
    })],
  });
  test.after(async () => { await runtime.dispose(); await rm(dir, { recursive: true, force: true }); });
  await runtime.setMemoryEnabled(false);
  const id = (await runtime.createConversation(dir)).id!;
  await runtime.renameConversation(id, "Running stage fixture");
  await runtime.addModel({ providerId: "local-steps", providerName: "Local steps", modelId: "internal-alias", modelName,
    api: "openai-completions", baseUrl: "https://stages.invalid/v1", apiKey: "fixture-only", reasoning: false, contextWindow: 32768, maxTokens: 2048 });
  const events: RuntimeEvent[] = [];
  runtime.subscribe(event => events.push(event));
  async function prompt(script: ProviderStep[], text = "Inspect the two changes") {
    effects.length = 0;
    effectsAtRequest.length = 0;
    toolsAtRequest.length = 0;
    events.length = 0;
    replies = [...script];
    await runtime.prompt(id, text);
    await runtime.waitForIdle(id);
    assert.equal(runtime.getSnapshot(id).error, null);
    assert.equal(toolsAtRequest.length, script.length, "provider requests across the entire settled task");
    assert.equal(replies.length, 0);
    assert.equal(runtime.getMessages(id).at(-1)?.text, "Done");
    assert.ok(!events.some(event => event.type === "tool_start" && event.toolName === runningSummaryToolName));
  }
  function expectMarker(expected: boolean) {
    const valid = events.flatMap(event => event.type === "running_summary" && event.summary ? [event] : []);
    assert.deepEqual(valid.map(event => event.summary), expected ? [titles] : []);
    if (expected) {
      assert.ok(events.indexOf(valid[0]!) < events.findIndex(event => event.type === "tool_start"));
    }
    const messages = runtime.getMessages(id);
    const lastUser = messages.findLastIndex(message => message.role === "user");
    const saved = messages.slice(lastUser + 1).flatMap(message => message.runningSummaries ?? []);
    assert.deepEqual(saved.flatMap(marker => marker.summary ? [marker.summary] : []), expected ? [titles] : []);
  }
  return { runtime, id, events, effects, effectsAtRequest, toolsAtRequest, prompt, expectMarker };
}

describe("running summary enforcement on the provider wire", { timeout: 30_000 }, () => {
  it("defaults off, accepts a voluntary marker, and switches a running profile back to optional marking", async t => {
    const f = await fixture(t);
    assert.equal(f.runtime.getRunningSummaryMode(), "off");
    await f.prompt([work, "Done"]);
    f.expectMarker(false);
    assert.deepEqual(f.effects, ["first=first", "second=second"]);
    assert.ok(!f.toolsAtRequest[0]!.includes(runningSummaryToolName));
    await f.prompt([[stage("unsolicited"), command("hidden")], "Done"]);
    assert.equal(f.events.filter(event => event.type === "running_summary").length, 0);
    assert.deepEqual(f.runtime.getMessages(f.id).flatMap(message => message.runningSummaries ?? []), []);
    f.runtime.setRunningSummaryMode("smart");
    await f.prompt([[stage("voluntary"), command("third")], "Done"]);
    assert.ok(f.toolsAtRequest[0]!.includes(runningSummaryToolName));
    f.expectMarker(true);
    f.runtime.setRunningSummaryMode("forced");
    f.runtime.setRunningSummaryMode("smart");
    await f.prompt([[command("fourth"), command("fifth")], "Done"]);
    f.expectMarker(false);
  });

  it("preserves the mode at request time and denies stale markers on either side of a live toggle", async t => {
    const f = await fixture(t);
    await f.prompt([body => {
      assert.ok(!body.tools?.some(tool => tool.function.name === runningSummaryToolName));
      f.runtime.setRunningSummaryMode("smart");
      return [stage("never-offered"), command("a")];
    }, "Done"]);
    await f.prompt([body => {
      assert.ok(body.tools?.some(tool => tool.function.name === runningSummaryToolName));
      f.runtime.setRunningSummaryMode("off");
      return [stage("turned-off"), command("b")];
    }, "Done"]);
    f.runtime.setRunningSummaryMode("smart");
    assert.deepEqual(f.runtime.getMessages(f.id).flatMap(message => message.runningSummaries ?? []), []);
    assert.ok(!f.events.some(event => event.type === "running_summary"));
    assert.deepEqual(f.effects, ["b=b"]);
  });

  it("rejects the original smart-mode marker when Pi could coerce its numeric title to a string", async t => {
    const f = await fixture(t);
    f.runtime.setRunningSummaryMode("smart");
    await f.prompt([[{ id: "numeric", name: runningSummaryToolName, args: { ...titles, inProgress: 123 } }, command("work")], "Done"]);
    const record = f.runtime.getToolCallRecord(f.id, "numeric");
    assert.deepEqual(record?.arguments, { ...titles, inProgress: 123 });
    assert.equal((record?.result as { isError: boolean })?.isError, true);
    assert.deepEqual(f.effects, ["work=work"]);
    f.expectMarker(false);
  });

  it("checks a new forced phase even when an earlier off-mode response hallucinated a label", async t => {
    const f = await fixture(t);
    await f.prompt([() => {
      f.runtime.setRunningSummaryMode("forced");
      return [stage("off-label"), command("probe")];
    }, work, [stage("real-correction")], "Done"]);
    assert.deepEqual(f.toolsAtRequest[2], [runningSummaryToolName]);
    assert.deepEqual(f.effects, ["probe=probe", "first=first", "second=second"]);
    const labels = f.runtime.getMessages(f.id).flatMap(message => message.runningSummaries ?? []);
    assert.deepEqual(labels.map(marker => marker.id), ["real-correction"]);
  });

  it("accepts pure prose, a simple single call and an already marked multi-step batch without correction", async t => {
    const f = await fixture(t);
    f.runtime.setRunningSummaryMode("forced");
    await f.prompt(["Done"], "Reply with Done");
    assert.deepEqual(f.effects, []);
    f.expectMarker(false);
    await f.prompt([[command("single")], "Done"], "Inspect one file");
    assert.deepEqual(f.effects, ["single=single"]);
    f.expectMarker(false);
    await f.prompt([[stage("valid"), ...work], "Done"]);
    assert.deepEqual(f.effects, ["first=first", "second=second"]);
    f.expectMarker(true);
  });

  it("corrects the first single call of an explicitly serial task and ignores its duplicate marker", async t => {
    const f = await fixture(t);
    f.runtime.setRunningSummaryMode("forced");
    const goal = "先检查文件，再运行测试";
    const requests: WireBody[] = [];
    const record = (reply: Reply) => (request: WireBody) => { requests.push(request); return reply; };
    await f.prompt([
      record([command("inspect")]),
      record([stage("corrected")]),
      record([stage("duplicate-only")]),
      record([command("run-tests"), stage("late-duplicate")]),
      record("Done"),
    ], goal);
    assert.equal(f.runtime.getPromptStatus(f.id)?.state, "locked");
    const lastWireUser = requests[0]!.messages.findLast(message => message.role === "user");
    assert.ok(JSON.stringify(lastWireUser?.content).includes("<vela_runtime_context"));
    assert.deepEqual(f.toolsAtRequest[1], [runningSummaryToolName]);
    assert.ok(JSON.stringify(requests[1]!.messages).includes(goal));
    assert.deepEqual(f.effectsAtRequest, [0, 0, 1, 1, 2]);
    assert.deepEqual(f.effects, ["inspect=inspect", "run-tests=run-tests"]);
    f.expectMarker(true);
  });

  for (const firstMarker of ["missing", "invalid"] as const) {
    it(`corrects the ${firstMarker} marker on the GPT alias before any original action starts`, async t => {
      const f = await fixture(t);
      f.runtime.setRunningSummaryMode("forced");
      const initial = firstMarker === "missing" ? work : [stage("invalid", { ...titles, completed: "" }), ...work];
      await f.prompt([initial, [stage("corrected")], "Done"]);
      assert.deepEqual(f.toolsAtRequest[1], [runningSummaryToolName]);
      assert.deepEqual(f.effectsAtRequest, [0, 0, 2]);
      assert.deepEqual(f.effects, ["first=first", "second=second"]);
      f.expectMarker(true);
    });
  }

  it("keeps consecutive work in one stage and checks the first batch after visible prose starts the next", async t => {
    const f = await fixture(t);
    f.runtime.setRunningSummaryMode("forced");
    const next = { inProgress: "Verifying output", completed: "Verified output" };
    await f.prompt([
      [stage("start"), ...work], [command("continued")],
      { before: "Now I will verify the output.", calls: [command("verify-one"), command("verify-two")] },
      [stage("verify", next)], "Done",
    ]);
    assert.deepEqual(f.effectsAtRequest, [0, 2, 3, 3, 5]);
    assert.deepEqual(f.toolsAtRequest[3], [runningSummaryToolName]);
    const markers = f.events.flatMap(event => event.type === "running_summary" && event.summary ? [event.summary] : []);
    assert.deepEqual(markers, [titles, next]);
    assert.deepEqual(f.effects, ["first=first", "second=second", "continued=continued", "verify-one=verify-one", "verify-two=verify-two"]);
  });

  const rejectedCorrections: Array<[string, Reply]> = [
    ["a second invalid marker", [stage("bad", { inProgress: "", completed: "" })]],
    ["a replacement tool call", [command("unexpected")]],
    ["a provider error", { error: "Marker format unsupported by fixture" }],
  ];
  for (const [name, correction] of rejectedCorrections) {
    it(`falls back after ${name} and executes the original effects exactly once`, async t => {
      const f = await fixture(t);
      f.runtime.setRunningSummaryMode("forced");
      await f.prompt([work, correction, "Done"]);
      assert.deepEqual(f.effectsAtRequest, [0, 0, 2]);
      assert.deepEqual(f.effects, ["first=first", "second=second"]);
      f.expectMarker(false);
    });
  }

  it("does not request another correction while the same unmarked objective continues", async t => {
    const f = await fixture(t);
    f.runtime.setRunningSummaryMode("forced");
    await f.prompt([work, "I could not supply a marker", [command("third"), command("fourth")], "Done"]);
    assert.deepEqual(f.effectsAtRequest, [0, 0, 2, 4]);
    assert.deepEqual(f.effects, ["first=first", "second=second", "third=third", "fourth=fourth"]);
    f.expectMarker(false);
  });

  it("corrects the child session independently of the parent assistant", { timeout: 10_000 }, async t => {
    const f = await fixture(t);
    f.runtime.setRunningSummaryMode("forced");
    let childRequests = 0;
    let rootRequests = 0;
    function respond(body: WireBody): Reply {
      const tools = body.tools?.map(tool => tool.function.name) ?? [];
      if (tools.length === 1 && tools[0] === runningSummaryToolName) return [stage("child-correction")];
      if (!tools.includes("write")) {
        if (++childRequests > 1) return "Done";
        return [{ ...command("child-one"), args: { command: "pwd" } }, { ...command("child-two"), args: { command: "ls" } }];
      }
      if (++rootRequests > 1) return "Done";
      return [{ id: "spawn", name: "spawn_agent", args: { agent: "explore", name: "Inspector", task: "Inspect two files", fork: "none" } }];
    }
    await f.prompt(Array.from({ length: 5 }, () => respond), "Delegate the inspection");
    const child = f.runtime.getAgents(f.id).find(agent => agent.kind === "explore");
    assert.equal(child?.status, "completed");
    assert.deepEqual(f.effects, ["child-one=pwd", "child-two=ls"]);
    const markers = f.events.flatMap(event => event.type === "agent_event" && event.event.type === "running_summary" && event.event.summary
      ? [{ agentId: event.agentId, summary: event.event.summary }] : []);
    assert.deepEqual(markers, [{ agentId: child!.id, summary: titles }]);
    f.expectMarker(false);
  });

  it("uses the actual model source and bypasses enforcement for a non-GPT model", async t => {
    const f = await fixture(t, "Local alternate model");
    f.runtime.setRunningSummaryMode("forced");
    await f.prompt([work, "Done"]);
    assert.ok(!f.toolsAtRequest[0]!.includes(runningSummaryToolName));
    assert.deepEqual(f.effects, ["first=first", "second=second"]);
    f.expectMarker(false);
  });
});

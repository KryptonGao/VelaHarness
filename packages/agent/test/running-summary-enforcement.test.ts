import assert from "node:assert/strict";
import { it } from "node:test";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import {
  createAssistantMessageEventStream, getCurrentTools, normalizeContext,
  type Api, type AssistantMessage, type Message, type Model, type ToolCall,
} from "@earendil-works/pi-ai";
import { runningSummaryToolName } from "@vela/shared";
import { Type } from "typebox";
import { withRunningSummaryEnforcement } from "../src/running-summary-enforcement.ts";

const model = { id: "engine", name: "GPT alias", provider: "private", api: "openai-completions", maxTokens: 2000 } as Model<Api>;
const tools = ["read", runningSummaryToolName].map(name => ({ name, description: name, parameters: Type.Object({}) }));
const user: Extract<Message, { role: "user" }> = { role: "user", content: "Read one file", timestamp: 10 };
const titles = { inProgress: "Checking files", completed: "Checked files" };
const marker = (id: string, args = titles): ToolCall => ({ type: "toolCall", name: runningSummaryToolName, id, arguments: args });
const read = (id: string): ToolCall => ({ type: "toolCall", name: "read", id, arguments: { path: id } });
const plan = (id: string, step: string): ToolCall => ({ type: "toolCall", name: "update_todos", id,
  arguments: { todos: [{ step, status: "in_progress" }, { step: "Other", status: "pending" }] } });
const plain = (text: string) => ({ type: "text" as const, text });
function response(...content: AssistantMessage["content"]): AssistantMessage {
  return { role: "assistant", model: model.id, provider: model.provider, api: model.api, content, timestamp: Date.now(),
    stopReason: content.some(part => part.type === "toolCall") ? "toolUse" : "stop",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
}
function complete(message: AssistantMessage) {
  const result = createAssistantMessageEventStream();
  result.push({ type: "start", partial: message });
  message.content.forEach((part, i) => {
    if (part.type === "toolCall") result.push({ type: "toolcall_end", toolCall: part, contentIndex: i, partial: message });
  });
  result.push({ type: "done", reason: "toolUse", message });
  result.end();
  return result;
}

function fixture(onCorrection: StreamFn = () => complete(response(marker("accepted"))), input = user) {
  const messages: Message[] = [input];
  let original: AssistantMessage;
  let forced = true;
  let corrections = 0;
  let usage = 0;
  const wrapped = withRunningSummaryEnforcement((requestModel, context, options) => {
    if (getCurrentTools(context.messages).length > 1) return complete(original);
    corrections++;
    return onCorrection(requestModel, context, options);
  }, () => forced, () => { usage++; }, () => input);
  async function run(message: AssistantMessage, options?: Parameters<StreamFn>[2]) {
    original = message;
    const stream = await wrapped(model, normalizeContext({ tools, messages: [...messages] }), options);
    const events = [];
    for await (const event of stream) events.push(event.type);
    const final = await stream.result();
    messages.push(final);
    return { final, events };
  }
  return { messages, run, get corrections() { return corrections; }, get usage() { return usage; }, disable() { forced = false; } };
}

it("gates an explicit sequential objective before its first isolated call and keeps the routing and prompts independent", async () => {
  const goal = { ...user, content: "先检查一个文件，再运行测试" };
  let observed = "";
  const f = fixture((_model, context, options) => {
    assert.equal(options?.maxRetries, 0);
    assert.notEqual(options?.sessionId, "foreground-session");
    assert.equal(options?.apiKey, "auth");
    const request = context.messages.at(-1)!;
    assert.equal(request.role, "user");
    observed = JSON.stringify(request.content);
    return complete(response(marker("accepted")));
  }, goal);
  f.messages.push({ role: "user", content: "internal custom record", timestamp: 11 });
  const { final, events } = await f.run(response(read("only")), { sessionId: "foreground-session", apiKey: "auth" });
  assert.deepEqual(final.content, [marker("accepted"), read("only")]);
  assert.match(observed, /先检查/);
  assert.doesNotMatch(observed, /internal custom record/);
  assert.ok(!events.includes("toolcall_end"));
  assert.equal(f.usage, 1);
  assert.deepEqual((await f.run(response(read("continued")))).final.content, [read("continued")]);
  assert.equal(f.corrections, 1);
});

it("recognizes serial work on its second observed call after an ordinary probe", async () => {
  const f = fixture();
  await f.run(response(read("a")));
  assert.equal(f.corrections, 0);
  assert.deepEqual((await f.run(response(read("b")))).final.content, [marker("accepted"), read("b")]);
});

it("keeps one correction allowance through repeated malformed markers in and across batches", async () => {
  const bad = (id: string) => marker(id, { ...titles, completed: "" });
  for (const succeeds of [false, true]) {
    const f = fixture(() => complete(succeeds ? response(marker("accepted")) : response(plain("No label"))));
    const { final } = await f.run(response(bad("bad1"), read("a"), bad("bad2"), read("b")));
    assert.deepEqual(final.content, [...(succeeds ? [marker("accepted")] : []), read("a"), read("b")]);
    await f.run(response(bad("bad3"), read("c")));
    assert.equal(f.corrections, 1);
  }
});

it("preserves marker-only acknowledgements and labels duplicates without opening a new stage", async () => {
  const f = fixture();
  await f.run(response(marker("first"), read("file")));
  const { final } = await f.run(response(marker("again")));
  assert.deepEqual(final.content, [marker("again")]);
  assert.deepEqual((final as AssistantMessage & { runningSummaryDuplicates: string[] }).runningSummaryDuplicates, ["again"]);
  assert.deepEqual((await f.run(response(marker("third"), read("next")))).final.content, [read("next")]);
  assert.equal(f.corrections, 0);
});

it("marks the exact fallback position when the active checklist item changes without visible narration", async () => {
  const f = fixture(() => complete(response(plain("No marker"))));
  const { final } = await f.run(response(marker("first"), plan("todos1", "Read"), read("a"), plan("todos2", "Verify"), read("b")));
  assert.deepEqual((final as AssistantMessage & { runningSummaryFallbacks: number[] }).runningSummaryFallbacks, [2]);
  assert.equal(f.corrections, 1);
});

it("preserves a genuine later marker and all non-marker content in an interleaved batch", async () => {
  const f = fixture();
  const second = marker("second", { inProgress: "Verifying", completed: "Verified" });
  const thinking = { type: "thinking" as const, thinking: "model reasoning", thinkingSignature: "opaque" };
  const original = response(thinking, read("a"), plain("New objective"), second, read("b"));
  const { final } = await f.run(original);
  assert.deepEqual(final.content, [thinking, marker("accepted"), read("a"), plain("New objective"), second, read("b")]);
  assert.deepEqual(original.content, [thinking, read("a"), plain("New objective"), second, read("b")]);
});

it("falls back on a timed-out provider even if it ignores abort and returns no result", async () => {
  const f = fixture(() => new Promise(() => {}));
  const original = response(read("a"), read("b"));
  const { final } = await f.run(original, { timeoutMs: 15 });
  assert.equal(final, original);
  assert.equal(f.corrections, 1);
});

it("honors cancellation while the correction is in flight", async () => {
  const controller = new AbortController();
  const f = fixture(() => {
    controller.abort();
    return new Promise(() => {});
  });
  const { final } = await f.run(response(read("a"), read("b")), { signal: controller.signal });
  assert.equal(final.stopReason, "aborted");
  assert.equal(f.corrections, 1);
});

it("never splices a colliding or mixed-work correction into the original batch", async () => {
  for (const correction of [response(marker("a")), response(marker("safe"), read("extra")), response(plain("extra"), marker("safe"))]) {
    const f = fixture(() => complete(correction));
    const original = response(read("a"), read("b"));
    assert.equal((await f.run(original)).final, original);
  }
  const f = fixture(() => complete(response(marker("previous"))));
  await f.run(response(marker("previous"), read("a")));
  const nextStage = response(plain("Verifying the changes."), read("b"), read("c"));
  assert.equal((await f.run(nextStage)).final, nextStage);
  assert.equal(f.corrections, 1);
});

it("fails open on malformed provider data in the validator and respects the actual emitting source", async () => {
  const f = fixture();
  const malformed = response(read("a"), { ...read("b"), id: null } as unknown as ToolCall);
  assert.equal((await f.run(malformed)).final, malformed);
  const foreign = { ...response(read("x"), read("y")), provider: "other", model: "alternate" };
  assert.equal((await f.run(foreign)).final, foreign);
  assert.equal(f.corrections, 0);
});

it("drops enforcement if switched off before the original provider finishes", async () => {
  const original = response(read("a"), read("b"));
  let enabled = true;
  let calls = 0;
  const wrapped = withRunningSummaryEnforcement(() => {
    calls++;
    enabled = false;
    return complete(original);
  }, () => enabled);
  const result = await wrapped(model, normalizeContext({ tools, messages: [user] }));
  assert.equal(await result.result(), original);
  assert.equal(calls, 1);
});

it("requires a stage for two explicit actions in either language while leaving a single comparison alone", async () => {
  for (const [goal, count] of [["Inspect and fix the file", 1], ["build and test", 1], ["检查并修复", 1], ["运行测试并构建", 1], ["Compare A and B", 0]] as const) {
    const f = fixture(undefined, { ...user, content: goal });
    await f.run(response(read("single")));
    assert.equal(f.corrections, count, goal);
  }
});

it("recovers the original turn when historical checklist arguments are damaged", async () => {
  const f = fixture();
  f.messages.push(response({ ...read("old"), name: "update_todos", arguments: null } as unknown as ToolCall));
  const original = response(read("new-a"), read("new-b"));
  assert.deepEqual((await f.run(original)).final.content, [marker("accepted"), ...original.content]);
});

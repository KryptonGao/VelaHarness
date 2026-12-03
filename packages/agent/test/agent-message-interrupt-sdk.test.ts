import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  createAssistantMessageEventStream,
  type Api, type AssistantMessage, type Model, type ToolCall, type TranscriptContext,
} from "@earendil-works/pi-ai";
import {
  createAgentSession, DefaultResourceLoader, defineTool, ModelRuntime, SessionManager, SettingsManager,
  type AgentSession, type ExtensionFactory, type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { AgentControl, type AgentRootMessage } from "../src/agent-control.ts";

const rootId = "interrupt-conversation";
const oldTask = "Run the original task";
const originalAnswer = "Original task finished";
const replacement = "Work on the replacement instead";
const replacementAnswer = "Replacement task finished";
const toolName = "gated_cleanup";
const dispatchCallId = "dispatch-original";
const interruptCallId = "request-interrupt";

function assistant(model: Model<Api>, reply: string | ToolCall): AssistantMessage {
  return {
    role: "assistant", api: model.api, provider: model.provider, model: model.id,
    content: typeof reply === "string" ? [{ type: "text", text: reply }] : [reply],
    stopReason: typeof reply === "string" ? "stop" : "toolUse", timestamp: Date.now(),
    usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  };
}

function complete(model: Model<Api>, reply: string | ToolCall) {
  const stream = createAssistantMessageEventStream();
  const message = assistant(model, reply);
  stream.push({ type: "start", partial: message });
  if (typeof reply !== "string") stream.push({ type: "toolcall_end", contentIndex: 0, toolCall: reply, partial: message });
  stream.push({ type: "done", reason: typeof reply === "string" ? "stop" : "toolUse", message });
  return stream;
}

function lastUserText(context: TranscriptContext) {
  const message = context.messages.findLast(message => message.role === "user");
  if (!message) return undefined;
  if (typeof message.content === "string") return message.content;
  return message.content.flatMap(part => part.type === "text" ? [part.text] : []).join("");
}

function waitForAbort(signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
}

describe("send_message interrupt with real Pi sessions", () => {
  for (const phase of ["streaming", "tool execution", "before_agent_start", "input", "agent_settled"] as const) {
    const duringSettlement = phase === "agent_settled";
    const title = duringSettlement ? "preserves a completed turn interrupted during agent_settled"
      : `cancels during ${phase} without starting a replacement before settlement`;
    it(title, { timeout: 10_000 }, async test => {
      const duringPreflight = phase === "input" || phase === "before_agent_start";
      const cwd = await mkdtemp(join(tmpdir(), "vela-pi-interrupt-"));
      const ready = Promise.withResolvers<void>();
      const releaseCleanup = Promise.withResolvers<void>();
      const oldAgentEnd = Promise.withResolvers<void>();
      const releaseAgentEnd = Promise.withResolvers<void>();
      const replacementReported = Promise.withResolvers<void>();
      const reports: AgentRootMessage[] = [];
      let root: AgentSession | undefined;
      let child: AgentSession | undefined;
      let control: AgentControl | undefined;
      test.after(async () => {
        releaseCleanup.resolve();
        releaseAgentEnd.resolve();
        await child?.abort();
        await control?.dispose();
        root?.dispose();
        await rm(cwd, { recursive: true, force: true });
      });

      const settingsManager = SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
      const modelRuntime = await ModelRuntime.create({ authPath: join(cwd, "auth.json"), modelsPath: null,
        allowModelNetwork: false, refreshOnCreate: false });
      modelRuntime.registerProvider("interrupt-fixture", { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions",
        apiKey: "synthetic-test-key", models: [{ id: "fixture", name: "Interrupt fixture", reasoning: false, input: ["text"],
          contextWindow: 8192, maxTokens: 1024, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] });
      const model = modelRuntime.getModel("interrupt-fixture", "fixture");
      assert.ok(model);
      async function makeSession(customTools: ToolDefinition[], factory?: ExtensionFactory) {
        const resourceLoader = new DefaultResourceLoader({ cwd, agentDir: cwd, settingsManager, noExtensions: true,
          noContextFiles: true, noSkills: true, noPromptTemplates: true, noThemes: true,
          extensionFactories: factory ? [{ name: "interrupt-gates", factory }] : [] });
        await resourceLoader.reload();
        const { session } = await createAgentSession({ cwd, agentDir: cwd, model, modelRuntime, settingsManager, resourceLoader,
          sessionManager: SessionManager.inMemory(cwd), noTools: "builtin", customTools });
        return session;
      }

      let toolSignal: AbortSignal | undefined;
      const gatedTool = defineTool({
        name: toolName, label: "Gated cleanup", description: "Wait for cancellation and complete cleanup", parameters: Type.Object({}),
        execute: async (_callId, _params, signal) => {
          assert.ok(signal);
          toolSignal = signal;
          ready.resolve();
          await waitForAbort(signal);
          await releaseCleanup.promise;
          throw signal.reason;
        },
      });
      const requests: Array<{ text: string | undefined; signal: AbortSignal; abortedAtEntry: boolean }> = [];
      const lifecycle: string[] = [];
      const turnOrigins: Array<string | undefined> = [];
      let toolFinished = false;
      let oldAgentEndReached = false;
      control = new AgentControl({ conversationId: rootId, host: {
        async createChildSession({ customTools }) {
          const session = await makeSession([...customTools, gatedTool], pi => {
            pi.on("input", async event => {
              if (phase !== "input" || event.text !== oldTask) return;
              ready.resolve();
              await releaseCleanup.promise;
            });
            pi.on("before_agent_start", async event => {
              if (phase !== "before_agent_start" || event.messageType !== "user" || event.prompt !== oldTask) return;
              ready.resolve();
              await releaseCleanup.promise;
            });
            pi.on("agent_end", async () => {
              if (duringSettlement || oldAgentEndReached) return;
              oldAgentEndReached = true;
              oldAgentEnd.resolve();
              await releaseAgentEnd.promise;
            });
            pi.on("agent_settled", async () => {
              if (!duringSettlement || lifecycle.includes("settled")) return;
              ready.resolve();
              await releaseCleanup.promise;
            });
          });
          child = session;
          session.subscribe(event => {
            if (event.type === "message_update" && phase === "streaming" && event.assistantMessageEvent.type === "text_delta") {
              ready.resolve();
            }
            if (event.type === "agent_start" || event.type === "agent_end") lifecycle.push(event.type);
            if (event.type === "agent_settled") lifecycle.push(event.aborted ? "aborted" : "settled");
          });
          session.agent.streamFunction = (model, context, options) => {
            const signal = options?.signal;
            assert.ok(signal);
            const text = lastUserText(context);
            requests.push({ text, signal, abortedAtEntry: signal.aborted });
            if (signal.aborted) {
              const stream = createAssistantMessageEventStream();
              const error = { ...assistant(model, ""), stopReason: "aborted" as const, errorMessage: "Aborted" };
              stream.push({ type: "error", reason: "aborted", error });
              return stream;
            }
            if (text === replacement) return complete(model, replacementAnswer);
            if (requests.length !== 1 || duringPreflight) return complete(model, "Unexpected work on the original task");
            if (duringSettlement) return complete(model, originalAnswer);
            if (phase === "tool execution") return complete(model, { type: "toolCall", id: "old-tool", name: toolName, arguments: {} });

            const stream = createAssistantMessageEventStream();
            const delta = "Partial output from the original task";
            const partial = assistant(model, delta);
            stream.push({ type: "start", partial });
            stream.push({ type: "text_delta", contentIndex: 0, delta, partial });
            void waitForAbort(signal).then(() => releaseCleanup.promise).then(() => {
              stream.push({ type: "error", reason: "aborted", error: { ...partial, stopReason: "aborted", errorMessage: "Aborted" } });
            });
            return stream;
          };
          return session;
        },
        deliverToRoot({ message }) {
          reports.push(message);
          if (requests.at(-1)?.text === replacement) replacementReported.resolve();
        },
        onAgentEvent({ event, rootToolCallId }) {
          if (event.type === "agent_start") turnOrigins.push(rootToolCallId);
          if (event.type === "tool_execution_end" && event.toolName === toolName) toolFinished = true;
        },
      } });
      root = await makeSession(control.createAgentTools(rootId));
      control.registerRoot(root);
      const target = control.spawn(rootId, { kind: "general", name: "interrupt-target", task: oldTask }, dispatchCallId);
      await ready.promise;
      assert.ok(child);
      assert.equal(child.isStreaming, phase !== "input" && !duringSettlement);
      const oldSignal = child.agent.signal;
      if (duringSettlement) {
        assert.equal(child.isIdle, true);
        assert.deepEqual(lifecycle, ["agent_start", "agent_end"], "the public agent_settled has not fired");
      }
      if (duringPreflight || duringSettlement) assert.equal(oldSignal, undefined);
      else assert.ok(oldSignal && !oldSignal.aborted);
      if (phase === "tool execution") assert.equal(toolSignal, oldSignal);
      const steer = test.mock.method(child.agent, "steer");

      let cancelledAtAck: boolean | undefined;
      root.subscribe(event => {
        if (event.type === "tool_execution_end" && event.toolCallId === interruptCallId) cancelledAtAck = oldSignal?.aborted;
      });
      root.agent.streamFunction = (model, context) => complete(model,
        context.messages.some(message => message.role === "toolResult" && message.toolCallId === interruptCallId)
          ? "Interrupt acknowledged"
          : { type: "toolCall", id: interruptCallId, name: "send_message",
            arguments: { agent_id: target.id, message: replacement, mode: "interrupt" } });
      await root.prompt("Interrupt the child task");
      const result = root.messages.find(message => message.role === "toolResult" && message.toolCallId === interruptCallId);
      assert.equal(result?.role, "toolResult");
      assert.equal(result.isError, false, JSON.stringify(result.content));
      const { details } = result;
      assert.ok(details && typeof details === "object" && "delivery" in details);
      if (!duringSettlement) assert.equal(details.delivery, "interrupt_requested");
      if (oldSignal) assert.equal(cancelledAtAck, true, "cancellation must reach the active SDK signal before acknowledgment");
      assert.equal(oldAgentEndReached, false, "the original cleanup gate is still held");
      assert.equal(toolFinished, false);
      assert.equal(requests.length, duringPreflight ? 0 : 1);
      assert.equal(reports.length, 0);

      releaseCleanup.resolve();
      if (!duringSettlement) {
        await oldAgentEnd.promise;
        assert.deepEqual(lifecycle, ["agent_start"], "the original agent_end listener is still pending");
        assert.equal(toolFinished, phase === "tool execution");
        assert.equal(reports.length, 0);
      }
      assert.equal(requests[0]?.abortedAtEntry, duringPreflight);
      assert.equal(requests[0]?.text, oldTask);
      for (const request of requests.slice(1)) {
        assert.equal(request.text, oldTask);
        assert.equal(request.signal, oldSignal);
        assert.equal(request.abortedAtEntry, true);
      }
      const oldRequestCount = requests.length;
      releaseAgentEnd.resolve();
      await replacementReported.promise;
      await child.waitForIdle();
      const answers = duringSettlement ? [originalAnswer, replacementAnswer] : [replacementAnswer];
      assert.deepEqual(reports.map(report => [report.kind, report.agentId, report.status]),
        answers.map(() => ["result", target.id, "completed"]));
      answers.forEach((answer, index) => assert.ok(reports[index]?.text.includes(answer)));
      assert.deepEqual(lifecycle, ["agent_start", "agent_end", duringSettlement ? "settled" : "aborted", "agent_start", "agent_end", "settled"]);
      assert.deepEqual(turnOrigins, [dispatchCallId, interruptCallId]);
      assert.equal(requests.length, oldRequestCount + 1);
      assert.equal(requests.at(-1)?.text, replacement);
      assert.notEqual(requests.at(-1)?.signal, requests[0]?.signal);
      assert.equal(requests.at(-1)?.abortedAtEntry, false);
      assert.equal(requests.at(-1)?.signal.aborted, false);
      assert.equal(steer.mock.callCount(), 0);
    });
  }
});

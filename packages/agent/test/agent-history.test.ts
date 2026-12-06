import { runningSummaryToolName } from "@vela/shared";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { lastAssistantModel, legacyAgentTranscript, normalizeStoredAgents, recoverLegacyAgents, type StoredAgent } from "../src/agent-history.ts";
import { ConversationStore } from "../src/conversation-store.ts";
import { createPersistedSession } from "../src/session-persistence.ts";
import { AgentRuntime, type RuntimeEvent } from "../src/runtime.ts";

function agent(overrides: Partial<StoredAgent> = {}): StoredAgent {
  return { id: "child", parentId: "root", path: "/root/test", name: "test", kind: "explore",
    status: "completed", depth: 1, task: "查 package.json", steps: [], mutated: false,
    finalText: "检查完成", error: null, createdAt: 1, updatedAt: 2, sessionFile: null,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, activeMs: 0, runningSince: null,
    pauseRequested: false, ...overrides };
}

describe("子代理模型的持久化", () => {
  it("保留派生时选的模型，丢弃格式不对的", () => {
    const [kept, bad, none] = normalizeStoredAgents([
      agent({ id: "a", path: "/root/a", model: { provider: "anthropic", modelId: "claude-haiku" } }),
      { ...agent({ id: "b", path: "/root/b" }), model: { provider: "anthropic" } },
      agent({ id: "c", path: "/root/c" }),
    ]);
    assert.deepEqual(kept?.model, { provider: "anthropic", modelId: "claude-haiku" });
    assert.equal(bad?.model, null);
    assert.equal(none?.model, null);
  });

  it("从子会话消息里读出最后一次实际用的模型", () => {
    const messages = [
      { role: "user", content: "x", timestamp: 1 },
      { role: "assistant", content: [], provider: "openai", model: "gpt-5", timestamp: 2 },
      { role: "assistant", content: [], provider: "anthropic", model: "claude-haiku", timestamp: 3 },
      { role: "user", content: "y", timestamp: 4 },
    ] as unknown as AgentMessage[];
    assert.deepEqual(lastAssistantModel(messages), { provider: "anthropic", modelId: "claude-haiku" });
    assert.equal(lastAssistantModel(messages.slice(0, 1)), null);
    assert.equal(lastAssistantModel([{ role: "assistant", content: [], timestamp: 1 }] as unknown as AgentMessage[]), null);
  });
});

describe("SDK assistant 来源事件", () => {
  for (const scope of ["main", "child"] as const) {
    it(`${scope}: 更新补齐实际模型，重复 token 不额外发送来源事件`, () => {
      const emitted: RuntimeEvent[] = [];
      const runtime = Object.assign(Object.create(AgentRuntime.prototype), {
        conversations: new Map(), toolStreams: new Map(), assistantModels: new Map(),
        trace: () => ({ capture: () => {} }),
        emit: (event: RuntimeEvent) => emitted.push(event),
      }) as {
        handlePiEvent(id: string, event: unknown): void;
        handleAgentPiEvent(id: string, agentId: string, event: unknown): void;
      };
      const send = (event: unknown) => scope === "main" ? runtime.handlePiEvent("c", event) : runtime.handleAgentPiEvent("c", "a", event);
      const message = { role: "assistant", content: [], model: "gpt-5.4", provider: "openai-codex" };
      send({ type: "message_start", message: { role: "assistant", content: [] } });
      for (let index = 0; index < 2; index++) send({ type: "message_update", message, assistantMessageEvent: { type: "thinking_delta", delta: "思考" } });
      send({ type: "message_end", message: { ...message, model: "deepseek-reasoner", provider: "custom-deepseek" } });
      const stream = scope === "main" ? emitted : emitted.flatMap(event => event.type === "agent_event" ? [event.event] : []);
      assert.deepEqual(stream.filter(event => ["assistant_start", "assistant_update", "assistant_end"].includes(event.type)).map(event => ({
        type: event.type, model: "model" in event ? event.model : undefined, provider: "provider" in event ? event.provider : undefined,
      })), [
        { type: "assistant_start", model: undefined, provider: undefined },
        { type: "assistant_update", model: "gpt-5.4", provider: "openai-codex" },
        { type: "assistant_end", model: "deepseek-reasoner", provider: "custom-deepseek" },
      ]);
    });
  }
});

it("only attributes successful child edit and write tool ends in the live stream", () => {
  const emitted: RuntimeEvent[] = [];
  const runtime = Object.assign(Object.create(AgentRuntime.prototype), {
    conversations: new Map(), agentToolArgs: new Map(),
    emit: (event: RuntimeEvent) => emitted.push(event),
  }) as { handleAgentPiEvent(id: string, agentId: string, event: AgentSessionEvent, rootToolCallId?: string): void };
  const calls = [
    { toolName: "edit", isError: false, rootToolCallId: "root-first" },
    { toolName: "write", isError: false, rootToolCallId: "root-next" },
    { toolName: "write", isError: true, rootToolCallId: "root-first" },
    { toolName: "read", isError: false, rootToolCallId: "root-next" },
    { toolName: "edit", isError: false },
  ];
  for (const [index, { toolName, isError, rootToolCallId }] of calls.entries()) {
    runtime.handleAgentPiEvent("conversation", "child", {
      type: "tool_execution_end", toolCallId: `call-${index}`, toolName, isError, result: { content: [], details: {} },
    }, rootToolCallId);
  }
  const ends = emitted.flatMap(event => event.type === "agent_event" && event.event.type === "tool_end" ? [event.event] : []);
  assert.deepEqual(ends.map(event => [event.toolName, event.isError, event.rootToolCallId]), [
    ["edit", false, "root-first"], ["write", false, "root-next"], ["write", true, undefined],
    ["read", false, undefined], ["edit", false, undefined],
  ]);
  assert.ok(ends.slice(2).every(event => !("rootToolCallId" in event)));
});

describe("子代理历史恢复", () => {
  it("真实 SDK 执行 spawn_agent 和 read 后，退出重启能恢复思考与完整工具正文", { timeout: 20_000 }, async () => {
    const dir = await mkdtemp(join(tmpdir(), "vela-harness-sdk-history-"));
    const runtimes: AgentRuntime[] = [];
    const failures: Error[] = [];
    const branchTurn = "核对分支中的子代理名称";
    const titles = { inProgress: "正在核对文件", completed: "已核对文件" };
    const markerCall = (id: string) => ({ index: 0, id, type: "function", function: { name: runningSummaryToolName, arguments: JSON.stringify(titles) } });
    let branchMessages = "";
    let expectMarkerTool = true;
    const server = createServer(async (request, response) => {
      try {
        let source = "";
        for await (const chunk of request) source += chunk;
        const body = JSON.parse(source);
        const isChild = Boolean(body.tools?.length) && !body.tools.some((tool: { function: { name: string } }) => tool.function.name === "write");
        const messages = JSON.stringify(body.messages);
        if (body.tools?.length) assert.equal(body.tools.some((tool: { function: { name: string } }) => tool.function.name === runningSummaryToolName), expectMarkerTool);
        if (!isChild && body.tools?.length && messages.includes(branchTurn)) branchMessages = messages;
        const calls = body.messages.flatMap((message: { tool_calls?: Array<{ function: { name: string } }> }) => message.tool_calls ?? []);
        let delta: Record<string, unknown>;
        let finish = "stop";
        if (isChild && !calls.some((call: { function: { name: string } }) => call.function.name === "read")) {
          delta = { role: "assistant", reasoning_content: "先读取持久化测试文件", tool_calls: [
            markerCall("child-stage"),
            { index: 1, id: "read-history", type: "function", function: { name: "read", arguments: JSON.stringify({ path: join(dir, "fixture.txt") }) } },
          ] };
          finish = "tool_calls";
        } else if (!isChild && body.tools?.length && !calls.some((call: { function: { name: string } }) => call.function.name === "spawn_agent")) {
          assert.match(messages, /Artistic subagent naming is enabled: choose a real person/);
          assert.match(messages, /different disciplines, cultures and eras/);
          delta = { role: "assistant", tool_calls: [
            markerCall("root-stage"),
            { index: 1, id: "spawn-history", type: "function", function: { name: "spawn_agent", arguments: JSON.stringify({ agent: "explore", name: "Herodotus", task: "读取 fixture.txt，汇报文件内容", fork: "all" }) } },
          ] };
          finish = "tool_calls";
        } else {
          delta = { role: "assistant", content: isChild ? "已读取：持久化工具输出" : "测试完成" };
        }
        response.writeHead(200, { "Content-Type": "text/event-stream" });
        const base = { id: "history-response", object: "chat.completion.chunk", created: 1, model: "history-test" };
        response.end([
          `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`,
          `data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: finish }] })}\n\n`,
          "data: [DONE]\n\n",
        ].join(""));
      } catch (error) {
        failures.push(error as Error);
        response.writeHead(500); response.end();
      }
    });
    try {
      await writeFile(join(dir, "fixture.txt"), "持久化工具输出");
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const runtime = new AgentRuntime({ cwd: dir, agentDir: dir }); runtimes.push(runtime);
      runtime.setRunningSummaryMode("smart");
      await runtime.createConversation(dir);
      await runtime.addModel({ providerId: "local-history-test", providerName: "Local test", modelId: "history-test", modelName: "Custom GPT alias",
        api: "openai-completions", baseUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: "local-test-key", reasoning: true,
        contextWindow: 32768, maxTokens: 4096 });
      const id = runtime.activeConversationId;
      assert.ok(id);
      const events: RuntimeEvent[] = [];
      const argsAtStart: unknown[] = [];
      runtime.subscribe(event => {
        events.push(event);
        if (event.type === "agent_event" && event.event.type === "tool_start" && event.event.toolName === "read") {
          argsAtStart.push(event.event.sourceEntryId && runtime.getToolCallRecord(id, event.event.toolCallId, event.agentId, event.event.sourceEntryId));
        }
      });
      await runtime.saveAgentSettings({ ...await runtime.getAgentSettings(), subagentNamingStyle: "artistic" });
      await runtime.prompt(id, "执行本地子代理测试");
      for (let i = 0; i < 300 && !runtime.getAgents(id).some((item) => item.kind !== "root" && item.status === "completed"); i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.deepEqual(failures, []);
      const child = runtime.getAgents(id).find((item) => item.kind !== "root");
      assert.equal(child?.status, "completed"); assert.ok(child);
      assert.equal(child.name, "Herodotus"); // The model's choice is used verbatim, not picked from a host list.
      assert.equal(child.path, `/root/${child.name}`);
      // Identical input text from two senders must retain distinct attribution.
      const input = "读取 fixture.txt，汇报文件内容";
      runtime.sendAgentMessage(id, child.id, input);
      await runtime.waitForIdle(id);
      const inputs = events.flatMap(event => event.type === "agent_event" && event.event.type === "user_message"
        ? [event.event] : []);
      const dispatch = events.find(event => event.type === "tool_end" && event.toolName === "spawn_agent");
      assert.ok(dispatch?.type === "tool_end");
      assert.deepEqual(inputs.map(message => [message.text, message.inputSender, message.rootToolCallId]), [
        [input, "/root", dispatch.toolCallId], [input, "user", undefined],
      ]);
      // 等主会话消费回传完成，模拟正常退出，避免仍有流式回调写入测试目录。
      for (let i = 0; i < 300 && runtime.getSnapshot().status === "streaming"; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      for (const scope of ["main", "child"] as const) {
        const stream = scope === "main" ? events : events.flatMap(event => event.type === "agent_event" ? [event.event] : []);
        const markers = stream.filter(event => event.type === "running_summary");
        assert.equal(markers.length, 1, JSON.stringify(stream.map(event => event.type)));
        assert.deepEqual(markers[0]?.summary, titles);
        assert.equal(markers[0]?.toolIndex, 0);
        assert.ok(stream.indexOf(markers[0]!) < stream.findIndex(event => event.type === "tool_start"));
        assert.ok(!stream.some(event => "toolName" in event && event.toolName === runningSummaryToolName));
        for (const type of ["assistant_start", "assistant_end"]) {
          const boundaries = stream.filter(event => event.type === type);
          assert.ok(boundaries.length > 0, `${scope}/${type}`);
          for (const event of boundaries) {
            assert.equal("model" in event ? event.model : undefined, "history-test");
            assert.equal("provider" in event ? event.provider : undefined, "local-history-test");
          }
        }
      }
      const rootEntryId = events.find(event => event.type === "tool_start" && event.toolCallId === dispatch.toolCallId);
      assert.ok(rootEntryId?.type === "tool_start" && rootEntryId.sourceEntryId);
      const rootCall = runtime.getToolCallRecord(id, dispatch.toolCallId, undefined, rootEntryId.sourceEntryId);
      const childCall = runtime.getToolCallRecord(id, "read-history", child.id);
      assert.equal((rootCall?.arguments as { task: string }).task, input);
      assert.deepEqual(childCall?.arguments, { path: join(dir, "fixture.txt") });
      assert.deepEqual(argsAtStart, [{ arguments: childCall?.arguments }]);
      assert.match(JSON.stringify(childCall?.result), /持久化工具输出/);
      assert.equal(runtime.getToolCallRecord(id, "read-history"), null);
      assert.equal(runtime.getToolCallRecord(id, dispatch.toolCallId, child.id), null);
      assert.equal(runtime.getToolCallRecord(id, "read-history", "unknown-agent"), null);
      runtime.dispose();
      const stored = JSON.parse(await readFile(join(dir, "conversations.json"), "utf8"));
      assert.ok(stored.conversations.find((item: { id: string }) => item.id === id).agents[0].sessionFile);
      const restarted = new AgentRuntime({ cwd: dir, agentDir: dir }); runtimes.push(restarted);
      await restarted.switchConversation(id);
      assert.deepEqual(restarted.getToolCallRecord(id, dispatch.toolCallId), JSON.parse(JSON.stringify(rootCall)));
      assert.deepEqual(restarted.getToolCallRecord(id, "read-history", child.id), JSON.parse(JSON.stringify(childCall)));
      assert.equal(restarted.getAgents(id).find(a => a.id === child.id)?.name, child.name);
      assert.ok(restarted.getAgentMessages(id, child.id).some(m => m.text === "执行本地子代理测试"), "SDK really forked the root input");
      assert.equal(restarted.getRunningSummaryMode(), "smart");
      assert.ok(restarted.getSnapshot(id).tools.includes(runningSummaryToolName));
      restarted.setRunningSummaryMode("off");
      expectMarkerTool = false;
      assert.ok(!restarted.getSnapshot(id).tools.includes(runningSummaryToolName));
      const restored = restarted.getAgentMessages(id, child.id, "owned");
      assert.ok(!restored.some(m => m.text === "执行本地子代理测试"));
      assert.deepEqual(restarted.getAgentMessages(id, id, "owned"), []);
      assert.ok(restored.some(m => m.tools.some(t => t.resultRecorded === true)));
      for (const [scope, transcript] of [["root", restarted.getMessages(id)], ["child", restored]] as const) {
        const phase = transcript.find(message => message.runningSummaries?.length);
        assert.deepEqual(phase?.runningSummaries, [{ id: scope + "-stage", toolIndex: 0, summary: titles }]);
        assert.equal(phase?.modelName, "Custom GPT alias");
        assert.ok(!transcript.some(message => message.tools.some(tool => tool.name === runningSummaryToolName)));
      }
      assert.ok(!child.steps.some(step => step.name === runningSummaryToolName));
      const requests = (await restarted.getTrace(id)).agentRequests ?? [];
      assert.ok(requests.some(r => r.agentId === child.id && restored.some(m => m.sourceTimestamp === r.startedAt)));
      assert.deepEqual(restored.filter(message => message.role === "user").map(message => [message.inputSender, message.rootToolCallId]), [
        ["/root", dispatch.toolCallId], ["user", undefined],
      ]);
      assert.ok(restored.some((message) => message.thinking === "先读取持久化测试文件"), JSON.stringify(restored));
      assert.ok(restored.some((message) => message.tools.some((tool) => tool.activity.body?.includes("持久化工具输出"))));
      assert.equal(restored.at(-1)?.text, "已读取：持久化工具输出");
      for (const message of [...restored, ...restarted.getMessages(id)].filter(message => message.role === "assistant")) {
        assert.equal(message.model, "history-test");
        assert.equal(message.provider, "local-history-test");
      }
      assert.equal(restarted.getAgents(id).find((item) => item.id === child.id)?.historyIncomplete, false);
      const branchId = (await restarted.branchConversation(id, 0)).id!;
      await restarted.prompt(branchId, branchTurn);
      assert.match(branchMessages, /These names are already in use: \[[^\]]*Herodotus/);
      assert.deepEqual(failures, []);
    } finally {
      runtimes.forEach((runtime) => runtime.dispose());
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("新进程在启动模型前即可读取完整历史，激活对话后仍保留嵌套代理与停止状态", async () => {
    const dir = await mkdtemp(join(tmpdir(), "vela-harness-history-"));
    let runtime: AgentRuntime | null = null;
    let restarted: AgentRuntime | null = null;
    try {
      const root = createPersistedSession(dir, join(dir, "sessions"));
      const child = createPersistedSession(dir, join(dir, "subagents", root.getSessionId()));
      root.appendMessage({ role: "assistant", content: [
        { type: "toolCall", id: "missing-result", name: "read", arguments: { path: "data", offset: 10, apiKey: "private-test-value" } },
        { type: "toolCall", id: "failed-result", name: "read", arguments: { path: "other", limit: 20 } },
      ], timestamp: 1 } as never);
      root.appendMessage({ role: "toolResult", toolCallId: "failed-result", toolName: "read", isError: true, timestamp: 2,
        content: [{ type: "text", text: "Denied: Bearer private-test-value" }], details: { reason: "denied" } } as never);
      child.appendMessage({ role: "user", content: "查 package.json", timestamp: 1 } as never);
      child.appendMessage({ role: "assistant", content: [
        { type: "thinking", thinking: "先读取文件" },
        { type: "toolCall", id: "read-1", name: "read", arguments: { path: "package.json" } },
      ], timestamp: 2 } as never);
      child.appendMessage({ role: "toolResult", toolCallId: "read-1", toolName: "read",
        content: [{ type: "text", text: '{"name":"vela-harness"}' }], isError: false, timestamp: 3 } as never);
      child.appendMessage({ role: "assistant", content: [{ type: "text", text: "检查完成" }],
        provider: "openai", model: "gpt-5", timestamp: 4 } as never);
      const store = new ConversationStore(join(dir, "conversations.json"));
      store.put({ id: root.getSessionId(), cwd: dir, title: "历史对话", createdAt: 1, updatedAt: 2,
        messageCount: 1, toolCallCount: 1, sessionFile: root.getSessionFile(), instructions: "", mode: "agent",
        plans: [], latestProposedPlanId: null, executionPlans: [], activeExecutionPlanId: null,
        goal: null, archivedAt: null, agents: [
          agent({ parentId: root.getSessionId(), sessionFile: child.getSessionFile() }),
          agent({ id: "nested", parentId: "child", path: "/root/test/nested", name: "nested", depth: 2,
            status: "running", finalText: null, steps: [{ id: "pending", name: "bash", summary: "ls", status: "running" }] }),
        ] });
      store.flushSync();

      runtime = new AgentRuntime({ cwd: dir, agentDir: dir });
      await runtime.getAgentSettings();
      assert.deepEqual(runtime.getAgents(root.getSessionId()).map((item) => item.status), ["completed", "aborted"]);
      const missing = runtime.getToolCallRecord(root.getSessionId(), "missing-result");
      assert.deepEqual(missing, { arguments: { path: "data", offset: 10, apiKey: "••••••••" } });
      const failed = runtime.getToolCallRecord(root.getSessionId(), "failed-result");
      assert.deepEqual(failed?.arguments, { path: "other", limit: 20 });
      assert.deepEqual(failed?.result, { role: "toolResult", toolCallId: "failed-result", toolName: "read", isError: true, timestamp: 2,
        content: [{ type: "text", text: "Denied: Bearer ••••••••" }], details: { reason: "denied" } });
      // 没存模型的旧记录从子会话文件补回实际用过的模型；没有会话文件的补不了。
      assert.deepEqual(runtime.getAgents(root.getSessionId()).map((item) => item.model), [{ provider: "openai", modelId: "gpt-5" }, null]);
      // Untagged old files remain available to chat, but are not proof of ownership for trace.
      assert.deepEqual(runtime.getAgentMessages(root.getSessionId(), "child", "owned"), []);
      const transcript = runtime.getAgentMessages(root.getSessionId(), "child");
      assert.equal(transcript[0]?.text, "查 package.json");
      assert.equal(transcript[1]?.thinking, "先读取文件");
      assert.equal(transcript[1]?.tools[0]?.activity.body, '{"name":"vela-harness"}');
      assert.equal(transcript.at(-1)?.text, "检查完成");
      assert.equal(runtime.getAgentMessages(root.getSessionId(), "unknown").length, 0);

      const emitted: string[][] = [];
      runtime.subscribe((event) => { if (event.type === "agents") emitted.push(event.agents.map((item) => item.id)); });
      await runtime.switchConversation(root.getSessionId());
      assert.ok(emitted.some((ids) => ids.includes("child") && ids.includes("nested")));
      assert.equal(runtime.getAgents(root.getSessionId()).find((item) => item.id === "nested")?.parentId, "child");
      assert.equal(runtime.getAgents(root.getSessionId()).find((item) => item.id === "nested")?.steps[0]?.status, "error");
      assert.equal(runtime.getAgentMessages(root.getSessionId(), "child").at(-1)?.text, "检查完成");
      runtime.dispose();
      runtime = null;
      // 再次退出、启动不会把历史列表覆盖为只有 root。
      restarted = new AgentRuntime({ cwd: dir, agentDir: dir });
      await restarted.getAgentSettings();
      assert.equal(restarted.getAgents(root.getSessionId()).length, 2);
      assert.equal(restarted.getAgentMessages(root.getSessionId(), "child")[1]?.thinking, "先读取文件");
    } finally {
      runtime?.dispose();
      restarted?.dispose();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("旧会话从 spawn、followup 与回传记录恢复任务、步骤和结论", () => {
    const messages = [
      { role: "assistant", content: [{ type: "toolCall", id: "spawn", name: "spawn_agent",
        arguments: { agent: "explore", task: "查旧会话", name: "test" } }], timestamp: 1 },
      { role: "toolResult", toolCallId: "spawn", toolName: "spawn_agent", content: [], timestamp: 2,
        details: { agentId: "child", path: "/root/test", kind: "explore", status: "idle" } },
      { role: "toolResult", toolCallId: "follow", toolName: "followup_task", content: [], timestamp: 3,
        details: { agentId: "child", path: "/root/test", kind: "explore", status: "completed",
          finalText: "旧代理结论", steps: [{ id: "read", name: "read", summary: "README.md", status: "done" }] } },
      { role: "custom", customType: "vela_agent_result", content: "自动回传结论", timestamp: 4,
        details: { agentId: "nested", path: "/root/test/nested", kind: "general", status: "completed" } },
    ] as unknown as AgentMessage[];
    const unrelated = { role: "toolResult", toolCallId: "other", toolName: "read", content: [], timestamp: 5,
      details: { agentId: "not-a-child", path: "/root/other", kind: "general" } } as unknown as AgentMessage;
    const recovered = recoverLegacyAgents([...messages, unrelated], "root");
    assert.deepEqual(recovered.map(agent => agent.id), ["child", "nested"]);
    assert.equal(recovered[0]?.task, "查旧会话");
    assert.equal(recovered[0]?.finalText, "旧代理结论");
    assert.equal(recovered[0]?.steps[0]?.summary, "README.md");
    assert.equal(recovered[1]?.parentId, "child");
    assert.equal(recovered[1]?.finalText, "自动回传结论");
    assert.equal(recovered[0]?.historyIncomplete, true);
    const transcript = legacyAgentTranscript(recovered[0]!);
    assert.equal(transcript[0]?.text, "查旧会话");
    assert.equal(transcript[1]?.tools[0]?.activity.path, "README.md");
    assert.equal(transcript[1]?.text, "旧代理结论");
    assert.equal(transcript[1]?.tools[0]?.activity.body, undefined);
  });

  it("恢复累计 token 和耗时，暂停中的代理进程退出后按已停止处理", () => {
    const [restored] = normalizeStoredAgents([agent({
      status: "paused", pauseRequested: true, runningSince: Date.now(), activeMs: 4200,
      usage: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1, total: 18 },
    })]);
    assert.equal(restored?.status, "aborted");
    assert.equal(restored?.pauseRequested, false);
    assert.equal(restored?.runningSince, null);
    assert.equal(restored?.activeMs, 4200);
    assert.deepEqual(restored?.usage, { input: 10, output: 5, cacheRead: 2, cacheWrite: 1, total: 18 });
    const [legacy] = normalizeStoredAgents([{ ...agent(), usage: undefined, activeMs: undefined }]);
    assert.deepEqual(legacy?.usage, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 });
    assert.equal(legacy?.activeMs, 0);
  });

  it("过滤损坏、重复和 root 节点，文件缺失仍能展示已有结论", async () => {
    assert.deepEqual(normalizeStoredAgents([null, { id: "broken" }, { ...agent(), kind: "root" }]), []);
    assert.equal(normalizeStoredAgents([agent(), agent()]).length, 1);
    const runtime = Object.assign(Object.create(AgentRuntime.prototype), {
      conversations: new Map([["root", { id: "root", storedAgents: [agent({ sessionFile: "/missing/session.jsonl" })] }]]),
    }) as AgentRuntime;
    assert.equal(runtime.getAgentMessages("root", "child").at(-1)?.text, "检查完成");
  });
});

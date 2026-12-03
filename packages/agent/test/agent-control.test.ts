import assert from "node:assert/strict";
import { setImmediate as nextEventLoopTurn } from "node:timers/promises";
import { describe, it } from "node:test";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { validateToolArguments, type ToolCall } from "@earendil-works/pi-ai";
import type { AgentSession, AgentSessionEvent, ToolDefinition } from "@earendil-works/pi-coding-agent";
import type { AgentStatus, CustomSubagentProfile, ModelRef, SubagentModelRef, SubagentLimits, SubagentNamingStyle } from "@vela/shared";
import {
  AgentControl,
  maxConcurrentAgents,
  selectForkMessages,
  type AgentControlHost,
  type AgentRootMessage,
  type AgentSessionRequest,
} from "../src/agent-control.ts";
import { artisticAgentName, artisticNamingPrompt } from "../src/subagent-naming.ts";
import { inputAttribution } from "../src/transcript.ts";

/** 只实现控制面用到的会话表面：prompt / subscribe / abort / dispose / messages / errorMessage。 */
class FakeSession {
  sessionFile: string | null = null;
  model: { provider: string; id: string } | undefined = undefined;
  readonly sessionManager = { getSessionFile: () => this.sessionFile };
  readonly messages: AgentMessage[] = [];
  readonly prompts: string[] = [];
  readonly agent = { state: { errorMessage: undefined as string | undefined } };
  responder: (text: string, session: FakeSession) => Promise<string> = async () => "做完了";
  disposed = false;
  aborted = false;
  private readonly listeners = new Set<(event: AgentSessionEvent) => void>();
  private release: (() => void) | null = null;

  asSession(): AgentSession {
    return this as unknown as AgentSession;
  }

  subscribe(listener: (event: AgentSessionEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async prompt(text: string): Promise<void> {
    this.prompts.push(text);
    const message = userMessage(text);
    this.emit({ type: "message_end", message });
    this.messages.push(message);
    const reply = await this.responder(text, this);
    this.messages.push({
      role: "assistant",
      content: [{ type: "text", text: reply }],
      timestamp: Date.now(),
    } as unknown as AgentMessage);
    for (const listener of this.listeners) listener({ type: "turn_end" } as AgentSessionEvent);
  }

  tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };

  getSessionStats(): { tokens: FakeSession["tokens"] } {
    return { tokens: { ...this.tokens } };
  }

  emit(event: AgentSessionEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  async abort(): Promise<void> {
    this.aborted = true;
    this.releaseBlockedPrompt();
  }

  dispose(): void {
    this.disposed = true;
  }

  /** 让 responder 一直挂起，直到 abort 或测试主动放行。 */
  blockUntilReleased(): Promise<void> {
    return new Promise((resolve) => {
      this.release = resolve;
    });
  }

  releaseBlockedPrompt(): void {
    this.release?.();
    this.release = null;
  }
}

class FakeHost implements AgentControlHost {
  readonly rootMessages: AgentRootMessage[] = [];
  readonly sessions = new Map<string, FakeSession>();
  readonly requests: AgentSessionRequest[] = [];
  readonly agentEvents: Array<Parameters<AgentControlHost["onAgentEvent"]>[0]> = [];
  readonly cancelledActivity: string[] = [];
  sessionFactory: ((input: AgentSessionRequest) => FakeSession) | null = null;

  cancelChildActivity(agentId: string): void {
    this.cancelledActivity.push(agentId);
  }

  async createChildSession(input: AgentSessionRequest): Promise<AgentSession> {
    this.requests.push(input);
    const session = this.sessionFactory?.(input) ?? new FakeSession();
    this.sessions.set(input.path, session);
    return session.asSession();
  }

  deliverToRoot(input: { conversationId: string; message: AgentRootMessage }): void {
    this.rootMessages.push(input.message);
  }

  onAgentEvent(input: Parameters<AgentControlHost["onAgentEvent"]>[0]): void {
    this.agentEvents.push(input);
  }
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  for (let index = 0; index < 400; index += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`等待超时: ${label}`);
}

function createControl(limits?: () => SubagentLimits, modelPool?: () => SubagentModelRef[]): { control: AgentControl; host: FakeHost; root: FakeSession } {
  const host = new FakeHost();
  const control = new AgentControl({ conversationId: "root-id", host, ...(limits ? { limits } : {}), ...(modelPool ? { modelPool } : {}) });
  const root = new FakeSession();
  control.registerRoot(root.asSession());
  return { control, host, root };
}

function userMessage(text: string): AgentMessage {
  return { role: "user", content: text, timestamp: 1 } as unknown as AgentMessage;
}

function assistantText(text: string): AgentMessage {
  return { role: "assistant", content: [{ type: "text", text }], timestamp: 2 } as unknown as AgentMessage;
}

function assistantCall(id: string): AgentMessage {
  return {
    role: "assistant",
    content: [{ type: "toolCall", id, name: "read", arguments: {} }],
    timestamp: 2,
  } as unknown as AgentMessage;
}

function toolResult(id: string): AgentMessage {
  return {
    role: "toolResult",
    toolCallId: id,
    toolName: "read",
    content: [{ type: "text", text: "ok" }],
    isError: false,
    timestamp: 3,
  } as unknown as AgentMessage;
}

describe("fork 选择", () => {
  const messages = [
    userMessage("第一轮"),
    assistantText("答一轮"),
    userMessage("第二轮"),
    assistantText("答二轮"),
    userMessage("第三轮"),
    assistantText("答三轮"),
  ];

  it("none 不继承，all 全量", () => {
    assert.deepEqual(selectForkMessages(messages, "none"), []);
    assert.equal(selectForkMessages(messages, "all").length, messages.length);
  });

  it("数字只取最近 N 轮", () => {
    const last = selectForkMessages(messages, 1);
    assert.equal(last.length, 2);
    assert.equal(last[0]?.role, "user");
    assert.equal(selectForkMessages(messages, 2).length, 4);
    assert.equal(selectForkMessages(messages, 0).length, 0);
    assert.equal(selectForkMessages(messages, 99).length, messages.length);
  });

  it("丢掉结尾未配对的工具调用", () => {
    const dangling = [userMessage("改文件"), assistantCall("call-1")];
    assert.deepEqual(selectForkMessages(dangling, "all"), [dangling[0]]);
    const resolved = [userMessage("改文件"), assistantCall("call-1"), toolResult("call-1")];
    assert.equal(selectForkMessages(resolved, "all").length, 3);
  });
});

describe("subagent naming", () => {
  it("varies the suggested perspective across callers and as the tree grows, but not on an unchanged turn", () => {
    const first = artisticNamingPrompt("root-id", 1);
    assert.equal(artisticNamingPrompt("root-id", 1), first);
    assert.notEqual(artisticNamingPrompt("root-id", 2), first);
    const freshTrees = Array.from({ length: 16 }, (_, index) => artisticNamingPrompt(`new-root-${index}`, 1));
    assert.ok(new Set(freshTrees).size > 1);
    assert.doesNotMatch(first, /\b(?:Hopper|Turing)\b/i);
  });

  it("preserves the chosen English or romanized spelling without inventing a missing or invalid namesake", () => {
    assert.equal(artisticAgentName(" Grace Hopper "), "Grace-Hopper");
    assert.equal(artisticAgentName("Ibn al-Haytham"), "Ibn-al-Haytham");
    assert.equal(artisticAgentName("O'Keeffe"), "O'Keeffe");
    for (const input of [undefined, "", "图灵", "图灵-Turing", "Ada/Lovelace", "123", "a".repeat(25)]) {
      assert.throws(() => artisticAgentName(input), /choose a real person whose work fits the task/);
    }
  });

  it("uses module and role names in practical mode and distinct namesakes across branches in artistic mode", () => {
    let style: SubagentNamingStyle = "practical";
    const control = new AgentControl({ conversationId: "root-id", host: new FakeHost(), namingStyle: () => style });
    control.registerRoot(new FakeSession().asSession());
    const spawn = (parent: string, name?: string) => control.spawn(parent, { kind: "general", name, task: "Check the module" });
    const module = spawn("root-id", "Payment API");
    assert.equal(module.name, "payment-api");
    assert.equal(spawn("root-id", "支付 模块").name, "implementation");
    assert.equal(spawn("root-id", "模块-123").name, "implementation-2");
    assert.equal(control.spawn("root-id", { kind: "explore", task: "查模块", name: "查阅" }).name, "research");
    assert.equal(spawn(module.id).name, "implementation");
    style = "artistic";
    const before = control.list().length;
    assert.throws(() => spawn("root-id"), /spawn_agent.name/);
    assert.equal(control.list().length, before);
    const artist = spawn("root-id", "Bi Sheng");
    assert.throws(() => spawn(module.id, "bi-sheng"), /already in use.*different person/);
    assert.equal(control.list().length, before + 1);
    const nested = spawn(module.id, "Aldus");
    assert.equal(artist.name, "Bi-Sheng");
    assert.equal(nested.name, "Aldus");
    assert.equal(artist.path, `/root/${artist.name}`);
    assert.equal(nested.path, `${module.path}/${nested.name}`);
    style = "practical";
    assert.equal(spawn("root-id", "test-review").name, "test-review");
    assert.equal(control.list().find(a => a.id === artist.id)?.name, artist.name);
    assert.equal(control.list().find(a => a.id === module.id)?.path, module.path);
  });
});

describe("agent 树", () => {
  it("恢复节点时不自动运行；后续任务沿用历史文件且新代理避开旧路径", async () => {
    const { control, host } = createControl();
    host.sessionFactory = () => {
      const session = new FakeSession();
      session.sessionFile = "/tmp/child-history.jsonl";
      return session;
    };
    const info = control.spawn("root-id", { kind: "explore", task: "查文件", name: "history" });
    await waitFor(() => control.list().find((item) => item.id === info.id)?.status === "completed", "历史代理完成");
    const stored = control.storedAgents();
    assert.equal(stored[0]?.sessionFile, "/tmp/child-history.jsonl");
    control.dispose();

    const restoredHost = new FakeHost();
    const restored = new AgentControl({ conversationId: "root-id", host: restoredHost, restoredAgents: stored });
    restored.registerRoot(new FakeSession().asSession());
    assert.equal(restoredHost.requests.length, 0);
    assert.equal(restored.hasRunningChildren(), false);
    assert.equal(restored.list().find((item) => item.id === info.id)?.finalText, "做完了");
    await restored.followup("root-id", info.id, "继续检查", undefined);
    assert.equal(restoredHost.requests[0]?.sessionFile, "/tmp/child-history.jsonl");
    assert.deepEqual(restoredHost.requests[0]?.forkMessages, []);
    const next = restored.spawn("root-id", { kind: "explore", task: "新的检查", name: "history" });
    assert.equal(next.path, "/root/history-2");
    await waitFor(() => restored.list().find((item) => item.id === next.id)?.status === "completed", "新代理完成");
    restored.dispose();
  });

  it("spawn 立即返回标识，完成后把结论投递给 root", async () => {
    const { control, host } = createControl();
    const info = control.spawn("root-id", { kind: "explore", task: "查启动流程", name: "startup" });
    assert.equal(info.path, "/root/startup");
    assert.equal(info.depth, 1);
    assert.equal(info.status, "idle");
    assert.equal(control.list().length, 2);

    await waitFor(() => control.list().find((agent) => agent.id === info.id)?.status === "completed", "子代理完成");
    const agent = control.list().find((item) => item.id === info.id);
    assert.equal(agent?.finalText, "做完了");
    assert.equal(host.rootMessages.length, 1);
    assert.equal(host.rootMessages[0]?.kind, "result");
    assert.equal(host.rootMessages[0]?.path, "/root/startup");
    assert.match(host.rootMessages[0]?.text ?? "", /做完了/);
    // 子代理自己的会话事件按 agentId 透出，供右侧 Agent Pane 实时渲染。
    assert.ok(host.agentEvents.some((item) => item.agentId === info.id && item.event.type === "turn_end"));
    assert.ok(host.agentEvents.every((item) => item.conversationId === "root-id"));
    assert.equal(host.requests[0]?.agentId, info.id);
  });

  it("子代理可以继续派子代理，路径逐层累加", async () => {
    const { control, host } = createControl();
    const parent = control.spawn("root-id", { kind: "general", task: "做后端", name: "backend" });
    const child = control.spawn(parent.id, { kind: "explore", task: "查数据库", name: "database" });
    assert.equal(child.path, "/root/backend/database");
    assert.equal(child.depth, 2);
    await waitFor(
      () => control.list().filter((agent) => agent.kind !== "root").every((agent) => agent.status === "completed"),
      "两层子代理完成",
    );
    assert.equal(host.requests.length, 2);
    assert.equal(host.requests[1]?.parentPath, "/root/backend");
  });

  it("超过最大深度和数量时拒绝继续创建", () => {
    const { control } = createControl();
    const first = control.spawn("root-id", { kind: "general", task: "一层", name: "a" });
    const second = control.spawn(first.id, { kind: "general", task: "两层", name: "b" });
    const third = control.spawn(second.id, { kind: "general", task: "三层", name: "c" });
    assert.throws(() => control.spawn(third.id, { kind: "explore", task: "四层" }), /嵌套/);
  });

  it("子代理总数上限跨所有层级，改动后立即生效", () => {
    const limits: SubagentLimits = { maxSubagents: 3, allowNested: true };
    const { control } = createControl(() => limits);
    const a = control.spawn("root-id", { kind: "general", task: "一", name: "a" });
    control.spawn(a.id, { kind: "general", task: "二", name: "b" });
    control.spawn("root-id", { kind: "general", task: "三", name: "c" });
    assert.throws(() => control.spawn("root-id", { kind: "general", task: "四" }), /最多同时存在 3 个子代理/);
    assert.throws(() => control.spawn(a.id, { kind: "general", task: "四" }), /最多同时存在 3 个子代理/);
    limits.maxSubagents = 4;
    control.spawn("root-id", { kind: "general", task: "四", name: "d" });
  });

  it("上限只算未结束的子代理，完成或停止后可以继续派生", async () => {
    const { control, host } = createControl(() => ({ maxSubagents: 2, allowNested: true }));
    const a = control.spawn("root-id", { kind: "general", task: "一", name: "a" });
    control.spawn("root-id", { kind: "general", task: "二", name: "b" });
    assert.throws(() => control.spawn("root-id", { kind: "general", task: "三" }), /最多同时存在 2 个子代理/);
    await waitFor(
      () => control.list().filter((agent) => agent.kind !== "root").every((agent) => agent.status === "completed"),
      "前两个完成",
    );

    host.sessionFactory = () => {
      const session = new FakeSession();
      session.responder = async (_text, self) => {
        await self.blockUntilReleased();
        return "停下了";
      };
      return session;
    };
    const c = control.spawn("root-id", { kind: "general", task: "三", name: "c" });
    control.spawn(a.id, { kind: "general", task: "四", name: "d" });
    assert.equal(control.list().filter((agent) => agent.kind !== "root").length, 4);
    assert.throws(() => control.spawn("root-id", { kind: "general", task: "五" }), /最多同时存在 2 个子代理/);

    await waitFor(() => control.list().find((agent) => agent.id === c.id)?.status === "running", "c 开始运行");
    control.abortAll();
    await waitFor(
      () => control.list().filter((agent) => agent.kind !== "root").every((agent) => !["idle", "running"].includes(agent.status)),
      "全部停止",
    );
    control.spawn("root-id", { kind: "general", task: "五", name: "e" });
  });

  it("上限为 0 时不允许创建子代理", () => {
    const { control } = createControl(() => ({ maxSubagents: 0, allowNested: true }));
    assert.throws(() => control.spawn("root-id", { kind: "general", task: "x" }), /不允许创建子代理/);
  });

  it("动态关闭派生同时限制根与子代理，不停止已有代理，重新开启恢复数量与嵌套限制", async (t) => {
    const limits: SubagentLimits = { maxSubagents: 3, allowNested: true };
    const { control, host } = createControl(() => limits);
    t.after(() => control.dispose());
    host.sessionFactory = () => {
      const session = new FakeSession();
      session.responder = async (_text, self) => {
        await self.blockUntilReleased();
        return "完成";
      };
      return session;
    };
    const parent = control.spawn("root-id", { kind: "general", task: "继续运行", name: "parent" });
    await waitFor(() => control.list().find(agent => agent.id === parent.id)?.status === "running", "已有代理开始运行");
    const session = host.sessions.get(parent.path)!;
    limits.maxSubagents = 0;
    assert.throws(() => control.spawn("root-id", { kind: "general", task: "不应创建" }), /不允许创建子代理/);
    assert.throws(() => control.spawn(parent.id, { kind: "general", task: "不应创建" }), /不允许创建子代理/);
    assert.equal(host.requests.length, 1);
    assert.equal(control.list().find(agent => agent.id === parent.id)?.status, "running");
    assert.equal(session.aborted, false);
    assert.equal(session.disposed, false);

    limits.maxSubagents = 3;
    control.spawn(parent.id, { kind: "general", task: "恢复嵌套", name: "child" });
    control.spawn("root-id", { kind: "general", task: "恢复主代理派生", name: "sibling" });
    assert.throws(() => control.spawn("root-id", { kind: "general", task: "仍受原数量限制" }), /最多同时存在 3 个子代理/);
    limits.maxSubagents = 0;
    limits.allowNested = false;
    assert.throws(() => control.spawn(parent.id, { kind: "general", task: "仍禁嵌套" }), /不允许子代理再创建子代理/);
    limits.maxSubagents = 4;
    assert.throws(() => control.spawn(parent.id, { kind: "general", task: "仍禁嵌套" }), /不允许子代理再创建子代理/);
    control.spawn("root-id", { kind: "general", task: "允许主代理派生", name: "root-only" });
    control.abortAll();
  });

  it("关闭嵌套后只有主代理能创建子代理", () => {
    const limits: SubagentLimits = { maxSubagents: 16, allowNested: false };
    const { control } = createControl(() => limits);
    const a = control.spawn("root-id", { kind: "general", task: "一", name: "a" });
    control.spawn("root-id", { kind: "general", task: "二", name: "b" });
    assert.throws(() => control.spawn(a.id, { kind: "general", task: "三" }), /不允许子代理再创建子代理/);
    limits.allowNested = true;
    control.spawn(a.id, { kind: "general", task: "三", name: "c" });
  });

  it("explore 只能创建和联系 explore", () => {
    const { control } = createControl();
    const explorer = control.spawn("root-id", { kind: "explore", task: "查阅", name: "scan" });
    const editor = control.spawn("root-id", { kind: "general", task: "实现", name: "editor" });
    assert.throws(() => control.spawn(explorer.id, { kind: "general", task: "改文件" }), /explore/);
    assert.throws(() => control.send(explorer.id, editor.path, "帮我改"), /explore/);
  });

  it("按路径、名字和 id 都能寻址", async () => {
    const { control } = createControl();
    const info = control.spawn("root-id", { kind: "general", task: "工作", name: "worker" });
    control.send("root-id", "/root/worker", "按路径");
    control.send("root-id", "worker", "按名字");
    control.send("root-id", info.id, "按 id");
    assert.throws(() => control.send("root-id", "missing", "hi"), /找不到/);
  });
});

describe("消息投递", () => {
  it("followup_task 等待并返回结论，不重复通知父代理", async () => {
    const { control, host } = createControl();
    const info = control.spawn("root-id", { kind: "general", task: "初版", name: "work" });
    const result = await control.followup("root-id", info.id, "再改一次", undefined);
    assert.equal(result.status, "completed");
    assert.match(result.text, /\/root\/work/);
    assert.match(result.text, /做完了/);
    assert.equal(result.agent.status, "completed");
    assert.equal(host.rootMessages.filter((message) => message.kind === "result").length, 1);
  });

  it("send_message 不阻塞，消息排进对方队列", async () => {
    const { control, host } = createControl();
    const parent = control.spawn("root-id", { kind: "general", task: "主任务", name: "app" });
    const child = control.spawn(parent.id, { kind: "general", task: "子任务", name: "db" });
    control.send(child.id, parent.path, "顺便看下索引");
    control.send(child.id, "/root", "报告一下");

    assert.equal(host.rootMessages.at(-1)?.kind, "message");
    assert.equal(host.rootMessages.at(-1)?.path, "/root/app/db");
    await waitFor(
      () => Boolean(host.sessions.get("/root/app")?.prompts.some((text) => text.includes("顺便看下索引"))),
      "父代理收到消息",
    );
  });

  it("用户直接发消息：先静默告知主代理，再排进子代理队列，结论照常回投", async () => {
    const { control, host } = createControl();
    const info = control.spawn("root-id", { kind: "general", task: "初版", name: "work" });
    await waitFor(() => host.rootMessages.some((message) => message.kind === "result"), "初版完成");
    host.rootMessages.length = 0;

    control.sendFromUser(info.id, "  换个思路  ");

    const notice = host.rootMessages[0];
    assert.equal(notice?.kind, "message");
    assert.equal(notice?.fromUser, true);
    assert.equal(notice?.path, "/root/work");
    assert.equal(notice?.text, "换个思路");
    await waitFor(() => host.rootMessages.some((message) => message.kind === "result"), "用户消息的结论回投");
    assert.deepEqual(host.sessions.get("/root/work")?.prompts.slice(-1), ["换个思路"]);
  });

  it("用户直接发消息：拒绝空消息、历史子代理和不存在的目标", async () => {
    const { control } = createControl();
    const info = control.spawn("root-id", { kind: "general", task: "初版", name: "work" });
    assert.throws(() => control.sendFromUser(info.id, "   "), /不能为空/);
    assert.throws(() => control.sendFromUser("missing", "hi"), /不存在/);
    assert.throws(() => control.sendFromUser("root-id", "hi"), /主代理/);

    const restored = new AgentControl({
      conversationId: "root-id",
      host: createControl().host,
      restoredAgents: [{ ...info, id: "old", path: "/root/old", name: "old", historyIncomplete: true, status: "completed", sessionFile: null }],
    });
    assert.throws(() => restored.sendFromUser("old", "继续"), /无法继续/);
  });

  it("并发运行不超过上限，多余任务排队", async () => {
    const { control, host } = createControl();
    let running = 0;
    let maxRunning = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    host.sessionFactory = () => {
      const session = new FakeSession();
      session.responder = async () => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        await gate;
        running -= 1;
        return "done";
      };
      return session;
    };
    for (let index = 0; index < maxConcurrentAgents + 1; index += 1) {
      control.spawn("root-id", { kind: "explore", task: `任务 ${index}`, name: `job-${index}` });
    }
    await waitFor(() => running === maxConcurrentAgents, "并发槽位用满");
    assert.equal(maxRunning, maxConcurrentAgents);
    release();
    await waitFor(
      () => control.list().filter((agent) => agent.kind !== "root").every((agent) => agent.status === "completed"),
      "全部完成",
    );
    assert.ok(maxRunning <= maxConcurrentAgents);
  });

  it("父代理等待 worker 时让出并发槽位，满额的父代理不会把 worker 饿死", async () => {
    const { control, host } = createControl();
    host.sessionFactory = (request) => {
      const session = new FakeSession();
      session.responder = async (text) => {
        // worker 的结论会作为新消息回投父代理；只对初始任务派 worker，避免无限循环。
        if (!request.name.startsWith("parent-") || !text.startsWith("父任务")) return "worker 完成";
        const worker = control.spawn(request.agentId, { kind: "explore", task: "干活", name: "worker" });
        const result = await control.followup(request.agentId, worker.id, "开始", undefined);
        return `拿到：${result.text}`;
      };
      return session;
    };
    for (let index = 0; index < maxConcurrentAgents; index += 1) {
      control.spawn("root-id", { kind: "explore", task: `父任务 ${index}`, name: `parent-${index}` });
    }
    await waitFor(
      () => control.list().filter((agent) => agent.name.startsWith("parent-")).every((agent) => agent.status === "completed"),
      "父代理全部完成而不是互相等死",
    );
    assert.ok(control.list().filter((agent) => agent.name === "worker").every((agent) => agent.status === "completed"));
    // 槽位没有泄漏：再派满额加一个任务仍能全部跑完。
    for (let index = 0; index < maxConcurrentAgents + 1; index += 1) {
      control.spawn("root-id", { kind: "explore", task: `后续 ${index}`, name: `later-${index}` });
    }
    await waitFor(
      () => control.list().filter((agent) => agent.name.startsWith("later-")).every((agent) => agent.status === "completed"),
      "槽位归还后后续任务能跑完",
    );
  });

  it("followup_task 成环时拒绝后到的那个等待", async () => {
    const { control, host } = createControl();
    let openGate: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { openGate = resolve; });
    let aWaiting = false;
    let cycleError = "";
    const ids: Record<string, string> = {};
    host.sessionFactory = (request) => {
      const session = new FakeSession();
      session.responder = async () => {
        if (request.name === "a") {
          aWaiting = true;
          await control.followup(request.agentId, ids.b!, "来做事", undefined);
          return "a 完成";
        }
        await gate;
        try {
          await control.followup(request.agentId, ids.a!, "反过来等你", undefined);
        } catch (error) {
          cycleError = error instanceof Error ? error.message : String(error);
        }
        return "b 完成";
      };
      return session;
    };
    ids.b = control.spawn("root-id", { kind: "explore", task: "b", name: "b" }).id;
    ids.a = control.spawn("root-id", { kind: "explore", task: "a", name: "a" }).id;
    await waitFor(() => aWaiting, "a 开始等待 b");
    openGate();
    await waitFor(
      () => control.list().filter((agent) => agent.kind !== "root").every((agent) => agent.status === "completed"),
      "两个代理都完成而不是死锁",
    );
    assert.match(cycleError, /死锁/);
  });

  it("abortAll 停止运行中的子代理并清空排队任务", async () => {
    const { control, host } = createControl();
    host.sessionFactory = () => {
      const session = new FakeSession();
      session.responder = async (_text, current) => {
        await current.blockUntilReleased();
        return "没做完";
      };
      return session;
    };
    const info = control.spawn("root-id", { kind: "general", task: "慢任务", name: "slow" });
    await waitFor(() => control.list().find((agent) => agent.id === info.id)?.status === "running", "子代理开始运行");
    control.abortAll();
    await waitFor(() => control.list().find((agent) => agent.id === info.id)?.status === "aborted", "子代理已停止");
    assert.equal(host.rootMessages.filter((message) => message.status === "aborted").length, 0);
  });

  it("dispose 释放子会话并了结等待者", async () => {
    const { control, host } = createControl();
    host.sessionFactory = () => {
      const session = new FakeSession();
      session.responder = async (_text, current) => {
        await current.blockUntilReleased();
        return "没做完";
      };
      return session;
    };
    const info = control.spawn("root-id", { kind: "general", task: "慢任务", name: "slow" });
    await waitFor(() => host.sessions.has("/root/slow"), "子会话已创建");
    const pending = control.followup("root-id", info.id, "追加", undefined);
    // followup 排队后立刻释放整棵树，等待者应该拿到中止结果。
    control.dispose();
    const result = await pending;
    assert.equal(result.status, "aborted");
  });
});


function runAgentTool(tools: ToolDefinition[], name: string, callId: string, params: Record<string, string>) {
  const tool = tools.find(tool => tool.name === name);
  assert.ok(tool, name);
  return tool.execute(callId, params, undefined, undefined, undefined as never);
}

function childInputs(host: FakeHost, path: string) {
  return host.sessions.get(path)?.messages.flatMap(message => message.role === "user"
    ? [[message.content, inputAttribution(message).inputSender, inputAttribution(message).rootToolCallId]] : []);
}

describe("send_message delivery modes", () => {
  async function send(tools: ToolDefinition[], agentId: string, message: string, mode?: "queue" | "interrupt") {
    const pending = runAgentTool(tools, "send_message", `send-${message}`, {
      agent_id: agentId, message, ...(mode === undefined ? {} : { mode }),
    });
    const receipt = await Promise.race([pending, nextEventLoopTurn()]);
    assert.ok(receipt, `send_message must acknowledge ${message} without waiting for the recipient`);
    return receipt;
  }

  function textOf(result: Awaited<ReturnType<typeof runAgentTool>>): string {
    return result.content.map(item => item.type === "text" ? item.text : "").join("\n");
  }

  function assertDelivery(
    receipt: Awaited<ReturnType<typeof send>>,
    mode: "queue" | "interrupt",
    delivery: "queued" | "scheduled" | "paused" | "interrupt_requested",
    status: AgentStatus,
  ) {
    assert.deepEqual(
      [receipt.details.mode, receipt.details.delivery, receipt.details.status],
      [mode, delivery, status],
    );
  }

  it("requires mode in the tool declaration and defaults only missing legacy mode before Pi validation", async (context) => {
    const { control, host } = createControl();
    context.after(() => control.dispose());
    const child = control.spawn("root-id", { kind: "general", name: "worker", task: "initial" });
    await waitFor(() => host.rootMessages.some(message => message.kind === "result"), "initial turn completes");
    const tool = control.createAgentTools("root-id").find(tool => tool.name === "send_message");
    assert.ok(tool?.prepareArguments);
    const call: ToolCall = {
      type: "toolCall", name: tool.name, id: "legacy-send",
      arguments: { agent_id: child.id, message: "legacy message" },
    };
    assert.throws(() => validateToolArguments(tool, call), /mode/);
    const prepareAndValidate = (args: ToolCall["arguments"]) =>
      validateToolArguments(tool, { ...call, arguments: tool.prepareArguments!(args) });
    const prepared = prepareAndValidate(call.arguments);
    assert.deepEqual(prepared, { ...call.arguments, mode: "queue" });
    assert.equal(prepareAndValidate({ ...call.arguments, mode: "interrupt" }).mode, "interrupt");
    for (const mode of ["invalid", "", null]) {
      assert.throws(() => prepareAndValidate({ ...call.arguments, mode }), /mode/);
    }
    const receipt = await tool.execute(call.id, prepared, undefined, undefined, undefined as never);
    assertDelivery(receipt, "queue", "scheduled", "completed");
    await waitFor(() => host.rootMessages.length >= 2, "prepared legacy call completes");
    assert.deepEqual(host.sessions.get(child.path)?.prompts, ["initial", "legacy message"]);
  });

  it("queues legacy and explicit queue messages in one FIFO without aborting", async (context) => {
    const { control, host } = createControl();
    const initial = Promise.withResolvers<void>();
    context.after(() => {
      initial.resolve();
      return control.dispose();
    });
    const session = new FakeSession();
    session.responder = async (text) => {
      if (text === "initial") await initial.promise;
      return `done: ${text}`;
    };
    host.sessionFactory = () => session;
    const child = control.spawn("root-id", { kind: "general", name: "worker", task: "initial" });
    const tools = control.createAgentTools("root-id");
    await waitFor(() => session.prompts.length === 1, "initial prompt is gated");

    assertDelivery(await send(tools, child.id, "legacy-1"), "queue", "queued", "running");
    assertDelivery(await send(tools, child.path, "explicit", "queue"), "queue", "queued", "running");
    assertDelivery(await send(tools, child.id, "legacy-2"), "queue", "queued", "running");
    assert.equal(session.aborted, false);
    assert.deepEqual(session.prompts, ["initial"]);

    initial.resolve();
    await waitFor(() => host.rootMessages.length >= 4, "all four turns report to root");
    assert.deepEqual(session.prompts, ["initial", "legacy-1", "explicit", "legacy-2"]);
    assert.deepEqual(host.rootMessages.map(message => message.status), Array(4).fill("completed"));
    assert.equal(session.aborted, false);
  });

  for (const phase of ["output", "tool"] as const) {
    it(`interrupts an active ${phase} turn immediately, then drains a contiguous interrupt batch serially`, async (context) => {
      const { control, host } = createControl();
      const abortSignal = Promise.withResolvers<void>();
      const promptCleanup = Promise.withResolvers<void>();
      const abortCleanup = Promise.withResolvers<void>();
      context.after(() => {
        abortSignal.resolve();
        promptCleanup.resolve();
        abortCleanup.resolve();
        return control.dispose();
      });
      const session = new FakeSession();
      const abort = context.mock.method(session, "abort", async () => {
        abortSignal.resolve();
        await abortCleanup.promise;
      });
      const trace: string[] = [];
      const promptSession = session.prompt.bind(session);
      context.mock.method(session, "prompt", async (text: string) => {
        trace.push(`start:${text}`);
        await promptSession(text);
        trace.push(`end:${text}`);
      });
      const stage = phase === "output"
        ? { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "partial" } } as AgentSessionEvent
        : { type: "tool_execution_start", toolCallId: "held-call", toolName: "read", args: {} } satisfies AgentSessionEvent;
      session.responder = async (text) => {
        if (text === "initial") {
          session.emit(stage);
          await abortSignal.promise;
          trace.push(`abort:${phase}`);
          await promptCleanup.promise;
        }
        return `done: ${text}`;
      };
      host.sessionFactory = () => session;
      const child = control.spawn("root-id", { kind: "general", name: "worker", task: "initial" });
      const tools = control.createAgentTools("root-id");
      await waitFor(() => host.agentEvents.some(({ event }) => event.type === stage.type), `${phase} is in progress`);

      await send(tools, child.id, "normal-1", "queue");
      const first = await send(tools, child.id, "interrupt-1", "interrupt");
      assertDelivery(first, "interrupt", "interrupt_requested", "running");
      assert.match(textOf(first), /已请求打断/);
      assert.doesNotMatch(textOf(first), /已被打断|已打断|已停止|已中止/);
      assert.deepEqual(trace, ["start:initial", `abort:${phase}`]);
      assert.equal(abort.mock.callCount(), 1);

      const second = send(tools, child.id, "interrupt-2", "interrupt");
      const third = send(tools, child.id, "interrupt-3", "interrupt");
      await Promise.all([second, third]);
      await send(tools, child.id, "normal-2");
      assert.deepEqual(session.prompts, ["initial"], "pending cleanup must exclude every successor prompt");
      assert.equal(host.rootMessages.length, 0);

      promptCleanup.resolve();
      await nextEventLoopTurn();
      assert.deepEqual(trace, ["start:initial", `abort:${phase}`, "end:initial"]);
      assert.deepEqual(session.prompts, ["initial"], "abort cleanup must finish before the replacement starts");

      abortCleanup.resolve();
      const replies = ["interrupt-1", "interrupt-2", "interrupt-3", "normal-1", "normal-2"];
      await waitFor(() => host.rootMessages.length >= replies.length, "interrupts and queued messages have all finished");
      assert.deepEqual(session.prompts, ["initial", ...replies]);
      assert.deepEqual(trace, [
        "start:initial", `abort:${phase}`, "end:initial",
        ...replies.flatMap(text => [`start:${text}`, `end:${text}`]),
      ]);
      assert.equal(abort.mock.callCount(), 1, "only the original turn is aborted");
      assert.deepEqual(host.rootMessages.map(message => message.status), Array(replies.length).fill("completed"));
    });
  }

  it("schedules an interrupt at the completion edge without aborting the next turn", async (context) => {
    const { control, host } = createControl();
    const initial = Promise.withResolvers<void>();
    const returnFromPrompt = Promise.withResolvers<void>();
    const next = Promise.withResolvers<void>();
    context.after(() => {
      initial.resolve();
      returnFromPrompt.resolve();
      next.resolve();
      return control.dispose();
    });
    const session = new FakeSession();
    const prompt = session.prompt.bind(session);
    context.mock.method(session, "prompt", async (text: string) => {
      await prompt(text);
      if (text === "initial") {
        session.emit({ type: "agent_settled", aborted: false });
        await returnFromPrompt.promise;
      }
    });
    session.responder = async (text) => {
      await (text === "initial" ? initial.promise : next.promise);
      return `done: ${text}`;
    };
    host.sessionFactory = () => session;
    const child = control.spawn("root-id", { kind: "general", name: "worker", task: "initial" });
    const tools = control.createAgentTools("root-id");
    await waitFor(() => session.prompts.length === 1, "initial prompt starts");
    initial.resolve();
    await waitFor(() => host.agentEvents.some(({ event }) => event.type === "agent_settled"), "SDK settled but prompt has not returned");
    assertDelivery(await send(tools, child.id, "edge", "interrupt"), "interrupt", "scheduled", "running");
    assert.equal(session.aborted, false);
    assert.ok(!host.cancelledActivity.includes(child.id));
    assert.deepEqual(session.prompts, ["initial"]);

    returnFromPrompt.resolve();
    await waitFor(() => session.prompts.length === 2, "edge message begins its own turn");
    assert.equal(session.aborted, false);

    next.resolve();
    await waitFor(() => host.rootMessages.length >= 2, "both turns report successfully");
    assert.deepEqual(session.prompts, ["initial", "edge"]);
    assert.deepEqual(host.rootMessages.map(message => message.status), ["completed", "completed"]);
    assert.equal(session.aborted, false);

    assertDelivery(await send(tools, child.id, "idle", "interrupt"), "interrupt", "scheduled", "completed");
    await waitFor(() => host.rootMessages.length >= 3, "idle recipient handles the new message");
    assert.deepEqual(session.prompts, ["initial", "edge", "idle"]);
    assert.equal(host.rootMessages.at(-1)?.status, "completed");
    assert.equal(session.aborted, false);
  });

  it("receives messages while user-paused without aborting or resuming the recipient", async (context) => {
    const { control, host } = createControl();
    const approachTool = Promise.withResolvers<void>();
    const oldTool = context.mock.fn();
    const status = () => control.list().find(agent => agent.id === child.id)?.status;
    let resumed = false;
    context.after(() => {
      approachTool.resolve();
      if (!resumed && status() === "paused") control.resume(child.id);
      return control.dispose();
    });
    const session = new FakeSession();
    host.sessionFactory = ({ beforeToolCall }) => {
      assert.ok(beforeToolCall);
      session.responder = async (text) => {
        if (text === "initial") {
          await approachTool.promise;
          if (!await beforeToolCall()) return "tool skipped";
          oldTool();
        }
        return `done: ${text}`;
      };
      return session;
    };
    const child = control.spawn("root-id", { kind: "general", name: "worker", task: "initial" });
    const tools = control.createAgentTools("root-id");
    await waitFor(() => session.prompts.length === 1, "initial prompt is before the tool checkpoint");
    control.pause(child.id);
    assertDelivery(await send(tools, child.id, "also-paused", "queue"), "queue", "paused", "running");
    assertDelivery(await send(tools, child.id, "pause-pending", "interrupt"), "interrupt", "paused", "running");
    assert.equal(control.list().find(agent => agent.id === child.id)?.pauseRequested, true);
    assert.equal(session.aborted, false);
    approachTool.resolve();
    await waitFor(() => status() === "paused", "user pause is effective");

    assertDelivery(await send(tools, child.id, "while-paused", "interrupt"), "interrupt", "paused", "paused");
    assert.equal(status(), "paused");
    assert.equal(session.aborted, false);
    assert.deepEqual(session.prompts, ["initial"]);
    assert.equal(host.rootMessages.length, 0);

    control.resume(child.id);
    resumed = true;
    await waitFor(() => session.prompts.length >= 4 && !control.hasRunningChildren(), "received messages run after resume");
    assert.deepEqual(session.prompts, ["initial", "pause-pending", "while-paused", "also-paused"]);
    assert.equal(oldTool.mock.callCount(), 0, "the old turn must not execute its paused tool after resume");
    assert.equal(session.aborted, true);
    assert.equal(status(), "completed");
  });

  it("enforces caller permissions and refuses interrupts to root without affecting normal root delivery", async (context) => {
    const { control, host, root } = createControl();
    const release = Promise.withResolvers<void>();
    context.after(() => {
      release.resolve();
      return control.dispose();
    });
    host.sessionFactory = () => {
      const session = new FakeSession();
      session.responder = async () => {
        await release.promise;
        return "done";
      };
      return session;
    };
    const explorer = control.spawn("root-id", { kind: "explore", name: "reader", task: "explore" });
    const worker = control.spawn("root-id", { kind: "general", name: "worker", task: "work" });
    const readerTools = control.createAgentTools(explorer.id);
    const workerTools = control.createAgentTools(worker.id);
    await waitFor(() => host.sessions.get(worker.path)?.prompts.length === 1, "worker has a turn to protect");
    const session = host.sessions.get(worker.path)!;

    await assert.rejects(send(readerTools, worker.id, "forbidden", "interrupt"), /explore/);
    await assert.rejects(send(workerTools, worker.id, "self", "interrupt"), /自己/);
    await assert.rejects(send(workerTools, "/root", "no-root-interrupt", "interrupt"), /主代理|root/i);
    assert.equal(root.aborted, false);
    assert.equal(session.aborted, false);
    assert.deepEqual(host.rootMessages, []);

    await send(workerTools, "/root", "normal-root-message");
    assert.deepEqual(host.rootMessages.map(message => [message.kind, message.path, message.text]), [
      ["message", worker.path, "normal-root-message"],
    ]);
    release.resolve();
    await waitFor(() => host.rootMessages.some(message => message.kind === "result"), "protected worker finishes normally");
    assert.deepEqual(session.prompts, ["work"]);
    assert.equal(root.aborted, false);
  });

  it("interrupts only the recipient, not its running descendant", async (context) => {
    const { control, host } = createControl();
    const childGate = Promise.withResolvers<void>();
    context.after(() => {
      childGate.resolve();
      host.sessions.get("/root/parent")?.releaseBlockedPrompt();
      return control.dispose();
    });
    host.sessionFactory = ({ path }) => {
      const session = new FakeSession();
      session.responder = async (text) => {
        if (text === "parent task") await session.blockUntilReleased();
        if (path === "/root/parent/child") await childGate.promise;
        return `done: ${text}`;
      };
      return session;
    };
    const parent = control.spawn("root-id", { kind: "general", name: "parent", task: "parent task" });
    const child = control.spawn(parent.id, { kind: "general", name: "child", task: "child task" });
    await waitFor(() => host.sessions.get(child.path)?.prompts.length === 1, "descendant runs concurrently");
    const parentSession = host.sessions.get(parent.path)!;
    const childSession = host.sessions.get(child.path)!;
    const tools = control.createAgentTools("root-id");

    await send(tools, parent.id, "replacement", "interrupt");
    assert.equal(parentSession.aborted, true);
    await waitFor(() => host.rootMessages.some(message => message.text.includes("done: replacement")), "parent handles interrupt");
    assert.equal(childSession.aborted, false);
    assert.ok(!host.cancelledActivity.includes(child.id));
    assert.equal(control.list().find(agent => agent.id === child.id)?.status, "running");

    childGate.resolve();
    await waitFor(() => control.list().find(agent => agent.id === child.id)?.status === "completed", "descendant completes independently");
    assert.deepEqual(childSession.prompts, ["child task"]);
  });

  it("reports the active followup as interrupted, not replaced, and preserves queued work", async (context) => {
    const { control, host } = createControl();
    const cleanup = Promise.withResolvers<void>();
    const replacement = Promise.withResolvers<void>();
    const session = new FakeSession();
    context.after(() => {
      session.releaseBlockedPrompt();
      cleanup.resolve();
      replacement.resolve();
      return control.dispose();
    });
    session.responder = async (text) => {
      if (text === "active followup") {
        await session.blockUntilReleased();
        await cleanup.promise;
      }
      if (text === "replacement") await replacement.promise;
      return `done: ${text}`;
    };
    host.sessionFactory = () => session;
    const child = control.spawn("root-id", { kind: "general", name: "worker", task: "initial" });
    const tools = control.createAgentTools("root-id");
    await waitFor(() => host.rootMessages.some(message => message.kind === "result"), "initial turn completes");

    const active = runAgentTool(tools, "followup_task", "active", { agent_id: child.id, task: "active followup" });
    await waitFor(() => session.prompts.includes("active followup"), "followup is the active turn");
    const queued = runAgentTool(tools, "followup_task", "queued", { agent_id: child.id, task: "queued followup" });
    await send(tools, child.id, "queued message", "queue");
    await send(tools, child.id, "replacement", "interrupt");
    assert.equal(session.aborted, true);
    cleanup.resolve();

    await waitFor(() => session.prompts.includes("replacement"), "replacement starts but cannot finish");
    const interrupted = await Promise.race([active, nextEventLoopTurn()]);
    assert.ok(interrupted, "active followup must settle without waiting for the replacement result");
    assert.equal(interrupted.details.status, "aborted");
    assert.equal(interrupted.details.interrupted, true);
    assert.doesNotMatch(interrupted.details.finalText, /replacement/);
    assert.match(textOf(interrupted), /已被打断/);
    assert.doesNotMatch(textOf(interrupted), /done: (?:active followup|replacement)/);
    assert.deepEqual(session.prompts, ["initial", "active followup", "replacement"]);

    replacement.resolve();
    await waitFor(() => host.rootMessages.some(message => message.text.includes("done: queued message")), "queued message runs last");
    const completed = await Promise.race([queued, nextEventLoopTurn()]);
    assert.ok(completed, "queued followup must retain its own waiter");
    assert.equal(completed.details.status, "completed");
    assert.match(textOf(completed), /done: queued followup/);
    assert.deepEqual(session.prompts, ["initial", "active followup", "replacement", "queued followup", "queued message"]);
    assert.equal(host.rootMessages.length, 3);
  });
});

describe("子代理任务归属", () => {
  it("separates queued root calls and direct user inputs on the same child", async () => {
    const { control, host } = createControl();
    const first = Promise.withResolvers<void>();
    host.sessionFactory = () => {
      const session = new FakeSession();
      session.responder = async (text) => {
        if (text === "initial") await first.promise;
        session.emit({ type: "tool_execution_end", toolCallId: text, toolName: "write", isError: false, result: { content: [], details: {} } });
        return "done";
      };
      return session;
    };
    const tools = control.createAgentTools("root-id");
    await runAgentTool(tools, "spawn_agent", "root-spawn", { agent: "general", name: "work", task: "initial" });
    await waitFor(() => host.sessions.get("/root/work")?.prompts.length === 1, "initial task is running");
    await runAgentTool(tools, "send_message", "root-send", { agent_id: "/root/work", message: "message" });
    const child = control.list().find(agent => agent.path === "/root/work")!;
    control.sendFromUser(child.id, "direct");
    const followup = runAgentTool(tools, "followup_task", "root-followup", { agent_id: child.id, task: "followup" });
    first.resolve();
    await followup;
    assert.deepEqual(childInputs(host, child.path), [
      ["initial", "/root", "root-spawn"],
      ["message", "/root", "root-send"],
      ["direct", "user", undefined],
      ["followup", "/root", "root-followup"],
    ]);
    assert.deepEqual(host.agentEvents.flatMap(({ event, rootToolCallId }) => event.type === "tool_execution_end"
      ? [[event.toolCallId, rootToolCallId]] : []), [
      ["initial", "root-spawn"], ["message", "root-send"], ["direct", undefined], ["followup", "root-followup"],
    ]);
  });

  it("inherits dispatch and delayed automatic reports from the initiating task, not the current parent turn", async () => {
    const { control, host } = createControl();
    const workerGate = Promise.withResolvers<void>();
    const followupQueued = Promise.withResolvers<void>();
    const parentPath = "/root/parent";
    const workerPath = `${parentPath}/worker`;
    host.sessionFactory = ({ customTools, path }) => {
      const session = new FakeSession();
      session.responder = async (text) => {
        if (path === workerPath && text === "nested initial") await workerGate.promise;
        if (path === parentPath) {
          if (text === "initial") {
            await runAgentTool(customTools, "spawn_agent", "nested-spawn", { agent: "general", name: "worker", task: "nested initial" });
            await runAgentTool(customTools, "send_message", "nested-send", { agent_id: workerPath, message: "nested message" });
          } else if (text === "next root task") {
            const pending = runAgentTool(customTools, "followup_task", "nested-followup", { agent_id: workerPath, task: "nested followup" });
            followupQueued.resolve();
            await pending;
          } else if (text === "direct") {
            await runAgentTool(customTools, "send_message", "user-nested-send", { agent_id: workerPath, message: "nested direct" });
          }
        }
        return `done: ${text}`;
      };
      return session;
    };
    const tools = control.createAgentTools("root-id");
    await runAgentTool(tools, "spawn_agent", "root-first", { agent: "general", name: "parent", task: "initial" });
    await waitFor(() => host.rootMessages.some(message => message.path === parentPath && message.kind === "result"), "parent dispatched both tasks");
    await runAgentTool(tools, "send_message", "root-next", { agent_id: parentPath, message: "next root task" });
    await followupQueued.promise;
    workerGate.resolve();
    const parent = control.list().find(agent => agent.path === parentPath)!;
    await waitFor(() => childInputs(host, parentPath)?.length === 4, "older worker results return to the parent queue");
    control.sendFromUser(parent.id, "direct");
    await waitFor(() => childInputs(host, parentPath)?.length === 6, "unowned worker result returns to the parent");
    assert.deepEqual(childInputs(host, workerPath), [
      ["nested initial", parentPath, "root-first"],
      ["nested message", parentPath, "root-first"],
      ["nested followup", parentPath, "root-next"],
      ["nested direct", parentPath, undefined],
    ]);
    assert.deepEqual(childInputs(host, parentPath)?.map(([, sender, rootToolCallId]) => [sender, rootToolCallId]), [
      ["/root", "root-first"], ["/root", "root-next"], [workerPath, "root-first"], [workerPath, "root-first"],
      ["user", undefined], [workerPath, undefined],
    ]);
  });

  it("discards cancelled queued ownership before reusing the child", async () => {
    const { control, host } = createControl();
    host.sessionFactory = () => {
      const session = new FakeSession();
      session.responder = async (text) => {
        if (text === "initial") await session.blockUntilReleased();
        return "done";
      };
      return session;
    };
    const tools = control.createAgentTools("root-id");
    await runAgentTool(tools, "spawn_agent", "root-cancelled", { agent: "general", name: "work", task: "initial" });
    const child = control.list().find(agent => agent.path === "/root/work")!;
    await waitFor(() => host.sessions.get(child.path)?.prompts.length === 1, "initial task is running");
    const queued = runAgentTool(tools, "followup_task", "root-discarded", { agent_id: child.id, task: "discarded" });
    control.cancel(child.id);
    control.sendFromUser(child.id, "direct after cancel");
    await queued;
    await runAgentTool(tools, "followup_task", "root-fresh", { agent_id: child.id, task: "fresh" });
    assert.deepEqual(childInputs(host, child.path), [
      ["initial", "/root", "root-cancelled"],
      ["direct after cancel", "user", undefined],
      ["fresh", "/root", "root-fresh"],
    ]);
  });
});

it("Browser Host details-only failures mark child steps failed and potentially mutated", async () => {
  const { control } = createControl();
  const info = control.spawn("root-id", { kind: "general", task: "check UI", name: "browser" });
  await waitFor(() => control.list().find(agent => agent.id === info.id)?.status === "completed", "child complete");
  const internals = control as unknown as { agents: Map<string, unknown>; handleSessionEvent(agent: unknown, event: AgentSessionEvent): void };
  const managed = internals.agents.get(info.id)!;
  internals.handleSessionEvent(managed, { type: "tool_execution_start", toolCallId: "browser-call", toolName: "browser_repl", args: { code: "await tab.url()" } } as AgentSessionEvent);
  internals.handleSessionEvent(managed, { type: "tool_execution_end", toolCallId: "browser-call", toolName: "browser_repl", isError: false, result: { content: [{ type: "text", text: "Tab closed" }], details: { isError: true } } } as AgentSessionEvent);
  const child = control.list().find(agent => agent.id === info.id)!;
  assert.equal(child.steps.find(step => step.id === "browser-call")?.status, "error");
  assert.equal(child.mutated, true);
  control.dispose();
});

describe("单个子代理的暂停、继续与取消", () => {
  const info = (control: AgentControl, id: string) => control.list().find((agent) => agent.id === id)!;
  const running = (control: AgentControl) =>
    control.list().filter((agent) => agent.kind !== "root" && agent.status === "running").length;

  /** 子代理先等 gate，再过一次工具调用前的暂停点；被取消时返回「被取消」。 */
  function gatedHost(host: FakeHost): { openGate: () => void } {
    let openGate = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    host.sessionFactory = (request) => {
      const session = new FakeSession();
      session.responder = async () => {
        await gate;
        return (await request.beforeToolCall()) ? "做完了" : "被取消";
      };
      return session;
    };
    return { openGate };
  }

  it("暂停在下一次工具调用前生效，继续后跑完并停表", async () => {
    const { control, host } = createControl();
    const { openGate } = gatedHost(host);
    const agent = control.spawn("root-id", { kind: "general", task: "慢任务", name: "slow" });
    await waitFor(() => info(control, agent.id).status === "running", "开始运行");
    assert.notEqual(info(control, agent.id).runningSince, null);
    assert.equal(control.hasRunningChildren(), true);

    control.pause(agent.id);
    assert.equal(info(control, agent.id).status, "running");
    assert.equal(info(control, agent.id).pauseRequested, true);

    openGate();
    await waitFor(() => info(control, agent.id).status === "paused", "停在工具调用前");
    const paused = info(control, agent.id);
    assert.equal(control.hasRunningChildren(), true, "the paused child still owns a live turn");
    assert.equal(paused.pauseRequested, false);
    assert.equal(paused.runningSince, null);
    const frozen = paused.activeMs;
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(info(control, agent.id).activeMs, frozen, "暂停期间不计时");

    control.resume(agent.id);
    await waitFor(() => info(control, agent.id).status === "completed", "继续后完成");
    assert.equal(info(control, agent.id).runningSince, null);
    assert.equal(control.hasRunningChildren(), false);
    assert.equal(host.rootMessages.at(-1)?.status, "completed");
  });

  it("暂停期间让出并发槽位，继续时重新排队", async () => {
    const { control, host } = createControl();
    const { openGate } = gatedHost(host);
    const target = control.spawn("root-id", { kind: "general", task: "会被暂停", name: "target" });
    await waitFor(() => info(control, target.id).status === "running", "目标开始运行");
    control.pause(target.id);
    openGate();
    await waitFor(() => info(control, target.id).status === "paused", "目标已暂停");

    host.sessionFactory = () => {
      const session = new FakeSession();
      session.responder = async (_text, current) => {
        await current.blockUntilReleased();
        return "占位结束";
      };
      return session;
    };
    for (let index = 0; index < maxConcurrentAgents; index += 1) {
      control.spawn("root-id", { kind: "explore", task: `占位 ${index}`, name: `hold-${index}` });
    }
    await waitFor(() => running(control) === maxConcurrentAgents, "暂停的代理没有占着槽位");

    control.resume(target.id);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(info(control, target.id).status, "paused", "槽位满时继续要排队");
    for (const [path, session] of host.sessions) {
      if (path.includes("hold-")) await session.abort();
    }
    await waitFor(() => info(control, target.id).status === "completed", "拿到槽位后完成");
  });

  it("取消已暂停的代理：拦下工具调用，不回投父代理", async () => {
    const { control, host } = createControl();
    const { openGate } = gatedHost(host);
    const agent = control.spawn("root-id", { kind: "general", task: "要取消", name: "doomed" });
    await waitFor(() => info(control, agent.id).status === "running", "开始运行");
    control.pause(agent.id);
    openGate();
    await waitFor(() => info(control, agent.id).status === "paused", "已暂停");

    control.cancel(agent.id);
    await waitFor(() => info(control, agent.id).status === "aborted", "已取消");
    assert.equal(host.sessions.get("/root/doomed")?.aborted, true);
    assert.equal(host.rootMessages.length, 0);
    assert.equal(info(control, agent.id).runningSince, null);
  });

  it("取消连带后代，已完成的兄弟不受影响", async () => {
    const { control, host } = createControl();
    host.sessionFactory = (request) => {
      const session = new FakeSession();
      session.responder = async (_text, current) => {
        if (request.path === "/root/done") return "早就完成";
        await current.blockUntilReleased();
        return "没做完";
      };
      return session;
    };
    const done = control.spawn("root-id", { kind: "general", task: "已完成", name: "done" });
    await waitFor(() => info(control, done.id).status === "completed", "兄弟已完成");
    const parent = control.spawn("root-id", { kind: "general", task: "父", name: "parent" });
    await waitFor(() => info(control, parent.id).status === "running", "父开始运行");
    const child = control.spawn(parent.id, { kind: "general", task: "子", name: "child" });
    await waitFor(() => info(control, child.id).status === "running", "子开始运行");

    control.cancel(parent.id);
    await waitFor(
      () => info(control, parent.id).status === "aborted" && info(control, child.id).status === "aborted",
      "父子都已取消",
    );
    assert.equal(info(control, done.id).status, "completed");
    assert.equal(host.rootMessages.filter((message) => message.status === "aborted").length, 0);
  });

  it("状态不允许时拒绝操作", async () => {
    const { control } = createControl();
    const agent = control.spawn("root-id", { kind: "explore", task: "快任务", name: "quick" });
    await waitFor(() => info(control, agent.id).status === "completed", "完成");
    assert.throws(() => control.pause(agent.id), /正在运行/);
    assert.throws(() => control.resume(agent.id), /没有被暂停/);
    assert.throws(() => control.cancel(agent.id), /没有在运行/);
    assert.throws(() => control.pause("root-id"), /主代理/);
    assert.throws(() => control.cancel("missing"), /不存在/);
  });

  it("measures the child's output speed from its first delta, not the queue or tool runtime", async (t) => {
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const { control, host } = createControl();
    host.sessionFactory = () => {
      const session = new FakeSession();
      session.responder = async () => {
        session.emit({ type: "message_start", message: assistantText("") } as AgentSessionEvent);
        now = 8000;
        session.emit({ type: "message_update", assistantMessageEvent: { type: "thinking_delta", delta: "…" } } as AgentSessionEvent);
        now += 500;
        session.emit({ type: "message_end", message: { role: "assistant", usage: { output: 20 } } } as AgentSessionEvent);
        return "done";
      };
      return session;
    };
    const child = control.spawn("root-id", { kind: "general", task: "measure", name: "sample" });
    await waitFor(() => info(control, child.id).status === "completed", "child completed");
    assert.equal(info(control, child.id).outputSpeed, 40);
    assert.equal(info(control, "root-id").outputSpeed, undefined);
    const restored = new AgentControl({ host, conversationId: "root-id", restoredAgents: control.storedAgents() });
    assert.equal(info(restored, child.id).outputSpeed, 40);
  });

  it("按会话统计累计 token，并只计运行耗时", async () => {
    const { control, host } = createControl();
    host.sessionFactory = () => {
      const session = new FakeSession();
      session.responder = async (_text, current) => {
        current.tokens = { input: 900, output: 120, cacheRead: 3000, cacheWrite: 50, total: 4070 };
        current.emit({ type: "message_end", message: { role: "assistant", content: [] } } as unknown as AgentSessionEvent);
        await new Promise((resolve) => setTimeout(resolve, 25));
        return "统计完成";
      };
      return session;
    };
    const agent = control.spawn("root-id", { kind: "explore", task: "统计", name: "stats" });
    await waitFor(() => info(control, agent.id).usage.total === 4070, "token 实时刷新");
    assert.deepEqual(info(control, agent.id).usage, { input: 900, output: 120, cacheRead: 3000, cacheWrite: 50, total: 4070 });
    await waitFor(() => info(control, agent.id).status === "completed", "完成");
    const done = info(control, agent.id);
    assert.ok(done.activeMs >= 20, `耗时应覆盖运行片段，实际 ${done.activeMs}`);
    assert.equal(done.runningSince, null);
    assert.equal(control.storedAgents().find((item) => item.id === agent.id)?.usage.total, 4070);
  });
});

describe("子代理模型池", () => {
  const pool: ModelRef[] = [
    { provider: "anthropic", modelId: "claude-haiku" },
    { provider: "openrouter", modelId: "anthropic/claude-sonnet" },
  ];

  it("从池里选的模型写进节点并交给宿主建会话", async () => {
    const { control, host } = createControl(undefined, () => pool);
    const agent = control.spawn("root-id", { kind: "explore", task: "查一下", name: "scan", model: "anthropic/claude-haiku" });
    assert.deepEqual(agent.model, pool[0]);
    await waitFor(() => host.requests.length === 1, "建会话");
    assert.deepEqual(host.requests[0]?.model, pool[0]);
    await waitFor(() => control.list().find((item) => item.id === agent.id)?.status === "completed", "完成");
    assert.deepEqual(control.storedAgents().find((item) => item.id === agent.id)?.model, pool[0]);
  });

  it("checks the chosen effort for explicit and inherited models before starting a child", async () => {
    const ref: SubagentModelRef = { provider: "test", modelId: "scout", thinkingLevels: ["low", "high"] };
    const { control, host, root } = createControl(undefined, () => [ref]);
    root.model = { provider: ref.provider, id: ref.modelId };
    for (const model of [undefined, "test/scout"]) {
      const input = { kind: "explore" as const, task: "inspect", model };
      assert.throws(() => control.spawn("root-id", { ...input, thinkingLevel: "medium" }), /Allowed levels: low, high/);
      control.spawn("root-id", { ...input, thinkingLevel: "low" });
    }
    await waitFor(() => host.requests.length === 2, "create sessions");
    assert.deepEqual(host.requests.map(request => request.thinkingLevel), ["low", "low"]);
    assert.ok(control.storedAgents().every(agent => agent.thinkingLevel === "low"));
  });

  it("模型 id 里带斜杠也能匹配，唯一的纯 modelId 也行", async () => {
    const { control } = createControl(undefined, () => pool);
    assert.deepEqual(control.spawn("root-id", { kind: "explore", task: "a", model: "openrouter/anthropic/claude-sonnet" }).model, pool[1]);
    assert.deepEqual(control.spawn("root-id", { kind: "explore", task: "b", model: "claude-haiku" }).model, pool[0]);
  });

  it("没写 model 就沿用父代理，建好会话后记录实际用的模型", async () => {
    const { control, host } = createControl(undefined, () => pool);
    host.sessionFactory = () => Object.assign(new FakeSession(), { model: { provider: "openai", id: "gpt-5" } });
    const agent = control.spawn("root-id", { kind: "explore", task: "查", name: "plain" });
    assert.equal(agent.model, null);
    await waitFor(() => host.requests.length === 1, "建会话");
    assert.equal(host.requests[0]?.model, null);
    await waitFor(() => control.list().find((item) => item.id === agent.id)?.model != null, "记录模型");
    assert.deepEqual(control.storedAgents().find((item) => item.id === agent.id)?.model, { provider: "openai", modelId: "gpt-5" });
  });

  it("不在池里、或池为空时报错并列出可选项", () => {
    const { control } = createControl(undefined, () => pool);
    assert.throws(
      () => control.spawn("root-id", { kind: "explore", task: "x", model: "openai/gpt-5" }),
      /不在允许的子代理模型池里.*anthropic\/claude-haiku/,
    );
    const { control: closed } = createControl();
    assert.throws(() => closed.spawn("root-id", { kind: "explore", task: "x", model: "anthropic/claude-haiku" }), /没有开放子代理模型选择/);
    assert.equal(closed.list().length, 1);
  });

  it("每次派生前重新读取池子，设置改动立即生效", () => {
    let current: ModelRef[] = [];
    const { control } = createControl(undefined, () => current);
    assert.throws(() => control.spawn("root-id", { kind: "explore", task: "x", model: "anthropic/claude-haiku" }), /没有开放/);
    current = pool;
    assert.deepEqual(control.spawn("root-id", { kind: "explore", task: "x", model: "anthropic/claude-haiku" }).model, pool[0]);
  });
});

describe("custom subagent profiles", () => {
  it("applies current profiles to new agents and restores each existing agent's original permissions, prompt and model", async t => {
    const scout: CustomSubagentProfile = {
      id: "scout", name: "Code Scout", icon: "scout-avatar", description: "Investigate a code path.",
      permission: "explore", systemPrompt: "Quote relevant file paths.",
      model: { provider: "fixture", modelId: "fixed", thinkingLevel: "high" },
    };
    const builder: CustomSubagentProfile = {
      id: "builder", name: "Builder", icon: "builder-avatar", description: "",
      permission: "general", systemPrompt: "Implement the requested change.",
    };
    let profiles = [scout, builder];
    const host = new FakeHost();
    const control = new AgentControl({ conversationId: "root-id", host, customSubagents: () => profiles });
    control.registerRoot(new FakeSession().asSession());
    t.after(() => control.dispose());
    const child = control.spawn("root-id", {
      kind: "code scout", task: "Investigate", model: "unauthorized/override", thinkingLevel: "low",
    });
    const writer = control.spawn("root-id", { kind: builder.name, task: "Implement" });
    assert.equal(child.kind, "explore");
    assert.equal(child.path, "/root/code-scout");
    assert.deepEqual(child.customProfile, { name: scout.name, icon: scout.icon });
    assert.deepEqual(child.model, { provider: "fixture", modelId: "fixed" });
    assert.equal(child.thinkingLevel, "high");
    assert.throws(() => control.spawn(child.id, { kind: builder.name, task: "Write" }), /只能创建 explore/);
    assert.throws(() => control.send(child.id, writer.id, "Write"), /只能和 explore/);
    await waitFor(() => control.list().filter(info => info.kind !== "root").every(info => info.status === "completed"), "completion");
    assert.deepEqual(host.requests.find(request => request.agentId === child.id)?.customProfile, scout);
    const stored = control.storedAgents();
    profiles = [];
    assert.throws(() => control.spawn("root-id", { kind: scout.name, task: "Again" }), /Unknown subagent/);
    const resumedHost = new FakeHost();
    const resumed = new AgentControl({ conversationId: "root-id", host: resumedHost, restoredAgents: stored });
    resumed.registerRoot(new FakeSession().asSession());
    t.after(() => resumed.dispose());
    assert.throws(() => resumed.spawn(child.id, { kind: "general", task: "Write" }), /只能创建 explore/);
    await resumed.followup("root-id", child.id, "Continue", undefined);
    assert.deepEqual(resumedHost.requests[0]?.customProfile, scout);
    assert.deepEqual(resumed.list().find(info => info.id === child.id)?.customProfile, { name: scout.name, icon: scout.icon });
  });
});

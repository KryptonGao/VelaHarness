import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RunningSummaryMarker, ToolTrace } from "@vela/shared";
import { webChatMessages } from "../src/renderer/components/web-chat-messages.ts";
import type { UiMessage } from "../src/renderer/hooks/useSession.ts";
import {
  buildTurnItems,
  coherentActions,
  countFailedTools,
  groupAgentStream,
  groupCoherentItems,
  groupProcessItems,
  withoutRunningSummaries,
  runningStageHeading,
  type RunningStage,
  shouldFoldRun,
  type ProcessNode,
} from "../src/renderer/components/tool-sequence.ts";

function tool(name: string, id: string): ToolTrace {
  return { id, name, status: "done", activity: {} };
}

function message(id: string, parts: Partial<UiMessage> = {}): UiMessage {
  return { id, role: "assistant", model: "gpt-6.1", text: "", thinking: "", tools: [], ...parts };
}

function runToolIds(node: ProcessNode): string[] {
  return node.type === "run" ? node.tools.map((item) => item.id) : [];
}

describe("shouldFoldRun", () => {
  it("卡片模式达到 RUN_MIN 才折叠,紧凑模式超过 1 个就折叠", () => {
    assert.equal(shouldFoldRun(2, "card"), false);
    assert.equal(shouldFoldRun(3, "card"), true);
    assert.equal(shouldFoldRun(1, "compact"), false);
    assert.equal(shouldFoldRun(2, "compact"), true);
  });

  it("fold 为 none 时无论多少个都不折叠", () => {
    assert.equal(shouldFoldRun(3, "card", "none"), false);
    assert.equal(shouldFoldRun(10, "compact", "none"), false);
    assert.equal(shouldFoldRun(2, "compact", "position"), true);
  });
});

describe("buildTurnItems", () => {
  it("按界面顺序拍平思考、工具和正文", () => {
    const items = buildTurnItems([
      message("m1", { thinking: "先想", tools: [tool("bash", "b1")], text: "说得对" }),
    ]);
    assert.deepEqual(
      items.map((item) => item.kind),
      ["thinking", "tool", "text"],
    );
    assert.deepEqual(
      buildTurnItems([message("m2", { tools: [tool("read", "r1"), tool("edit", "e1")] })]).map((item) => item.kind === "tool" ? item.tool.id : item.kind),
      ["r1", "e1"],
    );
  });

  it("includeText 返回 false 的正文不进入序列", () => {
    const messages = [
      message("m1", { text: "过程说明", tools: [tool("bash", "b1")] }),
      message("m2", { text: "最终回复" }),
    ];
    const items = buildTurnItems(messages, { includeText: (item) => item.id !== "m2" });
    assert.deepEqual(
      items.map((item) => item.kind),
      ["tool", "text", "boundary"],
    );
  });
});

describe("groupAgentStream", () => {
  const messages = [
    message("u1", { role: "user", text: "任务" }),
    message("a1", { tools: [tool("bash", "b1")] }),
    message("a2", { tools: [tool("read", "r1")] }),
    message("u2", { role: "user", text: "继续" }),
    message("a3", { tools: [tool("edit", "e1")] }),
  ];

  it("position 把相邻助理消息合成一块,用户消息单独一块并打断", () => {
    assert.deepEqual(
      groupAgentStream(messages, "position").map((block) => [block.role, block.messages.map((item) => item.id)]),
      [
        ["user", ["u1"]],
        ["assistant", ["a1", "a2"]],
        ["user", ["u2"]],
        ["assistant", ["a3"]],
      ],
    );
  });

  it("message 和 none 保持每条消息一块", () => {
    for (const fold of ["message", "none"] as const) {
      assert.deepEqual(
        groupAgentStream(messages, fold).map((block) => block.messages.map((item) => item.id)),
        [["u1"], ["a1"], ["a2"], ["u2"], ["a3"]],
      );
    }
  });

  it("合并后的块能跨消息把相邻工具归入同一组", () => {
    const block = groupAgentStream(messages, "position")[1]!;
    const nodes = groupProcessItems(buildTurnItems(block.messages), "compact");
    assert.deepEqual(nodes.map((node) => node.type), ["run"]);
    assert.deepEqual(runToolIds(nodes[0]!), ["b1", "r1"]);
  });
});

describe("groupProcessItems", () => {
  it("跨 Assistant 消息合并相邻工具,不受消息边界打断", () => {
    const items = buildTurnItems([
      message("m1", { tools: [tool("bash", "b1"), tool("read", "r1")] }),
      message("m2", { tools: [tool("edit", "e1")] }),
    ]);
    const nodes = groupProcessItems(items, "card");
    assert.equal(nodes.length, 1);
    assert.equal(nodes[0]!.type, "run");
    assert.deepEqual(runToolIds(nodes[0]!), ["b1", "r1", "e1"]);
  });

  it("紧凑模式两个相邻工具就合并,卡片模式保持逐个展示", () => {
    const items = buildTurnItems([
      message("m1", { tools: [tool("bash", "b1")] }),
      message("m2", { tools: [tool("read", "r1")] }),
    ]);
    const compact = groupProcessItems(items, "compact");
    assert.deepEqual(compact.map((node) => node.type), ["run"]);
    assert.deepEqual(runToolIds(compact[0]!), ["b1", "r1"]);

    const card = groupProcessItems(items, "card");
    assert.deepEqual(card.map((node) => node.type), ["tool", "tool"]);
    assert.deepEqual(
      card.map((node) => (node.type === "tool" ? node.tool.id : node.id)),
      ["b1", "r1"],
    );
  });

  it("思考打断分组,前后工具各自成组", () => {
    const items = buildTurnItems([
      message("m1", { tools: [tool("bash", "b1"), tool("read", "r1"), tool("edit", "e1")] }),
      message("m2", { thinking: "换一步", tools: [tool("bash", "b2"), tool("read", "r2")] }),
      message("m3", { tools: [tool("edit", "e2"), tool("write", "w2")] }),
    ]);
    const nodes = groupProcessItems(items, "card");
    assert.deepEqual(nodes.map((node) => node.type), ["run", "thinking", "run"]);
    assert.deepEqual(runToolIds(nodes[0]!), ["b1", "r1", "e1"]);
    assert.deepEqual(runToolIds(nodes[2]!), ["b2", "r2", "e2", "w2"]);
  });

  it("可见正文打断分组", () => {
    const items = buildTurnItems([
      message("m1", { tools: [tool("bash", "b1"), tool("read", "r1")] }),
      message("m2", { text: "中间说明" }),
      message("m3", { tools: [tool("edit", "e1"), tool("write", "w1")] }),
    ]);
    const nodes = groupProcessItems(items, "compact");
    assert.deepEqual(nodes.map((node) => node.type), ["run", "text", "run"]);
  });

  it("交互卡片等不可折叠工具打断分组", () => {
    const items = buildTurnItems([
      message("m1", { tools: [tool("bash", "b1"), tool("read", "r1")] }),
      message("m2", { tools: [tool("submit_plan", "p1")] }),
      message("m3", { tools: [tool("edit", "e1"), tool("write", "w1")] }),
    ]);
    const nodes = groupProcessItems(items, "compact");
    assert.deepEqual(nodes.map((node) => node.type), ["run", "tool", "run"]);
    assert.equal(nodes[1]!.type === "tool" && nodes[1]!.tool.id, "p1");
  });
});

describe("countFailedTools", () => {
  it("counts only tools that ended in error", () => {
    const failed: ToolTrace = { ...tool("bash", "b"), status: "error" };
    const running: ToolTrace = { ...tool("bash", "c"), status: "running" };
    assert.equal(countFailedTools([tool("read", "a"), failed, running, failed]), 2);
    assert.equal(countFailedTools([]), 0);
  });
});

describe("groupCoherentItems", () => {
  it("splits groups only at replies and keeps arrival order inside a group", () => {
    const nodes = groupCoherentItems(buildTurnItems([
      message("a", { thinking: "**First**\n\nbody", tools: [tool("read", "r1")] }),
      message("b", { thinking: "second without title", tools: [tool("edit", "e1")], text: "Reply one." }),
      message("c", { thinking: "**Third**\n\nbody", tools: [tool("bash", "b1")] }),
      message("d", { text: "Reply two." }),
    ]));
    assert.deepEqual(nodes.map((node) => node.type), ["group", "text", "group", "text"]);
    const first = nodes[0]!;
    assert.equal(first.type === "group" && first.id, "a");
    assert.deepEqual(
      first.type === "group" ? first.entries.map((entry) => entry.type === "tool" ? entry.tool.id : entry.id) : [],
      ["a", "r1", "b", "e1"],
    );
    const second = nodes[2]!;
    assert.deepEqual(second.type === "group" ? second.entries.map((entry) => entry.type) : [], ["thinking", "tool"]);
    assert.deepEqual(nodes.filter((node) => node.type === "text").map((node) => node.text), ["Reply one.", "Reply two."]);
  });

  it("keeps user interaction outside the collapsed log", () => {
    const nodes = groupCoherentItems(buildTurnItems([
      message("a", { tools: [tool("ask_user_question", "q"), tool("web_search", "w")] }),
    ]));
    assert.deepEqual(nodes.map(node => node.type), ["tool", "group"]);
    assert.equal(nodes[0]!.id, "q");
  });

  it("starts a new group after consecutive replies and ignores blank thinking", () => {
    const nodes = groupCoherentItems(buildTurnItems([
      message("a", { text: "One." }),
      message("b", { thinking: "   ", text: "Two." }),
      message("c", { tools: [tool("read", "r")] }),
    ]));
    assert.deepEqual(nodes.map((node) => node.type), ["text", "text", "group"]);
  });

  it("keeps the group id stable while entries are appended", () => {
    const early = groupCoherentItems(buildTurnItems([message("a", { thinking: "**One**\n\nx" })]));
    const later = groupCoherentItems(buildTurnItems([message("a", { thinking: "**One**\n\nx", tools: [tool("read", "r")] }), message("b", { tools: [tool("bash", "b1")] })]));
    assert.equal(early[0]!.id, later[0]!.id);
  });
});

describe("coherentActions", () => {
  const entries = (...names: string[]) => groupCoherentItems(buildTurnItems([
    message("m", { thinking: "t", tools: names.map((name, index) => tool(name, `t${index}`)) }),
  ])).flatMap((node) => node.type === "group" ? node.entries : []);

  it("lists edit, read, bash in a fixed order regardless of arrival", () => {
    assert.deepEqual(coherentActions(entries("bash", "read", "edit")), ["edit", "read", "bash"]);
  });

  it("counts write as edit and lists any other tool as used tools last", () => {
    assert.deepEqual(coherentActions(entries("write", "web_search", "grep")), ["edit", "tools"]);
    assert.deepEqual(coherentActions(entries("web_search", "bash")), ["bash", "tools"]);
    assert.deepEqual(coherentActions(groupCoherentItems(buildTurnItems([message("m", { thinking: "t" })])).flatMap((node) => node.type === "group" ? node.entries : [])), []);
  });

});

describe("show_visual sequence placement", () => {
  it("places show_visual after text on the same message and breaks coherent groups", () => {
    const items = buildTurnItems([
      message("m1", { tools: [tool("read", "r1"), tool("show_visual", "v1")], text: "这是当前弹窗样式：" }),
      message("m2", { tools: [tool("read", "r2")], text: "如上所示。" }),
    ]);
    assert.deepEqual(
      items.map((item) => item.kind === "tool" ? `tool:${item.tool.id}` : item.kind),
      ["tool:r1", "text", "tool:v1", "tool:r2", "text"],
    );

    const coherent = groupCoherentItems(items);
    assert.deepEqual(
      coherent.map((node) => node.type),
      ["group", "text", "visual", "group", "text"],
    );
  });
});

describe("running stages", () => {
  const review = { inProgress: "正在核对改动", completed: "已核对改动" };
  const testing = { inProgress: "Running tests", completed: "Ran tests" };
  const marker = (id: string, toolIndex: number, summary: RunningSummaryMarker["summary"] = review): RunningSummaryMarker =>
    ({ id, toolIndex, summary });
  const groups = (messages: UiMessage[]) => groupCoherentItems(buildTurnItems(messages)).filter(node => node.type === "group");

  it("groups by start position, with the same ids before and after late results and history restore", () => {
    const initial = [
      message("a", { runningSummaries: [marker("check", 0)], tools: [{ ...tool("bash", "first"), status: "running" }] }),
      message("b", { runningSummaries: [marker("test", 1, testing)], tools: [tool("read", "continued"), tool("bash", "last")] }),
    ];
    const completed = [
      { ...initial[0]!, tools: [{ ...initial[0]!.tools[0]!, status: "done" as const, resultRecorded: true, activity: { body: "late result" } }] },
      initial[1]!,
    ];
    for (const snapshot of [initial, completed, structuredClone(completed)]) {
      assert.deepEqual(groups(snapshot).map(g => [g.id, g.stage?.completed, g.entries.map(e => e.id)]), [
        ["stage:check", review.completed, ["first", "continued"]], ["stage:test", testing.completed, ["last"]],
      ]);
    }
    const updated = groups(completed)[0]!.entries[0]!;
    assert.ok(updated.type === "tool" && updated.tool.activity.body === "late result");
  });

  it("holds speculative edit previews outside marked groups until their real start", () => {
    const preview: ToolTrace = { ...tool("edit", "e"), status: "running", activity: { streaming: { added: 1, removed: 0 } } };
    const first = message("a", { runningSummaries: [marker("first", 0)], tools: [tool("bash", "one"), preview] });
    const next = { ...first, runningSummaries: [...first.runningSummaries!, marker("second", 1, testing)] };
    assert.deepEqual(groups([first]).map(g => g.entries.map(e => e.id)), [["one"]]);
    assert.deepEqual(groups([next]).map(g => g.entries.map(e => e.id)), [["one"], []]);
    const started = { ...preview, resultRecorded: false, activity: { path: "a.ts" } };
    assert.deepEqual(groups([{ ...next, tools: [first.tools[0]!, started] }]).map(g => g.entries.map(e => e.id)), [["one"], ["e"]]);
    assert.deepEqual(groups([message("a", { tools: [preview] })])[0]!.entries.map(e => e.id), ["e"]);
  });

  it("a repeated goal keeps its marker id, and thinking alone never creates a stage", () => {
    const result = groups([
      message("thought", { thinking: "**Checking changes**" }),
      message("mark", { runningSummaries: [marker("first", 0)] }),
      message("work", { tools: [tool("bash", "b")] }),
      message("again", { runningSummaries: [marker("repeat", 0)], tools: [tool("read", "r")] }),
    ]);
    assert.deepEqual(result.map(g => g.stage?.id), [undefined, "first"]);
    assert.deepEqual(result[1]!.entries.map(e => e.id), ["b", "r"]);
  });

  it("invalid markers and unmarked older transcripts use fallback groups", () => {
    const first = message("a", { runningSummaries: [marker("check", 0)], tools: [tool("read", "r")] });
    const unknownField = { ...review, extra: "outside the tool schema" };
    for (const invalid of [marker("broken", 0, null), marker("bad", 0, { inProgress: "", completed: "done" }), marker("extra", 0, unknownField), marker("bad", 8)]) {
      const next = message("b", { runningSummaries: [invalid], tools: [tool("bash", "b")] });
      assert.deepEqual(groups([first, next]).map(g => g.stage?.id), ["check", undefined]);
    }
    assert.equal(groups([message("old", { thinking: "**Test**", tools: [tool("bash", "b")] })])[0]!.stage, undefined);
  });

  it("ends a stage at visible or externally rendered text, native cards, user turns and source changes", () => {
    const first = message("a", { runningSummaries: [marker("check", 0)], tools: [tool("read", "r")] });
    const later = message("c", { tools: [tool("edit", "e")] });
    for (const boundary of [
      message("b", { text: "Visible" }), message("b", { role: "user" }), message("b", { model: "deepseek" }),
      message("b", { provider: "custom", model: first.model }), message("b", { planIds: ["plan"] }),
      message("b", { tools: [tool("ask_user_question", "q")] }), message("b", { tools: [tool("show_visual", "v")] }),
    ]) {
      const nodes = groupCoherentItems(buildTurnItems([first, boundary, later], { includeText: () => false }));
      assert.deepEqual(nodes.filter(node => node.type === "group").map(g => g.stage?.id), ["check", undefined]);
    }
    assert.deepEqual(groups([{ ...first, turnStartedAt: 100 }, { ...later, turnStartedAt: 200 }]).map(g => g.stage?.id), ["check", undefined]);
    assert.deepEqual(groups([{ ...first, model: "deepseek" }]).map(g => g.stage?.id), [undefined]);
    assert.deepEqual(groups([{ ...first, model: "internal", modelName: "GPT via custom provider" }]).map(g => g.stage?.id), ["check"]);
  });

  it("places visible prose between the calls that surrounded it in the same SDK message", () => {
    const notes = ["Starting. ", "Reviewed. ", "Testing."];
    const source = message("a", {
      text: notes.join(""), tools: [tool("read", "scan"), tool("bash", "test"), tool("edit", "unmarked")],
      runningSummaries: [marker("check", 0), marker("verify", 1, testing)],
      textPositions: [
        { end: notes[0]!.length }, { afterCallId: "scan", end: notes[0]!.length + notes[1]!.length },
        { afterCallId: "test", end: notes.join("").length },
      ],
    });
    const nodes = groupCoherentItems(buildTurnItems([source]));
    assert.deepEqual(nodes.map(n => n.type === "text" ? n.text : n.type === "group" ? n.stage?.id : n.type),
      [notes[0], "check", notes[1], "verify", notes[2], undefined]);
    assert.deepEqual(groups([{ ...source, textPositions: [{ afterCallId: "unknown", end: notes.join("").length }] }])
      .map(g => g.entries.map(e => e.id)), [["scan"], ["test", "unmarked"]]);
    const markerWithProse = message("b", { text: "Changing direction.", tools: [tool("read", "next")],
      runningSummaries: [marker("old", 0), marker("new", 0, testing)],
      textPositions: [{ afterCallId: "old", end: "Changing direction.".length }] });
    assert.deepEqual(groupCoherentItems(buildTurnItems([markerWithProse])).map(n => n.type === "group" ? n.stage?.id : n.type), ["text", "new"]);
  });

  it("preserves marked search/fetch results and adjusts marker positions after legacy web projection", () => {
    const source = message("a", { runningSummaries: [marker("web", 3)], tools: [
      tool("web_search", "old-a"), tool("web_search", "old-b"), tool("web_fetch", "hidden"),
      tool("web_search", "marked-a"), { ...tool("web_search", "marked-b"), status: "error" }, tool("web_fetch", "recorded"),
    ] });
    const view = webChatMessages([source]);
    assert.deepEqual(groups(view).map(g => [g.stage?.id, g.entries.map(e => e.id)]), [
      [undefined, ["old-a"]], ["web", ["marked-a", "marked-b", "recorded"]],
    ]);
    assert.equal(source.runningSummaries![0]!.toolIndex, 3);
    const fallback = webChatMessages([withoutRunningSummaries(source)]);
    assert.deepEqual(groups(fallback).map(g => [g.stage?.id, g.entries.map(e => e.id)]), [[undefined, ["old-a"]]]);
    assert.deepEqual(groups(view).map(g => g.stage?.id), [undefined, "web"]);
  });

  it("keeps prose anchored to an invisible marker in place in the fallback view", () => {
    const source = message("history", {
      tools: [tool("read", "one"), tool("read", "two")],
      runningSummaries: [marker("first", 0), marker("second", 1, testing)],
      text: "Before.Middle.", textPositions: [{ afterCallId: "first", end: 7 }, { afterCallId: "second", end: 14 }],
    });
    const view = withoutRunningSummaries(source);
    assert.equal(view.tools, source.tools);
    assert.deepEqual(buildTurnItems([view]).map(item => item.kind === "text" ? item.text : item.kind === "tool" ? item.tool.id : item.kind),
      ["Before.", "one", "Middle.", "two"]);
    assert.deepEqual(source.textPositions?.map(position => position.afterCallId), ["first", "second"]);
    assert.equal(source.runningSummaries?.length, 2);
    assert.equal(withoutRunningSummaries(view), view);
  });

  it("only uses the requested completed label when the recorded tools support its entire claim", () => {
    const stage: RunningStage = { id: "check", ...review };
    const shell: ToolTrace = { ...tool("bash", "bash"), activity: { command: "git diff --stat", body: "" }, resultRecorded: true };
    const heading = (tool: ToolTrace, state = { live: false, stopped: false }, label = stage) =>
      runningStageHeading(label, [{ type: "tool", tool, id: tool.id, messageId: "a" }], state);
    assert.deepEqual(heading(shell), { kind: "title", text: review.completed });
    assert.deepEqual(heading({ ...shell, resultRecorded: false }), { kind: "incomplete", count: 1 });
    assert.deepEqual(heading({ ...shell, status: "running" }), { kind: "incomplete", count: 1 });
    assert.deepEqual(heading({ ...shell, status: "running" }, { live: true, stopped: false }), { kind: "title", text: review.inProgress });
    assert.deepEqual(heading({ ...shell, status: "error" }, { live: true, stopped: false }), { kind: "failed", count: 1 });
    assert.deepEqual(heading(shell, { live: false, stopped: true }), { kind: "stopped", count: 1 });
    assert.deepEqual(runningStageHeading(stage, [], { live: false, stopped: false, failed: true }), { kind: "failed", count: 0 });
    assert.deepEqual(heading({ ...shell, activity: { command: "git commit -m update" } }, undefined,
      { ...stage, completed: "已提交并推送" }), { kind: "commands", count: 1 });
    const file = { ...tool("read", "a"), resultRecorded: true, activity: { path: "Sources/One.swift" } };
    assert.deepEqual(heading(file, undefined, { ...stage, completed: "Read files" }), { kind: "tools", count: 1 });
    assert.deepEqual(heading(file, undefined, { ...stage, completed: "Read one.swift" }), { kind: "tools", count: 1 });
    assert.deepEqual(heading(file, undefined, { ...stage, completed: "Read One.swift" }), { kind: "title", text: "Read One.swift" });
    for (const command of ["echo git diff", "false && git diff || true", "git diff --help", "git status --ignored\ntrue", "git diff\ntrue"]) {
      assert.deepEqual(heading({ ...shell, activity: { command } }), { kind: "commands", count: 1 });
    }
  });

  it("confirms a commit and push only with receipts for both operations", () => {
    const commitCommand = 'git commit -m "Update settings"';
    const commitOutput = "[main 987abcd] Update settings\n 1 file changed, 1 insertion(+)";
    const pushOutput = "To /projects/origin.git\n   012abcd..987abcd  main -> main";
    const push = "git push origin main";
    const shell = (command: string, body: string): ToolTrace => ({
      ...tool("bash", command), resultRecorded: true, activity: { command, body },
    });
    const heading = (title: string, ...calls: ToolTrace[]) => runningStageHeading(
      { id: "publish", inProgress: "Committing changes", completed: title },
      calls.map(tool => ({ type: "tool", id: tool.id, messageId: "publish", tool })), { live: false, stopped: false },
    );
    const commit = shell(commitCommand, commitOutput);
    for (const label of ["已提交并推送", "Committed and pushed"]) {
      for (const calls of [
        [commit, shell(push, pushOutput)],
        [shell(commitCommand + " && " + push, commitOutput + "\n" + pushOutput)],
        [commit, shell("git push -u origin main", "To /projects/origin.git\n * [new branch]      main -> main")],
      ]) assert.deepEqual(heading(label, ...calls), { kind: "title", text: label });
      for (const calls of [
        [commit], [shell(push, pushOutput)], [shell(push, pushOutput), commit],
        [commit, shell(push, "Everything up-to-date")],
        [commit, shell(push, pushOutput.replace("987abcd", "abcdef0"))],
        [commit, shell(push, pushOutput.replace("main -> main", "other -> main"))],
        [commit, shell("git push --dry-run origin main", pushOutput)],
        [shell("git commit --dry-run", commitOutput), shell(push, pushOutput)],
        [shell(commitCommand, ""), shell(push, pushOutput)],
        [commit, shell("echo fake && git push --dry-run", pushOutput)],
      ]) assert.deepEqual(heading(label, ...calls), { kind: "commands", count: calls.length });
    }
  });
});

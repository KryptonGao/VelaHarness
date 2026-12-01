/** 完成折叠必须是布局切换，不能重播整轮的消息入场动画。 */
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { AgentStreamEvent, AppState, VelaApi } from "@vela/shared";
import { SessionChatView } from "../src/renderer/components/SessionChatView";
import { useSession } from "../src/renderer/hooks/useSession";
import type { ToolDisplay } from "../src/renderer/hooks/usePreferences";
import type { ProjectApi } from "../src/renderer/hooks/useProject";
import type { useModels } from "../src/renderer/hooks/useModels";
import "../src/renderer/styles.css";

const noop = () => {};
const ready = async () => {};
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
let emit: (event: AgentStreamEvent) => void = noop;
window.vela = {
  platform: "darwin", estimateTaskCost: async () => null,
  getState: async () => baseState, getMessages: async () => [],
  onEvent: (listener: typeof emit) => { emit = listener; return () => { emit = noop; }; },
  onQuestionEvent: () => noop,
  listOpenTargets: async () => [], listSkills: async () => ({ skills: [] }),
  getAgentSettings: async () => ({ provider: null, modelId: null, thinkingLevel: "medium", newConversationSelection: "default", instructions: "" }),
} as unknown as VelaApi;
const project = { sandboxMode: "ask", approval: null, workspace: null, git: null, environment: null, environments: [],
  openWorkspaceDialog: ready } as unknown as ProjectApi;
const models = { catalog: { models: [], providers: [] }, login: { active: false },
  select: noop, setThinking: noop, add: noop, remove: noop, logout: noop, loginProvider: noop,
  replyLogin: noop, cancelLogin: noop, dismissLogin: noop } as unknown as ReturnType<typeof useModels>;
const baseState = {
  activeConversationId: "fold", conversations: [{ id: "fold", title: "Fold", status: "ready" }],
  context: { messageCount: 0, toolCallCount: 0, turnCount: 0, stepCount: 0, tokens: 0, contextWindow: null, percent: null,
    segments: { system: 0, tools: 0, rules: 0, skills: 0, conversation: 0 }, sessionTokens: null, cacheHitRate: null, outputSpeed: null },
  session: { id: "fold", title: "Fold", status: "ready", mode: "agent", modelReady: false, tools: [], thinkingLevels: [] },
} as unknown as AppState;
let setToolDisplay: (display: ToolDisplay) => void = noop;
let stream: (...events: AgentStreamEvent[]) => void = noop;
const sentPrompts: string[] = [];
const send = async (prompt: string) => { sentPrompts.push(prompt); };
function Fixture() {
  const session = useSession();
  const [display, setDisplay] = useState<ToolDisplay>("card");
  setToolDisplay = setDisplay;
  stream = (...events) => flushSync(() => {
    events.forEach(emit);
    session.messageStore.flush();
  });
  return <div style={{ display: "flex", height: 700 }}><SessionChatView messageStore={session.messageStore} state={session.state}
    summaryEnabled={false} summaryStyle="inline" locale="en" toolDisplay={display} toolFold="position"
    sendError={null} platform="darwin" rightCollapsed project={project} models={models} onToggleRight={noop} onSend={send} onAbort={ready}
    onMode={noop} getQuestion={session.getQuestion} onReplyQuestion={noop} onBranch={noop} onRemoveInstruction={ready}
    showNewTab={false} onNewTab={noop} onOpenChanges={noop} /></div>;
}
createRoot(document.getElementById("root")!).render(<StrictMode><Fixture /></StrictMode>);
const results: string[] = [];
function check(condition: boolean, description: string) {
  if (!condition) throw new Error(description);
  results.push(`PASS ${description}`);
}
async function checks() {
  await pause(250);
  const progress = "Inspecting the file.";
  const answer = "The fix is complete.";
  const read = { path: "example.ts", body: "const value = 1;" };
  const followup = { label: "Run checks", prompt: "Run the checks for this change." };
  const recommendedActions = { question: "Check the change?", actions: [followup] };
  const endings = [false, true].flatMap(instant => [{ instant, recommend: false }, { instant, recommend: true }]);
  for (const display of ["card", "compact"] as const) {
    for (const { instant, recommend } of endings) {
      const label = `${display}/${instant ? "instant" : "streamed"}${recommend ? "/recommend" : ""}`;
      // 换对话再发送，确保用户与助手都获得正常的新消息入场标记。
      const conversationId = label;
      const initial = { ...baseState, activeConversationId: conversationId,
        conversations: [{ ...baseState.conversations[0]!, id: conversationId }],
        session: { ...baseState.session, id: conversationId } };
      flushSync(() => {
        setToolDisplay(display);
        emit({ type: "state", state: initial });
      });
      const turnStartedAt = Date.now() - 4000;
      const running = { ...initial, session: { ...initial.session, status: "streaming" as const, turnStartedAt } };
      const readCall = { conversationId, toolCallId: `${label}-read`, toolName: "read", activity: read };
      const recommendCall = { conversationId, toolCallId: `${label}-recommend`, toolName: "recommend_actions",
        activity: { recommendedActions, body: recommendedActions.question } };
      stream({ type: "state", state: running },
        { type: "user_message", conversationId, text: "Check folding" },
        { type: "assistant_start", conversationId },
        { type: "text_delta", conversationId, delta: progress },
        { type: "assistant_end", conversationId },
        { ...readCall, type: "tool_start" },
        { ...readCall, type: "tool_end", isError: false },
      );
      stream(
        { type: "assistant_start", conversationId },
        { type: "text_delta", conversationId, delta: answer },
        { type: "assistant_end", conversationId },
      );
      if (recommend) stream(
        { ...recommendCall, type: "tool_start" },
        { ...recommendCall, type: "tool_end", isError: false },
        { type: "assistant_start", conversationId }, { type: "assistant_end", conversationId },
      );
      const live = document.querySelector(".assistant-live-turn");
      check(!document.querySelector(".assistant-turn, .recommended-actions") &&
        live?.textContent?.includes(progress) === true && live.textContent.includes(answer),
        `${label}: progress and answer remain unfolded while streaming`);
      check(Boolean(live?.querySelector(".message-enter")), `${label}: new messages retain their entrance animation`);
      if (!instant) await pause(350);
      const complete = { ...initial, session: { ...initial.session, turnStartedAt, turnCompletedAt: Date.now() } };
      flushSync(() => emit({ type: "state", state: complete }));
      const turn = document.querySelector<HTMLElement>(".assistant-turn")!;
      check(Boolean(turn) && !document.querySelector(".assistant-live-turn"), `${label}: ready state folds the live turn`);
      check(!turn.classList.contains("message-enter") && getComputedStyle(turn).animationName === "none",
        `${label}: completion does not replay entrance animation or flash the turn`);
      const body = turn.querySelector<HTMLElement>(".time-spent-body")!;
      const trigger = turn.querySelector<HTMLButtonElement>(".assistant-turn-trigger")!;
      check(body.getAttribute("aria-hidden") === "true" && body.offsetHeight === 0,
        `${label}: process is folded on the first completed frame`);
      const reply = turn.querySelector<HTMLElement>(".agent-reply-prose")!;
      check(Boolean(reply) && reply.textContent === answer && reply.offsetHeight > 0 && !body.contains(reply),
        `${label}: final reply remains visible outside the fold`);
      const action = document.querySelector<HTMLButtonElement>(".recommended-actions .recommended-action");
      if (recommend) {
        check(action !== null && action.textContent === followup.label && !action.disabled && action.offsetHeight > 0 && !body.contains(action),
          `${label}: recommended action is available outside the fold`);
      } else {
        check(action === null, `${label}: no recommendation is shown`);
      }
      trigger.click();
      await pause(340);
      check(trigger.getAttribute("aria-expanded") === "true" && body.offsetHeight > 0 &&
        body.textContent?.includes(progress) === true && body.textContent.includes(read.path),
        `${label}: manual expansion reveals the earlier process and tool`);
      trigger.click();
      await pause(340);
      check(body.offsetHeight === 0 && reply.isConnected && getComputedStyle(turn).opacity === "1",
        `${label}: manual folding retains the final reply without fading`);
      if (action) {
        action.click();
        check(sentPrompts.pop() === followup.prompt, `${label}: the recommendation sends its follow-up prompt`);
      }
    }
  }
}
void checks().catch(error => results.push(`FAIL ${error.message}`)).finally(() => {
  const output = document.createElement("pre");
  output.id = "turn-fold-results";
  output.dataset.status = results.some(line => line.startsWith("FAIL")) ? "failed" : "passed";
  output.textContent = results.join("\n");
  document.body.append(output);
});

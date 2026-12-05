/** Preview unmarked GPT history in the two supported run log styles. */
import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { AgentInfo } from "@vela/shared";
import { AgentPane } from "../src/renderer/components/AgentPane";
import type { UiMessage } from "../src/renderer/hooks/useSession";
import { ThinkingGroupModeContext } from "../src/renderer/components/ThinkingGroupModeContext";
import "../src/renderer/styles.css";

const diff = Array.from({ length: 30 }, (_, i) => `${i % 3 === 0 ? "-" : "+"}${i + 10} await page.select('[data-thinking]', 'level-${i}');`).join("\n");

const bodyText = "I’m thinking we can enhance the fixture by adding ultra to both sets of chat filters on the same side. There’s mention of UI regression inside the workbench, and I need to wait for tests to expire before closing.\n\nPlus, I’ll need to switch back and forth between low and high repeated tests, which means I’ll have about 30 lines to manage.";

const agent = {
  id: "agent-1", parentId: "root", path: "/root/followers", name: "followers", kind: "worker",
  status: "running", depth: 1, task: "UI", steps: [], mutated: false, finalText: null, error: null,
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, activeMs: 0, runningSince: null, pauseRequested: false, createdAt: 1, updatedAt: 1,
} as unknown as AgentInfo;
const streamMessages: UiMessage[] = [
  { id: "m1", role: "assistant", text: "", thinking: `**Considering DOM manipulations**\n\n${bodyText}`, tools: [{ id: "plan", name: "read", status: "done", activity: { path: "apps/desktop/src/renderer/nav-rail.css", body: "x" } }] },
  { id: "m2", role: "assistant", text: "", thinking: "", tools: [
    { id: "e1", name: "edit", status: "done", activity: { path: "apps/desktop/src/renderer/nav-rail.css", diff: "-1 a\n+1 b" } },
    { id: "e2", name: "edit", status: "done", activity: { path: "apps/desktop/test/nav-rail-ui.mjs", diff: "-1 a\n+1 b" } },
  ] },
  { id: "m3", role: "assistant", text: "Both edits are in.", thinking: "", tools: [] },
];

const twoGroups: UiMessage[] = [
  { id: "c1", role: "assistant", text: "", thinking: `**Inspecting the grouping code**\n\n${bodyText}`, tools: [{ id: "c-read", name: "read", status: "done", activity: { path: "tool-sequence.ts", body: "x" } }] },
  { id: "c2", role: "assistant", text: "", thinking: `**Planning the boundary rule**\n\nA group ends at the next reply.`, tools: [
    { id: "c-edit", name: "edit", status: "done", activity: { path: "tool-sequence.ts", diff } },
    { id: "c-bash", name: "bash", status: "error", activity: { command: "pnpm test", body: "test failed" } },
  ] },
  { id: "c3", role: "assistant", text: "The boundary rule is changed.", thinking: "Plain reasoning without a title line.", tools: [] },
  { id: "c4", role: "assistant", text: "", thinking: "**Wiring the setting**\n\nAdd the preference next to the group height.", tools: [{ id: "c-edit2", name: "edit", status: "done", activity: { path: "ConversationDisplayPage.tsx", diff: "-1 a\n+1 b" } }] },
  { id: "c5", role: "assistant", text: "", thinking: "**Verifying in the preview**\n\nOne header per reply.", tools: [{ id: "c-run", name: "bash", status: "running", activity: { command: "pnpm test:ui" } }] },
];


function App() {
  const [mode, setMode] = useState<"codex" | "codex-modern">("codex");
  return (
    <main className="main-chat-view" data-tool-display="compact" style={{ width: 640, minHeight: "100vh" }}>
      <div style={{ position: "relative", zIndex: 2, padding: 24 }}>
        <label>GPT run log fallback style
          <select value={mode} onChange={event => setMode(event.target.value === "codex-modern" ? "codex-modern" : "codex")}>
            <option value="codex">Codex</option>
            <option value="codex-modern">Codex Modern</option>
          </select>
        </label>
        <ThinkingGroupModeContext.Provider value={mode}>
          {[streamMessages, twoGroups].map((messages, index) => (
            <div key={index} className="workbench-panel" style={{ height: 360, display: "flex", position: "relative", inset: "auto", width: "100%" }}>
              <AgentPane agent={agent} agents={[agent]} messages={messages.map(message => ({ ...message, model: "gpt-6.1" }))}
                onSwitch={() => {}} ensureMessages={() => {}} onControl={() => {}} toolDisplay="compact" />
            </div>
          ))}
        </ThinkingGroupModeContext.Provider>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

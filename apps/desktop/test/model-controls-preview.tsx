/** Model picker, reasoning and Codex speed controls. ?combined, ?speed=ultrafast, ?childSpeed=ultrafast, ?theme=dark, ?en. */
import React from "react";
import { createRoot } from "react-dom/client";
import type { CodexSpeed } from "@vela/shared";
import { ModelControls } from "../src/renderer/components/ModelControls";
import { setCombinedModelPicker } from "../src/renderer/hooks/useCombinedModelPicker";
import { AppLocaleProvider, setActiveLocale } from "../src/renderer/locale";
import "../src/renderer/styles.css";

const params = new URLSearchParams(location.search);
const locale = params.has("en") ? "en" : "zh-CN";
setActiveLocale(locale);
document.documentElement.dataset.scheme = params.get("theme") ?? "light";

(window as unknown as { vela: unknown }).vela = {
  getSubagentCodexSpeedTiers: async () => params.get("childSpeed") === "ultrafast" ? ["priority", "ultrafast"] : params.has("childSpeed") ? ["priority"] : [],
  getCodexSpeedTiers: async () => params.get("speed") === "ultrafast" ? ["priority", "ultrafast"] : params.has("speed") ? ["priority"] : [],
};
setCombinedModelPicker(params.has("combined"));

const provider = params.get("provider") ?? "openai-codex";
const noop = async () => undefined;
function Preview() {
  const [speed, setSpeed] = React.useState<CodexSpeed>("standard");
  const [subagentSpeed, setSubagentSpeed] = React.useState<CodexSpeed>("standard");
  return <AppLocaleProvider locale={locale}>
    <div style={{ padding: "180px 40px 40px", display: "flex", justifyContent: "flex-end", background: "var(--bg-chat)", minHeight: "100vh" }}>
      <div className="dock-controls-row" style={{ position: "relative" }}>
        <ModelControls
          modelLabel="GPT-6.1 Sol" modelProvider={provider} modelId="gpt-6.1-sol"
          thinkingLevel="high" thinkingLevels={["low", "medium", "high", "xhigh"]}
          disabled={false} catalog={null} catalogError={null} actionError={null} hiddenModels={[]}
          login={{ active: false, notices: [], progress: null, prompt: null, error: null }}
          codexSpeed={speed} onSpeed={async (_provider, _model, next) => setSpeed(next)}
          subagentSpeed={subagentSpeed} onSubagentSpeed={async next => setSubagentSpeed(next)}
          onSelect={noop} onThinking={noop}
          onReplyLogin={async () => undefined} onCancelLogin={async () => undefined} onDismissLogin={() => undefined}
        />
      </div>
    </div>
  </AppLocaleProvider>;
}
createRoot(document.getElementById("root")!).render(<Preview />);

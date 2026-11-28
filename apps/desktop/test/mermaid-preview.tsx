/** Mermaid diagrams in a chat reply (static + streaming) and in the workbench Markdown preview. ?theme=dark for dark. */
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Markdown } from "../src/renderer/components/Markdown";
import { MarkdownPane } from "../src/renderer/components/preview/MarkdownPane";
import "../src/renderer/styles.css";

const params = new URLSearchParams(location.search);
const dark = params.get("theme") === "dark";
document.documentElement.dataset.scheme = dark ? "dark" : "light";

const flow = "```mermaid\nflowchart LR\n  A[用户提问] --> B{需要工具?}\n  B -- 是 --> C[调用工具]\n  B -- 否 --> D[直接回复]\n  C --> D\n```";
const sequence = "```mermaid\nsequenceDiagram\n  User->>Agent: 请求\n  Agent-->>User: 回复\n```";
const broken = "```mermaid\nnotADiagram\n  A[unclosed --> B\n```";
const reply = `下面是流程:\n\n${flow}\n\n${sequence}\n\n语法有误时退回源码:\n\n${broken}\n\n\`\`\`ts\nconst plain = true;\n\`\`\``;

function Streaming() {
  const [length, setLength] = useState(0);
  useEffect(() => {
    if (length >= flow.length) return;
    const timer = setTimeout(() => setLength((value) => value + 6), 60);
    return () => clearTimeout(timer);
  }, [length]);
  return <Markdown text={flow.slice(0, length)} streaming={length < flow.length} fade="reply" />;
}

createRoot(document.getElementById("root")!).render(
  <div style={{ display: "flex", gap: 24, padding: 24, background: "var(--bg-app, var(--bg-primary, #fff))", color: "var(--text-primary)" }}>
    <div style={{ width: 460 }}><h4>chat</h4><Markdown text={reply} /><h4>streaming</h4><Streaming /></div>
    <div style={{ width: 520, height: 700, display: "flex", flexDirection: "column" }}>
      <h4>workbench preview</h4>
      <MarkdownPane text={`# 设计\n\n${flow}\n\n${broken}`} documentPath="docs/design.md" truncated={false} revision={0} />
    </div>
  </div>,
);

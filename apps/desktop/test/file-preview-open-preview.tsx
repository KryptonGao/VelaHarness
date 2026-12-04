/** Real App fixture for file-opening preferences and tab replacement. */
import "./workbench-chat-preview";
import "../src/renderer/selection-actions.css";
import { defaultContextLimitSettings, defaultTaskBudgetSettings } from "@vela/shared";
import { setFilePreviewOpenMode } from "../src/renderer/hooks/useFilePreviewOpenMode";

const params = new URLSearchParams(location.search);
localStorage.setItem("vela.workbenchSplit", "true");
localStorage.setItem("vela.borderlessInterface", params.get("borderless") ?? "true");
const examplePath = "apps/desktop/src/renderer/components/example.ts";
const terminalPath = "apps/desktop/src/renderer/components/TerminalCloseDialog.tsx";
const files = ["first.txt", "second.txt", "third.txt", "fourth.txt", examplePath, "guide.md", "image.png", "unreadable.dat",
  ...Array.from({ length: 100 }, (_, i) => `tree-${i.toString().padStart(3, "0")}.txt`)];
if (params.has("fileReferences")) {
  files.push(terminalPath, "examples/one/duplicate.ts", "examples/two/duplicate.ts");
  const getMessages = window.vela!.getMessages;
  window.vela!.getMessages = async id => (await getMessages(id)).flatMap(message =>
    id === "main-chat" && message.role === "assistant" ? [{ ...message, text: [
      `改动入口：\`${terminalPath}:21\``,
      `同一文件的另一处：\`TerminalCloseDialog.tsx:64\`。查看整个文件：\`./${terminalPath}\`。`,
      "Unresolved: `missing.ts`. Ambiguous: `duplicate.ts`.",
      `\`\`\`\n${terminalPath}:21\n\`\`\``,
      `External: [\`${terminalPath}:21\`](https://example.test/source).`,
      "![Workspace image](image.png)",
      ['```vela-ui', '{"op":"begin","id":"note","version":1}', '{"op":"node","id":"root","type":"text","props":{"text":"Illustrations"}}', '{"op":"commit"}', '```'].join("\n"),
      `[![Linked image](data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="green"/></svg>')})](https://example.test/image)`,
      "Section between the illustrations.\n\n".repeat(45),
      "![Repeated workspace image](image.png)",
    ].join("\n\n") }, { ...message, id: "other-reply", text: "![Another reply](image.png)" }] : [message]);
}
const reads: string[] = [];
const externalOpens: string[] = [];
window.vela!.openFile = async path => { externalOpens.push(path); };
window.vela!.setShortcuts = async () => {};
window.vela!.getContextLimit = async () => ({ ...defaultContextLimitSettings });
window.vela!.getTaskBudget = async () => ({ ...defaultTaskBudgetSettings });
window.vela!.getIntelligentUi = async () => ({ preference: "auto", microApps: false });
const root = "/projects/VelaHarness";
window.vela!.getGitStatus = async () => ({
  workspace: root, repo: { root, name: "VelaHarness", remoteUrl: null, subdir: null, empty: false },
  branch: "main", upstream: null, ahead: 0, behind: 0, detached: false,
  files: [{ path: "fourth.txt", oldPath: null, status: "modified", indexStatus: null, worktreeStatus: "modified",
    addedLines: 1, deletedLines: 0, indexAddedLines: 0, indexDeletedLines: 0, worktreeAddedLines: 1, worktreeDeletedLines: 0 }],
  addedLines: 1, deletedLines: 0, lastFetchAt: null, operation: null, remotes: [],
  identity: { name: null, email: null, configured: false },
});
window.vela!.listWorkspaceFiles = async () => ({ root, files });
window.vela!.readWorkspaceFile = async path => {
  reads.push(path);
  const file = { path, absolutePath: `${root}/${path}`, size: 1, truncated: false };
  if (path === "unreadable.dat") return { ...file, kind: "binary", content: null };
  if (path === "image.png") return { ...file, kind: "image", content: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==" };
  let content = path === examplePath
    ? `// Contents of ${path}\nexport function clamp(value: number) {\n  const minimum = 0;\n\n  return Math.max(minimum, value);\n}`
    : `Contents of ${path}\nSecond line\nSearch target`;
  if (path === "fourth.txt") content += "\n" + Array.from({ length: 240 }, (_, i) => `Source line ${i + 4}`).join("\n");
  if (path === terminalPath) content = [`// Contents of ${path}`, ...Array.from({ length: 99 }, (_, i) => `// Source line ${i + 2}`)].join("\n");
  if (path === "guide.md") content = `# Contents of ${path}\n\n[Jump to heading](#target)\n\n${"Paragraph with text.\n\n".repeat(35)}## Target\n\n${"Paragraph with more text.\n\n".repeat(30)}`;
  return { ...file, kind: "text", content, size: content.length };
};
window.vela!.searchWorkspaceCode = async query => ({ query, matches: [{ path: query === "New target" ? "second.txt" : "fourth.txt", line: query === "New target" ? 3 : 120, text: "Search target" }], truncated: false });
Object.assign(window, { fileOpenFixture: { setMode: setFilePreviewOpenMode, reads, externalOpens } });

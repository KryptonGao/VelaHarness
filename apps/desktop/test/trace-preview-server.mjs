import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const desktop = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({
  root: desktop,
  configFile: false,
  plugins: [react()],
  resolve: {
    alias: {
      "@vela/shared": resolve(desktop, "../../packages/shared/src/index.ts"),
    },
  },
  optimizeDeps: { entries: ["test/trace-preview.html", "test/changes-preview.html", "test/image-viewer-preview.html", "test/version-control-preview.html", "test/run-view-preview.html", "test/thinking-group-preview.html", "test/coherent-heavy-preview.html", "test/model-controls-preview.html", "test/mermaid-preview.html"] },
  server: { port: 5179, host: "127.0.0.1" },
});
await server.listen();
console.log(
  [
    "UI fixtures:",
    "  trace:   http://127.0.0.1:5179/test/trace-preview.html (append ?count=10000 for the large-event case)",
      "  changes: http://127.0.0.1:5179/test/changes-preview.html (append ?mode=preview to render Markdown)",
      "  acceptance: http://127.0.0.1:5179/test/acceptance-preview.html",
      "  review:  http://127.0.0.1:5179/test/turn-review-preview.html (append ?checks=1 for interaction checks)",
      "  images:  http://127.0.0.1:5179/test/image-viewer-preview.html (click a thumbnail for the full-screen viewer)",
      "  vcs:     http://127.0.0.1:5179/test/version-control-preview.html (append ?page=history|pr)",
      "  motion:  http://127.0.0.1:5179/test/motion-batch3-preview.html (append ?checks=1 for Batch 3 checks)",
      "  run view: http://127.0.0.1:5179/test/run-view-preview.html (append ?quiet=1 to stop the 60ms refresh; window.__runViewLog records every label change)",
      "  model controls: http://127.0.0.1:5179/test/model-controls-preview.html (append ?combined&speed=ultrafast&childSpeed=ultrafast)",
      "  mermaid: http://127.0.0.1:5179/test/mermaid-preview.html (append ?theme=dark)",
      "  thinking group: http://127.0.0.1:5179/test/thinking-group-preview.html (append ?display=card for card tools)",
  ].join("\n"),
);

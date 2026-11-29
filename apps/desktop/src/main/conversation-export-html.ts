import type { AppLocale } from "@vela/shared";
import type { ExportBlock } from "./conversation-export";
import { codeHtml, escapeHtml, proseHtml } from "./conversation-export-prose";
import { exportStyle } from "./conversation-export-style";

/** Render only the public block model; closed disclosures contain ordinary, extractable HTML. */
export function renderExportHtml(blocks: ExportBlock[], locale: AppLocale, footer: string, scrub: (value: string) => string): string {
  const text = (value: string) => escapeHtml(scrub(value));
  const title = text(blocks[0]?.t === "heading" ? blocks[0].text : "Vela");
  const conversation = blocks.find(block => block.t === "heading" && block.id === "conversation");
  const jump = conversation?.t === "heading" ? `<a href="#conversation">${text(conversation.text)} ↓</a>` : "";
  function render(block: ExportBlock): string {
    switch (block.t) {
      case "heading": return `<h${block.level}${block.id ? ` id="${block.id}"` : ""}>${text(block.text)}</h${block.level}>`;
      case "message": {
        const time = block.stamp ? `<time datetime="${block.stamp.replace(" ", "T")}">${block.stamp}</time>` : "";
        const model = block.model ? `<span class="model">${text(block.model)}</span>` : "";
        return `<article class="message" data-role="${block.role}"><header><strong>${text(block.label)}</strong>${model}${time}</header>\n${block.thinking ? render(block.thinking) : ""}${block.body ? proseHtml(scrub(block.body)) : ""}${block.extras.map(render).join("\n")}\n</article>`;
      }
      case "text": return proseHtml(scrub(block.text));
      case "code": {
        const source = scrub(block.text);
        if (block.lang !== "diff") return codeHtml(block.lang, source);
        const lines = source.split("\n").map(line => `<span class="${line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "ctx"}">${escapeHtml(line)}</span>`);
        return `<pre class="diff"><code>${lines.join("\n")}</code></pre>`;
      }
      case "list": return `<ul>${block.items.map(item => `<li>${text(item)}</li>`).join("")}</ul>`;
      case "table": {
        if (block.layout) return `<dl class="${block.layout}">${block.rows.map(([key, value]) => `<div><dt>${text(key!)}</dt><dd>${text(value!)}</dd></div>`).join("")}</dl>`;
        return `<div class="table"><table><thead><tr>${block.head.map(h => `<th scope="col">${text(h)}</th>`).join("")}</tr></thead><tbody>${block.rows.map(row => `<tr>${row.map(c => `<td>${text(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
      }
      case "details": return `<details><summary>${text(block.summary)}</summary>${block.blocks.map(render).join("\n")}</details>`;
    }
  }
  return `<!doctype html>
<html lang="${escapeHtml(locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title}</title>
<style>${exportStyle}</style>
</head>
<body><main>
<div class="imprint">Vela${jump}</div>
${blocks.map(render).join("\n")}
<footer>${text(footer)}</footer>
</main></body>
</html>\n`;
}

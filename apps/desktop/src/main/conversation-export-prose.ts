import { Marked } from "marked";
import { createHighlighterCoreSync, type HighlighterCore, type ThemeRegistrationAny } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import bash from "shiki/langs/bash.mjs";
import css from "shiki/langs/css.mjs";
import diff from "shiki/langs/diff.mjs";
import go from "shiki/langs/go.mjs";
import html from "shiki/langs/html.mjs";
import javascript from "shiki/langs/javascript.mjs";
import json from "shiki/langs/json.mjs";
import jsx from "shiki/langs/jsx.mjs";
import python from "shiki/langs/python.mjs";
import rust from "shiki/langs/rust.mjs";
import sql from "shiki/langs/sql.mjs";
import tsx from "shiki/langs/tsx.mjs";
import typescript from "shiki/langs/typescript.mjs";
import yaml from "shiki/langs/yaml.mjs";

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

// Only these fixed classes can come from the tokenizer. The theme colors are identifiers, not CSS in the export.
const syntaxScopes = {
  "syntax-comment": ["comment", "punctuation.definition.comment"],
  "syntax-string": ["string", "punctuation.definition.string"],
  "syntax-number": ["constant.numeric", "constant.language", "constant.character.escape"],
  "syntax-keyword": ["keyword", "storage", "variable.language"],
  "syntax-function": ["entity.name.function", "support.function", "variable.function"],
  "syntax-type": ["entity.name.type", "support.type", "entity.name.class", "entity.name.tag"],
  "syntax-attr": ["entity.other.attribute-name", "support.type.property-name"],
  "syntax-add": ["markup.inserted", "punctuation.definition.inserted"],
  "syntax-del": ["markup.deleted", "punctuation.definition.deleted"],
};
const tokenColors = Object.entries(syntaxScopes).map(([className, scope]) => ({
  scope, settings: { foreground: `var(--${className})` },
}));
const syntaxClasses = new Map(Object.keys(syntaxScopes).map(name => [`var(--${name})`, name]));
const theme: ThemeRegistrationAny = { name: "export", type: "light", tokenColors };
const languages = [bash, css, diff, go, html, javascript, json, jsx, python, rust, sql, tsx, typescript, yaml];
const languageNames = new Set(languages.flat().flatMap(({ name, aliases }) => [name, ...(aliases ?? [])]));
let highlighter: HighlighterCore | undefined;

/** Returns a complete code block; never guesses a language or emits the fence info as an attribute. */
export function codeHtml(lang: string, text: string): string {
  const language = lang.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? "";
  if (languageNames.has(language) && text.length <= 120_000) {
    try {
      highlighter ??= createHighlighterCoreSync({
        themes: [theme], langs: languages, engine: createJavaScriptRegexEngine({ forgiving: true }),
      });
      const lines = highlighter.codeToTokensBase(text, {
        lang: language, theme: theme.name, tokenizeMaxLineLength: 2000, tokenizeTimeLimit: 100,
      });
      const html = lines.map(line => line.map(({ color, content }) => {
        const className = color && syntaxClasses.get(color);
        const escaped = escapeHtml(content);
        return className ? `<span class="${className}">${escaped}</span>` : escaped;
      }).join("")).join("\n");
      return `<pre class="highlight"><code>${html}</code></pre>`;
    } catch {
      // Grammar failures should never prevent the code from being archived.
    }
  }
  return `<pre><code>${escapeHtml(text)}</code></pre>`;
}

const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    code({ lang, text }) {
      return `${codeHtml(lang ?? "", text)}\n`;
    },
    html({ text, block }) {
      return block ? `${codeHtml("", text)}\n` : escapeHtml(text);
    },
    text(token) {
      // Marked marks text inside raw HTML contexts as already escaped; it is not trusted here.
      return "escaped" in token && token.escaped ? escapeHtml(token.text) : false;
    },
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens);
      // Render the destination in text context, letting Markdown entities display normally.
      const destination = this.parser.parseInline([{ type: "text", raw: href, text: href }]);
      const contents = !label || label === destination ? destination :
        `${label}${destination ? ` <span class="md-link-destination">(${destination})</span>` : ""}`;
      return `<span class="md-link">${contents}</span>`;
    },
    image({ tokens }) {
      const alt = this.parser.parseInline(tokens);
      return alt ? `<span class="md-image">[${alt}]</span>` : "";
    },
    checkbox({ checked }) {
      return checked ? "[x] " : "[ ] ";
    },
  },
});

/** Renders pre-redacted conversation Markdown as inert, self-contained HTML. */
export function proseHtml(text: string): string {
  if (!text.trim()) return "";
  try {
    const html = markdown.parse(text, { async: false }).trim();
    return html ? `<div class="prose">${html}</div>` : "";
  } catch {
    // Preserve the transcript if a pathological input exceeds the parser's limits.
    return codeHtml("", text);
  }
}

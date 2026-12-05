import assert from "node:assert/strict";
import test from "node:test";
import { codeThemes, isCodeThemeFamily } from "../src/renderer/code-themes.ts";
import { highlightDocument, highlightSnippet } from "../src/renderer/components/preview/highlighter.ts";

test("each code theme highlights the same file and Markdown fence in its light and dark colors", async () => {
  // Warm the TS grammar so compiling its regexes does not consume the renderer's per-line time limit.
  await highlightSnippet("typescript", "const count = 9", "github-light");
  for (const [family, light, dark] of [
    ["GitHub", "#005CC5", "#79B8FF"],
    ["Vitesse", "#2F798A", "#4C9A91"],
    ["Minimal", "#1976D2", "#F8F8F8"],
    ["GitHub HC", "#023B95", "#91CBFF"],
  ] as const) {
    for (const scheme of ["light", "dark"] as const) {
      const theme = codeThemes[family][scheme];
      const source = "const count = 9";
      const [file, snippet] = await Promise.all([
        highlightDocument("example.ts", source, theme),
        highlightSnippet("typescript", source, theme),
      ]);
      assert.deepEqual(file?.lines, snippet, theme);
      assert.equal(snippet?.[0]?.at(-1)?.color, scheme === "light" ? light : dark, theme);
    }
  }
});

test("only known families are accepted from stored preferences", () => {
  for (const family of Object.keys(codeThemes)) assert.ok(isCodeThemeFamily(family));
  for (const value of [null, "", "constructor", "github-dark", {}]) assert.equal(isCodeThemeFamily(value), false);
});

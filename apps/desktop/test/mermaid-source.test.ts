import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isMermaidLanguage, mermaidSourceFromPre } from "../src/renderer/components/mermaid-source.ts";

const pre = (className: string[] | undefined, children: unknown[]) => ({
  type: "element",
  tagName: "pre",
  children: [{ type: "element", tagName: "code", properties: { className }, children }],
});

describe("isMermaidLanguage", () => {
  it("matches the language-mermaid class in any case", () => {
    assert.equal(isMermaidLanguage("language-mermaid"), true);
    assert.equal(isMermaidLanguage(["language-Mermaid"]), true);
    assert.equal(isMermaidLanguage("language-js"), false);
    assert.equal(isMermaidLanguage(undefined), false);
  });
});

describe("mermaidSourceFromPre", () => {
  it("returns the diagram source without the trailing newline", () => {
    const node = pre(["language-mermaid"], [{ type: "text", value: "graph TD\n  A-->B\n" }]);
    assert.equal(mermaidSourceFromPre(node), "graph TD\n  A-->B");
  });

  it("joins text split across nested nodes", () => {
    const node = pre(["language-mermaid"], [
      { type: "text", value: "graph TD\n" },
      { type: "element", tagName: "span", children: [{ type: "text", value: "  A-->B" }] },
    ]);
    assert.equal(mermaidSourceFromPre(node), "graph TD\n  A-->B");
  });

  it("ignores other languages, plain blocks and empty diagrams", () => {
    assert.equal(mermaidSourceFromPre(pre(["language-ts"], [{ type: "text", value: "a" }])), null);
    assert.equal(mermaidSourceFromPre(pre(undefined, [{ type: "text", value: "a" }])), null);
    assert.equal(mermaidSourceFromPre(pre(["language-mermaid"], [{ type: "text", value: "  \n" }])), null);
    assert.equal(mermaidSourceFromPre(undefined), null);
  });
});

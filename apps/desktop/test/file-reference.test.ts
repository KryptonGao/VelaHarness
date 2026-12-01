import assert from "node:assert/strict";
import { test } from "node:test";
import { createFileReferenceResolver, parseFileReference } from "../src/renderer/components/preview/file-reference.ts";

test("parses standalone file paths and both one-based locator formats", () => {
  const cases = [
    ["src/app.ts", { path: "src/app.ts" }],
    [" src/app.ts:42 ", { path: "src/app.ts", line: 42 }],
    ["src/app.ts:42:5", { path: "src/app.ts", line: 42 }],
    ["b/server/index.js#L10", { path: "b/server/index.js", line: 10 }],
    ["./README#L1C1", { path: "./README", line: 1 }],
    ["C:\\repo\\project\\main.rs:12:5", { path: "C:/repo/project/main.rs", line: 12 }],
    ["/repo/.gitignore", { path: "/repo/.gitignore" }],
    ["src\\app.ts", { path: "src/app.ts" }],
    ["app/(site)/[slug]/page.tsx", { path: "app/(site)/[slug]/page.tsx" }],
    ["README", { path: "README" }],
    [".gitignore", { path: ".gitignore" }],
    ["src/schema..json", { path: "src/schema..json" }],
  ] as const;
  for (const [text, expected] of cases) assert.deepEqual(parseFileReference(text), expected, text);
});

test("rejects malformed, non-positive, ranged or unsafe locators", () => {
  for (const text of [
    "src/app.ts:", "src/app.ts:abc", "src/app.ts:-1", "src/app.ts:0", "src/app.ts:1.5", "src/app.ts:1:0",
    "src/app.ts:1:-5", "src/app.ts:1:", "src/app.ts:1:2:3", "src/app.ts :1", "src/app.ts:3-8",
    "src/app.ts#L", "src/app.ts#L0", "src/app.ts#L1C0", "src/app.ts#L1C", "src/app.ts#L1-L2",
    "src/app.ts#L1:2", "src/app.ts:1#L2", "src/app.ts:9007199254740992", "src/app.ts#L1C9007199254740992",
  ]) {
    assert.equal(parseFileReference(text), null, text);
  }
});

test("rejects URLs, commands, traversal and inputs that are not one file path", () => {
  for (const text of [
    "", "   ", "npm install", "cat src/app.ts", "cat<src/app.ts", "--config=app.ts", "src/*.ts",
    "https://example.com/src/app.ts:3", "file:///repo/src/app.ts", "vscode://file/repo/src/app.ts",
    "//example.com/src/app.ts", "src/app.ts?plain=1", "src/app.ts#readme", "src/app.ts\nsrc/index.ts",
    "\nsrc/app.ts", "src/\0app.ts", "../src/app.ts", "src/../app.ts", "/repo/../app.ts", "~/src/app.ts",
    "$HOME/src/app.ts", "C:src\\app.ts", "C:\\repo\\..\\app.ts", "src//app.ts", "src/", "./", "/",
  ]) {
    assert.equal(parseFileReference(text), null, text);
  }
});

test("resolves exact paths first, then unique basenames and component suffixes", () => {
  const resolve = createFileReferenceResolver(new Set([
    "README", "docs/README", "docs/guide.md", "apps/web/src/app.ts", "apps/cli/src/app.ts", "packages/mytools/run.ts",
  ]), "/repo");

  assert.equal(resolve("README"), "README");
  assert.equal(resolve("docs/README"), "docs/README");
  assert.equal(resolve("guide.md"), "docs/guide.md");
  assert.equal(resolve("web/src/app.ts"), "apps/web/src/app.ts");
  assert.equal(resolve("app.ts"), null);
  assert.equal(resolve("src/app.ts"), null);
  assert.equal(resolve("tools/run.ts"), null);
  assert.equal(resolve("missing.ts"), null);
});

test("only resolves exact paths when a truncated index cannot establish uniqueness", () => {
  const resolve = createFileReferenceResolver(new Set(["app/src/index.ts"]), "/repo", true);
  assert.equal(resolve("app/src/index.ts"), "app/src/index.ts");
  assert.equal(resolve("/repo/app/src/index.ts"), "app/src/index.ts");
  assert.equal(resolve("src/index.ts"), null);
  assert.equal(resolve("index.ts"), null);
});

test("handles diff prefixes while preserving real paths and rejecting ambiguity", () => {
  const resolve = createFileReferenceResolver(new Set([
    "src/index.ts", "a/src/index.ts", "src/conflict.ts", "packages/b/src/conflict.ts", "apps/web/b/src/real.ts",
    "packages/server/routes.ts",
  ]), "/repo");

  assert.equal(resolve("a/src/index.ts"), "a/src/index.ts");
  assert.equal(resolve("b/src/index.ts"), "src/index.ts");
  assert.equal(resolve("a/packages/server/routes.ts"), "packages/server/routes.ts");
  assert.equal(resolve("b/src/real.ts"), "apps/web/b/src/real.ts");
  assert.equal(resolve("b/src/conflict.ts"), null);
  assert.equal(resolve("b/server/routes.ts"), null);
  assert.equal(resolve("./b/src/index.ts"), null);
});

test("anchors ./ and POSIX absolute references to the workspace root", () => {
  const files = new Set(["src/app.ts", "packages/web/src/index.ts"]);
  const resolve = createFileReferenceResolver(files, "/work/repo/");

  assert.equal(resolve("./src/app.ts"), "src/app.ts");
  assert.equal(resolve("/work/repo/src/app.ts"), "src/app.ts");
  assert.equal(resolve("/work/repo/packages/web/src/index.ts"), "packages/web/src/index.ts");
  for (const path of [
    "./src/index.ts", "/work/repo/src/index.ts", "/work/repo-old/src/app.ts", "/work/Repo/src/app.ts",
    "/work/src/app.ts", "/work/repo/../repo/src/app.ts", "/work/repo/b/src/app.ts",
  ]) {
    assert.equal(resolve(path), null, path);
  }
  assert.equal(createFileReferenceResolver(files, "/")("/src/app.ts"), "src/app.ts");
});

test("resolves drive-qualified absolute references only within the Windows workspace", () => {
  const files = new Set(["src/app.ts", "packages/web/src/index.ts"]);
  const resolve = createFileReferenceResolver(files, "C:\\Work\\Repo\\");
  const parsed = parseFileReference("c:\\work\\repo\\src\\app.ts#L2C3");
  assert.deepEqual(parsed, { path: "c:/work/repo/src/app.ts", line: 2 });
  assert.ok(parsed);
  assert.equal(resolve(parsed.path), "src/app.ts");
  for (const path of ["D:/Work/Repo/src/app.ts", "C:/Work/Repo-other/src/app.ts", "/Work/Repo/src/app.ts", "C:/Work/Repo/src/index.ts"]) {
    assert.equal(resolve(path), null, path);
  }
  assert.equal(createFileReferenceResolver(files, "C:\\")("C:/src/app.ts"), "src/app.ts");
});

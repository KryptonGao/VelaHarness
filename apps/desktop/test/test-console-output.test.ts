import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const testRoots = [
  "apps/desktop/test",
  "apps/desktop/test-center",
  "packages/agent/test",
  "packages/shared/test",
  "packages/tools/test",
  "packages/workspace/test",
  "services/skill-market/test",
];
const sourceExtensions = new Set([".ts", ".tsx", ".js", ".mjs", ".cjs"]);
const outputCallees = [
  "console.log",
  "console.info",
  "console.warn",
  "console.error",
  "console.debug",
  "process.stdout.write",
  "process.stderr.write",
];
const cjkText = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function sourceFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(path));
    else if (sourceExtensions.has(extname(entry.name))) files.push(path);
  }
  return files;
}

function skipQuoted(source: string, start: number, quote: string): number {
  for (let index = start + 1; index < source.length; index += 1) {
    if (source[index] === "\\") {
      index += 1;
      continue;
    }
    if (source[index] === quote) return index + 1;
  }
  return source.length;
}

function outputCalls(source: string): Array<{ start: number; text: string }> {
  const calls: Array<{ start: number; text: string }> = [];
  for (let index = 0; index < source.length;) {
    if (source.startsWith("//", index)) {
      const end = source.indexOf("\n", index + 2);
      index = end < 0 ? source.length : end + 1;
      continue;
    }
    if (source.startsWith("/*", index)) {
      const end = source.indexOf("*/", index + 2);
      index = end < 0 ? source.length : end + 2;
      continue;
    }
    if (["'", '"', "`"].includes(source[index] ?? "")) {
      index = skipQuoted(source, index, source[index]);
      continue;
    }

    const callee = outputCallees.find((candidate) =>
      source.startsWith(candidate, index)
      && !/[\w$]/.test(source[index - 1] ?? "")
      && !/[\w$]/.test(source[index + candidate.length] ?? ""));
    if (!callee) {
      index += 1;
      continue;
    }

    let open = index + callee.length;
    while (/\s/.test(source[open] ?? "")) open += 1;
    if (source[open] !== "(") {
      index += 1;
      continue;
    }

    let depth = 0;
    let end = open;
    for (; end < source.length; end += 1) {
      if (source.startsWith("//", end)) {
        const lineEnd = source.indexOf("\n", end + 2);
        end = lineEnd < 0 ? source.length : lineEnd;
        continue;
      }
      if (source.startsWith("/*", end)) {
        const commentEnd = source.indexOf("*/", end + 2);
        end = commentEnd < 0 ? source.length : commentEnd + 1;
        continue;
      }
      if (["'", '"', "`"].includes(source[end] ?? "")) {
        end = skipQuoted(source, end, source[end]) - 1;
        continue;
      }
      if (source[end] === "(") depth += 1;
      else if (source[end] === ")" && --depth === 0) {
        end += 1;
        break;
      }
    }
    calls.push({ start: index, text: source.slice(index, end) });
    index = end;
  }
  return calls;
}

test("test console messages use English", () => {
  const violations: string[] = [];
  for (const relativeRoot of testRoots) {
    for (const path of sourceFiles(join(repoRoot, relativeRoot))) {
      const source = readFileSync(path, "utf8");
      for (const call of outputCalls(source)) {
        if (!cjkText.test(call.text)) continue;
        const line = source.slice(0, call.start).split("\n").length;
        violations.push(`${path.slice(repoRoot.length + 1)}:${line}`);
      }
    }
  }
  assert.deepEqual(violations, [], `Use English for test console output:\n${violations.join("\n")}`);
});

import {
  createHighlighterCore,
  type GrammarState,
  type HighlighterCore,
  type LanguageRegistration,
  type DynamicImportThemeRegistration,
  type ThemedToken,
} from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import type { CSSProperties } from "react";
import type { CodeTheme } from "../../code-themes";
import { createLogger } from "../../logger";
import { createIncrementalTokenizer, type IncrementalTokenizer } from "./incremental-tokenizer";

const log = createLogger("highlight");

export type { ThemedToken };

export interface HighlightResult {
  lang: string;
  /** 每行若干 token;调用方负责按行渲染与行号 */
  lines: ThemedToken[][];
}

const themeImports: Record<CodeTheme, DynamicImportThemeRegistration> = {
  "github-light": () => import("shiki/themes/github-light.mjs"),
  "github-dark": () => import("shiki/themes/github-dark.mjs"),
  "vitesse-light": () => import("shiki/themes/vitesse-light.mjs"),
  "vitesse-dark": () => import("shiki/themes/vitesse-dark.mjs"),
  "min-light": () => import("shiki/themes/min-light.mjs"),
  "min-dark": () => import("shiki/themes/min-dark.mjs"),
  "github-light-high-contrast": () => import("shiki/themes/github-light-high-contrast.mjs"),
  "github-dark-high-contrast": () => import("shiki/themes/github-dark-high-contrast.mjs"),
};

type LangImport = () => Promise<{ default: LanguageRegistration[] }>;

/** 显式列出语言的动态导入,Vite 才能做静态分析与分包。 */
const langImports: Record<string, LangImport> = {
  typescript: () => import("shiki/langs/typescript.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsonc: () => import("shiki/langs/jsonc.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  less: () => import("shiki/langs/less.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  vue: () => import("shiki/langs/vue.mjs"),
  svelte: () => import("shiki/langs/svelte.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  mdx: () => import("shiki/langs/mdx.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  xml: () => import("shiki/langs/xml.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  csharp: () => import("shiki/langs/csharp.mjs"),
  objc: () => import("shiki/langs/objc.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  shellscript: () => import("shiki/langs/shellscript.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  graphql: () => import("shiki/langs/graphql.mjs"),
  dockerfile: () => import("shiki/langs/dockerfile.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  lua: () => import("shiki/langs/lua.mjs"),
  perl: () => import("shiki/langs/perl.mjs"),
  zig: () => import("shiki/langs/zig.mjs"),
  dart: () => import("shiki/langs/dart.mjs"),
  elixir: () => import("shiki/langs/elixir.mjs"),
  haskell: () => import("shiki/langs/haskell.mjs"),
  scala: () => import("shiki/langs/scala.mjs"),
  r: () => import("shiki/langs/r.mjs"),
  vim: () => import("shiki/langs/vim.mjs"),
  ini: () => import("shiki/langs/ini.mjs"),
  make: () => import("shiki/langs/make.mjs"),
  cmake: () => import("shiki/langs/cmake.mjs"),
  bat: () => import("shiki/langs/bat.mjs"),
};

const extensionToLang: Record<string, string> = {
  ts: "typescript", mts: "typescript", cts: "typescript",
  js: "javascript", mjs: "javascript", cjs: "javascript",
  jsx: "jsx", tsx: "tsx",
  json: "json", jsonc: "jsonc", json5: "jsonc",
  css: "css", scss: "scss", sass: "scss", less: "less",
  html: "html", htm: "html", vue: "vue", svelte: "svelte",
  md: "markdown", markdown: "markdown", mdx: "mdx",
  yml: "yaml", yaml: "yaml", toml: "toml",
  xml: "xml", svg: "xml", xsl: "xml", plist: "xml",
  py: "python", pyi: "python",
  go: "go", rs: "rust", java: "java", kt: "kotlin", kts: "kotlin", swift: "swift",
  c: "c", h: "c", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", ino: "cpp",
  cs: "csharp", m: "objc", mm: "objc",
  php: "php", rb: "ruby", rake: "ruby",
  sh: "shellscript", bash: "shellscript", zsh: "shellscript",
  sql: "sql", graphql: "graphql", gql: "graphql",
  lua: "lua", pl: "perl", pm: "perl", zig: "zig", dart: "dart",
  ex: "elixir", exs: "elixir", hs: "haskell", scala: "scala", r: "r",
  vim: "vim", bat: "bat", cmd: "bat",
  ini: "ini", cfg: "ini", conf: "ini", env: "ini", properties: "ini",
  mk: "make", cmake: "cmake",
  diff: "diff", patch: "diff",
};

/** 扩展名 → shiki 语言;不支持时返回 null,调用方按纯文本渲染。 */
export function languageForPath(path: string): string | null {
  const name = path.split("/").pop() ?? path;
  if (name.toLowerCase() === "dockerfile") return "dockerfile";
  if (name.toLowerCase() === "makefile") return "make";
  if (name.toLowerCase() === "cmakelists.txt") return "cmake";
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  return extensionToLang[ext] ?? null;
}

let highlighterPromise: Promise<HighlighterCore> | null = null;
const pendingLangs = new Map<string, Promise<boolean>>();

function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes: [],
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    });
    highlighterPromise.catch(() => {
      highlighterPromise = null;
    });
  }
  return highlighterPromise;
}

async function ensureLanguage(highlighter: HighlighterCore, lang: string): Promise<boolean> {
  if (highlighter.getLoadedLanguages().includes(lang)) return true;
  let pending = pendingLangs.get(lang);
  if (!pending) {
    const load = langImports[lang];
    if (!load) return false;
    pending = load()
      .then((module) => highlighter.loadLanguage(module.default))
      .then(() => true)
      .catch((error) => {
        log.error(`language load failed: ${lang}`, error);
        return false;
      })
      .finally(() => pendingLangs.delete(lang));
    pendingLangs.set(lang, pending);
  }
  return pending;
}

const plainFenceLangs = new Set(["text", "txt", "plaintext", "plain", "none"]);

/** 围栏信息里的简写,补上扩展名表没有的叫法。 */
const fenceAliases: Record<string, string> = {
  shell: "shellscript",
  console: "shellscript",
  "c++": "cpp",
  "c#": "csharp",
  "objective-c": "objc",
  objectivec: "objc",
  golang: "go",
  docker: "dockerfile",
};

/** 代码块语言标记 → shiki 语言;纯文本或不认识时返回 null。 */
export function languageForFence(info: string): string | null {
  const token = info.trim().toLowerCase().split(/[\s,{]+/)[0] ?? "";
  if (!token || plainFenceLangs.has(token)) return null;
  if (langImports[token]) return token;
  const alias = fenceAliases[token] ?? extensionToLang[token];
  if (alias && langImports[alias]) return alias;
  return null;
}

/** shiki 在渲染进程主线程同步分词;过大的文本直接退回纯文本,避免卡死整个界面。 */
export const maxHighlightChars = 120_000;
/** 单行过长(如压缩后的 JS/JSON)时 TextMate 分词会极慢,超过该长度的行不再分词。 */
const maxHighlightLineLength = 2000;
/** 单行分词耗时上限(毫秒)。 */
const maxHighlightLineMs = 100;

async function prepareHighlighter(lang: string, theme: CodeTheme): Promise<HighlighterCore | null> {
  if (!Object.hasOwn(langImports, lang)) return null;
  try {
    const highlighter = await getHighlighter();
    const [supported] = await Promise.all([
      ensureLanguage(highlighter, lang),
      highlighter.getLoadedThemes().includes(theme) ? undefined : highlighter.loadTheme(themeImports[theme]),
    ]);
    return supported ? highlighter : null;
  } catch (error) {
    log.error(`highlighter setup failed: ${lang}, ${theme}`, error);
    return null;
  }
}

export async function highlightSnippet(lang: string, content: string, theme: CodeTheme): Promise<ThemedToken[][] | null> {
  const highlighter = await prepareHighlighter(lang, theme);
  if (!highlighter) return null;
  try {
    const result = highlighter.codeToTokens(content, {
      lang,
      theme,
      tokenizeMaxLineLength: maxHighlightLineLength,
      tokenizeTimeLimit: maxHighlightLineMs,
    });
    return result.tokens;
  } catch (error) {
    log.error(`codeToTokens failed: ${lang}`, error);
    return null;
  }
}

/**
 * 某个语言的增量分词器:文本只在末尾追加时(流式写入的差异)只对新增的行分词,而不是整份重来。
 * 语言不支持或加载失败时返回 null。
 */
export async function createLineTokenizer(lang: string, theme: CodeTheme): Promise<IncrementalTokenizer | null> {
  const highlighter = await prepareHighlighter(lang, theme);
  if (!highlighter) return null;
  return createIncrementalTokenizer<GrammarState>((text, state) => {
    try {
      const result = highlighter.codeToTokens(text, {
        lang,
        theme,
        tokenizeMaxLineLength: maxHighlightLineLength,
        tokenizeTimeLimit: maxHighlightLineMs,
        ...(state ? { grammarState: state } : {}),
      });
      const next = highlighter.getLastGrammarState(result.tokens);
      // 拿不到结束状态就无法接着分词,按失败处理,调用方退回纯文本。
      return next ? { tokens: result.tokens, state: next } : null;
    } catch (error) {
      log.error(`codeToTokens failed: ${lang}`, error);
      return null;
    }
  });
}

/** 按文件路径高亮;语言不支持或加载失败时返回 null(纯文本)。 */
export async function highlightDocument(path: string, content: string, theme: CodeTheme): Promise<HighlightResult | null> {
  const lang = languageForPath(path);
  if (!lang || content.length > maxHighlightChars) return null;
  // 先让出一次事件循环,保证切换/关闭标签等交互先绘制,再做同步分词。
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const lines = await highlightSnippet(lang, content, theme);
  if (!lines) return null;
  return { lang, lines };
}

export function tokenStyle(token: ThemedToken): CSSProperties {
  const flags = token.fontStyle ?? 0;
  return {
    color: token.color,
    fontStyle: flags & 1 ? "italic" : undefined,
    fontWeight: flags & 2 ? 600 : undefined,
    textDecoration: flags & 4 ? "underline" : undefined,
  };
}

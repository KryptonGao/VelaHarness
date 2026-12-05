import { Fragment, useContext, useEffect, useState, type ReactNode } from "react";
import { CodeThemeContext, type CodeTheme } from "../code-themes";
import { highlightSnippet, languageForFence, maxHighlightChars, tokenStyle, type ThemedToken } from "./preview/highlighter";

/** Markdown code element shared by replies and previews. Keep the source visible as it streams. */
export function HighlightedCode({ className, children }: { className?: string; children?: ReactNode }) {
  const theme = useContext(CodeThemeContext);
  const lang = languageForFence(className?.match(/\blanguage-([^\s]+)/)?.[1] ?? "");
  const code = typeof children === "string" ? children : null;
  const [result, setResult] = useState<{ lang: string; code: string; theme: CodeTheme; lines: ThemedToken[][] } | null>(null);
  useEffect(() => {
    if (!lang || !code || code.length > maxHighlightChars) return;
    let active = true;
    // Coalesce rapid edits to a growing fence before tokenizing it again.
    const timer = window.setTimeout(async () => {
      const lines = await highlightSnippet(lang, code, theme);
      if (active && lines) setResult({ lang, code, theme, lines });
    }, 80);
    return () => { active = false; window.clearTimeout(timer); };
  }, [lang, code, theme]);

  const lines = result && result.lang === lang && result.code === code && result.theme === theme ? result.lines : null;
  return <code className={className}>{lines ? lines.map((line, i) => (
    <Fragment key={i}>{i > 0 && "\n"}{line.map((token, j) => <span key={j} style={tokenStyle(token)}>{token.content}</span>)}</Fragment>
  )) : children}</code>;
}

import { CodeThemeContext, codeThemes, type CodeThemeFamily } from "../../code-themes";
import type { ColorScheme } from "../../themes";
import { HighlightedCode } from "../HighlightedCode";
import type { SettingsCopy } from "../settings-copy";

const sample = `const themePreview: ThemeConfig = {
  surface: "sidebar",
  accent: "#339CFF",
  contrast: 45,
};`;
const lineNumbers = sample.split("\n").map((_, i) => i + 1).join("\n");

interface CodeThemePreviewProps {
  scheme: ColorScheme;
  family: CodeThemeFamily;
  active: boolean;
  text: SettingsCopy["appearance"];
}

export function CodeThemePreview({ scheme, family, active, text }: CodeThemePreviewProps) {
  const title = scheme === "light" ? text.lightCodePreview : text.darkCodePreview;
  const variant = `${family} ${scheme === "light" ? "Light" : "Dark"}`;
  return (
    <figure className="code-theme-preview" aria-label={title} aria-current={active || undefined}>
      <figcaption>
        <span className="code-theme-preview-label"><strong>{title}</strong>{variant}</span>
        <span className="code-theme-preview-badge">{active ? text.activeCodePreview : text[scheme]}</span>
      </figcaption>
      <pre data-scheme={scheme}>
        <span className="code-theme-preview-gutter" aria-hidden="true">{lineNumbers}</span>
        <CodeThemeContext.Provider value={codeThemes[family][scheme]}>
          <HighlightedCode className="language-typescript">{sample}</HighlightedCode>
        </CodeThemeContext.Provider>
      </pre>
    </figure>
  );
}

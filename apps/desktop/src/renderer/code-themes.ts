import { createContext } from "react";
import type { ColorScheme } from "./themes";

export const codeThemes = {
  GitHub: { light: "github-light", dark: "github-dark" },
  Vitesse: { light: "vitesse-light", dark: "vitesse-dark" },
  Minimal: { light: "min-light", dark: "min-dark" },
  "GitHub HC": { light: "github-light-high-contrast", dark: "github-dark-high-contrast" },
} as const;

export type CodeThemeFamily = keyof typeof codeThemes;
export type CodeTheme = (typeof codeThemes)[CodeThemeFamily][ColorScheme];

export function isCodeThemeFamily(value: unknown): value is CodeThemeFamily {
  return typeof value === "string" && Object.hasOwn(codeThemes, value);
}

export const CodeThemeContext = createContext<CodeTheme>(codeThemes.GitHub.light);

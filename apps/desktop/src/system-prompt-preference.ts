import { promptAssemblyModes, systemPromptProfiles, type PromptAssemblyMode, type SystemPromptProfile } from "@vela/shared";

export const promptPreferenceKey = "vela.systemPromptProfile";
export const promptAssemblyPreferenceKey = "vela.promptAssembly";
export const globalPromptPreferenceKey = "vela.globalPrompt";
export const maxGlobalPromptLength = 16_000;

export function parseGlobalPrompt(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value !== "string" || value.length > maxGlobalPromptLength) {
    throw new Error("Invalid global prompt");
  }
  return value.trim();
}

/** An absent or unrecognized preference leaves startup selection to VELA_SYSTEM_PROMPT. */
export function readPromptPreference(storage: { getItem(key: string): string | null | undefined }): SystemPromptProfile | undefined {
  const value = storage.getItem(promptPreferenceKey);
  return systemPromptProfiles.find(profile => profile === value);
}

/** An absent or unrecognized preference leaves startup selection to VELA_PROMPT_ASSEMBLY. */
export function readPromptAssemblyPreference(storage: { getItem(key: string): string | null | undefined }): PromptAssemblyMode | undefined {
  const value = storage.getItem(promptAssemblyPreferenceKey);
  return promptAssemblyModes.find(mode => mode === value);
}

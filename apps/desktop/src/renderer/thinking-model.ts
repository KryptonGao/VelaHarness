import { supportsRunningSummary } from "@vela/shared";

export interface ThinkingModelSource {
  model?: string;
  modelName?: string;
  provider?: string;
  turnStopped?: boolean;
  turnFailed?: boolean;
  turnStartedAt?: number;
}

export interface ThinkingModelLabel {
  id: string;
  name: string;
  provider: string;
}

/** ID 或显示名称任一位置包含 gpt 即匹配，不区分大小写。 */
export function supportsThinkingGroups(message: ThinkingModelSource): boolean {
  return supportsRunningSummary(message.model, message.modelName);
}

/** 按消息原始 provider/id 查显示名称，不使用当前选中的模型。 */
export function thinkingModelName(message: ThinkingModelSource, models: readonly ThinkingModelLabel[]): string | undefined {
  if (message.modelName !== undefined) return message.modelName;
  if (!message.model) return undefined;
  const matches = models.filter(model => model.id === message.model && (!message.provider || model.provider === message.provider));
  const names = new Set(matches.map(model => model.name));
  return names.size === 1 ? matches[0]?.name : undefined;
}

/** Only the original model identity and the current run may share a group. */
export function continuesThinkingSection(previous: ThinkingModelSource, next: ThinkingModelSource): boolean {
  return previous.model === next.model && previous.provider === next.provider && supportsThinkingGroups(previous) === supportsThinkingGroups(next)
    && (!previous.modelName || !next.modelName || previous.modelName === next.modelName)
    && !previous.turnStopped && !previous.turnFailed
    && (previous.turnStartedAt === undefined || next.turnStartedAt === undefined || previous.turnStartedAt === next.turnStartedAt);
}

export function partitionThinkingGroups<T extends ThinkingModelSource & { id: string }>(messages: T[]): { id: string; coherent: boolean; messages: T[] }[] {
  const sections: { id: string; coherent: boolean; messages: T[] }[] = [];
  for (const message of messages) {
    const coherent = supportsThinkingGroups(message);
    const previous = sections[sections.length - 1];
    if (previous && continuesThinkingSection(previous.messages.at(-1)!, message)) previous.messages.push(message);
    else sections.push({ id: message.id, coherent, messages: [message] });
  }
  return sections;
}

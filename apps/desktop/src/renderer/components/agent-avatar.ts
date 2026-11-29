import { createAvatar } from "@dicebear/core";
import * as bottts from "@dicebear/bottts";

// 会话中的随机 UUID 已持久化：直接作种子即可随机分配，同时跨位置、重载保持一致。
// 固定依赖版本和渲染选项，避免运行状态、名字或主题改变头像。
const avatars = new Map<string, string>();
const cacheLimit = 256;

function renderAvatar(agentId: string, alternateEyes = false): string {
  const svg = createAvatar(bottts, {
    seed: agentId,
    size: 64,
    textureProbability: 0,
    eyes: alternateEyes ? ["happy"] : ["eva", "glow", "happy", "robocop", "round"],
    mouth: ["grill01", "smile01", "smile02", "square01"],
  }).toString();
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

// This is the approved /root portrait, independent of the conversation UUID.
export const mainAgentAvatarUri = renderAvatar("/root");

export function agentAvatarDataUri(agentId: string): string {
  const cached = avatars.get(agentId);
  if (cached) return cached;
  const candidate = renderAvatar(agentId);
  // Different seeds can render identical art. Reserve the portrait itself, not just its seed.
  const uri = candidate === mainAgentAvatarUri ? renderAvatar(agentId, true) : candidate;
  if (avatars.size >= cacheLimit) avatars.delete(avatars.keys().next().value!);
  avatars.set(agentId, uri);
  return uri;
}

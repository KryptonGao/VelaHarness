import { memo } from "react";
import { agentAvatarDataUri, mainAgentAvatarUri } from "./agent-avatar";

/** 旁边已有代理名称；头像仅作身份辅助，状态由独立标记表达。 */
export const AgentAvatar = memo(function AgentAvatar({ agentId, icon, size = 20 }: { agentId: string; icon?: string; size?: number }) {
  return <Portrait src={agentAvatarDataUri(icon ?? agentId)} size={size} />;
});

export function MainAgentAvatar({ size = 20 }: { size?: number }) {
  return <Portrait src={mainAgentAvatarUri} size={size} />;
}

function Portrait({ src, size }: { src: string; size: number }) {
  return (
    <img
      className="agent-avatar"
      src={src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}

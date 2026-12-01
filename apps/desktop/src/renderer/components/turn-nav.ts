import { tr } from "../locale";
import type { UiMessage } from "../hooks/useSession";
import { selectFinalReplies } from "./final-replies";

/** 至少达到这个轮次才在左侧显示轮次导航点。 */
export const TURN_NAV_MIN_TURNS = 4;

export const TURN_NAV_ROW_HEIGHT = 14;
export const TURN_NAV_RAIL_PADDING = 4;
export const TURN_NAV_WINDOW_THRESHOLD = 64;
export const TURN_NAV_RAIL_MAX_HEIGHT = 256 * TURN_NAV_ROW_HEIGHT + 2 * TURN_NAV_RAIL_PADDING;
const TURN_NAV_OVERSCAN = 8;
const TURN_NAV_INITIAL_HEIGHT = 24 * TURN_NAV_ROW_HEIGHT;

export function turnNavRailRowTop(index: number): number {
  return TURN_NAV_RAIL_PADDING + index * TURN_NAV_ROW_HEIGHT;
}

function clampRailScrollTop(scrollTop: number, height: number, count: number): number {
  return Math.max(0, Math.min(scrollTop, turnNavRailRowTop(count) + TURN_NAV_RAIL_PADDING - height));
}

export function turnNavRailIndices(
  count: number,
  scrollTop: number,
  height: number,
  retained: readonly (number | null)[],
): number[] {
  if (count <= TURN_NAV_WINDOW_THRESHOLD) return Array.from({ length: count }, (_, index) => index);
  const viewport = Math.min(TURN_NAV_RAIL_MAX_HEIGHT, height || TURN_NAV_INITIAL_HEIGHT);
  const top = clampRailScrollTop(scrollTop, viewport, count) - TURN_NAV_RAIL_PADDING;
  const start = Math.max(0, Math.floor(top / TURN_NAV_ROW_HEIGHT) - TURN_NAV_OVERSCAN);
  const end = Math.min(count, Math.ceil((top + viewport) / TURN_NAV_ROW_HEIGHT) + TURN_NAV_OVERSCAN);
  const indices = new Set(Array.from({ length: end - start }, (_, index) => start + index));
  for (const index of retained) {
    if (index !== null && index >= 0 && index < count) indices.add(index);
  }
  return [...indices].sort((left, right) => left - right);
}

export function revealTurnNavRailRow(index: number, count: number, scrollTop: number, height: number): number {
  const top = index === 0 ? 0 : turnNavRailRowTop(index);
  const bottom = turnNavRailRowTop(index + 1) + (index === count - 1 ? TURN_NAV_RAIL_PADDING : 0);
  return clampRailScrollTop(top < scrollTop ? top : Math.max(scrollTop, bottom - height), height, count);
}

/** 指针进入对话区左缘这个宽度内时显示圆点，移出滞回阈值后收起。 */
export const TURN_NAV_REVEAL_PX = 52;
export const TURN_NAV_HIDE_PX = 72;

export function nextTurnNavReveal(currentlyVisible: boolean, offsetX: number): boolean {
  if (!Number.isFinite(offsetX) || offsetX < 0) return false;
  return currentlyVisible ? offsetX <= TURN_NAV_HIDE_PX : offsetX <= TURN_NAV_REVEAL_PX;
}

export interface TurnNavTurnInput {
  id: string;
  user: Pick<UiMessage, "text" | "images" | "timestamp"> | null;
  assistants: readonly UiMessage[];
}

export interface TurnNavItem {
  id: string;
  index: number;
  prompt: string;
  replyPreview: string | null;
  timestamp: number | null;
}

const MAX_PROMPT_CHARS = 220;
const MAX_REPLY_CHARS = 320;

/** 把 Markdown 片段压缩成纯文本单段摘要，避免在悬浮预览卡片里露出 `#`、反引号或 URL 噪点。 */
export function summarizeNavText(raw: string, maxChars: number): string {
  const cleaned = raw
    .replace(/```[^\n]*\n([\s\S]*?)```/g, (_, code: string) => ` ${code.trim()} `)
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt: string) => alt.trim() || tr("[图片]", "[Image]"))
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s+|[-*+]\s+|\d+\.\s+)/gm, "")
    .replace(/(\*\*|__|~~|\*|_)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function buildTurnNavItems(turns: readonly TurnNavTurnInput[]): TurnNavItem[] {
  return turns.map((turn, index) => {
    let prompt: string | undefined;
    let preview: { text: string | null; timestamp: number | null } | undefined;
    const getPreview = () => {
      if (preview) return preview;
      const finals = selectFinalReplies(turn.assistants);
      const replySource = finals.length > 0
        ? finals.map((reply) => reply.text.trim()).filter(Boolean).join(" ")
        : (turn.assistants.findLast((message) => message.text.trim().length > 0)?.text ?? "");
      const lastAssistant = turn.assistants.at(-1);
      return preview = {
        text: (replySource && summarizeNavText(replySource, MAX_REPLY_CHARS)) || null,
        timestamp: turn.user?.timestamp ?? finals.at(-1)?.timestamp ?? lastAssistant?.timestamp ?? lastAssistant?.turnCompletedAt ?? null,
      };
    };
    return {
      id: turn.id,
      index,
      get prompt() {
        return prompt ??= (turn.user ? summarizeNavText(turn.user.text, MAX_PROMPT_CHARS) : "")
          || (turn.user?.images?.length ? tr("[图片]", "[Image]") : tr("助手消息", "Assistant message"));
      },
      get replyPreview() { return getPreview().text; },
      get timestamp() { return turn.user?.timestamp ?? getPreview().timestamp; },
    };
  });
}

/**
 * 根据滚动位置与各轮顶部坐标选出当前所在轮次：
 * 贴底时始终高亮最后一轮，贴顶时高亮第一轮，中间按视口上方参考线二分查找。
 */
export function findActiveTurnIndex(input: {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  turnCount: number;
  getTurnTop: (index: number) => number;
  referenceOffset?: number;
}): number {
  const { scrollTop, scrollHeight, clientHeight, turnCount, getTurnTop } = input;
  if (turnCount <= 0) return -1;
  if (turnCount === 1) return 0;
  if (scrollHeight - scrollTop - clientHeight <= 16) return turnCount - 1;
  if (scrollTop <= 8) return 0;

  const offset = input.referenceOffset ?? Math.min(120, Math.max(48, clientHeight * 0.22));
  const threshold = scrollTop + offset;

  let low = 0;
  let high = turnCount - 1;
  let best = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (getTurnTop(mid) <= threshold) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

/** 计算悬浮预览卡片相对 `.turn-nav` 的纵向位置，保证卡片对齐悬停点且不越出顶底边界。 */
export function positionTurnNavPopover(input: {
  dotCenterY: number;
  popoverHeight: number;
  railHeight: number;
  minTop?: number;
  maxBottom?: number;
}): { top: number } {
  const minTop = input.minTop ?? 0;
  const maxBottom = input.maxBottom ?? input.railHeight;
  const desired = input.dotCenterY - 28;
  const limit = Math.max(minTop, maxBottom - input.popoverHeight);
  return { top: Math.max(minTop, Math.min(desired, limit)) };
}

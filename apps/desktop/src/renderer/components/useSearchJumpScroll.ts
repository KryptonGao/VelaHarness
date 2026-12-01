import { useEffect, useMemo, type RefObject } from "react";
import type { UiMessage } from "../hooks/useSession";
import { fadeSearchHighlight, highlightMatches } from "./search-highlight";
import { findJumpMessage, searchJumpLifetimeMs, searchJumpStore, type SearchJump } from "./search-jump";

/** The highlight stays this long after the jump, then fades out of the chat. */
const highlightMs = 6000;

interface Options {
  jump: SearchJump | null;
  /** This view shows `conversationId` and may scroll. */
  enabled: boolean;
  conversationId: string | null;
  messages: readonly UiMessage[];
  /** Turn that contains a message, as it is rendered. */
  turnIdOf: (messageId: string) => string | null;
  scrollerRef: RefObject<HTMLElement | null>;
  findTurn: (turnId: string) => HTMLElement | null;
  revealTurn?: (turnId: string) => boolean;
  scrollTo: (top: number) => void;
  /** Stop following the end of the chat, so the jump is not undone by new content. */
  release: () => void;
}

/**
 * Scroll the open chat to the message a search hit pointed at, then highlight the matched text.
 * Waits for the chat's messages to load and for the turn to render, and gives up after a few seconds.
 */
export function useSearchJumpScroll({ jump, enabled, conversationId, messages, turnIdOf, scrollerRef, findTurn, revealTurn, scrollTo, release }: Options): void {
  const turnId = useMemo(() => {
    if (!jump || !enabled || jump.conversationId !== conversationId) return null;
    const messageId = findJumpMessage(messages, jump);
    return messageId ? turnIdOf(messageId) : null;
  }, [jump, enabled, conversationId, messages, turnIdOf]);
  useEffect(() => {
    if (!jump || !enabled || jump.conversationId !== conversationId) return;
    const age = Date.now() - jump.requestedAt;
    if (age >= searchJumpLifetimeMs) { searchJumpStore.clear(jump.nonce); return; }
    const expire = window.setTimeout(() => searchJumpStore.clear(jump.nonce), searchJumpLifetimeMs - age);
    let frame = 0;
    let tries = 0;
    let requested = false;
    const attempt = () => {
      const scroller = scrollerRef.current;
      if (!scroller || !turnId) return;
      if (!requested && revealTurn) {
        release();
        requested = revealTurn(turnId);
      }
      const turn = findTurn(turnId);
      if (!turn) {
        // The turn may not be rendered yet.
        if (++tries < 90) frame = requestAnimationFrame(attempt);
        return;
      }
      release();
      const inset = parseFloat(getComputedStyle(scroller).paddingTop) || 0;
      const viewTop = () => scroller.getBoundingClientRect().top;
      const toTurn = () => scrollTo(Math.max(0, scroller.scrollTop + turn.getBoundingClientRect().top - viewTop() - inset));
      // Turns off screen are laid out lazily, so place the turn first, then the text inside it.
      const toText = () => {
        const rect = highlightMatches(turn, jump.keywords)?.getBoundingClientRect();
        if (rect && rect.height > 0) scrollTo(Math.max(0, scroller.scrollTop + rect.top - viewTop() - scroller.clientHeight / 3));
        else toTurn();
      };
      toTurn();
      frame = requestAnimationFrame(() => {
        toText();
        // Laying out the turn can move things once more.
        frame = requestAnimationFrame(() => {
          toText();
          fadeSearchHighlight(highlightMs);
          searchJumpStore.clear(jump.nonce);
        });
      });
    };
    if (turnId) frame = requestAnimationFrame(attempt);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(expire);
    };
  }, [jump, enabled, conversationId, turnId, scrollerRef, findTurn, revealTurn, scrollTo, release]);
}

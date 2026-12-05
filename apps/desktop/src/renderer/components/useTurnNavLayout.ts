import { useLayoutEffect, useState, type RefObject } from "react";

const viewportMultiple = 1.5;
const maxThresholdPx = 960;
const short = { visible: false, measureLatestProcess: false };
const tall = { visible: true, measureLatestProcess: false };
const turnBlock = ":scope > :is([data-turn-id], .assistant-turn, .assistant-live-turn)";
const processBody = ":scope > .time-spent-collapsible > .time-spent-body";

export function useTurnNavLayout(
  scrollerRef: RefObject<HTMLDivElement | null>,
  surfaceRef: RefObject<HTMLDivElement | null>,
  surfaceKey: string,
  turnCount: number,
  enabled: boolean,
) {
  const [layout, setLayout] = useState(short);
  const [latestContent, setLatestContent] = useState<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const surface = surfaceRef.current;
    if (!enabled || turnCount < 2 || !scroller || !surface) {
      setLayout(short);
      return;
    }

    let blocks: HTMLElement[] = [];
    const measure = () => {
      // The scroll area extends behind the composer and sometimes the title bar.
      const style = getComputedStyle(scroller);
      const viewport = scroller.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      if (viewport <= 0) { setLayout(short); return; }
      const threshold = Math.min(maxThresholdPx, viewport * viewportMultiple);
      const gap = parseFloat(getComputedStyle(surface).rowGap);
      // In a windowed history the inter-turn gaps alone already exceed the cap.
      if ((turnCount - 1) * gap > threshold) { setLayout(tall); return; }

      // Subtract the outer process disclosure at its current (possibly animating) height.
      let height = Math.max(0, blocks.length - 1) * gap;
      for (const block of blocks) {
        const body = block.matches(".assistant-turn") ? block.querySelector(processBody) : null;
        height += block.getBoundingClientRect().height - (body?.getBoundingClientRect().height ?? 0);
        if (height > threshold) { setLayout(tall); return; }
      }
      // Mount the latest process for measurement only if it can change the result.
      if (!latestContent) { setLayout(short); return; }
      const visible = height + latestContent.getBoundingClientRect().height > threshold;
      setLayout(previous => previous.measureLatestProcess && previous.visible === visible
        ? previous : { visible, measureLatestProcess: true });
    };

    const observer = new ResizeObserver(measure);
    const observeBlocks = () => {
      observer.disconnect();
      observer.observe(scroller);
      blocks = Array.from(surface.querySelectorAll<HTMLElement>(turnBlock));
      for (const block of blocks) observer.observe(block, { box: "border-box" });
      if (latestContent) observer.observe(latestContent);
      measure();
    };
    observeBlocks();
    // A live reply can become a completed turn without changing the turn count.
    const changes = new MutationObserver(observeBlocks);
    changes.observe(surface, { childList: true });
    return () => { observer.disconnect(); changes.disconnect(); };
  }, [scrollerRef, surfaceRef, surfaceKey, turnCount, enabled, latestContent]);

  return { ...layout, latestProcessRef: enabled && turnCount >= 2 ? setLatestContent : undefined };
}

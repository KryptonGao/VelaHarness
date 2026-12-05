import { useEffect, useState } from "react";
import type { ThinkingActivity } from "../components/thinking-activity";

/** Keep the thought headline for quick calls. Streaming updates to one call keep the same timer. */
export function useDelayedThinkingActivity(activity: ThinkingActivity | null): ThinkingActivity | null {
  const id = activity?.tool.id ?? null;
  const [visibleId, setVisibleId] = useState<string | null>(null);

  useEffect(() => {
    setVisibleId(null);
    if (id === null) return;
    const timer = window.setTimeout(() => setVisibleId(id), 500);
    return () => window.clearTimeout(timer);
  }, [id]);

  return visibleId === id ? activity : null;
}

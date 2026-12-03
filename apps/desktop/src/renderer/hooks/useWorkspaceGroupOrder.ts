import { useMemo } from "react";
import type { ConversationGroup } from "../components/conversation-search";
import { isWorkspaceOrder, moveWorkspaceInOrder, reconcileWorkspaceGroups, workspaceOrderKey, type WorkspacePlacement } from "../components/workspace-group-order";
import { useStoredState } from "./useStoredState";

export function useWorkspaceGroupOrder(groups: readonly ConversationGroup[]) {
  const [savedOrder, setSavedOrder] = useStoredState<readonly string[]>(workspaceOrderKey, [], isWorkspaceOrder);
  const { order, orderedGroups } = useMemo(() => reconcileWorkspaceGroups(groups, savedOrder), [groups, savedOrder]);
  if (order !== savedOrder) setSavedOrder(order);

  const moveWorkspace = (source: string, target: string, placement: WorkspacePlacement) => {
    setSavedOrder(current => moveWorkspaceInOrder(current, source, target, placement));
  };
  return { orderedGroups, moveWorkspace };
}

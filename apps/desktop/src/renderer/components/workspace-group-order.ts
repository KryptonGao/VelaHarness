import type { ConversationGroup } from "./conversation-search";

export const workspaceOrderKey = "vela.workspaceOrder";
export type WorkspacePlacement = "before" | "after";

export const isWorkspaceOrder = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(path => typeof path === "string" && path.length > 0) && new Set(value).size === value.length;

export function reconcileWorkspaceGroups(groups: readonly ConversationGroup[], savedOrder: readonly string[]) {
  const newGroups = new Map(groups.map(group => [group.cwd, group]));
  const existingGroups: ConversationGroup[] = [];
  for (const cwd of savedOrder) {
    const group = newGroups.get(cwd);
    if (!group) continue;
    existingGroups.push(group);
    newGroups.delete(cwd);
  }
  return {
    orderedGroups: [...newGroups.values(), ...existingGroups],
    order: newGroups.size ? [...newGroups.keys(), ...savedOrder] : savedOrder,
  };
}

export function moveWorkspaceInOrder(order: readonly string[], source: string, target: string, placement: WorkspacePlacement) {
  const from = order.indexOf(source), anchor = order.indexOf(target);
  if (from < 0 || anchor < 0 || from === anchor) return order;
  const to = anchor + Number(placement === "after") - Number(from < anchor);
  if (from === to) return order;
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, source);
  return next;
}

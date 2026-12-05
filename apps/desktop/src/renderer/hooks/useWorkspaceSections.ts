import { useMemo } from "react";
import type { ConversationGroup } from "../components/conversation-search";
import type { WorkspacePlacement } from "../components/workspace-group-order";
import { assignWorkspaceSection, createWorkspaceSection, defaultWorkspaceSections, isWorkspaceSections, moveWorkspaceSection,
  partitionWorkspaceGroups, workspaceSectionsKey } from "../components/workspace-sections";
import { tr } from "../locale";
import { isBoolean, isBooleanRecord, useStoredState } from "./useStoredState";

export function useWorkspaceSections(orderedGroups: readonly ConversationGroup[]) {
  const [layout, setLayout] = useStoredState(workspaceSectionsKey, defaultWorkspaceSections, isWorkspaceSections);
  const [pinned, setPinned] = useStoredState<Record<string, boolean>>("vela.pinnedWorkspaces", {}, isBooleanRecord);
  const [pinnedCollapsed, setPinnedCollapsed] = useStoredState("vela.pinnedWorkspacesCollapsed", false, isBoolean);
  const [collapsed, setCollapsed] = useStoredState<Record<string, boolean>>("vela.collapsedWorkspaceSections", {}, isBooleanRecord);
  const groupsBySection = useMemo(() => partitionWorkspaceGroups(orderedGroups, layout, pinned), [orderedGroups, layout, pinned]);
  const pinnedLabel = tr("置顶", "Pinned"), defaultLabel = tr("工作区", "Workspaces");
  const options = useMemo(() => [
    { id: "pinned", label: pinnedLabel },
    ...layout.order.map(id => ({ id, label: id === "other" ? defaultLabel : layout.names[id] })),
  ], [layout.order, layout.names, pinnedLabel, defaultLabel]);
  const hasCustom = layout.order.length > 1;
  const isCollapsed = (id: string) => id === "pinned" ? pinnedCollapsed : hasCustom && Boolean(collapsed[id]);
  const toggleCollapsed = (id: string) => {
    if (id === "pinned") setPinnedCollapsed(current => !current);
    else setCollapsed(current => ({ ...current, [id]: !current[id] }));
  };
  const homeSection = (cwd: string) => layout.order.includes(layout.assignments[cwd]) ? layout.assignments[cwd] : "other";
  const placeWorkspace = (cwd: string, id: string, newName?: string) => {
    const pin = id === "pinned";
    const next = newName !== undefined ? createWorkspaceSection(layout, id, newName, cwd)
      : pin ? layout : assignWorkspaceSection(layout, cwd, id);
    if (!pin && !next.order.includes(id)) return false;
    if (next === layout && pin === Boolean(pinned[cwd])) return false;
    if (next !== layout) setLayout(next);
    if (pin !== Boolean(pinned[cwd])) setPinned(current => {
      const updated = { ...current };
      if (pin) updated[cwd] = true;
      else delete updated[cwd];
      return updated;
    });
    return true;
  };
  const moveSection = (id: string, target: string, placement: WorkspacePlacement) => {
    const next = moveWorkspaceSection(layout, id, target, placement);
    if (next === layout) return null;
    setLayout(next);
    return next.order.indexOf(id) + 1 + Number(Boolean(groupsBySection.get("pinned")?.length));
  };
  return { groupsBySection, options, hasCustom, homeSection, placeWorkspace, moveSection, isCollapsed, toggleCollapsed,
    order: layout.order, collapsed, pinnedCollapsed };
}

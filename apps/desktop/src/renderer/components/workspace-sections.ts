import type { ConversationGroup } from "./conversation-search";
import { moveWorkspaceInOrder, type WorkspacePlacement } from "./workspace-group-order";

export type WorkspaceSections = {
  order: readonly string[];
  names: Readonly<Record<string, string>>;
  assignments: Readonly<Record<string, string>>;
};

export const workspaceSectionsKey = "vela.workspaceSections";
export const defaultWorkspaceSections: WorkspaceSections = { order: ["other"], names: {}, assignments: {} };
export const workspaceSectionNameLimit = 60;

const nameKey = (name: string) => name.trim().toLowerCase();

export function workspaceSectionNameError(name: string, existingNames: readonly string[]): "empty" | "duplicate" | "too-long" | null {
  const trimmed = name.trim();
  if (!trimmed) return "empty";
  if (trimmed.length > workspaceSectionNameLimit) return "too-long";
  return existingNames.some(existing => nameKey(existing) === nameKey(trimmed)) ? "duplicate" : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isSectionId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value === value.trim();

export function isWorkspaceSections(value: unknown): value is WorkspaceSections {
  if (!isRecord(value)) return false;
  const { order, names, assignments } = value;
  if (!Array.isArray(order) || !isRecord(names) || !isRecord(assignments)) return false;
  const ids = new Set();
  const seenNames = new Set<string>();
  for (const id of order) {
    if (!isSectionId(id) || id === "pinned" || ids.has(id)) return false;
    ids.add(id);
    if (id === "other") continue;
    const name = names[id];
    if (!Object.hasOwn(names, id) || typeof name !== "string" || name !== name.trim() || !name || name.length > workspaceSectionNameLimit) return false;
    const key = nameKey(name);
    if (seenNames.has(key)) return false;
    seenNames.add(key);
  }
  return ids.has("other") && Object.keys(names).length === seenNames.size &&
    Object.entries(assignments).every(([cwd, id]) => cwd.length > 0 && isSectionId(id));
}

export function partitionWorkspaceGroups(
  orderedGroups: readonly ConversationGroup[],
  sections: WorkspaceSections,
  pinnedWorkspaces: Readonly<Record<string, boolean>>,
): Map<string, ConversationGroup[]> {
  const pinned: ConversationGroup[] = [];
  const other: ConversationGroup[] = [];
  const partitions = new Map([["pinned", pinned]]);
  for (const id of sections.order) partitions.set(id, id === "other" ? other : []);
  for (const group of orderedGroups) {
    const { cwd } = group;
    if (pinnedWorkspaces[cwd] === true) {
      pinned.push(group);
      continue;
    }
    const id = Object.hasOwn(sections.assignments, cwd) ? sections.assignments[cwd] : "other";
    (id === "pinned" ? other : partitions.get(id) ?? other).push(group);
  }
  return partitions;
}

export function assignWorkspaceSection(sections: WorkspaceSections, cwd: string, sectionId: string): WorkspaceSections {
  if (!cwd || sectionId === "pinned" || !sections.order.includes(sectionId)) return sections;
  const assigned = Object.hasOwn(sections.assignments, cwd);
  if (sectionId === "other") {
    if (!assigned) return sections;
    const assignments = { ...sections.assignments };
    delete assignments[cwd];
    return { ...sections, assignments };
  }
  if (assigned && sections.assignments[cwd] === sectionId) return sections;
  return { ...sections, assignments: { ...sections.assignments, [cwd]: sectionId } };
}

export function createWorkspaceSection(sections: WorkspaceSections, id: string, name: string, cwd: string): WorkspaceSections {
  const otherIndex = sections.order.indexOf("other");
  if (!cwd || otherIndex === -1 || !isSectionId(id) || id === "pinned" || sections.order.includes(id) ||
      workspaceSectionNameError(name, Object.values(sections.names))) return sections;
  const order = [...sections.order];
  order.splice(otherIndex, 0, id);
  return { order, names: { ...sections.names, [id]: name.trim() }, assignments: { ...sections.assignments, [cwd]: id } };
}

export function moveWorkspaceSection(sections: WorkspaceSections, sourceId: string, targetId: string, placement: WorkspacePlacement): WorkspaceSections {
  if (sourceId === "pinned" || targetId === "pinned") return sections;
  const order = moveWorkspaceInOrder(sections.order, sourceId, targetId, placement);
  return order === sections.order ? sections : { ...sections, order };
}

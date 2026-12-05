import { useId, type PointerEventHandler, type ReactNode } from "react";
import { Icon } from "./icons";
import type { WorkspacePlacement } from "./workspace-group-order";

interface SidebarWorkspaceSectionProps {
  id: string;
  label: string;
  showTitle: boolean;
  collapsed: boolean;
  onToggle?: () => void;
  onDragStart?: PointerEventHandler<HTMLButtonElement>;
  dragging: boolean;
  workspaceDestination: boolean;
  drop?: WorkspacePlacement;
  children: ReactNode;
}

export function SidebarWorkspaceSection({ id, label, showTitle, collapsed, onToggle, onDragStart, dragging, workspaceDestination, drop, children }: SidebarWorkspaceSectionProps) {
  const listId = useId();
  const titleClass = `sidebar-section-title${id === "other" ? " sidebar-workspaces-title" : ""}`;
  return <section className={`sidebar-workspace-section${id === "pinned" ? " sidebar-pinned-workspaces" : ""}`}
    data-sidebar-section={id} data-section-dragging={dragging || undefined} data-workspace-destination={workspaceDestination || undefined} aria-label={label}>
    {showTitle ? <div className="sidebar-section-heading">
      {onToggle ? <button className={`${titleClass} sidebar-section-toggle`} type="button" title={label}
        aria-expanded={!collapsed} aria-controls={listId} onClick={onToggle} onPointerDown={onDragStart}
        data-section-sortable={onDragStart ? true : undefined}>
        <span className="sidebar-section-name">{label}</span>
        <span className={`sidebar-section-chevron${collapsed ? " collapsed" : ""}`} aria-hidden="true"><Icon name="chevron-down" size={12} /></span>
      </button> : <div className={titleClass}>{label}</div>}
    </div> : null}
    <div id={listId} className={`session-group-content${collapsed ? "" : " is-open"}`} inert={collapsed} aria-hidden={collapsed || undefined}>
      <div className="session-group-content-inner">{children}</div>
    </div>
    {drop ? <span data-section-drop={drop} aria-hidden="true" /> : null}
  </section>;
}

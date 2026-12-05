import { createElement, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { tr, trf } from "../locale";
import { positionSidePopover } from "./popover-position";
import { Icon } from "./icons";
import { workspaceSectionNameError, workspaceSectionNameLimit } from "./workspace-sections";

export type WorkspaceSectionPickerProps = {
  sectionOptions: readonly { id: string; label: string }[];
  sectionId: string;
  onSelectSection: (id: string) => void;
  onCreateSection: (name: string) => void;
};

/** 侧边栏工作区悬停信息卡:用原生 top layer 弹出,不被侧边栏滚动区裁切。 */
export function WorkspaceHoverCard({ anchor, name, cwd, folders, chatCount, pinned, onTogglePin, onEdit, onMoveUp, onMoveDown,
  sectionOptions, sectionId, onSelectSection, onCreateSection }: WorkspaceSectionPickerProps & {
  anchor: RefObject<HTMLElement | null>;
  name: string;
  cwd: string;
  /** 主要文件夹之外的附加文件夹。 */
  folders: readonly string[];
  chatCount: number;
  pinned: boolean;
  onTogglePin: () => void;
  onEdit?: () => void;
  onMoveUp?: (keyboard: boolean) => void;
  onMoveDown?: (keyboard: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = ref.current;
    const trigger = anchor.current;
    if (!card || !trigger) return;
    card.showPopover();
    const update = () => {
      const position = positionSidePopover(trigger.getBoundingClientRect(),
        { width: card.offsetWidth, height: card.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight });
      card.style.left = `${position.left}px`;
      card.style.top = `${position.top}px`;
      card.dataset.side = position.side;
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(trigger);
    observer.observe(card);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      if (card.matches(":popover-open")) card.hidePopover();
    };
  }, [anchor]);

  const pinLabel = pinned ? tr("取消置顶工作区", "Unpin workspace") : tr("置顶工作区", "Pin workspace");
  const chatLabel = chatCount === 1 ? tr("1 次聊天", "1 chat") : trf("{0} 次聊天", "{0} chats", chatCount);
  return (
    <div ref={ref} popover="manual" role="group" aria-label={name} className="workspace-hover-card">
      <div className="workspace-hover-card-head">
        <Icon name="folder" size={16} />
        <span className="workspace-hover-card-name">{name}</span>
        <button className="workspace-hover-card-pin" type="button" title={pinLabel} aria-label={`${pinLabel} · ${name}`}
          aria-pressed={pinned} onClick={onTogglePin}>
          <PinIcon filled={pinned} />
        </button>
      </div>
      <div className="workspace-hover-card-line"><Icon name="chat" size={16} /><span>{chatLabel}</span></div>
      <div className="workspace-hover-card-paths">
        <Icon name="folder" size={16} />
        <div>
          <span className="workspace-hover-card-path" title={cwd}>{cwd}</span>
          {folders.map(folder => <span key={folder} className="workspace-hover-card-path" title={folder}>{folder}</span>)}
        </div>
      </div>
      <SectionControls sectionOptions={sectionOptions} sectionId={sectionId}
        onSelectSection={onSelectSection} onCreateSection={onCreateSection} />
      {onEdit || onMoveUp || onMoveDown ? <div className="workspace-hover-card-actions">
        {onEdit ? <button className="workspace-hover-card-edit" type="button" onClick={onEdit}>
          <EditIcon /><span>{tr("编辑工作区", "Edit workspace")}</span>
        </button> : null}
        {onMoveUp || onMoveDown ? <div className="workspace-hover-card-order">
          <MoveButton direction="up" name={name} onMove={onMoveUp} />
          <MoveButton direction="down" name={name} onMove={onMoveDown} />
        </div> : null}
      </div> : null}
    </div>
  );
}

function SectionControls({ sectionOptions, sectionId, onSelectSection, onCreateSection }: WorkspaceSectionPickerProps) {
  const id = useId();
  const newButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<ReturnType<typeof workspaceSectionNameError>>(null);
  const newLabel = tr("新建分区", "New section");
  const nameLabel = tr("分区名称", "Section name");
  const createLabel = tr("创建", "Create");
  const cancelLabel = tr("取消", "Cancel");

  useLayoutEffect(() => {
    if (creating) nameInput.current?.focus();
  }, [creating]);

  const reset = () => {
    composing.current = false;
    setCreating(false);
    setName("");
    setError(null);
  };
  const cancel = () => {
    newButton.current?.focus({ preventScroll: true });
    reset();
  };

  return <div className="workspace-hover-card-section" onKeyDown={event => {
    if (!creating || event.key !== "Escape") return;
    event.stopPropagation();
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    cancel();
  }}>
    <div className="workspace-hover-card-section-row">
      <label htmlFor={`${id}-select`}>{tr("分区", "Section")}</label>
      <span className="workspace-hover-card-section-picker">
        <select id={`${id}-select`} className="workspace-hover-card-section-select" value={sectionId}
          onKeyDown={event => { if (event.key === "Escape" && event.currentTarget.matches(":open")) event.stopPropagation(); }}
          onChange={event => { if (event.currentTarget.value !== sectionId) onSelectSection(event.currentTarget.value); }}>
          <button type="button">{createElement("selectedcontent", { className: "workspace-hover-card-section-value" })}</button>
          {sectionOptions.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
        </select>
        <Icon name="chevron-down" size={12} />
      </span>
      <button ref={newButton} className="workspace-hover-card-section-new" type="button" title={newLabel} aria-label={newLabel}
        aria-expanded={creating} aria-controls={creating ? `${id}-create` : undefined}
        onClick={() => creating ? cancel() : setCreating(true)}>
        <Icon name="plus" size={14} />
      </button>
    </div>
    {creating ? <form id={`${id}-create`} className="workspace-hover-card-section-form"
      onKeyDown={event => {
        if (event.key === "Enter" && (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)) {
          event.stopPropagation();
          event.preventDefault();
        }
      }}
      onSubmit={event => {
        event.preventDefault();
        if (composing.current) return;
        const nextError = workspaceSectionNameError(name, sectionOptions.map(option => option.label));
        setError(nextError);
        if (nextError) { nameInput.current?.focus(); return; }
        reset();
        onCreateSection(name.trim());
      }}>
      <div className="workspace-hover-card-section-row">
        <input ref={nameInput} className="workspace-hover-card-section-name" type="text" value={name} autoComplete="off"
          placeholder={nameLabel} aria-label={nameLabel} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined}
          onChange={event => { setName(event.currentTarget.value); setError(null); }}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }} />
        <button className="workspace-hover-card-section-create" type="submit" title={createLabel} aria-label={createLabel}>
          <Icon name="check" size={14} />
        </button>
        <button className="workspace-hover-card-section-cancel" type="button" title={cancelLabel} aria-label={cancelLabel} onClick={cancel}>
          <Icon name="close" size={14} />
        </button>
      </div>
      {error ? <div id={`${id}-error`} className="workspace-hover-card-section-error" role="alert">{
        error === "empty" ? tr("请输入分区名称", "Enter a section name")
          : error === "duplicate" ? tr("分区名称已存在", "This section name is already in use")
          : trf("分区名称不能超过 {0} 个字符", "Use at most {0} characters for the section name", workspaceSectionNameLimit)
      }</div> : null}
    </form> : null}
  </div>;
}

function MoveButton({ direction, name, onMove }: { direction: "up" | "down"; name: string; onMove?: (keyboard: boolean) => void }) {
  const label = direction === "up" ? tr("上移工作区", "Move workspace up") : tr("下移工作区", "Move workspace down");
  return <button type="button" className="workspace-hover-card-move" data-workspace-move={direction}
    title={label} aria-label={`${label} · ${name}`} disabled={!onMove} onClick={event => onMove?.(event.detail === 0)}>
    <Icon name={direction === "up" ? "arrow-up" : "arrow-down"} size={14} />
  </button>;
}

export function PinIcon({ filled = false }: { filled?: boolean }) {
  return (
    <Icon name="pin" size={14} filled={filled} />
  );
}

function EditIcon() {
  return (
    <Icon name="sliders" size={16} />
  );
}

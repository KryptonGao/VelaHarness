import { useId, useLayoutEffect, useRef } from "react";
import { tr } from "../locale";

/** Compact in-app confirmation; the terminal remains mounted until explicit approval. */
export function TerminalCloseDialog({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId(), detailId = useId();

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    dialog?.showModal();
    cancelRef.current?.focus();
    return () => {
      dialog?.close();
      // Resizing while the dialog is open can move the tab into a combined strip.
      const target = opener?.isConnected ? opener : opener?.id ? document.getElementById(opener.id) : null;
      if (target instanceof HTMLElement && !target.closest("[inert]")) target.focus();
    };
  }, []);

  return <dialog ref={dialogRef} className="modal modal-sm terminal-close-dialog" role="alertdialog" aria-labelledby={titleId} aria-describedby={detailId}
    onCancel={event => { event.preventDefault(); onCancel(); }}
    onKeyDown={event => {
      event.stopPropagation();
      if ((event.key === "Enter" || event.key === "Escape") && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
    }}>
    <div className="modal-head">
      <h2 id={titleId}>{tr("关闭正在运行命令的终端？", "Close the terminal with a running command?")}</h2>
    </div>
    <div className="modal-body">
      <p id={detailId}>{tr("此终端可能仍有命令在运行。关闭标签页将终止正在运行的命令。", "This terminal may still have running commands. Closing the tab will terminate them.")}</p>
    </div>
    <div className="modal-foot">
      <button ref={cancelRef} type="button" className="modal-btn" onClick={onCancel}>{tr("取消", "Cancel")}</button>
      <button type="button" className="modal-btn modal-btn-danger" onClick={onConfirm}>{tr("终止命令并关闭", "Terminate and close")}</button>
    </div>
  </dialog>;
}

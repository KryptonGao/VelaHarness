import type { ButtonHTMLAttributes, ReactNode } from "react";
import { tr } from "../../locale";
import { Icon } from "../icons";
import { LiquidGlassButton } from "../liquid-glass";

const sendIcon = <Icon name="arrow-up" />;
const nativeSendIcon = <Icon name="arrow-up" size={16} />;
const stopIcon = <Icon name="stop-square" filled />;
const nativeStopIcon = <span className="stop-square" />;

export function ComposerSendButton(props: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <LiquidGlassButton {...props} type="submit" className="send" nativeClassName="send-action-blue-btn"
    variant="filled" icon={sendIcon} nativeIcon={nativeSendIcon} />;
}

export function ComposerActions({ streaming, sendHint, canQueue, disabled, onAbort, dictation }: {
  streaming: boolean; sendHint: string; canQueue: boolean; disabled: boolean;
  onAbort: () => Promise<void>;
  dictation?: ReactNode;
}) {
  const hasInstruction = streaming && canQueue;
  const hideSend = streaming && !canQueue;
  return <span className={`composer-action-slot${streaming ? " is-streaming" : ""}${hasInstruction ? " has-instruction" : ""}`}>
    {dictation}
    <span className="composer-action-stack">
      <ComposerSendButton title={sendHint} aria-label={streaming ? tr("加入队列", "Add to queue") : tr("发送", "Send")}
        disabled={disabled} inert={hideSend} aria-hidden={hideSend} tabIndex={hideSend ? -1 : undefined} />
      <LiquidGlassButton type="button" className="stop" nativeClassName="send-action-blue-btn" icon={stopIcon} nativeIcon={nativeStopIcon}
        title={tr("停止生成", "Stop generating")} aria-label={tr("停止生成", "Stop generating")}
        inert={!streaming} aria-hidden={!streaming} tabIndex={streaming ? undefined : -1}
        disabled={!streaming} onClick={() => void onAbort()} />
    </span>
  </span>;
}

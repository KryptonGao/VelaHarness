import { useState } from "react";
import { tr } from "../locale";
import { Icon } from "./icons";

export function TerminalCopyButton({ text, label, doneLabel }: { text: string; label: string; doneLabel: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="tool-terminal-action tool-terminal-copy"
      type="button"
      aria-label={copied ? doneLabel : label}
      title={copied ? tr("已复制", "Copied") : label}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1400);
          },
          () => setCopied(false),
        );
      }}
    >
      {copied ? <Icon name="check" size={14} /> : <Icon name="copy" size={14} />}
    </button>
  );
}

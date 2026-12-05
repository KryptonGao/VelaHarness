import { useEffect, useState } from "react";
import type { ToolTrace } from "@vela/shared";
import { tr } from "../locale";

export interface ToolRecordScope {
  conversationId: string;
  agentId?: string;
}

export function ToolCallRecordDetails({ scope, tool }: { scope: ToolRecordScope; tool: ToolTrace }) {
  const [open, setOpen] = useState(false);
  return <details className="tool-result-aux tool-call-record" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{tr("原始调用记录", "Raw call record")}</summary>
    {open && <RecordContent key={JSON.stringify([scope.conversationId, scope.agentId, tool.id, tool.sourceEntryId, tool.status, tool.resultRecorded])}
      scope={scope} tool={tool} />}
  </details>;
}

function RecordContent({ scope: { conversationId, agentId }, tool }: { scope: ToolRecordScope; tool: ToolTrace }) {
  const [record, setRecord] = useState<{ text: string; hasResult: boolean } | null>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // A preview precedes persistence and can share an ID with an earlier real call.
  const preview = tool.status === "running" && !tool.sourceEntryId && Boolean(tool.activity.streaming);
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setRecord(undefined);
    void Promise.resolve(preview ? null : window.vela?.getToolCallRecord(conversationId, tool.id, agentId, tool.sourceEntryId) ?? null).then(value => {
      if (!cancelled) setRecord(value && { text: JSON.stringify(value, null, 2), hasResult: value.result !== undefined });
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; };
  }, [conversationId, agentId, tool.id, tool.sourceEntryId, preview, attempt]);

  return <>
    {failed ? <p className="tool-result-error" role="alert">{tr("加载失败", "Failed to load")}</p>
      : record === undefined ? <p role="status">{tr("正在读取详情…", "Loading details…")}</p>
      : record === null ? <p className="tool-result-muted">{tr("未记录", "Not recorded")}</p>
      : <pre className="tool-result-raw-text" tabIndex={0}>{record.text}</pre>}
    {(failed || record === null || (record && !record.hasResult && tool.resultRecorded)) &&
      <button type="button" className="tool-result-more" onClick={() => setAttempt(n => n + 1)}>{tr("刷新", "Refresh")}</button>}
  </>;
}

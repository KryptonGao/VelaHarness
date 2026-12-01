import { createReadStream } from "node:fs";
import type { TraceAgentRequest, TraceRequest, TraceSummaryRequest } from "@vela/shared";
import { parseTraceRecord } from "./trace-storage";

export interface TraceUsageRecords {
  requests: TraceRequest[];
  summaries: TraceSummaryRequest[];
  agentRequests: TraceAgentRequest[];
  /** 有无法解析的记录时为 true，调用方据此提示统计可能不完整。 */
  damaged: boolean;
}

const skipped = [Buffer.from('{"type":"node",'), Buffer.from('{"type":"context",')];
const prefixLength = Math.max(...skipped.map(prefix => prefix.length));
const skip = (head: Buffer) => skipped.some(prefix => head.subarray(0, prefix.length).equals(prefix));

/** 逐行扫描；标准格式的 node / context 行按前缀跳过，兼容带空格或不同键顺序的旧 JSONL。 */
async function scanLines(file: string, onLine: (line: string) => void): Promise<void> {
  let parts: Buffer[] = [];
  let length = 0;
  // null = 这一行还不够长，无法判断；false = 不需要的行，后续片段直接丢弃。
  let keep: boolean | null = null;
  const take = (piece: Buffer) => {
    if (keep === false || piece.length === 0) return;
    parts.push(piece);
    length += piece.length;
    if (keep !== null || length < prefixLength) return;
    const head = parts.length === 1 ? parts[0]! : Buffer.concat(parts, prefixLength);
    keep = !skip(head);
    if (!keep) { parts = []; length = 0; }
  };
  const finish = () => {
    if (length > 0) {
      const line = Buffer.concat(parts, length);
      if (!skip(line)) onLine(line.toString("utf8"));
    }
    parts = [];
    length = 0;
    keep = null;
  };
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 }) as AsyncIterable<Buffer>) {
    let start = 0;
    for (let end = chunk.indexOf(10, start); end !== -1; end = chunk.indexOf(10, start)) {
      take(chunk.subarray(start, end));
      finish();
      start = end + 1;
    }
    take(chunk.subarray(start));
  }
  finish();
}

/** 从落盘的轨迹文件里只读出模型请求和总结请求；同一个 id 以后写入的为准，与 TraceRecorder 的读取一致。 */
export async function readTraceUsage(file: string): Promise<TraceUsageRecords> {
  const requests = new Map<string, TraceRequest>();
  const summaries = new Map<string, TraceSummaryRequest>();
  const agentRequests = new Map<string, TraceAgentRequest>();
  let damaged = false;
  await scanLines(file, line => {
    try {
      if (!line.trim()) return;
      const record = parseTraceRecord(line);
      if (record?.type === "request") requests.set(record.value.request.id, record.value.request);
      else if (record?.type === "summary") summaries.set(record.value.id, record.value);
      else if (record?.type === "agentRequest") agentRequests.set(record.value.id, record.value);
    } catch {
      damaged = true;
    }
  });
  return {
    requests: [...requests.values()].sort((a, b) => a.number - b.number),
    summaries: [...summaries.values()],
    agentRequests: [...agentRequests.values()],
    damaged,
  };
}

import { randomUUID } from "node:crypto";
import {
  closeSync, constants, fstatSync, fsyncSync, mkdirSync, openSync, readSync,
  renameSync, statSync, unlinkSync, writeSync, type Stats,
} from "node:fs";
import { dirname } from "node:path";
import type {
  TraceAgentRequest, TraceContextSnapshot, TraceNode, TraceRequest, TraceSummaryRequest,
} from "@vela/shared";

export interface StoredNode {
  node: TraceNode;
  content: string;
  raw: unknown;
  source: unknown;
  arguments: unknown;
  result: unknown;
  contextId: string | null;
}
export interface StoredRequest {
  request: TraceRequest;
  blocks: unknown[];
}
export type RecordEntry =
  | { type: "node"; value: StoredNode }
  | { type: "request"; value: StoredRequest }
  | { type: "context"; value: TraceContextSnapshot }
  | { type: "summary"; value: TraceSummaryRequest }
  | { type: "agentRequest"; value: TraceAgentRequest }
  | { type: "reset"; value: { version: number; turn: number; sequence: number } };

export function parseTraceRecord(line: string): RecordEntry | null {
  const record = JSON.parse(line) as RecordEntry | null;
  if (!record || typeof record !== "object") return null;
  const hasId = (value: { id?: unknown } | undefined) => typeof value?.id === "string";
  const validCounter = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
  switch (record.type) {
    case "node": {
      const node = record.value?.node;
      if (!hasId(node) || !validCounter(node.sequence) || !validCounter(node.turn) ||
          !validCounter(node.version) || typeof record.value.content !== "string") break;
      return record;
    }
    case "request":
      if (hasId(record.value?.request) && validCounter(record.value.request.number) &&
          validCounter(record.value.request.turn) && Array.isArray(record.value.blocks)) return record;
      break;
    case "context":
      if (hasId(record.value) && Array.isArray(record.value.tools)) return record;
      break;
    case "summary":
    case "agentRequest":
      if (hasId(record.value)) return record;
      break;
    case "reset":
      if (validCounter(record.value?.version) && validCounter(record.value.turn) && validCounter(record.value.sequence)) return record;
      break;
    default:
      return null;
  }
  throw new Error("Invalid trace record");
}

interface TraceRange {
  offset: number;
  length: number;
}
export interface TraceSpan extends TraceRange {
  log: TraceLog;
}

/** Structured-cloneable index. Raw payloads stay in the JSONL, including on a worker scan. */
export interface TraceFileIndex {
  source: Pick<Stats, "dev" | "ino" | "size" | "mtimeMs"> | null;
  nodes: Map<string, { meta: Pick<StoredNode, "node" | "contextId">; range: TraceRange }>;
  requests: Map<string, { meta: Pick<StoredRequest, "request">; range: TraceRange }>;
  contexts: Map<string, TraceRange>;
  summaries: Map<string, TraceSummaryRequest>;
  agentRequests: Map<string, TraceAgentRequest>;
  reset?: Extract<RecordEntry, { type: "reset" }>["value"];
  opaque: TraceRange[];
  damaged: boolean;
  error: string | null;
}
export type TraceWrite = {
  data: RecordEntry | TraceSpan;
  commit?: (span: TraceSpan) => void;
};

const chunkSize = 256 << 10;
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

function readExactly(fd: number, buffer: Buffer, length: number, offset: number): void {
  for (let read = 0; read < length;) {
    const count = readSync(fd, buffer, read, length - read, offset + read);
    if (!count) throw new Error("Unexpected end of trace file");
    read += count;
  }
}

function writeExactly(fd: number, buffer: Buffer): void {
  for (let written = 0; written < buffer.length;) {
    const count = writeSync(fd, buffer, written, buffer.length - written);
    if (!count) throw new Error("Incomplete trace write");
    written += count;
  }
}

export function scanTraceIndex(file: string): TraceFileIndex {
  const index: TraceFileIndex = {
    source: null, nodes: new Map(), requests: new Map(), contexts: new Map(),
    summaries: new Map(), agentRequests: new Map(), opaque: [], damaged: false, error: null,
  };
  try {
    let fd: number;
    try { fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK); }
    catch (error) { if (missing(error)) return index; throw error; }
    try {
      const info = fstatSync(fd);
      if (!info.isFile()) throw new Error("Not a trace file");
      index.source = { dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs };
      // A wider sequential read keeps typical payloads within one buffer and avoids reassembling them.
      const buffer = Buffer.allocUnsafe(Math.min(info.size, 8 << 20));
      let parts: Buffer[] = [];
      let offset = 0;
      const visit = (tail: Buffer, end: number) => {
        const range = { offset, length: end - offset };
        const line = (parts.length ? Buffer.concat([...parts, tail], range.length) : tail).toString("utf8");
        parts = [];
        offset = end + 1;
        if (!line.trim()) return;
        let record: RecordEntry | null;
        try { record = parseTraceRecord(line); }
        catch { index.damaged = true; record = null; }
        switch (record?.type) {
          case "node": {
            const { node, contextId } = record.value;
            index.nodes.set(node.id, { meta: { node, contextId }, range });
            break;
          }
          case "request": {
            const { request } = record.value;
            index.requests.set(request.id, { meta: { request }, range });
            break;
          }
          case "context": index.contexts.set(record.value.id, range); break;
          case "summary": index.summaries.set(record.value.id, record.value); break;
          case "agentRequest": index.agentRequests.set(record.value.id, record.value); break;
          case "reset": index.reset = record.value; break;
          default: index.opaque.push(range);
        }
      };
      for (let position = 0; position < info.size;) {
        const length = Math.min(buffer.length, info.size - position);
        readExactly(fd, buffer, length, position);
        const chunk = buffer.subarray(0, length);
        let start = 0;
        for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
          visit(chunk.subarray(start, end), position + end);
          start = end + 1;
        }
        if (start < length) parts.push(Buffer.from(chunk.subarray(start)));
        position += length;
      }
      if (parts.length) visit(Buffer.alloc(0), info.size);
    } finally { closeSync(fd); }
  } catch (error) { index.error = String(error); }
  return index;
}

/** The existing JSONL stays authoritative; indexes address records by UTF-8 byte offset. */
export class TraceLog {
  private identity: { dev: number; ino: number } | null;
  private indexedEnd: number;
  private scanComplete: boolean;
  private opaque: TraceRange[];

  constructor(private readonly file: string, index: TraceFileIndex) {
    this.identity = index.source;
    this.indexedEnd = index.source?.size ?? 0;
    this.scanComplete = index.error === null;
    this.opaque = index.opaque;
  }

  private checkFile(info: Stats, writing = false): void {
    if (!info.isFile() || (this.identity &&
        (info.dev !== this.identity.dev || info.ino !== this.identity.ino ||
          (writing ? info.size !== this.indexedEnd : info.size < this.indexedEnd)))) {
      throw new Error("Trace file changed while indexed");
    }
  }

  private openSource(): number {
    const fd = openSync(this.file, constants.O_RDONLY | constants.O_NONBLOCK);
    try { this.checkFile(fstatSync(fd)); return fd; }
    catch (error) { closeSync(fd); throw error; }
  }

  read(span: TraceSpan): RecordEntry | null {
    const fd = this.openSource();
    try {
      const bytes = Buffer.allocUnsafe(span.length);
      readExactly(fd, bytes, span.length, span.offset);
      return parseTraceRecord(bytes.toString("utf8"));
    } finally { closeSync(fd); }
  }

  append(records: Iterable<TraceWrite>): void {
    if (this.identity && !this.scanComplete) throw new Error("Trace file was not fully indexed");
    mkdirSync(dirname(this.file), { recursive: true });
    const fd = openSync(this.file, constants.O_RDWR | constants.O_APPEND | constants.O_NONBLOCK |
      (this.identity ? 0 : constants.O_CREAT | constants.O_EXCL), 0o600);
    try {
      const info = fstatSync(fd);
      this.checkFile(info, true);
      this.identity ??= { dev: info.dev, ino: info.ino };
      this.scanComplete = true;
      let offset = info.size;
      if (offset) {
        const tail = Buffer.allocUnsafe(1);
        readExactly(fd, tail, 1, offset - 1);
        if (tail[0] !== 10) {
          writeExactly(fd, Buffer.from("\n"));
          this.indexedEnd = ++offset;
        }
      }
      for (const { data, commit } of records) {
        const bytes = Buffer.from(JSON.stringify(data) + "\n");
        try { writeExactly(fd, bytes); }
        catch (error) {
          this.indexedEnd = fstatSync(fd).size;
          const length = this.indexedEnd - offset;
          if (length === bytes.length - 1) commit?.({ log: this, offset, length });
          else if (length > 0) this.opaque.push({ offset, length });
          throw error;
        }
        commit?.({ log: this, offset, length: bytes.length - 1 });
        offset += bytes.length;
        this.indexedEnd = offset;
      }
    } finally { closeSync(fd); }
  }

  /** Rewrite with one record (or one copy buffer) at a time. Publish offsets only after rename. */
  replace(records: Iterable<TraceWrite>): void {
    if (this.identity) {
      if (!this.scanComplete) throw new Error("Trace file was not fully indexed");
      this.checkFile(statSync(this.file), true);
    } else {
      try { statSync(this.file); throw new Error("Trace file was not indexed"); }
      catch (error) { if (!missing(error)) throw error; }
    }
    mkdirSync(dirname(this.file), { recursive: true });
    const temp = `${this.file}.${randomUUID()}.tmp`;
    const fd = openSync(temp, "wx", 0o600);
    const sources = new Map<TraceLog, number>();
    const commits: (() => void)[] = [];
    const opaque: TraceRange[] = [];
    const buffer = Buffer.allocUnsafe(chunkSize);
    let offset = 0;
    let renamed = false;
    try {
      let info: Stats;
      try {
        const write = ({ data, commit }: TraceWrite) => {
          let length: number;
          if ("log" in data) {
            let source = sources.get(data.log);
            if (source === undefined) {
              source = data.log.openSource();
              sources.set(data.log, source);
            }
            length = data.length;
            for (let position = 0; position < length;) {
              const count = Math.min(buffer.length, length - position);
              readExactly(source, buffer, count, data.offset + position);
              writeExactly(fd, buffer.subarray(0, count));
              position += count;
            }
          } else {
            const bytes = Buffer.from(JSON.stringify(data));
            length = bytes.length;
            writeExactly(fd, bytes);
          }
          writeExactly(fd, Buffer.from("\n"));
          const span = { log: this, offset, length };
          if (commit) commits.push(() => commit(span));
          offset += length + 1;
        };
        for (const entry of records) write(entry);
        for (const range of this.opaque) write({ data: { ...range, log: this }, commit: next => opaque.push(next) });
        fsyncSync(fd);
        info = fstatSync(fd);
      } finally {
        try { for (const source of sources.values()) closeSync(source); }
        finally { closeSync(fd); }
      }
      renameSync(temp, this.file);
      renamed = true;
      this.identity = { dev: info.dev, ino: info.ino };
      this.indexedEnd = offset;
      this.scanComplete = true;
      this.opaque = opaque;
      for (const commit of commits) commit();
    } finally {
      if (!renamed) {
        try { unlinkSync(temp); } catch {}
      }
    }
  }
}

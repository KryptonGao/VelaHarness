const MAX_ENTRIES = 500;
const RESOURCE_TYPES = new Set([
  "Document", "Stylesheet", "Image", "Media", "Font", "Script", "TextTrack", "XHR", "Fetch", "Prefetch", "EventSource",
  "WebSocket", "Manifest", "SignedExchange", "Ping", "CSPViolationReport", "Preflight", "FedCM", "Other",
]);
const PROTOCOLS = new Set(["http/0.9", "http/1.0", "http/1.1", "h2", "h3", "quic", "websocket"]);
const BLOCK_REASONS = new Set([
  "other", "csp", "mixed-content", "origin", "inspector", "subresource-filter", "content-type", "coep-frame-resource-needs-coep-header",
  "coop-sandboxed-iframe-cannot-navigate-to-coop-page", "corp-not-same-origin", "corp-not-same-origin-after-defaulted-to-same-origin-by-coep",
  "corp-not-same-origin-after-defaulted-to-same-origin-by-dip", "corp-not-same-origin-after-defaulted-to-same-origin-by-coep-and-dip", "corp-not-same-site",
]);
const TIMING_FIELDS = [
  "proxyStart", "proxyEnd", "dnsStart", "dnsEnd", "connectStart", "connectEnd", "sslStart", "sslEnd", "workerStart", "workerReady",
  "workerFetchStart", "workerRespondWithSettled", "sendStart", "sendEnd", "receiveHeadersStart", "receiveHeadersEnd",
] as const;

type NetworkEntry = {
  requestId: string;
  session?: string;
  method: string;
  url: string;
  type?: string;
  startedAt?: number;
  state: "pending" | "completed" | "failed" | "redirected";
  status?: number;
  protocol?: string;
  redirectTo?: string;
  redirectedFrom?: string;
  encodedDataLength?: number;
  decodedBodyLength?: number;
  timing?: Partial<Record<typeof TIMING_FIELDS[number], number>>;
  timeToResponseMs?: number;
  duration?: number;
  failure?: string;
  canceled?: boolean;
  blockedReason?: string;
  fromCache?: boolean;
  fromDiskCache?: boolean;
  fromPrefetchCache?: boolean;
  fromServiceWorker?: boolean;
  cursor: number;
  collectedAt: number;
};

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}
function nonnegative(value: unknown): number | undefined {
  const number = finite(value);
  return number !== undefined && number >= 0 ? number : undefined;
}
function bytes(value: unknown): number | undefined {
  const number = nonnegative(value);
  return number !== undefined && Number.isSafeInteger(number) ? number : undefined;
}
function elapsed(start: number | undefined, end: unknown): number | undefined {
  return start === undefined ? undefined : nonnegative(((finite(end) ?? NaN) - start) * 1000);
}
function member(value: unknown, allowed: Set<string>): string | undefined {
  return typeof value === "string" && allowed.has(value) ? value : undefined;
}
function publicUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 8192) return "[redacted URL]";
  try {
    const url = new URL(value);
    if (!["http:", "https:", "ws:", "wss:"].includes(url.protocol)) return "[redacted URL]";
    const location = `${url.origin}${url.pathname}`;
    return location.length > 768 ? `${location.slice(0, 767)}…` : location;
  } catch { return "[redacted URL]"; }
}

function responseMetadata(row: NetworkEntry, response: any) {
  if (!response || typeof response !== "object") return;
  if (Number.isInteger(response.status) && response.status >= 100 && response.status <= 599) row.status = response.status;
  const protocol = member(response.protocol, PROTOCOLS);
  if (protocol !== undefined) row.protocol = protocol;
  const encoded = bytes(response.encodedDataLength);
  if (encoded !== undefined) row.encodedDataLength = encoded;
  for (const flag of ["fromDiskCache", "fromPrefetchCache", "fromServiceWorker"] as const) {
    if (typeof response[flag] === "boolean") row[flag] = response[flag];
  }
  if (row.fromDiskCache || row.fromPrefetchCache) row.fromCache = true;
  const timing: NonNullable<NetworkEntry["timing"]> = {};
  for (const field of TIMING_FIELDS) {
    const offset = nonnegative(response.timing?.[field]);
    if (offset !== undefined) timing[field] = offset;
  }
  if (Object.keys(timing).length) row.timing = timing;
}

export class BrowserNetworkDiagnostics {
  private rows = new Map<number, NetworkEntry>();
  private active = new Map<string, NetworkEntry>();

  constructor(private nextCursor: () => number) {}

  private key(session: string | undefined, requestId: string) { return JSON.stringify([session, requestId]); }

  private touch(row: NetworkEntry) {
    this.rows.delete(row.cursor);
    row.cursor = this.nextCursor();
    row.collectedAt = Date.now();
    this.rows.set(row.cursor, row);
    if (this.rows.size <= MAX_ENTRIES) return;
    const oldest = this.rows.values().next().value!;
    this.rows.delete(oldest.cursor);
    const key = this.key(oldest.session, oldest.requestId);
    if (this.active.get(key) === oldest) this.active.delete(key);
  }

  message(method: string, params: any, session?: string) {
    const requestId: unknown = params?.requestId;
    if (typeof requestId !== "string" || !/^[\w.:-]{1,128}$/.test(requestId) ||
        (session !== undefined && !/^[\w.:-]{1,128}$/.test(session))) return;
    const key = this.key(session, requestId);
    const previous = this.active.get(key);
    if (method === "Network.requestWillBeSent") {
      if (!params.request || typeof params.request.url !== "string") return;
      const url = publicUrl(params.request.url);
      const redirect = params.redirectResponse;
      if (previous) {
        this.active.delete(key);
        if (redirect) {
          responseMetadata(previous, redirect);
          previous.redirectTo = url;
          previous.state = "redirected";
        } else {
          previous.state = "failed";
          previous.failure = "REQUEST_REPLACED";
        }
        previous.duration = elapsed(previous.startedAt, params.timestamp);
        this.touch(previous);
      }
      const httpMethod: unknown = params.request.method;
      const row: NetworkEntry = {
        requestId, session, url, method: typeof httpMethod === "string" && /^[A-Z]{1,16}$/.test(httpMethod) ? httpMethod : "OTHER",
        type: member(params.type, RESOURCE_TYPES), startedAt: finite(params.timestamp), state: "pending", cursor: 0, collectedAt: 0,
      };
      if (redirect) row.redirectedFrom = previous?.url ?? publicUrl(redirect.url);
      this.active.set(key, row);
      this.touch(row);
      return;
    }
    if (!previous) return;
    switch (method) {
      case "Network.responseReceived": {
        responseMetadata(previous, params.response);
        previous.type = member(params.type, RESOURCE_TYPES) ?? previous.type;
        previous.timeToResponseMs = elapsed(previous.startedAt, params.timestamp);
        break;
      }
      case "Network.requestServedFromCache":
        if (previous.fromCache) return;
        previous.fromCache = true;
        break;
      case "Network.dataReceived": {
        const size = bytes(params.dataLength);
        if (size === undefined || size === 0) return;
        previous.decodedBodyLength = Math.min(Number.MAX_SAFE_INTEGER, (previous.decodedBodyLength ?? 0) + size);
        break;
      }
      case "Network.loadingFinished":
        previous.state = "completed";
        previous.duration = elapsed(previous.startedAt, params.timestamp);
        previous.encodedDataLength = bytes(params.encodedDataLength) ?? previous.encodedDataLength;
        this.active.delete(key);
        break;
      case "Network.loadingFailed": {
        previous.state = "failed";
        previous.duration = elapsed(previous.startedAt, params.timestamp);
        previous.failure = typeof params.errorText === "string" && /^net::ERR_[A-Z0-9_]{1,60}$/.test(params.errorText) ? params.errorText : "NETWORK_ERROR";
        previous.canceled = params.canceled === true;
        previous.blockedReason = member(params.blockedReason, BLOCK_REASONS);
        this.active.delete(key);
        break;
      }
      default: return;
    }
    this.touch(previous);
  }

  detach(session: string) {
    for (const [key, row] of this.active) {
      if (row.session !== session) continue;
      this.active.delete(key);
      row.state = "failed";
      row.failure = "TARGET_DETACHED";
      this.touch(row);
    }
  }

  entries(options?: { since?: number; limit?: number }): NetworkEntry[] {
    const since = finite(options?.since) ?? 0;
    const limit = Math.max(1, Math.min(MAX_ENTRIES, Math.trunc(finite(options?.limit) || 100)));
    return [...this.rows.values()].filter(row => row.cursor > since).slice(-limit)
      .map(row => row.timing ? { ...row, timing: { ...row.timing } } : { ...row });
  }

  clear() { this.rows.clear(); this.active.clear(); }
}

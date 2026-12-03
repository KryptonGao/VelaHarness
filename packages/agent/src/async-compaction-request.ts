import type { Model, Api, Usage } from "@earendil-works/pi-ai";
import { compact, type AgentSession } from "@earendil-works/pi-coding-agent";
import type { AsyncCompactionRequestResult, AsyncCompactionSnapshot } from "./async-compaction";
import { auxiliaryRequestOptions } from "./provider-headers";
import { meteredSummaryStream } from "./runtime-tracing";

function addUsage(total: Usage | undefined, usage: Usage): Usage {
  if (!total) return structuredClone(usage);
  for (const key of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const) total[key] += usage[key];
  for (const key of ["reasoning", "cacheWrite1h"] as const) if (usage[key] !== undefined) total[key] = (total[key] ?? 0) + usage[key];
  for (const key of ["input", "output", "cacheRead", "cacheWrite", "total"] as const) total.cost[key] += usage.cost[key];
  return total;
}

export async function requestAsyncCompaction(session: AgentSession, model: Model<Api>, thinking: AgentSession["thinkingLevel"],
  snapshot: AsyncCompactionSnapshot, signal: AbortSignal): Promise<AsyncCompactionRequestResult> {
  let usage: Usage | undefined;
  try {
    signal.throwIfAborted();
    const provider = session.modelRuntime.getProvider(model.provider);
    const auth = await session.modelRuntime.getAuth(model, { signal });
    signal.throwIfAborted();
    if (!provider || !auth) throw new Error("Summary model is not available");
    const requestModel = auth.auth.baseUrl ? { ...model, baseUrl: auth.auth.baseUrl } : model;
    const headers = Object.fromEntries(Object.entries(auth.auth.headers ?? {}).filter((pair): pair is [string, string] => typeof pair[1] === "string"));
    const options = auxiliaryRequestOptions(requestModel, session.sessionId);
    const retry = session.settingsManager.getProviderRetrySettings();
    const idleTimeout = session.settingsManager.getHttpIdleTimeoutMs();
    const stream = meteredSummaryStream((selected, context, call) => {
      signal.throwIfAborted();
      return provider.streamSimple(selected, context, {
        ...retry, timeoutMs: retry.timeoutMs ?? (idleTimeout || 2_147_483_647), websocketConnectTimeoutMs: session.settingsManager.getWebSocketConnectTimeoutMs(),
        ...call, ...options, headers: { ...headers, ...options.headers }, signal,
      });
    }, reported => { usage = addUsage(usage, reported); });
    const result = await compact(snapshot.preparation, requestModel, auth.auth.apiKey, headers, undefined, signal, thinking,
      stream, auth.env, session.settingsManager.getRetrySettings(), undefined, snapshot.jobId);
    return { status: "completed", result: { ...result, usage: usage ?? result.usage } };
  } catch (error) {
    return { status: signal.aborted ? "cancelled" : "failed", usage, error: error instanceof Error ? error.message : String(error) };
  }
}

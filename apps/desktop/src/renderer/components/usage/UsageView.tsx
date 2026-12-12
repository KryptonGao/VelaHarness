import { type ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { providerDisplayName, formatCost, type CostByCurrency, type ModelCatalog, type ModelSummary, type ProviderSummary, type TraceAgentRequest, type TraceRequest, type TraceSummaryRequest } from "@vela/shared";
import { useTrace } from "../../hooks/useTrace";
import { useCostDisplay } from "../../hooks/useCostDisplay";
import { useModelPrices } from "../../model-prices";
import { localizeError, tr, trf, activeIntlLocale, getActiveLocale } from "../../locale";
import { useSlidingTabIndicator } from "../useSlidingTabIndicator";
import {
  formatHeatmapTokens, formatUsageNumber, formatUsagePercent, latestTaskAgentRequests, latestTaskRequests, summarizeCost, summarizeUsage, usageCacheHitRate,
  usageCalendar, usageCoverage, usageInputTokens, usagePrices, type CostSummary, type UsageTotals, type UsageRecord,
} from "./usage-model";
import "./usage.css";

type UsageTab = "overview" | "models" | "summaries" | "providers" | "coverage";

function TokenValue({ value, metered }: { value: number; metered: number }) {
  return <span title={metered > 0 ? value.toLocaleString(activeIntlLocale()) : undefined}>
    {metered > 0 ? formatUsageNumber(value, getActiveLocale()) : "—"}
  </span>;
}

function ModelCostValue({ cost, metered, priceable }: { cost: CostByCurrency | undefined; metered: number; priceable?: boolean }) {
  if (priceable === false) return <span title={tr("计价信息不完整", "Missing pricing details")}>—</span>;
  if (!cost) return <span title={metered > 0 ? tr("暂无价格", "Price unavailable") : undefined}>—</span>;
  return <CostValue total={cost} />;
}

function UsageShare({ value, total }: { value: number; total: number }) {
  const share = total > 0 ? value / total : null;
  return <div className="usage-share" title={tr("占已记录 Token 总数的比例", "Share of recorded tokens")}>
    <span className="usage-share-track" aria-hidden="true"><span style={{ width: `${(share ?? 0) * 100}%` }} /></span>
    <span>{formatUsagePercent(share)}</span>
  </div>;
}

function CostValue({ total, empty = "—" }: { total: CostByCurrency; empty?: string }) {
  return <>{formatCost(total, activeIntlLocale()) ?? empty}</>;
}

function UsageOverview({ totals, activeDays, undated, cost, taskCost }: {
  totals: UsageTotals; activeDays: number; undated: number;
  cost: CostSummary; taskCost: CostSummary | null;
}) {
  const cards = [
    [tr("请求数", "Requests"), formatUsageNumber(totals.requests, getActiveLocale())],
    [tr("已计量", "Metered"), formatUsageNumber(totals.metered, getActiveLocale())],
    [tr("Token 总数", "Total tokens"), <TokenValue value={totals.totalTokens} metered={totals.metered} />],
    [tr("缓存命中 Token", "Cache read tokens"), <TokenValue value={totals.cacheRead} metered={totals.detailed} />],
    [tr("覆盖率", "Coverage"), formatUsagePercent(usageCoverage(totals))],
    [tr("活跃天数", "Active days"), activeDays > 0 || undated === 0 ? String(activeDays) : "—"],
    [tr("预估费用", "Estimated cost"), <CostValue total={cost.total} />],
    ...(taskCost ? [[tr("最近一次任务费用", "Latest task cost"), <CostValue total={taskCost.total} />] as const] : []),
  ] as const;
  return <div className="usage-summary-grid">
    {cards.map(([label, value]) => <div className="usage-summary-card" key={label}>
      <span>{label}</span><strong>{value}</strong>
    </div>)}
  </div>;
}

function costNote(cost: CostSummary, taskCost: CostSummary | null, settings: boolean): string {
  const parts = [tr("预估费用优先使用自定义价格，其余按 Pi 的美元参考价计算。",
    "Estimates use your prices first, then Pi’s USD rates.")];
  if (!settings) parts.push(tr("最近一次任务包含最后一次发送消息后的所有请求。", "The latest task includes all requests since your last message."));
  const missing = new Set([...cost.unpriced, ...(taskCost?.unpriced ?? [])]);
  if (missing.size > 0) parts.push(trf("{0} 暂无价格，未计入费用。", "The estimate excludes {0} because prices are unavailable.", [...missing].join(tr("、", ", "))));
  return parts.join(" ");
}

function rateNote({ currency, rate }: ReturnType<typeof useCostDisplay>): string | null {
  if (currency === "original") return null;
  if (rate === undefined) return tr("正在获取汇率…", "Fetching the exchange rate…");
  if (!rate) return tr("暂时无法获取汇率，费用按原币显示。", "Exchange rate unavailable. Costs are shown in their original currencies.");
  const value = rate.cnyPerUsd.toLocaleString(activeIntlLocale(), { maximumSignificantDigits: 8 });
  const label = `1 USD = ${value} CNY · Frankfurter · ${rate.date}`;
  return rate.stale ? trf("使用缓存汇率（{0}）", "Using a cached rate ({0})", label) : label;
}

export function UsageView({ conversationId, catalog }: {
  conversationId: string | null;
  catalog: ModelCatalog | null;
}) {
  const { trace, loading, error } = useTrace(conversationId);
  return <UsageReport requests={trace.requests} agentRequests={trace.agentRequests} summaries={trace.summaries}
    providers={catalog?.providers ?? []} catalogModels={catalog?.models} loading={loading} error={error} warning={trace.warning} />;
}

const noImportedUsage: UsageRecord[] = [];

export function UsageReport({ requests, imported = noImportedUsage, agentRequests = [], summaries = [], providers, catalogModels, loading = false, error = null, warning = null, settings = false, start = "", end = "", children }: {
  requests: TraceRequest[];
  imported?: UsageRecord[];
  /** 子代理的请求：与主代理请求一起计入模型、提供方和费用统计。 */
  agentRequests?: TraceAgentRequest[];
  summaries?: TraceSummaryRequest[];
  providers: Pick<ProviderSummary, "id" | "name">[];
  catalogModels?: readonly Pick<ModelSummary, "provider" | "id" | "cost">[];
  loading?: boolean;
  error?: string | null;
  warning?: string | null;
  settings?: boolean;
  start?: string;
  end?: string;
  children?: ReactNode;
}) {
  const stats = useMemo(() => summarizeUsage([...requests, ...agentRequests, ...imported]), [requests, agentRequests, imported]);
  const overrides = useModelPrices();
  const display = useCostDisplay();
  const { conversion } = display;
  const rate = rateNote(display);
  const prices = useMemo(() => usagePrices(overrides, catalogModels), [overrides, catalogModels]);
  const cost = useMemo(() => summarizeCost(stats.models, prices, conversion), [stats.models, prices, conversion]);
  // 只有单个对话的视图才有「最近一次任务」；设置页汇总了所有对话，没有这个概念。
  const taskCost = useMemo(() => {
    if (settings) return null;
    const latest = latestTaskRequests(requests);
    return summarizeCost(summarizeUsage([...latest, ...latestTaskAgentRequests(latest, agentRequests)]).models, prices, conversion);
  }, [requests, agentRequests, prices, settings, conversion]);
  const summaryStats = useMemo(() => summarizeUsage(summaries), [summaries]);
  const providerNames = useMemo(() => new Map(providers.map(provider => [provider.id, providerDisplayName(provider)])), [providers]);
  const providerName = (id: string) => providerNames.get(id) ?? (id && id !== "?" ? id : tr("未知提供方", "Unknown provider"));
  const [tab, setTab] = useState<UsageTab>("overview");
  const [search, setSearch] = useState("");
  const tabIndicator = useSlidingTabIndicator({ activeKey: tab });
  const id = useId();
  const notReported = tr("未上报", "Not reported");
  const models = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    return stats.models.filter(model => (model.model || notReported).toLocaleLowerCase().includes(query));
  }, [stats.models, search, notReported]);
  const tabs: { key: UsageTab; label: string; value: string }[] = [
    { key: "overview", label: tr("概览", "Overview"), value: String(stats.totals.requests) },
    { key: "models", label: tr("模型", "Models"), value: String(stats.models.length) },
    { key: "summaries", label: tr("思考内容总结模型", "Thinking summary model"), value: String(summaryStats.totals.requests) },
    { key: "providers", label: tr("提供方", "Providers"), value: String(stats.providers.length) },
    { key: "coverage", label: tr("覆盖率明细", "Coverage details"), value: formatUsagePercent(usageCoverage(stats.totals)) },
  ];
  const showReport = !error || stats.totals.requests > 0;
  const rateStatus = rate ? <p className="usage-note" role="status">{rate}</p> : null;
  const overviewNotes = !loading && showReport && tab === "overview" ? <>
    <p className="usage-note">{settings
      ? tr("已计量表示提供方返回了 Token 用量；覆盖率 = 已计量请求数 / 请求总数。分支对话复制的历史请求只计一次。", "Metered requests have token usage reported by the provider; coverage = metered requests / all requests. History copied into conversation branches is counted once.")
      : tr("统计当前对话中的模型请求。已计量表示提供方返回了 Token 用量；覆盖率 = 已计量请求数 / 请求总数。", "Model requests in this conversation. Metered requests have token usage reported by the provider; coverage = metered requests / all requests.")}
      {stats.undated > 0 ? ` ${trf("{0} 个请求缺少日期，未计入活跃天数。", "{0} requests have no date and are excluded from active days.", stats.undated)}` : ""}
    </p>
    <p className="usage-note">{costNote(cost, taskCost, settings)}</p>
    {rateStatus}
  </> : null;
  const report = <section className="usage-view" aria-label={tr("使用统计", "Usage statistics")} aria-busy={loading}>
    <nav className="usage-tabs" role="tablist" aria-label={tr("使用统计页面", "Usage pages")}
      ref={tabIndicator.navRef} onPointerMove={tabIndicator.onPointerMove} onPointerLeave={tabIndicator.onPointerLeave}>
      {tabs.map(({ key, label, value }, index) => <button key={key} id={`${id}-${key}`} type="button"
        role="tab" data-tab-key={key} ref={tabIndicator.registerTab(key)} aria-selected={tab === key} aria-controls={`${id}-panel`} tabIndex={tab === key ? 0 : -1}
        onClick={() => setTab(key)} onKeyDown={event => {
          const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
            : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
            : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
          if (next === null) return;
          event.preventDefault();
          setTab(tabs[next]!.key);
          document.getElementById(`${id}-${tabs[next]!.key}`)?.focus();
        }}>
        {label}<span>{loading ? "—" : value}</span>
      </button>)}
      {tabIndicator.indicator}
    </nav>
    <div className="usage-content" id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`} tabIndex={0}>
      {loading ? <p className="usage-empty" role="status">{tr("正在加载使用统计…", "Loading usage statistics…")}</p> : <>
        {error ? <p className="usage-warning" role="alert">{tr("使用统计加载失败：", "Could not load usage statistics: ")}{localizeError(error)}</p> : null}
        {warning ? <p className="usage-warning" role="status">{localizeError(warning)}</p> : null}
        {showReport ? <>
          {tab === "overview" ? <UsageOverview totals={stats.totals} activeDays={stats.activeDays} undated={stats.undated} cost={cost} taskCost={taskCost} /> : null}
          {!settings ? overviewNotes : null}
          {tab === "models" ? rateStatus : null}
          {settings && tab === "overview" ? <UsageActivity days={stats.days} start={start} end={end} /> : null}
          {stats.totals.requests === 0 && summaryStats.totals.requests === 0 ? <p className="usage-empty">{settings
            ? tr("所选范围内没有模型请求。可调整时间范围或提供方。", "No model requests in this range. Try a different date range or provider.")
            : tr("当前对话还没有模型请求，开始对话后会在这里显示使用统计。", "This conversation has no model requests yet. Usage will appear here after you start chatting.")}</p> : <>
            {tab === "overview" || tab === "models" ? <section className="usage-section" aria-labelledby={`${id}-models-title`}>
              <h2 id={`${id}-models-title`}>{tr("模型", "Models")}</h2>
              <input className="usage-search" type="search" value={search} onChange={event => setSearch(event.target.value)}
                placeholder={tr("搜索模型…", "Search models…")} aria-label={tr("搜索模型", "Search models")} />
              <div className="usage-table-scroll" tabIndex={0} role="region" aria-label={tr("模型使用统计表", "Model usage table")}>
                <table className="usage-table usage-model-table">
                  <thead><tr>
                    <th scope="col">{tr("模型", "Model")}</th><th scope="col">{tr("提供方", "Provider")}</th>
                    <th scope="col">{tr("占比", "Share")}</th><th scope="col">{tr("Token 数", "Tokens")}</th>
                    <th scope="col">{tr("请求数", "Requests")}</th><th scope="col">{tr("已计量", "Metered")}</th>
                    <th scope="col">{tr("输入 Token", "Input tokens")}</th><th scope="col">{tr("输出 Token", "Output tokens")}</th>
                    <th scope="col">{tr("缓存命中 Token", "Cache read tokens")}</th><th scope="col">{tr("缓存写入 Token", "Cache write tokens")}</th>
                    <th scope="col">{tr("命中率", "Cache hit rate")}</th>
                    <th scope="col">{tr("费用", "Cost")}</th>
                  </tr></thead>
                  <tbody>{models.map(model => <tr key={model.key}>
                    <th scope="row" className="usage-model-name">{model.model || notReported}</th>
                    <td className="usage-provider-name">{providerName(model.provider)}</td>
                    <td><UsageShare value={model.totalTokens} total={stats.totals.totalTokens} /></td>
                    <td><TokenValue value={model.totalTokens} metered={model.metered} /></td>
                    <td>{model.requests.toLocaleString()}</td><td>{model.metered.toLocaleString()}</td>
                    <td><TokenValue value={usageInputTokens(model)} metered={model.detailed} /></td>
                    <td><TokenValue value={model.output} metered={model.detailed} /></td>
                    <td><TokenValue value={model.cacheRead} metered={model.detailed} /></td>
                    <td><TokenValue value={model.cacheWrite} metered={model.detailed} /></td>
                    <td>{formatUsagePercent(usageCacheHitRate(model))}</td>
                    <td><ModelCostValue cost={cost.byModel.get(model.key)} metered={model.metered}
                      priceable={model.metered === 0 || !!model.codexUsageByPrice || Object.keys(model.usageByPrice).length > 0} /></td>
                  </tr>)}</tbody>
                </table>
                {models.length === 0 ? <p className="usage-empty">{tr("没有匹配的模型", "No matching models")}</p> : null}
              </div>
              <p className="usage-note">{tr("输入 Token 包含缓存命中与缓存写入；占比按已记录的 Token 总数计算。", "Input tokens include cache reads and writes. Shares are based on recorded token totals.")}</p>
            </section> : null}
            {tab === "summaries" ? <section className="usage-section" aria-labelledby={`${id}-summaries-title`}>
              <h2 id={`${id}-summaries-title`}>{tr("思考内容总结模型", "Thinking summary model")}</h2>
              <div className="usage-summary-grid">
                {([
                  [tr("请求数", "Requests"), formatUsageNumber(summaryStats.totals.requests, getActiveLocale())],
                  [tr("已计量", "Metered"), formatUsageNumber(summaryStats.totals.metered, getActiveLocale())],
                  [tr("Token 总数", "Total tokens"), <TokenValue value={summaryStats.totals.totalTokens} metered={summaryStats.totals.metered} />],
                  [tr("缓存命中 Token", "Cache read tokens"), <TokenValue value={summaryStats.totals.cacheRead} metered={summaryStats.totals.metered} />],
                  [tr("覆盖率", "Coverage"), formatUsagePercent(usageCoverage(summaryStats.totals))],
                ] as const).map(([label, value]) => <div className="usage-summary-card" key={label}><span>{label}</span><strong>{value}</strong></div>)}
              </div>
              {summaryStats.totals.requests === 0 ? <p className="usage-empty">{settings
                ? tr("所选范围内没有思考内容总结请求。", "No thinking summary requests in this range.")
                : tr("当前对话还没有思考内容总结请求。开启思考总结并完成一段思考后会在这里显示。", "This conversation has no thinking summary requests yet. Enable summaries and finish a thinking passage to see usage here.")}</p> : <div className="usage-table-scroll" tabIndex={0} role="region" aria-label={tr("思考内容总结模型使用统计表", "Thinking summary model usage table")}>
                <table className="usage-table usage-model-table">
                  <thead><tr>
                    <th scope="col">{tr("模型", "Model")}</th><th scope="col">{tr("提供方", "Provider")}</th>
                    <th scope="col">{tr("占比", "Share")}</th><th scope="col">{tr("Token 数", "Tokens")}</th>
                    <th scope="col">{tr("请求数", "Requests")}</th><th scope="col">{tr("已计量", "Metered")}</th>
                    <th scope="col">{tr("输入 Token", "Input tokens")}</th><th scope="col">{tr("输出 Token", "Output tokens")}</th>
                    <th scope="col">{tr("缓存命中 Token", "Cache read tokens")}</th><th scope="col">{tr("缓存写入 Token", "Cache write tokens")}</th>
                    <th scope="col">{tr("命中率", "Cache hit rate")}</th>
                  </tr></thead>
                  <tbody>{summaryStats.models.map(model => <tr key={model.key}>
                    <th scope="row" className="usage-model-name">{model.model || notReported}</th>
                    <td className="usage-provider-name">{providerName(model.provider)}</td>
                    <td><UsageShare value={model.totalTokens} total={summaryStats.totals.totalTokens} /></td>
                    <td><TokenValue value={model.totalTokens} metered={model.metered} /></td>
                    <td>{model.requests.toLocaleString()}</td><td>{model.metered.toLocaleString()}</td>
                    <td><TokenValue value={usageInputTokens(model)} metered={model.detailed} /></td>
                    <td><TokenValue value={model.output} metered={model.detailed} /></td>
                    <td><TokenValue value={model.cacheRead} metered={model.detailed} /></td>
                    <td><TokenValue value={model.cacheWrite} metered={model.detailed} /></td>
                    <td>{formatUsagePercent(usageCacheHitRate(model))}</td>
                  </tr>)}</tbody>
                </table>
              </div>}
              <p className="usage-note">{tr("这些请求由思考内容总结功能发起，使用设置中指定的专属总结模型；未指定时使用发起总结时对话选定的模型。它们不计入其他标签页的请求与 Token 统计。", "These requests are made by the thinking summary feature using the dedicated summary model from settings, or the conversation's model when none is set. They are not counted in the other tabs.")}</p>
            </section> : null}
            {tab === "overview" || tab === "providers" ? <section className="usage-section" aria-labelledby={`${id}-providers-title`}>
              <h2 id={`${id}-providers-title`}>{tr("提供方", "Providers")}</h2>
              <div className="usage-table-scroll" tabIndex={0} role="region" aria-label={tr("提供方使用统计表", "Provider usage table")}>
                <table className="usage-table usage-provider-table">
                  <thead><tr><th scope="col">{tr("提供方", "Provider")}</th><th scope="col">{tr("请求数", "Requests")}</th>
                    <th scope="col">{tr("已计量", "Metered")}</th><th scope="col">{tr("Token 数", "Tokens")}</th>
                    <th scope="col">{tr("占比", "Share")}</th></tr></thead>
                  <tbody>{stats.providers.map(provider => <tr key={provider.provider}>
                    <th scope="row">{providerName(provider.provider)}</th><td>{provider.requests.toLocaleString()}</td>
                    <td>{provider.metered.toLocaleString()}</td><td><TokenValue value={provider.totalTokens} metered={provider.metered} /></td>
                    <td><UsageShare value={provider.totalTokens} total={stats.totals.totalTokens} /></td>
                  </tr>)}</tbody>
                </table>
              </div>
            </section> : null}
            {tab === "coverage" || (settings && tab === "overview") ? <section className="usage-section" aria-labelledby={`${id}-coverage-title`}>
              <h2 id={`${id}-coverage-title`}>{tr("覆盖率明细", "Coverage details")}</h2>
              <div className="usage-summary-grid">
                {([
                  [tr("已计量", "Metered"), stats.totals.metered],
                  [tr("提供方上报", "Provider reported"), stats.reportedRequests],
                  [tr("估算", "Estimated"), 0],
                  [notReported, stats.totals.requests - stats.reportedRequests],
                  [tr("不支持", "Unsupported"), "—"],
                ] as const).map(([label, value]) => <div className="usage-summary-card" key={label}><span>{label}</span><strong>{value}</strong></div>)}
              </div>
              <p className="usage-note">{tr("缺少模型名称或 Token 用量的请求归入「未上报」。已记录的 Token 计入总量。现有记录无法判断提供方是否支持上报。", "Requests missing a model name or token usage count as “Not reported”. Recorded tokens still count toward the total. The records do not indicate whether the provider supports usage reporting.")}</p>
              <p className="usage-note">{tr("覆盖率反映请求的用量记录完整度。进行中或未返回用量的请求仍计入请求数；Token 总数仅汇总已计量请求。缓存命中率 = 缓存命中 Token / 输入 Token。", "Coverage reflects how many requests have usage records. Running requests and requests without reported usage still count as requests; token totals only include metered requests. Cache hit rate = cache read tokens / input tokens.")}</p>
              <div className="usage-table-scroll" tabIndex={0} role="region" aria-label={tr("覆盖率明细表", "Usage coverage table")}>
                <table className="usage-table usage-coverage-table">
                  <thead><tr><th scope="col">{tr("模型", "Model")}</th><th scope="col">{tr("提供方", "Provider")}</th>
                    <th scope="col">{tr("请求数", "Requests")}</th><th scope="col">{tr("已计量", "Metered")}</th>
                    <th scope="col">{tr("未计量", "Unmetered")}</th><th scope="col">{tr("覆盖率", "Coverage")}</th>
                    <th scope="col">{tr("缓存命中率", "Cache hit rate")}</th></tr></thead>
                  <tbody>{stats.models.map(model => <tr key={model.key}>
                    <th scope="row" className="usage-model-name">{model.model || notReported}</th>
                    <td className="usage-provider-name">{providerName(model.provider)}</td>
                    <td>{model.requests.toLocaleString()}</td><td>{model.metered.toLocaleString()}</td>
                    <td>{(model.requests - model.metered).toLocaleString()}</td><td>{formatUsagePercent(usageCoverage(model))}</td>
                    <td>{formatUsagePercent(usageCacheHitRate(model))}</td>
                  </tr>)}</tbody>
                </table>
              </div>
            </section> : null}
          </>}
        </> : null}
      </>}
    </div>
  </section>;
  return <>
    {report}
    {children}
    {settings && overviewNotes ? <footer className="usage-footer">{overviewNotes}</footer> : null}
  </>;
}

const HEATMAP_TOOLTIP_GAP = 8;
const HEATMAP_TOOLTIP_EDGE = 8;

function formatHeatmapDetail(dayStats: UsageTotals | undefined, excluded: boolean): string {
  if (excluded) return tr("不在所选范围", "Outside selected range");
  const count = dayStats?.requests ?? 0;
  const metered = dayStats?.metered ?? 0;
  if (count > 0 && metered === 0) {
    return trf("{0} 次请求 · Token 未计量", count === 1 ? "{0} request · Unmetered tokens" : "{0} requests · Unmetered tokens", count);
  }
  return trf(
    "{0} 次请求 · {1} Token",
    count === 1 ? "{0} request · {1} tokens" : "{0} requests · {1} tokens",
    count,
    formatHeatmapTokens(dayStats?.totalTokens ?? 0),
  );
}

function UsageActivity({ days, start, end }: { days: Map<string, UsageTotals>; start: string; end: string }) {
  const lastDay = end ? new Date(`${end}T12:00:00`) : new Date();
  const calendar = usageCalendar(lastDay);
  const offset = new Date(`${calendar[0]}T12:00:00`).getDay();
  const cells = [...Array.from({ length: offset }, () => null), ...calendar];
  const maximum = Math.max(1, ...[...days.values()].map(day => day.requests));
  const locale = activeIntlLocale();
  const gridTemplateColumns = `repeat(${Math.ceil(cells.length / 7)}, minmax(10px, 1fr))`;
  const [hovered, setHovered] = useState<{ day: string; rect: DOMRect } | null>(null);
  const [tooltipPosition, setTooltipPosition] = useState<{ left: number; top: number } | null>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!hovered) return;
    const dismiss = () => setHovered(null);
    document.addEventListener("scroll", dismiss, true);
    window.addEventListener("blur", dismiss);
    return () => {
      document.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("blur", dismiss);
    };
  }, [hovered !== null]);

  useLayoutEffect(() => {
    const node = tooltipRef.current;
    if (!hovered || !node) {
      setTooltipPosition(null);
      return;
    }
    try { if (!node.matches(":popover-open")) node.showPopover(); } catch { /* fallback to fixed positioning */ }
    const { width, height } = node.getBoundingClientRect();
    const { rect } = hovered;
    const left = Math.max(
      HEATMAP_TOOLTIP_EDGE,
      Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - HEATMAP_TOOLTIP_EDGE),
    );
    const above = rect.top - HEATMAP_TOOLTIP_GAP - height;
    const below = rect.bottom + HEATMAP_TOOLTIP_GAP;
    const top = above >= HEATMAP_TOOLTIP_EDGE ? above : Math.min(below, window.innerHeight - height - HEATMAP_TOOLTIP_EDGE);
    setTooltipPosition({ left, top });
  }, [hovered]);

  const hoveredExcluded = hovered ? Boolean((start && hovered.day < start) || (end && hovered.day > end)) : false;
  const hoveredDetail = hovered ? formatHeatmapDetail(days.get(hovered.day), hoveredExcluded) : "";

  return <section className="usage-activity" aria-label={tr("每日活动", "Daily activity")}>
    <h2>{tr("每日活动", "Daily activity")}</h2>
    <p className="usage-note">{tr("按每日请求数显示最近一年，颜色越深表示请求越多。", "Requests per day over the last year. Darker cells indicate more requests.")}</p>
    <div className="usage-heatmap-scroll" tabIndex={0} role="region" aria-label={tr("每日请求活动图", "Daily request activity chart")}>
      <div className="usage-heatmap-months" aria-hidden="true" style={{ gridTemplateColumns }}>
        {Array.from({ length: Math.ceil(cells.length / 7) }, (_, index) => {
          const date = cells.slice(index * 7, index * 7 + 7).find(day => day?.endsWith("-01")) ?? (index === 0 ? calendar[0] : null);
          return <span key={index}>{date ? new Date(`${date}T12:00:00`).toLocaleDateString(locale, { month: "short" }) : ""}</span>;
        })}
      </div>
      <div
        className="usage-heatmap"
        style={{ gridTemplateColumns }}
        onPointerOver={event => {
          if (event.pointerType === "touch") return;
          const target = event.target instanceof Element ? event.target.closest<HTMLElement>(".usage-heatmap-cell[data-day]") : null;
          if (target?.dataset.day) {
            setHovered({ day: target.dataset.day, rect: target.getBoundingClientRect() });
          } else if (event.target instanceof Element && event.target.closest(".usage-heatmap-blank")) {
            setHovered(null);
          }
        }}
        onPointerLeave={() => setHovered(null)}
      >
        {cells.map((day, index) => {
          if (!day) return <span key={`blank-${index}`} className="usage-heatmap-blank" />;
          const dayStats = days.get(day);
          const count = dayStats?.requests ?? 0;
          const excluded = Boolean((start && day < start) || (end && day > end));
          const level = count === 0 ? 0 : Math.max(1, Math.ceil(count / maximum * 4));
          const detail = formatHeatmapDetail(dayStats, excluded);
          const label = `${day} · ${detail}`;
          return <span key={day} data-day={day} className={`usage-heatmap-cell level-${level}${excluded ? " excluded" : ""}`}
            role="img" aria-label={label} />;
        })}
      </div>
    </div>
    {hovered ? (
      <div
        ref={tooltipRef}
        className="usage-heatmap-tooltip"
        popover="manual"
        role="tooltip"
        style={tooltipPosition ? { left: tooltipPosition.left, top: tooltipPosition.top } : { visibility: "hidden" }}
      >
        <span className="usage-heatmap-tooltip-date">{hovered.day}</span>
        <span className="usage-heatmap-tooltip-metric">{hoveredDetail}</span>
      </div>
    ) : null}
    <div className="usage-heatmap-legend" aria-label={tr("活动强度：少到多", "Activity intensity: less to more")}>
      <span>{tr("少", "Less")}</span>{[0, 1, 2, 3, 4].map(level => <span key={level} className={`usage-heatmap-cell level-${level}`} aria-hidden="true" />)}<span>{tr("多", "More")}</span>
    </div>
    {days.size > 0 ? <details className="usage-daily-details"><summary>{tr("查看每日请求明细", "View daily request counts")}</summary>
      <div className="usage-table-scroll"><table className="usage-table"><thead><tr><th scope="col">{tr("日期", "Date")}</th><th scope="col">{tr("请求数", "Requests")}</th><th scope="col">{tr("Token 数", "Tokens")}</th></tr></thead>
        <tbody>{[...days].sort(([a], [b]) => b.localeCompare(a)).map(([day, total]) => <tr key={day}><th scope="row">{day}</th><td>{total.requests}</td><td><TokenValue value={total.totalTokens} metered={total.metered} /></td></tr>)}</tbody>
      </table></div>
    </details> : null}
  </section>;
}

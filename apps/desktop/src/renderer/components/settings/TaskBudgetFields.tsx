import { formatTaskBudgetTokens, parseTaskBudgetSettings, pricingCurrencies, pricingCurrencySymbols, taskBudgetLimits, type PricingCurrency, type TaskBudgetSettings } from "@vela/shared";
import { useEffect, useState } from "react";
import { localizeError, tr, trf } from "../../locale";
import type { SettingsCopy } from "../settings-copy";
import { SettingsSwitch } from "./primitives";
import { TaskBudgetSlider } from "./TaskBudgetSlider";
import { readLimit, sliderIndex, stopText, taskBudgetMinuteStops, taskBudgetTokenStops } from "./task-budget-stops";

function minutesLabel(text: string): string {
  const value = readLimit(text);
  if (value === null) return tr("不限", "No limit");
  if (value === undefined) return "—";
  return value >= 60 && value % 60 === 0 ? trf("{0} 小时", "{0} h", value / 60) : trf("{0} 分钟", "{0} min", value);
}

function tokensLabel(text: string): string {
  const value = readLimit(text);
  if (value === null) return tr("不限", "No limit");
  if (value === undefined) return "—";
  return `${formatTaskBudgetTokens(value)} Token`;
}

function LimitControl({ label, display, minLabel, stops, value, min, max, step, placeholder, unit, disabled, onChange, onCommit }: {
  label: string;
  display: string;
  minLabel: string;
  stops: readonly number[];
  value: string;
  min: number;
  max: number;
  step: number;
  placeholder: string;
  unit: string;
  disabled: boolean;
  onChange: (next: string) => void;
  onCommit: (next?: string) => void;
}) {
  const index = sliderIndex(stops, value);
  return (
    <div className="tb-limit" data-disabled={disabled ? "true" : undefined}>
      <div className="tb-limit-head">
        <span className="tb-limit-label">{label}</span>
        <label className="tb-number">
          <input
            type="number"
            aria-label={label}
            inputMode="numeric"
            min={min}
            max={max}
            step={step}
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            onBlur={() => onCommit()}
          />
          <span aria-hidden="true">{unit}</span>
        </label>
      </div>
      <div className="tb-limit-readout" aria-hidden="true">{display}</div>
      <TaskBudgetSlider
        label={label}
        valueText={display}
        max={stops.length}
        value={index}
        disabled={disabled}
        onChange={(next) => onChange(stopText(stops, next))}
        onCommit={(next) => onCommit(next === undefined ? undefined : stopText(stops, next))}
      />
      <div className="tb-ticks" aria-hidden="true">
        {Array.from({ length: stops.length + 1 }, (_, tick) => <i key={tick} data-on={tick <= index ? "true" : undefined} />)}
      </div>
      <div className="tb-scale" aria-hidden="true"><span>{minLabel}</span><span>{tr("不限", "No limit")}</span></div>
    </div>
  );
}

/** 开关加时间、Token 两个可留空的上限（滑块 + 精确输入）；改动后立即提交，校验失败时在下方提示。 */
export function TaskBudgetFields({ text, value, disabled, onCommit }: {
  text: SettingsCopy["agent"];
  value: TaskBudgetSettings | null;
  disabled?: boolean;
  onCommit: (next: TaskBudgetSettings) => Promise<void>;
}) {
  // 值已就绪时首帧就带入输入框，避免等 effect 之前闪出空白。
  const [minutes, setMinutes] = useState(() => value?.maxMinutes == null ? "" : String(value.maxMinutes));
  const [tokens, setTokens] = useState(() => value?.maxTokens == null ? "" : String(value.maxTokens));
  const [subagents, setSubagents] = useState(() => value ? String(value.maxSubagents) : "");
  const [cost, setCost] = useState(() => value?.maxCost ? String(value.maxCost.amount) : "");
  const [currency, setCurrency] = useState<PricingCurrency>(() => value?.maxCost?.currency ?? "CNY");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!value) return;
    setMinutes(value.maxMinutes === null ? "" : String(value.maxMinutes));
    setTokens(value.maxTokens === null ? "" : String(value.maxTokens));
    setSubagents(String(value.maxSubagents));
    setCost(value.maxCost ? String(value.maxCost.amount) : "");
    if (value.maxCost) setCurrency(value.maxCost.currency);
  }, [value]);

  async function commit(draft: { enabled: boolean; minutes: string; tokens: string; subagents: string; nested: boolean; cost: string; currency: PricingCurrency; subagentsEnabled?: boolean }): Promise<void> {
    const amount = readLimit(draft.cost);
    const next = {
      enabled: draft.enabled,
      maxMinutes: readLimit(draft.minutes),
      maxTokens: readLimit(draft.tokens),
      // 金额留空表示不限；不是数字时交给校验报错。
      maxCost: amount === null ? null : amount === undefined ? undefined : { currency: draft.currency, amount },
      maxSubagents: draft.subagents.trim() ? Number(draft.subagents) : undefined,
      subagentsEnabled: draft.subagentsEnabled ?? value?.subagentsEnabled ?? true,
      allowNestedSubagents: draft.nested,
    };
    try {
      if (next.maxMinutes === undefined || next.maxTokens === undefined || next.maxCost === undefined || next.maxSubagents === undefined || Number.isNaN(next.maxSubagents)) {
        throw new Error("请输入数字");
      }
      const parsed = parseTaskBudgetSettings(next);
      // 没有改动就不提交，避免只是点一下滑块或失焦就把「沿用全局」的对话写成自定义。
      if (value && parsed.enabled === value.enabled && parsed.maxMinutes === value.maxMinutes && parsed.maxTokens === value.maxTokens
        && parsed.maxCost?.amount === value.maxCost?.amount && parsed.maxCost?.currency === value.maxCost?.currency
        && parsed.maxSubagents === value.maxSubagents && parsed.subagentsEnabled === value.subagentsEnabled
        && parsed.allowNestedSubagents === value.allowNestedSubagents) {
        setError(null);
        return;
      }
      await onCommit(parsed);
      setError(null);
    } catch (caught) {
      setError(localizeError(caught instanceof Error ? caught.message : String(caught)));
    }
  }

  const inactive = disabled || !value;
  const enabled = value?.enabled ?? false;
  const nested = value?.allowNestedSubagents ?? true;
  const subagentsEnabled = value?.subagentsEnabled ?? true;
  const subagentsInactive = inactive || !subagentsEnabled;
  return (
    <div className="tb-fields">
      <div className="tb-enable">
        <span>{text.taskBudgetEnabled}</span>
        <SettingsSwitch
          checked={enabled}
          label={text.taskBudgetEnabled}
          disabled={inactive}
          onChange={(next) => void commit({ enabled: next, minutes, tokens, subagents, nested, cost, currency })}
        />
      </div>
      <LimitControl
        label={text.taskBudgetMinutes}
        display={minutesLabel(minutes)}
        minLabel={minutesLabel(String(taskBudgetMinuteStops[0]))}
        unit={tr("分钟", "min")}
        stops={taskBudgetMinuteStops}
        value={minutes}
        min={taskBudgetLimits.minMinutes}
        max={taskBudgetLimits.maxMinutes}
        step={5}
        placeholder={text.taskBudgetNoLimit}
        disabled={inactive}
        onChange={setMinutes}
        onCommit={(next) => void commit({ enabled, minutes: next ?? minutes, tokens, subagents, nested, cost, currency })}
      />
      <LimitControl
        label={text.taskBudgetTokens}
        display={tokensLabel(tokens)}
        minLabel={tokensLabel(String(taskBudgetTokenStops[0]))}
        unit="Token"
        stops={taskBudgetTokenStops}
        value={tokens}
        min={taskBudgetLimits.minTokens}
        max={taskBudgetLimits.maxTokens}
        step={100_000}
        placeholder={text.taskBudgetNoLimit}
        disabled={inactive}
        onChange={setTokens}
        onCommit={(next) => void commit({ enabled, minutes, tokens: next ?? tokens, subagents, nested, cost, currency })}
      />
      <div className="tb-limit" data-disabled={inactive ? "true" : undefined}>
        <div className="tb-limit-head">
          <span className="tb-limit-label">{text.taskBudgetCost}</span>
          <div className="tb-seg tb-currency" role="radiogroup" aria-label={text.taskBudgetCostCurrency}>
            {pricingCurrencies.map((code) => (
              <button key={code} type="button" role="radio" aria-checked={currency === code} data-active={currency === code ? "true" : undefined} disabled={inactive}
                onClick={() => {
                  if (code === currency) return;
                  setCurrency(code);
                  // 没填金额时只是切换币种，不提交。
                  if (cost.trim()) void commit({ enabled, minutes, tokens, subagents, nested, cost, currency: code });
                }}>{code}</button>
            ))}
          </div>
          <label className="tb-number">
            <span aria-hidden="true">{pricingCurrencySymbols[currency]}</span>
            <input
              type="number"
              aria-label={text.taskBudgetCost}
              inputMode="decimal"
              min={taskBudgetLimits.minCost}
              max={taskBudgetLimits.maxCost}
              step={0.5}
              value={cost}
              placeholder={text.taskBudgetNoLimit}
              disabled={inactive}
              onChange={(event) => setCost(event.target.value)}
              onBlur={() => void commit({ enabled, minutes, tokens, subagents, nested, cost, currency })}
            />
          </label>
        </div>
        <p className="tb-limit-hint">{text.taskBudgetCostHint}</p>
      </div>
      <div className="tb-subagents">
        <div className="tb-enable">
          <span>{text.taskBudgetSubagentsEnabled}</span>
          <SettingsSwitch
            checked={subagentsEnabled}
            label={text.taskBudgetSubagentsEnabled}
            disabled={inactive}
            onChange={(next) => void commit({ enabled, minutes, tokens, subagents, nested, cost, currency, subagentsEnabled: next })}
          />
        </div>
        <p className="tb-limit-hint">{text.taskBudgetSubagentsEnabledHint}</p>
        <div className="tb-limit" data-disabled={subagentsInactive ? "true" : undefined}>
          <div className="tb-limit-head">
            <span className="tb-limit-label">{text.taskBudgetSubagents}</span>
            <label className="tb-number">
              <input
                type="number"
                aria-label={text.taskBudgetSubagents}
                inputMode="numeric"
                min={taskBudgetLimits.minSubagents}
                max={taskBudgetLimits.maxSubagents}
                step={1}
                value={subagents}
                disabled={subagentsInactive}
                onChange={(event) => setSubagents(event.target.value)}
                onBlur={() => void commit({ enabled, minutes, tokens, subagents, nested, cost, currency })}
              />
              <span aria-hidden="true">{tr("个", "agents")}</span>
            </label>
          </div>
          <p className="tb-limit-hint">{text.taskBudgetSubagentsHint}</p>
        </div>
        <div className="tb-enable">
          <span>{text.taskBudgetNested}</span>
          <SettingsSwitch
            checked={nested}
            label={text.taskBudgetNested}
            disabled={subagentsInactive}
            onChange={(next) => void commit({ enabled, minutes, tokens, subagents, nested: next, cost, currency })}
          />
        </div>
      </div>
      {error ? <p className="settings-error">{error}</p> : null}
    </div>
  );
}

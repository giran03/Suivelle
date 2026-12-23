import { PopNumber } from "../../components/Feedback";
import { Icon } from "../../components/Icon";
import type { ChartData, ChartSpec, DatabaseDetail, FilterNode, Property, Threshold, Widget } from "../../types";
import { fullNumber, valueLabel } from "../charts/chartModel";
import { useChartData } from "../charts/ChartView";
import { andFilters } from "../database/extraFilter";
import { Notice, Stale, Waiting } from "./notices";
import { useRecordsPanel } from "./recordsStore";
import { useToday } from "./useToday";
import { addDays } from "./widgetRules";

const DATE_TYPES = ["date", "created_time", "updated_time"];
const TREND_DAYS = 90;
const TREND_BINS = 30;

/** The one figure a number chart's answer holds; null when there is nothing to average or compare. */
export function figureOf(spec: ChartSpec, data: ChartData): number | null {
  const point = data.points[0];
  if (spec.aggregation === "count") return point?.count ?? 0;
  if (!point) return spec.aggregation === "sum" ? 0 : null;
  return point.value;
}

/**
 * A filter without its conditions on one property. A comparison sets its own dates, and a second date filter on
 * the same property would leave the period before it empty.
 */
export function without(f: FilterNode | null, propertyId: string): FilterNode | null {
  if (!f) return null;
  if (!("children" in f)) return f.propertyId === propertyId ? null : f;
  const children = f.children.map((c) => without(c, propertyId));
  // One free choice in an "or" makes all of it free.
  if (f.op === "or" && children.includes(null)) return null;
  const kept = children.filter((c): c is FilterNode => !!c);
  return kept.length ? { ...f, children: kept } : null;
}

/** The first rule the value meets sets its colour. */
export const toneOf = (value: number, rules: Threshold[] | undefined) => rules?.find((r) => (r.op === ">=" ? value >= r.value : value <= r.value)) ?? null;

/** Records dated in the `days` ending `back` days ago. */
export const windowFilter = (propertyId: string, days: number, back = 0): FilterNode => ({ propertyId, operator: "between", value: [{ relativeDays: -(back + days - 1) }, { relativeDays: -back }] });

export function differenceText(spec: ChartSpec, now: number, before: number, days: number): { text: string; direction: -1 | 0 | 1 } {
  const diff = Math.round((now - before) * 100) / 100;
  const period = `the ${days === 1 ? "day" : `${days} days`} before`;
  if (!diff) return { text: `Same as ${period}`, direction: 0 };
  const word = spec.aggregation === "count" ? (diff > 0 ? "more" : "fewer") : diff > 0 ? "higher" : "lower";
  return { text: `${fullNumber(Math.abs(diff))} ${word} than ${period}`, direction: diff > 0 ? 1 : -1 };
}

/** The trend's points. Sums and counts fill the quiet days with zero and add up into bins; other measures keep only the days that have one. */
export function trendValues(spec: ChartSpec, data: ChartData, today: string, days: number): number[] {
  const byDay = new Map(data.points.flatMap((p) => (p.x && p.x !== "__empty" ? [[p.x, spec.aggregation === "count" ? p.count : (p.value ?? 0)] as const] : [])));
  if (spec.aggregation !== "count" && spec.aggregation !== "sum") return [...byDay.keys()].sort().map((k) => byDay.get(k)!);
  const size = Math.ceil(days / TREND_BINS);
  const out = new Array<number>(Math.ceil(days / size)).fill(0);
  // Counted back from today, so the last bin is a whole one.
  for (let ago = 0; ago < days; ago++) out[out.length - 1 - Math.floor(ago / size)] += byDay.get(addDays(today, -ago)) ?? 0;
  return out;
}

function Trend({ spec, databaseId, filter, date, days, today }: { spec: ChartSpec; databaseId: string; filter: FilterNode | null; date: Property; days: number; today: string }) {
  const chart: ChartSpec = { ...spec, chartType: "line", xPropertyId: date.id, bucket: "day", groupPropertyId: null, sort: "x" };
  const { data } = useChartData({ databaseId, chart, filter: andFilters(without(filter, date.id), windowFilter(date.id, days)) });
  if (!data) return null;
  const values = trendValues(spec, data, today, days);
  if (values.length < 2) return null;
  const min = Math.min(...values, 0);
  const span = Math.max(...values) - min || 1;
  const path = values.map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1)) * 100).toFixed(1)} ${(22 - ((v - min) / span) * 20).toFixed(1)}`).join("");
  return (
    <>
      <svg className="dw-trend" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
        <path d={path} />
      </svg>
      <span className="sr-only">{`Trend over the last ${days} days: from ${fullNumber(values[0])} to ${fullNumber(values[values.length - 1])}, highest ${fullNumber(Math.max(...values))}.`}</span>
    </>
  );
}

function Compare({ spec, databaseId, filter, propertyId, days }: { spec: ChartSpec; databaseId: string; filter: FilterNode | null; propertyId: string; days: number }) {
  const now = useChartData({ databaseId, chart: spec, filter: andFilters(without(filter, propertyId), windowFilter(propertyId, days)) });
  const before = useChartData({ databaseId, chart: spec, filter: andFilters(without(filter, propertyId), windowFilter(propertyId, days, days)) });
  if (now.error || before.error)
    return <Stale error={now.error ?? before.error!} reload={() => (now.reload(), before.reload())} />;
  if (!now.data || !before.data) return null;
  const a = figureOf(spec, now.data);
  const b = figureOf(spec, before.data);
  if (a === null || b === null) return <p className="dw-number-note">Not enough records to compare the last {days} days.</p>;
  const { text, direction } = differenceText(spec, a, b, days);
  return (
    <p className="dw-number-note">
      {direction !== 0 && <Icon name={direction > 0 ? "arrowUp" : "arrowDown"} size={12} />}
      <span>{`${fullNumber(a)} in the last ${days === 1 ? "day" : `${days} days`}, ${text.charAt(0).toLowerCase()}${text.slice(1)}`}</span>
    </p>
  );
}

/** One figure, with what it is measured against. Choosing it lists its records. */
export function NumberBody({ widget, detail, spec, shared, title }: { widget: Widget; detail: DatabaseDetail; spec: ChartSpec; shared: FilterNode | null; title?: string }) {
  const today = useToday();
  const databaseId = detail.database.id;
  const filter = andFilters(widget.filter, shared);
  const { data, error, reload } = useChartData({ databaseId, chart: spec, filter });
  if (!data) return error ? <Notice actions={[{ label: "Try again", run: reload }]}>{error}</Notice> : <Waiting />;
  const value = figureOf(spec, data);
  const label = valueLabel(spec, detail.properties);
  const rule = value === null ? null : toneOf(value, widget.thresholds);
  const target = widget.target;
  const dates = detail.properties.filter((p) => DATE_TYPES.includes(p.type));
  const trendDate = dates.find((p) => p.id === widget.compare?.datePropertyId) ?? dates.find((p) => p.type === "date") ?? dates[0];
  const percent = target && target > 0 && value !== null ? Math.floor((value / target) * 100) : null;
  const open = () => useRecordsPanel.getState().show({ title: widget.title?.trim() || title || label, databasePageId: detail.page.id, query: { databaseId, chart: spec, filter }, expected: data.records });
  return (
    <div className="dw-number">
      <button type="button" className="dw-number-figure" data-tone={rule?.tone} onClick={open} title="Show the records">
        {rule && <i className="dw-tone-dot" aria-hidden="true" />}
        <PopNumber text={value === null ? "–" : fullNumber(value)} />
        <span className="sr-only">
          {` ${label}. `}
          {rule && `Marked ${rule.tone}: ${rule.op === ">=" ? "at least" : "at most"} ${fullNumber(rule.value)}. `}Show the records
        </span>
      </button>
      <p className="dw-number-label">{label}</p>
      {target !== null && target !== undefined && (
        <>
          {percent !== null && (
            <div className="dw-meter thin" aria-hidden="true">
              <span style={{ scale: `${Math.max(0, Math.min(1, value! / target))} 1` }} />
            </div>
          )}
          <p className="dw-number-note">{percent === null ? `Target ${fullNumber(target)}` : `${percent}% of the target, ${fullNumber(target)}`}</p>
        </>
      )}
      {widget.compare && <Compare spec={spec} databaseId={databaseId} filter={filter} propertyId={widget.compare.datePropertyId} days={widget.compare.days} />}
      {widget.trend && trendDate && <Trend spec={spec} databaseId={databaseId} filter={filter} date={trendDate} days={widget.compare?.days ?? TREND_DAYS} today={today} />}
      {error && <Stale error={error} reload={reload} />}
    </div>
  );
}

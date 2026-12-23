import { useEffect, useRef, useState } from "react";
import { liveVersion, useLiveData } from "../../lib/liveData";
import { ipc, toAppError } from "../../lib/ipc";
import type { ChartData, ChartSpec, DatabaseDetail, DateBucket, DbView, FilterNode, Property, SharedFilter } from "../../types";
import { andFilters, useExtraFilter, useStable } from "../database/extraFilter";
import type { useDatabase } from "../database/useDatabase";
import { useDashboardInfo } from "../dashboard/context";
import { useRecordsPanel } from "../dashboard/recordsStore";
import { useToday } from "../dashboard/useToday";
import { filterFromPoint } from "../dashboard/sharedFilters";
import { Chart } from "./Chart";
import type { OnPoint } from "./chartPoints";
import { AGGREGATIONS, CHART_TYPES, canAxis, canMeasure, canSeries, defaultChartSpec } from "./chartModel";
import { Loading } from "../../components/Loading";

type Db = ReturnType<typeof useDatabase>;

type ChartInput = Parameters<typeof ipc.chartData>[0];

const inFlight = new Map<string, { version: number; request: Promise<ChartData> }>();

/** Asks for a chart, sharing the request with every widget that asks the same thing after the same change. */
export function readChart(input: ChartInput, own = 0): Promise<ChartData> {
  const key = JSON.stringify([input.databaseId, input.viewId ?? null, input.chart ?? null, input.filter ?? null, input.goal ?? null, own]);
  const version = liveVersion();
  const running = inFlight.get(key);
  if (running && running.version === version) return running.request;
  const request = ipc.chartData(input).finally(() => {
    if (inFlight.get(key)?.request === request) inFlight.delete(key);
  });
  inFlight.set(key, { version, request });
  return request;
}

/**
 * What clicking a chart's numbers does: opens the records behind them, listed with the same filter the
 * chart used. Chart views and dashboard widgets both go through here.
 */
export function showPoint({ detail, spec, filter, title, applyFilter }: { detail: DatabaseDetail; spec: ChartSpec; filter?: FilterNode | null; title: string; applyFilter?: (filter: SharedFilter) => void }): OnPoint {
  return (point, label, count) => {
    const series = point?.across === "categories";
    // A whole category or series is not one cell, so the split leaves the question.
    const chart = !point?.across ? spec : series ? { ...spec, xPropertyId: spec.groupPropertyId, groupPropertyId: null, bucket: null } : { ...spec, groupPropertyId: null };
    const at = point ? (series ? { x: point.group, group: null } : { x: point.x, group: point.group }) : null;
    // Only a point along one property can be written as a dashboard filter.
    const property = point && (point.across || !spec.groupPropertyId) ? detail.properties.find((p) => p.id === chart.xPropertyId) : undefined;
    useRecordsPanel.getState().show({
      title: point ? label : title,
      databasePageId: detail.page.id,
      query: { databaseId: detail.database.id, chart, filter: filter ?? null, point: at },
      expected: count,
      filter: property && at ? filterFromPoint(property, at.x ?? "__empty", label, chart.bucket) : null,
      applyFilter,
    });
  };
}

/** Fetches a chart and refetches when anything it depends on changes (including the shared filters). */
export function useChartData(input: { databaseId: string; viewId?: string | null; chart?: ChartSpec | null; filter?: FilterNode | null; goal?: FilterNode | null; version?: number; enabled?: boolean }) {
  const extra = useExtraFilter();
  const filter = useStable(andFilters(input.filter, extra));
  const chart = useStable(input.chart ?? null);
  const goal = useStable(input.goal ?? null);
  const [state, setState] = useState<{ data: ChartData | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const gen = useRef(0);
  const { databaseId, viewId, enabled = true } = input;
  const [attempt, setAttempt] = useState(0);
  const version = (input.version ?? 0) + useLiveData() + attempt;
  // "In the last 7 days" means other days after midnight.
  const today = useToday();

  useEffect(() => {
    if (!enabled) return;
    const mine = ++gen.current;
    setState((s) => ({ ...s, loading: true }));
    readChart({ databaseId, viewId, chart, filter, goal }, input.version)
      .then((data) => mine === gen.current && setState({ data, error: null, loading: false }))
      .catch((e) => mine === gen.current && setState((s) => ({ ...s, error: toAppError(e).message, loading: false })));
  }, [databaseId, viewId, chart, filter, goal, version, enabled, today]);

  return { ...state, reload: () => setAttempt((n) => n + 1) };
}

const BUCKETS: { value: DateBucket; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
];

const isDated = (p: Property | undefined) => p?.type === "date" || p?.type === "created_time" || p?.type === "updated_time";

function Select({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="csel">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </label>
  );
}

/** What a chart draws: type, axis, calculation, series and order. Used by chart views and dashboard widgets. */
export function ChartSettings({ spec, props, onChange }: { spec: ChartSpec; props: Property[]; onChange: (next: ChartSpec) => void }) {
  const set = (patch: Partial<ChartSpec>) => onChange({ ...spec, ...patch });
  const kpi = spec.chartType === "kpi";
  const axes = props.filter(canAxis);
  const x = props.find((p) => p.id === spec.xPropertyId);
  const measures = props.filter(canMeasure);
  const splittable = !kpi && spec.chartType !== "pie" && spec.chartType !== "donut";

  return (
    <div className="chart-settings">
      <div className="seg" role="group" aria-label="Chart type">
        {CHART_TYPES.map((t) => (
          <button key={t.value} type="button" className={`seg-btn${spec.chartType === t.value ? " on" : ""}`} aria-pressed={spec.chartType === t.value} onClick={() => set({ chartType: t.value })}>
            {t.label}
          </button>
        ))}
      </div>
      {!kpi && (
        <Select label="Across" value={spec.xPropertyId ?? ""} onChange={(v) => set({ xPropertyId: v || null, bucket: isDated(props.find((p) => p.id === v)) ? (spec.bucket ?? "month") : null })}>
          <option value="">Choose a property…</option>
          {axes.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      )}
      {!kpi && isDated(x) && (
        <Select label="By" value={spec.bucket ?? "month"} onChange={(v) => set({ bucket: v as DateBucket })}>
          {BUCKETS.map((b) => (
            <option key={b.value} value={b.value}>
              {b.label}
            </option>
          ))}
        </Select>
      )}
      <Select label="Show" value={spec.aggregation} onChange={(v) => set({ aggregation: v as ChartSpec["aggregation"], yPropertyId: v === "count" ? null : (spec.yPropertyId ?? measures[0]?.id ?? null) })}>
        {AGGREGATIONS.filter((a) => a.value === "count" || measures.length > 0).map((a) => (
          <option key={a.value} value={a.value}>
            {a.label}
          </option>
        ))}
      </Select>
      {spec.aggregation !== "count" && (
        <Select label="Of" value={spec.yPropertyId ?? ""} onChange={(v) => set({ yPropertyId: v || null })}>
          <option value="">Choose a number…</option>
          {measures.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      )}
      {splittable && (
        <Select label="Split by" value={spec.groupPropertyId ?? ""} onChange={(v) => set({ groupPropertyId: v || null })}>
          <option value="">Nothing</option>
          {props
            .filter((p) => canSeries(p) && p.id !== spec.xPropertyId)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </Select>
      )}
      {!kpi && (
        <Select label="Order" value={spec.sort} onChange={(v) => set({ sort: v as ChartSpec["sort"] })}>
          <option value="x">Natural order</option>
          <option value="value_desc">Largest first</option>
          <option value="value_asc">Smallest first</option>
        </Select>
      )}
    </div>
  );
}

/** A database view that draws its records as a chart. */
export function ChartView({ db, view, queryVersion, bare = false }: { db: Db; view: DbView; queryVersion: number; bare?: boolean }) {
  const props = db.detail!.properties;
  const spec = view.config.chart ?? defaultChartSpec(props);
  const needsAxis = spec.chartType !== "kpi" && !spec.xPropertyId;
  const chart = useChartData({ databaseId: db.detail!.database.id, viewId: view.id, version: queryVersion, enabled: !needsAxis });
  const extra = useExtraFilter();
  const dashboard = useDashboardInfo();
  const onPoint = showPoint({ detail: db.detail!, spec, filter: andFilters(view.config.filter, extra), title: view.name, applyFilter: dashboard?.filterFor });

  return (
    <div className={`chart-view${bare ? " bare" : ""}`}>
      {!bare && <ChartSettings spec={spec} props={props} onChange={(next) => db.updateView({ chart: next }, { rows: true })} />}
      {chart.error && !needsAxis && (
        <p className="error-text" role="alert">
          {chart.error}
        </p>
      )}
      <div className="chart-stage">
        {needsAxis ? (
          <p className="chart-empty">Choose a property to chart across{props.some(canAxis) ? "." : ". Add a select, status, checkbox or date property first."}</p>
        ) : chart.data ? (
          <Chart spec={spec} props={props} data={chart.data} onPoint={onPoint} />
        ) : (
          !chart.error && <p className="chart-empty" aria-busy="true"><Loading /></p>
        )}
      </div>
    </div>
  );
}

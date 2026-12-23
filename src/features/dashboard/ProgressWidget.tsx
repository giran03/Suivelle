import { useEffect, useMemo, useState } from "react";
import { PopNumber } from "../../components/Feedback";
import type { ChartData, ChartSpec, DatabaseDetail, FilterNode, Property, Widget } from "../../types";
import { useChartData } from "../charts/ChartView";
import { andFilters } from "../database/extraFilter";
import { optionsOf } from "../database/model";
import { Notice, Stale, Waiting } from "./notices";
import { useRecordsPanel } from "./recordsStore";
import { useToday } from "./useToday";
import { COUNT, doneFilter, doneRule, dueText, notDone } from "./widgetRules";

const EMPTY = "__empty";
const GROUP_ORDER = { done: 0, doing: 1, todo: 2 };

/** Records per status, finished ones first; `key` says which side of a point holds the status. */
export function segmentsOf(data: ChartData, status: Property, key: "x" | "group") {
  const counts = new Map<string, number>();
  for (const p of data.points) {
    const id = p[key] ?? EMPTY;
    counts.set(id, (counts.get(id) ?? 0) + p.count);
  }
  const known = [...optionsOf(status)].sort((a, b) => GROUP_ORDER[a.group ?? "todo"] - GROUP_ORDER[b.group ?? "todo"]);
  const out = known.map((o) => ({ id: o.id, name: o.name, tone: o.color as string, count: counts.get(o.id) ?? 0 }));
  const rest = data.records - out.reduce((n, s) => n + s.count, 0);
  if (rest > 0) out.push({ id: EMPTY, name: "No status", tone: "gray", count: rest });
  return out.filter((s) => s.count > 0);
}

/** How many records meet a condition, out of all of them, from a single request. */
export function ProgressBody({ widget, detail, shared }: { widget: Widget; detail: DatabaseDetail; shared: FilterNode | null }) {
  const today = useToday();
  const rule = useMemo(() => doneRule(detail.properties), [detail.properties]);
  const goal = widget.goal ?? (rule ? doneFilter(rule) : null);
  const status = !widget.goal && rule?.kind === "status" ? rule.property : null;
  const databaseId = detail.database.id;
  const scope = andFilters(widget.filter, shared);
  const date = detail.properties.find((p) => p.id === widget.datePropertyId && p.type === "date");
  // Too many days to list: the statuses matter more than the date, so it is read without it.
  const asked = `${date?.id} ${JSON.stringify(scope)}`;
  const [overflow, setOverflow] = useState("");
  const dated = overflow === asked ? undefined : date;
  const chart: ChartSpec = dated
    ? { chartType: "bar", xPropertyId: dated.id, bucket: "day", groupPropertyId: status?.id ?? null, aggregation: "count", sort: "x" }
    : status
      ? { chartType: "bar", xPropertyId: status.id, aggregation: "count", sort: "x" }
      : COUNT;
  const { data, error, reload } = useChartData({ databaseId, chart, filter: scope, goal, enabled: !!goal });
  useEffect(() => {
    if (dated && data?.truncated) setOverflow(asked);
    // biome-ignore lint/correctness/useExhaustiveDependencies: judged when an answer arrives, for the question it answers
  }, [data]);

  if (!goal) return <p className="chart-empty">Choose what counts as done in the widget settings.</p>;
  if (!data) return error ? <Notice actions={[{ label: "Try again", run: reload }]}>{error}</Notice> : <Waiting />;

  const total = data.records;
  const met = Math.min(data.met ?? 0, total);
  const percent = total ? Math.floor((met / total) * 100) : 0;
  const segments = status ? segmentsOf(data, status, dated ? "group" : "x") : [];
  const last = dated ? data.points.reduce((max, p) => (p.x && p.x !== EMPTY && p.x > max ? p.x : max), "") : "";
  const name = widget.title?.trim() || `Done in ${detail.page.title || "Untitled"}`;
  const rest = rule && !widget.goal ? notDone(rule) : negated(widget.goal!, detail.properties);
  const show = (what: string, query: { filter: FilterNode | null; goal?: FilterNode }, expected: number) =>
    useRecordsPanel.getState().show({ title: `${name}: ${what}`, databasePageId: detail.page.id, query: { databaseId, chart: COUNT, ...query }, expected });

  return (
    <div className="dw-progress-body">
      <div className="dw-progress-top">
        <p className="dw-progress-figure">
          <PopNumber text={`${percent}%`} />
        </p>
        {total ? (
          <p className="dw-progress-note">
            <button type="button" className="link" onClick={() => show("done", { filter: scope, goal }, met)}>
              {`${met.toLocaleString()} of ${total.toLocaleString()} done`}
            </button>
            {rest && met < total && (
              <button type="button" className="link" onClick={() => show("not done", { filter: andFilters(scope, rest) }, total - met)}>
                {`${(total - met).toLocaleString()} left`}
              </button>
            )}
          </p>
        ) : (
          <p className="dw-progress-note">No records yet</p>
        )}
      </div>
      <div className="dw-meter" role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={`${met} of ${total} done`}>
        {status ? (
          segments.map((s) => <i key={s.id} style={{ width: `${(s.count / total) * 100}%`, background: `var(--tone-${s.tone})` }} />)
        ) : (
          <span style={{ scale: `${total ? met / total : 0} 1` }} />
        )}
      </div>
      {segments.length > 0 && (
        <ul className="dw-legend">
          {segments.map((s) => (
            <li key={s.id}>
              <i style={{ background: `var(--tone-${s.tone})` }} aria-hidden="true" />
              {s.name} <b>{s.count.toLocaleString()}</b>
            </li>
          ))}
        </ul>
      )}
      {last && <p className={`dw-progress-note${last < today && met < total ? " late" : ""}`}>{dueText(last, today, total > 0 && met === total)}</p>}
      {error && <Stale error={error} reload={reload} />}
    </div>
  );
}

/** The opposite of a custom goal, where every part of it has one. */
function negated(f: FilterNode, props: Property[]): FilterNode | null {
  if ("children" in f) {
    const children = f.children.map((c) => negated(c, props));
    return children.every((c): c is FilterNode => !!c) ? { op: f.op === "and" ? "or" : "and", children } : null;
  }
  const type = props.find((p) => p.id === f.propertyId)?.type;
  if (type === "checkbox" && f.operator === "=") return { ...f, value: f.value !== true };
  const opposite: Record<string, string> = { is_empty: "is_not_empty", is_not_empty: "is_empty", contains: "not_contains", not_contains: "contains" };
  if (opposite[f.operator]) return { ...f, operator: opposite[f.operator] };
  const comparable = ["select", "status", "number", "text", "title", "url", "email", "phone"].includes(type ?? "");
  return comparable && (f.operator === "=" || f.operator === "!=") ? { ...f, operator: f.operator === "=" ? "!=" : "=" } : null;
}

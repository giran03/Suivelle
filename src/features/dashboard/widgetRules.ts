import type { ChartSpec, FilterNode, Property, RecordRow, Widget } from "../../types";
import { optionsOf } from "../database/model";

/** Counting is a chart with a single number; the backend does the arithmetic over every record. */
export const COUNT: ChartSpec = { chartType: "kpi", aggregation: "count", sort: "x" };

/** How a database says a record is finished: a status in the Done group, or else its first checkbox. */
export type DoneRule = { property: Property; kind: "status"; doneIds: string[] } | { property: Property; kind: "checkbox" };

export function doneRule(props: Property[]): DoneRule | null {
  for (const p of props) {
    if (p.type !== "status") continue;
    const doneIds = optionsOf(p).filter((o) => o.group === "done").map((o) => o.id);
    if (doneIds.length) return { property: p, kind: "status", doneIds };
  }
  const box = props.find((p) => p.type === "checkbox");
  return box ? { property: box, kind: "checkbox" } : null;
}

const joined = (op: "and" | "or", leaves: FilterNode[]): FilterNode => (leaves.length === 1 ? leaves[0] : { op, children: leaves });

/** Records that are finished, as a filter. */
export function doneFilter(rule: DoneRule): FilterNode {
  const propertyId = rule.property.id;
  if (rule.kind === "checkbox") return { propertyId, operator: "=", value: true };
  return joined("or", rule.doneIds.map((value) => ({ propertyId, operator: "=", value })));
}

/** Records still to do. "Is not" also matches records with no status, which are not finished either. */
export function openFilter(rule: DoneRule): FilterNode {
  const propertyId = rule.property.id;
  if (rule.kind === "checkbox") return { propertyId, operator: "=", value: false };
  return joined("and", rule.doneIds.map((value) => ({ propertyId, operator: "!=", value })));
}

/** The value that finishes a record. */
export const doneValue = (rule: DoneRule): unknown => (rule.kind === "checkbox" ? true : rule.doneIds[0]);

/** Records still to do, for listing them. A record with no status or an unticked box is not finished. */
export const notDone = (rule: DoneRule): FilterNode => openFilter(rule);

const dayNumber = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

/** "Due 12 Jan, 20 days left", or how late it is while something is still to do. */
export function dueText(due: string, today: string, finished: boolean): string {
  const [y, m, d] = due.slice(0, 10).split("-").map(Number);
  const when = `Due ${new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(due.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) })}`;
  if (finished) return when;
  const left = dayNumber(due.slice(0, 10)) - dayNumber(today);
  if (left === 0) return "Due today";
  const n = Math.abs(left);
  return `${when}, ${n} ${n === 1 ? "day" : "days"} ${left > 0 ? "left" : "late"}`;
}

export const DAYS_AHEAD = [0, 1, 7, 14, 30, 90];
export const daysLabel = (n: number) => (n === 0 ? "Today" : n === 1 ? "Today and tomorrow" : `Next ${n} days`);

export const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return isoDay(new Date(y, m - 1, d + n));
}

const dayOf = (v: unknown, end = false): string | null => {
  const span = v as { start?: string; end?: string | null } | null;
  const day = (end ? span?.end : null) || span?.start;
  return typeof day === "string" ? day.slice(0, 10) : null;
};

export interface DueGroup {
  /** "overdue" or the day itself. */
  key: string;
  label: string;
  rows: RecordRow[];
}

/**
 * Upcoming records under Overdue, Today, Tomorrow and then each day. A record that spans several days is
 * overdue once its last day has passed, and sits under today while it is running.
 */
export function groupByDue(rows: RecordRow[], propertyId: string, today: string): DueGroup[] {
  const groups = new Map<string, RecordRow[]>();
  for (const row of rows) {
    const start = dayOf(row.values[propertyId]);
    const end = dayOf(row.values[propertyId], true);
    if (!start || !end) continue;
    const key = end < today ? "overdue" : start < today ? today : start;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.keys()].sort(byDay).map((key) => ({ key, label: dayLabel(key, today), rows: groups.get(key)! }));
}

export const byDay = (a: string, b: string) => (a === "overdue" ? -1 : b === "overdue" ? 1 : a < b ? -1 : a > b ? 1 : 0);

export function dayLabel(key: string, today: string): string {
  if (key === "overdue") return "Overdue";
  if (key === today) return "Today";
  if (key === addDays(today, 1)) return "Tomorrow";
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short", ...(key.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
}

const usedBy = (f: FilterNode | null | undefined): string[] => (!f ? [] : "children" in f ? f.children.flatMap(usedBy) : [f.propertyId]);

/**
 * Whether a widget depends on a property its database no longer has. Queries skip conditions on deleted
 * properties, which would count records the widget was told to leave out.
 */
export function missingProperties(w: Widget, props: Property[]): boolean {
  const spec = w.type === "chart" ? w.chart : null;
  const needs = [...usedBy(w.filter), ...usedBy(w.goal), w.datePropertyId, w.compare?.datePropertyId, spec?.xPropertyId, spec?.groupPropertyId, spec?.aggregation === "count" ? null : spec?.yPropertyId];
  const known = new Set(props.map((p) => p.id));
  return needs.some((id) => !!id && !known.has(id));
}

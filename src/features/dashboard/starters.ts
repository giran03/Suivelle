import type { IconName } from "../../components/Icon";
import type { ChartSpec, DashboardLayout, DatabaseDetail, FilterNode, Page, Property, SharedFilter, Widget, WidgetType } from "../../types";
import { canAxis, canMeasure, defaultChartSpec } from "../charts/chartModel";
import { optionsOf } from "../database/model";
import { VIEW_META } from "../database/ViewTabs";
import { COLS } from "./layout";
import { doneRule } from "./widgetRules";

/** Dashboard layouts built from real databases: new widgets, ready-made starts and templates. No React, no I/O. */

export const newId = () => `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export { MAX_WIDGETS } from "./limits";
export const MAX_SOURCES = 8;

export type NewWidget = Omit<Widget, "x" | "y">;
/** What can be added. A number is a chart underneath. */
export type Kind = "kpi" | Exclude<WidgetType, "unsupported">;

export const SIZES: Record<Kind, [number, number]> = {
  chart: [6, 5],
  kpi: [3, 2],
  linked_view: [6, 7],
  progress: [4, 2],
  upcoming: [4, 5],
  quick_add: [4, 2],
  calendar: [4, 5],
  text: [4, 2],
  section: [12, 1],
  page: [6, 6],
  links: [4, 5],
};

export const dateProps = (props: Property[]) => props.filter((p) => p.type === "date");

/** The property a chart reads best across: a status, then a select, a checkbox, and last a date. */
export function chartAxis(props: Property[]): Property | undefined {
  for (const type of ["status", "select", "checkbox", "date"]) {
    const found = props.find((p) => p.type === type && canAxis(p));
    if (found) return found;
  }
  return undefined;
}

const barsAcross = (p: Property): ChartSpec => ({ chartType: "bar", xPropertyId: p.id, aggregation: "count", sort: "x", bucket: p.type === "date" ? "month" : null });

/** A new widget of a kind, with settings that show something straight away. */
export function makeWidget(kind: Kind, detail?: DatabaseDetail, extra: Partial<Widget> = {}): NewWidget {
  const [w, h] = SIZES[kind];
  const base: NewWidget = { id: newId(), type: kind === "kpi" ? "chart" : kind, w, h };
  const databaseId = detail?.database.id;
  const props = detail?.properties ?? [];
  const settings: Partial<Widget> = (() => {
    switch (kind) {
      case "chart": {
        const axis = chartAxis(props);
        return { databaseId, chart: axis ? barsAcross(axis) : { ...defaultChartSpec(props), chartType: "bar" as const } };
      }
      case "kpi":
        return { databaseId, chart: { chartType: "kpi", aggregation: "count", sort: "x" } };
      case "linked_view": {
        const view = detail?.views.find((v) => v.id === extra.viewId) ?? detail?.views[0];
        return { databaseId, viewId: view?.id, w: view?.type === "table" || view?.type === "board" ? 12 : w };
      }
      case "progress":
      case "quick_add":
        return { databaseId };
      case "upcoming":
        return { databaseId, days: 7, events: true, datePropertyId: dateProps(props)[0]?.id ?? null };
      case "calendar":
        return { days: 7 };
      case "text":
        return { text: "" };
      case "links":
        return { linksMode: "recent" };
      default:
        return {};
    }
  })();
  return { ...base, ...settings, ...extra };
}

export interface Offer {
  label: string;
  icon: IconName;
  make: () => NewWidget;
}

/** What a database can become on a dashboard (dropped on one, or "Add to dashboard"). */
export function widgetsForDatabase(detail: DatabaseDetail): Offer[] {
  const offer = (label: string, icon: IconName, kind: Kind, extra?: Partial<Widget>): Offer => ({ label, icon, make: () => makeWidget(kind, detail, extra) });
  const out: Offer[] = [offer("Number of records", "hash", "kpi")];
  if (chartAxis(detail.properties)) out.push(offer("Chart", "chart", "chart"));
  if (doneRule(detail.properties)) out.push(offer("Progress", "target", "progress"));
  if (dateProps(detail.properties).length) out.push(offer("Coming up", "clock", "upcoming"));
  out.push(offer("Quick add", "plus", "quick_add"));
  for (const v of detail.views) out.push(offer(`${v.name} view`, VIEW_META[v.type].icon, "linked_view", { viewId: v.id }));
  return out;
}

export function widgetsForCalendar(page: Page): Offer[] {
  return [{ label: "Calendar", icon: "calendar", make: () => makeWidget("calendar", undefined, { calendarId: page.id }) }];
}

/** Lays widgets out left to right in rows; the last one in a row takes what is left of it. */
export function flow(items: NewWidget[]): Widget[] {
  const rows: NewWidget[][] = [];
  let used = COLS;
  for (const item of items) {
    if (used + item.w > COLS) {
      rows.push([]);
      used = 0;
    }
    rows[rows.length - 1].push(item);
    used += item.w;
  }
  let y = 0;
  return rows.flatMap((row) => {
    let x = 0;
    const placed = row.map((item, i) => {
      const w = i === row.length - 1 ? COLS - x : item.w;
      const widget: Widget = { ...item, w, x, y };
      x += w;
      return widget;
    });
    y += Math.max(...row.map((item) => item.h));
    return placed;
  });
}

export type StartKind = "blank" | "database" | "today" | "project";

export const STARTS: { id: StartKind; label: string; blurb: string; icon: IconName; databases: "none" | "one" | "many" }[] = [
  { id: "blank", label: "Blank", blurb: "Add widgets yourself", icon: "dashboard", databases: "none" },
  { id: "database", label: "From a database", blurb: "Numbers, a chart, what is due and a view", icon: "table", databases: "one" },
  { id: "today", label: "Today", blurb: "Calendar, coming up, quick add, recent pages", icon: "calendar", databases: "many" },
  { id: "project", label: "Project", blurb: "Progress, what is next, a chart, a view, notes", icon: "target", databases: "one" },
];

/** Numbers, a chart, what is due, progress and the first view, leaving out what the database has no properties for. */
function fromDatabase(detail: DatabaseDetail): NewWidget[] {
  const props = detail.properties;
  const name = detail.page.title || "Untitled";
  const measure = props.find((p) => p.type !== "unique_id" && canMeasure(p));
  const axis = chartAxis(props);
  const items = [makeWidget("kpi", detail, { title: `Records in ${name}`.slice(0, 80) })];
  if (measure) items.push(makeWidget("kpi", detail, { chart: { chartType: "kpi", aggregation: "sum", yPropertyId: measure.id, sort: "x" } }));
  if (doneRule(props)) items.push(makeWidget("progress", detail));
  if (axis) items.push(makeWidget("chart", detail));
  if (dateProps(props).length) items.push(makeWidget("upcoming", detail, { w: 6, events: false }));
  if (detail.views.length) items.push(makeWidget("linked_view", detail, { w: 12 }));
  return items;
}

/** The day at a glance: the calendar, what is due across the chosen databases, a new-record field and recent pages. */
function today(details: DatabaseDetail[]): NewWidget[] {
  const dated = details.filter((d) => dateProps(d.properties).length).slice(0, MAX_SOURCES + 1);
  const items = [makeWidget("calendar", undefined, { days: 1 })];
  if (dated.length) {
    const sources = dated.slice(1).map((d) => ({ databaseId: d.database.id, datePropertyId: dateProps(d.properties)[0].id }));
    items.push(makeWidget("upcoming", dated[0], { w: 8, events: false, ...(sources.length ? { sources } : {}) }));
  }
  if (details[0]) items.push(makeWidget("quick_add", details[0], { w: 6 }));
  items.push(makeWidget("links", undefined, { w: 6 }));
  return items;
}

function project(detail: DatabaseDetail): NewWidget[] {
  const props = detail.properties;
  const status = props.find((p) => p.type === "status") ?? props.find((p) => p.type === "select");
  const items: NewWidget[] = [];
  if (doneRule(props)) items.push(makeWidget("progress", detail, { w: 12 }));
  if (dateProps(props).length) items.push(makeWidget("upcoming", detail, { w: 6, days: 14, events: false }));
  if (status) items.push(makeWidget("chart", detail, { chart: barsAcross(status) }));
  if (detail.views.length) items.push(makeWidget("linked_view", detail, { w: 12 }));
  items.push(makeWidget("text", undefined, { w: 12, h: 3, title: "Notes" }));
  return items;
}

export function startLayout(kind: StartKind, details: DatabaseDetail[]): DashboardLayout {
  const first = details[0];
  const items = kind === "today" ? today(details) : !first || kind === "blank" ? [] : kind === "database" ? fromDatabase(first) : project(first);
  return { widgets: flow(items), filters: [] };
}

// ---- templates: the same layout on other databases ----

/** Which database stands in for one the template used: `from` is unknown when it is gone, `to` null leaves it out. */
export type Targets = Record<string, { from?: DatabaseDetail; to: DatabaseDetail | null }>;

/** Every database a layout's widgets read. */
export const usedDatabases = (layout: DashboardLayout): string[] => [...new Set(layout.widgets.flatMap((w) => [...(w.databaseId ? [w.databaseId] : []), ...(w.sources ?? []).map((s) => s.databaseId)]))];

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

interface Remap {
  to: DatabaseDetail;
  property: (id: string | null | undefined) => string | null;
  /** An option of an old property, as an option of its new one. */
  option: (oldProperty: string, value: unknown) => string | null;
  filter: (f: FilterNode) => FilterNode | null;
}

function remapper(from: DatabaseDetail | undefined, to: DatabaseDetail): Remap {
  const theirs = from?.properties ?? [];
  // The same id first, then the same name and type, then the only property of that type on both sides.
  const property = (id: string | null | undefined): string | null => {
    if (!id) return null;
    if (to.properties.some((p) => p.id === id)) return id;
    const old = theirs.find((p) => p.id === id);
    if (!old) return null;
    const typed = to.properties.filter((p) => p.type === old.type);
    const named = typed.find((p) => same(p.name, old.name));
    if (named) return named.id;
    return typed.length === 1 && theirs.filter((p) => p.type === old.type).length === 1 ? typed[0].id : null;
  };
  const option = (oldProperty: string, value: unknown): string | null => {
    const next = to.properties.find((p) => p.id === property(oldProperty));
    if (!next) return null;
    const choices = optionsOf(next);
    if (choices.some((o) => o.id === value)) return value as string;
    const old = theirs.find((p) => p.id === oldProperty);
    const name = old && optionsOf(old).find((o) => o.id === value)?.name;
    return (name && choices.find((o) => same(o.name, name))?.id) || null;
  };
  const filter = (node: FilterNode): FilterNode | null => {
    if ("children" in node) {
      const children = node.children.map(filter).filter((c): c is FilterNode => c !== null);
      return children.length ? { ...node, children } : null;
    }
    const propertyId = property(node.propertyId);
    if (!propertyId) return null;
    const next = to.properties.find((p) => p.id === propertyId)!;
    if (node.value == null) return { ...node, propertyId };
    if (next.type === "select" || next.type === "status" || next.type === "multi_select") {
      const values = (Array.isArray(node.value) ? node.value : [node.value]).map((v) => option(node.propertyId, v)).filter((v) => v !== null);
      if (!values.length) return null;
      return { ...node, propertyId, value: Array.isArray(node.value) ? values : values[0] };
    }
    // Linked records only mean something while both sides point at the same database.
    if (next.type === "relation" && from?.database.id !== to.database.id) {
      const old = theirs.find((p) => p.id === node.propertyId);
      if (!old || old.config.targetDatabaseId !== next.config.targetDatabaseId) return null;
    }
    return { ...node, propertyId };
  };
  return { to, property, option, filter };
}

const size = (f: FilterNode | null | undefined): number => (!f ? 0 : "children" in f ? f.children.reduce((n, c) => n + size(c), 0) : 1);

function remapWidget(w: Widget, m: Remap): { widget: Widget | null; lost: boolean } {
  let lost = false;
  const keep = (id: string | null | undefined) => {
    const next = m.property(id);
    if (id && !next) lost = true;
    return next;
  };
  const next: Widget = { ...w, databaseId: m.to.database.id };
  if (w.filter) {
    next.filter = m.filter(w.filter);
    if (size(next.filter) < size(w.filter)) lost = true;
  }
  // Part of a goal would count the wrong records, so it is kept whole or not at all.
  if (w.goal) {
    const goal = m.filter(w.goal);
    next.goal = size(goal) === size(w.goal) ? goal : null;
    if (!next.goal) lost = true;
  }
  if (w.datePropertyId) next.datePropertyId = keep(w.datePropertyId);
  if (w.propertyIds) next.propertyIds = w.propertyIds.map(keep).filter((id): id is string => !!id);
  if (w.compare) {
    const date = keep(w.compare.datePropertyId);
    next.compare = date ? { ...w.compare, datePropertyId: date } : null;
  }
  if (w.chart) {
    const chart: ChartSpec = { ...w.chart, xPropertyId: keep(w.chart.xPropertyId), yPropertyId: keep(w.chart.yPropertyId), groupPropertyId: keep(w.chart.groupPropertyId) };
    if (w.chart.yPropertyId && !chart.yPropertyId) chart.aggregation = "count";
    next.chart = chart;
  }
  if (w.type === "linked_view") {
    const views = m.to.views;
    const old = views.find((v) => v.id === w.viewId);
    const view = old ?? views[0];
    if (!view) return { widget: null, lost: true };
    next.viewId = view.id;
  }
  return { widget: next, lost };
}

function remapShared(f: SharedFilter, maps: Map<string, Remap>): SharedFilter {
  if (!f.bindings) return f;
  const bindings: NonNullable<SharedFilter["bindings"]> = {};
  for (const [id, b] of Object.entries(f.bindings)) {
    const m = maps.get(id);
    if (!m) continue;
    const propertyId = m.property(b.propertyId);
    // Without its property the binding goes, and the filter matches by name again.
    if (b.propertyId && !propertyId) continue;
    const optionIds = b.propertyId ? (b.optionIds ?? []).map((o) => m.option(b.propertyId!, o)).filter((o): o is string => !!o) : [];
    bindings[m.to.database.id] = { ...(propertyId ? { propertyId } : {}), ...(optionIds.length ? { optionIds } : {}), ...(b.off ? { off: true } : {}) };
  }
  return { ...f, bindings };
}

/**
 * A template's layout on the chosen databases, with new widget ids. `removed` counts widgets left out, `changed`
 * the ones that lost a setting because their database has no property for it.
 */
export function remapLayout(layout: DashboardLayout, targets: Targets): { layout: DashboardLayout; removed: number; changed: number } {
  const maps = new Map<string, Remap>();
  for (const [id, t] of Object.entries(targets)) if (t.to) maps.set(id, remapper(t.from, t.to));
  let removed = 0;
  let changed = 0;
  const widgets: Widget[] = [];
  for (const original of layout.widgets) {
    let w: Widget = { ...original, id: newId() };
    if (w.type === "unsupported" || (!w.databaseId && !w.sources?.length)) {
      widgets.push(w);
      continue;
    }
    // The other databases of a list, each by its own mapping; one that takes the place of a missing first moves up.
    let lost = false;
    const sources = (w.sources ?? []).flatMap((s) => {
      const m = maps.get(s.databaseId);
      if (!m) return [];
      const datePropertyId = m.property(s.datePropertyId);
      if (s.datePropertyId && !datePropertyId) lost = true;
      return [{ databaseId: m.to.database.id, ...(datePropertyId ? { datePropertyId } : {}) }];
    });
    if (sources.length < (w.sources?.length ?? 0)) lost = true;
    let primary = w.databaseId ? maps.get(w.databaseId) : undefined;
    if (!primary) {
      const promoted = sources.shift();
      if (!promoted) {
        removed++;
        continue;
      }
      primary = remapper(undefined, [...maps.values()].find((m) => m.to.database.id === promoted.databaseId)!.to);
      w = { ...w, filter: null, propertyIds: [], datePropertyId: promoted.datePropertyId ?? null };
      lost = true;
    }
    const result = remapWidget(w, primary);
    if (!result.widget) {
      removed++;
      continue;
    }
    if (w.sources) {
      const seen = new Set([result.widget.databaseId]);
      result.widget.sources = sources.filter((s) => !seen.has(s.databaseId) && !!seen.add(s.databaseId));
    }
    if (lost || result.lost) changed++;
    widgets.push(result.widget);
  }
  return { layout: { ...layout, widgets, filters: layout.filters.map((f) => remapShared(f, maps)) }, removed, changed };
}

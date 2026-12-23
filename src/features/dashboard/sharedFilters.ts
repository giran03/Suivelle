import { usePreferences, type WeekStartPreference } from "../../stores/preferences";
import type { DatabaseDetail, DateBucket, DatePreset, FilterBinding, FilterNode, Property, SharedFilter, SharedFilterType, Widget } from "../../types";
import { optionsOf } from "../database/model";
import { addDays, isoDay } from "./widgetRules";

export const DAY_PRESETS: { value: number; label: string }[] = [
  { value: 7, label: "Last 7 days" },
  { value: 30, label: "Last 30 days" },
  { value: 90, label: "Last 90 days" },
  { value: -7, label: "Next 7 days" },
  { value: -30, label: "Next 30 days" },
];

export const DATE_PRESETS: { value: DatePreset; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "this_week", label: "This week" },
  { value: "this_month", label: "This month" },
  { value: "this_quarter", label: "This quarter" },
  { value: "this_year", label: "This year" },
];

/** Values in one filter. Each is a condition of its own and the query has a node budget. */
export const MAX_VALUES = 20;

const TEXT_TYPES = ["title", "text", "url", "email", "phone"];
const DATE_TYPES = ["date", "created_time", "updated_time"];

/** Which kind of dashboard filter a property can have, if any. */
export function filterTypeFor(p: Property): SharedFilterType | null {
  if (p.type === "select" || p.type === "status" || p.type === "multi_select") return "option";
  if (p.type === "checkbox") return "checkbox";
  if (p.type === "relation") return p.config.targetDatabaseId ? "relation" : null;
  if (TEXT_TYPES.includes(p.type)) return "text";
  if (DATE_TYPES.includes(p.type)) return "date_days";
  return null;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// ---- values ---------------------------------------------------------------------------------------

export interface RelationValue {
  id: string;
  title: string;
  /** The database the record is in, so another database's relation is never matched against it. */
  databaseId?: string;
}

export const namesOf = (f: SharedFilter): string[] => (Array.isArray(f.value) ? f.value : [f.value]).filter((v): v is string => typeof v === "string" && v !== "");
export const recordsOf = (f: SharedFilter): RelationValue[] => (Array.isArray(f.value) ? (f.value as RelationValue[]).filter((r) => typeof r?.id === "string") : []);

export type DateValue = number | { preset: DatePreset } | { from?: string; to?: string };
export type DateWindow = { start?: string; end?: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayIn = (v: unknown): v is string => typeof v === "string" && DAY.test(v);
const FIRST_DAY: Record<WeekStartPreference, number> = { sunday: 0, monday: 1, saturday: 6 };

function presetWindow(preset: DatePreset, today: string): DateWindow {
  const [y, m, d] = today.split("-").map(Number);
  const months = (from: number, count: number) => ({ start: isoDay(new Date(y, from, 1)), end: isoDay(new Date(y, from + count, 0)) });
  switch (preset) {
    case "today":
      return { start: today, end: today };
    case "this_week": {
      const start = addDays(today, -((new Date(y, m - 1, d).getDay() - FIRST_DAY[usePreferences.getState().weekStart] + 7) % 7));
      return { start, end: addDays(start, 6) };
    }
    case "this_month":
      return months(m - 1, 1);
    case "this_quarter":
      return months(Math.floor((m - 1) / 3) * 3, 3);
    case "this_year":
      return months(0, 12);
    default:
      return {};
  }
}

/** The days a date filter covers, seen from `today` ("YYYY-MM-DD"). Empty for anything it cannot read. */
export function dateWindow(f: SharedFilter, today: string): DateWindow {
  if (f.type !== "date_days") return {};
  if (typeof f.value === "number") {
    const n = f.value;
    if (!Number.isFinite(n) || n === 0) return {};
    return n > 0 ? { start: addDays(today, -n), end: today } : { start: today, end: addDays(today, -n) };
  }
  const v = f.value as { preset?: DatePreset; from?: unknown; to?: unknown } | null;
  if (v?.preset) return presetWindow(v.preset, today);
  return { ...(dayIn(v?.from) ? { start: v.from } : {}), ...(dayIn(v?.to) ? { end: v.to } : {}) };
}

/** The days calendar events are limited to: every date filter at once, or null without one. */
export function calendarWindow(filters: SharedFilter[], today: string): DateWindow | null {
  let out: DateWindow | null = null;
  for (const f of filters) {
    const { start, end } = dateWindow(f, today);
    if (!start && !end) continue;
    out ??= {};
    if (start && (!out.start || start > out.start)) out.start = start;
    if (end && (!out.end || end < out.end)) out.end = end;
  }
  return out;
}

// ---- resolving a filter against one database ------------------------------------------------------

function fits(f: SharedFilter, p: Property): boolean {
  if (filterTypeFor(p) !== f.type) return false;
  if (f.type !== "relation") return true;
  return recordsOf(f).every((r) => !r.databaseId || r.databaseId === p.config.targetDatabaseId);
}

/** The properties of a database that a filter could be pointed at, whatever they are called. */
export const compatibleProperties = (f: SharedFilter, props: Property[]) => props.filter((p) => fits(f, p));

/** The option id in this database for each of the filter's names; "" where there is none. */
function optionIdsFor(f: SharedFilter, binding: FilterBinding | undefined, p: Property): string[] {
  const names = namesOf(f);
  const options = optionsOf(p);
  // Saved ids line up with the names, and survive a rename that the name would not.
  const saved = binding?.propertyId === p.id && binding.optionIds?.length === names.length ? binding.optionIds : [];
  return names.map((name, i) => (options.some((o) => o.id === saved[i]) ? saved[i] : (options.find((o) => same(o.name, name))?.id ?? "")));
}

export interface Resolved {
  /** "off": nothing to filter by here, on purpose or because it is empty. "missing": the database cannot take it. */
  state: "applies" | "off" | "missing";
  /** The property used. Also set when "missing" because none of the options exist. */
  property?: Property;
  node: FilterNode | null;
}

const anyOf = (leaves: FilterNode[]): FilterNode => (leaves.length === 1 ? leaves[0] : { op: "or", children: leaves });

function nodeFor(f: SharedFilter, p: Property, binding: FilterBinding | undefined): FilterNode | null {
  const propertyId = p.id;
  switch (f.type) {
    case "option": {
      const operator = p.type === "multi_select" ? "contains" : "=";
      const ids = optionIdsFor(f, binding, p).filter(Boolean);
      return ids.length ? anyOf(ids.map((value) => ({ propertyId, operator, value }))) : null;
    }
    case "relation":
      return anyOf(recordsOf(f).map((r) => ({ propertyId, operator: "contains", value: r.id })));
    case "checkbox":
      return { propertyId, operator: "=", value: f.value === true };
    case "text":
      return { propertyId, operator: "contains", value: String(f.value).trim() };
    case "date_days": {
      // Day counts stay relative for the query. The rest become dates now, so "this week" is right tomorrow.
      if (typeof f.value === "number")
        return { propertyId, operator: "between", value: f.value > 0 ? [{ relativeDays: -f.value }, { relativeDays: 0 }] : [{ relativeDays: 0 }, { relativeDays: -f.value }] };
      const { start, end } = dateWindow(f, isoDay(new Date()));
      if (start && end) return { propertyId, operator: "between", value: [start, end] };
      // "after" and "before" leave out the day itself.
      return start ? { propertyId, operator: "after", value: addDays(start, -1) } : { propertyId, operator: "before", value: addDays(end!, 1) };
    }
    default:
      return null;
  }
}

function empty(f: SharedFilter): boolean {
  switch (f.type) {
    case "option":
      return namesOf(f).length === 0;
    case "relation":
      return recordsOf(f).length === 0;
    case "text":
      return !String(f.value ?? "").trim();
    case "date_days": {
      const { start, end } = dateWindow(f, "2000-01-01");
      return !start && !end;
    }
    default:
      return f.type === "unsupported";
  }
}

/** How one filter lands on one database. Saved ids win; names are only the fallback. */
export function resolve(f: SharedFilter, databaseId: string, props: Property[]): Resolved {
  const binding = f.bindings?.[databaseId];
  if (binding?.off || empty(f)) return { state: "off", node: null };
  const property = props.find((p) => p.id === binding?.propertyId && fits(f, p)) ?? props.find((p) => same(p.name, f.propertyName) && fits(f, p));
  if (!property) return { state: "missing", node: null };
  const node = nodeFor(f, property, binding);
  return { state: node ? "applies" : "missing", property, node };
}

/** All of the dashboard's filters that apply to a database, combined. */
export function filterFor(filters: SharedFilter[], props: Property[], databaseId: string = props[0]?.databaseId ?? ""): FilterNode | null {
  const leaves = filters.map((f) => resolve(f, databaseId, props).node).filter((x): x is FilterNode => x !== null);
  if (leaves.length === 0) return null;
  return leaves.length === 1 ? leaves[0] : { op: "and", children: leaves };
}

// ---- names, bindings ------------------------------------------------------------------------------

const boundProperty = (f: SharedFilter, d: DatabaseDetail) => d.properties.find((p) => p.id === f.bindings?.[d.database.id]?.propertyId);

/** The filter's property name as it is now: the saved one while any database still has it, else the renamed one. */
export function currentName(f: SharedFilter, details: DatabaseDetail[]): string {
  if (details.some((d) => d.properties.some((p) => same(p.name, f.propertyName)))) return f.propertyName;
  return details.map((d) => boundProperty(f, d)?.name).find(Boolean) ?? f.propertyName;
}

/** Option names as they are called now, followed by id. */
export function currentOptions(f: SharedFilter, details: DatabaseDetail[]): string[] {
  const names = namesOf(f);
  return names.map((name, i) => {
    for (const d of details) {
      const ids = f.bindings?.[d.database.id]?.optionIds;
      const p = boundProperty(f, d);
      if (!p || ids?.length !== names.length) continue;
      const option = optionsOf(p).find((o) => o.id === ids[i]);
      if (option) return option.name;
    }
    return name;
  });
}

/** A filter with new values, keeping the saved option ids of the values that stay. */
export function withValue(f: SharedFilter, value: unknown, details: DatabaseDetail[]): SharedFilter {
  const next = { ...f, value };
  if (f.type !== "option" || !f.bindings) return next;
  const before = currentOptions(f, details);
  const after = namesOf(next);
  const bindings = Object.fromEntries(
    Object.entries(f.bindings).map(([db, b]) => [db, b.optionIds?.length === before.length ? { ...b, optionIds: after.map((n) => b.optionIds![before.indexOf(n)] ?? "") } : { ...b, optionIds: [] }]),
  );
  return { ...next, bindings };
}

/**
 * Saves which property and options the filter means in each database, so renaming them does not break it.
 * Choices made by hand (another property, or "off") stay. Also brings old names up to date.
 */
export function bind(f: SharedFilter, details: DatabaseDetail[]): SharedFilter {
  if (f.type === "unsupported" || details.length === 0) return f;
  const bindings: Record<string, FilterBinding> = { ...f.bindings };
  for (const d of details) {
    const db = d.database.id;
    const old = f.bindings?.[db];
    if (old?.off) continue;
    const { property } = resolve(f, db, d.properties);
    if (property) bindings[db] = { propertyId: property.id, ...(f.type === "option" ? { optionIds: optionIdsFor(f, old, property) } : {}) };
    else delete bindings[db];
  }
  const value = f.type === "option" && namesOf(f).length ? (Array.isArray(f.value) ? currentOptions(f, details) : currentOptions(f, details)[0]) : f.value;
  const next: SharedFilter = { ...f, propertyName: currentName(f, details), value, ...(Object.keys(bindings).length ? { bindings } : {}) };
  if (!Object.keys(bindings).length) delete next.bindings;
  return JSON.stringify(next) === JSON.stringify(f) ? f : next;
}

export const bindAll = (filters: SharedFilter[], details: DatabaseDetail[]) => filters.map((f) => bind(f, details));

// ---- words ----------------------------------------------------------------------------------------

const orList = (items: string[]) => (items.length > 3 ? `any of ${items.length}` : items.length > 1 ? `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}` : (items[0] ?? "nothing"));

const shortDay = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};

function dateWords(f: SharedFilter): string {
  if (typeof f.value === "number") return DAY_PRESETS.find((d) => d.value === f.value)?.label.toLowerCase() ?? `${f.value > 0 ? "last" : "next"} ${Math.abs(f.value)} days`;
  const preset = (f.value as { preset?: DatePreset } | null)?.preset;
  if (preset) return DATE_PRESETS.find((d) => d.value === preset)?.label.toLowerCase() ?? preset;
  const { start, end } = dateWindow(f, "");
  if (start && end) return `${shortDay(start)} – ${shortDay(end)}`;
  return start ? `from ${shortDay(start)}` : end ? `until ${shortDay(end)}` : "any time";
}

export function describe(f: SharedFilter, details: DatabaseDetail[] = []): string {
  const name = currentName(f, details);
  switch (f.type) {
    case "option":
      return `${name} is ${orList(currentOptions(f, details))}`;
    case "relation":
      return `${name} is ${orList(recordsOf(f).map((r) => r.title || "Untitled"))}`;
    case "checkbox":
      return `${name} is ${f.value === true ? "checked" : "unchecked"}`;
    case "text":
      return `${name} contains “${String(f.value)}”`;
    case "date_days":
      return `${name}: ${dateWords(f)}`;
    default:
      return `${name}: a filter this version cannot read`;
  }
}

// ---- which widgets a filter reaches ---------------------------------------------------------------

export interface Coverage {
  applies: Widget[];
  skipped: { widget: Widget; why: string }[];
}

const READS_DATA: Widget["type"][] = ["chart", "progress", "upcoming", "linked_view", "calendar"];

/** True or why not; null when it cannot be told yet (no database chosen, or not loaded). */
function reach(f: SharedFilter, w: Widget, details: DatabaseDetail[]): true | string | null {
  if (w.ignoreFilters) return "It leaves out dashboard filters";
  const dated = f.type === "date_days";
  if (w.type === "calendar") return dated || "Calendar events follow date filters only";
  if (dated && w.type === "upcoming" && w.events) return true;
  let why: string | null = null;
  for (const id of [w.databaseId, ...(w.type === "upcoming" ? (w.sources ?? []).map((s) => s.databaseId) : [])]) {
    const d = details.find((x) => x.database.id === id);
    if (!d) continue;
    const r = resolve(f, d.database.id, d.properties);
    if (r.state === "applies") return true;
    const title = d.page.title || "Untitled";
    why ??= r.state === "off" ? `${title} is set to not filter` : r.property ? `${title} has none of these options` : `${title} has no matching property`;
  }
  return why;
}

export function coverage(f: SharedFilter, widgets: Widget[], details: DatabaseDetail[]): Coverage {
  const out: Coverage = { applies: [], skipped: [] };
  for (const widget of widgets) {
    if (!READS_DATA.includes(widget.type)) continue;
    const r = reach(f, widget, details);
    if (r === true) out.applies.push(widget);
    else if (r) out.skipped.push({ widget, why: r });
  }
  return out;
}

// ---- new records and clicked points ---------------------------------------------------------------

export interface Prefill {
  property: Property;
  /** As a record's value: an option id, [option id], a boolean, or [record id] for a relation. */
  value: unknown;
  label: string;
}

/** Values a new record should start with so that it stays in view: from filters that name exactly one. */
export function prefill(filters: SharedFilter[], detail: DatabaseDetail): Prefill[] {
  const found = new Map<string, Prefill | null>();
  for (const f of filters) {
    const { state, property } = resolve(f, detail.database.id, detail.properties);
    if (state !== "applies" || !property) continue;
    let value: unknown;
    let word: string;
    if (f.type === "option" && namesOf(f).length === 1) {
      const id = optionIdsFor(f, f.bindings?.[detail.database.id], property)[0];
      value = property.type === "multi_select" ? [id] : id;
      word = optionsOf(property).find((o) => o.id === id)!.name;
    } else if (f.type === "checkbox") {
      value = f.value === true;
      word = value ? "checked" : "unchecked";
    } else if (f.type === "relation" && recordsOf(f).length === 1) {
      const record = recordsOf(f)[0];
      value = [record.id];
      word = record.title || "Untitled";
    } else continue;
    const known = found.get(property.id);
    // Two filters that disagree on one property name no single value.
    if (known === undefined) found.set(property.id, { property, value, label: `${property.name} is ${word}` });
    else if (known && JSON.stringify(known.value) !== JSON.stringify(value)) found.set(property.id, null);
  }
  return [...found.values()].filter((x): x is Prefill => x !== null);
}

/** The days in a date bucket key. Weeks are SQLite's %W: they start on Monday, and week 00 is before the first one. */
function bucketDays(key: string, bucket: DateBucket): { from: string; to: string } | null {
  const [, y, rest] = /^(\d{4})(.*)$/.exec(key) ?? [];
  if (!y) return null;
  const year = Number(y);
  if (bucket === "day") return DAY.test(key) ? { from: key, to: key } : null;
  if (bucket === "month") {
    const m = /^-(\d{2})$/.exec(rest);
    return m ? { from: `${key}-01`, to: isoDay(new Date(year, Number(m[1]), 0)) } : null;
  }
  if (bucket === "year") return rest ? null : { from: `${key}-01-01`, to: `${key}-12-31` };
  const w = /^-W(\d{2})$/.exec(rest);
  if (!w) return null;
  const jan1 = `${y}-01-01`;
  const monday = addDays(jan1, (8 - new Date(year, 0, 1).getDay()) % 7);
  const from = addDays(monday, (Number(w[1]) - 1) * 7);
  const to = addDays(from, 6);
  return { from: from < jan1 ? jan1 : from, to: to > `${y}-12-31` ? `${y}-12-31` : to };
}

export const newFilterId = () => `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** A clicked chart point as a dashboard filter, or null when a filter cannot say it. */
export function filterFromPoint(property: Property, pointKey: string, label: string, bucket?: DateBucket | null): SharedFilter | null {
  const type = filterTypeFor(property);
  if (!type || pointKey === "__empty") return null;
  const binding: FilterBinding = { propertyId: property.id };
  let value: unknown;
  if (type === "option") {
    const option = optionsOf(property).find((o) => o.id === pointKey);
    if (!option) return null;
    value = [option.name];
    binding.optionIds = [option.id];
  } else if (type === "checkbox") {
    if (pointKey !== "true" && pointKey !== "false") return null;
    value = pointKey === "true";
  } else if (type === "relation") {
    value = [{ id: pointKey, title: label, databaseId: property.config.targetDatabaseId }];
  } else if (type === "date_days") {
    value = bucketDays(pointKey, bucket ?? "month");
    if (!value) return null;
  } else return null;
  return { id: newFilterId(), propertyName: property.name, type, value, bindings: { [property.databaseId]: binding } };
}

// ---- choosing what to filter ----------------------------------------------------------------------

export interface FilterChoice {
  name: string;
  type: SharedFilterType;
  /** Option names found under this property name in any of the databases. */
  options: string[];
  /** Relation: the database the records are picked from. */
  target?: string;
}

/** The properties a dashboard filter can be made on: every name found in the dashboard's databases. */
export function choicesFrom(databases: Property[][]): FilterChoice[] {
  const byName = new Map<string, FilterChoice>();
  for (const props of databases) {
    for (const p of props) {
      const type = filterTypeFor(p);
      if (!type) continue;
      const key = p.name.trim().toLowerCase();
      const known = byName.get(key);
      if (known && (known.type !== type || (type === "relation" && known.target !== p.config.targetDatabaseId))) continue;
      const entry = known ?? { name: p.name, type, options: [], target: p.config.targetDatabaseId };
      for (const o of optionsOf(p)) if (!entry.options.some((x) => same(x, o.name))) entry.options.push(o.name);
      byName.set(key, entry);
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function defaultValue(c: FilterChoice): unknown {
  switch (c.type) {
    case "option":
      return c.options.slice(0, 1);
    case "relation":
      return [];
    case "checkbox":
      return true;
    case "text":
      return "";
    default:
      return 30;
  }
}

/** Whether a filter has something to filter by. */
export const hasValue = (f: SharedFilter) => !empty(f);

import type { Block, DbView, Page, Property, RecordRow, TemplatePreview, Widget } from "../../types";
import { optionById } from "../database/model";

/** What a preview shows, worked out from a built starter. No React, no I/O. */

type Database = TemplatePreview["databases"][number];

export const databaseOf = (p: TemplatePreview, id: string | null | undefined) => p.databases.find((d) => d.detail.database.id === id);

/** A view's records, in its order and under its groups' names. */
export function groupsOf(db: Database, view: DbView): { key: string; name: string; tone: string | null; rows: RecordRow[] }[] {
  const byId = new Map(db.rows.map((r) => [r.id, r]));
  const prop = db.detail.properties.find((p) => p.id === view.config.group?.propertyId);
  return (db.views[view.id] ?? []).map(([key, ids]) => {
    const option = prop && optionById(prop, key);
    return { key, name: option?.name ?? (key ? "No value" : ""), tone: option?.color ?? null, rows: ids.flatMap((id) => byId.get(id) ?? []) };
  });
}

/** The properties a view shows beside the title, in order. */
export const shownProps = (db: Database, view: DbView): Property[] =>
  view.config.columns.filter((c) => !c.hidden).flatMap((c) => db.detail.properties.find((p) => p.id === c.propertyId && p.type !== "title") ?? []);

/** Views a preview can draw from their records alone, and the names of the rest. */
export function splitViews(db: Database): { drawn: DbView[]; rest: DbView[] } {
  const drawn = db.detail.views.filter((v) => db.views[v.id]);
  return { drawn, rest: db.detail.views.filter((v) => !db.views[v.id]) };
}

const dayNumber = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};
export const daysFrom = (today: string, iso: string) => dayNumber(iso) - dayNumber(today);

/** "Today", "Tomorrow", "Fri 3 Jan" or "2 days ago". */
export function dayLabel(today: string, iso: string): string {
  const n = daysFrom(today, iso);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n === -1) return "Yesterday";
  if (n < 0 && n > -7) return `${-n} days ago`;
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

const startOf = (row: RecordRow, propertyId: string): string | null => (row.values[propertyId] as { start?: string } | undefined)?.start ?? null;

/** Records by a date, earliest first; the ones without a date are left out. */
export const byDate = (rows: RecordRow[], propertyId: string) =>
  rows
    .flatMap((row) => {
      const date = startOf(row, propertyId);
      return date ? [{ row, date }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date));

const isDone = (props: Property[], row: RecordRow) =>
  props.some((p) => p.type === "status" && optionById(p, row.values[p.id])?.group === "done");

/** What a "Coming up" widget lists: late, then the next days, without what is finished. */
export function upcomingRows(p: TemplatePreview, w: Widget) {
  const db = databaseOf(p, w.databaseId);
  const dateId = w.datePropertyId ?? db?.detail.properties.find((x) => x.type === "date")?.id;
  if (!db || !dateId) return [];
  return byDate(db.rows, dateId).filter(({ row, date }) => daysFrom(p.today, date) <= (w.days ?? 7) && !isDone(db.detail.properties, row));
}

export function eventsWithin(p: TemplatePreview, days: number) {
  const titles = new Map((p.calendar?.events as { pageId: string; title: string }[] | undefined)?.map((e) => [e.pageId, e.title]));
  return (p.calendar?.occurrences ?? [])
    .filter((o) => daysFrom(p.today, o.start) <= days)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map((o) => ({ id: o.id, date: o.start, title: titles.get(o.pageId) ?? "Untitled", time: o.allDay ? "All day" : `${o.start.slice(11, 16)}–${o.end.slice(11, 16)}` }));
}

/** Every page a starter makes, so links to them can show their names. */
export const pagesOf = (p: TemplatePreview): Page[] => [...p.databases.map((d) => d.detail.page), ...(p.dashboard ? [p.dashboard.page] : []), ...(p.calendar ? [p.calendar.page] : [])];

export interface PreviewBlock {
  id: string;
  type: string;
  text: string;
  checked: boolean;
  tone: string;
  /** A numbered step's place in its list. */
  number: number;
}

/** Blocks as lines of text. What cannot be shown as text, such as the dashboard itself, is left out along with its heading. */
export function readBlocks(blocks: Block[], pages: Page[]): PreviewBlock[] {
  const titles = new Map(pages.map((p) => [p.id, p.title]));
  const out: PreviewBlock[] = [];
  for (const b of blocks) {
    if (b.type === "dashboard" || b.type === "database_view") {
      if (out[out.length - 1]?.type.startsWith("heading")) out.pop();
      continue;
    }
    const data = JSON.parse(b.dataJson) as { content?: { type: string; text?: string; attrs?: { pageId?: string } }[]; checked?: boolean; tone?: string };
    const text = (data.content ?? []).map((n) => (n.type === "pageMention" ? (titles.get(n.attrs?.pageId ?? "") ?? "") : (n.text ?? ""))).join("");
    const before = out[out.length - 1];
    out.push({ id: b.id, type: b.type, text, checked: !!data.checked, tone: data.tone ?? "note", number: b.type === "numbered_list" ? (before?.type === "numbered_list" ? before.number + 1 : 1) : 0 });
  }
  return out;
}

/** The first example record with something written in it, to show that records are pages. */
export function writtenRecord(p: TemplatePreview, db: Database) {
  const row = db.rows.find((r) => p.recordBlocks[r.pageId]);
  return row ? { row, blocks: readBlocks(p.recordBlocks[row.pageId], []) } : null;
}

export type { Database };

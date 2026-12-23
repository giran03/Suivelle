import type { Widget, WidgetType } from "../../types";

/** A dashboard is a twelve-column grid; a row is a fixed height. Sizes are in grid cells. */
export const COLS = 12;
export const MIN_W = 2;
export const MIN_H = 1;
export const MAX_H = 40;
export const MAX_Y = 400;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function clampRect(r: Rect): Rect {
  const w = Math.min(COLS, Math.max(MIN_W, Math.round(r.w)));
  const h = Math.min(MAX_H, Math.max(MIN_H, Math.round(r.h)));
  return { w, h, x: Math.min(COLS - w, Math.max(0, Math.round(r.x))), y: Math.min(MAX_Y, Math.max(0, Math.round(r.y))) };
}

/** The smallest size each kind of widget stays readable at. */
const MINIMUM: Record<WidgetType, [number, number]> = {
  text: [2, 1],
  chart: [3, 3],
  linked_view: [4, 4],
  progress: [2, 2],
  upcoming: [3, 3],
  quick_add: [3, 2],
  calendar: [3, 3],
  section: [COLS, 1],
  page: [4, 4],
  links: [2, 2],
  unsupported: [MIN_W, MIN_H],
};

/** A widget's smallest size. One that is already smaller may stay that way until it grows. */
export function minimumOf(w: Widget): [number, number] {
  const [mw, mh] = w.type === "chart" && w.chart?.chartType === "kpi" ? [2, 2] : MINIMUM[w.type];
  return [Math.min(mw, w.w), Math.min(mh, w.h)];
}

/** Whether anything reads better with `a` first: top to bottom, then left to right. */
export const reading = (a: Rect, b: Rect) => a.y - b.y || a.x - b.x;

/** A section and the widgets below it, up to the next one. The first group has no section. */
export interface Group {
  section: Widget | null;
  items: Widget[];
}

export function groupsOf(widgets: Widget[]): Group[] {
  const groups: Group[] = [{ section: null, items: [] }];
  for (const w of [...widgets].sort(reading)) {
    if (w.type === "section") groups.push({ section: w, items: [] });
    else groups[groups.length - 1].items.push(w);
  }
  return groups;
}

/** Stacks groups in this order, each settled within itself, and returns the widgets in the order of `like`. */
function stack(groups: Group[], like: Widget[], pinned?: string): Widget[] {
  const out = new Map<string, Widget>();
  let top = 0;
  for (const { section, items } of groups) {
    const from = section ? section.y + 1 : 0;
    if (section) out.set(section.id, { ...section, x: 0, y: top++, w: COLS, h: 1 });
    const settled = settleGroup(
      items.map((w) => ({ ...w, y: Math.max(0, w.y - from) })),
      pinned,
    );
    for (const w of settled) out.set(w.id, { ...w, y: w.y + top });
    top += rowsOf(settled);
  }
  return like.map((w) => {
    const next = out.get(w.id) ?? w;
    return next.x === w.x && next.y === w.y && next.w === w.w && next.h === w.h ? w : next;
  });
}

function settleGroup(widgets: Widget[], pinned?: string): Widget[] {
  const pin = widgets.find((w) => w.id === pinned);
  const placed: Widget[] = pin ? [pin] : [];
  for (const w of widgets.filter((x) => x !== pin).sort(reading)) {
    let y = 0;
    for (;;) {
      const hits = placed.filter((p) => overlaps({ ...w, y }, p));
      if (hits.length === 0) break;
      y = Math.max(...hits.map((p) => p.y + p.h));
    }
    placed.push({ ...w, y });
  }
  return placed;
}

/**
 * Lets every widget settle as high as it can without overlapping another or leaving its section, the pinned
 * one staying where it is. Widgets keep their order in the list; only their positions change.
 */
export const settle = (widgets: Widget[], pinned?: string): Widget[] => stack(groupsOf(widgets), widgets, pinned);

/** Moves a section. One with widgets takes them along; an empty one takes over the widgets below it. */
function moveSection(widgets: Widget[], section: Widget, y: number): Widget[] {
  const groups = groupsOf(widgets);
  const mine = groups.find((g) => g.section?.id === section.id)!;
  if (mine.items.length === 0) {
    const to = widgets.map((w) => (w.id === section.id ? { ...w, y } : w.y >= y ? { ...w, y: w.y + 1 } : w));
    return stack(groupsOf(to), widgets);
  }
  const others = groups.filter((g) => g !== mine);
  // The widgets above every section stay first: they have no title to be moved by.
  const before = others.filter((g, i) => {
    if (i === 0) return true;
    const rows = 1 + rowsOf(g.items.map((w) => ({ ...w, y: w.y - g.section!.y - 1 })));
    return g.section!.y + rows / 2 < y;
  });
  return stack([...before, mine, ...others.filter((g) => !before.includes(g))], widgets);
}

/** The next place up or down for a section with widgets, for moving it by keyboard. */
export function sectionStep(widgets: Widget[], id: string, way: -1 | 1): number {
  const groups = groupsOf(widgets);
  const i = groups.findIndex((g) => g.section?.id === id);
  if (i < 0) return 0;
  if (groups[i].items.length === 0) return Math.max(0, groups[i].section!.y + way);
  const next = groups[i + way];
  if (!next?.section) return groups[i].section!.y;
  return way < 0 ? next.section.y : next.section.y + 1 + Math.max(0, ...next.items.map((w) => w.y + w.h - next.section!.y));
}

/** Moves or resizes one widget; the others make room, and gaps this leaves close. */
export function place(widgets: Widget[], id: string, to: Rect): Widget[] {
  const w = widgets.find((x) => x.id === id);
  if (!w) return widgets;
  const r = clampRect(to);
  if (w.type === "section") return moveSection(widgets, w, r.y);
  const moved = widgets.map((x) => (x.id === id ? { ...x, ...r } : x));
  return settle(settle(moved, id));
}

/** Drops a dragged widget. On top of one of the same size, the two trade places. */
export function drop(widgets: Widget[], id: string, to: Rect): Widget[] {
  const w = widgets.find((x) => x.id === id);
  if (!w || w.type === "section") return place(widgets, id, to);
  const r = clampRect(to);
  const covered = (o: Rect) => Math.max(0, Math.min(r.x + r.w, o.x + o.w) - Math.max(r.x, o.x)) * Math.max(0, Math.min(r.y + r.h, o.y + o.h) - Math.max(r.y, o.y));
  const other = widgets.find((o) => o.id !== id && o.w === w.w && o.h === w.h && covered(o) * 2 > o.w * o.h);
  if (!other) return place(widgets, id, to);
  return settle(widgets.map((x) => (x.id === id ? { ...x, x: other.x, y: other.y } : x.id === other.id ? { ...x, x: w.x, y: w.y } : x)));
}

/** The first gap that fits a widget of this size, or the space below everything. */
export function slotFor(widgets: Widget[], w: number, h: number, from = 0): Rect {
  const size = clampRect({ x: 0, y: 0, w, h });
  for (let y = from; y < rowsOf(widgets); y++) {
    for (let x = 0; x + size.w <= COLS; x++) {
      const r = { ...size, x, y };
      if (!widgets.some((o) => overlaps(r, o))) return r;
    }
  }
  return { ...size, y: rowsOf(widgets) };
}

/** Puts a copy beside its original when there is room there, or right below it. */
export function besideSlot(widgets: Widget[], w: Widget): Rect {
  if (w.type === "section") return { x: 0, y: rowsOf(widgets), w: w.w, h: w.h };
  for (const x of [w.x + w.w, w.x - w.w]) {
    const r = { x, y: w.y, w: w.w, h: w.h };
    if (x >= 0 && x + w.w <= COLS && !widgets.some((o) => overlaps(r, o))) return r;
  }
  return { x: w.x, y: w.y + w.h, w: w.w, h: w.h };
}

/** Packs every section's widgets into the first gaps that fit, in reading order. */
export function tidy(widgets: Widget[]): Widget[] {
  const groups = groupsOf(widgets).map(({ section, items }) => {
    const packed: Widget[] = [];
    for (const w of items) packed.push({ ...w, ...slotFor(packed, w.w, w.h) });
    const from = section ? section.y + 1 : 0;
    return { section, items: packed.map((w) => ({ ...w, y: w.y + from })) };
  });
  return stack(groups, widgets);
}

/** How many columns a grid this wide has room for. */
export const columnsFor = (width: number): 12 | 6 | 1 => (width >= 840 ? 12 : width >= 480 ? 6 : 1);

/**
 * The saved layout on fewer columns, in the same reading order. On six, widgets up to a third wide sit in
 * pairs and the rest take the full width. It is worked out each time and never saved.
 */
export function reflow(widgets: Widget[], columns: 12 | 6 | 1): Widget[] {
  if (columns === COLS) return widgets;
  const out: Widget[] = [];
  let left = 0;
  let right = 0;
  let single: Widget | null = null;
  const closeRow = () => {
    // A half with nothing beside it takes the whole row.
    if (single && left !== right && Math.min(left, right) === single.y) single.w = 6;
    left = right = Math.max(left, right);
    single = null;
  };
  for (const w of [...widgets].sort(reading)) {
    if (columns === 6 && w.type !== "section" && w.w <= 4) {
      const x = left <= right ? 0 : 3;
      const next = { ...w, x, y: x ? right : left, w: 3 };
      single = left === right ? next : null;
      if (x) right += w.h;
      else left += w.h;
      out.push(next);
    } else {
      closeRow();
      out.push({ ...w, x: 0, y: left, w: columns });
      left = right = left + w.h;
    }
  }
  closeRow();
  return out;
}

/** What shows when these sections are collapsed: their widgets are left out and the rest moves up. */
export function collapse(widgets: Widget[], collapsed: ReadonlySet<string>): Widget[] {
  if (collapsed.size === 0) return widgets;
  let hidden = 0;
  const out: Widget[] = [];
  for (const { section, items } of groupsOf(widgets)) {
    if (section) out.push({ ...section, y: section.y - hidden });
    if (section && collapsed.has(section.id)) hidden += Math.max(0, ...items.map((w) => w.y + w.h - section.y - 1));
    else for (const w of items) out.push({ ...w, y: w.y - hidden });
  }
  return out;
}

/** Rows the grid needs to show every widget. */
export const rowsOf = (widgets: Rect[]) => Math.max(0, ...widgets.map((w) => w.y + w.h));

/** The pixel box of a rect in a grid `width` pixels wide. */
export function boxOf(r: Rect, width: number, rowHeight: number, gap: number, columns: number = COLS) {
  const col = (width - gap * (columns - 1)) / columns;
  return {
    left: r.x * (col + gap),
    top: r.y * (rowHeight + gap),
    width: r.w * col + (r.w - 1) * gap,
    height: r.h * rowHeight + (r.h - 1) * gap,
  };
}

/** The grid cell a pixel offset falls in (used while dragging). */
export function cellsFor(dx: number, dy: number, width: number, rowHeight: number, gap: number) {
  const col = (width - gap * (COLS - 1)) / COLS;
  return { dx: Math.round(dx / (col + gap)), dy: Math.round(dy / (rowHeight + gap)) };
}

/* In-memory stand-in for the Rust backend. Enough of the command surface for the showcase flows. */
import { AGENT_READ_COMMANDS, agentsDispatch } from "./agents";
import { seed, type Store } from "./seed";
import { nodeMapSnapshot } from "./node-map";
import { templateCreate, templateList, templatePreview } from "./templates";

const db: Store = seed();
const now = () => new Date().toISOString();
let counter = 1000;
const nid = (p: string) => `${p}_${++counter}`;
const err = (code: string, message: string) => Promise.reject({ code, message });

const live = (p: { deletedAt: string | null }) => !p.deletedAt;
/** Dashboards made in a page, which leave the tree while a block shows them. */
const inlineDashboards = new Set<string>();
const shownByBlock = (pageId: string, type: string) => db.blocks.some((b) => b.type === type && mentionsPage(b.dataJson, pageId) && db.pages.some((s) => s.id === b.pageId && live(s)));
const dashboardHidden = (p: any) => inlineDashboards.has(p.id) && shownByBlock(p.id, "dashboard");

/** An inline database is left out of the tree while a live page shows it, as in the real backend. */
const hiddenChild = (p: any) =>
  !!p.parentPageId && p.kind === "database" && !!(db.databases.find((d) => d.pageId === p.id) as any)?.inline &&
  db.blocks.some((b) => b.type === "database_view" && mentionsPage(b.dataJson, p.id) && db.pages.some((s) => s.id === b.pageId && live(s)));
const kids = (parent: string | null) =>
  db.pages.filter((p) => p.parentPageId === parent && live(p) && p.kind !== "record" && !hiddenChild(p) && !dashboardHidden(p)).sort((a, b) => a.position - b.position);
const withCount = (p: any) => ({ ...p, childCount: kids(p.id).length });

function propsOf(dbId: string) {
  return db.properties.filter((p) => p.databaseId === dbId).sort((a, b) => a.position - b.position);
}
function detail(pageId: string) {
  const d = db.databases.find((x) => x.pageId === pageId);
  if (!d) throw { code: "not_found", message: "Database not found." };
  const page = db.pages.find((p) => p.id === pageId);
  return { hidden: !!page && hiddenChild(page), database: d, page: withCount(page), properties: propsOf(d.id), views: db.views.filter((v) => v.databaseId === d.id) };
}
const relativeDay = (v: any): string => {
  if (typeof v?.relativeDays !== "number") return String(v ?? "").slice(0, 10);
  const d = new Date();
  d.setDate(d.getDate() + v.relativeDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** The filter operators the showcase's views and widgets use. */
function matches(node: any, r: any): boolean {
  if (!node) return true;
  if (node.children) return node.op === "or" ? node.children.some((c: any) => matches(c, r)) : node.children.every((c: any) => matches(c, r));
  const p = db.properties.find((x) => x.id === node.propertyId);
  if (!p) return true;
  const v: any = p.type === "title" ? r.title : p.type === "checkbox" ? r.values[p.id] === true : r.values[p.id];
  const day = String(v?.start ?? "").slice(0, 10);
  switch (node.operator) {
    case "=": return p.type === "date" ? day === relativeDay(node.value) : v === node.value;
    case "!=": return v !== node.value;
    case "contains": return Array.isArray(v) ? v.includes(node.value) : String(v ?? "").toLowerCase().includes(String(node.value).toLowerCase());
    case "before": return !!day && day < relativeDay(node.value);
    case "after": return !!day && day > relativeDay(node.value);
    case "between": return !!day && day >= relativeDay(node.value[0]) && day <= relativeDay(node.value[1]);
    case "is_empty": return v == null || v === "" || (Array.isArray(v) && !v.length);
    case "is_not_empty": return !(v == null || v === "" || (Array.isArray(v) && !v.length));
    default: return true;
  }
}
const optionOrder = (prop: any, id: unknown) => (prop.config.options ?? []).findIndex((o: any) => o.id === id);

function sortRows(rows: any[], dbId: string, sorts: any[]) {
  if (!sorts?.length) return rows;
  const props = propsOf(dbId);
  return [...rows].sort((a, b) => {
    for (const s of sorts) {
      const prop = props.find((p) => p.id === s.propertyId);
      if (!prop) continue;
      const va = prop.type === "title" ? a.title : a.values[prop.id];
      const vb = prop.type === "title" ? b.title : b.values[prop.id];
      const k = (v: any) => (prop.type === "date" ? v?.start ?? "" : prop.type === "select" || prop.type === "status" ? optionOrder(prop, v) : v ?? "");
      const ka = k(va), kb = k(vb);
      const c = ka < kb ? -1 : ka > kb ? 1 : 0;
      if (c) return s.direction === "desc" ? -c : c;
    }
    return 0;
  });
}

function groupKeyOf(prop: any, row: any): string {
  const v = prop.type === "title" ? row.title : row.values[prop.id];
  if (prop.type === "checkbox") return v === true ? "true" : "false";
  if (prop.type === "multi_select") return Array.isArray(v) && v.length ? v[0] : "__empty";
  if (prop.type === "date") return v?.start ? String(v.start).slice(0, 7) : "__empty";
  return v ? String(v) : "__empty";
}

function rowsFor(input: any) {
  const d = db.databases.find((x) => x.id === input.databaseId)!;
  const all = !!input.range?.allRecords;
  const view = all ? undefined : db.views.find((v) => v.id === input.viewId);
  let rows = db.records.filter((r) => r.databaseId === d.id && db.pages.some((p) => p.id === r.pageId && live(p)) && matches(view?.config.filter, r) && matches(input.extraFilter, r));
  const props = propsOf(d.id);
  if (input.groupKey && view?.config.group) {
    const gp = props.find((p) => p.id === view.config.group!.propertyId)!;
    rows = rows.filter((r) => groupKeyOf(gp, r) === input.groupKey);
  }
  if (input.range) {
    const { propertyId, from, to } = input.range;
    rows = rows.filter((r) => {
      const s = (r.values[propertyId] as any)?.start as string | undefined;
      if (!from && !to) return !s;
      return !!s && (!from || s >= from) && (!to || s <= to);
    });
  }
  return sortRows(rows, d.id, all ? [{ propertyId: input.range.propertyId, direction: "asc" }] : view?.config.sorts ?? []);
}

function recordPageOf(input: any) {
  const rows = rowsFor(input);
  const start = input.cursor ? Number(input.cursor) : 0;
  const limit = input.limit ?? 50;
  const slice = rows.slice(start, start + limit);
  return { rows: slice, total: input.skipTotal ? null : rows.length, nextCursor: start + limit < rows.length ? String(start + limit) : null };
}

function groupCounts(input: any) {
  const view = db.views.find((v) => v.id === input.viewId)!;
  const props = propsOf(view.databaseId);
  const gp = props.find((p) => p.id === view.config.group?.propertyId);
  if (!gp) return [];
  const rows = db.records.filter((r) => r.databaseId === view.databaseId);
  const keys = [...(gp.config.options ?? []).map((o: any) => o.id), "__empty"];
  return keys.map((k) => ({ key: k, count: rows.filter((r) => groupKeyOf(gp, r) === k).length, subgroups: [] }));
}

function isoWeek(day: string) {
  const d = new Date(`${day.slice(0, 10)}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow + 3);
  const first = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((d.getTime() - first.getTime()) / 86400000 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function axisKey(xp: any, bucket: string | null | undefined, r: any): string | null {
  if (!xp) return null;
  const v = xp.type === "title" ? r.title : r.values[xp.id];
  if (xp.type === "date") {
    const s = v?.start as string | undefined;
    if (!s) return "__empty";
    if (bucket === "day") return s.slice(0, 10);
    if (bucket === "week") return isoWeek(s);
    return bucket === "year" ? s.slice(0, 4) : s.slice(0, 7);
  }
  if (xp.type === "checkbox") return v === true ? "true" : "false";
  if (xp.type === "multi_select") return Array.isArray(v) && v.length ? v[0] : "__empty";
  return v ? String(v) : "__empty";
}

const chartRows = (input: any) => db.records.filter((r) => r.databaseId === input.databaseId && db.pages.some((p) => p.id === r.pageId && live(p)) && matches(input.filter, r));

function chartRecords(query: any) {
  const spec = query.chart;
  const props = propsOf(query.databaseId);
  const xp = props.find((p) => p.id === spec?.xPropertyId);
  const gp = props.find((p) => p.id === spec?.groupPropertyId);
  const rows = chartRows(query).filter(
    (r) =>
      matches(query.goal, r) &&
      (!query.point || (!xp || (axisKey(xp, spec.bucket, r) ?? "__empty") === (query.point.x ?? "__empty"))) &&
      (!query.point || !gp || groupKeyOf(gp, r) === (query.point.group ?? "__empty")),
  );
  const start = query.cursor ? Number(query.cursor) : 0;
  const limit = query.limit ?? 50;
  return { rows: rows.slice(start, start + limit), total: rows.length, nextCursor: start + limit < rows.length ? String(start + limit) : null };
}

function dashboardPlacement(pageId: string) {
  const page = db.pages.find((x) => x.id === pageId);
  if (!page) throw { code: "not_found", message: "Dashboard not found." };
  return { page: withCount(page), inline: inlineDashboards.has(pageId), hidden: dashboardHidden(page) };
}

function chartData(input: any) {
  const spec = input.chart ?? db.views.find((v) => v.id === input.viewId)?.config.chart;
  const rows = chartRows(input);
  const props = propsOf(input.databaseId);
  const xp = props.find((p) => p.id === spec?.xPropertyId);
  const yp = props.find((p) => p.id === spec?.yPropertyId);
  const gp = props.find((p) => p.id === spec?.groupPropertyId);
  const cell = new Map<string, { x: string | null; group: string | null; vals: number[]; count: number }>();
  for (const r of rows) {
    const x = axisKey(xp, spec?.bucket, r);
    const g = gp ? groupKeyOf(gp, r) : null;
    const key = `${x}|${g}`;
    const c = cell.get(key) ?? { x, group: g, vals: [] as number[], count: 0 };
    c.count++;
    if (yp) {
      const n = r.values[yp.id];
      if (typeof n === "number") c.vals.push(n);
    }
    cell.set(key, c);
  }
  const points = [...cell.values()].map((c) => {
    const agg = spec?.aggregation ?? "count";
    const sum = c.vals.reduce((a, b) => a + b, 0);
    const value =
      agg === "count" || !yp ? c.count : agg === "sum" ? sum : agg === "average" ? (c.vals.length ? sum / c.vals.length : null) : agg === "min" ? Math.min(...c.vals) : Math.max(...c.vals);
    return { x: c.x, group: c.group, value, count: c.count };
  });
  return { points, truncated: false, records: rows.length, met: input.goal ? rows.filter((r) => matches(input.goal, r)).length : null };
}

const MARK_A = "";
const MARK_B = "";
function snippet(text: string, q: string) {
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return text.slice(0, 100);
  const a = Math.max(0, i - 40), b = Math.min(text.length, i + q.length + 60);
  return (a ? "…" : "") + text.slice(a, i) + MARK_A + text.slice(i, i + q.length) + MARK_B + text.slice(i + q.length, b) + (b < text.length ? "…" : "");
}
const blockText = (b: any) => {
  try {
    const d = JSON.parse(b.dataJson);
    return (d.content ?? []).map((n: any) => n.text ?? "").join("") || d.text || "";
  } catch {
    return "";
  }
};

/** A block as running text with each page mention shown as its page title. */
const contextText = (b: any) => {
  try {
    return (JSON.parse(b.dataJson).content ?? []).map((n: any) => n.type === "pageMention" ? db.pages.find((x) => x.id === n.attrs?.pageId)?.title ?? "" : n.text ?? "").join("");
  } catch {
    return "";
  }
};

/** Whether a block's JSON holds a mention of, or a link to, the page. */
const mentionsPage = (dataJson: string, pageId: string) => dataJson.includes(`"pageId":"${pageId}"`) || dataJson.includes(`://page/${pageId}`);

function search(input: any) {
  const q = (input.query ?? "").trim();
  if (!q) return [];
  const out: any[] = [];
  const parentTitle = (p: any) => db.pages.find((x) => x.id === p.parentPageId)?.title ?? null;
  for (const p of db.pages.filter((x) => live(x) && x.workspaceId === input.workspaceId)) {
    if (p.title.toLowerCase().includes(q.toLowerCase()))
      out.push({ kind: "page", pageId: p.id, blockId: null, pageTitle: p.title, parentTitle: parentTitle(p), snippet: snippet(p.title, q), updatedAt: p.updatedAt });
  }
  if (!input.titlesOnly) {
    for (const b of db.blocks) {
      const t = blockText(b);
      const p = db.pages.find((x) => x.id === b.pageId);
      if (p && live(p) && t.toLowerCase().includes(q.toLowerCase()))
        out.push({ kind: "block", pageId: p.id, blockId: b.id, pageTitle: p.title, parentTitle: parentTitle(p), snippet: snippet(t, q), updatedAt: p.updatedAt });
    }
  }
  return out.slice(input.offset ?? 0, (input.offset ?? 0) + (input.limit ?? 30));
}

function touchPage(id: string) {
  const p = db.pages.find((x) => x.id === id);
  if (p) {
    p.updatedAt = now();
    p.revision++;
  }
}

const BOARD_ID = "0198f0aa-0000-7000-8000-00000000b0a4";

let dashboardRevision = 1;

export function resolveAttachmentUrl(_hash: string): string | null {
  return null;
}

interface CanvasStore { items: any[]; edges: any[]; }
const canvasBoards: any[] = [
  { id: BOARD_ID, workspaceId: db.workspaces[0].id, name: "Studio map", settingsJson: "{}", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" },
];
const canvasStates = new Map<string, CanvasStore>();
const reminders: any[] = [];

function getOrSeedViewCanvas(viewId: string): CanvasStore {
  const key = `view:${viewId}`;
  const existing = canvasStates.get(key);
  if (existing) return existing;
  const view = db.views.find((v) => v.id === viewId);
  const recs = db.records.filter((r) => r.databaseId === view?.databaseId);
  const items: any[] = recs.map((r, n) => ({ id: `c_${viewId}_${n}`, kind: "record", recordId: r.id, text: "", attachmentHash: null, x: (n % 4) * 280, y: Math.floor(n / 4) * 170, w: 240, h: 120, z: n, color: null }));
  const rows = Math.ceil(recs.length / 4);
  items.push({ id: `n_${viewId}`, kind: "note", recordId: null, text: "Drag cards anywhere, draw arrows between them, and pin notes like this one.", attachmentHash: null, x: 0, y: rows * 170 + 20, w: 280, h: 110, z: 99, color: "yellow" });
  const edges = items.length > 2 ? [{ id: `e_${viewId}`, fromItem: items[0].id, toItem: items[1].id, label: "blocks" }] : [];
  const state = { items, edges };
  canvasStates.set(key, state);
  return state;
}

function getOrSeedBoardCanvas(boardId: string): CanvasStore {
  const key = `board:${boardId}`;
  const existing = canvasStates.get(key);
  if (existing) return existing;
  const pages = db.pages.filter((p) => live(p) && p.kind === "page" && db.blocks.some((b) => b.pageId === p.id)).slice(0, 6);
  const items: any[] = pages.map((p, n) => ({ id: `bp_${n}`, kind: "page", recordId: null, pageId: p.id, text: "", attachmentHash: null, x: (n % 3) * 320, y: Math.floor(n / 3) * 240, w: 260, h: 190, z: n, color: null }));
  items.push({ id: "bn_0", kind: "note", recordId: null, pageId: null, text: "Drag pages in from the sidebar, sketch with ink, or connect cards with arrows. Edits reset on refresh.", attachmentHash: null, x: 0, y: Math.ceil(pages.length / 3) * 240 + 10, w: 280, h: 110, z: 99, color: "yellow" });
  const edges = pages.slice(1).map((_, n) => ({ id: `be_${n}`, fromItem: `bp_${n}`, toItem: `bp_${n + 1}`, label: n === 0 ? "leads to" : "" }));
  const state = { items, edges };
  canvasStates.set(key, state);
  return state;
}

function applyCanvasOps(state: CanvasStore, ops: any[]) {
  for (const op of ops ?? []) {
    if (op.op === "upsert_item" && op.item) {
      const idx = state.items.findIndex((x) => x.id === op.item.id);
      if (idx >= 0) state.items[idx] = structuredClone(op.item);
      else state.items.push(structuredClone(op.item));
    } else if (op.op === "delete_item") {
      state.items = state.items.filter((x) => x.id !== op.id);
      state.edges = state.edges.filter((e) => e.fromItem !== op.id && e.toItem !== op.id);
    } else if (op.op === "upsert_edge" && op.edge) {
      const idx = state.edges.findIndex((x) => x.id === op.edge.id);
      if (idx >= 0) state.edges[idx] = structuredClone(op.edge);
      else state.edges.push(structuredClone(op.edge));
    } else if (op.op === "delete_edge") {
      state.edges = state.edges.filter((x) => x.id !== op.id);
    }
  }
}

const DESKTOP_ONLY_COMMANDS = new Set([
  "backup_create", "backup_restore", "backup_mirror_choose", "backup_mirror_clear",
  "import_pick", "export_write", "attachment_import", "attachment_import_bytes", "attachment_import_url",
  "attachment_save_as", "workspace_create_with_image",
  "maintenance_sweep", "maintenance_compact", "maintenance_check",
  "agent_create", "agent_update", "agent_delete", "agent_token_rotate", "agent_token_revoke",
  "client_connect", "client_disconnect", "agents_save_settings", "agents_jev_health",
  "session_link_create", "session_link_revoke", "workspace_delete",
]);

/** Interactive in-memory sandbox: text edits and arrangements live in this browser tab and reset on refresh. File uploads are disabled. */
export async function handle(cmd: string, a: any, _options?: { headers?: Record<string, string> }): Promise<unknown> {
  if (DESKTOP_ONLY_COMMANDS.has(cmd)) {
    const isUpload = /^(attachment_import|workspace_create_with_image)/.test(cmd);
    throw {
      code: "sandbox_unsupported",
      message: isUpload
        ? "File uploads are disabled in the browser sandbox. Text edits and arrangements work in memory and reset on refresh."
        : "This desktop feature is unavailable in the browser sandbox. All edits stay in memory and reset on refresh.",
    };
  }
  if (cmd === "shell_set_behavior") return structuredClone(a.behavior);
  return structuredClone(await dispatch(cmd, a));
}

const STARTER_PROPS: Record<string, [string, string][]> = {
  table: [["Tags", "multi_select"]],
  tasks: [["Status", "status"], ["Due", "date"], ["Priority", "select"]],
  board: [["Status", "status"], ["Tags", "multi_select"]],
  calendar: [["Date", "date"], ["Tags", "multi_select"]],
  timeline: [["Dates", "date"], ["Status", "status"]],
  gallery: [["Tags", "multi_select"]],
  list: [["Tags", "multi_select"]],
};

function createDatabase(i: any) {
  const starter = i.starter ?? "table";
  const page = { id: crypto.randomUUID(), workspaceId: i.workspaceId, parentPageId: i.parentPageId ?? null, title: i.title ?? "", icon: null, cover: null, position: db.pages.length, favorite: false, archived: false, locked: false, deletedAt: null, revision: 1, createdAt: now(), updatedAt: now(), childCount: 0, kind: "database" as const };
  db.pages.push(page);
  const d: any = { id: nid("db"), pageId: page.id, workspaceId: i.workspaceId, nextUniqueId: 1, inline: !!i.inline };
  db.databases.push(d);
  [["Name", "title"], ...STARTER_PROPS[starter]].forEach(([name, type], position) => {
    const opt = (name: string, color: string, group?: string) => ({ id: nid("opt"), name, color, ...(group ? { group } : {}) });
    const options = type === "status" ? [opt("Not started", "gray", "todo"), opt("In progress", "blue", "doing"), opt("Done", "green", "done")] : name === "Priority" ? [opt("High", "red"), opt("Medium", "orange"), opt("Low", "gray")] : [];
    db.properties.push({ id: nid("p"), databaseId: d.id, name, type, position, config: options.length ? { options } : {} } as any);
  });
  const layouts = starter === "table" ? ["table"] : starter === "tasks" ? ["table", "board", "calendar"] : [starter, "table"];
  for (const type of layouts) dispatch("view_create", { input: { databaseId: d.id, type, name: type[0].toUpperCase() + type.slice(1) } });
  return detail(page.id);
}

function dispatch(cmd: string, a: any): unknown {
  if (AGENT_READ_COMMANDS.includes(cmd)) return agentsDispatch(db, cmd, a);
  switch (cmd) {
    case "calendar_snapshot": {
      if (a.workspaceId !== db.workspaces[0].id) return { collections: [], events: [], occurrences: [], truncated: false, invalid: 0 };
      const collections = db.pages.filter((p) => live(p) && db.blocks.some((b) => b.pageId === p.id && b.type === "calendar" && JSON.parse(b.dataJson).isCollection));
      const events = db.blocks.filter((b) => b.type === "calendar_event").flatMap((b) => {
        const p = db.pages.find((p) => p.id === b.pageId && live(p));
        const data = JSON.parse(b.dataJson);
        return p && (!a.calendarIds?.length || a.calendarIds.includes(data.calendarId))
          ? [{ pageId: p.id, blockId: b.id, revision: b.revision, title: p.title, data }]
          : [];
      });
      const occurrences = events.filter((e) => e.data.end.slice(0, 10) >= a.from && e.data.start.slice(0, 10) <= a.to)
        .map((e) => ({ id: `${e.pageId}:${e.data.start.slice(0, 10)}`, pageId: e.pageId, originalDate: e.data.start.slice(0, 10), start: e.data.start, end: e.data.end, allDay: e.data.allDay }));
      return { collections, events, occurrences, truncated: false, invalid: 0 };
    }
    case "workspace_list": return db.workspaces;
    case "workspace_get": return db.workspaces[0];
    case "workspace_stats": return { pages: db.pages.length, records: db.records.length, databases: 1, dashboards: 1, trashed: 0 };
    case "workspace_update_settings": { db.workspaces[0].settingsJson = a.input.settingsJson; return db.workspaces[0]; }
    case "workspace_update": { if (a.name) db.workspaces[0].name = a.name; return db.workspaces[0]; }
    case "page_list_children": return kids(a.parentPageId).map(withCount);
    case "export_shape": {
      // What the export form shows; saving stays blocked like every other write.
      const page = db.pages.find((p) => p.id === a.pageId);
      if (!page) throw { code: "not_found", message: "Page not found." };
      // Records count too: a database exports a page per record.
      const below = (id: string): typeof db.pages =>
        db.pages.filter((p) => p.parentPageId === id && live(p)).flatMap((k) => [k, ...below(k.id)]);
      const all = [page, ...below(page.id)];
      const opts = a.options ?? {};
      const files = opts.format === "pdf" || !opts.includeSubpages ? 1 : all.length;
      return {
        kind: page.kind === "database" ? "database" : page.kind === "record" ? "record" : "page",
        title: page.title,
        needsFolder: files > 1,
        hasChildren: all.length > 1,
        hasDatabases: all.some((p) => p.kind === "database"),
        files,
      };
    }
    case "page_list_favorites": return db.pages.filter((p) => p.favorite && live(p)).map(withCount);
    case "page_list_trash": return db.pages.filter((p) => !live(p)).map(withCount);
    case "page_list_recent":
      return db.pages.filter((p) => live(p) && p.kind !== "record").sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)).slice(0, a.limit ?? 8).map(withCount);
    case "page_get": { const p = db.pages.find((x) => x.id === a.id); if (!p) return err("not_found", "Page not found."); return withCount(p); }
    case "page_ancestors": {
      const out: any[] = [];
      let p = db.pages.find((x) => x.id === a.id);
      while (p) { out.unshift(withCount(p)); const pid: string | null = p.parentPageId; p = db.pages.find((x) => x.id === pid); }
      return out;
    }
    case "page_titles":
      return a.ids.map((id: string) => { const p = db.pages.find((x) => x.id === id); return { id, title: p?.title ?? "", icon: p?.icon ?? null, deleted: !p || !live(p) }; });
    case "page_touch": touchPage(a.id); return null;
    case "canvas_load": return getOrSeedViewCanvas(a.viewId);
    case "canvas_apply": { applyCanvasOps(getOrSeedViewCanvas(a.viewId), a.ops); return null; }
    case "canvas_board_list": return canvasBoards;
    case "canvas_board_create": {
      const board = { id: nid("board"), workspaceId: a.workspaceId ?? db.workspaces[0].id, name: a.name ?? "Untitled canvas", settingsJson: "{}", createdAt: now(), updatedAt: now() };
      canvasBoards.push(board);
      canvasStates.set(`board:${board.id}`, { items: [], edges: [] });
      return board;
    }
    case "canvas_board_rename": {
      const b = canvasBoards.find((x) => x.id === a.id);
      if (!b) return err("not_found", "Canvas board not found.");
      b.name = a.name;
      b.updatedAt = now();
      return b;
    }
    case "canvas_board_duplicate": {
      const src = canvasBoards.find((x) => x.id === a.id);
      if (!src) return err("not_found", "Canvas board not found.");
      const copy = { ...src, id: nid("board"), name: `${src.name} (copy)`, createdAt: now(), updatedAt: now() };
      canvasBoards.push(copy);
      canvasStates.set(`board:${copy.id}`, structuredClone(getOrSeedBoardCanvas(src.id)));
      return copy;
    }
    case "canvas_board_delete": {
      const idx = canvasBoards.findIndex((x) => x.id === a.id);
      if (idx >= 0) canvasBoards.splice(idx, 1);
      canvasStates.delete(`board:${a.id}`);
      return null;
    }
    case "canvas_board_load": return getOrSeedBoardCanvas(a.id);
    case "canvas_board_item_count": return getOrSeedBoardCanvas(a.id).items.length;
    case "canvas_board_apply": { applyCanvasOps(getOrSeedBoardCanvas(a.id), a.ops); return null; }
    case "canvas_board_settings_set": {
      const b = canvasBoards.find((x) => x.id === a.id);
      if (!b) return err("not_found", "Canvas board not found.");
      b.settingsJson = a.settingsJson ?? "{}";
      b.updatedAt = now();
      return b;
    }
    case "canvas_archived_list": return [];
    case "canvas_item_restore": return null;
    case "canvas_review_get": return { boardState: null, itemStates: [], threads: [] };
    case "canvas_thread_add":
    case "canvas_thread_resolve":
    case "canvas_question_answer":
    case "canvas_review_decide":
      return null;
    case "page_preview": {
      const p = db.pages.find((x) => x.id === a.pageId);
      if (!p) return null;
      const lines = db.blocks.filter((b) => b.pageId === p.id).slice(0, 8).map((b) => ({ kind: b.type, text: blockText(b).slice(0, 220) })).filter((l) => l.text);
      return { id: p.id, title: p.title, icon: p.icon ?? null, deleted: !live(p), lines, imageHash: null };
    }
    case "page_unlinked_mentions": return [];
    case "page_backlinks": {
      const out: any[] = [];
      for (const b of db.blocks) {
        const src = db.pages.find((x) => x.id === b.pageId);
        if (!src || !live(src) || src.id === a.pageId || !mentionsPage(b.dataJson, a.pageId)) continue;
        out.push({ sourcePageId: src.id, sourcePageTitle: src.title, parentTitle: null, sourceBlockId: b.id, snippet: contextText(b).slice(0, 320), contextKind: "paragraph", rowIndex: null, header: [], cells: [] });
      }
      return out.slice(0, 200);
    }
    case "page_create": {
      const i = a.input;
      const siblings = db.pages.filter((p) => p.parentPageId === (i.parentPageId ?? null));
      const p = { id: nid("pg"), workspaceId: i.workspaceId ?? db.workspaces[0].id, parentPageId: i.parentPageId ?? null, title: i.title ?? "", icon: null, cover: null, position: siblings.length, favorite: false, archived: false, locked: false, deletedAt: null, revision: 1, createdAt: now(), updatedAt: now(), childCount: 0, kind: (i.kind ?? "page") as any };
      db.pages.push(p);
      return p;
    }
    case "page_create_canvas": {
      const siblings = db.pages.filter((p) => p.parentPageId === (a.parentPageId ?? null));
      const p = { id: nid("pg"), workspaceId: a.workspaceId ?? db.workspaces[0].id, parentPageId: a.parentPageId ?? null, title: a.title ?? "Untitled canvas", icon: null, cover: null, position: siblings.length, favorite: false, archived: false, locked: false, deletedAt: null, revision: 1, createdAt: now(), updatedAt: now(), childCount: 0, kind: "canvas" as any };
      db.pages.push(p);
      canvasStates.set(`board:${p.id}`, { items: [], edges: [] });
      return p;
    }
    case "page_update": {
      const i = a.input;
      const p = db.pages.find((x) => x.id === i.id);
      if (!p) return err("not_found", "Page not found.");
      for (const k of ["title", "favorite", "icon", "cover", "locked"]) if (k in i && i[k] !== undefined) (p as any)[k] = i[k];
      p.updatedAt = now();
      return withCount(p);
    }
    case "page_duplicate": {
      const i = a.input;
      const src = db.pages.find((x) => x.id === i.id);
      if (!src) return err("not_found", "Page not found.");
      const copy = { ...structuredClone(src), id: nid("pg"), title: `${src.title} (copy)`, parentPageId: i.parentPageId ?? src.parentPageId, position: db.pages.length, createdAt: now(), updatedAt: now() };
      db.pages.push(copy);
      const srcBlocks = db.blocks.filter((b) => b.pageId === src.id);
      for (const b of srcBlocks) db.blocks.push({ ...structuredClone(b), id: nid("blk"), pageId: copy.id, createdAt: now(), updatedAt: now() });
      return { page: withCount(copy), pages: 1, skipped: 0 };
    }
    case "page_delete": { const p = db.pages.find((x) => x.id === a.id); if (p) p.deletedAt = now(); return null; }
    case "page_delete_permanent": {
      db.pages = db.pages.filter((x) => x.id !== a.id);
      db.blocks = db.blocks.filter((b) => b.pageId !== a.id);
      db.records = db.records.filter((r) => r.pageId !== a.id);
      return null;
    }
    case "page_restore": { const p = db.pages.find((x) => x.id === a.id); if (!p) return err("not_found", "Page not found."); p.deletedAt = null; return withCount(p); }
    case "page_move": {
      const i = a.input;
      const p = db.pages.find((x) => x.id === i.id)!;
      p.parentPageId = i.parentPageId;
      const sibs = db.pages.filter((x) => x.parentPageId === i.parentPageId && x.id !== p.id).sort((x, y) => x.position - y.position);
      const at = i.beforePageId ? sibs.findIndex((s) => s.id === i.beforePageId) : sibs.length;
      sibs.splice(at < 0 ? sibs.length : at, 0, p);
      sibs.forEach((s, n) => (s.position = n));
      return withCount(p);
    }
    case "block_list": return db.blocks.filter((b) => b.pageId === a.pageId);
    case "block_apply_batch": {
      const { pageId, upserts, deleteIds } = a.input;
      db.blocks = db.blocks.filter((b) => !(deleteIds as string[]).includes(b.id));
      for (const u of upserts) {
        const ex = db.blocks.find((b) => b.id === u.id);
        if (ex) Object.assign(ex, u, { updatedAt: now() });
        else db.blocks.push({ ...u, pageId, revision: 1, createdAt: now(), updatedAt: now() });
      }
      touchPage(pageId);
      return null;
    }
    case "history_checkpoint": return null;
    case "history_list": return [];
    case "search_workspace": return search(a.input);
    case "search_rebuild": return 0;
    case "database_get": return detail(a.pageId);
    case "database_list": return db.databases.flatMap((d) => {
      const p = db.pages.find((x) => x.id === d.pageId && live(x));
      return p ? [{ id: d.id, pageId: d.pageId, title: p.title, icon: p.icon, parentTitle: db.pages.find((x) => x.id === p.parentPageId)?.title ?? null }] : [];
    });
    case "database_create": return createDatabase(a.input);
    case "database_set_inline": {
      const d: any = db.databases.find((x) => x.pageId === a.input.pageId);
      const p = db.pages.find((x) => x.id === a.input.pageId)!;
      d.inline = !!a.input.hostPageId;
      if (a.input.hostPageId) p.parentPageId = a.input.hostPageId;
      return detail(p.id);
    }
    case "query_records": return recordPageOf(a.input);
    case "group_counts": return groupCounts(a.input);
    case "chart_data": return chartData(a.input);
    case "record_previews": return [];
    case "board_set_order": return null;
    case "record_get": {
      const r = db.records.find((x) => x.pageId === a.pageId || x.id === a.pageId);
      if (!r) return err("not_found", "Record not found.");
      return { record: r, database: detail(db.databases.find((d) => d.id === r.databaseId)!.pageId) };
    }
    case "record_create": {
      const i = a.input;
      const d = db.databases.find((x) => x.id === i.databaseId)!;
      d.nextUniqueId++;
      const pg = { id: nid("pg"), workspaceId: db.workspaces[0].id, parentPageId: d.pageId, title: i.title ?? "", icon: null, cover: null, position: 0, favorite: false, archived: false, deletedAt: null, revision: 1, createdAt: now(), updatedAt: now(), childCount: 0, kind: "record" as const };
      db.pages.push(pg);
      const r = { id: nid("rec"), pageId: pg.id, databaseId: d.id, title: i.title ?? "", uniqueId: d.nextUniqueId - 1, createdAt: now(), updatedAt: now(), values: { ...(i.values ?? {}) } };
      db.records.push(r);
      return r;
    }
    case "record_set_value": {
      const i = a.input;
      const r = db.records.find((x) => x.id === i.recordId)!;
      const prop = db.properties.find((p) => p.id === i.propertyId)!;
      if (prop.type === "title") { r.title = String(i.value ?? ""); db.pages.find((p) => p.id === r.pageId)!.title = r.title; }
      else r.values[i.propertyId] = i.value;
      r.updatedAt = now();
      return r;
    }
    case "record_bulk_set": {
      const i = a.input;
      return i.recordIds.map((id: string) => { const r = db.records.find((x) => x.id === id)!; r.values[i.propertyId] = i.value; return r; });
    }
    case "record_duplicate": {
      const src = db.records.find((x) => x.id === a.id);
      if (!src) return err("not_found", "Record not found.");
      const d = db.databases.find((x) => x.id === src.databaseId)!;
      d.nextUniqueId++;
      const pg = { id: nid("pg"), workspaceId: db.workspaces[0].id, parentPageId: d.pageId, title: `${src.title} (copy)`, icon: null, cover: null, position: 0, favorite: false, archived: false, locked: false, deletedAt: null, revision: 1, createdAt: now(), updatedAt: now(), childCount: 0, kind: "record" as const };
      db.pages.push(pg);
      const copy = { ...structuredClone(src), id: nid("rec"), pageId: pg.id, title: pg.title, uniqueId: d.nextUniqueId - 1, createdAt: now(), updatedAt: now() };
      db.records.push(copy);
      return copy;
    }
    case "record_lookup": return [];
    case "record_template_list": return [];
    case "automation_list": return [];
    case "automation_runs": return [];
    case "view_update": {
      const i = a.input;
      const v = db.views.find((x) => x.id === i.viewId)!;
      v.config = { ...v.config, ...i.config };
      if (i.name) v.name = i.name;
      return v;
    }
    case "view_create": {
      const i = a.input;
      const v: any = { id: nid("view"), databaseId: i.databaseId, name: i.name ?? i.type, type: i.type, config: { columns: propsOf(i.databaseId).map((p) => ({ propertyId: p.id })), sorts: [], filter: null } };
      if (i.type === "board") v.config.group = { propertyId: propsOf(i.databaseId).find((p) => p.type === "status" || p.type === "select")?.id };
      if (i.type === "calendar" || i.type === "timeline") v.config.datePropertyId = propsOf(i.databaseId).find((p) => p.type === "date")?.id;
      db.views.push(v);
      return v;
    }
    case "view_delete": { db.views = db.views.filter((v) => v.id !== a.id); return null; }
    case "property_update": {
      const i = a.input;
      const p = db.properties.find((x) => x.id === i.id)!;
      if (i.name) p.name = i.name;
      if (i.config) p.config = i.config;
      return p;
    }
    case "database_whereabouts": return [];
    case "chart_records": return chartRecords(a.query);
    case "dashboard_create": {
      const i = a.input;
      const page = { id: nid("pg"), workspaceId: i.workspaceId, parentPageId: i.parentPageId ?? null, title: i.title || "Untitled dashboard", icon: null, cover: null, position: db.pages.length, favorite: false, archived: false, locked: false, deletedAt: null, revision: 1, createdAt: now(), updatedAt: now(), childCount: 0, kind: "dashboard" as const };
      db.pages.push(page);
      db.dashboards[page.id] = i.layout ?? { widgets: [], filters: [] };
      return { page, layout: db.dashboards[page.id], revision: dashboardRevision, unreadable: false };
    }
    case "dashboard_usage": return Object.entries(db.dashboards).flatMap(([pageId, layout]) => {
      const page = db.pages.find((x) => x.id === pageId && live(x));
      const text = JSON.stringify(layout);
      return page && (a.ids as string[]).some((id) => text.includes(`"${id}"`)) ? [{ pageId, title: page.title }] : [];
    });
    case "dashboard_placement": return dashboardPlacement(a.pageId);
    case "dashboard_set_placement": {
      const page = db.pages.find((x) => x.id === a.pageId)!;
      if (a.hostPageId) { inlineDashboards.add(a.pageId); page.parentPageId = a.hostPageId; }
      else inlineDashboards.delete(a.pageId);
      return dashboardPlacement(a.pageId);
    }
    case "dashboard_get": return { page: withCount(db.pages.find((x) => x.id === a.pageId)), layout: db.dashboards[a.pageId], revision: dashboardRevision, unreadable: false };
    case "dashboard_save": { db.dashboards[a.input.pageId] = a.input.layout; return { layout: a.input.layout, revision: ++dashboardRevision }; }
    case "template_list": return templateList();
    case "template_preview": return templatePreview(a.template);
    case "template_create": return templateCreate(db, a.input);
    case "backup_list": return [];
    case "maintenance_health": return {
      databaseBytes: 1_843_200, walBytes: 0, reclaimableBytes: 0, workspaces: db.workspaces.length,
      pages: db.pages.filter((p) => !p.deletedAt).length, trashedPages: db.pages.filter((p) => p.deletedAt).length,
      blocks: db.blocks.length, records: db.records.length, attachments: 0, attachmentBytes: 0, thumbnailBytes: 0,
      searchDocuments: db.pages.length, backups: 0, backupBytes: 0, lastBackup: null, leftovers: { files: 0, bytes: 0 },
    };
    case "diagnostics_report": return "Suivelle browser sandbox (in-memory mock; resets on refresh)";
    case "backup_mirror_get": return { folder: null };
    case "app_safe_mode": return null;
    case "reminder_list": return reminders;
    case "reminder_create": {
      const r = { id: nid("rem"), pageId: a.pageId, remindAt: a.remindAt, note: a.note ?? "", createdAt: now() };
      reminders.push(r);
      return r;
    }
    case "reminder_delete": {
      const idx = reminders.findIndex((r) => r.id === a.id);
      if (idx >= 0) reminders.splice(idx, 1);
      return null;
    }
    case "tag_list": case "tag_pages": {
      // The sample content has no stored tag index; derive it from block text the same way.
      const found = new Map<string, Set<string>>();
      for (const blk of db.blocks) for (const m of blk.dataJson.matchAll(/(?:^|[^\p{L}\p{N}#/&_])#(\p{L}[\p{L}\p{N}_\-/]*)/gu)) {
        const tag = m[1].toLowerCase();
        if (!found.has(tag)) found.set(tag, new Set());
        found.get(tag)!.add(blk.pageId);
      }
      if (cmd === "tag_list") return [...found].map(([tag, pages]) => ({ tag, pages: pages.size })).sort((x, y) => y.pages - x.pages || x.tag.localeCompare(y.tag));
      const ids = found.get(String(a.tag).replace(/^#/, "").toLowerCase()) ?? new Set();
      return db.pages.filter((p) => ids.has(p.id)).map((p) => ({ id: p.id, title: p.title, icon: p.icon, deleted: false }));
    }
    case "link_graph": {
      // The sample has no stored links, so the page tree stands in for them.
      const pages = db.pages.filter((p) => live(p) && p.kind !== "record");
      const ids = new Set(pages.map((p) => p.id));
      return { nodes: pages.map((p) => ({ id: p.id, title: p.title, icon: p.icon, deleted: false })), edges: pages.filter((p) => p.parentPageId && ids.has(p.parentPageId)).map((p) => [p.parentPageId, p.id]) };
    }
    case "node_map_snapshot": return nodeMapSnapshot(db, a.input);
    case "node_map_edit": return a.input;
    case "attachment_list": return [];
    case "attachment_delete_unused": return { deleted: 0, bytes: 0 };
    case "record_set_cells": return [];
    case "calendar_create": {
      const p = { id: nid("pg"), workspaceId: a.workspaceId ?? db.workspaces[0].id, parentPageId: null, title: a.title ?? "Untitled Calendar", icon: null, cover: null, position: db.pages.length, favorite: false, archived: false, locked: false, deletedAt: null, revision: 1, createdAt: now(), updatedAt: now(), childCount: 0, kind: "page" as const };
      db.pages.push(p);
      db.blocks.push({ id: nid("blk"), pageId: p.id, parentBlockId: null, position: 0, type: "calendar", dataJson: JSON.stringify({ isCollection: true, title: p.title }), revision: 1, createdAt: now(), updatedAt: now() });
      return p;
    }
    case "calendar_set_placement":
    case "calendar_placement": {
      const page = db.pages.find((p) => p.id === a.pageId);
      if (!page) throw { code: "not_found", message: "calendar not found" };
      return { page, inline: false, hidden: false };
    }
    case "calendar_save": return { pageId: a.input?.pageId ?? nid("pg"), blockId: nid("blk"), revision: 1 };
    case "calendar_import": return [];
    case "shell_get_behavior": return { tray: false, closeToTray: false, minimizeToTray: false, startWithSystem: false, startMinimized: false };
    case "shell_set_behavior": return a.behavior;
    case "formula_preview": return { resultType: null, error: null, samples: [], properties: [] };
    case "backup_set_auto": return db.workspaces;
    case "card_review_get":
      return {
        pageId: a.pageId,
        state: {
          pageId: a.pageId,
          status: "none",
          summary: "",
          decisionNote: null,
          requestedByAgentId: null,
          requestedByAgentName: null,
          decidedAt: null,
          updatedAt: "",
          agentWaiting: false,
        },
        items: [],
      };
    case "agent_asset_roots_get": return [];
    case "agent_asset_root_add": return null;
    case "agent_asset_root_remove": return [];
    default:
      console.warn("[showcase mock] unhandled command:", cmd, a);
      return null;
  }
}

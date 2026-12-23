import type { TemplateInfo, TemplatePreview } from "../../src/types";
import type { Store } from "./seed";

/**
 * The starters as the real backend builds them, written by
 * `cargo test --lib write_showcase_templates -- --ignored`. Loaded only when the gallery opens.
 */
interface Built {
  list: TemplateInfo[];
  previews: Record<string, TemplatePreview>;
}

let built: Promise<Built> | null = null;
const load = () => (built ??= import("./templates.json").then((m) => m.default as unknown as Built));

const DAY = 86_400_000;
const today = () => {
  const d = new Date();
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
};

/** Moves every date along with the calendar, so the examples stay around today. */
function moved(preview: TemplatePreview): string {
  const by = today() - Date.parse(preview.today);
  return JSON.stringify(preview).replace(/(?<=")\d{4}-\d\d-\d\d(?="|T)/g, (day) => new Date(Date.parse(day) + Math.round(by / DAY) * DAY).toISOString().slice(0, 10));
}

export const templateList = async () => (await load()).list;

export async function templatePreview(id: string): Promise<TemplatePreview> {
  const found = (await load()).previews[id];
  if (!found) throw { code: "validation", message: `unknown template '${id}'` };
  return JSON.parse(moved(found));
}

/** Puts a starter into the sandbox, under ids of its own so it can be used twice. */
export async function templateCreate(db: Store, input: { template: string; sampleData: boolean; intoPageId?: string | null }) {
  const info = (await load()).list.find((t) => t.id === input.template)!;
  const ids = new Map<string, string>();
  const text = JSON.stringify(await templatePreview(input.template)).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
    if (!ids.has(id)) ids.set(id, crypto.randomUUID());
    return ids.get(id)!;
  });
  const p = JSON.parse(text) as TemplatePreview;
  const ws = db.workspaces[0].id;
  const blocks = p.blocks;
  let root = blocks[0].pageId;
  if (input.intoPageId) {
    root = input.intoPageId;
    db.blocks = db.blocks.filter((b) => b.pageId !== root);
    db.blocks.push(...blocks.map((b) => ({ ...b, pageId: root })));
    return { pageId: root, databasePageIds: [], calendarPageId: null, dashboardPageId: null };
  }
  const stamp = new Date().toISOString();
  // Only the page that opens counts as recent.
  const earlier = new Date(Date.now() - DAY).toISOString();
  const page = (id: string, parentPageId: string | null, title: string, kind: string, icon: string | null = null) =>
    db.pages.push({ id, workspaceId: ws, parentPageId, title, icon, cover: null, position: db.pages.length, favorite: false, archived: false, locked: false, deletedAt: null, revision: 1, createdAt: stamp, updatedAt: id === root ? stamp : earlier, childCount: 0, kind });
  page(root, null, info.name, "page", `icon:${info.icon}`);
  db.blocks.push(...blocks);
  for (const d of p.databases) {
    page(d.detail.page.id, root, d.detail.page.title, "database");
    db.databases.push({ ...d.detail.database, workspaceId: ws });
    db.properties.push(...d.detail.properties);
    db.views.push(...d.detail.views);
    if (!input.sampleData) continue;
    for (const r of d.rows) {
      page(r.pageId, d.detail.page.id, r.title, "record");
      db.records.push(r);
      db.blocks.push(...(p.recordBlocks[r.pageId] ?? []));
    }
  }
  if (p.dashboard) {
    page(p.dashboard.page.id, root, p.dashboard.page.title, "dashboard");
    db.dashboards[p.dashboard.page.id] = p.dashboard.layout;
  }
  if (p.calendar) {
    const id = p.calendar.page.id;
    const block = (pageId: string, type: string, data: unknown) =>
      db.blocks.push({ id: crypto.randomUUID(), pageId, parentBlockId: null, type, position: 0, dataJson: JSON.stringify(data), schemaVersion: 2, revision: 1, createdAt: stamp, updatedAt: stamp });
    page(id, root, p.calendar.page.title, "page", "icon:calendar");
    block(id, "calendar", { isCollection: true, calendarId: id, sources: [{ kind: "calendar", pageId: id }], view: "dayGridMonth" });
    for (const e of input.sampleData ? (p.calendar.events as { pageId: string; title: string; data: unknown }[]) : []) {
      page(e.pageId, id, e.title, "page", "icon:calendar");
      block(e.pageId, "calendar_event", e.data);
    }
  }
  return { pageId: root, databasePageIds: p.databases.map((d) => d.detail.page.id), calendarPageId: p.calendar?.page.id ?? null, dashboardPageId: p.dashboard?.page.id ?? null };
}

import { describe, expect, it } from "vitest";
import type { DashboardLayout, DatabaseDetail, Property, Widget } from "../../types";
import { COLS, overlaps } from "./layout";
import { remapLayout, startLayout, usedDatabases, widgetsForDatabase } from "./starters";

const prop = (id: string, type: Property["type"], name = id, options: string[] = []) => ({ id, name, type, position: 0, config: options.length ? { options: options.map((o) => ({ id: `${id}-${o}`, name: o, group: o === "Done" ? "done" : "todo" })) } : {} }) as unknown as Property;
const db = (id: string, props: Property[], views = [{ id: `${id}-v`, name: "All", type: "table" }]) => ({ database: { id }, page: { id: `${id}-p`, title: id }, properties: [prop(`${id}-t`, "title", "Name"), ...props], views }) as unknown as DatabaseDetail;

const full = db("full", [prop("s", "status", "Status", ["Open", "Done"]), prop("d", "date", "Due"), prop("n", "number", "Cost")]);
const bare = db("bare", []);
const dated = db("dated", [prop("when", "date", "When")]);
const boxed = db("boxed", [prop("ok", "checkbox", "Ok"), prop("kind", "select", "Kind", ["A"])]);

const kinds = (l: DashboardLayout) => l.widgets.map((w) => (w.type === "chart" && w.chart?.chartType === "kpi" ? "number" : w.type));
const tidy = (l: DashboardLayout) => {
  for (const w of l.widgets) expect(w.x >= 0 && w.w >= 2 && w.x + w.w <= COLS).toBe(true);
  for (const [i, a] of l.widgets.entries()) for (const b of l.widgets.slice(i + 1)) expect(overlaps(a, b)).toBe(false);
  expect(new Set(l.widgets.map((w) => w.id)).size).toBe(l.widgets.length);
};

describe("starting layouts", () => {
  it("leaves out what a database has no properties for", () => {
    expect(kinds(startLayout("database", [full]))).toEqual(["number", "number", "progress", "chart", "upcoming", "linked_view"]);
    expect(kinds(startLayout("database", [bare]))).toEqual(["number", "linked_view"]);
    expect(kinds(startLayout("database", [dated]))).toEqual(["number", "chart", "upcoming", "linked_view"]);
    expect(kinds(startLayout("project", [full]))).toEqual(["progress", "upcoming", "chart", "linked_view", "text"]);
    expect(kinds(startLayout("project", [boxed]))).toEqual(["progress", "chart", "linked_view", "text"]);
    expect(startLayout("blank", [full]).widgets).toEqual([]);
  });

  it("lists every dated database in Today's coming up", () => {
    expect(kinds(startLayout("today", []))).toEqual(["calendar", "links"]);
    const l = startLayout("today", [full, bare, dated]);
    expect(kinds(l)).toEqual(["calendar", "upcoming", "quick_add", "links"]);
    expect(l.widgets[1].sources).toEqual([{ databaseId: "dated", datePropertyId: "when" }]);
  });

  it("never overlaps", () => {
    for (const d of [full, bare, dated, boxed]) for (const kind of ["database", "today", "project"] as const) tidy(startLayout(kind, [d]));
  });

  it("offers only what a dropped database can become", () => {
    expect(widgetsForDatabase(bare).map((o) => o.label)).toEqual(["Number of records", "Quick add", "All view"]);
    expect(widgetsForDatabase(full).map((o) => o.label)).toContain("Progress");
  });
});

describe("applying a template to other databases", () => {
  const widget = (w: Partial<Widget>): Widget => ({ id: "w", type: "chart", x: 0, y: 0, w: 4, h: 4, databaseId: "full", ...w });
  const other = db("other", [prop("s2", "status", "status", ["done", "Later"]), prop("d2", "date", "Deadline"), prop("x", "text", "Notes")]);

  it("matches properties by name, then by the only one of their type, and drops the rest", () => {
    const layout: DashboardLayout = {
      widgets: [
        widget({ chart: { chartType: "bar", xPropertyId: "s", yPropertyId: "n", aggregation: "sum", sort: "x" }, filter: { op: "and", children: [{ propertyId: "s", operator: "=", value: "s-Done" }, { propertyId: "n", operator: ">", value: 1 }] } }),
        widget({ id: "u", type: "upcoming", datePropertyId: "d", x: 4 }),
        widget({ id: "p", type: "progress", goal: { op: "or", children: [{ propertyId: "s", operator: "=", value: "s-Done" }, { propertyId: "s", operator: "=", value: "s-Open" }] }, x: 8 }),
      ],
      filters: [{ id: "f", propertyName: "Status", type: "option", value: "Done", bindings: { full: { propertyId: "s", optionIds: ["s-Done"] } } }],
    };
    const { layout: out, removed, changed } = remapLayout(layout, { full: { from: full, to: other } });
    const [chart, upcoming, progress] = out.widgets;
    expect(chart.chart).toMatchObject({ xPropertyId: "s2", yPropertyId: null, aggregation: "count" });
    expect(chart.filter).toEqual({ op: "and", children: [{ propertyId: "s2", operator: "=", value: "s2-done" }] });
    expect(upcoming.datePropertyId).toBe("d2");
    expect(progress.goal).toBeNull();
    expect(out.filters[0].bindings).toEqual({ other: { propertyId: "s2", optionIds: ["s2-done"] } });
    expect(out.widgets.every((w) => w.databaseId === "other" && w.id.length > 1)).toBe(true);
    expect([removed, changed]).toEqual([0, 2]);
  });

  it("keeps ids on the same database and leaves out widgets of a database not chosen", () => {
    const layout: DashboardLayout = { widgets: [widget({ type: "linked_view", viewId: "full-v" }), widget({ id: "u", type: "upcoming", databaseId: "gone", sources: [{ databaseId: "full", datePropertyId: "d" }], x: 4 })], filters: [] };
    expect(usedDatabases(layout)).toEqual(["full", "gone"]);
    const same = remapLayout(layout, { full: { from: full, to: full }, gone: { to: null } });
    expect(same.layout.widgets[0].viewId).toBe("full-v");
    // The second database of the list takes the first one's place.
    expect(same.layout.widgets[1]).toMatchObject({ databaseId: "full", datePropertyId: "d", sources: [] });
    expect(remapLayout(layout, { full: { from: full, to: null }, gone: { to: null } }).removed).toBe(2);
  });
});

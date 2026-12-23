import { describe, expect, it } from "vitest";
import { usePreferences } from "../../stores/preferences";
import type { DatabaseDetail, Property, SharedFilter, Widget } from "../../types";
import { bind, calendarWindow, coverage, dateWindow, describe as words, filterFor, filterFromPoint, prefill, resolve, withValue } from "./sharedFilters";

const opts = (prefix: string, ...names: string[]) => names.map((n, i) => ({ id: `${prefix}${i}`, name: n, color: "violet" as const }));
const prop = (databaseId: string, id: string, name: string, type: Property["type"], config: Property["config"] = {}): Property => ({ id, databaseId, name, type, config, position: 0 });
const db = (id: string, properties: Property[]) => ({ database: { id }, page: { title: id.toUpperCase() }, properties, views: [] }) as unknown as DatabaseDetail;
const f = (type: SharedFilter["type"], propertyName: string, value: unknown, more: Partial<SharedFilter> = {}): SharedFilter => ({ id: "f", propertyName, type, value, ...more });
const widget = (id: string, type: Widget["type"], more: Partial<Widget> = {}): Widget => ({ id, type, x: 0, y: 0, w: 4, h: 2, ...more });

const tasks = db("a", [
  prop("a", "status", "Status", "status", { options: opts("a", "To do", "Done") }),
  prop("a", "owner", "Owner", "select", { options: opts("o", "Sam", "Kim") }),
  prop("a", "project", "Project", "relation", { targetDatabaseId: "p" }),
  prop("a", "made", "Made", "created_time"),
]);
const bugs = db("b", [prop("b", "who", "Assignee", "select", { options: opts("w", "Sam") }), prop("b", "tags", "Status", "multi_select", { options: opts("b", "Done") })]);

describe("bindings", () => {
  it("survive renaming a property and an option", () => {
    const bound = bind(f("option", "Status", "Done"), [tasks, bugs]);
    expect(bound.bindings).toEqual({ a: { propertyId: "status", optionIds: ["a1"] }, b: { propertyId: "tags", optionIds: ["b0"] } });
    const renamed = db("a", [prop("a", "status", "Stage", "status", { options: opts("a", "To do", "Finished") })]);
    expect(resolve(bound, "a", renamed.properties).node).toEqual({ propertyId: "status", operator: "=", value: "a1" });
    expect(words(bound, [renamed])).toBe("Stage is Finished");
    expect(bind(bound, [renamed])).toMatchObject({ propertyName: "Stage", value: "Finished" });
  });

  it("keeps a hand-made mapping and off, and matches several options", () => {
    const start = f("option", "Owner", ["Sam", "Kim"], { bindings: { b: { propertyId: "who" } } });
    expect(bind(start, [tasks, bugs]).bindings).toEqual({ a: { propertyId: "owner", optionIds: ["o0", "o1"] }, b: { propertyId: "who", optionIds: ["w0", ""] } });
    expect(filterFor([start], tasks.properties)).toEqual({ op: "or", children: [{ propertyId: "owner", operator: "=", value: "o0" }, { propertyId: "owner", operator: "=", value: "o1" }] });
    const off = f("option", "Owner", "Sam", { bindings: { a: { off: true } } });
    expect(bind(off, [tasks]).bindings).toEqual({ a: { off: true } });
    expect(resolve(off, "a", tasks.properties).state).toBe("off");
  });

  it("falls back to the name when the bound property is gone", () => {
    const stale = f("option", "Status", "Done", { bindings: { a: { propertyId: "deleted", optionIds: ["x"] } } });
    expect(resolve(stale, "a", tasks.properties).property?.id).toBe("status");
    expect(resolve({ ...stale, propertyName: "Gone" }, "a", tasks.properties).state).toBe("missing");
  });

  it("drops the saved id of a value that was swapped out", () => {
    const bound = bind(f("option", "Status", ["Done"]), [tasks]);
    const next = withValue(bound, ["To do"], [tasks]);
    expect(resolve(next, "a", tasks.properties).node).toMatchObject({ value: "a0" });
  });

  it("matches related records only in the database they belong to", () => {
    const one = f("relation", "Project", [{ id: "r1", title: "Atlas", databaseId: "p" }]);
    expect(resolve(one, "a", tasks.properties).node).toEqual({ propertyId: "project", operator: "contains", value: "r1" });
    expect(resolve(one, "c", [prop("c", "x", "Project", "relation", { targetDatabaseId: "other" })]).state).toBe("missing");
    expect(words(one)).toBe("Project is Atlas");
  });
});

describe("dates", () => {
  const range = (value: unknown) => f("date_days", "Made", value);

  it("turns presets into days using the week start", () => {
    // 2026-12-23 is a Wednesday.
    usePreferences.setState({ weekStart: "monday" });
    expect(dateWindow(range({ preset: "this_week" }), "2026-12-23")).toEqual({ start: "2026-12-21", end: "2026-12-27" });
    usePreferences.setState({ weekStart: "sunday" });
    expect(dateWindow(range({ preset: "this_week" }), "2026-12-23")).toEqual({ start: "2026-12-20", end: "2026-12-26" });
    expect(dateWindow(range({ preset: "this_quarter" }), "2026-11-05")).toEqual({ start: "2026-10-01", end: "2026-12-31" });
    expect(dateWindow(range({ preset: "this_month" }), "2026-02-10")).toEqual({ start: "2026-02-01", end: "2026-02-28" });
    expect(dateWindow(range(7), "2026-01-03")).toEqual({ start: "2025-12-27", end: "2026-01-03" });
  });

  it("keeps open ends inclusive in queries", () => {
    expect(resolve(range({ from: "2026-03-01" }), "a", tasks.properties).node).toEqual({ propertyId: "made", operator: "after", value: "2026-02-28" });
    expect(resolve(range({ to: "2026-03-01" }), "a", tasks.properties).node).toEqual({ propertyId: "made", operator: "before", value: "2026-03-02" });
  });

  it("intersects date filters for calendar events", () => {
    expect(calendarWindow([f("option", "Status", "Done")], "2026-12-23")).toBeNull();
    expect(calendarWindow([range({ from: "2026-01-10" }), range({ from: "2026-01-01", to: "2026-02-01" })], "2026-12-23")).toEqual({ start: "2026-01-10", end: "2026-02-01" });
  });
});

describe("what a filter reaches", () => {
  const widgets = [
    widget("1", "chart", { databaseId: "a" }),
    widget("2", "progress", { databaseId: "b" }),
    widget("3", "calendar"),
    widget("4", "chart", { databaseId: "a", ignoreFilters: true }),
    widget("5", "text"),
    widget("6", "quick_add", { databaseId: "a" }),
  ];

  it("counts widgets that read data and says why others are left out", () => {
    const owner = coverage(f("option", "Owner", "Sam"), widgets, [tasks, bugs]);
    expect(owner.applies.map((w) => w.id)).toEqual(["1"]);
    expect(owner.skipped.map((s) => s.why)).toEqual(["B has no matching property", "Calendar events follow date filters only", "It leaves out dashboard filters"]);
    expect(coverage(f("date_days", "Made", 7), widgets, [tasks, bugs]).applies.map((w) => w.id)).toEqual(["1", "3"]);
  });

  it("fills a new record from filters that name one value", () => {
    const filled = prefill([f("option", "Status", ["Done"]), f("option", "Owner", ["Sam", "Kim"]), f("relation", "Project", [{ id: "r1", title: "Atlas" }]), f("date_days", "Made", 7)], tasks);
    expect(filled.map((x) => [x.property.id, x.value, x.label])).toEqual([
      ["status", "a1", "Status is Done"],
      ["project", ["r1"], "Project is Atlas"],
    ]);
    expect(prefill([f("option", "Status", "Done")], bugs)[0].value).toEqual(["b0"]);
    expect(prefill([f("option", "Status", "Done"), f("option", "Status", "To do", { id: "g" })], tasks)).toEqual([]);
  });
});

describe("a clicked point", () => {
  const [status, , project, made] = tasks.properties;

  it("becomes a bound filter", () => {
    expect(filterFromPoint(status, "a1", "Done")).toMatchObject({ type: "option", value: ["Done"], bindings: { a: { propertyId: "status", optionIds: ["a1"] } } });
    expect(filterFromPoint(project, "r1", "Atlas")?.value).toEqual([{ id: "r1", title: "Atlas", databaseId: "p" }]);
    expect(filterFromPoint(status, "__empty", "No value")).toBeNull();
  });

  it("turns date buckets into ranges, weeks as SQLite counts them", () => {
    expect(filterFromPoint(made, "2028-02", "", "month")?.value).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(filterFromPoint(made, "2026-W51", "", "week")?.value).toEqual({ from: "2026-12-21", to: "2026-12-27" });
    expect(filterFromPoint(made, "2026-W00", "", "week")?.value).toEqual({ from: "2026-01-01", to: "2026-01-04" });
    expect(filterFromPoint(made, "2026", "", "year")?.value).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });
});

// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ipc } from "../../lib/ipc";
import { notifyDataChanged } from "../../lib/liveData";
import type { DatabaseDetail, FilterNode, Property, RecordRow, Widget } from "../../types";
import { andFilters } from "../database/extraFilter";
import { UpcomingBody } from "./RecordWidgets";
import { addDays, doneFilter, doneRule, groupByDue, isoDay, missingProperties, openFilter } from "./widgetRules";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const status = { id: "s", name: "Status", type: "status", position: 1, config: { options: [
  { id: "a", name: "To do", group: "todo" }, { id: "b", name: "Done", group: "done" }, { id: "c", name: "Dropped", group: "done" },
] } } as unknown as Property;
const box = { id: "k", name: "Ok", type: "checkbox", position: 2, config: {} } as unknown as Property;
const due = { id: "d", name: "Due", type: "date", position: 3, config: {} } as unknown as Property;
const row = (id: string, start: string, end?: string) => ({ id, pageId: `p-${id}`, title: id, values: { d: { start, end } } }) as unknown as RecordRow;

describe("what counts as done", () => {
  it("prefers a status with a done group over a checkbox", () => {
    expect(doneRule([box, status])?.kind).toBe("status");
    expect(doneRule([box])?.kind).toBe("checkbox");
    expect(doneRule([due])).toBeNull();
  });

  it("treats every option of the done group as finished", () => {
    const rule = doneRule([status])!;
    expect(doneFilter(rule)).toEqual({ op: "or", children: [{ propertyId: "s", operator: "=", value: "b" }, { propertyId: "s", operator: "=", value: "c" }] });
    expect(openFilter(rule)).toEqual({ op: "and", children: [{ propertyId: "s", operator: "!=", value: "b" }, { propertyId: "s", operator: "!=", value: "c" }] });
  });

  it("combines filters without nesting them deeper", () => {
    const leaf = (value: string): FilterNode => ({ propertyId: "s", operator: "=", value });
    const all = andFilters(andFilters({ op: "and", children: [leaf("1"), leaf("2")] }, leaf("3")), { op: "or", children: [leaf("4"), leaf("5")] });
    expect(all).toEqual({ op: "and", children: [leaf("1"), leaf("2"), leaf("3"), { op: "or", children: [leaf("4"), leaf("5")] }] });
  });
});

describe("grouping by due day", () => {
  it("puts late work first and keeps running spans under today", () => {
    const groups = groupByDue([row("next", "2026-12-24"), row("late", "2026-12-20"), row("running", "2026-12-20", "2026-12-26"), row("now", "2026-12-23T09:00")], "d", "2026-12-23");
    expect(groups.map((g) => [g.label, g.rows.map((r) => r.id)])).toEqual([["Overdue", ["late"]], ["Today", ["running", "now"]], ["Tomorrow", ["next"]]]);
  });

  it("counts days across a year's end", () => expect(addDays("2026-12-31", 1)).toBe("2027-01-01"));
});

describe("the Coming up widget", () => {
  let root: Root | undefined;
  afterEach(async () => {
    await act(async () => root?.unmount());
    vi.restoreAllMocks();
  });

  it("shows a record that was finished and then undone elsewhere", async () => {
    let rows = [row("Pack", isoDay(new Date()))];
    vi.spyOn(ipc, "queryRecords").mockImplementation(async () => ({ rows, total: null, nextCursor: null }));
    const detail = { database: { id: "db" }, page: { id: "pg", title: "Tasks" }, properties: [status, due], views: [{ id: "v" }] } as unknown as DatabaseDetail;
    const host = document.createElement("div");
    root = createRoot(host);
    await act(async () => root!.render(<UpcomingBody widget={{ id: "w", type: "upcoming", x: 0, y: 0, w: 4, h: 4 } as Widget} detail={detail} shared={null} />));
    expect(host.textContent).toContain("Pack");
    const changed = () => act(async () => { notifyDataChanged(); await new Promise((r) => setTimeout(r, 220)); });
    rows = [];
    await changed();
    expect(host.textContent).toContain("Nothing due");
    rows = [row("Pack", isoDay(new Date()))];
    await changed();
    expect(host.textContent).toContain("Pack");
  });
});

it("notices when a condition's property was deleted, so nothing is counted wrongly", () => {
  const goal = { propertyId: "gone", operator: "=", value: true } as const;
  const base = { id: "w", type: "progress", x: 0, y: 0, w: 4, h: 2 } as const;
  expect(missingProperties({ ...base, goal }, [{ id: "kept" } as Property])).toBe(true);
  expect(missingProperties({ ...base, goal: { op: "and", children: [{ ...goal, propertyId: "kept" }] } }, [{ id: "kept" } as Property])).toBe(false);
});

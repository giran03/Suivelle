// @vitest-environment jsdom
import { DateTime } from "luxon";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ipc } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { ChartData, ChartSpec, DatabaseDetail, DatabaseRef, Page, Property, RecordRow, SharedFilter, Widget } from "../../types";
import { DashboardContext, ShownInContext, type DashboardInfo } from "./context";
import { differenceText, figureOf, toneOf, trendValues, without } from "./NumberWidget";
import { PageBody } from "./PageWidget";
import { segmentsOf } from "./ProgressWidget";
import { QuickAddBody } from "./QuickAddWidget";
import { RichText, TextBody } from "./TextWidget";
import { eventsAhead } from "./upcomingEvents";
import { UpcomingBody } from "./UpcomingWidget";
import { dueText, isoDay } from "./widgetRules";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const count: ChartSpec = { chartType: "kpi", aggregation: "count", sort: "x" };
const data = (points: ChartData["points"], records = points.reduce((n, p) => n + p.count, 0)): ChartData => ({ points, records, truncated: false });
const status = { id: "s", databaseId: "db", name: "Status", type: "status", position: 1, config: { options: [{ id: "a", name: "To do", group: "todo", color: "gray" }, { id: "b", name: "Done", group: "done", color: "green" }] } } as unknown as Property;
const due = { id: "d", databaseId: "db", name: "Due", type: "date", position: 2, config: {} } as unknown as Property;
const tasks = { database: { id: "db" }, page: { id: "pg", title: "Tasks" }, properties: [status, due], views: [{ id: "v" }] } as unknown as DatabaseDetail;
const widget = (extra: Partial<Widget>) => ({ id: "w", type: "text", x: 0, y: 0, w: 4, h: 4, ...extra }) as Widget;
const info = (extra: Partial<DashboardInfo> = {}): DashboardInfo => ({ pageId: "dash", filters: [], editable: true, refs: [], details: {}, patch: () => {}, filterFor: () => {}, ...extra });

let root: Root | undefined;
let host: HTMLElement;
const mount = async (node: React.ReactNode) => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
};
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("a number", () => {
  it("reads its figure, colour and difference", () => {
    expect(figureOf(count, data([]))).toBe(0);
    expect(figureOf({ ...count, aggregation: "average" }, data([]))).toBeNull();
    expect(toneOf(3, [{ op: ">=", value: 10, tone: "green" }, { op: "<=", value: 5, tone: "red" }])?.tone).toBe("red");
    expect(differenceText(count, 42, 30, 30)).toEqual({ text: "12 more than the 30 days before", direction: 1 });
    expect(differenceText(count, 1, 1, 1)).toEqual({ text: "Same as the day before", direction: 0 });
  });

  it("fills quiet days of a counted trend with zero", () => {
    const points = [{ x: "2026-12-23", group: null, value: 2, count: 2 }, { x: "2026-12-21", group: null, value: 1, count: 1 }];
    expect(trendValues(count, data(points), "2026-12-23", 4)).toEqual([0, 1, 0, 2]);
  });
});

it("splits progress by status, finished first, with a text count for each", () => {
  const points = [{ x: "a", group: null, value: 3, count: 3 }, { x: "b", group: null, value: 1, count: 1 }, { x: null, group: null, value: 2, count: 2 }];
  expect(segmentsOf(data(points), status, "x").map((s) => [s.name, s.count])).toEqual([["Done", 1], ["To do", 3], ["No status", 2]]);
});

it("says how far off a due date is", () => {
  expect(dueText("2027-01-12", "2026-12-23", false)).toMatch(/20 days left$/);
  expect(dueText("2026-12-20", "2026-12-23", false)).toMatch(/3 days late$/);
  expect(dueText("2026-12-20", "2026-12-23", true)).not.toMatch(/late/);
});

it("narrows events to the filtered days", () => {
  const occurrence = (id: string, day: string, next: string) => ({ id, pageId: id, originalDate: day, start: day, end: next, allDay: true });
  const occurrences = [occurrence("one", "2026-12-24", "2026-12-25"), occurrence("two", "2026-12-28", "2026-12-29")];
  const events = occurrences.map((o) => ({ pageId: o.pageId, title: o.pageId, data: {} }));
  const found = eventsAhead({ events, occurrences } as never, "2026-12-23", 14, DateTime.fromISO("2026-12-23T12:00"), { end: "2026-12-25" });
  expect(found.map((e) => e.title)).toEqual(["one"]);
});

it("renders written text as elements, never as HTML, and links only safe addresses", async () => {
  await mount(<RichText source={"# Plan\n- [x] **ship** it\n<img src=x onerror=alert(1)>\n[bad](javascript:alert(1)) [good](https://example.com)"} />);
  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector("h4")?.textContent).toBe("Plan");
  expect(host.querySelector("li strong")?.textContent).toBe("ship");
  expect([...host.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://example.com"]);
  expect(host.textContent).toContain("[bad](javascript:alert(1))");
});

it("edits text in place and leaves with Escape", async () => {
  const patch = vi.fn();
  await mount(
    <DashboardContext.Provider value={info({ patch })}>
      <TextBody widget={widget({ text: "Hello" })} />
    </DashboardContext.Provider>,
  );
  const key = (el: Element, k: string) => act(async () => void el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })));
  await key(host.querySelector(".dw-text")!, "Enter");
  const area = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Hello there");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(patch).toHaveBeenCalledWith("w", { text: "Hello there" });
  await key(area, "Escape");
  expect(host.querySelector("textarea")).toBeNull();
});

it("keeps one database's records when another cannot be read", async () => {
  const row = { id: "r", pageId: "p", title: "Pack", values: { d: { start: isoDay(new Date()) } } } as unknown as RecordRow;
  vi.spyOn(ipc, "queryRecords").mockResolvedValue({ rows: [row], total: null, nextCursor: null });
  vi.spyOn(ipc, "databaseGet").mockRejectedValue({ code: "database", message: "disk error" });
  await mount(
    <DashboardContext.Provider value={info({ refs: [{ id: "other", pageId: "other-page" } as DatabaseRef] })}>
      <UpcomingBody widget={widget({ type: "upcoming", databaseId: "db", sources: [{ databaseId: "other" }] })} detail={tasks} shared={null} />
    </DashboardContext.Provider>,
  );
  expect(host.textContent).toContain("Pack");
  expect(host.textContent).toContain("One database could not be read. disk error");
});

it("fills a new record from the filters, and takes it back on Undo", async () => {
  const create = vi.spyOn(ipc, "recordCreate").mockResolvedValue({ id: "r", pageId: "new-page" } as RecordRow);
  vi.spyOn(ipc, "recordTemplateList").mockResolvedValue([{ id: "t", isDefault: true } as never]);
  const trash = vi.spyOn(ipc, "pageDelete").mockResolvedValue(undefined);
  const filters = [{ id: "f", propertyName: "Status", type: "option", value: "To do" }] as SharedFilter[];
  await mount(
    <DashboardContext.Provider value={info({ filters })}>
      <QuickAddBody widget={widget({ type: "quick_add" })} detail={tasks} />
    </DashboardContext.Provider>,
  );
  expect(host.textContent).toContain("Also sets Status to To do.");
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Milk");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void host.querySelector("form")!.requestSubmit());
  expect(create).toHaveBeenCalledWith({ databaseId: "db", title: "Milk", values: { s: "a" }, templateId: "t" });
  await act(async () => void (await useWorkspace.getState().toast?.undo?.()));
  expect(trash).toHaveBeenCalledWith("new-page");
});

it("shows a page already around it as a link, not inside itself", async () => {
  useWorkspace.setState({ workspace: { id: "ws" } as never });
  vi.spyOn(ipc, "pageGet").mockResolvedValue({ id: "home", workspaceId: "ws", title: "Home", kind: "page", icon: null, deletedAt: null } as Page);
  await mount(
    <ShownInContext.Provider value={["home"]}>
      <DashboardContext.Provider value={info()}>
        <PageBody widget={widget({ type: "page", pageId: "home" })} actions={{ editable: true, settings: () => {}, remove: () => {}, retry: () => {} }} />
      </DashboardContext.Provider>
    </ShownInContext.Provider>,
  );
  expect(host.querySelector("button")?.textContent).toBe("Home");
  expect(host.querySelector(".dw-page-body")).toBeNull();
});

it("links records after creating, which refuses relation values", async () => {
  const create = vi.spyOn(ipc, "recordCreate").mockResolvedValue({ id: "r", pageId: "new-page" } as RecordRow);
  vi.spyOn(ipc, "recordTemplateList").mockResolvedValue([]);
  const set = vi.spyOn(ipc, "recordSetValue").mockResolvedValue({} as RecordRow);
  const project = { id: "p", databaseId: "db", name: "Project", type: "relation", position: 3, config: { targetDatabaseId: "projects" } } as unknown as Property;
  const filters = [{ id: "f", propertyName: "Project", type: "relation", value: [{ id: "atlas", title: "Atlas" }] }] as SharedFilter[];
  await mount(
    <DashboardContext.Provider value={info({ filters })}>
      <QuickAddBody widget={widget({ type: "quick_add" })} detail={{ ...tasks, properties: [project] }} />
    </DashboardContext.Provider>,
  );
  const input = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Milk");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void host.querySelector("form")!.requestSubmit());
  expect(create).toHaveBeenCalledWith({ databaseId: "db", title: "Milk" });
  expect(set).toHaveBeenCalledWith("r", "p", ["atlas"]);
});

it("a comparison leaves other date filters on its property out", () => {
  const date = { propertyId: "d", operator: ">=", value: "2026-01-01" };
  const other = { propertyId: "s", operator: "=", value: "x" };
  expect(without({ op: "and", children: [date, other] }, "d")).toEqual({ op: "and", children: [other] });
  expect(without({ op: "or", children: [date, other] }, "d")).toBeNull();
  expect(without(date, "d")).toBeNull();
});

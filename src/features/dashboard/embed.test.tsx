// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ipc } from "../../lib/ipc";
import { MUTATES_DATABASE } from "../../lib/liveData";
import type { ChartData, ChartSpec, DatabaseDetail, Property } from "../../types";
import { Chart } from "../charts/Chart";
import { readChart, showPoint } from "../charts/ChartView";
import { blocksToDoc, docToBlocks, type BlockRow } from "../editor/convert";
import { nesting } from "./nesting";
import { useRecordsPanel } from "./recordsStore";
import { usedInText } from "./usedIn";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const status = { id: "s", databaseId: "db", name: "Status", type: "status", position: 0, config: { options: [{ id: "a", name: "In progress", color: "blue" }, { id: "b", name: "Done", color: "green" }] } } as unknown as Property;
const spec: ChartSpec = { chartType: "bar", xPropertyId: "s", aggregation: "count", sort: "x" };
const data: ChartData = { points: [{ x: "a", group: null, value: 4, count: 4 }, { x: "b", group: null, value: 1, count: 1 }], truncated: false, records: 5 };

let root: Root | null = null;
let host: HTMLElement;
async function mount(node: React.ReactNode) {
  host = document.body.appendChild(document.createElement("div"));
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  root = createRoot(host);
  await act(async () => root!.render(node));
}
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const key = (el: Element, k: string) => act(async () => void el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));

describe("a chart's numbers as controls", () => {
  it("names each bar, moves with arrows and opens with Enter or Space", async () => {
    const onPoint = vi.fn();
    await mount(<Chart spec={spec} props={[status]} data={data} onPoint={onPoint} />);
    const bars = host.querySelectorAll<SVGElement>("svg [data-point]");
    expect([...bars].map((b) => b.getAttribute("aria-label"))).toEqual(["In progress, 4 records. Show them.", "Done, 1 record. Show it."]);
    expect([...bars].every((b) => b.getAttribute("tabindex") === "0")).toBe(true);
    bars[0].focus();
    await key(bars[0], "ArrowRight");
    expect(document.activeElement).toBe(bars[1]);
    await key(bars[1], "Enter");
    await key(bars[1], " ");
    expect(onPoint).toHaveBeenCalledTimes(2);
    expect(onPoint.mock.calls[0].slice(0, 3)).toEqual([{ x: "b", group: null }, "Done", 1]);
  });

  it("takes one tab stop once there are many", async () => {
    const many = { ...status, config: { options: Array.from({ length: 10 }, (_, i) => ({ id: `o${i}`, name: `Option ${i}` })) } } as unknown as Property;
    const points = Array.from({ length: 10 }, (_, i) => ({ x: `o${i}`, group: null, value: 1, count: 1 }));
    await mount(<Chart spec={spec} props={[many]} data={{ points, truncated: false, records: 10 }} onPoint={() => {}} />);
    expect([...host.querySelectorAll("svg [data-point]")].filter((b) => b.getAttribute("tabindex") === "0")).toHaveLength(1);
  });

  it("changes nothing without onPoint", async () => {
    await mount(<Chart spec={spec} props={[status]} data={data} />);
    expect(host.querySelector("[data-point]")).toBeNull();
    expect(host.querySelector(".chart-plot")!.getAttribute("role")).toBe("img");
  });
});

describe("opening the records behind a point", () => {
  const detail = { database: { id: "db" }, page: { id: "pg" }, properties: [status] } as unknown as DatabaseDetail;
  const open = showPoint({ detail, spec: { ...spec, groupPropertyId: "s2" }, title: "Chart" });
  const event = {} as React.MouseEvent;

  it("drops the split for a whole category and swaps axes for a whole series", () => {
    open({ x: "a", group: null, across: "groups" }, "In progress", 4, event);
    expect(useRecordsPanel.getState().request).toMatchObject({ title: "In progress", expected: 4, query: { chart: { groupPropertyId: null }, point: { x: "a", group: null } } });
    open({ x: null, group: "b", across: "categories" }, "Done", 1, event);
    expect(useRecordsPanel.getState().request!.query).toMatchObject({ chart: { xPropertyId: "s2", groupPropertyId: null }, point: { x: "b", group: null } });
    useRecordsPanel.getState().close();
  });
});

describe("chart requests", () => {
  it("are shared while identical and in flight, and not after", async () => {
    const read = vi.spyOn(ipc, "chartData").mockResolvedValue(data);
    const a = readChart({ databaseId: "db", chart: spec });
    expect(readChart({ databaseId: "db", chart: { ...spec } })).toBe(a);
    void readChart({ databaseId: "db", chart: spec, goal: { propertyId: "s", operator: "=", value: "b" } });
    expect(read).toHaveBeenCalledTimes(2);
    await a;
    await readChart({ databaseId: "db", chart: spec });
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("are not repeated by a dashboard saving its layout", () => {
    expect(MUTATES_DATABASE.test("dashboard_save")).toBe(false);
    expect(MUTATES_DATABASE.test("dashboard_set_placement")).toBe(true);
  });
});

describe("the dashboard block", () => {
  it("survives a round trip through the editor document", () => {
    const row: BlockRow = { id: "b1", parentBlockId: null, type: "dashboard", position: 0, dataJson: JSON.stringify({ pageId: "d1", height: 600 }), schemaVersion: 2 };
    const doc = blocksToDoc([row]);
    expect(doc.content![0]).toMatchObject({ type: "dashboard", attrs: { pageId: "d1", height: 600, blockId: "b1" } });
    const [back] = docToBlocks(doc);
    expect(back).toMatchObject({ id: "b1", type: "dashboard" });
    expect(JSON.parse(back.dataJson)).toEqual({ pageId: "d1", height: 600 });
  });

  it("becomes a link where it would show itself or go too deep", () => {
    expect(nesting([], "page", "dash")).toEqual({ chain: ["page"], blocked: false });
    expect(nesting(["page", "dash"], "dash", "dash").blocked).toBe(true);
    expect(nesting(["page", "dash"], "other", "another").blocked).toBe(true);
    expect(nesting([], "dash", "dash").blocked).toBe(true);
  });
});

it("says which dashboards use something", () => {
  expect(usedInText([])).toBe("");
  expect(usedInText([{ title: "Studio Pulse" }, { title: "Today" }])).toBe("Used in 2 dashboards: Studio Pulse, Today.");
});

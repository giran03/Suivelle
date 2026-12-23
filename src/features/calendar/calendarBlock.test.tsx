// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ipc } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import { CalendarBlock } from "./CalendarBlock";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const calendar = { id: "cal-1", title: "Trip plans", workspaceId: "ws" };
const snapshot = { collections: [calendar], events: [], occurrences: [], truncated: false, invalid: 0 };
const database = {
  database: { id: "db" },
  page: { id: "db-page", title: "Tasks", workspaceId: "ws" },
  properties: [{ id: "due", name: "Due", type: "date" }],
  views: [],
};

let host: HTMLDivElement;
let root: Root;
const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 20))));

beforeEach(() => {
  useWorkspace.setState({ workspace: { id: "ws" } as never, selectedPageId: "other-page", reloadTree: async () => {} });
  vi.spyOn(ipc, "calendarSnapshot").mockResolvedValue(snapshot as never);
  vi.spyOn(ipc, "databaseList").mockResolvedValue([]);
  vi.spyOn(ipc, "databaseGet").mockResolvedValue(database as never);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe("a calendar block with no sources", () => {
  it("offers a choice and attaches nothing by itself", async () => {
    const update = vi.fn();
    await act(async () => root.render(<CalendarBlock raw={{}} update={update} />));
    await settle();
    expect(host.textContent).toContain("Or show one you have");
    expect(host.textContent).toContain("Trip plans");
    expect(update).not.toHaveBeenCalled();
  });

  it("makes a new calendar under the page that holds the block", async () => {
    const create = vi.spyOn(ipc, "calendarCreate").mockResolvedValue({ id: "new", title: "Calendar" } as never);
    const update = vi.fn();
    await act(async () => root.render(<CalendarBlock raw={{}} update={update} hostPageId={() => "host-page"} />));
    await settle();
    await act(async () => host.querySelector("form")!.requestSubmit());
    expect(create).toHaveBeenCalledWith("ws", "Calendar", "host-page");
    expect(update.mock.calls[0][0].sources).toMatchObject([{ kind: "calendar", pageId: "new" }]);
  });

  it("says so, and offers nothing, on a page that cannot be edited", async () => {
    await act(async () => root.render(<CalendarBlock raw={{}} update={vi.fn()} editable={false} />));
    await settle();
    expect(host.textContent).toContain("No calendar chosen.");
    expect(host.querySelector("form")).toBeNull();
  });
});

describe("a calendar block with sources", () => {
  const raw = { sources: [{ kind: "database", pageId: "db-page", propertyId: "due", label: "Tasks · Due" }] };

  it("reads records without a date only once their list is opened", async () => {
    const query = vi.spyOn(ipc, "queryRecords").mockResolvedValue({ rows: [], total: null, nextCursor: null } as never);
    await act(async () => root.render(<CalendarBlock raw={raw} update={vi.fn()} />));
    await settle();
    const undated = () => query.mock.calls.filter(([input]) => !input.range?.from).length;
    expect(query.mock.calls.length).toBeGreaterThan(0);
    expect(undated()).toBe(0);
    const details = host.querySelector("details")!;
    await act(async () => {
      details.open = true;
      details.dispatchEvent(new Event("toggle"));
    });
    await settle();
    expect(undated()).toBe(1);
    // Another month rereads the dated records only.
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Next day"]')!.click());
    await settle();
    expect(undated()).toBe(1);
  });

  it("shows a calendar's current name, not the one copied when it was added", async () => {
    const two = {
      sources: [
        { kind: "calendar", pageId: "cal-1", label: "Old name" },
        { kind: "calendar", pageId: "gone", label: "Removed calendar" },
      ],
    };
    await act(async () => root.render(<CalendarBlock raw={two} update={vi.fn()} />));
    await settle();
    expect(host.textContent).toContain("Trip plans");
    expect(host.textContent).not.toContain("Old name");
    expect(host.textContent).toContain("Removed calendar: This calendar is missing or in the trash.");
  });

  it("names the source that failed and reads it again on request", async () => {
    const query = vi.spyOn(ipc, "queryRecords").mockRejectedValue({ code: "io", message: "Disk busy." });
    await act(async () => root.render(<CalendarBlock raw={raw} update={vi.fn()} />));
    await settle();
    const alert = host.querySelector(".calendar-source-error")!;
    expect(alert.textContent).toContain("Tasks · Due: Disk busy.");
    query.mockResolvedValue({ rows: [], total: null, nextCursor: null } as never);
    await act(async () => alert.querySelector("button")!.click());
    await settle();
    expect(host.querySelector(".calendar-source-error")).toBeNull();
  });
});

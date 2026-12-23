import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ipc } from "../../lib/ipc";
import type { DashboardLayout, Page, Widget } from "../../types";
import { mergeLayouts } from "./merge";
import { acquire, DashboardStore, openDashboard } from "./store";

const w = (id: string, y = 0, extra: Partial<Widget> = {}): Widget => ({ id, type: "text", x: 0, y, w: 4, h: 2, ...extra });
const lay = (...widgets: Widget[]): DashboardLayout => ({ widgets, filters: [] });
const titles = (l: DashboardLayout | null) => l?.widgets.map((x) => `${x.id}:${x.title ?? ""}`);

/** A backend that refuses saves based on an older revision, as the real one does. */
let disk: { layout: DashboardLayout; revision: number; locked: boolean; fail: boolean };

beforeEach(() => {
  vi.useFakeTimers();
  disk = { layout: lay(w("a"), w("b", 2)), revision: 1, locked: false, fail: false };
  vi.spyOn(ipc, "dashboardGet").mockImplementation(async () => ({ page: { locked: disk.locked } as Page, layout: disk.layout, revision: disk.revision, unreadable: false }));
  vi.spyOn(ipc, "dashboardSave").mockImplementation(async (_id, layout, expected) => {
    if (disk.fail) throw { code: "io", message: "disk full" };
    if (expected !== disk.revision) throw { code: "conflict", message: "changed" };
    disk = { ...disk, layout, revision: disk.revision + 1 };
    return { layout, revision: disk.revision };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const opened = async () => {
  const s = new DashboardStore("p");
  await s.load();
  return s;
};
const rename = (s: DashboardStore, id: string, title: string, burst?: string) => s.update({ ...s.state.layout!, widgets: s.state.layout!.widgets.map((x) => (x.id === id ? { ...x, title } : x)) }, { burst });

it("saves shortly after edits stop, once", async () => {
  const s = await opened();
  rename(s, "a", "1");
  rename(s, "a", "12");
  expect(ipc.dashboardSave).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  expect(ipc.dashboardSave).toHaveBeenCalledTimes(1);
  expect(titles(disk.layout)).toEqual(["a:12", "b:"]);
});

it("undoes a burst of typing as one step, and redoes it", async () => {
  const s = await opened();
  rename(s, "a", "P", "a:title");
  rename(s, "a", "Plan", "a:title");
  rename(s, "b", "Next");
  s.undo();
  expect(titles(s.state.layout)).toEqual(["a:Plan", "b:"]);
  s.undo();
  expect(titles(s.state.layout)).toEqual(["a:", "b:"]);
  expect(s.state.canUndo).toBe(false);
  s.redo();
  await s.flush();
  expect(titles(disk.layout)).toEqual(["a:Plan", "b:"]);
});

it("keeps both sides when something else saved first", async () => {
  const s = await opened();
  rename(s, "a", "mine");
  disk = { ...disk, revision: 2, layout: lay(w("a"), w("b", 2, { title: "theirs" }), w("c", 4)) };
  expect(await s.flush()).toBe(true);
  expect(titles(disk.layout)).toEqual(["a:mine", "b:theirs", "c:"]);
});

it("keeps unsaved edits when a save fails, and saves them on retry", async () => {
  const s = await opened();
  disk.fail = true;
  rename(s, "a", "kept");
  expect(await s.flush()).toBe(false);
  expect(s.state.saveError).toBe("disk full");
  disk.fail = false;
  expect(await s.flush()).toBe(true);
  expect(s.state.saveError).toBeNull();
  expect(titles(disk.layout)).toEqual(["a:kept", "b:"]);
});

it("cannot change a locked layout, and keeps its filters temporary", async () => {
  disk.locked = true;
  const s = await opened();
  rename(s, "a", "no");
  s.setFilters([{ id: "f", propertyName: "Status", type: "option", value: "Done" }]);
  await s.flush();
  expect(titles(s.state.layout)).toEqual(["a:", "b:"]);
  expect(s.state.temporary).toHaveLength(1);
  expect(ipc.dashboardSave).not.toHaveBeenCalled();
});

it("shares one copy between everything showing the same dashboard", async () => {
  const one = acquire("shared");
  const two = acquire("shared");
  expect(one.store).toBe(two.store);
  one.release();
  one.release();
  await vi.advanceTimersByTimeAsync(0);
  expect(openDashboard("shared")).toBe(two.store);
  two.release();
  await vi.advanceTimersByTimeAsync(0);
  expect(openDashboard("shared")).toBeUndefined();
});

it("merges by widget", () => {
  const base = lay(w("a"), w("b", 2), w("c", 4));
  // Mine removes b and edits a. Theirs edits b (which wins over my removal) and removes c.
  const out = mergeLayouts(base, lay(w("a", 0, { title: "x" }), w("c", 4)), lay(w("a", 0, { title: "y" }), w("b", 2, { title: "z" })));
  expect(titles(out)).toEqual(["a:x", "b:z"]);
});

it("refuses a widget or filter over the limit instead of making every later save fail", async () => {
  disk.layout = lay(...Array.from({ length: 40 }, (_, i) => w(`w${i}`, i * 2)));
  const s = await opened();
  expect(s.update({ ...s.state.layout!, widgets: [...s.state.layout!.widgets, w("extra", 90)] })).toBe(false);
  expect(s.state.layout!.widgets).toHaveLength(40);
  const f = (i: number) => ({ id: `f${i}`, propertyName: `P${i}`, type: "checkbox" as const, operator: "=", value: true });
  s.setFilters(Array.from({ length: 8 }, (_, i) => f(i)));
  s.setTemporary(Array.from({ length: 9 }, (_, i) => f(i)));
  expect(s.state.temporary).toBeNull();
});

it("shows a temporary filter as it was saved", async () => {
  const s = await opened();
  const f = { id: "f", propertyName: "Done", type: "checkbox" as const, operator: "=", value: true };
  s.setTemporary([f]);
  s.keepFilter({ ...f, value: false });
  expect(s.state.temporary?.[0].value).toBe(false);
  expect(s.state.layout?.filters[0].value).toBe(false);
});

it("a removed widget stays removed when the backend wrote it with its own empty values", () => {
  const mine = w("n", 4, { title: "New" });
  const theirs = { title: "New", databaseId: null, tools: false, ...w("n", 4) } as Widget;
  expect(mergeLayouts(lay(w("a"), mine), lay(w("a")), lay(w("a"), { ...theirs, title: "New" })).widgets.map((x) => x.id)).toEqual(["a"]);
});

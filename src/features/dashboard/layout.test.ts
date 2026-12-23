import { expect, it } from "vitest";
import type { Widget } from "../../types";
import { besideSlot, collapse, columnsFor, drop, minimumOf, overlaps, place, reflow, sectionStep, settle, slotFor, tidy } from "./layout";

const w = (id: string, x: number, y: number, ww: number, h: number, extra: Partial<Widget> = {}): Widget => ({ id, type: "text", x, y, w: ww, h, ...extra });
const sec = (id: string, y: number) => w(id, 0, y, 12, 1, { type: "section" });
const pos = (list: Widget[]) => Object.fromEntries(list.map((x) => [x.id, [x.x, x.y, x.w, x.h]]));
const clear = (list: Widget[]) => list.every((p) => list.every((q) => p === q || !overlaps(p, q)));

it("puts a new widget in the first gap that fits", () => {
  const list = [w("a", 0, 0, 4, 3), w("b", 8, 0, 4, 3), w("c", 0, 3, 12, 2)];
  expect(slotFor(list, 4, 2)).toEqual({ x: 4, y: 0, w: 4, h: 2 });
  expect(slotFor(list, 6, 2)).toEqual({ x: 0, y: 5, w: 6, h: 2 });
  expect(besideSlot(list, list[0])).toMatchObject({ x: 4, y: 0 });
  expect(besideSlot(list, list[2])).toMatchObject({ x: 0, y: 5 });
});

it("swaps two widgets of the same size", () => {
  const list = [w("a", 0, 0, 4, 2), w("b", 4, 0, 4, 2), w("c", 8, 0, 4, 2)];
  expect(pos(drop(list, "a", { x: 7, y: 0, w: 4, h: 2 }))).toEqual({ a: [8, 0, 4, 2], b: [4, 0, 4, 2], c: [0, 0, 4, 2] });
});

it("leaves no gap where the dragged widget came from or went to", () => {
  const out = place([w("a", 0, 0, 12, 2), w("b", 0, 2, 12, 2)], "a", { x: 0, y: 30, w: 12, h: 2 });
  expect(pos(out)).toEqual({ a: [0, 2, 12, 2], b: [0, 0, 12, 2] });
});

it("closes gaps when tidied, in reading order and within sections", () => {
  const out = tidy([w("a", 0, 0, 4, 2), w("b", 8, 0, 4, 2), w("c", 0, 2, 4, 2), sec("s", 4), w("d", 6, 5, 6, 2)]);
  expect(pos(out)).toEqual({ a: [0, 0, 4, 2], b: [4, 0, 4, 2], c: [8, 0, 4, 2], s: [0, 2, 12, 1], d: [0, 3, 6, 2] });
});

it("keeps widgets in their section", () => {
  // Without sections, b would rise into the gap beside a.
  const out = settle([w("a", 0, 0, 6, 2), sec("s", 2), w("b", 6, 9, 6, 2)]);
  expect(pos(out)).toEqual({ a: [0, 0, 6, 2], s: [0, 2, 12, 1], b: [6, 3, 6, 2] });
});

const two = [w("top", 0, 0, 12, 1), sec("s1", 1), w("a", 0, 2, 6, 3), sec("s2", 5), w("b", 0, 6, 6, 2)];

it("moves a section with its widgets, below the ones that have none", () => {
  const out = place(two, "s2", { x: 0, y: 1, w: 12, h: 1 });
  expect(pos(out)).toMatchObject({ top: [0, 0, 12, 1], s2: [0, 1, 12, 1], b: [0, 2, 6, 2], s1: [0, 4, 12, 1], a: [0, 5, 6, 3] });
  expect(place(two, "s2", { x: 0, y: 0, w: 12, h: 1 })[0].y).toBe(0);
  const down = place(two, "s1", { x: 0, y: sectionStep(two, "s1", 1), w: 12, h: 1 });
  expect(pos(down)).toMatchObject({ s2: [0, 1, 12, 1], s1: [0, 4, 12, 1] });
  const back = place(down, "s1", { x: 0, y: sectionStep(down, "s1", -1), w: 12, h: 1 });
  expect(pos(back)).toEqual(pos(two));
});

it("lets an empty section take over the widgets below where it lands", () => {
  const out = place([w("a", 0, 0, 12, 2), w("b", 0, 2, 12, 2), sec("s", 4)], "s", { x: 0, y: 2, w: 12, h: 1 });
  expect(pos(out)).toEqual({ a: [0, 0, 12, 2], s: [0, 2, 12, 1], b: [0, 3, 12, 2] });
});

it("hides what is in a collapsed section and moves the rest up", () => {
  expect(pos(collapse(two, new Set(["s1"])))).toEqual({ top: [0, 0, 12, 1], s1: [0, 1, 12, 1], s2: [0, 2, 12, 1], b: [0, 3, 6, 2] });
  expect(collapse(two, new Set())).toBe(two);
});

it("fits six columns with small widgets in pairs, and one column in reading order", () => {
  const list = [w("n1", 0, 0, 3, 2), w("n2", 3, 0, 3, 2), w("n3", 6, 0, 3, 2), w("big", 0, 2, 8, 4), w("side", 8, 2, 4, 4)];
  const six = reflow(list, 6);
  expect(pos(six)).toEqual({ n1: [0, 0, 3, 2], n2: [3, 0, 3, 2], n3: [0, 2, 6, 2], big: [0, 4, 6, 4], side: [0, 8, 6, 4] });
  expect(clear(six)).toBe(true);
  expect(clear(reflow([w("a", 0, 0, 3, 2), w("b", 3, 0, 3, 5), w("c", 6, 0, 3, 2), w("d", 9, 0, 3, 9), w("e", 0, 9, 12, 1)], 6))).toBe(true);
  expect(reflow(list, 1).map((x) => x.y)).toEqual([0, 2, 4, 6, 10]);
  expect(reflow(list, 12)).toBe(list);
  expect([columnsFor(1200), columnsFor(630), columnsFor(320)]).toEqual([12, 6, 1]);
});

it("keeps charts readable but does not force small old ones to grow", () => {
  expect(minimumOf(w("c", 0, 0, 6, 5, { type: "chart" }))).toEqual([3, 3]);
  expect(minimumOf(w("c", 0, 0, 2, 2, { type: "chart" }))).toEqual([2, 2]);
});

import { describe, expect, it } from "vitest";
import type { CanvasItem } from "../../../types";
import { chooseFit, frameMembership, layoutLayered, planAutoFit, separateBlocks } from "./autoFit";

const item = (id: string, x: number, y: number, w: number, h: number, extra: Partial<CanvasItem> = {}): CanvasItem => ({
  id,
  kind: "note",
  recordId: null,
  text: "",
  attachmentHash: null,
  x,
  y,
  w,
  h,
  z: 0,
  color: null,
  ...extra,
});

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

describe("separateBlocks", () => {
  it("leaves a tidy layout alone", () => {
    const out = separateBlocks([
      { id: "a", x: 0, y: 0, w: 100, h: 100, fixed: false },
      { id: "b", x: 140, y: 0, w: 100, h: 100, fixed: false },
    ]);
    expect(out.size).toBe(0);
  });

  it("pushes an overlapped card down by the shortest way and cascades the column", () => {
    const out = separateBlocks([
      { id: "a", x: 0, y: 0, w: 200, h: 300, fixed: false },
      { id: "b", x: 0, y: 200, w: 200, h: 100, fixed: false },
      { id: "c", x: 0, y: 324, w: 200, h: 100, fixed: false },
      { id: "side", x: 260, y: 0, w: 200, h: 100, fixed: false },
    ]);
    expect(out.get("b")).toEqual({ x: 0, y: 324 });
    expect(out.get("c")).toEqual({ x: 0, y: 448 });
    expect(out.has("side")).toBe(false);
  });

  it("never moves fixed blocks", () => {
    const out = separateBlocks([
      { id: "lock", x: 0, y: 50, w: 200, h: 200, fixed: true },
      { id: "a", x: 0, y: 0, w: 200, h: 100, fixed: false },
    ]);
    expect(out.has("lock")).toBe(false);
    const a = { ...out.get("a")!, w: 200, h: 100 };
    expect(overlaps(a, { x: 0, y: 50, w: 200, h: 200 })).toBe(false);
  });
});

describe("planAutoFit", () => {
  it("grows a card and makes room below it", () => {
    const items = [item("a", 0, 0, 200, 120), item("b", 0, 150, 200, 120)];
    const plan = planAutoFit(items, new Map([["a", { w: 200, h: 300 }]]));
    expect(plan.boxes.get("a")).toEqual({ x: 0, y: 0, w: 200, h: 300 });
    expect(plan.boxes.get("b")!.y).toBe(324);
    expect(plan.resized).toEqual(new Set(["a"]));
    expect(plan.moved).toEqual(new Set(["b"]));
  });

  it("fits a frame snugly around its tidied children and moves them together", () => {
    const frame = item("f", 0, 0, 800, 600, { kind: "frame" });
    const kids = [item("k1", 100, 200, 200, 120, { parentId: "f" }), item("k2", 150, 250, 200, 120, { parentId: "f" })];
    const plan = planAutoFit([frame, ...kids], new Map());
    const boxes = new Map([frame, ...kids].map((i) => [i.id, plan.boxes.get(i.id) ?? i]));
    const k1 = boxes.get("k1")!;
    const k2 = boxes.get("k2")!;
    const f = boxes.get("f")!;
    expect(overlaps(k1, k2)).toBe(false);
    expect(k1.x).toBe(f.x + 28);
    expect(Math.min(k1.y, k2.y)).toBe(f.y + 52);
    expect(f.w).toBeLessThan(800);
    for (const k of [k1, k2]) {
      expect(k.x + k.w).toBeLessThanOrEqual(f.x + f.w);
      expect(k.y + k.h).toBeLessThanOrEqual(f.y + f.h);
    }
  });

  it("pushes a loose card out of a frame that grew over it, carrying nothing else", () => {
    const frame = item("f", 0, 0, 260, 220, { kind: "frame" });
    const kid = item("k", 28, 52, 200, 120, { parentId: "f" });
    const loose = item("l", 0, 260, 200, 100);
    const plan = planAutoFit([frame, kid, loose], new Map([["k", { w: 200, h: 320 }]]));
    const f = plan.boxes.get("f")!;
    const l = plan.boxes.get("l")!;
    expect(f.h).toBe(52 + 320 + 28);
    expect(overlaps(f, { ...l })).toBe(false);
  });

  it("ignores ink, labels, archived and locked items' sizes", () => {
    const items = [
      item("ink", 0, 0, 400, 400, { kind: "ink" }),
      item("label", 10, 10, 80, 30, { metaJson: JSON.stringify({ role: "label" }) }),
      item("gone", 0, 0, 200, 200, { archivedAt: "2026-01-01" }),
      item("locked", 0, 0, 100, 100, { locked: true }),
    ];
    const plan = planAutoFit(items, new Map([["locked", { w: 300, h: 300 }]]));
    expect(plan.boxes.size).toBe(0);
  });
});

describe("frameMembership", () => {
  it("uses parentId, then the smallest frame holding the center", () => {
    const big = item("big", 0, 0, 1000, 1000, { kind: "frame" });
    const small = item("small", 100, 100, 300, 300, { kind: "frame" });
    const m = frameMembership([big, small, item("a", 150, 150, 100, 100), item("b", 600, 600, 100, 100), item("c", 150, 150, 50, 50, { parentId: "big" })]);
    expect(m.get("a")).toBe("small");
    expect(m.get("b")).toBe("big");
    expect(m.get("c")).toBe("big");
  });
});

describe("chooseFit", () => {
  const rule = { minW: 140, minH: 72, maxH: 480, aspect: 1.3, widths: [200, 240, 280, 320, 380], minShapeRatio: 0.5 };

  it("keeps a deliberate width and grows to show the content", () => {
    expect(chooseFit({ w: 240, h: 120 }, () => 200, rule)).toEqual({ w: 240, h: 200 });
  });

  it("widens a cramped card instead of making it a tall strip", () => {
    // Content area of ~60 000 px²: tall at narrow widths.
    const fit = chooseFit({ w: 140, h: 120 }, (w) => 60000 / w, rule);
    expect(fit.w).toBeGreaterThan(140);
    expect(fit.h).toBeLessThanOrEqual(480);
  });

  it("leaves modest slack but reclaims a mostly empty card, keeping a note shape", () => {
    expect(chooseFit({ w: 200, h: 120 }, () => 90, rule)).toEqual({ w: 200, h: 120 });
    expect(chooseFit({ w: 200, h: 400 }, () => 60, rule)).toEqual({ w: 200, h: 100 });
  });

  it("dynamically resizes a page card width when aspect ratio drifts or content overflows horizontally", () => {
    const pageRule = { minW: 240, minH: 140, maxH: 760, aspect: 0.9, widths: [280, 340, 420, 520, 640], comfortFactor: 1.8 };
    // Too wide and short for a tiny page -> narrows down toward a better card proportion
    const narrowed = chooseFit({ w: 640, h: 300 }, () => 160, pageRule);
    expect(narrowed.w).toBeLessThan(640);
    // Narrow page with horizontal overflow (e.g. table/code block) -> widens until it fits
    const widened = chooseFit(
      { w: 280, h: 320 },
      () => 300,
      pageRule,
      (w) => w < 420,
    );
    expect(widened.w).toBeGreaterThanOrEqual(420);
  });
});

describe("planAutoFit arrange mode", () => {
  it("packs scattered items compactly with no overlaps and groups connected items together", () => {
    const items = [
      item("paper", 0, 120, 260, 360, { kind: "paper" }),
      item("note1", 400, 0, 180, 90),
      item("frame", 500, 220, 400, 420, { kind: "frame" }),
      item("note2", 950, 100, 180, 90),
      item("bigpage", 920, 520, 480, 500, { kind: "page" }),
      item("tinypage", 1800, 300, 240, 180, { kind: "page" }),
    ];
    const edges = [
      { id: "e1", fromItem: "paper", toItem: "note1", label: "" },
      { id: "e2", fromItem: "note1", toItem: "frame", label: "" },
    ];
    const plan = planAutoFit(items, new Map(), { arrange: true, edges });
    const placed = items.map((i) => ({ id: i.id, ...(plan.boxes.get(i.id) ?? i) }));

    // Zero overlaps anywhere
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        expect(overlaps(placed[i], placed[j])).toBe(false);
      }
    }
    // Overall span is much tighter than the original 2040px width
    const maxX = Math.max(...placed.map((b) => b.x + b.w));
    const minX = Math.min(...placed.map((b) => b.x));
    expect(maxX - minX).toBeLessThan(2040);
    // Anchored at original top-left
    expect(minX).toBe(0);
    expect(Math.min(...placed.map((b) => b.y))).toBe(0);

    // Connected cards (paper, note1, frame) sit horizontally on one row, vertically centered together
    const connected = ["paper", "note1", "frame"].map((id) => placed.find((b) => b.id === id)!);
    const centers = connected.map((b) => b.y + b.h / 2);
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1);
    const sortedX = [...connected].sort((a, b) => a.x - b.x);
    expect(sortedX[1].x).toBeGreaterThanOrEqual(sortedX[0].x + sortedX[0].w + 96);
    expect(sortedX[2].x).toBeGreaterThanOrEqual(sortedX[1].x + sortedX[1].w + 96);
  });

  it("arranges unlocked children inside a frame into clean rows", () => {
    const frame = item("f", 0, 0, 900, 700, { kind: "frame" });
    const kids = [
      item("a", 40, 80, 200, 120, { parentId: "f" }),
      item("b", 600, 90, 200, 120, { parentId: "f" }),
      item("c", 100, 400, 200, 120, { parentId: "f" }),
    ];
    const plan = planAutoFit([frame, ...kids], new Map(), { arrange: true });
    const placed = kids.map((k) => ({ id: k.id, ...(plan.boxes.get(k.id) ?? k) }));
    const f = plan.boxes.get("f")!;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        expect(overlaps(placed[i], placed[j])).toBe(false);
      }
    }
    // Frame shrinks to wrap the tidied children
    expect(f.w).toBeLessThan(900);
    expect(f.h).toBeLessThan(700);
  });

  it("layers branching and merging edges top-to-bottom inside a frame, centered horizontally", () => {
    const kids = [
      item("root", 0, 0, 260, 120, { parentId: "f" }),
      item("a", 0, 0, 240, 120, { parentId: "f" }),
      item("b", 0, 0, 240, 120, { parentId: "f" }),
      item("merge", 0, 0, 260, 120, { parentId: "f" }),
    ];
    const edges = [
      { id: "e1", fromItem: "root", toItem: "a", label: "" },
      { id: "e2", fromItem: "root", toItem: "b", label: "" },
      { id: "e3", fromItem: "a", toItem: "merge", label: "" },
      { id: "e4", fromItem: "b", toItem: "merge", label: "" },
    ];
    const res = layoutLayered(kids, edges, { x: 28, y: 52 });
    expect(res).not.toBeNull();
    const root = res!.pos.get("root")!;
    const a = res!.pos.get("a")!;
    const b = res!.pos.get("b")!;
    const merge = res!.pos.get("merge")!;
    // root above branches, branches side by side, merge below branches
    expect(a.y).toBe(b.y);
    expect(a.y).toBeGreaterThanOrEqual(root.y + 120 + 68);
    expect(merge.y).toBeGreaterThanOrEqual(a.y + 120 + 68);
    expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(240 + 44);
    // root and merge centered horizontally
    expect(root.x).toBe(merge.x);
    expect(root.x + 130).toBeCloseTo((Math.min(a.x, b.x) + Math.max(a.x, b.x) + 240) / 2, 0);

    // Cross-frame connected phases align top-to-top horizontally in topological order
    const f1 = item("f1", 600, 100, 320, 400, { kind: "frame" });
    const k1 = item("k1", 628, 152, 260, 120, { parentId: "f1" });
    const f2 = item("f2", 0, 200, 320, 500, { kind: "frame" });
    const k2 = item("k2", 28, 252, 260, 120, { parentId: "f2" });
    const plan = planAutoFit([f1, k1, f2, k2], new Map(), {
      arrange: true,
      edges: [{ id: "cross", fromItem: "k1", toItem: "k2", label: "" }],
    });
    const pf1 = plan.boxes.get("f1") ?? f1;
    const pf2 = plan.boxes.get("f2") ?? f2;
    expect(pf1.y).toBe(pf2.y);
    expect(pf2.x).toBeGreaterThanOrEqual(pf1.x + pf1.w + 112);
  });
});

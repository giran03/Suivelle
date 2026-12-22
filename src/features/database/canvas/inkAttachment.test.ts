import { describe, expect, it } from "vitest";
import type { CanvasItem } from "../../../types";
import type { InkStroke } from "../../ink/inkEngine";
import {
  buildInkMetaJson,
  collectAttachedInkDeleteOps,
  collectAttachedInkDuplicateOps,
  collectAttachedInkMoveOps,
  findInkHost,
  findInkOccluders,
  parseInkScrollAnchor,
  scrollAnchorOffset,
  splitStrokeByCards,
  translateInkItem,
} from "./inkAttachment";

function mkItem(overrides: Partial<CanvasItem> & Pick<CanvasItem, "id" | "kind">): CanvasItem {
  return {
    recordId: null,
    text: "",
    attachmentHash: null,
    x: 0,
    y: 0,
    w: 200,
    h: 150,
    z: 1,
    color: null,
    ...overrides,
  };
}

function mkStroke(id: string, pts: Array<[number, number]>): InkStroke {
  return {
    id,
    tool: "pen",
    color: "ink",
    width: 3,
    points: pts.map(([x, y], i) => [x, y, 0.5, 0, 0, i * 16]),
  };
}

function mkInkItem(id: string, stroke: InkStroke, parentId: string | null = null): CanvasItem {
  return mkItem({
    id,
    kind: "ink",
    x: 10,
    y: 10,
    w: 50,
    h: 50,
    z: 5,
    parentId,
    metaJson: JSON.stringify({ strokes: [stroke] }),
  });
}

describe("findInkHost", () => {
  it("attaches to the topmost non-frame card containing the stroke start", () => {
    const frame = mkItem({ id: "frame-1", kind: "frame", x: 0, y: 0, w: 600, h: 500, z: 0 });
    const pageLow = mkItem({ id: "page-1", kind: "page", x: 50, y: 50, w: 300, h: 300, z: 2 });
    const noteHigh = mkItem({ id: "note-1", kind: "note", x: 100, y: 100, w: 200, h: 150, z: 4 });
    const stroke = mkStroke("s1", [
      [120, 120],
      [160, 140],
    ]);

    expect(findInkHost([stroke], [frame, pageLow, noteHigh])).toBe("note-1");
  });

  it("attaches when >=50% of points are inside a card even if start is slightly outside", () => {
    const page = mkItem({ id: "page-1", kind: "page", x: 100, y: 100, w: 200, h: 200, z: 2 });
    const stroke = mkStroke("s1", [
      [95, 120],
      [110, 120],
      [150, 120],
    ]);

    expect(findInkHost([stroke], [page])).toBe("page-1");
  });

  it("returns null when drawn on empty canvas", () => {
    const page = mkItem({ id: "page-1", kind: "page", x: 100, y: 100, w: 200, h: 200, z: 2 });
    const stroke = mkStroke("s1", [
      [10, 10],
      [30, 30],
    ]);

    expect(findInkHost([stroke], [page])).toBeNull();
  });
});

describe("attached ink cascade ops", () => {
  it("translates attached ink x, y, and stroke points when host moves", () => {
    const ink = mkInkItem(
      "ink-1",
      mkStroke("s1", [
        [110, 120],
        [140, 150],
      ]),
      "page-1",
    );
    const otherInk = mkInkItem("ink-2", mkStroke("s2", [[10, 10]]), "page-2");
    const deltas = new Map([["page-1", { dx: 30, dy: -15 }]]);

    const ops = collectAttachedInkMoveOps(deltas, [ink, otherInk]);
    expect(ops).toHaveLength(1);
    const updated = (ops[0] as { op: "upsert_item"; item: CanvasItem }).item;
    expect(updated.x).toBe(40);
    expect(updated.y).toBe(-5);
    expect(updated.parentId).toBe("page-1");
    const parsed = JSON.parse(updated.metaJson || "{}") as { strokes: InkStroke[] };
    expect(parsed.strokes[0].points[0].slice(0, 2)).toEqual([140, 105]);
    expect(parsed.strokes[0].points[1].slice(0, 2)).toEqual([170, 135]);
  });

  it("deletes attached ink when host card is deleted", () => {
    const ink1 = mkInkItem("ink-1", mkStroke("s1", [[10, 10]]), "page-1");
    const ink2 = mkInkItem("ink-2", mkStroke("s2", [[20, 20]]), "page-2");

    const ops = collectAttachedInkDeleteOps(new Set(["page-1"]), [ink1, ink2]);
    expect(ops).toEqual([{ op: "delete_item", id: "ink-1" }]);
  });

  it("clones attached ink with new item/stroke IDs and new parentId when host is duplicated", () => {
    const ink1 = mkInkItem("ink-1", mkStroke("s1", [[100, 100]]), "page-1");
    const idMap = new Map([["page-1", "page-1-copy"]]);

    const ops = collectAttachedInkDuplicateOps(idMap, [ink1], 10, 24);
    expect(ops).toHaveLength(1);
    const copy = (ops[0] as { op: "upsert_item"; item: CanvasItem }).item;
    expect(copy.id).not.toBe("ink-1");
    expect(copy.parentId).toBe("page-1-copy");
    expect(copy.x).toBe(34);
    expect(copy.y).toBe(34);
    expect(copy.z).toBe(10);
    const parsed = JSON.parse(copy.metaJson || "{}") as { strokes: InkStroke[] };
    expect(parsed.strokes[0].id).not.toBe("s1");
    expect(parsed.strokes[0].points[0].slice(0, 2)).toEqual([124, 124]);
  });
});

describe("splitStrokeByCards", () => {
  it("cuts a stroke at a card edge into an attached piece and an unattached outside piece", () => {
    const page = mkItem({ id: "page-1", kind: "page", x: 0, y: 0, w: 100, h: 100, z: 2 });
    const stroke = mkStroke("s1", [
      [50, 50],
      [150, 50],
    ]);

    const pieces = splitStrokeByCards(stroke, [page]);
    expect(pieces).toHaveLength(2);
    expect(pieces[0].parentId).toBe("page-1");
    expect(pieces[0].stroke.id).toBe("s1");
    expect(pieces[0].stroke.points.map((p) => p.slice(0, 2))).toEqual([
      [50, 50],
      [100, 50],
    ]);

    expect(pieces[1].parentId).toBeNull();
    expect(pieces[1].stroke.id).not.toBe("s1");
    expect(pieces[1].stroke.points.map((p) => p.slice(0, 2))).toEqual([
      [100, 50],
      [150, 50],
    ]);
  });

  it("splits across empty canvas and multiple adjacent cards", () => {
    const noteA = mkItem({ id: "note-a", kind: "note", x: 100, y: 0, w: 100, h: 100, z: 2 });
    const noteB = mkItem({ id: "note-b", kind: "note", x: 200, y: 0, w: 100, h: 100, z: 3 });
    const stroke = mkStroke("s1", [
      [50, 50],
      [350, 50],
    ]);

    const pieces = splitStrokeByCards(stroke, [noteA, noteB]);
    expect(pieces.map((p) => p.parentId)).toEqual([null, "note-a", "note-b", null]);
    expect(pieces[1].stroke.points.map((p) => p.slice(0, 2))).toEqual([
      [100, 50],
      [200, 50],
    ]);
    expect(pieces[2].stroke.points.map((p) => p.slice(0, 2))).toEqual([
      [200, 50],
      [300, 50],
    ]);
  });

  it("does not cut strokes along background frame borders", () => {
    const frame = mkItem({ id: "frame-1", kind: "frame", x: 0, y: 0, w: 100, h: 100, z: 0 });
    const stroke = mkStroke("s1", [
      [50, 50],
      [140, 50],
    ]);

    const pieces = splitStrokeByCards(stroke, [frame]);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].parentId).toBe("frame-1");
  });
});

describe("findInkOccluders", () => {
  it("occludes attached strokes beneath higher-z cards while ignoring frames and lower-z cards", () => {
    const frame = mkItem({ id: "frame-1", kind: "frame", x: 0, y: 0, w: 500, h: 500, z: 10 });
    const lowCard = mkItem({ id: "note-low", kind: "note", x: 0, y: 0, w: 200, h: 200, z: 1 });
    const parentPage = mkItem({ id: "page-1", kind: "page", x: 0, y: 0, w: 200, h: 200, z: 2 });
    const highPaper = mkItem({ id: "paper-high", kind: "paper", x: 50, y: 50, w: 200, h: 200, z: 3 });
    const stroke = mkStroke("s1", [
      [20, 60],
      [120, 60],
    ]);
    const ink = mkInkItem("ink-1", stroke, "page-1");
    ink.z = 10; // Even if ink.z is numerically higher, parent's z (2) < highPaper.z (3)

    const items = [frame, lowCard, parentPage, highPaper, ink];
    const byId = new Map(items.map((i) => [i.id, i]));
    const indexById = new Map(items.map((i, idx) => [i.id, idx]));

    const occluders = findInkOccluders(ink, { x: 20, y: 55, w: 100, h: 10 }, items, byId, indexById);
    expect(occluders.map((o) => o.id)).toEqual(["paper-high"]);
  });

  it("tracks liveDrag offsets when an occluding card is dragged over a stroke", () => {
    const parentPage = mkItem({ id: "page-1", kind: "page", x: 0, y: 0, w: 200, h: 200, z: 2 });
    const highPaper = mkItem({ id: "paper-high", kind: "paper", x: 300, y: 0, w: 200, h: 200, z: 3 });
    const stroke = mkStroke("s1", [
      [20, 60],
      [120, 60],
    ]);
    const ink = mkInkItem("ink-1", stroke, "page-1");
    const items = [parentPage, highPaper, ink];
    const byId = new Map(items.map((i) => [i.id, i]));
    const indexById = new Map(items.map((i, idx) => [i.id, idx]));

    expect(findInkOccluders(ink, { x: 20, y: 55, w: 100, h: 10 }, items, byId, indexById)).toEqual([]);

    const occludersDuringDrag = findInkOccluders(
      ink,
      { x: 20, y: 55, w: 100, h: 10 },
      items,
      byId,
      indexById,
      { movingIds: new Set(["paper-high"]), dx: -220, dy: 0 },
    );
    expect(occludersDuringDrag.map((o) => o.id)).toEqual(["paper-high"]);
  });

  it("breaks equal-z ties consistently with DOM order and falls back safely on dangling parentId", () => {
    const cardA = mkItem({ id: "card-a", kind: "page", x: 0, y: 0, w: 200, h: 200, z: 2 });
    const cardB = mkItem({ id: "card-b", kind: "note", x: 50, y: 50, w: 200, h: 200, z: 2 });
    const stroke = mkStroke("s1", [
      [100, 100],
      [140, 120],
    ]);

    expect(findInkHost([stroke], [cardA, cardB])).toBe("card-b");
    const split = splitStrokeByCards(stroke, [cardA, cardB]);
    expect(split).toHaveLength(1);
    expect(split[0].parentId).toBe("card-b");

    const inkOnA = mkInkItem("ink-a", stroke, "card-a");
    const items = [cardA, cardB, inkOnA];
    const byId = new Map(items.map((i) => [i.id, i]));
    const indexById = new Map(items.map((i, idx) => [i.id, idx]));
    expect(findInkOccluders(inkOnA, { x: 100, y: 100, w: 40, h: 20 }, items, byId, indexById).map((o) => o.id)).toEqual(["card-b"]);

    const dangling = mkInkItem("ink-dangling", stroke, "missing-card");
    dangling.z = 1;
    expect(findInkOccluders(dangling, { x: 100, y: 100, w: 40, h: 20 }, items, byId, indexById).map((o) => o.id)).toEqual([
      "card-a",
      "card-b",
    ]);
  });
});

describe("scroll anchors", () => {
  it("parses, shifts, and preserves scrollAnchor across updates and card moves", () => {
    const stroke = mkStroke("s1", [
      [20, 80],
      [120, 80],
    ]);
    const metaJson = buildInkMetaJson([stroke], null, { sx: 0, sy: 120, headerH: 46 });
    const item = { ...mkInkItem("ink-scroll", stroke, "page-1"), metaJson };

    const anchor = parseInkScrollAnchor(item);
    expect(anchor).toEqual({ sx: 0, sy: 120, headerH: 46 });
    expect(scrollAnchorOffset(anchor, { sx: 0, sy: 170 })).toEqual({ dx: 0, dy: -50 });
    expect(scrollAnchorOffset(anchor, { sx: 10, sy: 80 })).toEqual({ dx: -10, dy: 40 });
    expect(scrollAnchorOffset(anchor, undefined)).toEqual({ dx: 0, dy: 0 });

    const moved = translateInkItem(item, 30, 15);
    expect(parseInkScrollAnchor(moved)).toEqual({ sx: 0, sy: 120, headerH: 46 });

    const updated = buildInkMetaJson([stroke], moved.metaJson);
    expect(parseInkScrollAnchor({ metaJson: updated })).toEqual({ sx: 0, sy: 120, headerH: 46 });

    const cleared = buildInkMetaJson([stroke], updated, null);
    expect(parseInkScrollAnchor({ metaJson: cleared })).toBeNull();
  });
});

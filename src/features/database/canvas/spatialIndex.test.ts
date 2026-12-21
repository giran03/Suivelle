import { describe, expect, it } from "vitest";
import type { CanvasEdge, CanvasItem } from "../../../types";
import { cullEdges, cullItems, lodForZoom, thumbEdgeForZoom, visibleWorldBox } from "./spatialIndex";

const makeItem = (id: string, x: number, y: number, w = 200, h = 120): CanvasItem => ({
  id,
  kind: "note",
  recordId: null,
  text: id,
  attachmentHash: null,
  x,
  y,
  w,
  h,
  z: 1,
  color: null,
});

describe("spatialIndex", () => {
  it("computes LOD and thumbnail resolution tiers", () => {
    expect(lodForZoom(0.18)).toBe("dot");
    expect(lodForZoom(0.4)).toBe("low");
    expect(lodForZoom(1.0)).toBe("full");
    expect(thumbEdgeForZoom(0.4)).toBe(320);
    expect(thumbEdgeForZoom(0.9)).toBe(640);
    expect(thumbEdgeForZoom(1.5)).toBe(1280);
  });

  it("culls offscreen items while keeping pinned and parent frames", () => {
    const items: CanvasItem[] = [
      { ...makeItem("frame-1", -2000, -2000, 600, 600), kind: "frame" },
      { ...makeItem("child-in", 100, 100), parentId: "frame-1" },
      ...Array.from({ length: 50 }, (_, i) => makeItem(`far-${i}`, 5000 + i * 300, 5000)),
      makeItem("pinned-far", 9999, 9999),
    ];
    const box = visibleWorldBox({ x: 0, y: 0, k: 1 }, { w: 800, h: 600 }, 100);
    const visible = cullItems(items, box, new Set(["pinned-far"]));
    const ids = new Set(visible.map((i) => i.id));
    expect(ids.has("child-in")).toBe(true);
    expect(ids.has("frame-1")).toBe(true);
    expect(ids.has("pinned-far")).toBe(true);
    expect(ids.has("far-0")).toBe(false);
  });

  it("keeps edges spanning the viewport even if both endpoints are offscreen", () => {
    const left = makeItem("left", -1200, 100);
    const right = makeItem("right", 2000, 100);
    const farA = makeItem("farA", 5000, 5000);
    const farB = makeItem("farB", 5300, 5000);
    const map = new Map([left, right, farA, farB].map((i) => [i.id, i]));
    const edges: CanvasEdge[] = [
      { id: "span", fromItem: "left", toItem: "right", label: "" },
      ...Array.from({ length: 90 }, (_, i) => ({
        id: `far-${i}`,
        fromItem: "farA",
        toItem: "farB",
        label: "",
      })),
    ];
    const box = visibleWorldBox({ x: 0, y: 0, k: 1 }, { w: 800, h: 600 }, 50);
    const visible = cullEdges(edges, map, new Set(), box, null);
    expect(visible.some((e) => e.id === "span")).toBe(true);
    expect(visible.some((e) => e.id === "far-0")).toBe(false);
  });
});

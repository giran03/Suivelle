import { describe, expect, it } from "vitest";
import type { CanvasEdge } from "../../../types";
import { computeEdgePortAssignments, computeSiblingSlots, routeSmartEdge } from "./smartEdge";
import type { Box } from "./viewport";

describe("routeSmartEdge", () => {
  const from: Box = { x: 0, y: 100, w: 160, h: 100 };
  const to: Box = { x: 400, y: 100, w: 160, h: 100 };

  it("uses direct unobstructed path when no obstacle blocks the corridor", () => {
    const res = routeSmartEdge(from, to, "straight", []);
    expect(res.waypoints).toHaveLength(2);
    expect(res.d).toContain("M");
    expect(res.mid.x).toBeCloseTo(280, 0);
  });

  it("detours cleanly around an obstacle card placed between source and target", () => {
    const blocker: Box = { x: 200, y: 60, w: 140, h: 180 };
    const res = routeSmartEdge(from, to, "curved", [blocker]);
    expect(res.waypoints.length).toBeGreaterThan(2);
    // Midpoint quadratic stroke smoothing uses Q commands
    expect(res.d).toContain("Q");
    // Routed waypoints should avoid the blocker's interior
    for (const p of res.waypoints) {
      const insideBlocker = p.x > blocker.x && p.x < blocker.x + blocker.w && p.y > blocker.y && p.y < blocker.y + blocker.h;
      expect(insideBlocker).toBe(false);
    }
  });

  it("renders rounded elbow corners when routing around obstacles in elbow mode", () => {
    const blocker: Box = { x: 200, y: 60, w: 140, h: 180 };
    const res = routeSmartEdge(from, to, "elbow", [blocker]);
    expect(res.waypoints.length).toBeGreaterThan(2);
    expect(res.d).toContain("Q");
  });

  it("never dead-ends even when obstacles overlap or surround the path", () => {
    const wall1: Box = { x: 180, y: -200, w: 140, h: 400 };
    const wall2: Box = { x: 180, y: 180, w: 140, h: 400 };
    const res = routeSmartEdge(from, to, "curved", [wall1, wall2]);
    expect(res.waypoints.length).toBeGreaterThanOrEqual(2);
    expect(res.d.length).toBeGreaterThan(0);
  });

  it("handles self-loops with an external curved arc", () => {
    const res = routeSmartEdge(from, from, "curved", [], { selfLoop: true });
    expect(res.waypoints.length).toBeGreaterThan(2);
    expect(res.d).toContain("Q");
  });

  it("spreads sibling edges along the card face so parallel arrows don't overlap", () => {
    const edges: CanvasEdge[] = [
      { id: "e1", fromItem: "a", toItem: "b", label: "" },
      { id: "e2", fromItem: "b", toItem: "a", label: "" },
    ];
    const slots = computeSiblingSlots(edges);
    const s1 = slots.get("e1")!;
    const s2 = slots.get("e2")!;
    expect(s1.count).toBe(2);
    expect(s2.count).toBe(2);
    expect(s1.index).not.toBe(s2.index);

    const r1 = routeSmartEdge(from, to, "curved", [], { siblingIndex: s1.index, siblingCount: s1.count });
    const r2 = routeSmartEdge(from, to, "curved", [], { siblingIndex: s2.index, siblingCount: s2.count });
    expect(r1.waypoints[0].y).not.toBe(r2.waypoints[0].y);
  });

  it("avoids originating or terminating on sides already occupied by arrowheads or tails", () => {
    // Column 1: A (top) -> B (bottom) occupies B.top with an incoming arrowhead.
    // Column 2: C (top) -> D (bottom) occupies C.bottom with an outgoing tail.
    // Cross-column edge B -> C should pick B.right -> C.left instead of colliding on B.top / C.bottom.
    const boxes = new Map<string, Box>([
      ["a", { x: 0, y: 0, w: 240, h: 160 }],
      ["b", { x: 0, y: 420, w: 240, h: 160 }],
      ["c", { x: 360, y: 0, w: 240, h: 160 }],
      ["d", { x: 360, y: 260, w: 240, h: 160 }],
    ]);
    const edges: CanvasEdge[] = [
      { id: "ab", fromItem: "a", toItem: "b", label: "" },
      { id: "cd", fromItem: "c", toItem: "d", label: "" },
      { id: "bc", fromItem: "b", toItem: "c", label: "cross" },
    ];
    const assignments = computeEdgePortAssignments(edges, (id) => boxes.get(id), [...boxes.values()]);
    expect(assignments.get("ab")).toMatchObject({ sideA: "bottom", sideB: "top" });
    expect(assignments.get("cd")).toMatchObject({ sideA: "bottom", sideB: "top" });
    expect(assignments.get("bc")).toMatchObject({ sideA: "right", sideB: "left" });
  });

  it("spreads multiple edges sharing the same card face without crossing", () => {
    const boxes = new Map<string, Box>([
      ["above", { x: 0, y: 0, w: 200, h: 120 }],
      ["src", { x: 0, y: 200, w: 200, h: 120 }],
      ["below", { x: 0, y: 400, w: 200, h: 120 }],
      ["t1", { x: 360, y: 120, w: 200, h: 120 }],
      ["t2", { x: 360, y: 280, w: 200, h: 120 }],
    ]);
    const edges: CanvasEdge[] = [
      { id: "in_top", fromItem: "above", toItem: "src", label: "" },
      { id: "out_bot", fromItem: "src", toItem: "below", label: "" },
      { id: "e2", fromItem: "src", toItem: "t2", label: "" },
      { id: "e1", fromItem: "src", toItem: "t1", label: "" },
    ];
    const assignments = computeEdgePortAssignments(edges, (id) => boxes.get(id), [...boxes.values()]);
    const a1 = assignments.get("e1")!;
    const a2 = assignments.get("e2")!;
    expect(a1.sideA).toBe("right");
    expect(a2.sideA).toBe("right");
    // Top target gets negative Y offset (higher port), bottom target gets positive Y offset (lower port)
    expect(a1.offsetA).toBeLessThan(a2.offsetA);
  });

  it("centers vertical elbow segments in the gap between left and right columns", () => {
    // Left column: x=[0..200], Right column: x=[360..560], gap is [200..360] (midpoint 280).
    const boxes = new Map<string, Box>([
      ["l_mid", { x: 0, y: 200, w: 200, h: 120 }],
      ["l_bot", { x: 0, y: 400, w: 200, h: 120 }],
      ["r_top", { x: 360, y: 0, w: 200, h: 120 }],
    ]);
    const res = routeSmartEdge(boxes.get("l_bot")!, boxes.get("r_top")!, "elbow", [boxes.get("l_mid")!], {
      sideA: "right",
      sideB: "left",
    });
    // The vertical travel segment's midpoint should be centered around x=280, well away from l_mid (x=200) and r_top (x=360).
    expect(res.mid.x).toBeGreaterThan(240);
    expect(res.mid.x).toBeLessThan(320);
  });

  it("places edge labels clear of adjacent source/target cards", () => {
    // Source card top-left, target card below and shifted right: vertical drop runs close to source's right edge.
    const fromCard: Box = { x: 0, y: 0, w: 220, h: 160 };
    const toCard: Box = { x: 140, y: 260, w: 220, h: 140 };
    const res = routeSmartEdge(fromCard, toCard, "elbow", [], {
      sideA: "right",
      sideB: "top",
      label: "Needs transcode",
    });
    const labelW = "Needs transcode".length * 7.2 + 16;
    const labelBox: Box = { x: res.mid.x - labelW / 2, y: res.mid.y - 19, w: labelW, h: 20 };
    // Label box must not overlap fromCard or toCard
    const overlapsFrom =
      labelBox.x < fromCard.x + fromCard.w &&
      labelBox.x + labelBox.w > fromCard.x &&
      labelBox.y < fromCard.y + fromCard.h &&
      labelBox.y + labelBox.h > fromCard.y;
    const overlapsTo =
      labelBox.x < toCard.x + toCard.w &&
      labelBox.x + labelBox.w > toCard.x &&
      labelBox.y < toCard.y + toCard.h &&
      labelBox.y + labelBox.h > toCard.y;
    expect(overlapsFrom).toBe(false);
    expect(overlapsTo).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import {
  OneEuroFilter,
  OneEuroFilter2D,
  SMOOTHING_CONFIGS,
  applyPressureCurve,
  buildShapePoints,
  detectSnapShape,
  eraseStrokeSegment,
  hitTestStroke,
  isStylusEraser,
  quantizePoint,
  recolorStrokes,
  renderStroke,
  resolvePaperColors,
  selectStrokesInLasso,
  smoothStrokePoints,
  strokeBounds,
  translateStrokes,
  type InkPoint,
  type InkStroke,
} from "./inkEngine";

describe("inkEngine", () => {
  it("quantizes pointer samples cleanly", () => {
    expect(quantizePoint(12.345, 67.891, 0.01, 14.7, -3.2, 1000.8)).toEqual([12.3, 67.9, 0.05, 15, -3, 1001]);
    expect(quantizePoint(10, 20, 0.75432, 0, 0, 50)).toEqual([10, 20, 0.754, 0, 0, 50]);
  });

  it("smooths slow jitter with OneEuroFilter and tracks rapid movement", () => {
    const f = new OneEuroFilter();
    expect(f.filter(100, 0)).toBe(100);
    const smoothed = f.filter(102, 0.016);
    expect(smoothed).toBeGreaterThan(100);
    expect(smoothed).toBeLessThan(102);
    f.reset();
    expect(f.filter(200, 0.032)).toBe(200);
    const sameTs = f.filter(205, 0.032);
    expect(Number.isFinite(sameTs)).toBe(true);
    expect(sameTs).toBeGreaterThanOrEqual(200);
    expect(sameTs).toBeLessThanOrEqual(205);
  });

  it("hit-tests strokes accurately for eraser", () => {
    const stroke: InkStroke = {
      id: "s1",
      tool: "pen",
      color: "ink",
      width: 4,
      points: [
        [0, 0, 0.5, 0, 0, 0],
        [100, 0, 0.5, 0, 0, 10],
      ],
    };
    expect(hitTestStroke(stroke, 50, 3, 6)).toBe(true);
    expect(hitTestStroke(stroke, 50, 40, 6)).toBe(false);
  });

  it("resolves theme-adaptive and fixed paper tones", () => {
    expect(resolvePaperColors("auto", true).darkSurface).toBe(true);
    expect(resolvePaperColors("auto", false).darkSurface).toBe(false);
    expect(resolvePaperColors("warm", true).darkSurface).toBe(false);
    expect(resolvePaperColors("dark", false).darkSurface).toBe(true);
  });

  it("applies pressure curves and detects stylus hardware eraser", () => {
    expect(applyPressureCurve(0.5, "soft")).toBeGreaterThan(0.5);
    expect(applyPressureCurve(0.5, "firm")).toBeLessThan(0.5);
    expect(isStylusEraser({ pointerType: "pen", button: 5, buttons: 32 })).toBe(true);
    expect(isStylusEraser({ pointerType: "mouse", button: 5, buttons: 0 })).toBe(false);
  });

  it("snaps straight lines and closed rectangles, splits on partial erase, and transforms lassoed strokes", () => {
    const linePts: InkPoint[] = Array.from({ length: 8 }, (_, i) => [i * 20, 10, 0.5, 0, 0, i * 10]);
    const snapped = detectSnapShape(linePts);
    expect(snapped).toHaveLength(2);
    expect(snapped![0][0]).toBe(0);
    expect(snapped![1][0]).toBe(140);

    const stroke: InkStroke = {
      id: "seg1",
      tool: "pen",
      color: "ink",
      width: 4,
      points: [
        [0, 0, 0.5, 0, 0, 0],
        [10, 0, 0.5, 0, 0, 1],
        [50, 0, 0.5, 0, 0, 2],
        [90, 0, 0.5, 0, 0, 3],
        [100, 0, 0.5, 0, 0, 4],
      ],
    };
    const parts = eraseStrokeSegment(stroke, 50, 0, 10);
    expect(parts).toHaveLength(2);

    const ids = new Set(selectStrokesInLasso(parts, [[-5, -5], [30, -5], [30, 5], [-5, 5]]));
    expect(ids.size).toBe(1);
    const moved = translateStrokes(parts, ids, 15, 20);
    expect(moved[0].points[0][0]).toBe(15);
    const recolored = recolorStrokes(moved, ids, "#e04f4f");
    expect(recolored[0].color).toBe("#e04f4f");
  });

  it("accounts for highlighter width in hitTestStroke, strokeBounds, and eraseStrokeSegment", () => {
    const pts: InkPoint[] = [
      [0, 0, 0.5, 0, 0, 0],
      [10, 0, 0.5, 0, 0, 1],
      [50, 0, 0.5, 0, 0, 2],
      [90, 0, 0.5, 0, 0, 3],
      [100, 0, 0.5, 0, 0, 4],
    ];
    const hl: InkStroke = { id: "hl", tool: "highlighter", color: "#f2c94c", width: 4, points: pts };
    const pen: InkStroke = { id: "pen", tool: "pen", color: "ink", width: 4, points: pts };

    expect(hitTestStroke(hl, 50, 6, 1)).toBe(true);
    expect(hitTestStroke(pen, 50, 6, 1)).toBe(false);

    const hlBounds = strokeBounds(hl);
    const penBounds = strokeBounds(pen);
    expect(hlBounds.h).toBeGreaterThan(penBounds.h);

    const erased = eraseStrokeSegment(hl, 50, 6, 1);
    expect(erased).toHaveLength(2);
  });

  it("renders pencil as a single continuous path and supports unblended highlighter pass", () => {
    let strokes = 0;
    const ops: string[] = [];
    const mockCtx = {
      save() {},
      restore() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      arc() {},
      fill() {},
      stroke() {
        strokes += 1;
      },
      set globalCompositeOperation(v: string) {
        ops.push(v);
      },
      globalAlpha: 1,
      lineCap: "round",
      lineJoin: "round",
      lineWidth: 1,
      strokeStyle: "",
      fillStyle: "",
    } as unknown as CanvasRenderingContext2D;

    const pts: InkPoint[] = [
      [0, 0, 0.5, 0, 0, 0],
      [20, 10, 0.6, 0, 0, 5],
      [40, 20, 0.7, 0, 0, 10],
    ];
    renderStroke(mockCtx, { id: "p1", tool: "pencil", color: "ink", width: 2, points: pts }, "auto", false);
    expect(strokes).toBe(1);

    renderStroke(mockCtx, { id: "h1", tool: "highlighter", color: "#f2c94c", width: 4, points: pts }, "auto", false, false);
    renderStroke(mockCtx, { id: "h2", tool: "highlighter", color: "#f2c94c", width: 4, points: pts }, "auto", false, true);
    renderStroke(mockCtx, { id: "h3", tool: "highlighter", color: "#f2c94c", width: 4, points: pts }, "auto", true, true);
    expect(ops).toEqual(["source-over", "multiply", "screen"]);
  });

  it("smooths jittery stroke points while pinning endpoints and handling coalesced timestamps", () => {
    const f = new OneEuroFilter(SMOOTHING_CONFIGS.medium.minCutoff, SMOOTHING_CONFIGS.medium.beta);
    expect(f.filter(10, 1.0)).toBe(10);
    const coalesced = f.filter(20, 1.0);
    expect(coalesced).toBeGreaterThan(10);
    expect(coalesced).toBeLessThan(15);

    const zigZag: InkPoint[] = [
      [0, 0, 0.5, 0, 0, 0],
      [10, 8, 0.9, 0, 0, 8],
      [20, -8, 0.2, 0, 0, 16],
      [30, 8, 0.85, 0, 0, 24],
      [40, 0, 0.5, 0, 0, 32],
    ];
    const smoothed = smoothStrokePoints(zigZag, SMOOTHING_CONFIGS.medium.postPasses);
    expect(smoothed[0]).toEqual(zigZag[0]);
    expect(smoothed[smoothed.length - 1]).toEqual(zigZag[zigZag.length - 1]);
    expect(Math.abs(smoothed[2][1])).toBeLessThan(Math.abs(zigZag[2][1]));
    expect(smoothed[2][2]).toBeGreaterThan(0.2);
    expect(smoothStrokePoints(zigZag, 0)).toBe(zigZag);
  });

  it("renders rectangles with sharp mitered closed corners and arrows as shaft + clean chevron", () => {
    const calls: string[] = [];
    const mockCtx = {
      save() {},
      restore() {},
      beginPath() {
        calls.push("begin");
      },
      moveTo(x: number, y: number) {
        calls.push(`M${x},${y}`);
      },
      lineTo(x: number, y: number) {
        calls.push(`L${x},${y}`);
      },
      quadraticCurveTo() {
        calls.push("Q");
      },
      closePath() {
        calls.push("Z");
      },
      arc() {},
      fill() {},
      stroke() {
        calls.push("S");
      },
      globalCompositeOperation: "source-over",
      globalAlpha: 1,
      lineCap: "round",
      lineJoin: "round",
      miterLimit: 10,
      lineWidth: 1,
      strokeStyle: "",
      fillStyle: "",
    } as unknown as CanvasRenderingContext2D;

    const rectPts = buildShapePoints("rect", 10, 20, 110, 80, 0.5, 0);
    renderStroke(mockCtx, { id: "r1", tool: "pen", color: "ink", width: 3, points: rectPts }, "auto", false);
    expect(calls).toEqual(["begin", "M10,20", "L110,20", "L110,80", "L10,80", "Z", "S"]);
    expect(mockCtx.lineJoin).toBe("miter");

    calls.length = 0;
    const arrowPts = buildShapePoints("arrow", 0, 0, 100, 0, 0.5, 0);
    renderStroke(mockCtx, { id: "a1", tool: "pen", color: "ink", width: 3, points: arrowPts }, "auto", false);
    expect(calls.includes("Q")).toBe(false);
    expect(calls.filter((c) => c === "S")).toHaveLength(2);
    expect(calls.slice(0, 4)).toEqual(["begin", "M0,0", "L100,0", "S"]);
  });

  it("keeps circular pen strokes round with speed-coupled OneEuroFilter2D", () => {
    const f2d = new OneEuroFilter2D(SMOOTHING_CONFIGS.medium.minCutoff, SMOOTHING_CONFIGS.medium.beta);
    const radii: number[] = [];
    const r = 50;
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const [fx, fy] = f2d.filter(Math.cos(a) * r, Math.sin(a) * r, i * 0.008);
      if (i >= 10) radii.push(Math.hypot(fx, fy));
    }
    const minR = Math.min(...radii);
    const maxR = Math.max(...radii);
    // Speed-coupled filter preserves nearly constant radius around a loop.
    expect(maxR - minR).toBeLessThan(2.5);
  });
});

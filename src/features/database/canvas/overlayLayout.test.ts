import { describe, expect, it } from "vitest";
import { computeCanvasOverlayLayout, type OverlayLayoutInput } from "./overlayLayout";

function checkNoOverlap(input: OverlayLayoutInput) {
  const res = computeCanvasOverlayLayout(input);
  type Box = { name: string; x1: number; x2: number; y1: number; y2: number };
  const boxes: Box[] = [];
  if (input.toolsH > 0 && input.toolsW > 0) {
    const x1 = res.toolsAnchoredLeft ? 14 : (input.viewW - input.toolsW) / 2;
    boxes.push({ name: "tools", x1, x2: x1 + input.toolsW, y1: res.toolsBottom, y2: res.toolsBottom + input.toolsH });
  }
  if (input.zoomH > 0 && input.zoomW > 0) {
    boxes.push({ name: "zoom", x1: input.viewW - 14 - input.zoomW, x2: input.viewW - 14, y1: 14, y2: 14 + input.zoomH });
  }
  if (input.minimapH > 0 && input.minimapW > 0) {
    boxes.push({ name: "minimap", x1: 14, x2: 14 + input.minimapW, y1: res.minimapBottom, y2: res.minimapBottom + input.minimapH });
  }
  if (input.fabH > 0 && input.fabW > 0) {
    boxes.push({ name: "fab", x1: 14, x2: 14 + input.fabW, y1: res.fabBottom, y2: res.fabBottom + input.fabH });
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapX = a.x1 < b.x2 && a.x2 > b.x1;
      const overlapY = a.y1 < b.y2 && a.y2 > b.y1;
      expect(overlapX && overlapY, `${a.name} overlaps ${b.name}`).toBe(false);
    }
  }
  return res;
}

describe("computeCanvasOverlayLayout", () => {
  const base: OverlayLayoutInput = {
    viewW: 1280,
    zoomW: 220,
    zoomH: 38,
    toolsW: 480,
    toolsH: 38,
    subbarH: 0,
    minimapW: 176,
    minimapH: 118,
    fabW: 132,
    fabH: 34,
  };

  it("centers tools on wide viewports with minimap ON", () => {
    const res = checkNoOverlap(base);
    expect(res.toolsAnchoredLeft).toBe(false);
    expect(res.toolsBottom).toBe(14);
    expect(res.minimapBottom).toBe(14);
    expect(res.fabBottom).toBe(14 + 118 + 8);
  });

  it("centers tools on wide viewports with minimap OFF and places fab at bottom-left", () => {
    const res = checkNoOverlap({ ...base, minimapW: 0, minimapH: 0 });
    expect(res.toolsAnchoredLeft).toBe(false);
    expect(res.fabBottom).toBe(14);
  });

  it("anchors tools bottom-left and lifts minimap + fab on medium viewports", () => {
    const res = checkNoOverlap({ ...base, viewW: 860 });
    expect(res.toolsAnchoredLeft).toBe(true);
    expect(res.toolsBottom).toBe(14);
    expect(res.minimapBottom).toBe(14 + 38 + 8);
    expect(res.fabBottom).toBe(res.minimapBottom + 118 + 8);
  });

  it("lifts fab above tools when minimap is OFF on medium viewports", () => {
    const res = checkNoOverlap({ ...base, viewW: 860, minimapW: 0, minimapH: 0 });
    expect(res.toolsAnchoredLeft).toBe(true);
    expect(res.toolsBottom).toBe(14);
    expect(res.fabBottom).toBe(14 + 38 + 8);
  });

  it("accounts for split 2-row tools and open ink/paper subbar", () => {
    const res = checkNoOverlap({ ...base, viewW: 700, toolsW: 260, toolsH: 72, subbarH: 40 });
    expect(res.toolsAnchoredLeft).toBe(true);
    expect(res.subbarBottom).toBe(14 + 72 + 8);
    expect(res.minimapBottom).toBe(14 + 72 + 8 + 40 + 8);
    expect(res.fabBottom).toBe(res.minimapBottom + 118 + 8);
  });

  it("lifts tools above zoom pill on narrow viewports without overlapping", () => {
    const res = checkNoOverlap({ ...base, viewW: 540, toolsW: 320, toolsH: 72 });
    expect(res.toolsAnchoredLeft).toBe(true);
    expect(res.toolsBottom).toBe(14 + 38 + 8);
    expect(res.minimapBottom).toBe(res.toolsBottom + 72 + 8);
    expect(res.fabBottom).toBe(res.minimapBottom + 118 + 8);
  });
});

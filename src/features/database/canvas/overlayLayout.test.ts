import { describe, expect, it } from "vitest";
import { computeCanvasOverlayLayout, type OverlayLayoutInput } from "./overlayLayout";

function checkNoOverlap(input: OverlayLayoutInput) {
  const res = computeCanvasOverlayLayout(input);
  expect(res.toolsAnchoredLeft).toBe(false);
  expect(res.minimapBottom).toBe(14);
  expect(res.toolsBottom).toBe(14);

  type Box = { name: string; x1: number; x2: number; y1: number; y2: number };
  const boxes: Box[] = [];
  if (input.subbarH > 0 && (input.subbarW ?? 0) > 0) {
    const sw = Math.min(input.subbarW!, res.subbarMaxW);
    const x1 = (input.viewW - sw) / 2;
    boxes.push({ name: "subbar", x1, x2: x1 + sw, y1: res.subbarBottom, y2: res.subbarBottom + input.subbarH });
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

  it("keeps tools centered and minimap anchored bottom-left on wide viewports", () => {
    const res = checkNoOverlap(base);
    expect(res.toolsAnchoredLeft).toBe(false);
    expect(res.toolsBottom).toBe(14);
    expect(res.minimapBottom).toBe(14);
    expect(res.fabBottom).toBe(14 + 118 + 8);
    expect(res.subbarMaxW).toBe(1280 - (220 + 14 + 12) * 2);
  });

  it("places fab at bottom-left when minimap is hidden", () => {
    const res = checkNoOverlap({ ...base, minimapW: 0, minimapH: 0 });
    expect(res.minimapBottom).toBe(14);
    expect(res.fabBottom).toBe(14);
  });

  it("constrains a wide ink subbar between minimap and zoom instead of lifting minimap", () => {
    const res = checkNoOverlap({ ...base, viewW: 1200, toolsW: 480, toolsH: 38, subbarW: 860, subbarH: 40 });
    expect(res.toolsAnchoredLeft).toBe(false);
    expect(res.minimapBottom).toBe(14);
    expect(res.subbarBottom).toBe(14 + 38 + 8);
    expect(res.subbarMaxW).toBe(1200 - (220 + 14 + 12) * 2);
  });

  it("stays anchored cleanly on medium viewports with split tools and subbar", () => {
    const res = checkNoOverlap({ ...base, viewW: 900, toolsW: 320, toolsH: 72, subbarW: 600, subbarH: 72 });
    expect(res.toolsAnchoredLeft).toBe(false);
    expect(res.minimapBottom).toBe(14);
    expect(res.subbarBottom).toBe(14 + 72 + 8);
    expect(res.subbarMaxW).toBe(900 - (220 + 14 + 12) * 2);
  });
});

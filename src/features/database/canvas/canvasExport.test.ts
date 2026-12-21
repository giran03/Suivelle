import { describe, expect, it } from "vitest";
import type { CanvasItem } from "../../../types";
import { buildCanvasSvg } from "./canvasExport";

describe("canvasExport", () => {
  it("renders ink items as SVG paths without card rectangles", () => {
    const inkItem: CanvasItem = {
      id: "ink-1",
      kind: "ink",
      recordId: null,
      text: "",
      attachmentHash: null,
      metaJson: JSON.stringify({
        strokes: [
          {
            id: "s1",
            tool: "pen",
            color: "ink",
            width: 4,
            points: [
              [10, 10, 0.5, 0, 0, 0],
              [40, 20, 0.5, 0, 0, 10],
              [80, 30, 0.5, 0, 0, 20],
            ],
          },
          {
            id: "s2",
            tool: "highlighter",
            color: "#f2c94c",
            width: 4,
            points: [
              [15, 50, 0.5, 0, 0, 0],
              [75, 50, 0.5, 0, 0, 10],
            ],
          },
        ],
      }),
      x: 10,
      y: 10,
      w: 80,
      h: 50,
      z: 1,
      color: null,
    };

    const svg = buildCanvasSvg([inkItem], []);
    expect(svg).toContain("<path ");
    expect(svg).toContain('stroke="#1b1f27"');
    expect(svg).toContain('stroke="#f2c94c"');
    expect(svg).toContain('stroke-opacity="0.28"');
    expect(svg).not.toContain('x="10" y="10" width="80" height="50"');
  });
});

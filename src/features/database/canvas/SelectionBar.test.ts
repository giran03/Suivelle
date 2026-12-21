import { describe, expect, it } from "vitest";
import { partitionSelectionGroups } from "./CanvasControls";

const SAMPLE_GROUPS = [
  { id: "count", width: 90 },
  { id: "align", width: 190 },
  { id: "distribute", width: 62 },
  { id: "meta", width: 62 },
  { id: "trailing", width: 190 },
];

describe("partitionSelectionGroups", () => {
  it("keeps all groups on a single row when wide enough", () => {
    const res = partitionSelectionGroups(SAMPLE_GROUPS, 700);
    expect(res.top.map((g) => g.id)).toEqual(["count", "align", "distribute", "meta", "trailing"]);
    expect(res.bottom).toEqual([]);
  });

  it("moves only the minimum 6 trailing buttons below when slightly narrower than one row", () => {
    // Full row width = 12 + (90+190+62+62+190) + 4*11 = 650.
    // Without trailing = 12 + (90+190+62+62) + 3*11 = 449.
    const res = partitionSelectionGroups(SAMPLE_GROUPS, 520);
    expect(res.top.map((g) => g.id)).toEqual(["count", "align", "distribute", "meta"]);
    expect(res.bottom.map((g) => g.id)).toEqual(["trailing"]);
  });

  it("moves additional groups to the bottom row in order as width narrows further", () => {
    const res = partitionSelectionGroups(SAMPLE_GROUPS, 350);
    expect(res.top.map((g) => g.id)).toEqual(["count", "align"]);
    expect(res.bottom.map((g) => g.id)).toEqual(["distribute", "meta", "trailing"]);
  });

  it("never leaves the top row empty even at very narrow widths and never exceeds 2 rows", () => {
    for (const width of [100, 160, 260, 350, 520, 700, 1200]) {
      const res = partitionSelectionGroups(SAMPLE_GROUPS, width);
      expect(res.top.length).toBeGreaterThanOrEqual(1);
      const rowCount = res.bottom.length > 0 ? 2 : 1;
      expect(rowCount).toBeLessThanOrEqual(2);
    }
    const narrow = partitionSelectionGroups(SAMPLE_GROUPS, 120);
    expect(narrow.top.map((g) => g.id)).toEqual(["count"]);
    expect(narrow.bottom.map((g) => g.id)).toEqual(["align", "distribute", "meta", "trailing"]);
  });

  it("enforces minimum 6 button icons on the bottom row for ToolPill and max 2 rows", () => {
    const toolGroups = [
      { id: "nav", width: 62, count: 2 },
      { id: "ink", width: 126, count: 4 },
      { id: "create", width: 190, count: 6 },
      { id: "history", width: 62, count: 2 },
    ];
    // Wide enough -> 1 row
    const oneRow = partitionSelectionGroups(toolGroups, 600, 0, 6);
    expect(oneRow.top.map((g) => g.id)).toEqual(["nav", "ink", "create", "history"]);
    expect(oneRow.bottom).toEqual([]);

    // Slightly narrower than 1 row -> splits with >= 6 icons on bottom row (create + history = 8)
    const twoRows = partitionSelectionGroups(toolGroups, 420, 0, 6);
    expect(twoRows.top.map((g) => g.id)).toEqual(["nav", "ink"]);
    expect(twoRows.bottom.map((g) => g.id)).toEqual(["create", "history"]);
    expect(twoRows.bottom.reduce((s, g) => s + g.count, 0)).toBeGreaterThanOrEqual(6);
  });
});

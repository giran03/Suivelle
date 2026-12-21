import { describe, expect, it } from "vitest";
import { computeInsertPosition, moveColumnOrder, orderGroups, toggleCollapsedColumn } from "./boardOrder";
import type { GroupCount } from "../../../types";

describe("boardOrder", () => {
  it("computes fractional insert positions and rebalances when gap is tiny", () => {
    expect(computeInsertPosition([], 0)).toEqual({ position: 1000 });
    expect(computeInsertPosition([1000, 2000], 0)).toEqual({ position: 0 });
    expect(computeInsertPosition([1000, 2000], 2)).toEqual({ position: 3000 });
    expect(computeInsertPosition([1000, 2000], 1)).toEqual({ position: 1500 });

    const tight = computeInsertPosition([1000, 1000 + 1e-7], 1);
    expect(tight.rebalance).toEqual([1000, 2000, 3000]);
    expect(tight.position).toBe(2000);
  });

  it("orders groups by explicit columnOrder and appends unlisted keys", () => {
    const groups: GroupCount[] = [
      { key: "a", count: 1, subgroups: [] },
      { key: "b", count: 2, subgroups: [] },
      { key: "c", count: 3, subgroups: [] },
    ];
    expect(orderGroups(groups, ["c", "a"]).map((g) => g.key)).toEqual(["c", "a", "b"]);
    expect(moveColumnOrder(groups, undefined, "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveColumnOrder(groups, undefined, "a", -1)).toEqual(["a", "b", "c"]);
  });

  it("toggles collapsed columns", () => {
    expect(toggleCollapsedColumn(undefined, "a")).toEqual(["a"]);
    expect(toggleCollapsedColumn(["a", "b"], "a")).toEqual(["b"]);
  });
});

import { describe, expect, it } from "vitest";
import { computeSafeToastBottom, TOAST_BASE_BOTTOM } from "./toastOffset";

const container = { left: 0, right: 1200, top: 0, bottom: 800, width: 1200, height: 800 };

describe("computeSafeToastBottom", () => {
  it("stays at the base bottom offset when no obstacle overlaps", () => {
    const minimap = { left: 14, right: 200, top: 680, bottom: 786, width: 186, height: 106 };
    expect(
      computeSafeToastBottom({
        container,
        toastWidth: 180,
        toastHeight: 38,
        obstacles: [minimap],
      }),
    ).toBe(TOAST_BASE_BOTTOM);
  });

  it("lifts above the centered canvas toolbar when overlapping", () => {
    const toolbar = { left: 360, right: 840, top: 742, bottom: 786, width: 480, height: 44 };
    const result = computeSafeToastBottom({
      container,
      toastWidth: 180,
      toastHeight: 38,
      obstacles: [toolbar],
    });
    expect(result).toBe(800 - 742 + 12);
  });

  it("lifts above stacked toolbar + ink subbar cleanly", () => {
    const toolbar = { left: 360, right: 840, top: 742, bottom: 786, width: 480, height: 44 };
    const inkBar = { left: 320, right: 880, top: 690, bottom: 734, width: 560, height: 44 };
    const result = computeSafeToastBottom({
      container,
      toastWidth: 180,
      toastHeight: 38,
      obstacles: [toolbar, inkBar],
    });
    expect(result).toBe(800 - 690 + 12);
  });

  it("clamps to the container height on very short viewports", () => {
    const shortContainer = { left: 0, right: 800, top: 0, bottom: 120, width: 800, height: 120 };
    const tallBar = { left: 200, right: 600, top: 20, bottom: 110, width: 400, height: 90 };
    const result = computeSafeToastBottom({
      container: shortContainer,
      toastWidth: 180,
      toastHeight: 38,
      obstacles: [tallBar],
    });
    expect(result).toBe(120 - 38 - 16);
  });
});

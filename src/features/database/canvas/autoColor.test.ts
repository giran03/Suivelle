import { describe, expect, it } from "vitest";
import type { CanvasItem } from "../../../types";
import {
  averageRgbFromPixels,
  blendRgbColors,
  getFrameMediaHashes,
  harmonizeAccentHex,
  isFrameAutoColor,
  rgbToHex,
} from "./autoColor";

function makeItem(overrides: Partial<CanvasItem> = {}): CanvasItem {
  return {
    id: "item-1",
    kind: "frame",
    recordId: null,
    pageId: null,
    text: "Frame",
    attachmentHash: null,
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    z: 0,
    color: null,
    metaJson: "{}",
    parentId: null,
    locked: false,
    archivedAt: null,
    authorKind: "user",
    authorId: null,
    authorName: "Tester",
    ...overrides,
  };
}

describe("autoColor", () => {
  it("computes saturation-weighted average ignoring transparent and near-white pixels", () => {
    const pixels = new Uint8ClampedArray([
      255, 255, 255, 255, // near-white background (ignored)
      0, 0, 0, 0,         // transparent (ignored)
      20, 120, 240, 255,  // vivid blue
      30, 130, 230, 255,  // vivid blue
    ]);
    const avg = averageRgbFromPixels(pixels);
    expect(avg).not.toBeNull();
    expect(avg!.b).toBeGreaterThan(avg!.g);
    expect(avg!.g).toBeGreaterThan(avg!.r);
  });

  it("falls back to neutral average when image is purely grayscale", () => {
    const pixels = new Uint8ClampedArray([
      245, 245, 245, 255,
      250, 250, 250, 255,
    ]);
    const avg = averageRgbFromPixels(pixels);
    expect(avg).toEqual({ r: 248, g: 248, b: 248 });
  });

  it("blends multiple RGB samples and harmonizes into a balanced hex accent", () => {
    const blended = blendRgbColors([
      { r: 240, g: 60, b: 60 },
      { r: 60, g: 60, b: 240 },
    ]);
    expect(blended).toEqual({ r: 150, g: 60, b: 150 });
    const hex = harmonizeAccentHex(blended!);
    expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    expect(rgbToHex({ r: 150, g: 60, b: 150 })).toBe("#963c96");
  });

  it("detects when a frame should use auto color by default", () => {
    expect(isFrameAutoColor(makeItem({ kind: "frame", color: null }))).toBe(true);
    expect(isFrameAutoColor(makeItem({ kind: "frame", color: "auto" }))).toBe(true);
    expect(
      isFrameAutoColor(
        makeItem({ kind: "frame", color: "#4c8bf5", metaJson: JSON.stringify({ style: { borderColor: "auto" } }) }),
      ),
    ).toBe(true);
    expect(isFrameAutoColor(makeItem({ kind: "frame", color: "#4c8bf5" }))).toBe(false);
    expect(isFrameAutoColor(makeItem({ kind: "note", color: null }))).toBe(false);
  });

  it("collects unique image hashes inside a frame (preferring parentId, falling back to bounds)", () => {
    const frame = makeItem({ id: "f1", kind: "frame", x: 0, y: 0, w: 400, h: 300 });
    const childImg = makeItem({ id: "i1", kind: "image", parentId: "f1", attachmentHash: "hash-a", x: 900, y: 900, w: 100, h: 100 });
    const dupImg = makeItem({ id: "i2", kind: "image", parentId: "f1", attachmentHash: "hash-a", x: 10, y: 10, w: 100, h: 100 });
    const nonImgAsset = makeItem({ id: "a1", kind: "asset", parentId: "f1", attachmentHash: "hash-pdf", metaJson: JSON.stringify({ mime: "application/pdf" }) });

    expect(getFrameMediaHashes(frame, [frame, childImg, dupImg, nonImgAsset])).toEqual(["hash-a"]);

    const containedImg = makeItem({ id: "i3", kind: "image", parentId: null, attachmentHash: "hash-b", x: 50, y: 50, w: 100, h: 100 });
    const outsideImg = makeItem({ id: "i4", kind: "image", parentId: null, attachmentHash: "hash-c", x: 800, y: 800, w: 100, h: 100 });
    expect(getFrameMediaHashes(frame, [frame, containedImg, outsideImg])).toEqual(["hash-b"]);
  });
});

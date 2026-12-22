import { describe, expect, it } from "vitest";
import type { CanvasItem } from "../../../types";
import {
  applyStylePatchToItem,
  autoInkFor,
  clearItemStyle,
  hasCustomStyle,
  MIXED,
  parseItemStyle,
  patchItemMeta,
  patchItemMetaStyle,
  resolveItemCssVars,
  resolveRadiusPx,
  sharedEffectiveStyle,
  sharedStyleValue,
} from "./itemStyle";

function makeItem(overrides: Partial<CanvasItem> = {}): CanvasItem {
  return {
    id: "item-1",
    kind: "note",
    recordId: null,
    pageId: null,
    text: "Hello",
    attachmentHash: null,
    x: 10,
    y: 20,
    w: 200,
    h: 120,
    z: 1,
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

describe("itemStyle", () => {
  it("parses valid style fields and ignores invalid ones", () => {
    const raw = JSON.stringify({
      groupId: "grp-1",
      style: {
        bgColor: "#112233",
        textColor: "not-a-color",
        opacity: 0.05,
        fontFamily: "serif",
        fontSize: 99,
        fontWeight: 600,
        textAlign: "center",
        lineHeight: 1.5,
        borderStyle: "dashed",
        borderWidth: 10,
        radius: "round",
        shadow: "elevated",
        padding: 16,
        imageFit: "contain",
        showHeader: false,
        showCaption: true,
      },
    });
    const style = parseItemStyle(raw);
    expect(style).toEqual({
      bgColor: "#112233",
      opacity: 0.15,
      fontFamily: "serif",
      fontSize: 72,
      fontWeight: 600,
      textAlign: "center",
      lineHeight: 1.5,
      borderStyle: "dashed",
      borderWidth: 6,
      radius: "round",
      shadow: "elevated",
      padding: 16,
      imageFit: "contain",
      showHeader: false,
      showCaption: true,
    });
  });

  it("handles malformed metaJson gracefully", () => {
    expect(parseItemStyle("{bad json")).toEqual({});
    expect(parseItemStyle(undefined)).toEqual({});
    expect(parseItemStyle("[]")).toEqual({});
  });

  it("merges style patches without clobbering existing meta keys", () => {
    const initial = JSON.stringify({
      groupId: "g1",
      variant: "text",
      strokes: [{ points: [[0, 0]] }],
      style: { bgColor: "#fff4b8", fontSize: 14 },
    });
    const updated = patchItemMetaStyle(initial, { fontFamily: "mono", bgColor: null });
    const parsed = JSON.parse(updated) as Record<string, unknown>;
    expect(parsed.groupId).toBe("g1");
    expect(parsed.variant).toBe("text");
    expect(parsed.strokes).toEqual([{ points: [[0, 0]] }]);
    expect(parsed.style).toEqual({ fontSize: 14, fontFamily: "mono" });

    const cleared = patchItemMetaStyle(updated, { fontSize: null, fontFamily: null });
    expect(JSON.parse(cleared)).toEqual({
      groupId: "g1",
      variant: "text",
      strokes: [{ points: [[0, 0]] }],
    });
  });

  it("patches top-level meta keys without touching style", () => {
    const initial = JSON.stringify({ style: { fontSize: 18 }, caption: "Old" });
    const next = patchItemMeta(initial, { caption: "New", role: "label" });
    expect(JSON.parse(next)).toEqual({ style: { fontSize: 18 }, caption: "New", role: "label" });
  });

  it("keeps item.color synchronized for notes and frames", () => {
    const note = makeItem({ kind: "note" });
    const styledNote = applyStylePatchToItem(note, { bgColor: "#cfe6ff" });
    expect(styledNote.color).toBe("#cfe6ff");
    expect(parseItemStyle(styledNote.metaJson).bgColor).toBe("#cfe6ff");

    const frame = makeItem({ kind: "frame" });
    const styledFrame = applyStylePatchToItem(frame, { borderColor: "#4c8bf5" });
    expect(styledFrame.color).toBe("#4c8bf5");
  });

  it("computes high-contrast auto ink for light and dark backgrounds", () => {
    expect(autoInkFor("#fff4b8")).toBe("#2b2a24");
    expect(autoInkFor("#161920")).toBe("#fdfcf8");
    expect(autoInkFor("invalid")).toBe("#2b2a24");
  });

  it("resolves CSS custom properties for styled items", () => {
    const item = applyStylePatchToItem(makeItem({ kind: "note" }), {
      bgColor: "#161920",
      fontFamily: "mono",
      fontSize: 18,
      fontWeight: 700,
      textAlign: "right",
      borderStyle: "dashed",
      borderWidth: 2,
      radius: "pill",
      shadow: "soft",
      padding: 20,
      opacity: 0.8,
    });
    const vars = resolveItemCssVars(item) as Record<string, string>;
    expect(vars["--cv-item-bg"]).toBe("#161920");
    expect(vars["--cv-item-fg"]).toBe("#fdfcf8");
    expect(vars["--note-bg"]).toBe("#161920");
    expect(vars["--note-ink"]).toBe("#fdfcf8");
    expect(vars["--cv-item-font-size"]).toBe("18px");
    expect(vars["--cv-item-font-weight"]).toBe("700");
    expect(vars["--cv-item-align"]).toBe("right");
    expect(vars["--cv-item-border-style"]).toBe("dashed");
    expect(vars["--cv-item-border-w"]).toBe("2px");
    expect(vars["--cv-item-radius"]).toBe("24px");
    expect(vars["--cv-item-pad"]).toBe("20px");
    expect(vars["--cv-item-opacity"]).toBe("0.8");
    expect(resolveRadiusPx("sharp")).toBe(4);
  });

  it("forces borderStyle to none when borderColor is none", () => {
    const frame = applyStylePatchToItem(makeItem({ kind: "frame" }), { borderColor: "none" });
    const vars = resolveItemCssVars(frame) as Record<string, string>;
    expect(vars["--cv-item-border"]).toBe("transparent");
    expect(vars["--cv-item-border-style"]).toBe("none");
    expect(sharedEffectiveStyle([frame], "borderStyle")).toBe("none");
  });

  it("detects shared vs MIXED values across multiple items", () => {
    const a = applyStylePatchToItem(makeItem({ id: "a" }), { fontSize: 16, fontFamily: "sans" });
    const b = applyStylePatchToItem(makeItem({ id: "b" }), { fontSize: 16, fontFamily: "serif" });
    expect(sharedStyleValue([a, b], "fontSize")).toBe(16);
    expect(sharedStyleValue([a, b], "fontFamily")).toBe(MIXED);
    expect(sharedStyleValue([a, b], "textAlign")).toBeUndefined();
  });

  it("clears custom style cleanly while preserving non-style metadata", () => {
    const item = applyStylePatchToItem(
      makeItem({ metaJson: JSON.stringify({ groupId: "g1" }) }),
      { bgColor: "#112233", fontSize: 20 },
    );
    expect(hasCustomStyle(item)).toBe(true);
    const reset = clearItemStyle(item);
    expect(hasCustomStyle(reset)).toBe(false);
    expect(reset.color).toBeNull();
    expect(JSON.parse(reset.metaJson ?? "{}")).toEqual({ groupId: "g1" });
  });

  it("supports transparent 'none' fill and border overrides", () => {
    const note = applyStylePatchToItem(makeItem({ kind: "note", color: "#fff4b8" }), {
      bgColor: "none",
      borderColor: "none",
    });
    expect(note.color).toBeNull();
    const vars = resolveItemCssVars(note) as Record<string, string>;
    expect(vars["--cv-item-bg"]).toBe("transparent");
    expect(vars["--note-bg"]).toBe("transparent");
    expect(vars["--cv-item-border"]).toBe("transparent");
    expect(vars["--cv-item-fg"]).toBe("var(--fg)");
  });
});

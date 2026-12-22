import { describe, expect, it } from "vitest";
import type { CanvasItem } from "../../../types";
import { buildOutlineEntries, groupToneColor, invisibleItemReason, isTextBoxNote, outlineItemLabel, parseInkStrokeCount } from "./canvasVisibility";

function makeItem(overrides: Partial<CanvasItem> = {}): CanvasItem {
  return {
    id: "item-1",
    kind: "note",
    recordId: null,
    text: "",
    attachmentHash: null,
    x: 0,
    y: 0,
    w: 200,
    h: 120,
    z: 1,
    color: null,
    ...overrides,
  };
}

describe("canvasVisibility", () => {
  it("detects empty ink items and counts strokes", () => {
    const emptyInk = makeItem({ kind: "ink", metaJson: JSON.stringify({ strokes: [] }) });
    const drawnInk = makeItem({ kind: "ink", metaJson: JSON.stringify({ strokes: [{ id: "s1" }, { id: "s2" }] }) });

    expect(parseInkStrokeCount(emptyInk.metaJson)).toBe(0);
    expect(invisibleItemReason(emptyInk)).toBe("empty-ink");
    expect(outlineItemLabel(emptyInk)).toBe("Empty ink");

    expect(parseInkStrokeCount(drawnInk.metaJson)).toBe(2);
    expect(invisibleItemReason(drawnInk)).toBeNull();
    expect(outlineItemLabel(drawnInk)).toBe("Ink (2 strokes)");

    expect(
      outlineItemLabel(makeItem({ kind: "ink", metaJson: JSON.stringify({ strokes: [{ id: "s1", tool: "pen" }] }) })),
    ).toBe("Pen (1 stroke)");
    expect(
      outlineItemLabel(makeItem({ kind: "ink", metaJson: JSON.stringify({ strokes: [{ id: "s1", tool: "fountain" }, { id: "s2", tool: "fountain" }] }) })),
    ).toBe("Fountain (2 strokes)");
    expect(
      outlineItemLabel(makeItem({ kind: "ink", metaJson: JSON.stringify({ strokes: [{ id: "s1", tool: "pencil" }] }) })),
    ).toBe("Pencil (1 stroke)");
    expect(
      outlineItemLabel(makeItem({ kind: "ink", metaJson: JSON.stringify({ strokes: [{ id: "s1", tool: "highlighter" }] }) })),
    ).toBe("Highlight (1 stroke)");
    expect(
      outlineItemLabel(makeItem({ kind: "ink", metaJson: JSON.stringify({ strokes: [{ id: "s1", tool: "pen" }, { id: "s2", tool: "highlighter" }] }) })),
    ).toBe("Pen + Highlight (2 strokes)");
    expect(
      outlineItemLabel(makeItem({ kind: "ink", text: "Header underline", metaJson: JSON.stringify({ strokes: [{ id: "s1", tool: "pen" }] }) })),
    ).toBe("Header underline");
  });

  it("detects empty and whitespace-only text boxes", () => {
    const blankTextBox = makeItem({ kind: "note", text: "   ", metaJson: JSON.stringify({ variant: "text" }) });
    const filledTextBox = makeItem({ kind: "note", text: "Heading", metaJson: JSON.stringify({ variant: "text" }) });
    const stickyNote = makeItem({ kind: "note", text: "" });

    expect(isTextBoxNote(blankTextBox)).toBe(true);
    expect(invisibleItemReason(blankTextBox)).toBe("empty-text");
    expect(outlineItemLabel(blankTextBox)).toBe("Empty text");

    expect(invisibleItemReason(filledTextBox)).toBeNull();
    expect(invisibleItemReason(stickyNote)).toBeNull();
  });

  it("detects missing-asset and zero-size items", () => {
    const missingImg = makeItem({ kind: "image", attachmentHash: null });
    const validImg = makeItem({ kind: "image", attachmentHash: "abc123" });
    const zeroSized = makeItem({ kind: "note", w: 0, h: 100 });

    expect(invisibleItemReason(missingImg)).toBe("missing-asset");
    expect(invisibleItemReason(validImg)).toBeNull();
    expect(invisibleItemReason(zeroSized)).toBe("zero-size");
  });

  it("nests frame children and numbers grouped items in outline entries", () => {
    const frame = makeItem({ id: "f1", kind: "frame", text: "Frame A" });
    const child = makeItem({ id: "c1", kind: "image", parentId: "f1", attachmentHash: "h1", metaJson: JSON.stringify({ groupId: "g-alpha" }) });
    const buddy = makeItem({ id: "b1", kind: "note", text: "Buddy", metaJson: JSON.stringify({ groupId: "g-alpha" }) });
    const solo = makeItem({ id: "s1", kind: "note", text: "Solo" });

    const entries = buildOutlineEntries([child, frame, buddy, solo]);
    expect(entries.map((e) => [e.item.id, e.depth, e.childCount, e.groupIndex])).toEqual([
      ["f1", 0, 1, null],
      ["c1", 1, 0, 1],
      ["b1", 0, 0, 1],
      ["s1", 0, 0, null],
    ]);
  });

  it("assigns unique colors across groups", () => {
    const colors = Array.from({ length: 12 }, (_, idx) => groupToneColor(idx + 1));
    expect(new Set(colors).size).toBe(12);
    expect(colors[0]).toBe("var(--tone-blue)");
    expect(colors[1]).toBe("var(--tone-violet)");
  });

  it("clusters grouped items together in outline order", () => {
    const frame = makeItem({ id: "f1", kind: "frame", text: "Frame", metaJson: JSON.stringify({ groupId: "g1" }) });
    const looseA = makeItem({ id: "a", text: "Loose A" });
    const looseB = makeItem({ id: "b", text: "Loose B" });
    const groupedNote = makeItem({ id: "n1", text: "Grouped Note", metaJson: JSON.stringify({ groupId: "g1" }) });
    const groupedPaper = makeItem({ id: "p1", kind: "paper", text: "Paper", metaJson: JSON.stringify({ groupId: "g1" }) });

    const entries = buildOutlineEntries([frame, looseA, looseB, groupedNote, groupedPaper]);
    expect(entries.map((e) => e.item.id)).toEqual(["f1", "n1", "p1", "a", "b"]);
    expect(entries.map((e) => e.groupIndex)).toEqual([1, 1, 1, null, null]);
  });
});

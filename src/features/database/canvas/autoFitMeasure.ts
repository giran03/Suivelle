/** DOM measurement for "Auto-fit cards": how tall each rendered card's content wants to be, at a given width. */
import type { CanvasItem } from "../../../types";
import { isTextBoxNote } from "./canvasVisibility";
import { chooseFit, type FitRule, isLayoutItem } from "./autoFit";
import { minSizeFor } from "./CanvasNode";

/**
 * The card's unclipped content height, temporarily letting it size itself (at `width` when given). Styles are
 * restored before returning, so nothing visible changes.
 */
export function measureNaturalHeight(el: HTMLElement, item: CanvasItem, width?: number): number {
  const prev = { w: el.style.width, h: el.style.height, minH: el.style.minHeight, maxH: el.style.maxHeight };
  const body = item.kind === "page" ? el.querySelector<HTMLElement>(".cv-page-body") : null;
  const editor = body?.querySelector<HTMLElement>(".editor") ?? null;
  const prevBody = body ? { h: body.style.height, flex: body.style.flex, ov: body.style.overflow } : null;
  const prevEditorMinH = editor?.style.minHeight ?? "";
  try {
    if (width) el.style.width = `${width}px`;
    el.style.height = "auto";
    el.style.minHeight = "0px";
    el.style.maxHeight = "none";
    if (body) {
      body.style.height = "auto";
      body.style.flex = "0 0 auto";
      body.style.overflow = "visible";
      if (editor) editor.style.minHeight = "0px";
      const head = el.querySelector<HTMLElement>(".cv-card-head, .cv-page-head");
      return (head?.offsetHeight ?? 46) + Math.max(body.scrollHeight, body.offsetHeight) + 8;
    }
    // Unclip any inner scroller that still hides content (e.g. one with its own max-height).
    const scrollers = [...el.querySelectorAll<HTMLElement>("*")].filter((child) => {
      if (child.classList.contains("cv-handle")) return false;
      const oy = window.getComputedStyle(child).overflowY;
      return (oy === "auto" || oy === "scroll" || oy === "hidden") && child.scrollHeight > child.clientHeight + 2;
    });
    const saved = scrollers.map((s) => ({ s, h: s.style.height, mh: s.style.maxHeight, ov: s.style.overflowY }));
    try {
      for (const x of saved) {
        x.s.style.height = "auto";
        x.s.style.maxHeight = "none";
        x.s.style.overflowY = "visible";
      }
      return Math.max(el.scrollHeight, el.offsetHeight);
    } finally {
      for (const x of saved) {
        x.s.style.height = x.h;
        x.s.style.maxHeight = x.mh;
        x.s.style.overflowY = x.ov;
      }
    }
  } finally {
    el.style.width = prev.w;
    el.style.height = prev.h;
    el.style.minHeight = prev.minH;
    el.style.maxHeight = prev.maxH;
    if (body && prevBody) {
      body.style.height = prevBody.h;
      body.style.flex = prevBody.flex;
      body.style.overflow = prevBody.ov;
      if (editor) editor.style.minHeight = prevEditorMinH;
    }
  }
}

/** True when a page card is collapsed or still waiting for its live editor to mount. */
export function isUnmeasurablePage(el: HTMLElement, item: CanvasItem): boolean {
  if (item.kind !== "page") return false;
  if (el.classList.contains("cv-collapsed")) return true;
  const body = el.querySelector<HTMLElement>(".cv-page-body");
  if (!body) return true;
  return !!body.querySelector(".cv-page-loading");
}

/** True when a page card's rendered body overflows horizontally at `width` (e.g. code blocks or tables). */
function pageNeedsMoreWidth(el: HTMLElement, width?: number): boolean {
  const body = el.querySelector<HTMLElement>(".cv-page-body");
  if (!body) return false;
  const prevW = el.style.width;
  try {
    if (width) el.style.width = `${width}px`;
    return body.scrollWidth > body.clientWidth + 4;
  } finally {
    el.style.width = prevW;
  }
}

/** How each kind of card likes to be shaped. Kinds without a rule keep their size. */
export function fitRuleFor(item: CanvasItem, el?: HTMLElement): FitRule | null {
  const { minH } = minSizeFor(item);
  switch (item.kind) {
    case "note":
      return isTextBoxNote(item)
        ? { minW: 80, minH: 32, maxH: 640, aspect: 3, widths: [240, 320, 420, 520] }
        : { minW: 140, minH, maxH: 480, aspect: 1.3, widths: [200, 240, 280, 320, 380], minShapeRatio: 0.5 };
    case "question":
      return { minW: 220, minH: 120, maxH: 520, aspect: 0.9, widths: [260, 300, 340, 400] };
    case "page": {
      const embeddedView = !!el?.querySelector(".board-wrap, .dash-grid, .table-wrap");
      if (embeddedView) {
        return { minW: 420, minH: 260, maxH: 760, aspect: 1.4, widths: [480, 580, 720, 860], comfortFactor: 1.7 };
      }
      return { minW: 240, minH, maxH: 760, aspect: 0.9, widths: [280, 340, 420, 520, 640], comfortFactor: 1.8 };
    }
    case "record":
      return { minW: 220, minH, maxH: 480, aspect: 1.2, widths: [260, 320, 380], comfortFactor: 2.2 };
    case "link":
      return { minW: 220, minH: 80, maxH: 360, aspect: 1.6, widths: [] };
    default:
      return null;
  }
}

/** An image card shaped like its picture, keeping its width, when the two disagree by more than a few percent. */
function imageFit(el: HTMLElement, item: CanvasItem): { w: number; h: number } | null {
  const img = el.querySelector<HTMLImageElement>("img.cv-image");
  if (!img || !img.naturalWidth || !img.naturalHeight) return null;
  const ratio = img.naturalWidth / img.naturalHeight;
  if (Math.abs(item.w / Math.max(1, item.h) / ratio - 1) < 0.04) return null;
  const { minH } = minSizeFor({ ...item, h: item.w / ratio });
  return { w: item.w, h: Math.max(minH, Math.min(1600, Math.round(item.w / ratio))) };
}

export interface MeasuredSizes {
  sizes: Map<string, { w: number; h: number }>;
  /** Fittable cards that could not be measured: off-screen, or drawn as placeholders at this zoom. */
  skipped: number;
}

/** Content-fitted sizes for the given items that are rendered on the board right now. */
export function measureAutoFitSizes(root: HTMLElement, items: CanvasItem[], editingId: string | null): MeasuredSizes {
  const sizes = new Map<string, { w: number; h: number }>();
  let skipped = 0;
  for (const item of items) {
    if (item.locked || !isLayoutItem(item) || item.id === editingId) continue;
    const rule = fitRuleFor(item);
    if (!rule && item.kind !== "image") continue;
    const el = root.querySelector<HTMLElement>(`.cv-item[data-item-id="${CSS.escape(item.id)}"]`);
    if (!el || el.classList.contains("cv-lod-dot") || isUnmeasurablePage(el, item)) {
      skipped++;
      continue;
    }
    const activeRule = fitRuleFor(item, el);
    const next = activeRule
      ? chooseFit(
          { w: item.w, h: item.h },
          (w) => measureNaturalHeight(el, item, w === item.w ? undefined : w),
          activeRule,
          item.kind === "page" ? (w) => pageNeedsMoreWidth(el, w === item.w ? undefined : w) : undefined,
        )
      : imageFit(el, item);
    if (next && (Math.abs(next.w - item.w) >= 2 || Math.abs(next.h - item.h) >= 2)) sizes.set(item.id, next);
  }
  return { sizes, skipped };
}

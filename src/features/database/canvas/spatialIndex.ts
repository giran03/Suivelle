import type { CanvasEdge, CanvasItem } from "../../../types";
import type { Box, Viewport } from "./viewport";

export type CanvasLod = "dot" | "low" | "full";

/** World-space rectangle currently visible on screen, padded by `overscanPx` screen pixels. */
export function visibleWorldBox(
  vp: Viewport,
  size: { w: number; h: number },
  overscanPx = 400,
): Box {
  const pad = overscanPx / Math.max(vp.k, 0.05);
  return {
    x: -vp.x / vp.k - pad,
    y: -vp.y / vp.k - pad,
    w: size.w / vp.k + pad * 2,
    h: size.h / vp.k + pad * 2,
  };
}

export function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function lodForZoom(k: number): CanvasLod {
  if (k < 0.25) return "dot";
  if (k < 0.55) return "low";
  return "full";
}

export function thumbEdgeForZoom(k: number): 320 | 640 | 1280 {
  if (k < 0.55) return 320;
  if (k < 1.2) return 640;
  return 1280;
}

/**
 * Filters items to those intersecting the expanded viewport, plus any pinned IDs
 * (selected, currently edited, connecting, or frames whose children are visible).
 */
export function cullItems(
  items: readonly CanvasItem[],
  viewBox: Box,
  pinned: ReadonlySet<string>,
): CanvasItem[] {
  if (items.length <= 40) return items as CanvasItem[];
  const out: CanvasItem[] = [];
  const childParentVisible = new Set<string>();
  for (const item of items) {
    if (pinned.has(item.id) || boxesOverlap(item, viewBox)) {
      out.push(item);
      if (item.parentId) childParentVisible.add(item.parentId);
    }
  }
  if (childParentVisible.size > 0) {
    const seen = new Set(out.map((i) => i.id));
    for (const item of items) {
      if (!seen.has(item.id) && childParentVisible.has(item.id)) out.push(item);
    }
  }
  return out;
}

/** Filters edges so only those with at least one visible endpoint or crossing the viewport remain. */
export function cullEdges(
  edges: readonly CanvasEdge[],
  itemById: ReadonlyMap<string, CanvasItem>,
  visibleIds: ReadonlySet<string>,
  viewBox: Box,
  selectedEdgeId: string | null,
): CanvasEdge[] {
  if (edges.length <= 80) return edges as CanvasEdge[];
  return edges.filter((e) => {
    if (e.id === selectedEdgeId) return true;
    if (visibleIds.has(e.fromItem) || visibleIds.has(e.toItem)) return true;
    const a = itemById.get(e.fromItem);
    const b = itemById.get(e.toItem);
    if (!a || !b) return false;
    const minX = Math.min(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxX = Math.max(a.x + a.w, b.x + b.w);
    const maxY = Math.max(a.y + a.h, b.y + b.h);
    return boxesOverlap({ x: minX, y: minY, w: maxX - minX, h: maxY - minY }, viewBox);
  });
}

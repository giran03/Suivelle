import { newId } from "../../../lib/ids";
import type { CanvasItem, CanvasOp } from "../../../types";
import { type InkPoint, type InkStroke, type StrokeBox, parseInkStrokes, strokeBounds, translateStrokes } from "../../ink/inkEngine";

export interface InkScrollAnchor {
  sx: number;
  sy: number;
  headerH?: number;
}

export interface InkLiveDrag {
  movingIds: { has(id: string): boolean };
  dx: number;
  dy: number;
}

/** Reads an optional card-scroll anchor from an ink item's `metaJson`. */
export function parseInkScrollAnchor(item: Pick<CanvasItem, "metaJson">): InkScrollAnchor | null {
  try {
    const parsed = JSON.parse(item.metaJson || "{}") as Record<string, unknown>;
    const raw = parsed?.scrollAnchor;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const obj = raw as Record<string, unknown>;
    if (typeof obj.sx !== "number" || !Number.isFinite(obj.sx)) return null;
    if (typeof obj.sy !== "number" || !Number.isFinite(obj.sy)) return null;
    const headerH =
      typeof obj.headerH === "number" && Number.isFinite(obj.headerH) && obj.headerH >= 0
        ? obj.headerH
        : undefined;
    return headerH !== undefined ? { sx: obj.sx, sy: obj.sy, headerH } : { sx: obj.sx, sy: obj.sy };
  } catch {
    return null;
  }
}

/** Computes world-space shift (dx, dy) for a scroll-anchored ink item given the host's live scroll offset. */
export function scrollAnchorOffset(
  anchor: InkScrollAnchor | null,
  liveScroll: { sx: number; sy: number } | undefined,
): { dx: number; dy: number } {
  if (!anchor || !liveScroll) return { dx: 0, dy: 0 };
  return { dx: anchor.sx - liveScroll.sx, dy: anchor.sy - liveScroll.sy };
}

/** Builds `metaJson` for an ink item while preserving `scrollAnchor` and other metadata keys. */
export function buildInkMetaJson(
  strokes: InkStroke[],
  existingMetaJson?: string | null,
  scrollAnchor?: InkScrollAnchor | null,
): string {
  let meta: Record<string, unknown> = {};
  if (existingMetaJson) {
    try {
      const parsed = JSON.parse(existingMetaJson) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        meta = parsed as Record<string, unknown>;
      }
    } catch {
      meta = {};
    }
  }
  meta.strokes = strokes;
  if (scrollAnchor !== undefined) {
    if (scrollAnchor === null) delete meta.scrollAnchor;
    else meta.scrollAnchor = scrollAnchor;
  }
  return JSON.stringify(meta);
}

function pointInItem(x: number, y: number, item: CanvasItem): boolean {
  return x >= item.x && x <= item.x + item.w && y >= item.y && y <= item.y + item.h;
}

/** Returns all parameter values t in (0, 1) where segment AB crosses a rectangle edge. */
function segmentRectCrossings(ax: number, ay: number, bx: number, by: number, r: CanvasItem): number[] {
  const dx = bx - ax;
  const dy = by - ay;
  const minX = Math.min(ax, bx);
  const maxX = Math.max(ax, bx);
  const minY = Math.min(ay, by);
  const maxY = Math.max(ay, by);
  if (maxX < r.x || minX > r.x + r.w || maxY < r.y || minY > r.y + r.h) return [];

  const ts: number[] = [];
  if (dx !== 0) {
    for (const edgeX of [r.x, r.x + r.w]) {
      const t = (edgeX - ax) / dx;
      if (t > 1e-4 && t < 1 - 1e-4) {
        const y = ay + dy * t;
        if (y >= r.y - 1e-3 && y <= r.y + r.h + 1e-3) ts.push(t);
      }
    }
  }
  if (dy !== 0) {
    for (const edgeY of [r.y, r.y + r.h]) {
      const t = (edgeY - ay) / dy;
      if (t > 1e-4 && t < 1 - 1e-4) {
        const x = ax + dx * t;
        if (x >= r.x - 1e-3 && x <= r.x + r.w + 1e-3) ts.push(t);
      }
    }
  }
  return ts;
}

function lerpInkPoint(a: InkPoint, b: InkPoint, t: number): InkPoint {
  return [
    Math.round((a[0] + (b[0] - a[0]) * t) * 10) / 10,
    Math.round((a[1] + (b[1] - a[1]) * t) * 10) / 10,
    Math.round((a[2] + (b[2] - a[2]) * t) * 1000) / 1000,
    Math.round(a[3] + (b[3] - a[3]) * t),
    Math.round(a[4] + (b[4] - a[4]) * t),
    Math.round(a[5] + (b[5] - a[5]) * t),
  ];
}

/**
 * Splits a stroke at non-frame card boundaries so each piece cleanly belongs
 * to the card it lies on (or `null` for segments outside cards).
 */
export function splitStrokeByCards(
  stroke: InkStroke,
  items: readonly CanvasItem[],
): Array<{ stroke: InkStroke; parentId: string | null }> {
  const idxById = new Map<string, number>();
  for (let i = 0; i < items.length; i++) idxById.set(items[i].id, i);

  const cards = items
    .filter((i) => i.kind !== "ink" && i.kind !== "frame" && !i.archivedAt)
    .sort((a, b) => b.z - a.z || (idxById.get(b.id) ?? 0) - (idxById.get(a.id) ?? 0));

  if (cards.length === 0 || stroke.points.length < 2) {
    return [{ stroke, parentId: findInkHost([stroke], items, strokeBounds(stroke)) }];
  }

  const sBox = strokeBounds(stroke);
  const nearCards = cards.filter(
    (c) => sBox.x <= c.x + c.w && sBox.x + sBox.w >= c.x && sBox.y <= c.y + c.h && sBox.y + sBox.h >= c.y,
  );
  if (nearCards.length === 0) {
    return [{ stroke, parentId: findInkHost([stroke], items, sBox) }];
  }

  const ownerAt = (x: number, y: number): string | null => {
    for (const c of nearCards) {
      if (pointInItem(x, y, c)) return c.id;
    }
    return null;
  };

  const pieces: Array<{ hostId: string | null; points: InkPoint[] }> = [];
  const pts = stroke.points;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const rawTs = [0, 1];
    for (const c of nearCards) {
      for (const t of segmentRectCrossings(a[0], a[1], b[0], b[1], c)) rawTs.push(t);
    }
    rawTs.sort((u, v) => u - v);

    const ts: number[] = [rawTs[0]];
    for (let k = 1; k < rawTs.length; k++) {
      if (rawTs[k] - ts[ts.length - 1] > 1e-4) ts.push(rawTs[k]);
    }
    if (ts[ts.length - 1] < 1) ts[ts.length - 1] = 1;

    for (let k = 0; k < ts.length - 1; k++) {
      const t0 = ts[k];
      const t1 = ts[k + 1];
      const p0 = t0 === 0 ? a : lerpInkPoint(a, b, t0);
      const p1 = t1 === 1 ? b : lerpInkPoint(a, b, t1);
      if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) < 0.05 && ts.length > 2) continue;
      const mx = (p0[0] + p1[0]) / 2;
      const my = (p0[1] + p1[1]) / 2;
      const hostId = ownerAt(mx, my);

      const current = pieces[pieces.length - 1];
      if (current && current.hostId === hostId) {
        current.points.push(p1);
      } else {
        pieces.push({ hostId, points: [p0, p1] });
      }
    }
  }

  if (pieces.length <= 1) {
    const only = pieces[0];
    const parentId = only?.hostId ?? findInkHost([stroke], items, sBox);
    return [{ stroke, parentId }];
  }

  const frames = items.filter((i) => i.kind === "frame" && !i.archivedAt);
  return pieces.map((piece, idx) => {
    const pieceStroke: InkStroke = {
      ...stroke,
      id: idx === 0 ? stroke.id : newId(),
      points: piece.points,
    };
    const parentId = piece.hostId ?? (frames.length ? findInkHost([pieceStroke], frames, strokeBounds(pieceStroke)) : null);
    return { stroke: pieceStroke, parentId };
  });
}

/**
 * Returns non-frame cards that visually sit above `inkItem` (based on its parent
 * card's z-order when attached, or its own z-order when unattached) and overlap
 * the given bounding box.
 */
export function findInkOccluders(
  inkItem: CanvasItem,
  strokeBox: StrokeBox,
  items: readonly CanvasItem[],
  byId: ReadonlyMap<string, CanvasItem>,
  indexById: ReadonlyMap<string, number>,
  liveDrag?: InkLiveDrag | null,
): CanvasItem[] {
  const parent = inkItem.parentId ? byId.get(inkItem.parentId) : undefined;
  const refZ = parent ? parent.z : inkItem.z;
  const refIdx = indexById.get(parent ? parent.id : inkItem.id) ?? 0;

  const isMoved =
    liveDrag &&
    (liveDrag.movingIds.has(inkItem.id) || (inkItem.parentId && liveDrag.movingIds.has(inkItem.parentId)));
  const shiftX = isMoved ? liveDrag.dx : 0;
  const shiftY = isMoved ? liveDrag.dy : 0;
  const sx = strokeBox.x + shiftX;
  const sy = strokeBox.y + shiftY;
  const sx2 = sx + strokeBox.w;
  const sy2 = sy + strokeBox.h;

  const occluders: CanvasItem[] = [];
  for (const c of items) {
    if (c.kind === "ink" || c.kind === "frame" || c.archivedAt) continue;
    if (parent && c.id === parent.id) continue;
    const cIdx = indexById.get(c.id) ?? 0;
    if (c.z < refZ || (c.z === refZ && cIdx <= refIdx)) continue;

    const cx = c.x + (liveDrag && liveDrag.movingIds.has(c.id) ? liveDrag.dx : 0);
    const cy = c.y + (liveDrag && liveDrag.movingIds.has(c.id) ? liveDrag.dy : 0);
    if (sx <= cx + c.w && sx2 >= cx && sy <= cy + c.h && sy2 >= cy) {
      occluders.push(c);
    }
  }
  return occluders;
}

/**
 * Finds the topmost non-ink canvas item that owns the given stroke(s).
 * Non-frame cards (pages, notes, papers, images, assets, records, etc.) take
 * priority over background frames when both contain the stroke.
 */
export function findInkHost(
  strokes: readonly InkStroke[],
  items: readonly CanvasItem[],
  fallbackBox?: StrokeBox,
): string | null {
  const idxById = new Map<string, number>();
  for (let i = 0; i < items.length; i++) idxById.set(items[i].id, i);

  const candidates = items
    .filter((i) => i.kind !== "ink" && !i.archivedAt)
    .sort((a, b) => {
      const aFrame = a.kind === "frame" ? 1 : 0;
      const bFrame = b.kind === "frame" ? 1 : 0;
      if (aFrame !== bFrame) return aFrame - bFrame;
      return b.z - a.z || (idxById.get(b.id) ?? 0) - (idxById.get(a.id) ?? 0);
    });

  if (candidates.length === 0) return null;

  const firstPt = strokes[0]?.points[0];
  const allPts: Array<[number, number]> = [];
  for (const s of strokes) {
    for (const p of s.points) allPts.push([p[0], p[1]]);
  }

  for (const c of candidates) {
    if (firstPt && pointInItem(firstPt[0], firstPt[1], c)) return c.id;
    if (allPts.length > 0) {
      let inside = 0;
      for (const [px, py] of allPts) {
        if (pointInItem(px, py, c)) inside++;
      }
      if (inside * 2 >= allPts.length) return c.id;
    } else if (fallbackBox) {
      const cx = fallbackBox.x + fallbackBox.w / 2;
      const cy = fallbackBox.y + fallbackBox.h / 2;
      if (pointInItem(cx, cy, c)) return c.id;
    }
  }
  return null;
}

/** Returns a copy of an ink CanvasItem translated by (dx, dy) in world space. */
export function translateInkItem(
  item: CanvasItem,
  dx: number,
  dy: number,
  opts?: { id?: string; parentId?: string | null; z?: number; cloneStrokeIds?: boolean },
): CanvasItem {
  const strokes = parseInkStrokes(item);
  const moved =
    dx === 0 && dy === 0
      ? strokes
      : translateStrokes(strokes, new Set(strokes.map((s) => s.id)), dx, dy);
  const finalStrokes = opts?.cloneStrokeIds
    ? moved.map((s) => ({ ...s, id: newId() }))
    : moved;

  let meta: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(item.metaJson || "{}") as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      meta = parsed as Record<string, unknown>;
    }
  } catch {
    meta = {};
  }
  meta.strokes = finalStrokes;

  return {
    ...item,
    id: opts?.id ?? item.id,
    x: Math.round(item.x + dx),
    y: Math.round(item.y + dy),
    z: opts?.z ?? item.z,
    parentId: opts && "parentId" in opts ? opts.parentId : item.parentId ?? null,
    metaJson: JSON.stringify(meta),
  };
}

/** Builds upsert ops for all ink items attached to moved host items. */
export function collectAttachedInkMoveOps(
  deltas: ReadonlyMap<string, { dx: number; dy: number }>,
  allItems: readonly CanvasItem[],
): CanvasOp[] {
  if (deltas.size === 0) return [];
  const ops: CanvasOp[] = [];
  for (const item of allItems) {
    if (item.kind !== "ink" || item.locked || !item.parentId || deltas.has(item.id)) continue;
    const d = deltas.get(item.parentId);
    if (!d || (d.dx === 0 && d.dy === 0)) continue;
    ops.push({ op: "upsert_item", item: translateInkItem(item, d.dx, d.dy) });
  }
  return ops;
}

/** Builds delete ops for ink items attached to deleted host items. */
export function collectAttachedInkDeleteOps(
  deletedIds: ReadonlySet<string>,
  allItems: readonly CanvasItem[],
): CanvasOp[] {
  if (deletedIds.size === 0) return [];
  const ops: CanvasOp[] = [];
  for (const item of allItems) {
    if (item.kind !== "ink" || item.locked || !item.parentId || deletedIds.has(item.id)) continue;
    if (deletedIds.has(item.parentId)) ops.push({ op: "delete_item", id: item.id });
  }
  return ops;
}

/** Builds upsert ops cloning ink items attached to duplicated host items. */
export function collectAttachedInkDuplicateOps(
  idMap: ReadonlyMap<string, string>,
  allItems: readonly CanvasItem[],
  startZ: number,
  offset = 24,
): CanvasOp[] {
  if (idMap.size === 0) return [];
  let z = startZ;
  const ops: CanvasOp[] = [];
  for (const item of allItems) {
    if (item.kind !== "ink" || item.locked || !item.parentId || idMap.has(item.id)) continue;
    const nextParentId = idMap.get(item.parentId);
    if (!nextParentId) continue;
    ops.push({
      op: "upsert_item",
      item: translateInkItem(item, offset, offset, {
        id: newId(),
        parentId: nextParentId,
        z: z++,
        cloneStrokeIds: true,
      }),
    });
  }
  return ops;
}

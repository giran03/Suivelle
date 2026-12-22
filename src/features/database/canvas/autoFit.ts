/**
 * Pure layout planning for the canvas "Auto-fit cards" command: no DOM, so it can be tested on its own.
 *
 * Given the board's items and the content sizes measured for some of them, it
 * 1. applies the new sizes,
 * 2. tidies every frame: separates overlapping children, tucks them into the frame's padding and fits the
 *    frame snugly around them,
 * 3. separates overlapping top-level blocks (loose cards, and frames carrying their children) by moving each
 *    the shortest distance that clears it, so a card that grew pushes its neighbours aside instead of covering them.
 *
 * Locked items never move or resize; items placed earlier (higher up, then further left) keep their spot.
 */
import type { CanvasEdge, CanvasItem } from "../../../types";
import type { Box } from "./viewport";

export interface AutoFitOptions {
  /** Gap left between items that had to be separated. */
  gap?: number;
  /** Items closer than this count as colliding (smaller than `gap`, so neat layouts are left alone). */
  minGap?: number;
  /** Frame padding: sides, below the title, and at the bottom. */
  framePad?: { x: number; top: number; bottom: number };
  /** Pack and group connected cards into a clean, balanced layout instead of only resolving overlaps. */
  arrange?: boolean;
  /** Edges used to keep connected items grouped together when `arrange` is true. */
  edges?: readonly CanvasEdge[];
}

export interface AutoFitPlan {
  /** Every item whose box changed, with its new box. */
  boxes: Map<string, Box>;
  /** Items that changed size. */
  resized: Set<string>;
  /** Items that moved (including children carried along by their frame). */
  moved: Set<string>;
}

const DEFAULTS = { gap: 24, minGap: 12, framePad: { x: 28, top: 52, bottom: 28 } };
const FRAME_MIN = { w: 220, h: 140 };

interface Block extends Box {
  id: string;
  fixed: boolean;
}

/** Labels are captions laid over other things, ink is drawn on top: neither takes part in the layout. */
export function isLayoutItem(i: CanvasItem): boolean {
  if (i.archivedAt || i.kind === "ink") return false;
  if (i.kind === "note" && i.metaJson?.includes("label")) {
    try {
      if ((JSON.parse(i.metaJson) as { role?: unknown } | null)?.role === "label") return false;
    } catch {
      // unreadable meta: treat it as an ordinary note
    }
  }
  return true;
}

const collides = (a: Box, b: Box, gap: number) =>
  a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;

/**
 * Moves overlapping movable blocks apart. Fixed blocks stay put; the rest are placed top to bottom, each at its
 * own spot when free, otherwise at the free candidate spot (beside or above/below a placed block) that costs the
 * least to reach. Moving down is cheapest, since content grows downward, then sideways, then up.
 */
export function separateBlocks(blocks: Block[], gap = DEFAULTS.gap, minGap = DEFAULTS.minGap): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  const placed: Block[] = blocks.filter((b) => b.fixed);
  const movable = blocks.filter((b) => !b.fixed).sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
  const freeAt = (b: Box) => placed.every((p) => !collides(b, p, minGap));
  const cost = (dx: number, dy: number) => (dy >= 0 ? dy : -dy * 1.8) + Math.abs(dx) * 1.25;

  for (const b of movable) {
    let best: { x: number; y: number } | null = freeAt(b) ? { x: b.x, y: b.y } : null;
    if (!best) {
      // Only blocks near this one can offer a sensible spot; far ones would just be expensive candidates.
      const reach = Math.max(b.w, b.h) * 3 + gap * 4;
      const near = placed.filter((p) => p.x < b.x + b.w + reach && p.x + p.w > b.x - reach && p.y < b.y + b.h + reach && p.y + p.h > b.y - reach);
      const xs = new Set<number>([b.x]);
      const ys = new Set<number>([b.y]);
      for (const p of near) {
        xs.add(p.x + p.w + gap);
        xs.add(p.x - b.w - gap);
        ys.add(p.y + p.h + gap);
        ys.add(p.y - b.h - gap);
      }
      let bestCost = Infinity;
      for (const x of xs) {
        for (const y of ys) {
          const c = cost(x - b.x, y - b.y);
          if (c >= bestCost || (x === b.x && y === b.y)) continue;
          if (freeAt({ x, y, w: b.w, h: b.h })) {
            bestCost = c;
            best = { x, y };
          }
        }
      }
    }
    if (!best) {
      // Crowded all around: slide straight down past whatever is in the way.
      let y = b.y;
      for (let guard = 0; guard < placed.length + 1; guard++) {
        const hits = placed.filter((p) => collides({ x: b.x, y, w: b.w, h: b.h }, p, minGap));
        if (!hits.length) break;
        y = Math.max(...hits.map((p) => p.y + p.h + gap));
      }
      best = { x: b.x, y };
    }
    best = { x: Math.round(best.x), y: Math.round(best.y) };
    placed.push({ ...b, ...best });
    if (best.x !== b.x || best.y !== b.y) out.set(b.id, best);
  }
  return out;
}

/** The frame each item sits in: its `parentId` when that is a frame, otherwise the smallest frame holding its center. */
export function frameMembership(items: CanvasItem[]): Map<string, string> {
  const frames = items.filter((i) => i.kind === "frame" && !i.archivedAt);
  const frameIds = new Set(frames.map((f) => f.id));
  const out = new Map<string, string>();
  for (const i of items) {
    if (i.kind === "frame" || !isLayoutItem(i)) continue;
    if (i.parentId && frameIds.has(i.parentId)) {
      out.set(i.id, i.parentId);
      continue;
    }
    const cx = i.x + i.w / 2;
    const cy = i.y + i.h / 2;
    const host = frames
      .filter((f) => cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h)
      .sort((a, b) => a.w * a.h - b.w * b.h)[0];
    if (host) out.set(i.id, host.id);
  }
  return out;
}

/**
 * Places blocks into clean, top-aligned rows (shelf packing) starting at `origin`.
 * Targets a gentle landscape aspect ratio (~1.45) when `targetWidth` is omitted.
 */
export function packShelf(
  blocks: readonly { id: string; w: number; h: number }[],
  origin: { x: number; y: number },
  gap = DEFAULTS.gap,
  targetWidth?: number,
  align: "top" | "center" = "top",
): { pos: Map<string, { x: number; y: number }>; w: number; h: number } {
  const pos = new Map<string, { x: number; y: number }>();
  if (!blocks.length) return { pos, w: 0, h: 0 };
  const area = blocks.reduce((s, b) => s + (b.w + gap) * (b.h + gap), 0);
  const maxW = Math.max(...blocks.map((b) => b.w));
  const limit = targetWidth ?? Math.max(maxW, Math.round(Math.sqrt(area * 1.45)));

  const rows: { items: readonly { id: string; w: number; h: number }[]; h: number }[] = [];
  let row: { id: string; w: number; h: number }[] = [];
  let x = 0;
  let rowH = 0;
  for (const b of blocks) {
    if (x > 0 && x + b.w > limit) {
      rows.push({ items: row, h: rowH });
      row = [];
      x = 0;
      rowH = 0;
    }
    row.push(b);
    x += b.w + gap;
    rowH = Math.max(rowH, b.h);
  }
  if (row.length) rows.push({ items: row, h: rowH });

  let y = 0;
  let usedW = 0;
  for (const r of rows) {
    let rx = 0;
    for (const b of r.items) {
      const ry = align === "center" ? y + (r.h - b.h) / 2 : y;
      pos.set(b.id, { x: Math.round(origin.x + rx), y: Math.round(origin.y + ry) });
      rx += b.w + gap;
    }
    usedW = Math.max(usedW, rx - gap);
    y += r.h + gap;
  }
  return { pos, w: Math.round(usedW), h: Math.round(y - gap) };
}

/**
 * Arranges nodes into top-to-bottom layers following directed `edges` (longest-path topological layering).
 * Nodes in each layer sit side by side, horizontally centered relative to the widest layer.
 * Returns `null` when there are no internal edges between the given nodes so callers can fall back to `packShelf`.
 */
export function layoutLayered(
  nodes: readonly { id: string; x: number; y: number; w: number; h: number }[],
  edges: readonly CanvasEdge[],
  origin: { x: number; y: number },
  opts: { colGap?: number; rowGap?: number } = {},
): { pos: Map<string, { x: number; y: number }>; w: number; h: number } | null {
  const colGap = opts.colGap ?? 44;
  const rowGap = opts.rowGap ?? 68;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<string, string[]>();
  const preds = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const n of nodes) {
    out.set(n.id, []);
    preds.set(n.id, []);
    inDeg.set(n.id, 0);
  }
  let internalEdges = 0;
  const seenEdge = new Set<string>();
  for (const e of edges) {
    if (e.fromItem === e.toItem || !byId.has(e.fromItem) || !byId.has(e.toItem)) continue;
    const key = `${e.fromItem}->${e.toItem}`;
    if (seenEdge.has(key)) continue;
    seenEdge.add(key);
    out.get(e.fromItem)!.push(e.toItem);
    preds.get(e.toItem)!.push(e.fromItem);
    inDeg.set(e.toItem, (inDeg.get(e.toItem) ?? 0) + 1);
    internalEdges++;
  }
  if (internalEdges === 0) return null;

  const readingOrder = (a: { id: string; x: number; y: number }, b: { id: string; x: number; y: number }) =>
    Math.round(a.y / 60) - Math.round(b.y / 60) || a.x - b.x || a.id.localeCompare(b.id);
  const layer = new Map<string, number>();
  for (const n of nodes) layer.set(n.id, 0);

  const visited = new Set<string>();
  const queue = nodes.filter((n) => (inDeg.get(n.id) ?? 0) === 0).sort(readingOrder);
  while (visited.size < nodes.length) {
    if (!queue.length) {
      // Break any cycle by picking the earliest unvisited node in reading order.
      const next = nodes.filter((n) => !visited.has(n.id)).sort(readingOrder)[0];
      if (!next) break;
      queue.push(next);
    }
    const u = queue.shift()!;
    if (visited.has(u.id)) continue;
    visited.add(u.id);
    const ul = layer.get(u.id) ?? 0;
    for (const vId of out.get(u.id) ?? []) {
      if (visited.has(vId)) continue;
      if (ul + 1 > (layer.get(vId) ?? 0)) layer.set(vId, ul + 1);
      const deg = (inDeg.get(vId) ?? 1) - 1;
      inDeg.set(vId, deg);
      if (deg <= 0) queue.push(byId.get(vId)!);
    }
  }

  const maxLayer = Math.max(...layer.values());
  const layers: { id: string; x: number; y: number; w: number; h: number }[][] = Array.from({ length: maxLayer + 1 }, () => []);
  for (const n of nodes) layers[layer.get(n.id) ?? 0].push(n);

  // Order each layer by predecessor barycenter (reduces crossing arrows between branches/merges).
  const indexInLayer = new Map<string, number>();
  layers[0].sort((a, b) => a.x - b.x || a.y - b.y || a.id.localeCompare(b.id));
  layers[0].forEach((n, idx) => indexInLayer.set(n.id, idx));
  for (let l = 1; l < layers.length; l++) {
    const scored = layers[l].map((n) => {
      const pIdx = (preds.get(n.id) ?? []).map((id) => indexInLayer.get(id)).filter((v): v is number => v !== undefined);
      const bary = pIdx.length ? pIdx.reduce((s, v) => s + v, 0) / pIdx.length : Infinity;
      return { n, bary };
    });
    scored.sort((a, b) => {
      if (Number.isFinite(a.bary) && Number.isFinite(b.bary) && Math.abs(a.bary - b.bary) > 0.01) return a.bary - b.bary;
      return a.n.x - b.n.x || a.n.y - b.n.y || a.n.id.localeCompare(b.n.id);
    });
    layers[l] = scored.map((s) => s.n);
    layers[l].forEach((n, idx) => indexInLayer.set(n.id, idx));
  }

  const rowWidths = layers.map((r) => r.reduce((s, n) => s + n.w, 0) + colGap * Math.max(0, r.length - 1));
  const rowHeights = layers.map((r) => Math.max(0, ...r.map((n) => n.h)));
  const maxW = Math.max(0, ...rowWidths);
  const pos = new Map<string, { x: number; y: number }>();
  let y = 0;
  for (let l = 0; l < layers.length; l++) {
    const r = layers[l];
    const rH = rowHeights[l];
    let x = (maxW - rowWidths[l]) / 2;
    for (const n of r) {
      pos.set(n.id, { x: Math.round(origin.x + x), y: Math.round(origin.y + y + (rH - n.h) / 2) });
      x += n.w + colGap;
    }
    y += rH + rowGap;
  }
  return { pos, w: Math.round(maxW), h: Math.round(Math.max(0, y - rowGap)) };
}

/** Topologically sorts blocks left-to-right using directed edges lifted to top-level ids, breaking ties by horizontal position. */
function topoOrderHorizontal(comp: Block[], edges: readonly CanvasEdge[], member: ReadonlyMap<string, string>): Block[] {
  const byId = new Map(comp.map((b) => [b.id, b]));
  const out = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const b of comp) {
    out.set(b.id, []);
    inDeg.set(b.id, 0);
  }
  const topOf = (id: string) => member.get(id) ?? id;
  const seen = new Set<string>();
  let hasDir = false;
  for (const e of edges) {
    const a = topOf(e.fromItem);
    const b = topOf(e.toItem);
    if (a === b || !byId.has(a) || !byId.has(b)) continue;
    const key = `${a}->${b}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.get(a)!.push(b);
    inDeg.set(b, (inDeg.get(b) ?? 0) + 1);
    hasDir = true;
  }
  const hOrder = (a: Block, b: Block) => a.x - b.x || a.y - b.y || a.id.localeCompare(b.id);
  if (!hasDir) return [...comp].sort(hOrder);

  const visited = new Set<string>();
  const result: Block[] = [];
  const queue = comp.filter((b) => (inDeg.get(b.id) ?? 0) === 0).sort(hOrder);
  while (result.length < comp.length) {
    if (!queue.length) {
      const next = comp.filter((b) => !visited.has(b.id)).sort(hOrder)[0];
      if (!next) break;
      queue.push(next);
    }
    const cur = queue.shift()!;
    if (visited.has(cur.id)) continue;
    visited.add(cur.id);
    result.push(cur);
    for (const vId of out.get(cur.id) ?? []) {
      if (visited.has(vId)) continue;
      const deg = (inDeg.get(vId) ?? 1) - 1;
      inDeg.set(vId, deg);
      if (deg <= 0) queue.push(byId.get(vId)!);
    }
  }
  return result;
}

/**
 * Groups top-level blocks into connected components along `edges` (lifting frame children to their frame).
 * Orders items inside each cluster topologically left-to-right.
 */
function clusterBlocks(blocks: Block[], edges: readonly CanvasEdge[], member: ReadonlyMap<string, string>): Block[][] {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const adj = new Map<string, Set<string>>();
  for (const b of blocks) adj.set(b.id, new Set());
  const topOf = (id: string) => member.get(id) ?? id;
  for (const e of edges) {
    const a = topOf(e.fromItem);
    const b = topOf(e.toItem);
    if (a === b || !byId.has(a) || !byId.has(b)) continue;
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  }

  const readingOrder = (a: Block, b: Block) => Math.round(a.y / 80) - Math.round(b.y / 80) || a.x - b.x || a.id.localeCompare(b.id);
  const horizontalOrder = (a: Block, b: Block) => a.x - b.x || a.y - b.y || a.id.localeCompare(b.id);
  const seeds = [...blocks].sort(readingOrder);
  const seen = new Set<string>();
  const clusters: Block[][] = [];
  for (const seed of seeds) {
    if (seen.has(seed.id)) continue;
    const comp: Block[] = [];
    const queue: Block[] = [seed];
    seen.add(seed.id);
    while (queue.length) {
      const cur = queue.shift()!;
      comp.push(cur);
      const next = [...adj.get(cur.id)!]
        .filter((id) => !seen.has(id))
        .map((id) => byId.get(id)!)
        .sort(horizontalOrder);
      for (const n of next) {
        seen.add(n.id);
        queue.push(n);
      }
    }
    clusters.push(comp.length > 1 ? topoOrderHorizontal(comp, edges, member) : comp);
  }
  return clusters;
}

export function planAutoFit(items: CanvasItem[], sizes: ReadonlyMap<string, { w: number; h: number }>, options: AutoFitOptions = {}): AutoFitPlan {
  const gap = options.gap ?? DEFAULTS.gap;
  const minGap = options.minGap ?? DEFAULTS.minGap;
  const pad = options.framePad ?? DEFAULTS.framePad;
  const arrange = options.arrange ?? false;
  const edges = options.edges ?? [];
  const layout = items.filter(isLayoutItem);
  const work = new Map<string, CanvasItem>(layout.map((i) => [i.id, { ...i }]));
  const orig = new Map(layout.map((i) => [i.id, i]));

  // 1. New sizes, anchored at each item's top-left corner.
  for (const [id, s] of sizes) {
    const i = work.get(id);
    if (!i || i.locked) continue;
    i.w = Math.round(s.w);
    i.h = Math.round(s.h);
  }

  // 2. Tidy each frame around its children.
  const member = frameMembership(layout);
  const childrenOf = new Map<string, CanvasItem[]>();
  for (const [childId, frameId] of member) {
    const list = childrenOf.get(frameId) ?? [];
    list.push(work.get(childId)!);
    childrenOf.set(frameId, list);
  }
  for (const [frameId, kids] of childrenOf) {
    const frame = work.get(frameId)!;
    const anyLocked = kids.some((k) => k.locked);
    if (arrange && !frame.locked && !anyLocked && kids.length > 1) {
      const layered = layoutLayered(kids, edges, { x: frame.x + pad.x, y: frame.y + pad.top }, { colGap: Math.max(gap, 44), rowGap: Math.max(gap, 68) });
      const packed =
        layered ??
        packShelf(
          [...kids].sort((a, b) => Math.round(a.y / 60) - Math.round(b.y / 60) || a.x - b.x || a.id.localeCompare(b.id)),
          { x: frame.x + pad.x, y: frame.y + pad.top },
          gap,
        );
      for (const k of kids) {
        const p = packed.pos.get(k.id);
        if (p) Object.assign(k, p);
      }
      frame.w = Math.round(Math.max(FRAME_MIN.w, packed.w + pad.x * 2));
      frame.h = Math.round(Math.max(FRAME_MIN.h, packed.h + pad.top + pad.bottom));
      continue;
    }
    const shifts = separateBlocks(kids.map((k) => ({ id: k.id, x: k.x, y: k.y, w: k.w, h: k.h, fixed: !!k.locked })), gap, minGap);
    for (const k of kids) {
      const s = shifts.get(k.id);
      if (s) Object.assign(k, s);
    }
    let minX = Math.min(...kids.map((k) => k.x));
    let minY = Math.min(...kids.map((k) => k.y));
    if (!frame.locked && !anyLocked) {
      // Pull the group into the frame's top-left padding, keeping the children's arrangement.
      const dx = frame.x + pad.x - minX;
      const dy = frame.y + pad.top - minY;
      if (dx || dy) {
        for (const k of kids) {
          k.x = Math.round(k.x + dx);
          k.y = Math.round(k.y + dy);
        }
      }
      minX += dx;
      minY += dy;
    }
    if (frame.locked) continue;
    const maxX = Math.max(...kids.map((k) => k.x + k.w));
    const maxY = Math.max(...kids.map((k) => k.y + k.h));
    const x1 = Math.min(frame.x, minX - pad.x);
    const y1 = Math.min(frame.y, minY - pad.top);
    // Snug when the children were pulled in; otherwise only ever grow (a locked child pins the layout).
    const x2 = anyLocked ? Math.max(frame.x + frame.w, maxX + pad.x) : maxX + pad.x;
    const y2 = anyLocked ? Math.max(frame.y + frame.h, maxY + pad.bottom) : maxY + pad.bottom;
    frame.x = Math.round(x1);
    frame.y = Math.round(y1);
    frame.w = Math.round(Math.max(FRAME_MIN.w, x2 - x1));
    frame.h = Math.round(Math.max(FRAME_MIN.h, y2 - y1));
  }

  // 3. Arrange or separate top-level blocks; a frame carries its children with it.
  const blocks: Block[] = [];
  for (const i of work.values()) {
    if (member.has(i.id)) continue;
    const kids = i.kind === "frame" ? (childrenOf.get(i.id) ?? []) : [];
    blocks.push({ id: i.id, x: i.x, y: i.y, w: i.w, h: i.h, fixed: !!i.locked || kids.some((k) => k.locked) });
  }
  const hasFixed = blocks.some((b) => b.fixed);
  const shifts = new Map<string, { x: number; y: number }>();
  if (arrange && !hasFixed && blocks.length > 1) {
    const origin = { x: Math.min(...blocks.map((b) => b.x)), y: Math.min(...blocks.map((b) => b.y)) };
    const topGap = Math.max(gap, 28);
    const clusters = clusterBlocks(blocks, edges, member);
    const packedClusters = clusters.map((comp, idx) => {
      const key = `cluster-${idx}`;
      if (comp.length > 1) {
        const hasPopulatedFrame = comp.some((b) => (childrenOf.get(b.id)?.length ?? 0) > 0);
        const edgeGap = Math.max(gap, hasPopulatedFrame ? 112 : 96);
        const rowW = comp.reduce((s, b) => s + b.w, 0) + edgeGap * (comp.length - 1);
        const maxW = Math.max(...comp.map((b) => b.w));
        const area = comp.reduce((s, b) => s + (b.w + edgeGap) * (b.h + edgeGap), 0);
        const limit = comp.length <= 6 || rowW <= 2600 ? rowW : Math.max(maxW, Math.round(Math.sqrt(area * 2.4)));
        const packed = packShelf(comp, { x: 0, y: 0 }, edgeGap, limit, hasPopulatedFrame ? "top" : "center");
        return { key, comp, packed };
      }
      const packed = packShelf(comp, { x: 0, y: 0 }, topGap);
      return { key, comp, packed };
    });
    const outer = packShelf(
      packedClusters.map((c) => ({ id: c.key, w: c.packed.w, h: c.packed.h })),
      origin,
      Math.max(topGap, 36),
    );
    for (const c of packedClusters) {
      const co = outer.pos.get(c.key)!;
      for (const b of c.comp) {
        const bp = c.packed.pos.get(b.id)!;
        const nx = Math.round(co.x + bp.x);
        const ny = Math.round(co.y + bp.y);
        if (nx !== b.x || ny !== b.y) shifts.set(b.id, { x: nx, y: ny });
      }
    }
  } else {
    for (const [id, s] of separateBlocks(blocks, gap, minGap)) shifts.set(id, s);
  }
  for (const [id, s] of shifts) {
    const i = work.get(id)!;
    const dx = s.x - i.x;
    const dy = s.y - i.y;
    i.x = s.x;
    i.y = s.y;
    for (const k of childrenOf.get(id) ?? []) {
      k.x += dx;
      k.y += dy;
    }
  }

  const plan: AutoFitPlan = { boxes: new Map(), resized: new Set(), moved: new Set() };
  for (const [id, i] of work) {
    const o = orig.get(id)!;
    const moved = i.x !== o.x || i.y !== o.y;
    const resized = i.w !== o.w || i.h !== o.h;
    if (!moved && !resized) continue;
    plan.boxes.set(id, { x: i.x, y: i.y, w: i.w, h: i.h });
    if (moved) plan.moved.add(id);
    if (resized) plan.resized.add(id);
  }
  return plan;
}

// ---- choosing a size from measurements ----

export interface FitRule {
  minW: number;
  minH: number;
  maxH: number;
  /** Width-to-height ratio that reads best for this kind of card. */
  aspect: number;
  /** Widths to try when the current one is cramped or awkward; empty keeps the width. */
  widths: number[];
  /** Keep at least this share of the height when shrinking (sticky notes stay note-shaped). */
  minShapeRatio?: number;
  /** How far the current aspect ratio may drift from `aspect` before trying other widths (default 3). */
  comfortFactor?: number;
}

/**
 * Picks the box for a card from its natural content height at a few widths. The current width wins while its
 * height fits under the cap and its shape is reasonable, so a deliberate size survives; otherwise the width that
 * gets closest to the kind's ideal shape, without overflowing, is used. Height grows to show everything (up to the
 * cap) and only shrinks when the card has a lot of empty space.
 */
export function chooseFit(
  current: { w: number; h: number },
  measure: (w: number) => number,
  rule: FitRule,
  needsWidth?: (w: number) => boolean,
): { w: number; h: number } {
  const clampH = (h: number) => Math.max(rule.minH, Math.min(rule.maxH, Math.ceil(h)));
  const factor = rule.comfortFactor ?? 3;
  const curNatural = measure(current.w);
  const curRatio = current.w / Math.max(1, clampH(curNatural));
  const curCramped = needsWidth ? needsWidth(current.w) : false;
  const comfortable = !curCramped && curNatural <= rule.maxH && curRatio <= rule.aspect * factor && curRatio >= rule.aspect / factor;
  let w = current.w;
  let natural = curNatural;
  if (!comfortable && rule.widths.length) {
    let best = { w, natural, score: Infinity };
    for (const cw of new Set([current.w, ...rule.widths.filter((x) => x >= rule.minW)])) {
      const n = cw === current.w ? curNatural : measure(cw);
      const overflow = Math.max(0, n - rule.maxH) / rule.maxH;
      const horizPenalty = (cw === current.w ? curCramped : needsWidth?.(cw)) ? 1.5 : 0;
      const score = Math.abs(Math.log(cw / Math.max(1, clampH(n)) / rule.aspect)) + overflow * 4 + horizPenalty + Math.abs(Math.log(cw / current.w)) * 0.2;
      if (score < best.score) best = { w: cw, natural: n, score };
    }
    w = best.w;
    natural = best.natural;
  }
  let h = clampH(natural);
  // Leave modest slack alone: only reclaim space when at least ~35% of the card is empty.
  if (w === current.w && h < current.h && h > current.h * 0.65) h = current.h;
  if (rule.minShapeRatio && h < current.h) h = Math.max(h, Math.min(current.h, Math.round(w * rule.minShapeRatio)));
  return { w: Math.round(w), h: Math.max(rule.minH, h) };
}

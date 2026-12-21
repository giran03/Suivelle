import type { CanvasEdge, CanvasItem } from "../../../types";
import { type Box, type EdgeRouting, arrowBetween, edgePath, intersects } from "./viewport";

export interface SmartEdgeResult {
  d: string;
  mid: { x: number; y: number };
  waypoints: Array<{ x: number; y: number }>;
  bounds: Box;
}

export type Side = "top" | "right" | "bottom" | "left";
export interface EdgePortAssignment {
  sideA: Side;
  sideB: Side;
  offsetA: number;
  offsetB: number;
}
const ALL_SIDES: readonly Side[] = ["top", "right", "bottom", "left"];
interface Pt {
  x: number;
  y: number;
}
interface Port extends Pt {
  side: Side;
  nx: number;
  ny: number;
  stubX: number;
  stubY: number;
}

const CLEARANCE = 20;
const STUB = 18;
const CORNER_R = 12;
const BEND_COST = 35;
const OBSTACLE_COST = 10_000;
const SELF_COST = 4_000;
const PORT_STEP = 14;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function sideNormal(side: Side): { nx: number; ny: number } {
  switch (side) {
    case "top":
      return { nx: 0, ny: -1 };
    case "right":
      return { nx: 1, ny: 0 };
    case "bottom":
      return { nx: 0, ny: 1 };
    case "left":
      return { nx: -1, ny: 0 };
  }
}

function makePort(box: Box, side: Side, offset = 0): Port {
  const { nx, ny } = sideNormal(side);
  let x = box.x + box.w / 2;
  let y = box.y + box.h / 2;
  if (side === "top" || side === "bottom") {
    const pad = Math.min(18, box.w * 0.25);
    x = clamp(x + offset, box.x + pad, box.x + box.w - pad);
    y = side === "top" ? box.y : box.y + box.h;
  } else {
    const pad = Math.min(18, box.h * 0.25);
    y = clamp(y + offset, box.y + pad, box.y + box.h - pad);
    x = side === "left" ? box.x : box.x + box.w;
  }
  return { x, y, side, nx, ny, stubX: x + nx * STUB, stubY: y + ny * STUB };
}

function pointInPaddedBox(x: number, y: number, b: Box, pad = 4): boolean {
  return x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad;
}

function segmentIntersectsBox(ax: number, ay: number, bx: number, by: number, r: Box, pad = 4): boolean {
  const rx1 = r.x - pad;
  const ry1 = r.y - pad;
  const rx2 = r.x + r.w + pad;
  const ry2 = r.y + r.h + pad;
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const checks: Array<[number, number]> = [
    [-dx, ax - rx1],
    [dx, rx2 - ax],
    [-dy, ay - ry1],
    [dy, ry2 - ay],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const rVal = q / p;
      if (p < 0) {
        if (rVal > t1) return false;
        if (rVal > t0) t0 = rVal;
      } else {
        if (rVal < t0) return false;
        if (rVal < t1) t1 = rVal;
      }
    }
  }
  return t0 <= t1;
}

function axisSegmentHitsAny(x1: number, y1: number, x2: number, y2: number, boxes: readonly Box[], pad = 4): boolean {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  for (const b of boxes) {
    if (maxX >= b.x - pad && minX <= b.x + b.w + pad && maxY >= b.y - pad && minY <= b.y + b.h + pad) {
      return true;
    }
  }
  return false;
}

function dedupeSorted(vals: number[], eps = 2): number[] {
  const sorted = [...vals].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) {
    const r = Math.round(v * 10) / 10;
    if (out.length === 0 || r - out[out.length - 1] > eps) out.push(r);
  }
  return out;
}

function centerOf(b: Box): Pt {
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}

function pickBestSides(from: Box, to: Box, obstacles: readonly Box[]): [Side, Side] {
  const cf = centerOf(from);
  const ct = centerOf(to);
  const dx = ct.x - cf.x;
  const dy = ct.y - cf.y;

  const primaryFrom: Side = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "right" : "left") : dy >= 0 ? "bottom" : "top";
  const primaryTo: Side = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "left" : "right") : dy >= 0 ? "top" : "bottom";

  const secondaryFrom: Side = Math.abs(dx) >= Math.abs(dy) ? (dy >= 0 ? "bottom" : "top") : dx >= 0 ? "right" : "left";
  const secondaryTo: Side = Math.abs(dx) >= Math.abs(dy) ? (dy >= 0 ? "top" : "bottom") : dx >= 0 ? "left" : "right";

  const fromStubBlocked = (s: Side) => {
    const p = makePort(from, s);
    return obstacles.some((o) => pointInPaddedBox(p.stubX, p.stubY, o, 2));
  };
  const toStubBlocked = (s: Side) => {
    const p = makePort(to, s);
    return obstacles.some((o) => pointInPaddedBox(p.stubX, p.stubY, o, 2));
  };

  const fSide = !fromStubBlocked(primaryFrom) ? primaryFrom : !fromStubBlocked(secondaryFrom) ? secondaryFrom : primaryFrom;
  const tSide = !toStubBlocked(primaryTo) ? primaryTo : !toStubBlocked(secondaryTo) ? secondaryTo : primaryTo;
  return [fSide, tSide];
}

function simplifyWaypoints(pts: Pt[]): Pt[] {
  if (pts.length <= 2) return pts;
  const deduped: Pt[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = deduped[deduped.length - 1];
    if (Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y) > 0.5) deduped.push(pts[i]);
  }
  if (deduped.length <= 2) return deduped;

  const out: Pt[] = [deduped[0]];
  for (let i = 1; i < deduped.length - 1; i++) {
    const a = out[out.length - 1];
    const b = deduped[i];
    const c = deduped[i + 1];
    const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (Math.abs(cross) > 1e-2) out.push(b);
  }
  out.push(deduped[deduped.length - 1]);
  return out;
}

function proximityCost(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  obstacles: readonly Box[],
  from: Box,
  to: Box,
  portA: Port,
  portB: Port,
): number {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  const isVert = Math.abs(x1 - x2) < 0.5;
  const onPortAxisA = isVert ? portA.nx === 0 && Math.abs(x1 - portA.x) < 1 : portA.ny === 0 && Math.abs(y1 - portA.y) < 1;
  const onPortAxisB = isVert ? portB.nx === 0 && Math.abs(x2 - portB.x) < 1 : portB.ny === 0 && Math.abs(y2 - portB.y) < 1;
  const nearPortA = onPortAxisA && Math.hypot(x1 - portA.x, y1 - portA.y) <= STUB + 2;
  const nearPortB = onPortAxisB && Math.hypot(x2 - portB.x, y2 - portB.y) <= STUB + 2;
  let penalty = 0;
  for (const o of obstacles) {
    if (isVert) {
      if (maxY < o.y - 8 || minY > o.y + o.h + 8) continue;
      const dist = x1 < o.x ? o.x - x1 : x1 > o.x + o.w ? x1 - (o.x + o.w) : 0;
      if (dist < 44) penalty += (44 - dist) * 1.2;
    } else {
      if (maxX < o.x - 8 || minX > o.x + o.w + 8) continue;
      const dist = y1 < o.y ? o.y - y1 : y1 > o.y + o.h ? y1 - (o.y + o.h) : 0;
      if (dist < 44) penalty += (44 - dist) * 1.2;
    }
  }
  if (!nearPortA && !nearPortB) {
    for (const s of [from, to]) {
      if (isVert) {
        if (maxY < s.y - 8 || minY > s.y + s.h + 8) continue;
        const dist = x1 < s.x ? s.x - x1 : x1 > s.x + s.w ? x1 - (s.x + s.w) : 0;
        if (dist < 44) penalty += (44 - dist) * 0.8;
      } else {
        if (maxX < s.x - 8 || minX > s.x + s.w + 8) continue;
        const dist = y1 < s.y ? s.y - y1 : y1 > s.y + s.h ? y1 - (s.y + s.h) : 0;
        if (dist < 44) penalty += (44 - dist) * 0.8;
      }
    }
  }
  return penalty;
}

function routeHananAStar(portA: Port, portB: Port, from: Box, to: Box, obstacles: readonly Box[]): Pt[] {
  const rawX = [
    portA.stubX,
    portB.stubX,
    (portA.stubX + portB.stubX) / 2,
    from.x - CLEARANCE,
    from.x + from.w + CLEARANCE,
    to.x - CLEARANCE,
    to.x + to.w + CLEARANCE,
  ];
  const rawY = [
    portA.stubY,
    portB.stubY,
    (portA.stubY + portB.stubY) / 2,
    from.y - CLEARANCE,
    from.y + from.h + CLEARANCE,
    to.y - CLEARANCE,
    to.y + to.h + CLEARANCE,
  ];

  for (const o of obstacles) {
    rawX.push(o.x - CLEARANCE, o.x + o.w + CLEARANCE);
    rawY.push(o.y - CLEARANCE, o.y + o.h + CLEARANCE);
  }

  // Add centered channel midpoints between non-overlapping left/right and top/bottom cards.
  const allBoxes = [from, to, ...obstacles];
  const byX = [...allBoxes].sort((a, b) => a.x - b.x);
  for (let i = 0; i < byX.length; i++) {
    const rightEdge = byX[i].x + byX[i].w;
    for (let j = i + 1; j < byX.length; j++) {
      const gap = byX[j].x - rightEdge;
      if (gap >= 24) {
        rawX.push(rightEdge + gap / 2);
        break;
      }
    }
  }
  const byY = [...allBoxes].sort((a, b) => a.y - b.y);
  for (let i = 0; i < byY.length; i++) {
    const bottomEdge = byY[i].y + byY[i].h;
    for (let j = i + 1; j < byY.length; j++) {
      const gap = byY[j].y - bottomEdge;
      if (gap >= 24) {
        rawY.push(bottomEdge + gap / 2);
        break;
      }
    }
  }

  const xs = dedupeSorted(rawX);
  const ys = dedupeSorted(rawY);
  const W = xs.length;
  const H = ys.length;

  const nearestIdx = (arr: number[], target: number) => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < arr.length; i++) {
      const d = Math.abs(arr[i] - target);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  const sx = nearestIdx(xs, portA.stubX);
  const sy = nearestIdx(ys, portA.stubY);
  const gx = nearestIdx(xs, portB.stubX);
  const gy = nearestIdx(ys, portB.stubY);

  const selfBoxes = [from, to];
  const totalStates = W * H * 3;
  const gScore = new Float64Array(totalStates).fill(Infinity);
  const parent = new Int32Array(totalStates).fill(-1);
  const closed = new Uint8Array(totalStates);

  const stateId = (ix: number, iy: number, dir: number) => (iy * W + ix) * 3 + dir;
  const startId = stateId(sx, sy, 0);
  gScore[startId] = 0;

  // Binary min-heap for fast A* priority queue
  const heapIdx: number[] = [startId];
  const heapF: number[] = [Math.abs(xs[sx] - xs[gx]) + Math.abs(ys[sy] - ys[gy])];
  const push = (id: number, f: number) => {
    let i = heapIdx.length;
    heapIdx.push(id);
    heapF.push(f);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= heapF[i]) break;
      [heapIdx[p], heapIdx[i]] = [heapIdx[i], heapIdx[p]];
      [heapF[p], heapF[i]] = [heapF[i], heapF[p]];
      i = p;
    }
  };
  const pop = (): number => {
    const top = heapIdx[0];
    const lastId = heapIdx.pop()!;
    const lastF = heapF.pop()!;
    if (heapIdx.length > 0) {
      heapIdx[0] = lastId;
      heapF[0] = lastF;
      let i = 0;
      const n = heapIdx.length;
      while (true) {
        let smallest = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < n && heapF[l] < heapF[smallest]) smallest = l;
        if (r < n && heapF[r] < heapF[smallest]) smallest = r;
        if (smallest === i) break;
        [heapIdx[i], heapIdx[smallest]] = [heapIdx[smallest], heapIdx[i]];
        [heapF[i], heapF[smallest]] = [heapF[smallest], heapF[i]];
        i = smallest;
      }
    }
    return top;
  };

  let goalState = -1;
  const goalDir = portB.nx !== 0 ? 1 : 2;
  const dirs: Array<[number, number, number]> = [
    [1, 0, 1],
    [-1, 0, 1],
    [0, 1, 2],
    [0, -1, 2],
  ];

  while (heapIdx.length > 0) {
    const cur = pop();
    if (closed[cur]) continue;
    closed[cur] = 1;

    const dir = cur % 3;
    const cell = (cur - dir) / 3;
    const ix = cell % W;
    const iy = (cell - ix) / W;

    if (ix === gx && iy === gy) {
      goalState = cur;
      break;
    }

    const curG = gScore[cur];
    const x1 = xs[ix];
    const y1 = ys[iy];

    for (const [dx, dy, nextDir] of dirs) {
      const nx = ix + dx;
      const ny = iy + dy;
      if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
      const nextId = stateId(nx, ny, nextDir);
      if (closed[nextId]) continue;

      const x2 = xs[nx];
      const y2 = ys[ny];
      let stepCost = Math.abs(x2 - x1) + Math.abs(y2 - y1);
      if (dir !== 0 && dir !== nextDir) stepCost += BEND_COST;
      if (nx === gx && ny === gy && nextDir !== goalDir) stepCost += BEND_COST;
      if (axisSegmentHitsAny(x1, y1, x2, y2, obstacles, 4)) stepCost += OBSTACLE_COST;
      if (axisSegmentHitsAny(x1, y1, x2, y2, selfBoxes, -2)) stepCost += SELF_COST;
      stepCost += proximityCost(x1, y1, x2, y2, obstacles, from, to, portA, portB);

      const candG = curG + stepCost;
      if (candG < gScore[nextId]) {
        gScore[nextId] = candG;
        parent[nextId] = cur;
        const h = Math.abs(x2 - xs[gx]) + Math.abs(y2 - ys[gy]);
        push(nextId, candG + h);
      }
    }
  }

  if (goalState === -1) {
    return simplifyWaypoints([portA, { x: portA.stubX, y: portA.stubY }, { x: portB.stubX, y: portB.stubY }, portB]);
  }

  const gridPts: Pt[] = [];
  let walk = goalState;
  while (walk !== -1) {
    const dir = walk % 3;
    const cell = (walk - dir) / 3;
    const ix = cell % W;
    const iy = (cell - ix) / W;
    gridPts.push({ x: xs[ix], y: ys[iy] });
    walk = parent[walk];
  }
  gridPts.reverse();

  return simplifyWaypoints([portA, ...gridPts, portB]);
}

function roundedElbowPath(pts: readonly Pt[], radius = CORNER_R): string {
  if (pts.length < 2) return "";
  if (pts.length === 2) return `M${pts[0].x} ${pts[0].y} L${pts[1].x} ${pts[1].y}`;
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const len1 = Math.hypot(b.x - a.x, b.y - a.y);
    const len2 = Math.hypot(c.x - b.x, c.y - b.y);
    const r = Math.min(radius, len1 / 2, len2 / 2);
    if (r < 1) {
      d += ` L${b.x} ${b.y}`;
      continue;
    }
    const p1x = b.x - ((b.x - a.x) / len1) * r;
    const p1y = b.y - ((b.y - a.y) / len1) * r;
    const p2x = b.x + ((c.x - b.x) / len2) * r;
    const p2y = b.y + ((c.y - b.y) / len2) * r;
    d += ` L${p1x} ${p1y} Q${b.x} ${b.y}, ${p2x} ${p2y}`;
  }
  const last = pts[pts.length - 1];
  d += ` L${last.x} ${last.y}`;
  return d;
}

/** Smooths the full path from start to end with midpoint quadratic splines (no sharp stub kinks). */
function strokeSmoothPath(pts: readonly Pt[]): string {
  if (pts.length < 2) return "";
  if (pts.length === 2) return `M${pts[0].x} ${pts[0].y} L${pts[1].x} ${pts[1].y}`;
  if (pts.length === 3) {
    return `M${pts[0].x} ${pts[0].y} Q${pts[1].x} ${pts[1].y}, ${pts[2].x} ${pts[2].y}`;
  }
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 2; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    d += ` Q${pts[i].x} ${pts[i].y}, ${mx} ${my}`;
  }
  const penult = pts[pts.length - 2];
  const last = pts[pts.length - 1];
  d += ` Q${penult.x} ${penult.y}, ${last.x} ${last.y}`;
  return d;
}

function portBezierPath(a: Port, b: Port): string {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const c = clamp(dist * 0.42, 44, 160);
  return `M${a.x} ${a.y} C${a.x + a.nx * c} ${a.y + a.ny * c}, ${b.x + b.nx * c} ${b.y + b.ny * c}, ${b.x} ${b.y}`;
}

function longestSegmentMidpoint(pts: readonly Pt[]): Pt {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (pts.length === 1) return pts[0];
  let bestLen = -1;
  let bestMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    if (len > bestLen) {
      bestLen = len;
      bestMid = { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 };
    }
  }
  return bestMid;
}

function boxOverlapArea(a: Box, b: Box, pad = 6): number {
  const ox = Math.min(a.x + a.w, b.x + b.w + pad) - Math.max(a.x, b.x - pad);
  const oy = Math.min(a.y + a.h, b.y + b.h + pad) - Math.max(a.y, b.y - pad);
  return ox > 0 && oy > 0 ? ox * oy : 0;
}

/**
 * Picks a label anchor along `pts` that avoids overlapping surrounding cards (`from`, `to`,
 * `obstacles`). Samples along segments (longest first) and, on vertical segments near a card,
 * slides along the segment or shifts just clear of the line before falling back to the midpoint.
 */
function pickSmartLabelPosition(pts: readonly Pt[], label: string | undefined, boxes: readonly Box[]): Pt {
  const fallback = longestSegmentMidpoint(pts);
  const clean = label?.trim();
  if (!clean || pts.length < 2 || boxes.length === 0) return fallback;

  const labelW = Math.max(48, clean.length * 7.2 + 16);
  const labelH = 20;
  const overlapCost = (cx: number, cy: number): number => {
    const lb: Box = { x: cx - labelW / 2, y: cy - 19, w: labelW, h: labelH };
    let area = 0;
    for (const b of boxes) area += boxOverlapArea(lb, b, 6);
    return area;
  };

  if (overlapCost(fallback.x, fallback.y) === 0) return fallback;

  const segs: Array<{ a: Pt; b: Pt; len: number }> = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    if (len >= 24) segs.push({ a: pts[i], b: pts[i + 1], len });
  }
  segs.sort((s1, s2) => s2.len - s1.len);

  const ts = [0.5, 0.35, 0.65, 0.25, 0.75, 0.15, 0.85];
  let bestPt = fallback;
  let bestCost = overlapCost(fallback.x, fallback.y);

  for (const { a, b } of segs) {
    const isVert = Math.abs(b.x - a.x) < 1;
    for (const t of ts) {
      const cx = a.x + (b.x - a.x) * t;
      const cy = a.y + (b.y - a.y) * t;
      const c0 = overlapCost(cx, cy);
      if (c0 === 0) return { x: Math.round(cx * 10) / 10, y: Math.round(cy * 10) / 10 };
      if (c0 < bestCost) {
        bestCost = c0;
        bestPt = { x: cx, y: cy };
      }
      if (isVert) {
        // If a card sits on one side of a vertical drop, shift the label to the open side.
        for (const shift of [labelW / 2 + 8, -(labelW / 2 + 8)]) {
          const cs = overlapCost(cx + shift, cy);
          if (cs === 0) return { x: Math.round((cx + shift) * 10) / 10, y: Math.round(cy * 10) / 10 };
          if (cs < bestCost) {
            bestCost = cs;
            bestPt = { x: cx + shift, y: cy };
          }
        }
      }
    }
  }
  return { x: Math.round(bestPt.x * 10) / 10, y: Math.round(bestPt.y * 10) / 10 };
}

function boundsOfPts(pts: readonly Pt[]): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX - CLEARANCE, y: minY - CLEARANCE, w: maxX - minX + CLEARANCE * 2, h: maxY - minY + CLEARANCE * 2 };
}

/**
 * Computes a smart, obstacle-avoiding connector route and SVG path between
 * `from` and `to`, upgrading `"straight"`, `"curved"`, and `"elbow"` styles.
 */
export function routeSmartEdge(
  from: Box,
  to: Box,
  routing: EdgeRouting,
  obstacles: readonly Box[],
  opts?: {
    selfLoop?: boolean;
    siblingIndex?: number;
    siblingCount?: number;
    sideA?: Side;
    sideB?: Side;
    offsetA?: number;
    offsetB?: number;
    label?: string;
  },
): SmartEdgeResult {
  if (opts?.selfLoop) {
    const x1 = from.x + from.w;
    const y1 = from.y + from.h * 0.35;
    const x2 = from.x + from.w * 0.65;
    const y2 = from.y;
    const loopPts = [
      { x: x1, y: y1 },
      { x: x1 + 44, y: y1 },
      { x: x1 + 44, y: y2 - 44 },
      { x: x2, y: y2 - 44 },
      { x: x2, y: y2 },
    ];
    return {
      d: strokeSmoothPath(loopPts),
      mid: { x: x1 + 36, y: y2 - 36 },
      waypoints: loopPts,
      bounds: boundsOfPts(loopPts),
    };
  }

  const siblingOffset =
    opts?.siblingCount && opts.siblingCount > 1 && opts.siblingIndex !== undefined
      ? (opts.siblingIndex - (opts.siblingCount - 1) / 2) * PORT_STEP
      : 0;

  if (intersects(from, to)) {
    const { a, b, mid } = arrowBetween(from, to);
    const pts = [a, b];
    return {
      d: edgePath(a, b, routing),
      mid,
      waypoints: pts,
      bounds: boundsOfPts(pts),
    };
  }

  // Scope obstacles to the corridor around (from, to) for fast routing on large boards
  const minX = Math.min(from.x, to.x) - 180;
  const minY = Math.min(from.y, to.y) - 180;
  const maxX = Math.max(from.x + from.w, to.x + to.w) + 180;
  const maxY = Math.max(from.y + from.h, to.y + to.h) + 180;
  let localObstacles = obstacles.filter(
    (o) => o.x + o.w >= minX && o.x <= maxX && o.y + o.h >= minY && o.y <= maxY,
  );
  if (localObstacles.length > 16) {
    const midX = (minX + maxX) / 2;
    const midY = (minY + maxY) / 2;
    localObstacles = [...localObstacles]
      .sort((a, b) => Math.hypot(a.x + a.w / 2 - midX, a.y + a.h / 2 - midY) - Math.hypot(b.x + b.w / 2 - midX, b.y + b.h / 2 - midY))
      .slice(0, 16);
  }

  const [defaultSideA, defaultSideB] = pickBestSides(from, to, localObstacles);
  const sideA = opts?.sideA ?? defaultSideA;
  const sideB = opts?.sideB ?? defaultSideB;
  const offsetA = opts?.offsetA ?? siblingOffset;
  const offsetB = opts?.offsetB ?? siblingOffset;
  const portA = makePort(from, sideA, offsetA);
  const portB = makePort(to, sideB, offsetB);

  const hasExplicitPorts = opts?.sideA !== undefined || opts?.sideB !== undefined || offsetA !== 0 || offsetB !== 0;
  const { a: directA, b: directB, mid: directMid } = arrowBetween(from, to);
  const corridorA = hasExplicitPorts ? portA : directA;
  const corridorB = hasExplicitPorts ? portB : directB;
  const directBlocked = localObstacles.some((o) => segmentIntersectsBox(corridorA.x, corridorA.y, corridorB.x, corridorB.y, o, 6));

  const surroundBoxes = [from, to, ...localObstacles];
  if (!directBlocked && routing !== "elbow") {
    if (routing === "curved") {
      const pts = [portA, portB];
      return {
        d: portBezierPath(portA, portB),
        mid: pickSmartLabelPosition(pts, opts?.label, surroundBoxes),
        waypoints: pts,
        bounds: boundsOfPts(pts),
      };
    }
    const pts = [corridorA, corridorB];
    return {
      d: edgePath(corridorA, corridorB, routing),
      mid: opts?.label?.trim()
        ? pickSmartLabelPosition(pts, opts.label, surroundBoxes)
        : hasExplicitPorts
          ? { x: (portA.x + portB.x) / 2, y: (portA.y + portB.y) / 2 }
          : directMid,
      waypoints: pts,
      bounds: boundsOfPts(pts),
    };
  }

  const waypoints = routeHananAStar(portA, portB, from, to, localObstacles);

  const d =
    routing === "elbow"
      ? roundedElbowPath(waypoints)
      : routing === "curved"
        ? strokeSmoothPath(waypoints)
        : waypoints.length <= 2
          ? `M${waypoints[0].x} ${waypoints[0].y} L${waypoints[1].x} ${waypoints[1].y}`
          : roundedElbowPath(waypoints, CORNER_R);

  return {
    d,
    mid: pickSmartLabelPosition(waypoints, opts?.label, surroundBoxes),
    waypoints,
    bounds: boundsOfPts(waypoints),
  };
}

/** Collects non-ink, non-frame obstacle boxes for smart edge routing. */
export function collectEdgeObstacles(
  items: readonly CanvasItem[],
  excludeIds: ReadonlySet<string>,
  liveMoving?: ReadonlyMap<string, CanvasItem>,
  dx = 0,
  dy = 0,
): Box[] {
  const out: Box[] = [];
  for (const i of items) {
    if (i.kind === "ink" || i.kind === "frame" || i.archivedAt || excludeIds.has(i.id)) continue;
    if (liveMoving?.has(i.id)) {
      out.push({ x: i.x + dx, y: i.y + dy, w: i.w, h: i.h });
    } else {
      out.push(i);
    }
  }
  return out;
}

/**
 * Computes sibling edge index/count per `(from, to)` pair so parallel or
 * bidirectional arrows spread neatly along the card border.
 */
export function computeSiblingSlots(edges: readonly CanvasEdge[]): Map<string, { index: number; count: number }> {
  const groups = new Map<string, CanvasEdge[]>();
  for (const e of edges) {
    const key = e.fromItem < e.toItem ? `${e.fromItem}|${e.toItem}` : `${e.toItem}|${e.fromItem}`;
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  }
  const slots = new Map<string, { index: number; count: number }>();
  for (const list of groups.values()) {
    if (list.length <= 1) continue;
    list.forEach((e, idx) => slots.set(e.id, { index: idx, count: list.length }));
  }
  return slots;
}

/**
 * Assigns smart source/target sides and per-face offsets across all edges on the board:
 * 1. Short/adjacent edges claim their natural faces first.
 * 2. Subsequent edges avoid sides already occupied by other edges—especially incoming
 *    arrowheads—so a new arrow originates/terminates on an open aligned face (e.g. `right`
 *    -> `left` across columns) rather than colliding on top of an existing arrowhead.
 * 3. Multiple edges sharing the same `(item, side)` are sorted by the opposite endpoint's
 *    coordinate and spread symmetrically along the border to prevent overlap/crossings.
 */
export function computeEdgePortAssignments(
  edges: readonly CanvasEdge[],
  boxOf: (itemId: string) => Box | undefined,
  obstacles: readonly Box[] = [],
): Map<string, EdgePortAssignment> {
  interface PortUsage {
    total: number;
    arrowheads: number;
  }
  const usage = new Map<string, PortUsage>();
  const portKey = (id: string, side: Side) => `${id}|${side}`;
  const getUsage = (id: string, side: Side): PortUsage => usage.get(portKey(id, side)) ?? { total: 0, arrowheads: 0 };
  const addUsage = (id: string, side: Side, hasArrowhead: boolean) => {
    const k = portKey(id, side);
    const prev = getUsage(id, side);
    usage.set(k, { total: prev.total + 1, arrowheads: prev.arrowheads + (hasArrowhead ? 1 : 0) });
  };

  // Sort shortest edges first so direct neighbors reserve their primary face before long cross-column edges.
  const ordered = edges
    .map((edge) => {
      const from = boxOf(edge.fromItem);
      const to = boxOf(edge.toItem);
      if (!from || !to) return null;
      const cf = centerOf(from);
      const ct = centerOf(to);
      return { edge, from, to, dist: Math.hypot(ct.x - cf.x, ct.y - cf.y) };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null && entry.edge.fromItem !== entry.edge.toItem)
    .sort((a, b) => a.dist - b.dist);

  const chosen = new Map<string, { sideA: Side; sideB: Side }>();

  for (const { edge, from, to, dist } of ordered) {
    const cf = centerOf(from);
    const ct = centerOf(to);
    const dx = ct.x - cf.x;
    const dy = ct.y - cf.y;
    const norm = dist || 1;
    const ux = dx / norm;
    const uy = dy / norm;

    // Detect clear horizontal column separation so cross-column edges favor right/left over occupied top/bottom.
    const hSeparated = from.x + from.w + 8 < to.x || to.x + to.w + 8 < from.x;

    const scoreSide = (itemId: string, box: Box, side: Side, dirX: number, dirY: number): number => {
      const { nx, ny } = sideNormal(side);
      const align = nx * dirX + ny * dirY; // [-1, 1]
      const u = getUsage(itemId, side);
      const stub = makePort(box, side);
      const stubBlocked = obstacles.some(
        (o) => o !== box && pointInPaddedBox(stub.stubX, stub.stubY, o, 2),
      );
      let score = align * 2.0;
      if (hSeparated && (side === "left" || side === "right") && align > 0.1) score += 0.45;
      // Strongly avoid sides that already hold an incoming arrowhead or existing connections.
      score -= u.arrowheads * 2.6 + (u.total - u.arrowheads) * 1.6;
      if (stubBlocked) score -= 5.0;
      return score;
    };

    let bestSideA: Side = "right";
    let bestScoreA = -Infinity;
    for (const s of ALL_SIDES) {
      const sc = scoreSide(edge.fromItem, from, s, ux, uy);
      if (sc > bestScoreA) {
        bestScoreA = sc;
        bestSideA = s;
      }
    }

    let bestSideB: Side = "left";
    let bestScoreB = -Infinity;
    for (const s of ALL_SIDES) {
      const sc = scoreSide(edge.toItem, to, s, -ux, -uy);
      if (sc > bestScoreB) {
        bestScoreB = sc;
        bestSideB = s;
      }
    }

    chosen.set(edge.id, { sideA: bestSideA, sideB: bestSideB });
    // Target always receives an arrowhead in default ("end") mode; source has one only if bidirectional.
    let heads = "end";
    if (edge.styleJson) {
      try {
        const parsed = JSON.parse(edge.styleJson) as { heads?: string };
        if (parsed.heads) heads = parsed.heads;
      } catch {
        // ignore malformed styleJson
      }
    }
    addUsage(edge.fromItem, bestSideA, heads === "both");
    addUsage(edge.toItem, bestSideB, heads !== "none");
  }

  // Group endpoints sharing the same (itemId, side) and spread them by the opposite center coordinate.
  interface EndpointRef {
    edgeId: string;
    isSource: boolean;
    otherCoord: number;
  }
  const sideBuckets = new Map<string, EndpointRef[]>();
  for (const { edge, from, to } of ordered) {
    const sides = chosen.get(edge.id);
    if (!sides) continue;
    const cf = centerOf(from);
    const ct = centerOf(to);
    const keyA = portKey(edge.fromItem, sides.sideA);
    const listA = sideBuckets.get(keyA) ?? [];
    listA.push({
      edgeId: edge.id,
      isSource: true,
      otherCoord: sides.sideA === "top" || sides.sideA === "bottom" ? ct.x : ct.y,
    });
    sideBuckets.set(keyA, listA);

    const keyB = portKey(edge.toItem, sides.sideB);
    const listB = sideBuckets.get(keyB) ?? [];
    listB.push({
      edgeId: edge.id,
      isSource: false,
      otherCoord: sides.sideB === "top" || sides.sideB === "bottom" ? cf.x : cf.y,
    });
    sideBuckets.set(keyB, listB);
  }

  const out = new Map<string, EdgePortAssignment>();
  for (const [edgeId, { sideA, sideB }] of chosen) {
    out.set(edgeId, { sideA, sideB, offsetA: 0, offsetB: 0 });
  }
  for (const list of sideBuckets.values()) {
    if (list.length <= 1) continue;
    list.sort((a, b) => a.otherCoord - b.otherCoord);
    list.forEach((ref, idx) => {
      const offset = (idx - (list.length - 1) / 2) * PORT_STEP;
      const entry = out.get(ref.edgeId);
      if (!entry) return;
      if (ref.isSource) entry.offsetA = offset;
      else entry.offsetB = offset;
    });
  }
  return out;
}

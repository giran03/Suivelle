export type InkTool = "pen" | "fountain" | "pencil" | "highlighter" | "eraser";
export type PressureCurve = "soft" | "linear" | "firm";
export type SmoothingLevel = "off" | "low" | "medium" | "high";

export interface SmoothingConfig {
  minCutoff: number;
  beta: number;
  postPasses: number;
}

export const SMOOTHING_CONFIGS: Record<SmoothingLevel, SmoothingConfig> = {
  off: { minCutoff: 0, beta: 0, postPasses: 0 },
  low: { minCutoff: 4.0, beta: 0.12, postPasses: 0 },
  medium: { minCutoff: 2.8, beta: 0.08, postPasses: 1 },
  high: { minCutoff: 1.4, beta: 0.04, postPasses: 2 },
};
export type PaperTemplate = "blank" | "dot" | "grid" | "lined" | "cornell" | "isometric";
export type PaperSize = "a4" | "letter" | "slide" | "square" | "card";
export type PaperTone = "auto" | "warm" | "white" | "dark";

/** [x, y, pressure, tiltX, tiltY, tMs] */
export type InkPoint = [number, number, number, number, number, number];

export interface InkStroke {
  id: string;
  tool: Exclude<InkTool, "eraser">;
  /** `"ink"` means theme-adaptive neutral ink; otherwise a hex color. */
  color: string;
  width: number;
  points: InkPoint[];
  /** Render vertices as crisp straight segments with sharp corners (used for lines, arrows, rects). */
  sharp?: boolean;
}

export interface InkTextBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
  color: string;
  fontSize: number;
}

export interface InkPage {
  id: string;
  template: PaperTemplate;
  tone: PaperTone;
  backdropHash?: string | null;
  strokes: InkStroke[];
  textBoxes?: InkTextBox[];
}

export interface InkDocument {
  version: 1;
  title: string;
  pageSize: PaperSize;
  pages: InkPage[];
  transcript?: string;
}

export const PAPER_DIMS: Record<PaperSize, [number, number]> = {
  a4: [794, 1123],
  letter: [816, 1056],
  slide: [1280, 720],
  square: [900, 900],
  card: [720, 480],
};

export const HIGHLIGHTER_WIDTH_MULT = 3.8;
export const HIGHLIGHTER_DEFAULT_COLOR = "#f2c94c";

export const INK_SWATCHES = [
  { id: "ink", label: "Adaptive ink" },
  { id: "#000000", label: "Black" },
  { id: "#3d63f0", label: "Sapphire" },
  { id: "#e04f4f", label: "Crimson" },
  { id: "#2ea063", label: "Emerald" },
  { id: "#f2c94c", label: "Yellow" },
  { id: "#d99226", label: "Amber" },
  { id: "#8b5cf6", label: "Violet" },
] as const;

export function quantizePoint(
  x: number,
  y: number,
  pressure: number,
  tiltX: number,
  tiltY: number,
  tMs: number,
): InkPoint {
  return [
    Math.round(x * 10) / 10,
    Math.round(y * 10) / 10,
    Math.round(Math.max(0.05, Math.min(1, pressure)) * 1000) / 1000,
    Math.round(tiltX),
    Math.round(tiltY),
    Math.round(tMs),
  ];
}

/** Adaptive low-pass filter for jitter-free slow writing without fast-stroke lag. */
export class OneEuroFilter {
  private prevX: number | null = null;
  private prevDx = 0;
  private prevT: number | null = null;

  constructor(
    private minCutoff = 1.2,
    private beta = 0.025,
    private dCutoff = 1.0,
  ) {}

  setParams(minCutoff: number, beta: number, dCutoff = 1.0): void {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  reset(): void {
    this.prevX = null;
    this.prevDx = 0;
    this.prevT = null;
  }

  private alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / Math.max(dt, 1e-4));
  }

  filter(x: number, tSec: number): number {
    if (this.prevX === null || this.prevT === null) {
      this.prevX = x;
      this.prevT = tSec;
      return x;
    }
    const rawDt = tSec - this.prevT;
    if (rawDt < 0.0005) {
      // Coalesced pen samples often share a timestamp: smooth gently without spiking velocity.
      const ax = this.alpha(this.minCutoff, 0.004);
      const out = ax * x + (1 - ax) * this.prevX;
      this.prevX = out;
      return out;
    }
    const dt = Math.min(rawDt, 0.1);
    const dx = (x - this.prevX) / dt;
    const ad = this.alpha(this.dCutoff, dt);
    const edx = ad * dx + (1 - ad) * this.prevDx;
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const ax = this.alpha(cutoff, dt);
    const out = ax * x + (1 - ax) * this.prevX;
    this.prevX = out;
    this.prevDx = edx;
    this.prevT = tSec;
    return out;
  }
}

/**
 * 2D speed-coupled 1€ filter: computes a single cutoff from Euclidean speed
 * so X and Y share identical phase delay (preventing pinched/flattened curves).
 */
export class OneEuroFilter2D {
  private prevX: number | null = null;
  private prevY: number | null = null;
  private prevSpeed = 0;
  private prevT: number | null = null;

  constructor(
    private minCutoff = 2.8,
    private beta = 0.08,
    private dCutoff = 1.0,
  ) {}

  setParams(minCutoff: number, beta: number, dCutoff = 1.0): void {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  reset(): void {
    this.prevX = null;
    this.prevY = null;
    this.prevSpeed = 0;
    this.prevT = null;
  }

  private alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * Math.max(cutoff, 0.01));
    return 1 / (1 + tau / Math.max(dt, 1e-4));
  }

  filter(x: number, y: number, tSec: number): [number, number] {
    if (this.prevX === null || this.prevY === null || this.prevT === null) {
      this.prevX = x;
      this.prevY = y;
      this.prevT = tSec;
      return [x, y];
    }
    const rawDt = tSec - this.prevT;
    const dt = rawDt < 0.0005 ? 0.004 : Math.min(rawDt, 0.1);
    const speed = Math.hypot(x - this.prevX, y - this.prevY) / dt;
    const ad = this.alpha(this.dCutoff, dt);
    const edSpeed = ad * speed + (1 - ad) * this.prevSpeed;
    const cutoff = this.minCutoff + this.beta * edSpeed;
    const a = this.alpha(cutoff, dt);
    const ox = a * x + (1 - a) * this.prevX;
    const oy = a * y + (1 - a) * this.prevY;
    this.prevX = ox;
    this.prevY = oy;
    this.prevSpeed = edSpeed;
    if (rawDt >= 0.0005) this.prevT = tSec;
    return [ox, oy];
  }
}

/** Endpoint-preserving weighted average smoothing to eliminate residual pen jitter. */
export function smoothStrokePoints(points: InkPoint[], passes = 2): InkPoint[] {
  if (passes <= 0 || points.length < 3) return points;
  let cur: InkPoint[] = points;
  for (let pass = 0; pass < passes; pass++) {
    const next: InkPoint[] = new Array(cur.length);
    next[0] = cur[0];
    next[cur.length - 1] = cur[cur.length - 1];
    for (let i = 1; i < cur.length - 1; i++) {
      const a = cur[i - 1];
      const b = cur[i];
      const c = cur[i + 1];
      next[i] = quantizePoint(
        0.25 * a[0] + 0.5 * b[0] + 0.25 * c[0],
        0.25 * a[1] + 0.5 * b[1] + 0.25 * c[1],
        0.25 * a[2] + 0.5 * b[2] + 0.25 * c[2],
        b[3],
        b[4],
        b[5],
      );
    }
    cur = next;
  }
  return cur;
}

export function resolvePaperColors(
  tone: PaperTone,
  isDark: boolean,
): { bg: string; line: string; ink: string; darkSurface: boolean } {
  const effectiveDark = tone === "dark" || (tone === "auto" && isDark);
  if (tone === "warm") {
    return { bg: "#f7f4eb", line: "rgba(92, 82, 64, 0.16)", ink: "#1b1f27", darkSurface: false };
  }
  if (tone === "white") {
    return { bg: "#ffffff", line: "rgba(27, 31, 39, 0.12)", ink: "#1b1f27", darkSurface: false };
  }
  if (effectiveDark) {
    return { bg: "#161920", line: "rgba(227, 230, 237, 0.12)", ink: "#e3e6ed", darkSurface: true };
  }
  return { bg: "#ffffff", line: "rgba(27, 31, 39, 0.12)", ink: "#1b1f27", darkSurface: false };
}

export function renderTemplate(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  template: PaperTemplate,
  tone: PaperTone,
  isDark: boolean,
): void {
  if (template === "blank") return;
  const { line } = resolvePaperColors(tone, isDark);
  ctx.save();
  ctx.strokeStyle = line;
  ctx.fillStyle = line;
  ctx.lineWidth = 1;

  const step = 28;
  if (template === "dot") {
    for (let y = step; y < h; y += step) {
      for (let x = step; x < w; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.15, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (template === "grid") {
    ctx.beginPath();
    for (let x = step; x < w; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = step; y < h; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
  } else if (template === "lined") {
    ctx.beginPath();
    for (let y = step * 2; y < h - step; y += step) {
      ctx.moveTo(32, y);
      ctx.lineTo(w - 32, y);
    }
    ctx.stroke();
  } else if (template === "cornell") {
    const marginX = Math.round(w * 0.28);
    const footerY = Math.round(h * 0.82);
    const headerY = 76;
    ctx.beginPath();
    for (let y = headerY + step; y < footerY; y += step) {
      ctx.moveTo(marginX, y);
      ctx.lineTo(w - 28, y);
    }
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(28, headerY);
    ctx.lineTo(w - 28, headerY);
    ctx.moveTo(marginX, headerY);
    ctx.lineTo(marginX, footerY);
    ctx.moveTo(28, footerY);
    ctx.lineTo(w - 28, footerY);
    ctx.stroke();
  } else if (template === "isometric") {
    const dx = step;
    const dy = step * Math.tan(Math.PI / 6);
    ctx.beginPath();
    for (let x = -h; x < w + h; x += dx) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x + h * Math.sqrt(3) * 0.5, h);
      ctx.moveTo(x, 0);
      ctx.lineTo(x - h * Math.sqrt(3) * 0.5, h);
    }
    for (let y = dy; y < h; y += dy * 2) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function strokeWidthFor(stroke: InkStroke, p: InkPoint, prev?: InkPoint): number {
  const [, , pressure, tx, ty] = p;
  if (stroke.tool === "highlighter") return stroke.width * HIGHLIGHTER_WIDTH_MULT;
  if (stroke.tool === "pencil") {
    const tiltFactor = 1 + Math.min(0.4, (Math.abs(tx) + Math.abs(ty)) / 120);
    return stroke.width * (0.55 + 0.55 * pressure) * tiltFactor;
  }
  if (stroke.tool === "fountain") {
    let angleScale = 1;
    if (prev) {
      const dx = p[0] - prev[0];
      const dy = p[1] - prev[1];
      const ang = Math.atan2(dy, dx);
      angleScale = 0.65 + 0.65 * Math.abs(Math.sin(ang - Math.PI / 4));
    }
    return stroke.width * (0.45 + 0.9 * pressure) * angleScale;
  }
  return stroke.width * (0.45 + 0.85 * pressure);
}

function samePt(a: InkPoint, b: InkPoint, eps = 0.6): boolean {
  return Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;
}

function isLegacyArrow(pts: readonly InkPoint[]): boolean {
  return pts.length === 5 && samePt(pts[1], pts[3]);
}

function isLegacyRect(pts: readonly InkPoint[]): boolean {
  if (pts.length !== 5 || !samePt(pts[0], pts[4])) return false;
  for (let i = 0; i < 4; i++) {
    const dx = Math.abs(pts[i + 1][0] - pts[i][0]);
    const dy = Math.abs(pts[i + 1][1] - pts[i][1]);
    if (dx > 0.6 && dy > 0.6) return false;
  }
  return true;
}

export function renderStroke(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  tone: PaperTone,
  isDark: boolean,
  blend = true,
): void {
  const pts = stroke.points;
  if (!pts.length) return;
  const { ink, darkSurface } = resolvePaperColors(tone, isDark);
  const color = stroke.color === "ink" ? ink : stroke.color;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  if (stroke.tool === "highlighter") {
    ctx.globalAlpha = 0.28;
    ctx.globalCompositeOperation = blend ? (darkSurface ? "screen" : "multiply") : "source-over";
    ctx.lineCap = "butt";
    ctx.lineJoin = "round";
  } else if (stroke.tool === "pencil") {
    ctx.globalAlpha = 0.65;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  } else {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }

  if (pts.length === 1) {
    const w = strokeWidthFor(stroke, pts[0]);
    ctx.beginPath();
    ctx.arc(pts[0][0], pts[0][1], w / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  const arrowShape = isLegacyArrow(pts);
  const rectShape = isLegacyRect(pts);
  if (stroke.sharp || arrowShape || rectShape) {
    ctx.lineWidth = strokeWidthFor(stroke, pts[0]);
    if (arrowShape) {
      ctx.lineCap = "round";
      ctx.lineJoin = "miter";
      ctx.miterLimit = 6;
      // Shaft
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      ctx.lineTo(pts[1][0], pts[1][1]);
      ctx.stroke();
      // Clean symmetric chevron arrowhead without doubling over the left wing.
      ctx.beginPath();
      ctx.moveTo(pts[2][0], pts[2][1]);
      ctx.lineTo(pts[1][0], pts[1][1]);
      ctx.lineTo(pts[4][0], pts[4][1]);
      ctx.stroke();
      ctx.restore();
      return;
    }
    const closed = rectShape || (pts.length >= 4 && samePt(pts[0], pts[pts.length - 1]));
    ctx.lineJoin = "miter";
    ctx.miterLimit = 6;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    const end = closed ? pts.length - 1 : pts.length;
    for (let i = 1; i < end; i++) {
      ctx.lineTo(pts[i][0], pts[i][1]);
    }
    if (closed) ctx.closePath();
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (stroke.tool === "highlighter" || stroke.tool === "pencil") {
    if (stroke.tool === "pencil") {
      let sumP = 0;
      let sumTx = 0;
      let sumTy = 0;
      for (const p of pts) {
        sumP += p[2];
        sumTx += Math.abs(p[3]);
        sumTy += Math.abs(p[4]);
      }
      const n = pts.length;
      const avgPt: InkPoint = [pts[0][0], pts[0][1], sumP / n, sumTx / n, sumTy / n, pts[0][5]];
      ctx.lineWidth = strokeWidthFor(stroke, avgPt);
    } else {
      ctx.lineWidth = strokeWidthFor(stroke, pts[0]);
    }
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2;
      const my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
    ctx.restore();
    return;
  }

  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const mx0 = i === 1 ? p0[0] : (pts[i - 2][0] + p0[0]) / 2;
    const my0 = i === 1 ? p0[1] : (pts[i - 2][1] + p0[1]) / 2;
    const mx1 = i === pts.length - 1 ? p1[0] : (p0[0] + p1[0]) / 2;
    const my1 = i === pts.length - 1 ? p1[1] : (p0[1] + p1[1]) / 2;
    ctx.lineWidth = strokeWidthFor(stroke, p1, p0);
    ctx.beginPath();
    ctx.moveTo(mx0, my0);
    ctx.quadraticCurveTo(p0[0], p0[1], mx1, my1);
    ctx.stroke();
  }
  ctx.restore();
}

export function renderPage(
  ctx: CanvasRenderingContext2D,
  page: InkPage,
  w: number,
  h: number,
  isDark: boolean,
  backdropImg?: HTMLImageElement | null,
): void {
  const { bg } = resolvePaperColors(page.tone, isDark);
  ctx.save();
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  if (backdropImg && backdropImg.naturalWidth > 0) {
    const scale = Math.min(w / backdropImg.naturalWidth, h / backdropImg.naturalHeight);
    const dw = backdropImg.naturalWidth * scale;
    const dh = backdropImg.naturalHeight * scale;
    ctx.drawImage(backdropImg, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }
  if (!backdropImg || page.template !== "blank") {
    renderTemplate(ctx, w, h, page.template, page.tone, isDark);
  }
  for (const stroke of page.strokes) {
    renderStroke(ctx, stroke, page.tone, isDark);
  }
  if (page.textBoxes?.length) {
    const { ink } = resolvePaperColors(page.tone, isDark);
    for (const tb of page.textBoxes) {
      if (!tb.text.trim()) continue;
      ctx.save();
      ctx.fillStyle = tb.color === "ink" ? ink : tb.color;
      ctx.font = `500 ${tb.fontSize}px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`;
      ctx.textBaseline = "top";
      const lineH = Math.round(tb.fontSize * 1.38);
      const maxW = Math.max(40, tb.w - 8);
      let cy = tb.y + 4;
      for (const rawLine of tb.text.split("\n")) {
        const words = rawLine.split(" ");
        let line = "";
        for (const word of words) {
          const test = line ? `${line} ${word}` : word;
          if (ctx.measureText(test).width > maxW && line) {
            ctx.fillText(line, tb.x + 4, cy);
            cy += lineH;
            line = word;
          } else {
            line = test;
          }
        }
        ctx.fillText(line, tb.x + 4, cy);
        cy += lineH;
      }
      ctx.restore();
    }
  }
  ctx.restore();
}

function distToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

function effectiveHalfWidth(stroke: InkStroke): number {
  return stroke.tool === "highlighter" ? stroke.width * HIGHLIGHTER_WIDTH_MULT * 0.5 : stroke.width * 0.6;
}

export function hitTestStroke(stroke: InkStroke, x: number, y: number, radius: number): boolean {
  const hitR = radius + effectiveHalfWidth(stroke);
  const rSq = hitR * hitR;
  const pts = stroke.points;
  if (!pts.length) return false;
  if (pts.length === 1) {
    return (x - pts[0][0]) ** 2 + (y - pts[0][1]) ** 2 <= rSq;
  }
  for (let i = 1; i < pts.length; i++) {
    if (distToSegmentSq(x, y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= rSq) {
      return true;
    }
  }
  return false;
}

export function applyPressureCurve(pressure: number, curve: PressureCurve = "linear"): number {
  const p = Math.max(0.05, Math.min(1, pressure));
  if (curve === "soft") return Math.pow(p, 0.7);
  if (curve === "firm") return Math.pow(p, 1.45);
  return p;
}

export function isStylusEraser(e: { pointerType?: string; button?: number; buttons?: number }): boolean {
  return e.pointerType === "pen" && (e.button === 5 || ((e.buttons ?? 0) & 32) !== 0);
}

export function isStylusBarrel(e: { pointerType?: string; button?: number; buttons?: number }): boolean {
  return e.pointerType === "pen" && (e.button === 2 || ((e.buttons ?? 0) & 2) !== 0);
}

export function extractCoalescedEvents(e: PointerEvent): PointerEvent[] {
  if (typeof e.getCoalescedEvents === "function") {
    const list = e.getCoalescedEvents();
    if (list.length > 0) return list;
  }
  return [e];
}

export function extractPredictedEvents(e: PointerEvent): PointerEvent[] {
  if (typeof e.getPredictedEvents === "function") {
    return e.getPredictedEvents();
  }
  return [];
}

export interface StrokeBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function strokeBounds(stroke: InkStroke): StrokeBox {
  if (!stroke.points.length) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of stroke.points) {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
  }
  const pad = Math.max(4, stroke.tool === "highlighter" ? stroke.width * HIGHLIGHTER_WIDTH_MULT * 0.6 : stroke.width * 2);
  return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
}

export function strokeIntersectsBox(stroke: InkStroke, box: StrokeBox): boolean {
  const b = strokeBounds(stroke);
  return b.x < box.x + box.w && b.x + b.w > box.x && b.y < box.y + box.h && b.y + b.h > box.y;
}

/** Splits a stroke around an eraser circle, returning remaining sub-strokes (or empty if erased). */
export function eraseStrokeSegment(stroke: InkStroke, x: number, y: number, radius: number): InkStroke[] {
  const hitR = radius + effectiveHalfWidth(stroke);
  const rSq = hitR * hitR;
  const out: InkPoint[][] = [];
  let cur: InkPoint[] = [];
  for (const p of stroke.points) {
    const inside = (p[0] - x) ** 2 + (p[1] - y) ** 2 <= rSq;
    if (inside) {
      if (cur.length >= 2) out.push(cur);
      cur = [];
    } else {
      cur.push(p);
    }
  }
  if (cur.length >= 2) out.push(cur);
  return out.map((points, idx) => ({
    ...stroke,
    id: idx === 0 && out.length === 1 ? stroke.id : `${stroke.id}-${idx}`,
    points,
  }));
}

export type InkShapeKind = "line" | "arrow" | "rect" | "ellipse";

/** Builds quantized InkPoints for crisp geometric shapes (shared by Paper Studio & Canvas Ink). */
export function buildShapePoints(
  kind: InkShapeKind,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  pressure = 0.5,
  t = 0,
): InkPoint[] {
  const pt = (x: number, y: number, i: number) => quantizePoint(x, y, pressure, 0, 0, t + i);
  if (kind === "line") {
    return [pt(x1, y1, 0), pt(x2, y2, 1)];
  }
  if (kind === "arrow") {
    const angle = Math.atan2(y2 - y1, x2 - x1);
    const len = Math.hypot(x2 - x1, y2 - y1);
    const head = Math.min(24, Math.max(10, len * 0.28));
    const spread = Math.PI / 6;
    const lx = x2 - head * Math.cos(angle - spread);
    const ly = y2 - head * Math.sin(angle - spread);
    const rx = x2 - head * Math.cos(angle + spread);
    const ry = y2 - head * Math.sin(angle + spread);
    return [pt(x1, y1, 0), pt(x2, y2, 1), pt(lx, ly, 2), pt(x2, y2, 3), pt(rx, ry, 4)];
  }
  if (kind === "rect") {
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);
    return [pt(minX, minY, 0), pt(maxX, minY, 1), pt(maxX, maxY, 2), pt(minX, maxY, 3), pt(minX, minY, 4)];
  }
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  const rx = Math.abs(x2 - x1) / 2;
  const ry = Math.abs(y2 - y1) / 2;
  const steps = 32;
  const pts: InkPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push(pt(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, i));
  }
  return pts;
}

/** Hold-to-snap recognizer: turns a rough freehand line, rectangle, or ellipse into crisp points. */
export function detectSnapShape(points: InkPoint[]): InkPoint[] | null {
  if (points.length < 6) return null;
  const first = points[0];
  const last = points[points.length - 1];
  let pathLen = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < points.length; i++) {
    const [px, py] = points[i];
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
    if (i > 0) pathLen += Math.hypot(px - points[i - 1][0], py - points[i - 1][1]);
  }
  if (pathLen < 24) return null;
  const chord = Math.hypot(last[0] - first[0], last[1] - first[1]);
  const pressure = points[Math.floor(points.length / 2)][2];
  const t = last[5];

  // Straight line if path length is close to end-to-end distance.
  if (chord > 24 && pathLen / chord < 1.12) {
    return [
      quantizePoint(first[0], first[1], pressure, 0, 0, first[5]),
      quantizePoint(last[0], last[1], pressure, 0, 0, t),
    ];
  }

  // Closed shape if endpoints are near relative to bounding box.
  const diag = Math.hypot(maxX - minX, maxY - minY);
  if (diag > 28 && chord < diag * 0.35) {
    const w = maxX - minX;
    const h = maxY - minY;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const rx = w / 2;
    const ry = h / 2;
    // Measure average normalized radial error vs. an ellipse.
    let errSum = 0;
    for (const [px, py] of points) {
      const nr = Math.hypot((px - cx) / Math.max(rx, 1), (py - cy) / Math.max(ry, 1));
      errSum += Math.abs(nr - 1);
    }
    const meanErr = errSum / points.length;
    if (meanErr < 0.16) {
      const ell: InkPoint[] = [];
      const steps = 36;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        ell.push(quantizePoint(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, pressure, 0, 0, t));
      }
      return ell;
    }
    // Otherwise snap to an axis-aligned rectangle.
    return [
      quantizePoint(minX, minY, pressure, 0, 0, t),
      quantizePoint(maxX, minY, pressure, 0, 0, t),
      quantizePoint(maxX, maxY, pressure, 0, 0, t),
      quantizePoint(minX, maxY, pressure, 0, 0, t),
      quantizePoint(minX, minY, pressure, 0, 0, t),
    ];
  }
  return null;
}

export function pointInPolygon(x: number, y: number, poly: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    const hit = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

export function selectStrokesInLasso(strokes: readonly InkStroke[], poly: readonly [number, number][]): string[] {
  if (poly.length < 3) return [];
  const ids: string[] = [];
  for (const s of strokes) {
    if (s.points.some((p) => pointInPolygon(p[0], p[1], poly))) ids.push(s.id);
  }
  return ids;
}

export function translateStrokes(strokes: readonly InkStroke[], ids: ReadonlySet<string>, dx: number, dy: number): InkStroke[] {
  return strokes.map((s) =>
    ids.has(s.id)
      ? { ...s, points: s.points.map((p) => [Math.round((p[0] + dx) * 10) / 10, Math.round((p[1] + dy) * 10) / 10, p[2], p[3], p[4], p[5]] as InkPoint) }
      : s,
  );
}

export function recolorStrokes(strokes: readonly InkStroke[], ids: ReadonlySet<string>, color: string): InkStroke[] {
  return strokes.map((s) => (ids.has(s.id) ? { ...s, color } : s));
}

export function isDarkTheme(): boolean {
  if (typeof document === "undefined") return true;
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark") return true;
  if (attr === "light") return false;
  return typeof window !== "undefined" && (window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? true);
}

const themeListeners = new Set<() => void>();
let themeCleanup: (() => void) | null = null;

/** Subscribes to app/OS theme changes using a single shared observer. */
export function subscribeThemeChange(listener: () => void): () => void {
  themeListeners.add(listener);
  if (!themeCleanup && typeof document !== "undefined") {
    const notify = () => {
      for (const fn of themeListeners) fn();
    };
    const obs = typeof MutationObserver !== "undefined" ? new MutationObserver(notify) : null;
    obs?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const mq = typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: dark)") : undefined;
    mq?.addEventListener?.("change", notify);
    themeCleanup = () => {
      obs?.disconnect();
      mq?.removeEventListener?.("change", notify);
      themeCleanup = null;
    };
  }
  return () => {
    themeListeners.delete(listener);
    if (themeListeners.size === 0) themeCleanup?.();
  };
}

export function parseInkStrokes(item: { metaJson?: string }): InkStroke[] {
  try {
    const meta = JSON.parse(item.metaJson || "{}") as { strokes?: InkStroke[] };
    return Array.isArray(meta.strokes) ? meta.strokes : [];
  } catch {
    return [];
  }
}

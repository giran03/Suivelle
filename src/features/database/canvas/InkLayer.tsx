import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../../components/Icon";
import { attachmentUrl } from "../../../lib/attachments";
import { newId } from "../../../lib/ids";
import { ipc } from "../../../lib/ipc";
import { useWorkspace } from "../../../stores/workspace";
import type { CanvasItem, CanvasOp } from "../../../types";
import {
  type InkLiveDrag,
  type InkScrollAnchor,
  buildInkMetaJson,
  findInkHost,
  findInkOccluders,
  parseInkScrollAnchor,
  scrollAnchorOffset,
  splitStrokeByCards,
} from "./inkAttachment";
import {
  HIGHLIGHTER_WIDTH_MULT,
  INK_SWATCHES,
  type InkShapeKind,
  OneEuroFilter,
  OneEuroFilter2D,
  type InkStroke,
  SMOOTHING_CONFIGS,
  type SmoothingLevel,
  type StrokeBox,
  applyPressureCurve,
  buildShapePoints,
  detectSnapShape,
  eraseStrokeSegment,
  extractCoalescedEvents,
  hitTestStroke,
  isDarkTheme,
  isStylusBarrel,
  isStylusEraser,
  parseInkStrokes,
  quantizePoint,
  recolorStrokes,
  renderStroke,
  selectStrokesInLasso,
  smoothStrokePoints,
  strokeBounds,
  strokeIntersectsBox,
  subscribeThemeChange,
  translateStrokes,
} from "../../ink/inkEngine";
import { CustomColor } from "./CanvasControls";
import {
  BRUSH_SIZE_PRESETS,
  BRUSH_WIDTHS,
  BRUSH_WIDTH_META,
  type BrushKey,
  type CanvasInkMode,
  ERASER_SIZES,
  ERASER_SIZE_META,
  type InkPrefs,
  MAX_BRUSH_WIDTH,
  MIN_BRUSH_WIDTH,
  PEN_ONLY_KEY,
  type PinnedPreset,
  clampBrushWidth,
  readInkPrefs,
  stepBrushWidth,
  writeInkPrefs,
} from "./inkPrefs";
import type { Viewport } from "./viewport";

export type { CanvasInkMode };

const LASER_TTL_MS = 750;
const SNAP_FLASH_MS = 260;
const RASTER_DEBOUNCE_MS = 1200;
const SMOOTHING_ORDER: readonly SmoothingLevel[] = ["off", "low", "medium", "high"];
const SMOOTHING_LABELS: Record<SmoothingLevel, string> = {
  off: "Off",
  low: "Low",
  medium: "Medium",
  high: "High",
};
const SIZE_SLIDER_STEPS = 500;

function widthToSlider(w: number): number {
  const clamped = clampBrushWidth(w);
  const ratio = (clamped - MIN_BRUSH_WIDTH) / (MAX_BRUSH_WIDTH - MIN_BRUSH_WIDTH);
  return Math.round(Math.sqrt(Math.max(0, Math.min(1, ratio))) * SIZE_SLIDER_STEPS);
}

function sliderToWidth(t: number): number {
  const norm = Math.max(0, Math.min(1, t / SIZE_SLIDER_STEPS));
  return clampBrushWidth(MIN_BRUSH_WIDTH + norm * norm * (MAX_BRUSH_WIDTH - MIN_BRUSH_WIDTH));
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function unionStrokeBounds(strokes: readonly InkStroke[]): StrokeBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    const b = strokeBounds(s);
    if (b.w <= 0 && b.h <= 0) continue;
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.w);
    maxY = Math.max(maxY, b.y + b.h);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 48, h: 48 };
  return { x: minX, y: minY, w: Math.max(48, maxX - minX), h: Math.max(48, maxY - minY) };
}

function syncCanvasSize(c: HTMLCanvasElement, w: number, h: number, dpr: number): CanvasRenderingContext2D | null {
  const tw = Math.round(w * dpr);
  const th = Math.round(h * dpr);
  if (c.width !== tw || c.height !== th) {
    c.width = tw;
    c.height = th;
  }
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return ctx;
}

async function rasterizeStrokesPng(strokes: InkStroke[], w: number, h: number, ox: number, oy: number): Promise<Uint8Array | null> {
  const c = document.createElement("canvas");
  const scale = Math.min(2, Math.max(1, 1024 / Math.max(w, h, 1)));
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.scale(scale, scale);
  ctx.translate(-ox, -oy);
  const dark = isDarkTheme();
  for (const s of strokes) renderStroke(ctx, s, "auto", dark);
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/png"));
  if (!blob) return null;
  return new Uint8Array(await blob.arrayBuffer());
}

export const InkLayer = memo(function InkLayer({
  items,
  vp,
  vpRef,
  size,
  activeMode,
  paused = false,
  readOnly,
  topZ,
  onModeChange,
  onCommitOps,
  onPatchOps,
  liveDragRef,
  onRedrawReady,
}: {
  items: readonly CanvasItem[];
  vp: Viewport;
  vpRef?: React.RefObject<Viewport>;
  size: { w: number; h: number };
  activeMode: CanvasInkMode | null;
  paused?: boolean;
  readOnly: boolean;
  topZ: () => number;
  onModeChange?: (mode: CanvasInkMode) => void;
  onCommitOps: (ops: CanvasOp[]) => void;
  onPatchOps?: (ops: CanvasOp[]) => void;
  liveDragRef?: React.RefObject<InkLiveDrag | null>;
  onRedrawReady?: (redraw: ((nextVp?: Viewport) => void) | null) => void;
}) {
  const hlRef = useRef<HTMLCanvasElement>(null);
  const staticRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef<HTMLCanvasElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const moreWrapRef = useRef<HTMLDivElement>(null);
  const sizeWrapRef = useRef<HTMLDivElement>(null);
  const sizeInputRef = useRef<HTMLInputElement>(null);

  const [prefs, setPrefs] = useState<InkPrefs>(readInkPrefs);
  const [stylusOpen, setStylusOpen] = useState(false);
  const [sizeOpen, setSizeOpen] = useState(false);
  const [editingSize, setEditingSize] = useState(false);
  const [sizeDraft, setSizeDraft] = useState("");
  const [shapeKind, setShapeKind] = useState<InkShapeKind>("rect");
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [penOnly, setPenOnly] = useState(() => {
    try {
      return localStorage.getItem(PEN_ONLY_KEY) === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    writeInkPrefs(prefs);
  }, [prefs]);

  const currentBrush: BrushKey = activeMode === "highlighter" ? "highlighter" : prefs.inkTool;
  const color = prefs.styles[currentBrush].color;
  const width = prefs.styles[currentBrush].width;
  const isCustomColor = !INK_SWATCHES.some((s) => s.id === color);

  const setColor = useCallback(
    (nextColor: string) => {
      setPrefs((p) => ({
        ...p,
        styles: { ...p.styles, [currentBrush]: { ...p.styles[currentBrush], color: nextColor } },
      }));
    },
    [currentBrush],
  );

  const setWidth = useCallback(
    (nextWidth: number) => {
      const clamped = clampBrushWidth(nextWidth);
      setPrefs((p) => ({
        ...p,
        styles: { ...p.styles, [currentBrush]: { ...p.styles[currentBrush], width: clamped } },
      }));
    },
    [currentBrush],
  );

  const activeStroke = useRef<InkStroke | null>(null);
  const shapeStart = useRef<{ x: number; y: number } | null>(null);
  const pendingStrokes = useRef<Map<string, { item: CanvasItem; stroke: InkStroke }>>(new Map());
  const pendingErase = useRef<Map<string, InkStroke[] | null>>(new Map());
  const lassoPts = useRef<[number, number][]>([]);
  const lassoDrag = useRef<{ startX: number; startY: number; dx: number; dy: number } | null>(null);
  const laserPts = useRef<{ x: number; y: number; t: number; start?: boolean }[]>([]);
  const laserRaf = useRef(0);
  const snapFlashUntil = useRef(0);
  const snapRaf = useRef(0);
  const rasterQueue = useRef<Map<string, { item: CanvasItem; strokes: InkStroke[]; box: StrokeBox }>>(new Map());
  const rasterTimer = useRef(0);
  const pointerId = useRef<number | null>(null);
  const snapTimer = useRef(0);
  const strokeSnapped = useRef(false);
  const fxy = useRef(new OneEuroFilter2D(2.8, 0.08));
  const fp = useRef(new OneEuroFilter(1.8, 0.02));

  const inkItems = useMemo(() => items.filter((i) => i.kind === "ink"), [items]);
  const parsedInkItems = useMemo(
    () =>
      inkItems.map((item) => ({
        item,
        strokes: parseInkStrokes(item),
        scrollAnchor: parseInkScrollAnchor(item),
      })),
    [inkItems],
  );
  const anchoredHostIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of parsedInkItems) {
      if (entry.item.parentId && entry.scrollAnchor) ids.add(entry.item.parentId);
    }
    return ids;
  }, [parsedInkItems]);
  const scrollOffsetsRef = useRef<Map<string, { sx: number; sy: number }>>(new Map());
  const scrollRafRef = useRef(0);
  const headerHeightCacheRef = useRef<Map<string, number>>(new Map());
  const redrawStaticRef = useRef<() => void>(() => {});
  const { byId, indexById, occluderCandidates } = useMemo(() => {
    const nextById = new Map<string, CanvasItem>();
    const nextIndexById = new Map<string, number>();
    const nextOccluders: CanvasItem[] = [];
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      nextById.set(it.id, it);
      nextIndexById.set(it.id, idx);
      if (it.kind !== "ink" && it.kind !== "frame" && !it.archivedAt) nextOccluders.push(it);
    }
    return { byId: nextById, indexById: nextIndexById, occluderCandidates: nextOccluders };
  }, [items]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const mountedRef = useRef(true);
  const canvasRectRef = useRef<DOMRect | null>(null);
  const liveVpRef = useRef(vp);
  const getLiveVp = useCallback(() => vpRef?.current ?? liveVpRef.current, [vpRef]);
  const onPatchRef = useRef(onPatchOps);
  onPatchRef.current = onPatchOps;

  const selectedBounds = useCallback((): StrokeBox | null => {
    if (selectedIds.size === 0) return null;
    const strokes: InkStroke[] = [];
    for (const { strokes: itemStrokes } of parsedInkItems) {
      for (const s of itemStrokes) {
        if (selectedIds.has(s.id)) strokes.push(s);
      }
    }
    return strokes.length ? unionStrokeBounds(strokes) : null;
  }, [parsedInkItems, selectedIds]);

  const redrawStatic = useCallback(() => {
    const sc = staticRef.current;
    const hc = hlRef.current;
    if (!sc || !hc || size.w <= 0 || size.h <= 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const sCtx = syncCanvasSize(sc, size.w, size.h, dpr);
    const hCtx = syncCanvasSize(hc, size.w, size.h, dpr);
    if (!sCtx || !hCtx) return;

    const curVp = getLiveVp();
    const dark = isDarkTheme();
    const viewBox = { x: -curVp.x / curVp.k - 80, y: -curVp.y / curVp.k - 80, w: size.w / curVp.k + 160, h: size.h / curVp.k + 160 };
    const drag = lassoDrag.current;

    const liveDrag = liveDragRef?.current ?? null;

    for (const ctx of [hCtx, sCtx]) {
      ctx.save();
      ctx.translate(curVp.x, curVp.y);
      ctx.scale(curVp.k, curVp.k);
    }

    const drawItemStroke = (
      s: InkStroke,
      inkItem?: CanvasItem,
      scrollAnchor?: InkScrollAnchor | null,
    ) => {
      const itemParentId = inkItem?.parentId ?? null;
      const lassoShifted = Boolean(drag && selectedIds.has(s.id));
      const hostShifted = Boolean(
        !lassoShifted &&
          liveDrag &&
          inkItem &&
          (liveDrag.movingIds.has(inkItem.id) || (itemParentId && liveDrag.movingIds.has(itemParentId))),
      );
      const dragShiftX = lassoShifted && drag ? drag.dx : hostShifted && liveDrag ? liveDrag.dx : 0;
      const dragShiftY = lassoShifted && drag ? drag.dy : hostShifted && liveDrag ? liveDrag.dy : 0;
      const hostItem = itemParentId ? byId.get(itemParentId) : undefined;
      const liveScroll =
        itemParentId && scrollAnchor && !lassoShifted
          ? scrollOffsetsRef.current.get(itemParentId)
          : undefined;
      const scrollDelta = scrollAnchorOffset(lassoShifted ? null : (scrollAnchor ?? null), liveScroll);
      const shiftX = dragShiftX + scrollDelta.dx;
      const shiftY = dragShiftY + scrollDelta.dy;
      const targetCtx = s.tool === "highlighter" ? hCtx : sCtx;
      if (!strokeIntersectsBox(s, shiftX || shiftY ? { ...viewBox, x: viewBox.x - shiftX, y: viewBox.y - shiftY } : viewBox)) {
        return;
      }
      const clipToCardBody = Boolean(scrollAnchor && hostItem && !lassoShifted);
      const occluders =
        inkItem && occluderCandidates.length > 0
          ? findInkOccluders(inkItem, strokeBounds(s), occluderCandidates, byId, indexById, lassoShifted ? null : liveDrag)
          : [];
      if (shiftX || shiftY || occluders.length > 0 || clipToCardBody) {
        targetCtx.save();
        if (clipToCardBody && hostItem) {
          const headerH =
            scrollAnchor?.headerH ??
            headerHeightCacheRef.current.get(hostItem.id) ??
            46;
          const cx = hostItem.x + dragShiftX;
          const cy = hostItem.y + dragShiftY + headerH;
          const cw = hostItem.w;
          const ch = Math.max(0, hostItem.h - headerH);
          targetCtx.beginPath();
          targetCtx.rect(cx, cy, cw, ch);
          targetCtx.clip();
        }
        for (const occ of occluders) {
          const ox = occ.x + (liveDrag && liveDrag.movingIds.has(occ.id) ? liveDrag.dx : 0);
          const oy = occ.y + (liveDrag && liveDrag.movingIds.has(occ.id) ? liveDrag.dy : 0);
          targetCtx.beginPath();
          targetCtx.rect(viewBox.x, viewBox.y, viewBox.w, viewBox.h);
          targetCtx.rect(ox, oy, occ.w, occ.h);
          targetCtx.clip("evenodd");
        }
        if (shiftX || shiftY) targetCtx.translate(shiftX, shiftY);
        renderStroke(targetCtx, s, "auto", dark, s.tool !== "highlighter");
        targetCtx.restore();
      } else {
        renderStroke(targetCtx, s, "auto", dark, s.tool !== "highlighter");
      }
    };

    for (const { item, strokes: cachedStrokes, scrollAnchor } of parsedInkItems) {
      pendingStrokes.current.delete(item.id);
      const strokes = pendingErase.current.has(item.id)
        ? pendingErase.current.get(item.id)
        : cachedStrokes;
      if (!strokes) continue;
      for (const s of strokes) drawItemStroke(s, item, scrollAnchor);
    }
    for (const { item, stroke } of pendingStrokes.current.values()) {
      drawItemStroke(stroke, item, parseInkScrollAnchor(item));
    }

    hCtx.restore();
    sCtx.restore();
  }, [parsedInkItems, byId, indexById, occluderCandidates, getLiveVp, size, selectedIds, liveDragRef]);

  useEffect(() => {
    canvasRectRef.current = activeRef.current?.getBoundingClientRect() ?? null;
  }, [size.w, size.h]);

  redrawStaticRef.current = redrawStatic;

  useEffect(() => {
    redrawStatic();
  }, [redrawStatic]);

  // One passive capture-phase scroll listener tracks scrollable card bodies (e.g. page cards)
  // and coalesces redraws to at most one rAF frame — zero React re-renders during scroll.
  useEffect(() => {
    const view = activeRef.current?.closest(".canvas-view") ?? null;
    if (!view || anchoredHostIds.size === 0) return;

    // Seed initial scroll positions for hosts that already have anchored strokes.
    for (const hostId of anchoredHostIds) {
      const cardEl = view.querySelector<HTMLElement>(`.cv-item[data-item-id="${CSS.escape(hostId)}"]`);
      if (!cardEl) continue;
      const bodyEl = cardEl.querySelector<HTMLElement>(".cv-page-body");
      const headEl = cardEl.querySelector<HTMLElement>(".cv-page-head");
      if (headEl) headerHeightCacheRef.current.set(hostId, headEl.offsetHeight || 46);
      if (bodyEl) {
        scrollOffsetsRef.current.set(hostId, { sx: bodyEl.scrollLeft, sy: bodyEl.scrollTop });
      }
    }
    redrawStaticRef.current();

    const onScroll = (e: Event) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (!target.classList.contains("cv-page-body")) return;
      const cardEl = target.closest<HTMLElement>(".cv-item[data-item-id]");
      const hostId = cardEl?.dataset.itemId;
      if (!hostId || !anchoredHostIds.has(hostId)) return;
      scrollOffsetsRef.current.set(hostId, { sx: target.scrollLeft, sy: target.scrollTop });
      if (scrollRafRef.current) return;
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = 0;
        redrawStaticRef.current();
      });
    };

    view.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      view.removeEventListener("scroll", onScroll, { capture: true });
      if (scrollRafRef.current) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = 0;
      }
    };
  }, [anchoredHostIds]);

  // Keep fallback ref synced only when the caller does not provide a live vpRef.
  useEffect(() => {
    if (vpRef) return;
    liveVpRef.current = vp;
    redrawStatic();
  }, [vpRef, vp, redrawStatic]);

  const redrawActive = useCallback(() => {
    const c = activeRef.current;
    if (!c || size.w <= 0 || size.h <= 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const ctx = syncCanvasSize(c, size.w, size.h, dpr);
    if (!ctx) return;

    const curVp = getLiveVp();
    const dark = isDarkTheme();
    ctx.save();
    ctx.translate(curVp.x, curVp.y);
    ctx.scale(curVp.k, curVp.k);

    if (activeStroke.current) {
      renderStroke(ctx, activeStroke.current, "auto", dark, activeStroke.current.tool !== "highlighter");
      const now = performance.now();
      if (snapFlashUntil.current > now && !prefersReducedMotion()) {
        const alpha = Math.max(0, (snapFlashUntil.current - now) / SNAP_FLASH_MS) * 0.45;
        const pts = activeStroke.current.points;
        if (pts.length >= 2) {
          ctx.save();
          ctx.strokeStyle = "#3d63f0";
          ctx.globalAlpha = alpha;
          ctx.lineWidth = (activeStroke.current.width + 4) / Math.max(curVp.k, 0.5);
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    if (lassoPts.current.length > 1) {
      ctx.strokeStyle = "#3b5ba9";
      ctx.lineWidth = 1.5 / curVp.k;
      ctx.setLineDash([5 / curVp.k, 4 / curVp.k]);
      ctx.beginPath();
      ctx.moveTo(lassoPts.current[0][0], lassoPts.current[0][1]);
      for (let i = 1; i < lassoPts.current.length; i++) ctx.lineTo(lassoPts.current[i][0], lassoPts.current[i][1]);
      ctx.stroke();
    }

    if (activeMode === "lasso" && selectedIds.size > 0) {
      const box = selectedBounds();
      if (box) {
        const dx = lassoDrag.current?.dx ?? 0;
        const dy = lassoDrag.current?.dy ?? 0;
        ctx.save();
        ctx.strokeStyle = "#3b5ba9";
        ctx.lineWidth = 1.5 / curVp.k;
        ctx.setLineDash([5 / curVp.k, 4 / curVp.k]);
        ctx.strokeRect(box.x + dx, box.y + dy, box.w, box.h);
        ctx.restore();
      }
    }

    if (laserPts.current.length > 0) {
      const now = performance.now();
      laserPts.current = laserPts.current.filter((p) => now - p.t < LASER_TTL_MS);
      const pts = laserPts.current;
      if (pts.length > 1) {
        ctx.save();
        ctx.strokeStyle = "#e04f4f";
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        for (let i = 1; i < pts.length; i++) {
          if (pts[i].start) continue;
          const age = now - pts[i].t;
          const life = Math.max(0, 1 - age / LASER_TTL_MS);
          ctx.globalAlpha = life * 0.9;
          ctx.lineWidth = (1.5 + 3.5 * life) / curVp.k;
          ctx.beginPath();
          ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
          ctx.lineTo(pts[i].x, pts[i].y);
          ctx.stroke();
        }
        ctx.restore();
      }
      if (pts.length > 0) {
        const head = pts[pts.length - 1];
        ctx.save();
        ctx.fillStyle = "#e04f4f";
        ctx.beginPath();
        ctx.arc(head.x, head.y, 4 / curVp.k, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    ctx.restore();
  }, [getLiveVp, size, activeMode, selectedIds, selectedBounds]);

  useEffect(() => {
    onRedrawReady?.((nextVp?: Viewport) => {
      if (nextVp) liveVpRef.current = nextVp;
      redrawStatic();
      if (
        nextVp &&
        (activeStroke.current ||
          lassoPts.current.length > 0 ||
          laserPts.current.length > 0 ||
          selectedIds.size > 0)
      ) {
        redrawActive();
      }
    });
    return () => onRedrawReady?.(null);
  }, [onRedrawReady, redrawStatic, redrawActive, selectedIds]);

  const startLaserLoop = useCallback(() => {
    if (laserRaf.current) return;
    const step = () => {
      redrawActive();
      if (laserPts.current.length > 0) {
        laserRaf.current = window.requestAnimationFrame(step);
      } else {
        laserRaf.current = 0;
      }
    };
    laserRaf.current = window.requestAnimationFrame(step);
  }, [redrawActive]);

  const startSnapFlash = useCallback(() => {
    if (prefersReducedMotion()) return;
    snapFlashUntil.current = performance.now() + SNAP_FLASH_MS;
    if (snapRaf.current) window.cancelAnimationFrame(snapRaf.current);
    const step = () => {
      redrawActive();
      if (snapFlashUntil.current > performance.now() && activeStroke.current) {
        snapRaf.current = window.requestAnimationFrame(step);
      } else {
        snapRaf.current = 0;
      }
    };
    snapRaf.current = window.requestAnimationFrame(step);
  }, [redrawActive]);

  // Repaint adaptive "ink" strokes when the app or OS theme changes.
  useEffect(() => {
    return subscribeThemeChange(() => {
      redrawStatic();
      redrawActive();
    });
  }, [redrawStatic, redrawActive]);

  const flushRasterQueue = useCallback(async () => {
    const entries = Array.from(rasterQueue.current.values());
    if (entries.length === 0) return;
    rasterQueue.current.clear();
    const ws = useWorkspace.getState().workspace;
    const patch = onPatchRef.current;
    if (!ws || !patch) return;

    const liveIds = new Set(itemsRef.current.map((i) => i.id));
    const ops: CanvasOp[] = [];
    for (const entry of entries) {
      if (!mountedRef.current) return;
      if (!liveIds.has(entry.item.id) || pendingErase.current.has(entry.item.id)) continue;
      try {
        const png = await rasterizeStrokesPng(entry.strokes, entry.box.w, entry.box.h, entry.box.x, entry.box.y);
        if (!png || !mountedRef.current) continue;
        const att = await ipc.attachmentImportBytes(ws.id, "ink.png", png.buffer as ArrayBuffer);
        if (!mountedRef.current) return;
        const latest = itemsRef.current.find((i) => i.id === entry.item.id);
        if (!latest || pendingErase.current.has(entry.item.id)) continue;
        ops.push({ op: "upsert_item", item: { ...latest, attachmentHash: att.hash } });
      } catch {
        // vector JSON still persists
      }
    }
    if (mountedRef.current && ops.length > 0) patch(ops);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.clearTimeout(rasterTimer.current);
      window.clearTimeout(snapTimer.current);
      if (laserRaf.current) window.cancelAnimationFrame(laserRaf.current);
      if (snapRaf.current) window.cancelAnimationFrame(snapRaf.current);
      void flushRasterQueue();
    };
  }, [flushRasterQueue]);

  const hideCursor = useCallback(() => {
    if (cursorRef.current) cursorRef.current.style.display = "none";
    activeRef.current?.classList.remove("has-cursor");
  }, []);

  const updateCursor = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>, cachedRect?: DOMRect | null) => {
      const el = cursorRef.current;
      const drawingStroke = pointerId.current !== null && activeMode !== "eraser";
      if (!el || e.pointerType === "touch" || !activeMode || paused || readOnly || activeMode === "lasso" || activeMode === "laser" || drawingStroke) {
        hideCursor();
        return;
      }
      const rawDiameter =
        activeMode === "eraser"
          ? (prefs.eraserSize / Math.max(vp.k, 0.25)) * 2 * vp.k
          : (currentBrush === "highlighter" ? width * HIGHLIGHTER_WIDTH_MULT : width) * vp.k;
      const d = Math.max(6, Math.round(rawDiameter));
      const rect = cachedRect ?? canvasRectRef.current ?? e.currentTarget.getBoundingClientRect();
      canvasRectRef.current = rect;
      const x = e.clientX - rect.left - d / 2;
      const y = e.clientY - rect.top - d / 2;
      el.style.width = `${d}px`;
      el.style.height = `${d}px`;
      el.style.transform = `translate(${x}px, ${y}px)`;
      el.style.display = "block";
      e.currentTarget.classList.add("has-cursor");
    },
    [activeMode, paused, readOnly, prefs.eraserSize, vp.k, currentBrush, width, hideCursor],
  );

  useEffect(() => {
    if (!activeMode || paused || readOnly || activeMode === "lasso" || activeMode === "laser") hideCursor();
    if (paused && pointerId.current !== null) {
      pointerId.current = null;
      activeStroke.current = null;
      shapeStart.current = null;
      strokeSnapped.current = false;
      window.clearTimeout(snapTimer.current);
      redrawActive();
    }
  }, [activeMode, paused, readOnly, hideCursor, redrawActive]);

  useEffect(() => {
    setStylusOpen(false);
    setSizeOpen(false);
    setEditingSize(false);
    if (activeMode !== "lasso") {
      setSelectedIds(new Set());
      lassoDrag.current = null;
      lassoPts.current = [];
    }
  }, [activeMode]);

  useEffect(() => {
    redrawActive();
  }, [redrawActive]);

  useEffect(() => {
    if (!stylusOpen && !sizeOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target instanceof Node)) return;
      if (stylusOpen && moreWrapRef.current && !moreWrapRef.current.contains(e.target)) {
        setStylusOpen(false);
      }
      if (sizeOpen && sizeWrapRef.current && !sizeWrapRef.current.contains(e.target)) {
        setSizeOpen(false);
        setEditingSize(false);
      }
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [stylusOpen, sizeOpen]);

  useEffect(() => {
    if (!editingSize) return;
    const el = sizeInputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [editingSize]);

  const recolorSelected = useCallback(
    (nextColor: string) => {
      if (selectedIds.size === 0) return;
      const ops: CanvasOp[] = [];
      for (const { item, strokes } of parsedInkItems) {
        if (!strokes.some((s) => selectedIds.has(s.id))) continue;
        ops.push({
          op: "upsert_item",
          item: {
            ...item,
            metaJson: buildInkMetaJson(recolorStrokes(strokes, selectedIds, nextColor), item.metaJson),
          },
        });
      }
      if (ops.length > 0) onCommitOps(ops);
    },
    [inkItems, selectedIds, onCommitOps],
  );

  const duplicateSelected = useCallback(() => {
    if (selectedIds.size === 0) return;
    const newIds = new Set<string>();
    const ops: CanvasOp[] = [];
    for (const { strokes: itemStrokes } of parsedInkItems) {
      const matched = itemStrokes.filter((s) => selectedIds.has(s.id));
      if (!matched.length) continue;
      const cloned = matched.map((s) => {
        const id = newId();
        newIds.add(id);
        return {
          ...s,
          id,
          points: s.points.map((p) => [Math.round((p[0] + 16) * 10) / 10, Math.round((p[1] + 16) * 10) / 10, p[2], p[3], p[4], p[5]] as typeof p),
        };
      });
      const box = unionStrokeBounds(cloned);
      const dupParentId = findInkHost(cloned, itemsRef.current, box);
      const dupHost = dupParentId ? itemsRef.current.find((i) => i.id === dupParentId) : undefined;
      ops.push({
        op: "upsert_item",
        item: {
          id: newId(),
          kind: "ink",
          recordId: null,
          text: "",
          attachmentHash: null,
          metaJson: buildInkMetaJson(cloned),
          x: Math.round(box.x),
          y: Math.round(box.y),
          w: Math.max(48, Math.round(box.w)),
          h: Math.max(48, Math.round(box.h)),
          z: dupHost ? dupHost.z + 1 : topZ(),
          color: null,
          parentId: dupParentId,
        },
      });
    }
    if (ops.length > 0) {
      onCommitOps(ops);
      setSelectedIds(newIds);
    }
  }, [inkItems, selectedIds, topZ, onCommitOps]);

  const deleteSelected = useCallback(() => {
    if (selectedIds.size === 0) return;
    const ops: CanvasOp[] = [];
    for (const { item, strokes } of parsedInkItems) {
      const remaining = strokes.filter((s) => !selectedIds.has(s.id));
      if (remaining.length === strokes.length) continue;
      if (remaining.length === 0) ops.push({ op: "delete_item", id: item.id });
      else {
        const box = unionStrokeBounds(remaining);
        ops.push({
          op: "upsert_item",
          item: {
            ...item,
            metaJson: buildInkMetaJson(remaining, item.metaJson),
            x: Math.round(box.x),
            y: Math.round(box.y),
            w: Math.max(48, Math.round(box.w)),
            h: Math.max(48, Math.round(box.h)),
          },
        });
      }
    }
    if (ops.length > 0) onCommitOps(ops);
    setSelectedIds(new Set());
  }, [inkItems, selectedIds, onCommitOps]);

  // Draw-mode & lasso keyboard shortcuts.
  useEffect(() => {
    if (!activeMode || readOnly) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (activeMode === "lasso" && (e.key === "Delete" || e.key === "Backspace") && selectedIds.size > 0) {
        e.preventDefault();
        deleteSelected();
        return;
      }

      if (activeMode !== "pen" && activeMode !== "highlighter" && activeMode !== "laser") return;

      if ((e.key === "[" || e.key === "]") && activeMode !== "laser") {
        e.preventDefault();
        setWidth(stepBrushWidth(width, e.key === "[" ? -1 : 1));
      } else if (e.key === "1") {
        setPrefs((p) => ({ ...p, inkTool: "pen" }));
        onModeChange?.("pen");
      } else if (e.key === "2") {
        setPrefs((p) => ({ ...p, inkTool: "fountain" }));
        onModeChange?.("pen");
      } else if (e.key === "3") {
        setPrefs((p) => ({ ...p, inkTool: "pencil" }));
        onModeChange?.("pen");
      } else if (e.key === "4") {
        onModeChange?.("highlighter");
      } else if (e.key === "5") {
        onModeChange?.("laser");
      } else if (e.key === "Escape" && (stylusOpen || sizeOpen)) {
        setStylusOpen(false);
        setSizeOpen(false);
        setEditingSize(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeMode, readOnly, width, setWidth, onModeChange, stylusOpen, sizeOpen, selectedIds, deleteSelected]);

  const toWorldPt = (e: PointerEvent, cachedRect?: DOMRect | null) => {
    const el = activeRef.current;
    if (!el) return { wx: 0, wy: 0 };
    const rect = cachedRect ?? canvasRectRef.current ?? el.getBoundingClientRect();
    const curVp = getLiveVp();
    const k = Math.max(curVp.k, 1e-4);
    return { wx: (e.clientX - rect.left - curVp.x) / k, wy: (e.clientY - rect.top - curVp.y) / k };
  };

  const eraseAt = (wx: number, wy: number) => {
    const radius = prefs.eraserSize / Math.max(getLiveVp().k, 0.25);
    let dirty = false;
    for (const { item, strokes } of parsedInkItems) {
      const base = pendingErase.current.has(item.id)
        ? pendingErase.current.get(item.id)
        : strokes;
      if (!base) continue;
      let changed = false;
      const next: InkStroke[] = [];
      for (const s of base) {
        if (!hitTestStroke(s, wx, wy, radius)) {
          next.push(s);
          continue;
        }
        changed = true;
        if (prefs.partialErase) next.push(...eraseStrokeSegment(s, wx, wy, radius));
      }
      if (!changed) continue;
      dirty = true;
      pendingErase.current.set(item.id, next.length === 0 ? null : next);
    }
    if (dirty) redrawStatic();
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly || !activeMode || paused) return;
    if (penOnly && e.pointerType === "touch") return;
    const barrelOrEraser = isStylusEraser(e) || isStylusBarrel(e);
    if (e.button !== 0 && !barrelOrEraser) return;
    e.stopPropagation();
    setStylusOpen(false);
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerId.current = e.pointerId;
    const rect = e.currentTarget.getBoundingClientRect();
    canvasRectRef.current = rect;
    updateCursor(e, rect);
    const { wx, wy } = toWorldPt(e.nativeEvent, rect);

    if (activeMode === "eraser" || barrelOrEraser) {
      eraseAt(wx, wy);
      return;
    }
    if (activeMode === "laser") {
      laserPts.current.push({ x: wx, y: wy, t: performance.now(), start: true });
      startLaserLoop();
      return;
    }
    if (activeMode === "lasso") {
      const box = selectedBounds();
      const pad = 8 / Math.max(vp.k, 0.25);
      if (box && wx >= box.x - pad && wx <= box.x + box.w + pad && wy >= box.y - pad && wy <= box.y + box.h + pad) {
        lassoDrag.current = { startX: wx, startY: wy, dx: 0, dy: 0 };
        redrawActive();
        return;
      }
      setSelectedIds(new Set());
      lassoDrag.current = null;
      lassoPts.current = [[wx, wy]];
      redrawActive();
      return;
    }

    if (activeMode === "shape") {
      shapeStart.current = { x: wx, y: wy };
      activeStroke.current = {
        id: newId(),
        tool: "pen",
        color,
        width,
        sharp: shapeKind !== "ellipse",
        points: buildShapePoints(shapeKind, wx, wy, wx, wy, e.pressure || 0.5, e.timeStamp),
      };
      redrawActive();
      return;
    }

    const smoothCfg = SMOOTHING_CONFIGS[prefs.smoothing];
    strokeSnapped.current = false;
    fxy.current.reset();
    fp.current.reset();
    if (smoothCfg.minCutoff > 0) {
      fxy.current.setParams(smoothCfg.minCutoff, smoothCfg.beta);
    }
    const tSec = e.timeStamp / 1000;
    const [sx, sy] = smoothCfg.minCutoff > 0 ? fxy.current.filter(wx, wy, tSec) : [wx, wy];
    const rawPressure = applyPressureCurve(e.pressure || 0.5, prefs.curve);
    const pt = quantizePoint(
      sx,
      sy,
      smoothCfg.minCutoff > 0 ? fp.current.filter(rawPressure, tSec) : rawPressure,
      e.tiltX || 0,
      e.tiltY || 0,
      e.timeStamp,
    );
    activeStroke.current = { id: newId(), tool: currentBrush, color, width, points: [pt] };
    redrawActive();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    canvasRectRef.current = rect;
    updateCursor(e, rect);
    if (pointerId.current !== e.pointerId) return;
    if (e.pointerType === "mouse" && e.buttons === 0) {
      void onPointerUp(e);
      return;
    }
    e.stopPropagation();

    if (activeMode === "eraser" || isStylusEraser(e) || isStylusBarrel(e)) {
      for (const ce of extractCoalescedEvents(e.nativeEvent)) {
        const { wx, wy } = toWorldPt(ce, rect);
        eraseAt(wx, wy);
      }
      return;
    }
    if (activeMode === "laser") {
      const { wx, wy } = toWorldPt(e.nativeEvent, rect);
      laserPts.current.push({ x: wx, y: wy, t: performance.now() });
      startLaserLoop();
      return;
    }
    if (activeMode === "lasso") {
      const { wx, wy } = toWorldPt(e.nativeEvent, rect);
      if (lassoDrag.current) {
        lassoDrag.current.dx = wx - lassoDrag.current.startX;
        lassoDrag.current.dy = wy - lassoDrag.current.startY;
        redrawStatic();
        redrawActive();
        return;
      }
      lassoPts.current.push([wx, wy]);
      redrawActive();
      return;
    }

    const stroke = activeStroke.current;
    if (!stroke) return;

    if (activeMode === "shape" && shapeStart.current) {
      const { wx, wy } = toWorldPt(e.nativeEvent, rect);
      const sx = shapeStart.current.x;
      const sy = shapeStart.current.y;
      let ex = wx;
      let ey = wy;
      if (e.shiftKey && (shapeKind === "rect" || shapeKind === "ellipse")) {
        const side = Math.max(Math.abs(wx - sx), Math.abs(wy - sy));
        ex = sx + Math.sign(wx - sx || 1) * side;
        ey = sy + Math.sign(wy - sy || 1) * side;
      } else if (e.shiftKey && (shapeKind === "line" || shapeKind === "arrow")) {
        const angle = Math.round(Math.atan2(wy - sy, wx - sx) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(wx - sx, wy - sy);
        ex = sx + Math.cos(angle) * len;
        ey = sy + Math.sin(angle) * len;
      }
      stroke.points = buildShapePoints(shapeKind, sx, sy, ex, ey, e.pressure || 0.5, e.timeStamp);
      redrawActive();
      return;
    }

    if (e.shiftKey && stroke.points.length >= 1) {
      window.clearTimeout(snapTimer.current);
      const start = stroke.points[0];
      const { wx, wy } = toWorldPt(e.nativeEvent, rect);
      let ex = wx;
      let ey = wy;
      const dx = Math.abs(ex - start[0]);
      const dy = Math.abs(ey - start[1]);
      if (dx > 0 && dy < dx * 0.07) ey = start[1];
      else if (dy > 0 && dx < dy * 0.07) ex = start[0];
      const endPt = quantizePoint(
        ex,
        ey,
        applyPressureCurve(e.pressure || 0.5, prefs.curve),
        e.tiltX || 0,
        e.tiltY || 0,
        e.timeStamp,
      );
      stroke.points = [start, endPt];
      redrawActive();
      return;
    }

    const smoothCfg = SMOOTHING_CONFIGS[prefs.smoothing];
    const minStep = 0.5 / Math.max(getLiveVp().k, 0.25);
    for (const ce of extractCoalescedEvents(e.nativeEvent)) {
      const { wx, wy } = toWorldPt(ce, rect);
      const tSec = ce.timeStamp / 1000;
      const [sx, sy] = smoothCfg.minCutoff > 0 ? fxy.current.filter(wx, wy, tSec) : [wx, wy];
      const last = stroke.points[stroke.points.length - 1];
      if (last && Math.hypot(sx - last[0], sy - last[1]) < minStep) continue;
      const rawPressure = applyPressureCurve(ce.pressure || 0.5, prefs.curve);
      const sp = smoothCfg.minCutoff > 0 ? fp.current.filter(rawPressure, tSec) : rawPressure;
      stroke.points.push(
        quantizePoint(sx, sy, sp, ce.tiltX || 0, ce.tiltY || 0, ce.timeStamp),
      );
    }

    window.clearTimeout(snapTimer.current);
    if (prefs.snapShapes) {
      snapTimer.current = window.setTimeout(() => {
        if (!activeStroke.current) return;
        const snapped = detectSnapShape(activeStroke.current.points);
        if (snapped) {
          strokeSnapped.current = true;
          activeStroke.current = { ...activeStroke.current, sharp: snapped.length <= 5, points: snapped };
          startSnapFlash();
        }
      }, 420);
    }
    redrawActive();
  };

  const onPointerUp = async (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointerId.current !== e.pointerId) return;
    pointerId.current = null;
    window.clearTimeout(snapTimer.current);
    updateCursor(e);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);

    if (pendingErase.current.size > 0) {
      const byId = new Map(inkItems.map((i) => [i.id, i]));
      const ops: CanvasOp[] = [];
      for (const [id, next] of pendingErase.current) {
        if (next === null) ops.push({ op: "delete_item", id });
        else {
          const item = byId.get(id);
          if (item) ops.push({ op: "upsert_item", item: { ...item, metaJson: buildInkMetaJson(next, item.metaJson) } });
        }
      }
      pendingErase.current.clear();
      if (ops.length) onCommitOps(ops);
      redrawStatic();
      return;
    }

    if (activeMode === "laser") return;

    if (activeMode === "lasso") {
      const drag = lassoDrag.current;
      if (drag) {
        lassoDrag.current = null;
        if (Math.hypot(drag.dx, drag.dy) > 1 && selectedIds.size > 0) {
          const ops: CanvasOp[] = [];
          for (const { item, strokes } of parsedInkItems) {
            if (!strokes.some((s) => selectedIds.has(s.id))) continue;
            const moved = translateStrokes(strokes, selectedIds, drag.dx, drag.dy);
            const box = unionStrokeBounds(moved);
            const movedParentId = findInkHost(moved, itemsRef.current, box);
            const movedHost = movedParentId ? itemsRef.current.find((i) => i.id === movedParentId) : undefined;
            ops.push({
              op: "upsert_item",
              item: {
                ...item,
                metaJson: buildInkMetaJson(moved, item.metaJson, movedParentId === item.parentId ? undefined : null),
                x: Math.round(box.x),
                y: Math.round(box.y),
                w: Math.max(48, Math.round(box.w)),
                h: Math.max(48, Math.round(box.h)),
                z: movedHost ? movedHost.z + 1 : item.z,
                parentId: movedParentId,
              },
            });
          }
          if (ops.length > 0) onCommitOps(ops);
        }
        redrawStatic();
        redrawActive();
        return;
      }

      const poly = lassoPts.current;
      lassoPts.current = [];
      if (poly.length >= 3) {
        const hits = new Set<string>();
        for (const { strokes } of parsedInkItems) {
          for (const id of selectStrokesInLasso(strokes, poly)) hits.add(id);
        }
        setSelectedIds(hits);
      }
      redrawActive();
      return;
    }

    const rawStroke = activeStroke.current;
    const wasSnapped = strokeSnapped.current;
    strokeSnapped.current = false;
    shapeStart.current = null;
    if (!rawStroke || rawStroke.points.length === 0) {
      activeStroke.current = null;
      redrawActive();
      return;
    }

    const smoothCfg = SMOOTHING_CONFIGS[prefs.smoothing];
    const stroke =
      activeMode !== "shape" && !wasSnapped && !e.shiftKey && smoothCfg.postPasses > 0
        ? { ...rawStroke, points: smoothStrokePoints(rawStroke.points, smoothCfg.postPasses) }
        : rawStroke;

    const pieces = splitStrokeByCards(stroke, itemsRef.current);
    const ops: CanvasOp[] = [];
    const created: Array<{ item: CanvasItem; stroke: InkStroke; box: StrokeBox }> = [];
    const canvasView = activeRef.current?.closest(".canvas-view") ?? null;

    for (const piece of pieces) {
      const itemId = newId();
      const box = strokeBounds(piece.stroke);
      const clampedBox = { x: box.x, y: box.y, w: Math.max(48, box.w), h: Math.max(48, box.h) };
      const host = piece.parentId ? itemsRef.current.find((i) => i.id === piece.parentId) : undefined;
      let scrollAnchor: InkScrollAnchor | null = null;
      if (host && host.kind === "page" && canvasView) {
        const cardEl = canvasView.querySelector<HTMLElement>(`.cv-item[data-item-id="${CSS.escape(host.id)}"]`) ?? null;
        const bodyEl = cardEl?.querySelector<HTMLElement>(".cv-page-body") ?? null;
        const headEl = cardEl?.querySelector<HTMLElement>(".cv-page-head") ?? null;
        const headerH = headEl?.offsetHeight || 46;
        headerHeightCacheRef.current.set(host.id, headerH);
        const startY = piece.stroke.points[0]?.[1] ?? box.y;
        // Anchor only strokes drawn inside the scrollable page body (below the fixed header).
        if (bodyEl && startY >= host.y + headerH) {
          scrollAnchor = { sx: bodyEl.scrollLeft, sy: bodyEl.scrollTop, headerH };
          scrollOffsetsRef.current.set(host.id, { sx: bodyEl.scrollLeft, sy: bodyEl.scrollTop });
        }
      }
      const item: CanvasItem = {
        id: itemId,
        kind: "ink",
        recordId: null,
        text: "",
        attachmentHash: null,
        metaJson: buildInkMetaJson([piece.stroke], null, scrollAnchor),
        x: Math.round(box.x),
        y: Math.round(box.y),
        w: Math.max(48, Math.round(box.w)),
        h: Math.max(48, Math.round(box.h)),
        z: host ? host.z + 1 : topZ(),
        color: null,
        parentId: piece.parentId,
      };
      pendingStrokes.current.set(itemId, { item, stroke: piece.stroke });
      ops.push({ op: "upsert_item", item });
      created.push({ item, stroke: piece.stroke, box: clampedBox });
    }

    redrawStatic();
    activeStroke.current = null;
    redrawActive();
    onCommitOps(ops);

    if (onPatchOps) {
      for (const entry of created) {
        rasterQueue.current.set(entry.item.id, {
          item: entry.item,
          strokes: [entry.stroke],
          box: entry.box,
        });
      }
      window.clearTimeout(rasterTimer.current);
      rasterTimer.current = window.setTimeout(() => {
        void flushRasterQueue();
      }, RASTER_DEBOUNCE_MS);
    }
  };

  const applyOrSavePreset = (slotIndex: number, e: React.MouseEvent<HTMLButtonElement>) => {
    if (e.shiftKey) {
      const updated: PinnedPreset = {
        id: prefs.presets[slotIndex]?.id ?? `slot-${slotIndex + 1}`,
        tool: currentBrush,
        color,
        width,
      };
      setPrefs((p) => ({
        ...p,
        presets: p.presets.map((pr, idx) => (idx === slotIndex ? updated : pr)),
      }));
      return;
    }
    const preset = prefs.presets[slotIndex];
    if (!preset) return;
    setPrefs((p) => ({
      ...p,
      inkTool: preset.tool === "highlighter" ? p.inkTool : preset.tool,
      styles: { ...p.styles, [preset.tool]: { color: preset.color, width: preset.width } },
    }));
    onModeChange?.(preset.tool === "highlighter" ? "highlighter" : "pen");
  };

  const commitSizeDraft = () => {
    const parsed = Number.parseFloat(sizeDraft);
    if (Number.isFinite(parsed)) setWidth(parsed);
    setEditingSize(false);
  };

  const togglePenOnly = () => {
    const next = !penOnly;
    setPenOnly(next);
    try {
      localStorage.setItem(PEN_ONLY_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
  };

  const optionsAreDefault =
    prefs.smoothing === "medium" && prefs.curve === "linear" && prefs.snapShapes && !penOnly;

  const resetPenOptions = () => {
    setPrefs((p) => ({ ...p, smoothing: "medium", curve: "linear", snapShapes: true }));
    setPenOnly(false);
    try {
      localStorage.setItem(PEN_ONLY_KEY, "0");
    } catch {
      // ignore
    }
  };

  const isCustomWidth = !BRUSH_WIDTHS.includes(width as (typeof BRUSH_WIDTHS)[number]);
  const previewDotSize = Math.min(44, Math.max(2, width));
  const previewColor = color === "ink" ? "var(--fg)" : color;

  const renderSizeControls = (label: string) => (
    <>
      {BRUSH_WIDTHS.map((w) => {
        const meta = BRUSH_WIDTH_META[w];
        return (
          <button
            key={w}
            type="button"
            className={`cv-ink-dot-btn${width === w ? " on" : ""}`}
            aria-label={meta.label}
            title={meta.label}
            aria-pressed={width === w}
            onClick={() => setWidth(w)}
          >
            <span className="cv-ink-dot" style={{ width: meta.dot, height: meta.dot }} />
          </button>
        );
      })}
      <div ref={sizeWrapRef} className="cv-ink-size-wrap">
        <button
          type="button"
          className={`cv-ink-size-btn${sizeOpen || isCustomWidth ? " on" : ""}`}
          aria-label={`Custom ${label.toLowerCase()} (${width} px)`}
          title={`Custom ${label.toLowerCase()} (${width} px)`}
          aria-expanded={sizeOpen}
          aria-haspopup="dialog"
          onClick={(e) => {
            e.stopPropagation();
            setStylusOpen(false);
            setEditingSize(false);
            setSizeOpen((o) => !o);
          }}
        >
          {isCustomWidth ? (
            <span className="cv-ink-size-badge">{width}</span>
          ) : (
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
              <path d="M2 4h8M12 4h2M2 8h3M7 8h7M2 12h9M13 12h1" />
              <circle cx="11" cy="4" r="1.4" fill="currentColor" stroke="none" />
              <circle cx="6" cy="8" r="1.4" fill="currentColor" stroke="none" />
              <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
            </svg>
          )}
        </button>
        {sizeOpen && (
          <div
            className="cv-pill cv-ink-size-popover"
            role="dialog"
            aria-label={label}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="cv-ink-pop-head">
              <span className="cv-ink-pop-title">{label}</span>
              {editingSize ? (
                <div className="cv-ink-size-input-wrap">
                  <input
                    ref={sizeInputRef}
                    type="number"
                    className="cv-ink-size-input"
                    min={MIN_BRUSH_WIDTH}
                    max={MAX_BRUSH_WIDTH}
                    step={1}
                    aria-label={`${label} in pixels`}
                    value={sizeDraft}
                    onChange={(e) => setSizeDraft(e.currentTarget.value)}
                    onBlur={commitSizeDraft}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") {
                        e.preventDefault();
                        commitSizeDraft();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setEditingSize(false);
                      }
                    }}
                  />
                  <span className="cv-ink-size-unit">px</span>
                </div>
              ) : (
                <button
                  type="button"
                  className="cv-ink-size-readout"
                  title="Double-click to type an exact value"
                  aria-label={`${width} pixels. Double-click to edit.`}
                  onDoubleClick={() => {
                    setSizeDraft(String(width));
                    setEditingSize(true);
                  }}
                >
                  {width} px
                </button>
              )}
            </div>
            <div className="cv-ink-size-preview" aria-hidden="true">
              <span
                className="cv-ink-size-preview-dot"
                style={{
                  width: previewDotSize,
                  height: previewDotSize,
                  background: previewColor,
                  opacity: currentBrush === "highlighter" ? 0.55 : 1,
                }}
              />
            </div>
            <input
              type="range"
              className="cv-insp-range cv-ink-size-slider"
              min={0}
              max={SIZE_SLIDER_STEPS}
              step={1}
              aria-label={label}
              aria-valuemin={MIN_BRUSH_WIDTH}
              aria-valuemax={MAX_BRUSH_WIDTH}
              aria-valuenow={width}
              aria-valuetext={`${width} px`}
              value={widthToSlider(width)}
              onChange={(e) => setWidth(sliderToWidth(Number(e.currentTarget.value)))}
            />
            <div className="cv-ink-pop-ticks" aria-hidden="true">
              <span>{MIN_BRUSH_WIDTH} px</span>
              <span>Double-click value to edit</span>
              <span>{MAX_BRUSH_WIDTH} px</span>
            </div>
            <div className="cv-ink-size-presets">
              {BRUSH_SIZE_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`cv-insp-chip${width === preset ? " on" : ""}`}
                  aria-pressed={width === preset}
                  onClick={() => setWidth(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );

  void attachmentUrl;

  const isActiveSurface = Boolean(activeMode && !paused && !readOnly);

  return (
    <>
      <canvas ref={hlRef} className="cv-ink-canvas cv-ink-highlighter" />
      <canvas ref={staticRef} className="cv-ink-canvas" />
      <canvas
        ref={activeRef}
        className={`cv-ink-canvas${isActiveSurface ? " is-active" : ""}${activeMode === "highlighter" ? " is-highlighter" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerLeave={hideCursor}
        onPointerUp={(e) => void onPointerUp(e)}
        onPointerCancel={(e) => void onPointerUp(e)}
        onLostPointerCapture={(e) => void onPointerUp(e)}
        onContextMenu={(e) => {
          if (isActiveSurface) e.preventDefault();
        }}
      />
      <div ref={cursorRef} className="cv-ink-cursor" aria-hidden="true" style={{ display: "none" }} />
      {activeMode && !readOnly && (
        <div
          className="cv-pill cv-ink-bar"
          role="toolbar"
          aria-label="Ink options"
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {activeMode === "eraser" ? (
            <>
              <button
                type="button"
                className={`cv-ink-chip${!prefs.partialErase ? " on" : ""}`}
                aria-pressed={!prefs.partialErase}
                onClick={() => setPrefs((p) => ({ ...p, partialErase: false }))}
              >
                Stroke
              </button>
              <button
                type="button"
                className={`cv-ink-chip${prefs.partialErase ? " on" : ""}`}
                aria-pressed={prefs.partialErase}
                onClick={() => setPrefs((p) => ({ ...p, partialErase: true }))}
              >
                Segment
              </button>
              <span className="cv-sep" aria-hidden="true" />
              {ERASER_SIZES.map((s) => {
                const meta = ERASER_SIZE_META[s];
                return (
                  <button
                    key={s}
                    type="button"
                    className={`cv-ink-dot-btn${prefs.eraserSize === s ? " on" : ""}`}
                    aria-label={meta.label}
                    title={meta.label}
                    aria-pressed={prefs.eraserSize === s}
                    onClick={() => setPrefs((p) => ({ ...p, eraserSize: s }))}
                  >
                    <span className="cv-ink-dot" style={{ width: meta.dot, height: meta.dot }} />
                  </button>
                );
              })}
            </>
          ) : activeMode === "lasso" ? (
            selectedIds.size === 0 ? (
              <span className="cv-ink-hint">Drag around ink to select</span>
            ) : (
              <>
                <span className="cv-ink-hint">
                  {selectedIds.size} {selectedIds.size === 1 ? "stroke" : "strokes"}
                </span>
                <span className="cv-sep" aria-hidden="true" />
                {INK_SWATCHES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="cv-swatch"
                    style={{ background: s.id === "ink" ? "var(--fg)" : s.id }}
                    aria-label={`Recolor ${s.label}`}
                    title={`Recolor ${s.label}`}
                    onClick={() => recolorSelected(s.id)}
                  />
                ))}
                <CustomColor value={null} fallback="#3d63f0" label="Recolor custom" onChange={recolorSelected} />
                <span className="cv-sep" aria-hidden="true" />
                <button type="button" className="cv-ink-chip" onClick={duplicateSelected}>
                  Duplicate
                </button>
                <button type="button" className="cv-ink-chip danger" onClick={deleteSelected}>
                  Delete
                </button>
              </>
            )
          ) : activeMode === "shape" ? (
            <>
              {(
                [
                  ["rect", "corner-sharp", "Rectangle"],
                  ["ellipse", "corner-round", "Circle"],
                  ["line", "minus", "Line"],
                  ["arrow", "edgeStraight", "Arrow"],
                ] as const
              ).map(([id, icon, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`cv-ink-chip cv-edge-btn${shapeKind === id ? " on" : ""}`}
                  title={label}
                  aria-label={label}
                  aria-pressed={shapeKind === id}
                  onClick={() => setShapeKind(id)}
                >
                  <Icon name={icon} size={15} />
                </button>
              ))}
              <span className="cv-sep" aria-hidden="true" />
              {INK_SWATCHES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`cv-swatch${color === s.id ? " on" : ""}`}
                  style={{ background: s.id === "ink" ? "var(--fg)" : s.id }}
                  aria-label={s.label}
                  title={s.label}
                  aria-pressed={color === s.id}
                  onClick={() => setColor(s.id)}
                />
              ))}
              <CustomColor
                value={isCustomColor ? color : null}
                fallback={color === "ink" ? "#3d63f0" : color}
                label="Custom shape color"
                onChange={setColor}
              />
              <span className="cv-sep" aria-hidden="true" />
              {renderSizeControls("Stroke size")}
            </>
          ) : (
            <>
              {(["pen", "fountain", "pencil", "highlighter", "laser"] as const).map((t) => {
                const on =
                  t === "highlighter"
                    ? activeMode === "highlighter"
                    : t === "laser"
                      ? activeMode === "laser"
                      : activeMode === "pen" && prefs.inkTool === t;
                const label =
                  t === "pen"
                    ? "Pen"
                    : t === "fountain"
                      ? "Fountain"
                      : t === "pencil"
                        ? "Pencil"
                        : t === "highlighter"
                          ? "Highlight"
                          : "Laser";
                const hint = t === "pen" ? "1" : t === "fountain" ? "2" : t === "pencil" ? "3" : t === "highlighter" ? "4" : "5";
                return (
                  <button
                    key={t}
                    type="button"
                    className={`cv-ink-chip${on ? " on" : ""}`}
                    aria-pressed={on}
                    title={`${label} (${hint})`}
                    onClick={() => {
                      if (t === "highlighter") {
                        onModeChange?.("highlighter");
                      } else if (t === "laser") {
                        onModeChange?.("laser");
                      } else {
                        setPrefs((p) => ({ ...p, inkTool: t }));
                        onModeChange?.("pen");
                      }
                    }}
                  >
                    {label}
                  </button>
                );
              })}
              {activeMode === "laser" ? (
                <>
                  <span className="cv-sep" aria-hidden="true" />
                  <span className="cv-ink-hint">Temporary pointer</span>
                </>
              ) : (
                <>
                  <span className="cv-sep" aria-hidden="true" />
                  {prefs.presets.map((pr, idx) => {
                    const active = pr.tool === currentBrush && pr.color === color && pr.width === width;
                    const toolLabel = pr.tool === "highlighter" ? "Highlight" : pr.tool[0].toUpperCase() + pr.tool.slice(1);
                    const dotSize =
                      BRUSH_WIDTH_META[pr.width]?.dot ?? Math.min(14, Math.max(4, Math.round(Math.sqrt(pr.width) * 2.2)));
                    return (
                      <button
                        key={pr.id}
                        type="button"
                        className={`cv-ink-preset${active ? " on" : ""}`}
                        aria-label={`Pinned preset ${idx + 1}: ${toolLabel}`}
                        title={`Preset ${idx + 1}: ${toolLabel} — Shift+click to save current`}
                        aria-pressed={active}
                        onClick={(e) => applyOrSavePreset(idx, e)}
                      >
                        <span
                          className="cv-ink-dot"
                          style={{
                            width: dotSize,
                            height: dotSize,
                            background: pr.color === "ink" ? "var(--fg)" : pr.color,
                          }}
                        />
                      </button>
                    );
                  })}
                  <span className="cv-sep" aria-hidden="true" />
                  {INK_SWATCHES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`cv-swatch${color === s.id ? " on" : ""}`}
                      style={{ background: s.id === "ink" ? "var(--fg)" : s.id }}
                      aria-label={s.label}
                      title={s.label}
                      aria-pressed={color === s.id}
                      onClick={() => setColor(s.id)}
                    />
                  ))}
                  <CustomColor
                    value={isCustomColor ? color : null}
                    fallback={color === "ink" ? "#3d63f0" : color}
                    label="Custom ink color"
                    onChange={setColor}
                  />
                  <span className="cv-sep" aria-hidden="true" />
                  {renderSizeControls("Brush size")}
                  <span className="cv-sep" aria-hidden="true" />
                  <div ref={moreWrapRef} className="cv-ink-more-wrap">
                    <button
                      type="button"
                      className={`cv-tool${stylusOpen ? " on" : ""}`}
                      aria-label="Pen options"
                      title="Pen options"
                      aria-expanded={stylusOpen}
                      aria-haspopup="true"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSizeOpen(false);
                        setEditingSize(false);
                        setStylusOpen((o) => !o);
                      }}
                    >
                      <Icon name="more" size={14} />
                    </button>
                    {stylusOpen && (
                      <div
                        className="cv-pill cv-ink-popover"
                        role="group"
                        aria-label="Pen options"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="cv-ink-pop-head">
                          <span className="cv-ink-pop-title">Pen options</span>
                          <button
                            type="button"
                            className="cv-insp-reset"
                            disabled={optionsAreDefault}
                            onClick={resetPenOptions}
                          >
                            Reset
                          </button>
                        </div>
                        <div className="cv-ink-pop-field">
                          <div className="cv-ink-pop-label-row">
                            <span className="cv-ink-pop-label">Smoothing</span>
                            <span className="cv-ink-pop-val">{SMOOTHING_LABELS[prefs.smoothing]}</span>
                          </div>
                          <input
                            type="range"
                            className="cv-insp-range"
                            min={0}
                            max={SMOOTHING_ORDER.length - 1}
                            step={1}
                            aria-label="Line smoothing"
                            aria-valuetext={SMOOTHING_LABELS[prefs.smoothing]}
                            value={SMOOTHING_ORDER.indexOf(prefs.smoothing)}
                            onChange={(e) => {
                              const next = SMOOTHING_ORDER[Number(e.currentTarget.value)] ?? "medium";
                              setPrefs((p) => ({ ...p, smoothing: next }));
                            }}
                          />
                          <div className="cv-ink-pop-ticks" aria-hidden="true">
                            {SMOOTHING_ORDER.map((lvl) => (
                              <span key={lvl} className={prefs.smoothing === lvl ? "on" : undefined}>
                                {SMOOTHING_LABELS[lvl]}
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="cv-ink-pop-field">
                          <span className="cv-ink-pop-label">Pressure curve</span>
                          <div className="cv-insp-seg" role="group" aria-label="Pressure curve">
                            {(["soft", "linear", "firm"] as const).map((c) => (
                              <button
                                key={c}
                                type="button"
                                className={`cv-insp-seg-btn${prefs.curve === c ? " on" : ""}`}
                                aria-pressed={prefs.curve === c}
                                onClick={() => setPrefs((p) => ({ ...p, curve: c }))}
                              >
                                {c === "soft" ? "Soft" : c === "linear" ? "Linear" : "Firm"}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="cv-ink-pop-sep" aria-hidden="true" />
                        <div className="cv-ink-pop-toggles">
                          <button
                            type="button"
                            className={`cv-insp-toggle${penOnly ? " on" : ""}`}
                            aria-pressed={penOnly}
                            title="Ignore touch strokes (allow two-finger pan/zoom)"
                            onClick={togglePenOnly}
                          >
                            <span className="cv-ink-pop-toggle-copy">
                              <span>Pen only</span>
                              <small>Ignore touch strokes</small>
                            </span>
                            <span className="cv-insp-toggle-state">{penOnly ? "On" : "Off"}</span>
                          </button>
                          <button
                            type="button"
                            className={`cv-insp-toggle${prefs.snapShapes ? " on" : ""}`}
                            aria-pressed={prefs.snapShapes}
                            title="Pause at stroke end to snap into a clean shape"
                            onClick={() => setPrefs((p) => ({ ...p, snapShapes: !p.snapShapes }))}
                          >
                            <span className="cv-ink-pop-toggle-copy">
                              <span>Hold to snap shapes</span>
                              <small>Straighten after a pause</small>
                            </span>
                            <span className="cv-insp-toggle-state">{prefs.snapShapes ? "On" : "Off"}</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
});

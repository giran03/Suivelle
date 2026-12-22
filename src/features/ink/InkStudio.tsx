import { useCallback, useEffect, useRef, useState } from "react";
import { ColorPicker } from "../../components/ColorPicker";
import { Icon } from "../../components/Icon";
import { attachmentUrl } from "../../lib/attachments";
import { newId } from "../../lib/ids";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import {
  INK_SWATCHES,
  type InkDocument,
  type InkPage,
  type InkPoint,
  type InkShapeKind,
  type InkStroke,
  type InkTextBox,
  type InkTool,
  OneEuroFilter,
  OneEuroFilter2D,
  PAPER_DIMS,
  type PaperSize,
  type PaperTemplate,
  type PaperTone,
  SMOOTHING_CONFIGS,
  buildShapePoints,
  hitTestStroke,
  isDarkTheme,
  quantizePoint,
  renderPage,
  renderStroke,
  smoothStrokePoints,
} from "./inkEngine";
import { readInkPrefs } from "../database/canvas/inkPrefs";
import "./ink.css";

export type InkSaveMode = "copy" | "overwrite";
export type InkSavePref = "ask" | InkSaveMode;
export const INK_SAVE_MODE_KEY = "suivelle.ink.saveMode";

export function readInkSaveMode(): InkSavePref {
  try {
    const v = localStorage.getItem(INK_SAVE_MODE_KEY);
    if (v === "copy" || v === "overwrite") return v;
  } catch {
    // ignore storage failures
  }
  return "ask";
}

export function writeInkSaveMode(mode: InkSavePref): void {
  try {
    localStorage.setItem(INK_SAVE_MODE_KEY, mode);
  } catch {
    // ignore storage failures
  }
}

export interface InkSaveResult {
  title: string;
  strokesHash: string;
  previewHash: string;
  previewAttachmentId: string;
  previewName: string;
  previewSize: number;
  pageSize: PaperSize;
  template: PaperTemplate;
  tone: PaperTone;
  pageCount: number;
  transcript: string;
  postToThread: boolean;
  saveMode?: InkSaveMode;
}

type StudioTool = InkTool | "text" | InkShapeKind;
type PageSnapshot = { strokes: InkStroke[]; textBoxes: InkTextBox[] };

const isShapeTool = (t: StudioTool): t is InkShapeKind =>
  t === "line" || t === "arrow" || t === "rect" || t === "ellipse";

const WIDTHS = [
  { label: "S", value: 2, dot: 4 },
  { label: "M", value: 4, dot: 7 },
  { label: "L", value: 8, dot: 11 },
] as const;

const TOOL_KEYBINDS: Readonly<Record<string, StudioTool>> = {
  p: "pen",
  "1": "pen",
  f: "fountain",
  "2": "fountain",
  d: "pencil",
  "3": "pencil",
  h: "highlighter",
  "4": "highlighter",
  e: "eraser",
  "5": "eraser",
  t: "text",
  l: "line",
  a: "arrow",
  r: "rect",
  o: "ellipse",
};

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

function makeBlankPage(backdropHash?: string | null): InkPage {
  return {
    id: newId(),
    template: backdropHash ? "blank" : "dot",
    tone: "auto",
    backdropHash: backdropHash ?? null,
    strokes: [],
    textBoxes: [],
  };
}

function sanitizeInkDoc(raw: InkDocument | null | undefined, initialBackdropHash?: string | null, initialTitle?: string): InkDocument {
  const fallbackTitle = initialTitle?.trim() || "Untitled sketch";
  const fallbackSize: PaperSize = initialBackdropHash ? "slide" : "a4";
  if (!raw || typeof raw !== "object") {
    return { version: 1, title: fallbackTitle, pageSize: fallbackSize, pages: [makeBlankPage(initialBackdropHash)], transcript: "" };
  }
  const pageSize: PaperSize = raw.pageSize && Object.prototype.hasOwnProperty.call(PAPER_DIMS, raw.pageSize) ? raw.pageSize : fallbackSize;
  const rawPages = Array.isArray(raw.pages) ? raw.pages : [];
  const pages: InkPage[] = rawPages.length
    ? rawPages.map((p) => ({
        id: typeof p?.id === "string" && p.id ? p.id : newId(),
        template: p?.template ?? "dot",
        tone: p?.tone ?? "auto",
        backdropHash: p?.backdropHash ?? null,
        strokes: Array.isArray(p?.strokes) ? p.strokes : [],
        textBoxes: Array.isArray(p?.textBoxes) ? p.textBoxes : [],
      }))
    : [makeBlankPage(initialBackdropHash)];
  return {
    version: 1,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title : fallbackTitle,
    pageSize,
    pages,
    transcript: typeof raw.transcript === "string" ? raw.transcript : "",
  };
}

export function InkStudio({
  workspaceId,
  initialDoc,
  initialBackdropHash,
  initialTitle,
  allowOverwrite = false,
  onClose,
  onSave,
  onAutoSave,
}: {
  workspaceId: string;
  initialDoc?: InkDocument | null;
  initialBackdropHash?: string | null;
  initialTitle?: string;
  allowOverwrite?: boolean;
  onClose: () => void;
  onSave: (result: InkSaveResult) => Promise<void>;
  onAutoSave?: (result: InkSaveResult) => Promise<void> | void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const staticRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef<HTMLCanvasElement>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [panning, setPanning] = useState(false);
  const panDragRef = useRef<{ pointerId: number; startY: number; startScrollTop: number } | null>(null);
  const setError = useWorkspace((s) => s.setError);

  const [doc, setDoc] = useState<InkDocument>(() => sanitizeInkDoc(initialDoc, initialBackdropHash, initialTitle));
  const [pageIdx, setPageIdx] = useState(0);
  const [tool, setTool] = useState<StudioTool>("pen");
  const [color, setColor] = useState<string>("ink");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [width, setWidth] = useState<number>(4);
  const [penOnly, setPenOnly] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fitScale, setFitScale] = useState(1);
  const [postToThread, setPostToThread] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [dontAskSaveMode, setDontAskSaveMode] = useState(() => readInkSaveMode() !== "ask");
  const [savePref, setSavePref] = useState<InkSavePref>(() => readInkSaveMode());
  const [autoSaveState, setAutoSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [, setHistoryVer] = useState(0);
  const [backdropImg, setBackdropImg] = useState<HTMLImageElement | null>(null);
  const [activeTextId, setActiveTextId] = useState<string | null>(null);

  const activeStrokeRef = useRef<InkStroke | null>(null);
  const shapeStartRef = useRef<{ x: number; y: number } | null>(null);
  const activeModeRef = useRef<"draw" | "shape" | "erase" | null>(null);
  const eraseStartRef = useRef<{ pageId: string; snap: PageSnapshot; dirty: boolean } | null>(null);
  const activeRectRef = useRef<DOMRect | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const pointerCleanupRef = useRef<(() => void) | null>(null);
  const textDragCleanupRef = useRef<(() => void) | null>(null);
  const rafRef = useRef<number | null>(null);
  const smoothingRef = useRef(SMOOTHING_CONFIGS[readInkPrefs().smoothing]);
  const filterXY = useRef(new OneEuroFilter2D(smoothingRef.current.minCutoff || 2.8, smoothingRef.current.beta || 0.08));
  const filterP = useRef(new OneEuroFilter(1.8, 0.02));
  const docRef = useRef(doc);
  docRef.current = doc;
  const pageIdxRef = useRef(pageIdx);
  pageIdxRef.current = pageIdx;
  const lastSavedJsonRef = useRef(JSON.stringify(doc));
  const autoSaveTimerRef = useRef<number | null>(null);
  const saveInFlightRef = useRef(false);
  const saveQueuedRef = useRef(false);

  useEffect(() => () => {
    pointerCleanupRef.current?.();
    textDragCleanupRef.current?.();
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    if (autoSaveTimerRef.current !== null) window.clearTimeout(autoSaveTimerRef.current);
  }, []);

  const isCustomColor = !INK_SWATCHES.some((s) => s.id.toLowerCase() === color.toLowerCase());

  const page = doc.pages[pageIdx] ?? doc.pages[0];
  const [paperW, paperH] = PAPER_DIMS[doc.pageSize];
  const dark = isDarkTheme();

  useEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) {
      el.showModal();
      el.focus({ preventScroll: true });
    }
  }, []);

  useEffect(() => {
    const hash = page?.backdropHash;
    if (!hash) {
      setBackdropImg(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!cancelled) setBackdropImg(img);
    };
    img.src = attachmentUrl(hash);
    return () => {
      cancelled = true;
    };
  }, [page?.backdropHash]);

  const redrawStatic = useCallback(() => {
    const canvas = staticRef.current;
    if (!canvas || !page) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    renderPage(ctx, { ...page, textBoxes: [] }, paperW, paperH, dark, backdropImg);
  }, [page, paperW, paperH, dark, backdropImg]);

  useEffect(() => {
    redrawStatic();
  }, [redrawStatic]);

  const MAX_HISTORY = 40;
  const historyByPageRef = useRef<Map<string, { undo: PageSnapshot[]; redo: PageSnapshot[] }>>(new Map());
  const getPageHistory = useCallback((pageId: string) => {
    let entry = historyByPageRef.current.get(pageId);
    if (!entry) {
      entry = { undo: [], redo: [] };
      historyByPageRef.current.set(pageId, entry);
    }
    return entry;
  }, []);

  const pushHistory = useCallback(
    (pageId: string, snap: PageSnapshot) => {
      const entry = getPageHistory(pageId);
      entry.undo = [...entry.undo.slice(-(MAX_HISTORY - 1)), snap];
      entry.redo = [];
      setHistoryVer((v) => v + 1);
    },
    [getPageHistory],
  );

  const currentHistory = page ? getPageHistory(page.id) : { undo: [], redo: [] };
  const undoStack = currentHistory.undo;
  const redoStack = currentHistory.redo;

  const updateCurrentPage = useCallback(
    (updater: (p: InkPage) => InkPage, recordHistory = false) => {
      if (recordHistory) {
        const cur = docRef.current.pages[pageIdx];
        if (cur) {
          pushHistory(cur.id, { strokes: cur.strokes, textBoxes: cur.textBoxes ?? [] });
        }
      }
      setDoc((prev) => {
        const cur = prev.pages[pageIdx];
        if (!cur) return prev;
        const nextPages = prev.pages.map((p, i) => (i === pageIdx ? updater(p) : p));
        return { ...prev, pages: nextPages };
      });
    },
    [pageIdx, pushHistory],
  );

  const undo = useCallback(() => {
    const cur = docRef.current.pages[pageIdx];
    if (!cur) return;
    const entry = getPageHistory(cur.id);
    if (!entry.undo.length) return;
    const prevSnap = entry.undo[entry.undo.length - 1];
    entry.undo = entry.undo.slice(0, -1);
    entry.redo = [...entry.redo.slice(-(MAX_HISTORY - 1)), { strokes: cur.strokes, textBoxes: cur.textBoxes ?? [] }];
    setHistoryVer((v) => v + 1);
    updateCurrentPage((p) => ({ ...p, strokes: prevSnap.strokes, textBoxes: prevSnap.textBoxes }));
  }, [pageIdx, getPageHistory, updateCurrentPage]);

  const redo = useCallback(() => {
    const cur = docRef.current.pages[pageIdx];
    if (!cur) return;
    const entry = getPageHistory(cur.id);
    if (!entry.redo.length) return;
    const nextSnap = entry.redo[entry.redo.length - 1];
    entry.redo = entry.redo.slice(0, -1);
    entry.undo = [...entry.undo.slice(-(MAX_HISTORY - 1)), { strokes: cur.strokes, textBoxes: cur.textBoxes ?? [] }];
    setHistoryVer((v) => v + 1);
    updateCurrentPage((p) => ({ ...p, strokes: nextSnap.strokes, textBoxes: nextSnap.textBoxes }));
  }, [pageIdx, getPageHistory, updateCurrentPage]);

  const clearActive = () => {
    const canvas = activeRef.current;
    const ctx = canvas?.getContext("2d", { desynchronized: true }) ?? canvas?.getContext("2d");
    if (ctx && canvas) ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  const toPaperCoords = (clientX: number, clientY: number, cachedRect?: DOMRect | null): [number, number] => {
    const el = activeRef.current;
    if (!el) return [0, 0];
    const rect = cachedRect ?? activeRectRef.current ?? el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return [0, 0];
    return [((clientX - rect.left) / rect.width) * paperW, ((clientY - rect.top) / rect.height) * paperH];
  };

  const drawLiveStroke = useCallback(
    (predicted?: InkPoint[]) => {
      const canvas = activeRef.current;
      const stroke = activeStrokeRef.current;
      if (!canvas || !stroke) return;
      const ctx = canvas.getContext("2d", { desynchronized: true }) ?? canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const temp: InkStroke = predicted?.length ? { ...stroke, points: [...stroke.points, ...predicted] } : stroke;
      renderStroke(ctx, temp, page.tone, dark);
    },
    [page.tone, dark],
  );

  const endActiveStroke = useCallback((pointerId?: number) => {
    if (pointerId !== undefined && pointerIdRef.current !== pointerId) return;
    if (pointerIdRef.current === null) return;
    const pid = pointerIdRef.current;
    pointerIdRef.current = null;
    pointerCleanupRef.current?.();
    pointerCleanupRef.current = null;
    if (activeRef.current?.hasPointerCapture(pid)) {
      try {
        activeRef.current.releasePointerCapture(pid);
      } catch {
        // ignore if already released
      }
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (activeModeRef.current === "erase" && eraseStartRef.current) {
      if (eraseStartRef.current.dirty) {
        pushHistory(eraseStartRef.current.pageId, eraseStartRef.current.snap);
      }
      eraseStartRef.current = null;
    } else if ((activeModeRef.current === "draw" || activeModeRef.current === "shape") && activeStrokeRef.current) {
      const mode = activeModeRef.current;
      const finished = activeStrokeRef.current;
      activeStrokeRef.current = null;
      shapeStartRef.current = null;
      clearActive();
      const smoothed =
        mode === "draw" && smoothingRef.current.postPasses > 0
          ? { ...finished, points: smoothStrokePoints(finished.points, smoothingRef.current.postPasses) }
          : finished;
      if (smoothed.points.length >= 2 || mode === "draw") {
        updateCurrentPage((p) => ({ ...p, strokes: [...p.strokes, smoothed] }), true);
      }
    }
    shapeStartRef.current = null;
    activeModeRef.current = null;
  }, [pushHistory, updateCurrentPage]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const updateFit = () => {
      const availW = Math.max(120, stage.clientWidth - 48);
      const availH = Math.max(120, stage.clientHeight - 48);
      setFitScale(Math.min(1, availW / paperW, availH / paperH));
    };
    updateFit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateFit);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [paperW, paperH]);

  const scale = fitScale * zoom;

  const endPan = useCallback((pointerId?: number) => {
    const drag = panDragRef.current;
    if (!drag) return;
    if (pointerId !== undefined && drag.pointerId !== pointerId) return;
    panDragRef.current = null;
    setPanning(false);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" && e.key !== " ") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      e.preventDefault();
      e.stopPropagation();
      if (target instanceof HTMLButtonElement) target.blur();
      if (!e.repeat) setSpaceHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Space" && e.key !== " ") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      e.preventDefault();
      e.stopPropagation();
      setSpaceHeld(false);
      endPan();
    };
    const onBlur = () => {
      setSpaceHeld(false);
      endPan();
    };
    // Capture phase so dialog onKeyDown stopPropagation() never swallows Space or triggers focused toolbar buttons.
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [endPan]);

  const startPan = (e: React.PointerEvent<HTMLElement>) => {
    const stage = stageRef.current;
    if (!stage || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    panDragRef.current = { pointerId: e.pointerId, startY: e.clientY, startScrollTop: stage.scrollTop };
    setPanning(true);
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unavailable
    }
  };

  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = panDragRef.current;
    const stage = stageRef.current;
    if (!drag || !stage || drag.pointerId !== e.pointerId) return;
    e.preventDefault();
    stage.scrollTop = drag.startScrollTop - (e.clientY - drag.startY);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (spaceHeld) {
      startPan(e);
      return;
    }
    if (e.pointerType === "pen" && !penOnly) setPenOnly(true);
    if (penOnly && e.pointerType === "touch") return;
    if (e.button !== 0 && (e.buttons & 1) === 0 && e.button !== 5 && !(e.buttons & 32) && !(e.buttons & 2)) return;

    const rect = e.currentTarget.getBoundingClientRect();
    activeRectRef.current = rect;
    const [x, y] = toPaperCoords(e.clientX, e.clientY, rect);

    if (tool === "text" && e.button === 0 && !(e.buttons & 2)) {
      e.preventDefault();
      const boxW = Math.min(260, paperW - 24);
      const bx = Math.max(12, Math.min(paperW - boxW - 12, Math.round(x)));
      const by = Math.max(12, Math.min(paperH - 60, Math.round(y)));
      const tb: InkTextBox = {
        id: newId(),
        x: bx,
        y: by,
        w: boxW,
        h: 44,
        text: "",
        color,
        fontSize: width <= 2 ? 14 : width >= 8 ? 24 : 18,
      };
      updateCurrentPage((p) => ({ ...p, textBoxes: [...(p.textBoxes ?? []), tb] }), true);
      setActiveTextId(tb.id);
      return;
    }

    setActiveTextId(null);
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // fallback to window listeners below
    }
    pointerIdRef.current = e.pointerId;
    pointerCleanupRef.current?.();
    const pid = e.pointerId;
    const onWinEnd = (ev: PointerEvent) => {
      if (ev.pointerId === pid) endActiveStroke(pid);
    };
    const onWinBlur = () => endActiveStroke();
    window.addEventListener("pointerup", onWinEnd);
    window.addEventListener("pointercancel", onWinEnd);
    window.addEventListener("blur", onWinBlur);
    pointerCleanupRef.current = () => {
      window.removeEventListener("pointerup", onWinEnd);
      window.removeEventListener("pointercancel", onWinEnd);
      window.removeEventListener("blur", onWinBlur);
    };

    const isStylusEraser = (e.pointerType === "pen" && (e.button === 5 || (e.buttons & 32) !== 0)) || (e.buttons & 2) !== 0;
    const effectiveTool = isStylusEraser ? "eraser" : tool;

    if (effectiveTool === "eraser") {
      activeModeRef.current = "erase";
      eraseStartRef.current = {
        pageId: page.id,
        snap: { strokes: page.strokes, textBoxes: page.textBoxes ?? [] },
        dirty: false,
      };
      const remaining = page.strokes.filter((s) => !hitTestStroke(s, x, y, width * 2));
      const remainingText = (page.textBoxes ?? []).filter(
        (tb) => !(x >= tb.x && x <= tb.x + tb.w && y >= tb.y && y <= tb.y + tb.h),
      );
      if (remaining.length !== page.strokes.length || remainingText.length !== (page.textBoxes ?? []).length) {
        eraseStartRef.current.dirty = true;
        updateCurrentPage((p) => ({ ...p, strokes: remaining, textBoxes: remainingText }), false);
      }
      return;
    }

    if (isShapeTool(effectiveTool)) {
      activeModeRef.current = "shape";
      shapeStartRef.current = { x, y };
      activeStrokeRef.current = {
        id: newId(),
        tool: "pen",
        color,
        width,
        sharp: effectiveTool !== "ellipse",
        points: buildShapePoints(effectiveTool, x, y, x, y, e.pressure || 0.5, e.timeStamp),
      };
      drawLiveStroke();
      return;
    }

    if (effectiveTool === "text") return;
    activeModeRef.current = "draw";
    const cfg = SMOOTHING_CONFIGS[readInkPrefs().smoothing];
    smoothingRef.current = cfg;
    filterXY.current.reset();
    filterP.current.reset();
    if (cfg.minCutoff > 0) {
      filterXY.current.setParams(cfg.minCutoff, cfg.beta);
    }
    const tSec = e.timeStamp / 1000;
    const [fx, fy] = cfg.minCutoff > 0 ? filterXY.current.filter(x, y, tSec) : [x, y];
    const fp = cfg.minCutoff > 0 ? filterP.current.filter(e.pressure || 0.5, tSec) : e.pressure || 0.5;
    activeStrokeRef.current = {
      id: newId(),
      tool: effectiveTool,
      color,
      width,
      points: [quantizePoint(fx, fy, fp, e.tiltX ?? 0, e.tiltY ?? 0, e.timeStamp)],
    };
    drawLiveStroke();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (pointerIdRef.current !== e.pointerId) return;
    if (penOnly && e.pointerType === "touch") return;
    if (e.pointerType === "mouse" && e.buttons === 0) {
      endActiveStroke(e.pointerId);
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    activeRectRef.current = rect;
    const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    if (activeModeRef.current === "erase") {
      let current = page.strokes;
      let changed = false;
      for (const ev of coalesced) {
        const [x, y] = toPaperCoords(ev.clientX, ev.clientY, rect);
        const filtered = current.filter((s) => !hitTestStroke(s, x, y, width * 2));
        if (filtered.length !== current.length) {
          current = filtered;
          changed = true;
        }
      }
      if (changed) {
        if (eraseStartRef.current) eraseStartRef.current.dirty = true;
        updateCurrentPage((p) => ({ ...p, strokes: current }), false);
      }
      return;
    }

    const stroke = activeStrokeRef.current;
    if (!stroke) return;
    if (activeModeRef.current === "shape" && shapeStartRef.current && isShapeTool(tool)) {
      const [rx, ry] = toPaperCoords(e.clientX, e.clientY, rect);
      const sx = shapeStartRef.current.x;
      const sy = shapeStartRef.current.y;
      let ex = rx;
      let ey = ry;
      if (e.shiftKey && (tool === "rect" || tool === "ellipse")) {
        const side = Math.max(Math.abs(rx - sx), Math.abs(ry - sy));
        ex = sx + Math.sign(rx - sx || 1) * side;
        ey = sy + Math.sign(ry - sy || 1) * side;
      } else if (e.shiftKey && (tool === "line" || tool === "arrow")) {
        const angle = Math.round(Math.atan2(ry - sy, rx - sx) / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(rx - sx, ry - sy);
        ex = sx + Math.cos(angle) * len;
        ey = sy + Math.sin(angle) * len;
      }
      stroke.points = buildShapePoints(tool, sx, sy, ex, ey, e.pressure || 0.5, e.timeStamp);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        drawLiveStroke();
      });
      return;
    }
    const cfg = smoothingRef.current;
    const minStep = 0.6;
    for (const ev of coalesced) {
      const [rx, ry] = toPaperCoords(ev.clientX, ev.clientY, rect);
      const tSec = ev.timeStamp / 1000;
      const [fx, fy] = cfg.minCutoff > 0 ? filterXY.current.filter(rx, ry, tSec) : [rx, ry];
      const last = stroke.points[stroke.points.length - 1];
      if (last && Math.hypot(fx - last[0], fy - last[1]) < minStep) continue;
      const fp = cfg.minCutoff > 0 ? filterP.current.filter(ev.pressure || 0.5, tSec) : ev.pressure || 0.5;
      stroke.points.push(quantizePoint(fx, fy, fp, ev.tiltX ?? 0, ev.tiltY ?? 0, ev.timeStamp));
    }
    const predictedEvents = e.nativeEvent.getPredictedEvents?.() ?? [];
    const predicted = predictedEvents.slice(0, 2).map((ev) => {
      const [px, py] = toPaperCoords(ev.clientX, ev.clientY, rect);
      return quantizePoint(px, py, ev.pressure || 0.5, ev.tiltX ?? 0, ev.tiltY ?? 0, ev.timeStamp);
    });

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      drawLiveStroke(predicted);
    });
  };

  const finishPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    endActiveStroke(e.pointerId);
  };

  const buildSaveResult = useCallback(async (targetDoc: InkDocument): Promise<{ result: InkSaveResult; json: string }> => {
    const curPage = targetDoc.pages[pageIdxRef.current] ?? targetDoc.pages[0];
    const [pw, ph] = PAPER_DIMS[targetDoc.pageSize];
    const safeTitle = (targetDoc.title.trim() || "Untitled sketch").replace(/[\\/:*?"<>|]/g, "-");
    const json = JSON.stringify(targetDoc);
    const jsonBytes = new TextEncoder().encode(json);
    const strokesAtt = await ipc.attachmentImportBytes(
      workspaceId,
      `${safeTitle}.suivelle-ink.json`,
      jsonBytes.buffer,
    );

    const offscreen = document.createElement("canvas");
    offscreen.width = pw;
    offscreen.height = ph;
    const ctx = offscreen.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable");
    renderPage(ctx, curPage, pw, ph, dark, backdropImg);

    const blob = await new Promise<Blob>((resolve, reject) =>
      offscreen.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG export failed"))), "image/png"),
    );
    const pngAtt = await ipc.attachmentImportBytes(workspaceId, `${safeTitle}.png`, await blob.arrayBuffer());

    return {
      json,
      result: {
        title: targetDoc.title.trim() || "Untitled sketch",
        strokesHash: strokesAtt.hash,
        previewHash: pngAtt.hash,
        previewAttachmentId: pngAtt.id,
        previewName: pngAtt.originalName,
        previewSize: pngAtt.size,
        pageSize: targetDoc.pageSize,
        template: curPage.template,
        tone: curPage.tone,
        pageCount: targetDoc.pages.length,
        transcript: (targetDoc.transcript ?? "").trim(),
        postToThread,
      },
    };
  }, [workspaceId, dark, backdropImg, postToThread]);

  const runAutoSave = useCallback(async () => {
    if (!onAutoSave) return;
    const current = docRef.current;
    const currentJson = JSON.stringify(current);
    if (currentJson === lastSavedJsonRef.current) return;
    if (saveInFlightRef.current) {
      saveQueuedRef.current = true;
      return;
    }
    saveInFlightRef.current = true;
    setAutoSaveState("saving");
    try {
      const { result, json } = await buildSaveResult(current);
      await onAutoSave(result);
      lastSavedJsonRef.current = json;
      setAutoSaveState("saved");
    } catch {
      setAutoSaveState("error");
    } finally {
      saveInFlightRef.current = false;
      if (saveQueuedRef.current) {
        saveQueuedRef.current = false;
        void runAutoSave();
      }
    }
  }, [onAutoSave, buildSaveResult]);

  useEffect(() => {
    if (!onAutoSave) return;
    if (JSON.stringify(doc) === lastSavedJsonRef.current) return;
    if (autoSaveTimerRef.current !== null) window.clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void runAutoSave();
    }, 700);
  }, [doc, onAutoSave, runAutoSave]);

  const commitSave = async (mode?: InkSaveMode) => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setSaving(true);
    try {
      const { result, json } = await buildSaveResult(docRef.current);
      lastSavedJsonRef.current = json;
      await onSave(mode ? { ...result, saveMode: mode } : result);
      onClose();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    if (allowOverwrite) {
      const currentPref = readInkSaveMode();
      if (currentPref === "ask") {
        setDontAskSaveMode(false);
        setSavePref("ask");
        setSaveModalOpen(true);
        return;
      }
      await commitSave(currentPref);
      return;
    }
    await commitSave();
  };

  const chooseSaveMode = async (mode: InkSaveMode) => {
    const nextPref: InkSavePref = dontAskSaveMode ? mode : "ask";
    writeInkSaveMode(nextPref);
    setSavePref(nextPref);
    setSaveModalOpen(false);
    await commitSave(mode);
  };

  const handleClose = () => {
    if (onAutoSave && JSON.stringify(docRef.current) !== lastSavedJsonRef.current) {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      void runAutoSave();
    }
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      className="ink-studio"
      aria-label="Sketch and handwriting studio"
      onClose={handleClose}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onPointerCancel={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseMove={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        const target = e.target as HTMLElement | null;
        if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
        const mod = e.ctrlKey || e.metaKey;
        const key = e.key.toLowerCase();
        if (mod && key === "z") {
          e.preventDefault();
          if (e.shiftKey) redo();
          else undo();
        } else if (mod && key === "y") {
          e.preventDefault();
          redo();
        } else if (!mod && !e.altKey) {
          const nextTool = TOOL_KEYBINDS[key];
          if (nextTool) {
            e.preventDefault();
            setTool(nextTool);
            return;
          }
          if (key === "[") {
            e.preventDefault();
            setWidth((cur) => {
              const i = WIDTHS.findIndex((w) => w.value === cur);
              return WIDTHS[Math.max(0, (i < 0 ? 1 : i) - 1)].value;
            });
          } else if (key === "]") {
            e.preventDefault();
            setWidth((cur) => {
              const i = WIDTHS.findIndex((w) => w.value === cur);
              return WIDTHS[Math.min(WIDTHS.length - 1, (i < 0 ? 1 : i) + 1)].value;
            });
          } else if (key === "+" || key === "=") {
            e.preventDefault();
            setZoom((z) => Math.min(2, z + 0.25));
          } else if (key === "-") {
            e.preventDefault();
            setZoom((z) => Math.max(0.5, z - 0.25));
          } else if (key === "0") {
            e.preventDefault();
            setZoom(1);
          }
        }
      }}
    >
      <header className="ink-head">
        <div className="ink-head-row">
          <input
            className="ink-title-input"
            aria-label="Sketch title"
            value={doc.title}
            onChange={(e) => setDoc((d) => ({ ...d, title: e.target.value }))}
          />
          <label className="ink-check">
            <input type="checkbox" checked={postToThread} onChange={(e) => setPostToThread(e.target.checked)} />
            Post to review thread
          </label>
          {onAutoSave && autoSaveState !== "idle" && (
            <span
              className={`page-save-dot ${autoSaveState}`}
              role="status"
              aria-live="polite"
              aria-label={
                autoSaveState === "saving"
                  ? "Saving changes"
                  : autoSaveState === "error"
                    ? "Auto-save failed"
                    : "All changes saved"
              }
              title={
                autoSaveState === "saving"
                  ? "Saving…"
                  : autoSaveState === "error"
                    ? "Auto-save failed"
                    : "Saved"
              }
            />
          )}
          <button type="button" className="btn primary" disabled={saving} onClick={() => void handleSave()}>
            {saving ? "Saving…" : "Save"}
          </button>
          {allowOverwrite && (
            <button
              type="button"
              className="ink-btn ink-icon-btn"
              aria-label="Save options"
              title="Save options (Save as copy or Overwrite)"
              onClick={() => {
                const currentPref = readInkSaveMode();
                setSavePref(currentPref);
                setDontAskSaveMode(currentPref !== "ask");
                setSaveModalOpen(true);
              }}
            >
              <Icon name="gear" size={15} />
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="Close studio" onClick={handleClose}>
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="ink-toolbar" role="toolbar" aria-label="Drawing tools">
          <div className="ink-group">
            {(
              [
                ["pen", "canvas", "Pen", "P"],
                ["fountain", "fountainPen", "Fountain pen", "F"],
                ["pencil", "edit", "Pencil", "D"],
                ["highlighter", "highlighter", "Highlight", "H"],
                ["eraser", "eraser", "Eraser", "E"],
              ] as const
            ).map(([id, icon, label, shortcut]) => (
              <button
                key={id}
                type="button"
                className={`ink-btn ink-icon-btn${tool === id ? " on" : ""}`}
                title={`${label} (${shortcut})`}
                aria-label={`${label} (${shortcut})`}
                aria-pressed={tool === id}
                onClick={() => setTool(id)}
              >
                <Icon name={icon} size={15} />
              </button>
            ))}
          </div>

          <div className="ink-group" role="group" aria-label="Text and shapes">
            {(
              [
                ["text", "text", "Text box", "T"],
                ["line", "minus", "Line", "L"],
                ["arrow", "edgeStraight", "Arrow", "A"],
                ["rect", "corner-sharp", "Rectangle", "R"],
                ["ellipse", "corner-round", "Circle", "O"],
              ] as const
            ).map(([id, icon, label, shortcut]) => (
              <button
                key={id}
                type="button"
                className={`ink-btn ink-icon-btn${tool === id ? " on" : ""}`}
                title={`${label} (${shortcut})`}
                aria-label={`${label} (${shortcut})`}
                aria-pressed={tool === id}
                onClick={() => setTool(id)}
              >
                <Icon name={icon} size={15} />
              </button>
            ))}
          </div>

          <div className="ink-group" role="group" aria-label="Ink color">
            {INK_SWATCHES.map((s) => (
              <button
                key={s.id}
                type="button"
                className={`ink-swatch${color === s.id ? " on" : ""}`}
                aria-label={s.label}
                aria-pressed={color === s.id}
                title={s.label}
                style={s.id === "ink" ? undefined : { background: s.id }}
                onClick={() => setColor(s.id)}
              />
            ))}
            <button
              type="button"
              className={`ink-btn ink-icon-btn ink-custom${isCustomColor ? " on" : ""}`}
              title="Custom ink color"
              aria-label="Custom ink color"
              style={isCustomColor && HEX_COLOR_RE.test(color) ? ({ "--custom": color } as React.CSSProperties) : undefined}
              onClick={() => setPickerOpen(true)}
            >
              <Icon name="palette" size={15} />
            </button>
          </div>

          <div className="ink-group" role="group" aria-label="Stroke width">
            {WIDTHS.map((w) => (
              <button
                key={w.label}
                type="button"
                className={`ink-btn ink-icon-btn${width === w.value ? " on" : ""}`}
                aria-label={`Stroke width ${w.label}`}
                title={`Stroke width: ${w.label}`}
                aria-pressed={width === w.value}
                onClick={() => setWidth(w.value)}
              >
                <span className="ink-width-dot" style={{ width: w.dot, height: w.dot }} />
              </button>
            ))}
          </div>

          <div className="ink-group">
            <select
              aria-label="Paper size"
              value={doc.pageSize}
              onChange={(e) => setDoc((d) => ({ ...d, pageSize: e.target.value as PaperSize }))}
            >
              <option value="a4">A4</option>
              <option value="letter">Letter</option>
              <option value="slide">16:9 Slide</option>
              <option value="square">Square</option>
              <option value="card">Index card</option>
            </select>
            <select
              aria-label="Paper template"
              value={page.template}
              onChange={(e) => updateCurrentPage((p) => ({ ...p, template: e.target.value as PaperTemplate }))}
            >
              <option value="blank">Blank</option>
              <option value="dot">Dot grid</option>
              <option value="grid">Graph</option>
              <option value="lined">Ruled</option>
              <option value="cornell">Cornell</option>
              <option value="isometric">Isometric</option>
            </select>
            <select
              aria-label="Paper tone"
              value={page.tone}
              onChange={(e) => updateCurrentPage((p) => ({ ...p, tone: e.target.value as PaperTone }))}
            >
              <option value="auto">Auto tone</option>
              <option value="warm">Warm paper</option>
              <option value="white">Crisp white</option>
              <option value="dark">Dark slate</option>
            </select>
          </div>

          <div className="ink-group">
            <button
              type="button"
              className={`ink-btn ink-icon-btn${penOnly ? " on" : ""}`}
              aria-label="Pen only"
              aria-pressed={penOnly}
              title="Pen only — ignore touch input so fingers can scroll and pan"
              onClick={() => setPenOnly((v) => !v)}
            >
              <Icon name="penOnly" size={15} />
            </button>
            <button
              type="button"
              className="ink-btn ink-icon-btn"
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              disabled={!undoStack.length}
              onClick={undo}
            >
              <Icon name="undo" size={15} />
            </button>
            <button
              type="button"
              className="ink-btn ink-icon-btn"
              aria-label="Redo"
              title="Redo (Ctrl+Y)"
              disabled={!redoStack.length}
              onClick={redo}
            >
              <Icon name="redo" size={15} />
            </button>
            <button
              type="button"
              className="ink-btn ink-icon-btn"
              aria-label="Clear page"
              title="Clear page"
              disabled={!page.strokes.length && !(page.textBoxes?.length)}
              onClick={() => updateCurrentPage((p) => ({ ...p, strokes: [], textBoxes: [] }), true)}
            >
              <Icon name="clearInk" size={15} />
            </button>
            <button
              type="button"
              className="ink-btn ink-icon-btn"
              aria-label="Zoom out"
              title="Zoom out"
              onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
            >
              <Icon name="zoomOut" size={15} />
            </button>
            <button
              type="button"
              className="ink-btn ink-zoom-btn"
              aria-label="Reset zoom"
              title="Reset zoom to 100%"
              onClick={() => setZoom(1)}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              className="ink-btn ink-icon-btn"
              aria-label="Zoom in"
              title="Zoom in"
              onClick={() => setZoom((z) => Math.min(2, z + 0.25))}
            >
              <Icon name="zoomIn" size={15} />
            </button>
          </div>
        </div>
      </header>

      <div
        ref={stageRef}
        className={`ink-stage${zoom <= 1 ? " fit" : ""}${spaceHeld ? " space-pan" : ""}${panning ? " panning" : ""}`}
        onPointerDown={(e) => {
          if (spaceHeld) startPan(e);
        }}
        onPointerMove={onStagePointerMove}
        onPointerUp={(e) => endPan(e.pointerId)}
        onPointerCancel={(e) => endPan(e.pointerId)}
        onLostPointerCapture={(e) => endPan(e.pointerId)}
      >
        <div
          className="ink-paper"
          style={{ width: Math.round(paperW * scale), height: Math.round(paperH * scale) }}
        >
          <canvas ref={staticRef} width={paperW} height={paperH} className="ink-canvas" />
          <canvas
            ref={activeRef}
            width={paperW}
            height={paperH}
            className={`ink-canvas active${penOnly ? " pen-only" : ""}${tool === "text" ? " text-mode" : ""}${spaceHeld ? " space-pan" : ""}${panning ? " panning" : ""}`}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={finishPointer}
            onPointerCancel={finishPointer}
            onLostPointerCapture={finishPointer}
          />
          {(page.textBoxes ?? []).map((tb) => (
            <div
              key={tb.id}
              className={`ink-textbox${activeTextId === tb.id ? " active" : ""}`}
              style={{
                left: tb.x * scale,
                top: tb.y * scale,
                width: tb.w * scale,
                minHeight: tb.h * scale,
                color: tb.color === "ink" ? (dark ? "#e8edf8" : "#151b2e") : tb.color,
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
                setActiveTextId(tb.id);
              }}
            >
              <div
                className="ink-textbox-bar"
                title="Drag to move"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  const sx = e.clientX;
                  const sy = e.clientY;
                  const ox = tb.x;
                  const oy = tb.y;
                  const onMove = (ev: PointerEvent) => {
                    const nx = Math.max(4, Math.min(paperW - tb.w - 4, Math.round(ox + (ev.clientX - sx) / scale)));
                    const ny = Math.max(4, Math.min(paperH - 32, Math.round(oy + (ev.clientY - sy) / scale)));
                    updateCurrentPage((p) => ({
                      ...p,
                      textBoxes: (p.textBoxes ?? []).map((b) => (b.id === tb.id ? { ...b, x: nx, y: ny } : b)),
                    }));
                  };
                  const onUp = () => {
                    textDragCleanupRef.current?.();
                    textDragCleanupRef.current = null;
                  };
                  textDragCleanupRef.current?.();
                  window.addEventListener("pointermove", onMove);
                  window.addEventListener("pointerup", onUp);
                  window.addEventListener("pointercancel", onUp);
                  window.addEventListener("blur", onUp);
                  textDragCleanupRef.current = () => {
                    window.removeEventListener("pointermove", onMove);
                    window.removeEventListener("pointerup", onUp);
                    window.removeEventListener("pointercancel", onUp);
                    window.removeEventListener("blur", onUp);
                  };
                }}
              >
                <Icon name="grip" size={12} />
                <button
                  type="button"
                  className="ink-textbox-del"
                  aria-label="Delete text box"
                  onClick={(e) => {
                    e.stopPropagation();
                    updateCurrentPage(
                      (p) => ({ ...p, textBoxes: (p.textBoxes ?? []).filter((b) => b.id !== tb.id) }),
                      true,
                    );
                  }}
                >
                  <Icon name="close" size={12} />
                </button>
              </div>
              <textarea
                autoFocus={activeTextId === tb.id}
                value={tb.text}
                placeholder="Type text…"
                style={{ fontSize: tb.fontSize * scale }}
                rows={Math.max(1, tb.text.split("\n").length)}
                onChange={(e) => {
                  const val = e.target.value;
                  const nextH = Math.max(40, Math.round((e.target.scrollHeight / scale) + 8));
                  updateCurrentPage((p) => ({
                    ...p,
                    textBoxes: (p.textBoxes ?? []).map((b) => (b.id === tb.id ? { ...b, text: val, h: nextH } : b)),
                  }));
                }}
              />
            </div>
          ))}
        </div>
      </div>

      <footer className="ink-foot">
        <div className="ink-pages">
          <button type="button" className="ink-btn" disabled={pageIdx === 0} onClick={() => setPageIdx((i) => i - 1)}>
            Prev
          </button>
          <span className="ink-page-label">
            Page {pageIdx + 1} / {doc.pages.length}
          </span>
          <button
            type="button"
            className="ink-btn"
            disabled={pageIdx >= doc.pages.length - 1}
            onClick={() => setPageIdx((i) => i + 1)}
          >
            Next
          </button>
          <button
            type="button"
            className="ink-btn"
            onClick={() => {
              setDoc((d) => ({ ...d, pages: [...d.pages, makeBlankPage()] }));
              setPageIdx(doc.pages.length);
            }}
          >
            + Page
          </button>
        </div>

        <input
          type="text"
          className="ink-transcript-input"
          placeholder="Optional transcript for search & agents…"
          aria-label="Optional handwriting transcript"
          value={doc.transcript ?? ""}
          onChange={(e) => setDoc((d) => ({ ...d, transcript: e.target.value }))}
        />
      </footer>
      {pickerOpen && (
        <ColorPicker
          title="Custom ink color"
          hint="Applies to your active brush"
          initial={isCustomColor && HEX_COLOR_RE.test(color) ? color : "#3d63f0"}
          onUse={(hex) => setColor(hex.toLowerCase())}
          onClose={() => setPickerOpen(false)}
        />
      )}
      {saveModalOpen && (
        <div
          className="ink-save-modal-backdrop"
          role="presentation"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSaveModalOpen(false);
          }}
        >
          <div className="ink-save-modal" role="dialog" aria-modal="true" aria-labelledby="ink-save-modal-title">
            <div className="ink-save-modal-head">
              <h3 id="ink-save-modal-title">Save edited media</h3>
              <button type="button" className="icon-btn" aria-label="Close save options" onClick={() => setSaveModalOpen(false)}>
                <Icon name="close" size={14} />
              </button>
            </div>
            <p className="ink-save-modal-desc">
              Choose whether to keep the original card untouched or overwrite it with your edits.
            </p>
            <div className="ink-save-modal-actions">
              <button
                type="button"
                className={`btn${savePref === "copy" ? " primary" : ""}`}
                disabled={saving}
                onClick={() => void chooseSaveMode("copy")}
              >
                Save as copy
              </button>
              <button
                type="button"
                className={`btn${savePref === "overwrite" ? " primary" : ""}`}
                disabled={saving}
                onClick={() => void chooseSaveMode("overwrite")}
              >
                Overwrite original
              </button>
            </div>
            <label className="ink-save-modal-check">
              <input
                type="checkbox"
                checked={dontAskSaveMode}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setDontAskSaveMode(checked);
                  if (!checked) {
                    writeInkSaveMode("ask");
                    setSavePref("ask");
                  }
                }}
              />
              <span>Don’t show again (change anytime via the gear icon beside Save)</span>
            </label>
          </div>
        </div>
      )}
    </dialog>
  );
}

import { Icon } from "../../../components/Icon";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ContextMenu, type MenuItem } from "../../../components/ContextMenu";
import { PromptDialog } from "../../../components/PromptDialog";
import { attachmentUrl } from "../../../lib/attachments";
import { READ_ONLY } from "../../../lib/access";
import { newId } from "../../../lib/ids";
import { ipc, toAppError } from "../../../lib/ipc";
import { usePreferences } from "../../../stores/preferences";
import { useWorkspace } from "../../../stores/workspace";
import type { Attachment, CanvasData, CanvasEdge, CanvasItem, CanvasOp, CanvasReviewBundle, CanvasReviewStatus, CanvasScopeKind, CanvasThreadItem } from "../../../types";
import { importCanvasMediaUrl, parsePublicHttpUrl } from "./canvasPaste";
import { isTextBoxNote } from "./canvasVisibility";
import { getFrameMediaHashes, isFrameAutoColor } from "./autoColor";
import type { MediaAsset } from "../board/MediaLightbox";
import { mediaKindFromAsset } from "./CanvasAssetNode";
import { type CanvasTool, CIcon, CustomColor, Minimap, SelectionBar, type StartToolDrag, ToolDragProvider, type ToolDragSpec, ToolPill, ZoomPill } from "./CanvasControls";
import { computeCanvasOverlayLayout } from "./overlayLayout";
import {
  CanvasNode,
  cardKey,
  edgeStyle,
  type EdgeStyle,
  EMPTY_PINS,
  fitMediaBox,
  isCard,
  isCardHeaderTarget,
  minSizeFor,
  parseJsonObj,
} from "./CanvasNode";
import { CanvasEdgesLayer } from "./CanvasEdgesLayer";
const loadOutlinePanel = () => import("./CanvasOutlinePanel");
const loadInspector = () => import("./CanvasInspector");
const loadReviewRail = () => import("./CanvasReviewRail");
const CanvasOutlinePanel = lazy(() => loadOutlinePanel().then((m) => ({ default: m.CanvasOutlinePanel })));
const CanvasInspector = lazy(() => loadInspector().then((m) => ({ default: m.CanvasInspector })));
const CanvasStudioModals = lazy(() => import("./CanvasStudioModals").then((m) => ({ default: m.CanvasStudioModals })));
import "./canvas.css";
import {
  collectAttachedInkDeleteOps,
  collectAttachedInkDuplicateOps,
  collectAttachedInkMoveOps,
  type InkLiveDrag,
  translateInkItem,
} from "./inkAttachment";
import {
  computeEdgePortAssignments,
  type EdgePortAssignment,
  routeSmartEdge,
  type SmartEdgeResult,
} from "./smartEdge";
import { cullEdges, cullItems, lodForZoom, thumbEdgeForZoom, visibleWorldBox } from "./spatialIndex";
import { frameMembership, planAutoFit } from "./autoFit";
import { isUnmeasurablePage, measureAutoFitSizes, measureNaturalHeight } from "./autoFitMeasure";
import type { useCanvas } from "./useCanvas";
import { useViewportMotion } from "./useViewportMotion";

import { type InkDocument, INK_SWATCHES, PAPER_DIMS, type PaperSize, type PaperTemplate, type PaperTone } from "../../ink/inkEngine";
import { BRUSH_WIDTHS, BRUSH_WIDTH_META } from "./inkPrefs";

const CanvasReviewRail = lazy(() => loadReviewRail().then((m) => ({ default: m.CanvasReviewRail })));
const MediaLightbox = lazy(() => import("../board/MediaLightbox").then((m) => ({ default: m.MediaLightbox })));
const InkLayer = lazy(() => import("./InkLayer").then((m) => ({ default: m.InkLayer })));
import {
  type Align,
  alignBoxes,
  type Box,
  bounds,
  clampZoom,
  DEFAULT_VIEWPORT,
  distributeBoxes,
  fitViewport,
  type Guide,
  intersects,
  normalizeBox,
  snapMove,
  stepZoom,
  toWorld,
  type Viewport,
  zoomTo,
  zoomToBox,
} from "./viewport";

const NOTE_W = 200;
const NOTE_H = 120;
const SNAP_PX = 6;
const NOTE_COLORS = ["yellow", "blue", "green", "pink"] as const;

async function readVideoDimensions(file: File): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    let settled = false;
    const done = (res: { w: number; h: number } | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      URL.revokeObjectURL(url);
      v.removeAttribute("src");
      v.load();
      resolve(res);
    };
    const timer = window.setTimeout(() => done(null), 1500);
    v.preload = "metadata";
    v.onloadedmetadata = () => done(v.videoWidth > 0 && v.videoHeight > 0 ? { w: v.videoWidth, h: v.videoHeight } : null);
    v.onerror = () => done(null);
    v.src = url;
  });
}

const storageKey = (viewId: string) => `suivelle.canvas.${viewId}`;
function readViewport(viewId: string): Viewport | null {
  try {
    const v = JSON.parse(localStorage.getItem(storageKey(viewId)) ?? "null");
    return v && [v.x, v.y, v.k].every(Number.isFinite) ? { x: v.x, y: v.y, k: clampZoom(v.k) } : null;
  } catch {
    return null;
  }
}

const readPref = (key: string, fallback: boolean) => {
  try {
    const v = localStorage.getItem(`suivelle.canvas.${key}`);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
};
const writePref = (key: string, on: boolean) => {
  try {
    localStorage.setItem(`suivelle.canvas.${key}`, on ? "1" : "0");
  } catch {
    // a per-viewer convenience only
  }
};

type Drag =
  | { mode: "pan"; sx: number; sy: number; origin: Viewport }
  | { mode: "marquee"; start: { x: number; y: number }; base: ReadonlySet<string>; op: "replace" | "add" | "toggle" }
  | { mode: "move"; sx: number; sy: number; starts: Map<string, CanvasItem>; nodes: Map<string, HTMLElement>; before: CanvasData | null; moved: boolean; dx: number; dy: number }
  | { mode: "resize"; sx: number; sy: number; start: CanvasItem; el: HTMLElement | null; w: number; h: number; before: CanvasData | null; moved: boolean }
  | { mode: "connect"; from: string; ax: number; ay: number };

const CANVAS_OVERLAY_SELECTOR =
  '.cv-rail, .cv-outline, .cv-pill, .cv-minimap, .cv-edge-editor, .cv-search-bar, .cv-paper-picker, .cv-ink-popover, [role="dialog"], [role="menu"], [role="listbox"], .ctx-menu, .menu, .popover, .slash-menu, .mention-menu, dialog[open]';
const isInCanvasOverlay = (t: EventTarget | null) =>
  t instanceof Element && !!t.closest(CANVAS_OVERLAY_SELECTOR);
const hasOpenModalDialog = () => document.querySelector("dialog[open]") !== null;

/** What a canvas needs from the thing it is a canvas of: where its cards come from and what they show. */
export interface BoardProps {
  /** The view or board id: keys the saved viewport and the arrowhead marker. */
  scopeId: string;
  scopeKind?: CanvasScopeKind;
  canvas: ReturnType<typeof useCanvas>;
  /** False until the cards' source (records, pages) has loaded; framing and the empty hint wait for it. */
  ready: boolean;
  /** True while cards the source holds are about to be placed, so the first framing waits for them. */
  awaitingPlacement?: boolean;
  /** Live data for each card, keyed by record id or page id. A card with no entry is not drawn. */
  cards: ReadonlyMap<string, unknown>;
  renderCard: (card: unknown, item: CanvasItem, open: () => void) => React.ReactNode;
  cardLabel: (card: unknown) => string;
  openCard: (card: unknown, item: CanvasItem) => void;
  cardMenu: (card: unknown, item: CanvasItem) => MenuItem[];
  /** Whether a selected card can be taken off the canvas (a view's cards are its records, so they stay). */
  removableCards: boolean;
  notice?: string | null;
  emptyHint?: string;
  /** Extra entries for the empty-space context menu, given the world point that was clicked. */
  boardMenu?: (at: { x: number; y: number }) => MenuItem[];
  /** Extra tools in the tool pill, after Note and Image. */
  tools?: React.ReactNode;
  /** Lets the source place things where the user is looking and take drops. */
  apiRef?: React.MutableRefObject<BoardApi | null>;
  /** True when the hosting canvas page or workspace is locked/read-only. */
  readOnly?: boolean;
}

export interface BoardApi {
  /** The world point at the middle of what is on screen. */
  center: () => { x: number; y: number };
  /** The world point under a screen position, or null when it is outside the board. */
  worldAt: (clientX: number, clientY: number) => { x: number; y: number } | null;
  select: (ids: string[]) => void;
  /** The next z to put a new item on top. */
  topZ: () => number;
}

/**
 * A freeform board: cards, notes and images placed anywhere, joined by arrows.
 *
 * Moving around: scroll, pinch or the zoom buttons to zoom; drag with the Hand tool (H) or Space, or
 * Shift/Alt + scroll, to pan (Shift+1 fits everything, Shift+2 the selection). Working on it: drag the
 * background to select several items, double-click it for a note, drag from an item's edge dot to draw
 * an arrow, and Ctrl+Z undoes.
 */
export function CanvasBoard({ scopeId, scopeKind = "view", canvas, ready, awaitingPlacement, cards, renderCard, cardLabel, openCard, cardMenu, removableCards, notice, emptyHint, boardMenu, tools, apiRef, readOnly: readOnlyProp = false }: BoardProps) {
  const readOnly = READ_ONLY || readOnlyProp;
  const boardRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const pendingAssetAt = useRef<{ x: number; y: number } | null>(null);
  const suppressPaperClick = useRef<PaperTemplate | null>(null);
  const drag = useRef<Drag | null>(null);
  const inkLiveDragRef = useRef<InkLiveDrag | null>(null);
  const inkRedrawRef = useRef<((nextVp?: Viewport) => void) | null>(null);
  const setInkRedraw = useCallback((fn: ((nextVp?: Viewport) => void) | null) => {
    inkRedrawRef.current = fn;
  }, []);
  const minimapSyncRef = useRef<((nextVp: Viewport) => void) | null>(null);
  const setMinimapSync = useCallback((fn: ((nextVp: Viewport) => void) | null) => {
    minimapSyncRef.current = fn;
  }, []);
  const toolDragCleanup = useRef<(() => void) | null>(null);
  const edgeEditorRef = useRef<HTMLDivElement>(null);
  const edgeAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const stored = useRef(readViewport(scopeId));
  const movingTimer = useRef(0);
  const applyCameraDom = useCallback((v: Viewport) => {
    const world = worldRef.current;
    const board = boardRef.current;
    if (world) world.style.transform = `translate3d(${v.x}px, ${v.y}px, 0) scale(${v.k})`;
    if (edgeEditorRef.current && edgeAnchorRef.current) {
      const a = edgeAnchorRef.current;
      edgeEditorRef.current.style.transform = `translate3d(${Math.round(a.x * v.k + v.x)}px, ${Math.round(a.y * v.k + v.y)}px, 0) translate(-50%, 8px)`;
    }
    inkRedrawRef.current?.(v);
    minimapSyncRef.current?.(v);
    if (board) {
      let gs = 24 * v.k;
      while (gs > 0 && gs < 8) gs *= 2;
      board.style.setProperty("--cv-zoom", String(v.k));
      board.style.backgroundPosition = `${v.x}px ${v.y}px`;
      board.style.backgroundSize = `${gs}px ${gs}px`;
      board.classList.add("cv-moving");
      window.clearTimeout(movingTimer.current);
      movingTimer.current = window.setTimeout(() => boardRef.current?.classList.remove("cv-moving"), 140);
    }
  }, []);
  const { vp, vpRef, jump, animateTo, zoomBy, cancel } = useViewportMotion(stored.current ?? DEFAULT_VIEWPORT, applyCameraDom);
  useEffect(() => () => window.clearTimeout(movingTimer.current), []);
  const framed = useRef(scopeKind === "board" ? false : !!stored.current);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const [tool, setTool] = useState<CanvasTool>("select");
  const [spaceDown, setSpaceDown] = useState(false);
  const [panning, setPanning] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const [edgeSel, setEdgeSel] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const moveRafRef = useRef(0);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [ghost, setGhost] = useState<{ from: string; ax: number; ay: number; x: number; y: number } | null>(null);
  const [connectTarget, setConnectTarget] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<Box | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [snapping, setSnapping] = useState(() => readPref("snap", true));
  const [minimap, setMinimap] = useState(() => readPref("minimap", false));
  const [railOpen, setRailOpen] = useState(() => readPref("review", false) && !readPref("inspector", false));
  const [reviewBundle, setReviewBundle] = useState<CanvasReviewBundle | null>(null);
  const [pinPrompt, setPinPrompt] = useState<{ itemId: string; ax: number; ay: number } | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [annotateTarget, setAnnotateTarget] = useState<CanvasItem | null>(null);
  const [paperTarget, setPaperTarget] = useState<{ item: CanvasItem; doc: InkDocument | null } | null>(null);
  const studioOpen = Boolean(paperTarget || annotateTarget || lightboxIndex !== null);
  const [paperPicker, setPaperPicker] = useState(false);
  const [toolDrag, setToolDrag] = useState<{ spec: ToolDragSpec; clientX: number; clientY: number; world: { x: number; y: number } | null } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchIdx, setSearchIdx] = useState(0);
  const [outlineOpen, setOutlineOpen] = useState(() => readPref("outline", false));
  const [inspectorOpen, setInspectorOpen] = useState(() => readPref("inspector", false));
  useEffect(() => {
    writePref("outline", outlineOpen);
  }, [outlineOpen]);
  useEffect(() => {
    writePref("inspector", inspectorOpen);
  }, [inspectorOpen]);
  useEffect(() => {
    writePref("review", railOpen);
  }, [railOpen]);
  const [outlineHoverId, setOutlineHoverId] = useState<string | null>(null);
  const [boardHeaderEl, setBoardHeaderEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const header = boardRef.current?.closest(".board-page")?.querySelector<HTMLElement>(":scope > .board-header") ?? null;
    setBoardHeaderEl(header);
  }, []);
  // Preload rail chunks during idle time so opening Outline, Inspect, or Review is instant.
  useEffect(() => {
    const warm = () => {
      void loadOutlinePanel();
      void loadInspector();
      void loadReviewRail();
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 1200 });
      return () => window.cancelIdleCallback(id);
    }
    const t = window.setTimeout(warm, 150);
    return () => window.clearTimeout(t);
  }, []);
  const doubleClickNote = usePreferences((s) => s.canvasDoubleClickNote);
  const [lastSeen] = useState<string>(() => {
    try {
      return localStorage.getItem(`suivelle.canvas.seen.${scopeId}`) ?? "";
    } catch {
      return "";
    }
  });
  const setError = useWorkspace((s) => s.setError);

  useEffect(() => {
    const view = boardRef.current;
    if (!view) return;
    const host = view.closest<HTMLElement>(".page-panes");
    let raf = 0;

    const sync = () => {
      raf = 0;
      const zoomEl = view.querySelector<HTMLElement>(".cv-zoom-pill");
      const toolsEl = view.querySelector<HTMLElement>(".cv-tools");
      const subbarEl = view.querySelector<HTMLElement>(".cv-ink-bar, .cv-paper-picker");
      const minimapEl = view.querySelector<HTMLElement>(".cv-minimap");
      const fabEl = host?.querySelector<HTMLElement>(".editor-canvas-fab") ?? null;

      const minimapVisible = !!minimapEl && getComputedStyle(minimapEl).display !== "none";
      const minimapRect = minimapVisible ? minimapEl.getBoundingClientRect() : null;
      const layout = computeCanvasOverlayLayout({
        viewW: view.clientWidth || window.innerWidth,
        zoomW: zoomEl?.offsetWidth ?? 0,
        zoomH: zoomEl?.offsetHeight ?? 0,
        toolsW: toolsEl?.offsetWidth ?? 0,
        toolsH: toolsEl?.offsetHeight ?? 0,
        subbarW: subbarEl ? Math.max(subbarEl.scrollWidth, subbarEl.offsetWidth) : 0,
        subbarH: subbarEl?.offsetHeight ?? 0,
        minimapW: minimapRect ? Math.round(minimapRect.width) : 0,
        minimapH: minimapRect ? Math.round(minimapRect.height) : 0,
        fabW: fabEl?.offsetWidth ?? 0,
        fabH: fabEl?.offsetHeight ?? 0,
      });

      view.style.setProperty("--cv-tools-left", "50%");
      view.style.setProperty("--cv-tools-tx", "-50%");
      view.style.setProperty("--cv-tools-align", "center");
      view.style.setProperty("--cv-tools-bottom", `${layout.toolsBottom}px`);
      view.style.setProperty("--cv-subbar-bottom", `${layout.subbarBottom}px`);
      view.style.setProperty("--cv-subbar-max-w", `${layout.subbarMaxW}px`);
      view.style.setProperty("--cv-minimap-bottom", `${layout.minimapBottom}px`);
      if (host) {
        host.style.setProperty("--cv-fab-left", "14px");
        host.style.setProperty("--cv-fab-bottom", `${layout.fabBottom}px`);
      }
    };

    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(sync);
    };

    sync();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    ro?.observe(view);
    for (const sel of [".cv-tools", ".cv-zoom-pill", ".cv-minimap", ".cv-ink-bar", ".cv-paper-picker"]) {
      const node = view.querySelector(sel);
      if (node) ro?.observe(node);
    }
    const fab = host?.querySelector(".editor-canvas-fab");
    if (fab) ro?.observe(fab);
    window.addEventListener("resize", schedule);

    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener("resize", schedule);
      if (host) {
        host.style.removeProperty("--cv-fab-left");
        host.style.removeProperty("--cv-fab-bottom");
      }
    };
  }, [minimap, tool, paperPicker]);

  const loadReview = useCallback(async () => {
    try {
      const b = await ipc.canvasReviewGet(scopeKind, scopeId);
      setReviewBundle(b);
    } catch {
      // ignore if view/board is still initializing
    }
  }, [scopeKind, scopeId]);

  useEffect(() => {
    void loadReview();
    const onChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<{ boardIds?: string[]; viewIds?: string[] }>).detail;
      const list = scopeKind === "board" ? detail?.boardIds : detail?.viewIds;
      if (list?.includes(scopeId)) void loadReview();
    };
    window.addEventListener("suivelle:canvas-changed", onChanged);
    return () => {
      window.removeEventListener("suivelle:canvas-changed", onChanged);
      try {
        localStorage.setItem(`suivelle.canvas.seen.${scopeId}`, new Date().toISOString());
      } catch {
        // ignore
      }
    };
  }, [loadReview, scopeKind, scopeId]);

  const items = useMemo(() => (canvas.data?.items ?? []).filter((i) => !i.archivedAt && (!isCard(i) || cards.has(cardKey(i) ?? ""))), [canvas.data, cards]);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const edges = useMemo(() => (canvas.data?.edges ?? []).filter((e) => itemById.has(e.fromItem) && itemById.has(e.toItem)), [canvas.data, itemById]);
  const zoomPlaceholders = usePreferences((s) => s.canvasZoomPlaceholders);
  const lod = zoomPlaceholders ? lodForZoom(vp.k) : "full";
  const thumbEdge = thumbEdgeForZoom(vp.k);
  const viewBox = useMemo(() => (size.w > 0 ? visibleWorldBox(vp, size, 400) : null), [vp, size]);
  const visibleItems = useMemo(() => {
    if (!viewBox) return items;
    const pinned = new Set(selected);
    if (editing) pinned.add(editing);
    if (ghost?.from) pinned.add(ghost.from);
    if (connectTarget) pinned.add(connectTarget);
    return cullItems(items, viewBox, pinned);
  }, [items, viewBox, selected, editing, ghost?.from, connectTarget]);
  const visibleEdges = useMemo(() => {
    if (!viewBox) return edges;
    const visibleIds = new Set(visibleItems.map((i) => i.id));
    return cullEdges(edges, itemById, visibleIds, viewBox, edgeSel);
  }, [edges, itemById, visibleItems, viewBox, edgeSel]);
  const portAssignments = useMemo(() => {
    const baseObstacles = items.filter((i) => i.kind !== "ink" && i.kind !== "frame" && !i.archivedAt);
    return computeEdgePortAssignments(edges, (id) => itemById.get(id), baseObstacles);
  }, [edges, items, itemById]);
  const routedEdges = useMemo(() => {
    const out = new Map<string, SmartEdgeResult>();
    const baseObstacles = items.filter((i) => i.kind !== "ink" && i.kind !== "frame" && !i.archivedAt);
    for (const x of edges) {
      const from = itemById.get(x.fromItem);
      const to = itemById.get(x.toItem);
      if (!from || !to) continue;
      const obstacles = baseObstacles.filter((o) => o.id !== x.fromItem && o.id !== x.toItem);
      const ports: EdgePortAssignment | undefined = portAssignments.get(x.id);
      out.set(
        x.id,
        routeSmartEdge(from, to, edgeStyle(x).routing, obstacles, {
          selfLoop: x.fromItem === x.toItem,
          sideA: ports?.sideA,
          sideB: ports?.sideB,
          offsetA: ports?.offsetA,
          offsetB: ports?.offsetB,
          label: x.label,
        }),
      );
    }
    return out;
  }, [edges, items, itemById, portAssignments]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const selItems = useMemo(() => items.filter((i) => selected.has(i.id)), [items, selected]);
  const handMode = tool === "hand" || spaceDown;
  const cardOf = (i: CanvasItem) => cards.get(cardKey(i) ?? "");

  // ---- viewport ----

  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Remember where the board was left.
  useEffect(() => {
    if (!framed.current) return;
    const id = window.setTimeout(() => {
      try {
        localStorage.setItem(storageKey(scopeId), JSON.stringify(vp));
      } catch {
        // a per-viewer convenience only
      }
    }, 300);
    return () => window.clearTimeout(id);
  }, [vp, scopeId]);

  const dims = () => ({ w: boardRef.current?.clientWidth ?? 0, h: boardRef.current?.clientHeight ?? 0 });
  const fitAll = useCallback(
    (instant = false) => {
      const w = boardRef.current?.clientWidth ?? 0;
      const h = boardRef.current?.clientHeight ?? 0;
      if (!w) return;
      const target = fitViewport(bounds(itemsRef.current), w, h);
      if (instant) jump(target);
      else animateTo(target);
    },
    [jump, animateTo],
  );
  const fitSelection = () => {
    const { w, h } = dims();
    const b = bounds(selItems);
    if (b && w) animateTo(zoomToBox(b, w, h));
  };
  const fitItem = useCallback(
    (item: CanvasItem) => {
      const { w, h } = dims();
      if (w > 0 && h > 0) animateTo(zoomToBox(item, w, h));
    },
    [animateTo],
  );
  const zoomStep = (dir: 1 | -1) => {
    const { w, h } = dims();
    animateTo(zoomTo(vpRef.current, w / 2, h / 2, stepZoom(vpRef.current.k, dir)), 180);
  };
  const zoomPreset = (k: number) => {
    const { w, h } = dims();
    animateTo(zoomTo(vpRef.current, w / 2, h / 2, k));
  };

  useEffect(() => {
    if (framed.current || !canvas.data || !ready || !boardRef.current?.clientWidth) return;
    // Wait for cards that are about to be placed before framing what is there.
    if (!items.length && awaitingPlacement) return;
    framed.current = true;
    if (scopeKind === "board") {
      const id = requestAnimationFrame(() => fitAll());
      return () => cancelAnimationFrame(id);
    }
    fitAll(true);
  }, [canvas.data, ready, awaitingPlacement, items.length, size.w, scopeKind, fitAll]);

  // The wheel zooms at the pointer, easing to the new zoom (a pinch arrives the same way, as Ctrl + wheel).
  // Shift + wheel pans sideways and Alt + wheel pans up and down; dragging with Space or the Hand tool pans freely.
  useEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.defaultPrevented) return;
      if (hasOpenModalDialog() || isInCanvasOverlay(e.target)) return;
      const pageBody = (e.target as Element | null)?.closest("[data-canvas-editor]");
      if (!e.ctrlKey && !e.metaKey && pageBody?.closest(".canvas-view") === el) return;
      e.preventDefault();
      setMenu(null);
      const rect = el.getBoundingClientRect();
      const lines = e.deltaMode === 1 ? 33 : 1;
      if (e.shiftKey || e.altKey) {
        cancel();
        const v = vpRef.current;
        // Some systems turn Shift + wheel into a horizontal delta already.
        const d = (e.deltaX || e.deltaY) * lines;
        jump(e.shiftKey ? { ...v, x: v.x - d } : { ...v, y: v.y - d });
        return;
      }
      // A pinch or a trackpad scroll sends many small deltas, a mouse wheel notch one large one: scale each to a similar feel.
      const dy = Math.max(-240, Math.min(240, e.deltaY * lines));
      zoomBy(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-dy * (Math.abs(dy) >= 50 ? 0.0018 : 0.009)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomBy, jump, cancel, vpRef]);

  const worldAt = (clientX: number, clientY: number) => {
    const el = boardRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    return toWorld(vpRef.current, clientX - rect.left, clientY - rect.top);
  };
  const viewCenter = () => {
    const { w, h } = dims();
    return toWorld(vpRef.current, w / 2, h / 2);
  };

  // ---- editing actions (each is one undo step) ----

  const topZ = () => itemsRef.current.reduce((m, i) => Math.max(m, i.z), 0) + 1;

  useEffect(() => {
    if (!apiRef) return;
    apiRef.current = {
      center: viewCenter,
      worldAt: (x, y) => {
        const r = boardRef.current?.getBoundingClientRect();
        return r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom ? worldAt(x, y) : null;
      },
      select: (ids) => {
        setEdgeSel(null);
        setSelected(new Set(ids));
      },
      topZ,
    };
    return () => {
      apiRef.current = null;
    };
  });

  const addNote = (at?: { x: number; y: number }) => {
    if (readOnly) return;
    const c = at ?? viewCenter();
    const item: CanvasItem = { id: newId(), kind: "note", recordId: null, text: "", attachmentHash: null, x: Math.round(c.x - NOTE_W / 2), y: Math.round(c.y - NOTE_H / 2), w: NOTE_W, h: NOTE_H, z: topZ(), color: "yellow" };
    canvas.commit([{ op: "upsert_item", item }]);
    setTool("select");
    setSelected(new Set([item.id]));
    setEditing(item.id);
  };

  const addText = (at?: { x: number; y: number }) => {
    if (readOnly) return;
    const c = at ?? viewCenter();
    const w = 220;
    const h = 64;
    const item: CanvasItem = {
      id: newId(),
      kind: "note",
      recordId: null,
      text: "",
      attachmentHash: null,
      metaJson: JSON.stringify({ variant: "text" }),
      x: Math.round(c.x - w / 2),
      y: Math.round(c.y - h / 2),
      w,
      h,
      z: topZ(),
      color: null,
    };
    canvas.commit([{ op: "upsert_item", item }]);
    setTool("select");
    setSelected(new Set([item.id]));
    setEditing(item.id);
  };

  const placeAttachment = (
    att: Attachment,
    opts: { isImg: boolean; isVideo: boolean; isAudio: boolean; w?: number; h?: number; at?: { x: number; y: number } },
  ) => {
    const w = opts.w ?? (opts.isImg ? 320 : opts.isVideo ? 504 : opts.isAudio ? 320 : 280);
    const h = opts.h ?? (opts.isImg ? 240 : opts.isVideo ? 316 : opts.isAudio ? 112 : 140);
    const c = opts.at ?? viewCenter();
    const item: CanvasItem = {
      id: newId(),
      kind: opts.isImg ? "image" : "asset",
      recordId: null,
      text: opts.isImg ? "" : att.originalName,
      attachmentHash: att.hash,
      metaJson: JSON.stringify({ name: att.originalName, mime: att.mimeType, size: att.size }),
      x: Math.round(c.x - w / 2),
      y: Math.round(c.y - h / 2),
      w,
      h,
      z: topZ(),
      color: null,
    };
    canvas.commit([{ op: "upsert_item", item }]);
    setSelected(new Set([item.id]));
  };

  const addAsset = async (file: File, at?: { x: number; y: number }) => {
    const ws = useWorkspace.getState().workspace;
    if (readOnly || !ws) return;
    try {
      const att = await ipc.attachmentImportBytes(ws.id, file.name || "Asset", await file.arrayBuffer());
      const mime = (file.type || att.mimeType || "").toLowerCase();
      const ext = (file.name || "").split(".").pop()?.toLowerCase() ?? "";
      const isImg = mime.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"].includes(ext);
      const isVideo = mime.startsWith("video/") || ["mp4", "webm", "mov", "mkv", "m4v", "avi"].includes(ext);
      const isAudio = mime.startsWith("audio/") || ["mp3", "wav", "ogg", "m4a", "flac"].includes(ext);
      let w: number | undefined;
      let h: number | undefined;
      if (isImg) {
        try {
          const bmp = await createImageBitmap(file);
          const natW = bmp.width;
          const natH = bmp.height;
          bmp.close();
          if (natW > 0 && natH > 0) {
            const fitted = fitMediaBox(natW, natH, 180, 140, 440, 560);
            w = fitted.w;
            h = fitted.h;
          }
        } catch {
          // fallback 4:3
        }
      } else if (isVideo) {
        const dims = await readVideoDimensions(file);
        if (dims) {
          const fitted = fitMediaBox(dims.w, dims.h, 220, 180, 520, 540);
          w = fitted.w + 24;
          h = fitted.h + 46;
        }
      }
      placeAttachment(att, { isImg, isVideo, isAudio, w, h, at });
    } catch (e) {
      setError(toAppError(e).message);
    }
  };

  const addMediaFromUrl = async (rawUrl: string, at?: { x: number; y: number }) => {
    const ws = useWorkspace.getState().workspace;
    if (readOnly || !ws) return;
    try {
      const att = await importCanvasMediaUrl(ws.id, rawUrl);
      if (!att) return;
      const mime = att.mimeType.toLowerCase();
      const isImg = mime.startsWith("image/");
      const isVideo = mime.startsWith("video/");
      const isAudio = mime.startsWith("audio/");
      let w: number | undefined;
      let h: number | undefined;
      if (isImg) {
        const dims = await new Promise<{ w: number; h: number } | null>((resolve) => {
          const img = new Image();
          img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? { w: img.naturalWidth, h: img.naturalHeight } : null);
          img.onerror = () => resolve(null);
          img.src = attachmentUrl(att.hash);
        });
        if (dims) {
          const fitted = fitMediaBox(dims.w, dims.h, 180, 140, 440, 560);
          w = fitted.w;
          h = fitted.h;
        }
      }
      placeAttachment(att, { isImg, isVideo, isAudio, w, h, at });
    } catch (e) {
      setError(toAppError(e).message);
    }
  };
const PAPER_CHROME_X = 2;
const PAPER_CHROME_Y = 34;

function paperDimsFromMeta(metaJson?: string): [number, number] {
  try {
    const m = JSON.parse(metaJson || "{}") as { pageSize?: PaperSize };
    if (m.pageSize && m.pageSize in PAPER_DIMS) return PAPER_DIMS[m.pageSize];
  } catch {
    // default to A4
  }
  return PAPER_DIMS.a4;
}

  const addPaper = (template: PaperTemplate = "dot", pageSize: PaperSize = "a4", tone: PaperTone = "auto", at?: { x: number; y: number }) => {
    if (readOnly) return;
    const c = at ?? viewCenter();
    const [pw, ph] = PAPER_DIMS[pageSize];
    const w = pageSize === "slide" ? 420 : pageSize === "card" ? 320 : pageSize === "square" ? 300 : 280;
    const h = Math.round((w - PAPER_CHROME_X) * (ph / pw)) + PAPER_CHROME_Y;
    const item: CanvasItem = {
      id: newId(),
      kind: "paper",
      recordId: null,
      text: "Paper sheet",
      attachmentHash: null,
      metaJson: JSON.stringify({ template, pageSize, tone, pageCount: 1 }),
      x: Math.round(c.x - w / 2),
      y: Math.round(c.y - h / 2),
      w,
      h,
      z: topZ(),
      color: null,
    };
    canvas.commit([{ op: "upsert_item", item }]);
    setPaperPicker(false);
    setSelected(new Set([item.id]));
  };

  const addFrame = (at?: { x: number; y: number }) => {
    if (readOnly) return;
    const c = at ?? viewCenter();
    const item: CanvasItem = {
      id: newId(),
      kind: "frame",
      recordId: null,
      text: "Frame",
      attachmentHash: null,
      x: Math.round(c.x - 320),
      y: Math.round(c.y - 220),
      w: 640,
      h: 440,
      z: 0,
      color: null,
    };
    canvas.commit([{ op: "upsert_item", item }]);
    setTool("select");
    setSelected(new Set([item.id]));
  };

  const deletable = selItems.filter((i) => !i.locked && (removableCards || !isCard(i)));
  const removeSelection = (explicitItems?: CanvasItem[]) => {
    if (readOnly) return;
    if (!explicitItems && edgeSel) {
      canvas.commit([{ op: "delete_edge", id: edgeSel }]);
      setEdgeSel(null);
      return;
    }
    const targets = (explicitItems ?? selItems).filter((i) => !i.locked && (removableCards || !isCard(i)));
    if (!targets.length) return;
    const deletedIds = new Set(targets.map((i) => i.id));
    const inkDeletes = collectAttachedInkDeleteOps(deletedIds, itemsRef.current);
    // A view's record cards stay: the record is still in the view. Delete the record itself to take its card away.
    canvas.commit([...targets.map((i) => ({ op: "delete_item", id: i.id }) as CanvasOp), ...inkDeletes]);
    setSelected((prev) => new Set([...prev].filter((id) => !deletedIds.has(id))));
  };

  const duplicateSelection = (explicit?: CanvasItem[]) => {
    const rawTargets = explicit ?? selItems;
    const targets = rawTargets.filter((i) => !i.locked && (removableCards || !isCard(i)));
    if (readOnly || !targets.length) return;
    const ids = new Map(targets.map((i) => [i.id, newId()]));
    let z = topZ();
    const copies = targets.map((i): CanvasOp => ({ op: "upsert_item", item: { ...i, id: ids.get(i.id)!, x: i.x + 24, y: i.y + 24, z: z++ } }));
    const inkCopies = collectAttachedInkDuplicateOps(ids, itemsRef.current, z);
    const arrows = edges.filter((e) => ids.has(e.fromItem) && ids.has(e.toItem)).map((e): CanvasOp => ({ op: "upsert_edge", edge: { ...e, id: newId(), fromItem: ids.get(e.fromItem)!, toItem: ids.get(e.toItem)! } }));
    canvas.commit([...copies, ...inkCopies, ...arrows]);
    setSelected(new Set(ids.values()));
  };

  const moveTo = (pos: Map<string, { x: number; y: number }>) => {
    const deltas = new Map<string, { dx: number; dy: number }>();
    const ops = selItems
      .filter((i) => pos.has(i.id) && (Math.round(pos.get(i.id)!.x) !== i.x || Math.round(pos.get(i.id)!.y) !== i.y))
      .map((i): CanvasOp => {
        const nx = Math.round(pos.get(i.id)!.x);
        const ny = Math.round(pos.get(i.id)!.y);
        deltas.set(i.id, { dx: nx - i.x, dy: ny - i.y });
        return { op: "upsert_item", item: { ...i, x: nx, y: ny } };
      });
    const inkOps = collectAttachedInkMoveOps(deltas, itemsRef.current);
    if (ops.length || inkOps.length) canvas.commit([...ops, ...inkOps]);
  };
  const align = (how: Align) => !readOnly && moveTo(alignBoxes(selItems, how));
  const distribute = (axis: "x" | "y") => !readOnly && moveTo(distributeBoxes(selItems, axis));

  /**
   * Smart auto-fit: sizes the selected cards (or every card on screen) to their content, picking a better width
   * for cramped notes, questions, pages, and records and matching images to their picture, tidies frames around
   * their children, and smartly arranges cards (grouping connected items together) with zero overlaps. One undo step.
   */
  const autoFitCards = (explicit?: CanvasItem[]) => {
    if (readOnly) return;
    const world = worldRef.current;
    if (!world) return;
    const all = itemsRef.current;
    const picked = explicit ?? (selItems.length >= 2 ? selItems : null);
    let scope = all;
    if (picked) {
      // A selected frame brings its children along.
      const ids = new Set(picked.map((i) => i.id));
      const membership = frameMembership(all);
      scope = all.filter((i) => ids.has(i.id) || ids.has(membership.get(i.id) ?? ""));
    }
    const arrange = !picked || picked.length >= 2;
    const { sizes, skipped } = measureAutoFitSizes(world, scope, editing);
    const plan = planAutoFit(all, sizes, { arrange, edges });
    const notify = useWorkspace.getState().notify;
    const moreHint = skipped ? ` · zoom in to fit ${skipped} more` : "";
    if (!plan.boxes.size) {
      notify(`Cards already fit${moreHint}`);
      return;
    }
    const membership = frameMembership(all);
    const byId = new Map(all.map((i) => [i.id, i]));
    const deltas = new Map<string, { dx: number; dy: number }>();
    const ops: CanvasOp[] = [];
    for (const [id, b] of plan.boxes) {
      const prev = byId.get(id);
      if (!prev) continue;
      if (b.x !== prev.x || b.y !== prev.y) deltas.set(id, { dx: b.x - prev.x, dy: b.y - prev.y });
      const parentId = prev.kind === "frame" ? (prev.parentId ?? null) : (membership.get(id) ?? null);
      ops.push({ op: "upsert_item", item: { ...prev, ...b, parentId } });
    }
    const inkOps = collectAttachedInkMoveOps(deltas, all);
    canvas.commit([...ops, ...inkOps]);
    const resized = [...plan.resized].filter((id) => byId.get(id)?.kind !== "frame").length;
    const framed = [...plan.resized].length - resized;
    const movedOnly = [...plan.moved].filter((id) => !plan.resized.has(id)).length;
    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
    const parts = [
      resized && `resized ${plural(resized, "card")}`,
      movedOnly && (arrange ? `arranged ${movedOnly}` : `moved ${movedOnly} to make room`),
      framed && `refit ${plural(framed, "frame")}`,
    ].filter(Boolean) as string[];
    const summary = parts.join(", ").replace(/^./, (c) => c.toUpperCase());
    notify(`${summary}${moreHint} · Ctrl+Z to undo`);
  };

  /** Moves the selection one overlapping item up or down, or all the way with "front" / "back". */
  const restack = (dir: "front" | "back" | "forward" | "backward", explicit?: CanvasItem[]) => {
    const targets = explicit ?? selItems;
    if (readOnly || !targets.length) return;
    const ids = new Set(targets.map((i) => i.id));
    const allIds = new Set(itemsRef.current.map((i) => i.id));
    const attachedInk = new Map<string, CanvasItem[]>();
    const order: CanvasItem[] = [];
    for (const item of [...itemsRef.current].sort((a, b) => a.z - b.z)) {
      if (item.kind === "ink" && item.parentId && allIds.has(item.parentId)) {
        const list = attachedInk.get(item.parentId) ?? [];
        list.push(item);
        attachedInk.set(item.parentId, list);
      } else {
        order.push(item);
      }
    }
    if (dir === "front" || dir === "back") {
      const picked = order.filter((i) => ids.has(i.id));
      const rest = order.filter((i) => !ids.has(i.id));
      order.splice(0, order.length, ...(dir === "front" ? [...rest, ...picked] : [...picked, ...rest]));
    } else {
      const up = dir === "forward";
      const at = (i: number) => (up ? order.length - 1 - i : i);
      for (let n = 0; n < order.length; n++) {
        const i = at(n);
        const item = order[i];
        if (!ids.has(item.id)) continue;
        for (let j = i + (up ? 1 : -1); j >= 0 && j < order.length; j += up ? 1 : -1) {
          if (ids.has(order[j].id) || !intersects(item, order[j])) continue;
          order.splice(i, 1);
          order.splice(j, 0, item);
          break;
        }
      }
    }
    const finalOrder: CanvasItem[] = [];
    for (const item of order) {
      finalOrder.push(item);
      const children = attachedInk.get(item.id);
      if (children) finalOrder.push(...children);
    }
    const ops: CanvasOp[] = [];
    finalOrder.forEach((item, z) => {
      if (item.z !== z) ops.push({ op: "upsert_item", item: { ...item, z } });
    });
    if (ops.length) canvas.commit(ops);
  };

  const setColor = (color: string) => {
    if (readOnly) return;
    const notes = selItems.filter((i) => i.kind === "note");
    if (notes.length > 0 && notes.length === selItems.length) {
      canvas.commit(notes.map((i): CanvasOp => ({ op: "upsert_item", item: { ...i, color } })));
    }
  };

  const nudge = (dx: number, dy: number) => {
    if (readOnly) return;
    const movable = selItems.filter((i) => !i.locked);
    if (!movable.length) return;
    const deltas = new Map<string, { dx: number; dy: number }>();
    const ops = movable.map((i): CanvasOp => {
      deltas.set(i.id, { dx, dy });
      return { op: "upsert_item", item: { ...i, x: i.x + dx, y: i.y + dy } };
    });
    const inkOps = collectAttachedInkMoveOps(deltas, itemsRef.current);
    canvas.commit([...ops, ...inkOps]);
  };

  const selectAll = () => {
    setEdgeSel(null);
    setSelected(new Set(items.map((i) => i.id)));
  };

  const toggleLock = (explicit?: CanvasItem[]) => {
    const targets = explicit ?? selItems;
    if (readOnly || !targets.length) return;
    const allLocked = targets.every((i) => i.locked);
    canvas.commit(targets.map((i): CanvasOp => ({ op: "upsert_item", item: { ...i, locked: !allLocked } })));
  };

  const fittableKinds = new Set(["page", "record", "note", "question", "frame", "link"]);
  const fitToContent = (explicit?: CanvasItem[]) => {
    if (readOnly) return;
    const root = boardRef.current;
    if (!root) return;
    const targets = (explicit ?? selItems).filter((i) => !i.locked && fittableKinds.has(i.kind));
    if (!targets.length) return;
    const clampSize = (v: number, min: number) => Math.max(min, Math.min(4000, Math.ceil(v)));
    const ops: CanvasOp[] = [];
    for (const item of targets) {
      if (item.kind === "frame") {
        const children = itemsRef.current.filter((c) => c.parentId === item.id && c.kind !== "ink" && !c.archivedAt);
        if (!children.length) continue;
        const padX = 28;
        const padTop = 52;
        const padBottom = 28;
        const minX = Math.min(...children.map((c) => c.x));
        const minY = Math.min(...children.map((c) => c.y));
        const maxX = Math.max(...children.map((c) => c.x + c.w));
        const maxY = Math.max(...children.map((c) => c.y + c.h));
        const nextX = Math.round(minX - padX);
        const nextY = Math.round(minY - padTop);
        const nextW = clampSize(maxX - minX + padX * 2, 160);
        const nextH = clampSize(maxY - minY + padTop + padBottom, 120);
        if (nextX !== item.x || nextY !== item.y || nextW !== item.w || nextH !== item.h) {
          ops.push({ op: "upsert_item", item: { ...item, x: nextX, y: nextY, w: nextW, h: nextH } });
        }
        continue;
      }
      const el = root.querySelector<HTMLElement>(`.cv-item[data-item-id="${CSS.escape(item.id)}"]`);
      if (!el || isUnmeasurablePage(el, item)) continue;
      const measured = measureNaturalHeight(el, item);
      const nextH = clampSize(measured, item.kind === "note" ? 60 : item.kind === "link" ? 80 : 120);
      if (Math.abs(nextH - item.h) >= 2) {
        ops.push({ op: "upsert_item", item: { ...item, h: nextH } });
      }
    }
    if (ops.length) canvas.commit(ops);
  };

  const toggleGroup = (ungroup = false) => {
    if (readOnly || selItems.length < (ungroup ? 1 : 2)) return;
    const gid = ungroup ? undefined : newId();
    canvas.commit(
      selItems.map((i): CanvasOp => {
        const meta = parseJsonObj(i.metaJson);
        if (gid) meta.groupId = gid;
        else delete meta.groupId;
        return { op: "upsert_item", item: { ...i, metaJson: JSON.stringify(meta) } };
      }),
    );
  };

  const applyStarterTemplate = (tpl: "review" | "critique" | "brainstorm" | "study") => {
    if (readOnly) return;
    const mk = (kind: CanvasItem["kind"], text: string, x: number, y: number, w: number, h: number, color: string | null = null, extra: Partial<CanvasItem> = {}): CanvasItem => ({
      id: newId(),
      kind,
      recordId: null,
      text,
      attachmentHash: null,
      x,
      y,
      w,
      h,
      z: kind === "frame" ? 0 : 2,
      color,
      ...extra,
    });
    const ops: CanvasOp[] = [];
    if (tpl === "review") {
      const f1 = mk("frame", "Agent deliverables", 0, 0, 560, 380);
      const n1 = mk("note", "## Summary\nDrop assets, mockups, or notes here for review.", 24, 52, 240, 140, "blue", { parentId: f1.id });
      const q1 = mk("question", "Which direction should we take?", 290, 52, 246, 170, null, {
        parentId: f1.id,
        metaJson: JSON.stringify({ options: ["Option A", "Option B"], multiSelect: false, blocking: false, status: "open" }),
      });
      ops.push({ op: "upsert_item", item: f1 }, { op: "upsert_item", item: n1 }, { op: "upsert_item", item: q1 });
    } else if (tpl === "critique") {
      const f1 = mk("frame", "Option A", 0, 0, 420, 360);
      const f2 = mk("frame", "Option B", 460, 0, 420, 360);
      const n1 = mk("note", "Drop screenshot or paper here", 24, 52, 220, 120, "yellow", { parentId: f1.id });
      const n2 = mk("note", "Drop screenshot or paper here", 484, 52, 220, 120, "green", { parentId: f2.id });
      ops.push({ op: "upsert_item", item: f1 }, { op: "upsert_item", item: f2 }, { op: "upsert_item", item: n1 }, { op: "upsert_item", item: n2 });
    } else if (tpl === "brainstorm") {
      ops.push(
        { op: "upsert_item", item: mk("note", "Core problem", 0, 0, 220, 120, "pink") },
        { op: "upsert_item", item: mk("note", "Idea 1", 280, -80, 200, 110, "yellow") },
        { op: "upsert_item", item: mk("note", "Idea 2", 280, 70, 200, 110, "blue") },
      );
    } else {
      ops.push(
        { op: "upsert_item", item: mk("paper", "Study notes", 0, 0, 320, 420, null, { metaJson: JSON.stringify({ template: "cornell", pageSize: "a4", tone: "auto", pageCount: 1 }) }) },
        { op: "upsert_item", item: mk("note", "## Key Takeaways\n- ", 360, 0, 240, 180, "yellow") },
      );
    }
    canvas.commit(ops);
    window.setTimeout(() => fitAll(), 40);
  };

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return items.filter((i) => {
      const label = isCard(i) ? (cardOf(i) ? cardLabel(cardOf(i)) : "") : "";
      const meta = parseJsonObj(i.metaJson);
      const transcript = typeof meta.transcript === "string" ? meta.transcript : "";
      return `${i.text} ${label} ${transcript}`.toLowerCase().includes(q);
    });
  }, [items, searchQuery, cards, cardLabel]);

  // ---- pointer ----

  const startPan = (e: React.PointerEvent) => {
    boardRef.current?.setPointerCapture(e.pointerId);
    cancel();
    drag.current = { mode: "pan", sx: e.clientX, sy: e.clientY, origin: vpRef.current };
    setPanning(true);
  };

  const onDrillSelect = useCallback((item: CanvasItem) => {
    const cur = selectedRef.current;
    const gid = parseJsonObj(item.metaJson).groupId;
    if (typeof gid === "string" && (cur.size > 1 || !cur.has(item.id))) {
      setEdgeSel(null);
      setSelected(new Set([item.id]));
      return true;
    }
    return false;
  }, []);

  const onNodeDown = useCallback(
    (e: React.PointerEvent, item: CanvasItem, handle: "body" | "resize" | "connect") => {
      if (e.button !== 0) return;
      // Hand tool or Space: the whole board is a pan surface, items included.
      if (handMode) return;
      const target = e.target as HTMLElement;
      if (handle === "body" && item.kind === "page" && target.closest("[data-canvas-editor]")) { e.stopPropagation(); return; }
      if (handle === "body" && target.closest("button, textarea, input, a")) { e.stopPropagation(); return; }
      e.stopPropagation();
      boardRef.current?.focus({ preventScroll: true });
      boardRef.current?.setPointerCapture(e.pointerId);
      setMenu(null);
      if (handle === "connect") {
        if (readOnly) return;
        const rect = boardRef.current!.getBoundingClientRect();
        const hb = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const anchor = toWorld(vpRef.current, hb.left + hb.width / 2 - rect.left, hb.top + hb.height / 2 - rect.top);
        const w = toWorld(vpRef.current, e.clientX - rect.left, e.clientY - rect.top);
        drag.current = { mode: "connect", from: item.id, ax: anchor.x, ay: anchor.y };
        setGhost({ from: item.id, ax: anchor.x, ay: anchor.y, x: w.x, y: w.y });
        return;
      }
      const curSelected = selectedRef.current;
      const mod = e.ctrlKey || e.metaKey;
      const shift = e.shiftKey;
      const gid = parseJsonObj(item.metaJson).groupId;
      // Ctrl/Cmd + LMB selects or toggles the single item manually (even inside a group).
      // Plain click or Ctrl+Shift+LMB / Shift+LMB keeps group selection intact.
      const singleManual = mod && !shift;
      const groupedIds =
        !singleManual && typeof gid === "string"
          ? itemsRef.current.filter((x) => parseJsonObj(x.metaJson).groupId === gid).map((x) => x.id)
          : [item.id];
      const toggle = mod || shift;
      const isSelected = curSelected.has(item.id);
      if (readOnly) {
        setEdgeSel(null);
        if (toggle) {
          const next = new Set(curSelected);
          if (isSelected) for (const id of groupedIds) next.delete(id);
          else for (const id of groupedIds) next.add(id);
          setSelected(next);
        } else {
          setSelected(new Set(groupedIds));
        }
        return;
      }
      const before = canvas.snapshot();
      if (handle === "resize") {
        if (item.locked) return;
        const el = worldRef.current?.querySelector<HTMLElement>(`.cv-item[data-item-id="${CSS.escape(item.id)}"]`) ?? null;
        drag.current = { mode: "resize", sx: e.clientX, sy: e.clientY, start: item, el, w: item.w, h: item.h, before, moved: false };
        return;
      }
      if (toggle && isSelected) {
        const next = new Set(curSelected);
        for (const id of groupedIds) next.delete(id);
        setEdgeSel(null);
        setSelected(next);
        return;
      }
      const keep = isSelected && !toggle;
      const next = keep ? curSelected : toggle ? new Set([...curSelected, ...groupedIds]) : new Set(groupedIds);
      setEdgeSel(null);
      setSelected(next);
      if ([...next].some((id) => itemsRef.current.find((x) => x.id === id)?.locked)) return;
      const starts = new Map<string, CanvasItem>();
      const nodes = new Map<string, HTMLElement>();
      for (const i of itemsRef.current) {
        if (next.has(i.id)) {
          starts.set(i.id, i);
          if (i.kind === "frame") {
            for (const c of itemsRef.current) if (c.parentId === i.id && c.kind !== "ink" && !c.locked) starts.set(c.id, c);
          }
        }
      }
      const world = worldRef.current;
      if (world) {
        for (const id of starts.keys()) {
          const el = world.querySelector<HTMLElement>(`.cv-item[data-item-id="${CSS.escape(id)}"]`);
          if (el) nodes.set(id, el);
        }
      }
      drag.current = { mode: "move", sx: e.clientX, sy: e.clientY, starts, nodes, before, moved: false, dx: 0, dy: 0 };
    },
    [canvas, readOnly, handMode, vpRef],
  );

  const onBoardDown = (e: React.PointerEvent) => {
    if (studioOpen) return;
    if (e.button !== 0 && e.button !== 1) return;
    boardRef.current?.focus({ preventScroll: true });
    setMenu(null);
    if (e.button === 1 || handMode) {
      e.preventDefault();
      return startPan(e);
    }
    boardRef.current?.setPointerCapture(e.pointerId);
    const op: "replace" | "add" | "toggle" = e.ctrlKey || e.metaKey ? "toggle" : e.shiftKey ? "add" : "replace";
    const base: ReadonlySet<string> = op === "replace" ? new Set() : selected;
    if (op === "replace") {
      setSelected(new Set());
      setEdgeSel(null);
    }
    drag.current = { mode: "marquee", start: worldAt(e.clientX, e.clientY), base, op };
  };

  const onMove = (e: React.PointerEvent) => {
    if (studioOpen) return;
    const d = drag.current;
    if (!d) return;
    const k = vpRef.current.k;
    if (d.mode === "pan") {
      jump({ ...d.origin, x: d.origin.x + e.clientX - d.sx, y: d.origin.y + e.clientY - d.sy }, true);
    } else if (d.mode === "marquee") {
      const now = worldAt(e.clientX, e.clientY);
      const box = normalizeBox(d.start.x, d.start.y, now.x, now.y);
      setMarquee(box);
      const hit = itemsRef.current.filter((i) => intersects(box, i)).map((i) => i.id);
      if (d.op === "toggle") {
        const next = new Set(d.base);
        for (const id of hit) {
          if (d.base.has(id)) next.delete(id);
          else next.add(id);
        }
        setSelected(next);
      } else {
        setSelected(new Set([...d.base, ...hit]));
      }
    } else if (d.mode === "move") {
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 3) return;
      d.moved = true;
      let dx = (e.clientX - d.sx) / k;
      let dy = (e.clientY - d.sy) / k;
      const group = bounds([...d.starts.values()]);
      if (snapping && !e.altKey && group) {
        const others = itemsRef.current.filter((i) => i.kind !== "ink" && !d.starts.has(i.id));
        const s = snapMove({ ...group, x: group.x + dx, y: group.y + dy }, others, SNAP_PX / k);
        dx += s.dx;
        dy += s.dy;
        setGuides(s.guides);
      } else setGuides([]);
      const prevDx = d.dx;
      const prevDy = d.dy;
      d.dx = Math.round(dx);
      d.dy = Math.round(dy);
      if (d.dx === prevDx && d.dy === prevDy && inkLiveDragRef.current) return;
      for (const el of d.nodes.values()) {
        el.style.transform = `translate3d(${d.dx}px, ${d.dy}px, 0)`;
      }
      inkLiveDragRef.current = { movingIds: d.starts, dx: d.dx, dy: d.dy };
      if (!moveRafRef.current) {
        moveRafRef.current = requestAnimationFrame(() => {
          moveRafRef.current = 0;
          const cur = drag.current;
          if (cur?.mode === "move") {
            syncEdgesDom(cur.starts, cur.dx, cur.dy);
            inkRedrawRef.current?.();
          }
        });
      }
    } else if (d.mode === "resize") {
      d.moved = true;
      const { minW, minH } = minSizeFor(d.start);
      const isVideo = d.start.kind === "asset" && mediaKindFromAsset(d.start) === "video";
      const isPaper = d.start.kind === "paper";
      const keepRatio = e.shiftKey || d.start.kind === "image" || d.start.kind === "sketch" || isVideo || isPaper;
      let w = Math.min(4000, Math.max(minW, Math.round(d.start.w + (e.clientX - d.sx) / k)));
      let h = Math.min(4000, Math.max(minH, Math.round(d.start.h + (e.clientY - d.sy) / k)));
      if (keepRatio && isPaper) {
        const [pw, ph] = paperDimsFromMeta(d.start.metaJson);
        const ratio = ph / pw;
        h = Math.max(minH, Math.round((w - PAPER_CHROME_X) * ratio) + PAPER_CHROME_Y);
        w = Math.max(minW, Math.round((h - PAPER_CHROME_Y) / ratio) + PAPER_CHROME_X);
      } else if (keepRatio && isVideo && d.start.w > 24 && d.start.h > 46) {
        const ratio = (d.start.h - 46) / (d.start.w - 24);
        h = Math.max(minH, Math.round((w - 24) * ratio) + 46);
        w = Math.max(minW, Math.round((h - 46) / ratio) + 24);
      } else if (keepRatio && d.start.w > 0 && d.start.h > 0) {
        h = Math.max(minH, Math.round((w * d.start.h) / d.start.w));
        w = Math.max(minW, Math.round((h * d.start.w) / d.start.h));
      }
      const prevW = d.w;
      const prevH = d.h;
      d.w = w;
      d.h = h;
      if (d.el) {
        d.el.style.width = `${w}px`;
        d.el.style.height = `${h}px`;
        if ((w !== prevW || h !== prevH) && !moveRafRef.current) {
          moveRafRef.current = requestAnimationFrame(() => {
            moveRafRef.current = 0;
            const cur = drag.current;
            if (cur?.mode === "resize") {
              const overrides = new Map<string, Box>([[cur.start.id, { x: cur.start.x, y: cur.start.y, w: cur.w, h: cur.h }]]);
              syncEdgesDom(undefined, 0, 0, overrides);
            }
          });
        }
      } else {
        canvas.apply([{ op: "upsert_item", item: { ...d.start, w, h } }]);
      }
    } else {
      const w = worldAt(e.clientX, e.clientY);
      setGhost({ from: d.from, ax: d.ax, ay: d.ay, x: w.x, y: w.y });
      const to = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el instanceof HTMLElement && el.dataset.itemId && el.dataset.itemId !== d.from) as HTMLElement | undefined;
      setConnectTarget(to?.dataset.itemId ?? null);
    }
  };

  const syncEdgesDom = useCallback(
    (moving?: ReadonlyMap<string, CanvasItem>, dx = 0, dy = 0, overrides?: ReadonlyMap<string, Box>) => {
      const world = worldRef.current;
      if (!world) return;
      const origBoxes: Box[] = [];
      const liveBoxes: Box[] = [];
      if (moving && moving.size > 0) {
        for (const it of moving.values()) {
          origBoxes.push(it);
          liveBoxes.push({ x: it.x + dx, y: it.y + dy, w: it.w, h: it.h });
        }
      }
      if (overrides && overrides.size > 0) {
        for (const [id, box] of overrides) {
          const raw = itemById.get(id);
          if (raw) origBoxes.push(raw);
          liveBoxes.push(box);
        }
      }
      const movedBox = origBoxes.length > 0 ? bounds(origBoxes) : null;
      const liveMovedBox = liveBoxes.length > 0 ? bounds(liveBoxes) : null;
      const liveObstaclesAll: Array<{ id: string; box: Box }> = [];
      for (const it of itemsRef.current) {
        if (it.kind === "ink" || it.kind === "frame" || it.archivedAt) continue;
        liveObstaclesAll.push({
          id: it.id,
          box: overrides?.get(it.id) ?? (moving?.has(it.id) ? { x: it.x + dx, y: it.y + dy, w: it.w, h: it.h } : it),
        });
      }

      const movedBoxFor = (id: string): Box | undefined => {
        const over = overrides?.get(id);
        if (over) return over;
        const raw = itemById.get(id);
        if (!raw) return undefined;
        return moving?.has(id) ? { ...raw, x: raw.x + dx, y: raw.y + dy } : raw;
      };
      const livePorts = computeEdgePortAssignments(
        edges,
        movedBoxFor,
        liveObstaclesAll.map((o) => o.box),
      );

      for (const x of visibleEdges) {
        const fromMoved = (moving?.has(x.fromItem) ?? false) || (overrides?.has(x.fromItem) ?? false);
        const toMoved = (moving?.has(x.toItem) ?? false) || (overrides?.has(x.toItem) ?? false);
        const baseRoute = routedEdges.get(x.id);
        const crossesMoved =
          Boolean(baseRoute && movedBox && liveMovedBox) &&
          (intersects(baseRoute!.bounds, movedBox!) || intersects(baseRoute!.bounds, liveMovedBox!));
        if (!fromMoved && !toMoved && !crossesMoved) continue;

        const g = world.querySelector<SVGGElement>(`g.cv-edge[data-edge-id="${x.id}"]`);
        if (!g) continue;
        const fromBox = movedBoxFor(x.fromItem);
        const toBox = movedBoxFor(x.toItem);
        if (!fromBox || !toBox) continue;

        const obstacles: Box[] = [];
        for (const o of liveObstaclesAll) {
          if (o.id !== x.fromItem && o.id !== x.toItem) obstacles.push(o.box);
        }
        const ports = livePorts.get(x.id);
        const route = routeSmartEdge(fromBox, toBox, edgeStyle(x).routing, obstacles, {
          selfLoop: x.fromItem === x.toItem,
          sideA: ports?.sideA,
          sideB: ports?.sideB,
          offsetA: ports?.offsetA,
          offsetB: ports?.offsetB,
          label: x.label,
        });
        for (const p of g.querySelectorAll("path")) p.setAttribute("d", route.d);
        const label = g.querySelector("text.cv-edge-label");
        if (label) {
          label.setAttribute("x", String(route.mid.x));
          label.setAttribute("y", String(route.mid.y - 6));
        }
      }
    },
    [edges, visibleEdges, routedEdges, itemById],
  );

  const resetActiveDrag = useCallback(() => {
    const d = drag.current;
    drag.current = null;
    if (moveRafRef.current) {
      cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = 0;
    }
    if (inkLiveDragRef.current) {
      inkLiveDragRef.current = null;
      inkRedrawRef.current?.();
    }
    if (d?.mode === "move") {
      for (const el of d.nodes.values()) el.style.transform = "";
      syncEdgesDom(d.starts, 0, 0);
    } else if (d?.mode === "resize" && d.el) {
      d.el.style.width = `${d.start.w}px`;
      d.el.style.height = `${d.start.h}px`;
    }
    setPanning(false);
    setMarquee(null);
    setGuides([]);
    setConnectTarget(null);
    setGhost(null);
  }, [syncEdgesDom]);

  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (moveRafRef.current) {
      cancelAnimationFrame(moveRafRef.current);
      moveRafRef.current = 0;
    }
    if (inkLiveDragRef.current) {
      inkLiveDragRef.current = null;
      inkRedrawRef.current?.();
    }
    setPanning(false);
    setMarquee(null);
    setGuides([]);
    setConnectTarget(null);
    if (boardRef.current?.hasPointerCapture(e.pointerId)) boardRef.current.releasePointerCapture(e.pointerId);
    if (!d) return;
    if (d.mode === "pan") {
      jump(vpRef.current);
      return;
    }
    if (d.mode === "move" && d.moved && d.before) {
      for (const el of d.nodes.values()) el.style.transform = "";
      if (d.dx === 0 && d.dy === 0) syncEdgesDom(d.starts, 0, 0);
      if (d.dx !== 0 || d.dy !== 0) {
        const frames = itemsRef.current.filter((f) => f.kind === "frame" && !d.starts.has(f.id));
        const deltas = new Map<string, { dx: number; dy: number }>();
        const moveOps = [...d.starts.values()].map((s): CanvasOp => {
          const live = itemsRef.current.find((x) => x.id === s.id) ?? s;
          const nx = s.x + d.dx;
          const ny = s.y + d.dy;
          deltas.set(s.id, { dx: d.dx, dy: d.dy });
          let parentId = live.parentId ?? null;
          const movingWithParent = !!(parentId && d.starts.has(parentId));
          if (s.kind !== "frame" && s.kind !== "ink" && frames.length && !movingWithParent) {
            const cx = nx + live.w / 2;
            const cy = ny + live.h / 2;
            const host = frames.find((f) => cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h);
            parentId = host ? host.id : null;
          }
          if (s.kind === "ink") {
            return { op: "upsert_item", item: translateInkItem(live, d.dx, d.dy, { parentId }) };
          }
          return { op: "upsert_item", item: { ...live, x: nx, y: ny, parentId } };
        });
        const inkOps = collectAttachedInkMoveOps(deltas, itemsRef.current);
        canvas.commit([...moveOps, ...inkOps]);
      }
      return;
    }
    if (d.mode === "resize" && d.moved && d.before) {
      const live = itemsRef.current.find((i) => i.id === d.start.id) ?? d.start;
      if (d.w !== d.start.w || d.h !== d.start.h) {
        canvas.commit([{ op: "upsert_item", item: { ...live, w: d.w, h: d.h } }]);
      }
      return;
    }
    if (d.mode !== "connect") return;
    setGhost(null);
    const to = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el instanceof HTMLElement && el.dataset.itemId && el.dataset.itemId !== d.from) as HTMLElement | undefined;
    const toId = to?.dataset.itemId;
    if (!toId) {
      if (readOnly) return;
      const at = worldAt(e.clientX, e.clientY);
      const note: CanvasItem = { id: newId(), kind: "note", recordId: null, text: "", attachmentHash: null, x: Math.round(at.x - NOTE_W / 2), y: Math.round(at.y - NOTE_H / 2), w: NOTE_W, h: NOTE_H, z: topZ(), color: "yellow" };
      const edge: CanvasEdge = { id: newId(), fromItem: d.from, toItem: note.id, label: "" };
      canvas.commit([{ op: "upsert_item", item: note }, { op: "upsert_edge", edge }]);
      setSelected(new Set([note.id]));
      setEditing(note.id);
      return;
    }
    if (edges.some((x) => x.fromItem === d.from && x.toItem === toId)) return;
    const edge: CanvasEdge = { id: newId(), fromItem: d.from, toItem: toId, label: "" };
    canvas.commit([{ op: "upsert_edge", edge }]);
    setEdgeSel(edge.id);
    setSelected(new Set());
  };

  // ---- keyboard ----

  useEffect(() => {
    // Space pans while held, even when the pointer is over an item.
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("textarea, input, [contenteditable='true']");
    const down = (e: KeyboardEvent) => {
      if (
        e.code === "Space" &&
        !hasOpenModalDialog() &&
        !isInCanvasOverlay(e.target) &&
        !typing(e.target) &&
        (boardRef.current?.contains(document.activeElement) ||
          document.activeElement === document.body ||
          document.activeElement === null)
      ) {
        e.preventDefault();
        setSpaceDown(true);
      }
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && setSpaceDown(false);
    const blur = () => {
      setSpaceDown(false);
      resetActiveDrag();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [resetActiveDrag]);

  useEffect(() => {
    if (!outlineOpen && !railOpen && !inspectorOpen && !searchOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || hasOpenModalDialog()) return;
      if (searchOpen) setSearchOpen(false);
      if (outlineOpen) {
        setOutlineHoverId(null);
        setOutlineOpen(false);
      }
      if (inspectorOpen) setInspectorOpen(false);
      if (railOpen) setRailOpen(false);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [outlineOpen, railOpen, inspectorOpen, searchOpen]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (
      hasOpenModalDialog() ||
      isInCanvasOverlay(target) ||
      target.closest("textarea, input, [contenteditable='true']") ||
      target.closest("[data-canvas-editor]")?.closest(".canvas-view") === e.currentTarget
    ) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === "z") {
      if (readOnly) return;
      e.preventDefault();
      resetActiveDrag();
      return e.shiftKey ? canvas.redo() : canvas.undo();
    }
    if (mod && key === "y") {
      if (readOnly) return;
      e.preventDefault();
      resetActiveDrag();
      return canvas.redo();
    }
    if (mod && key === "a") {
      e.preventDefault();
      if (e.shiftKey) {
        setSelected(new Set());
        setEdgeSel(null);
        return;
      }
      return selectAll();
    }
    if (mod && key === "d") {
      e.preventDefault();
      return duplicateSelection();
    }
    if (mod && key === "f") {
      e.preventDefault();
      setSearchOpen(true);
      return;
    }
    if (mod && key === "i") {
      e.preventDefault();
      setRailOpen(false);
      setInspectorOpen((v) => !v);
      return;
    }
    if (mod && e.shiftKey && key === "l") {
      e.preventDefault();
      return toggleLock();
    }
    if (mod && key === "g") {
      e.preventDefault();
      return toggleGroup(e.shiftKey);
    }
    if (mod && (e.key === "=" || e.key === "+")) {
      e.preventDefault();
      return zoomStep(1);
    }
    if (mod && e.key === "-") {
      e.preventDefault();
      return zoomStep(-1);
    }
    if (mod && e.key === "0") {
      e.preventDefault();
      return zoomPreset(1);
    }
    if (e.shiftKey && e.code === "Digit1") return fitAll();
    if (e.shiftKey && e.code === "Digit2") return fitSelection();
    if (e.shiftKey && e.code === "Digit0") return zoomPreset(1);
    if (mod || e.altKey) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      removeSelection();
    } else if (e.key === "Escape") {
      setSelected(new Set());
      setEdgeSel(null);
      setMenu(null);
      setPaperPicker(false);
      if (tool === "pen" || tool === "highlighter" || tool === "eraser" || tool === "lasso" || tool === "laser" || tool === "shape") setTool("select");
    } else if (key === "v") {
      setPaperPicker(false);
      setTool("select");
    } else if (key === "h") {
      setPaperPicker(false);
      setTool("hand");
    } else if (key === "p" && !readOnly) {
      setPaperPicker(false);
      setTool((t) => (t === "pen" ? "select" : "pen"));
    } else if (key === "s" && !readOnly) {
      setPaperPicker(false);
      setTool((t) => (t === "shape" ? "select" : "shape"));
    } else if (key === "m" && !readOnly) {
      setPaperPicker(false);
      setTool((t) => (t === "highlighter" ? "select" : "highlighter"));
    } else if (key === "l" && !readOnly) {
      setPaperPicker(false);
      setTool((t) => (t === "lasso" ? "select" : "lasso"));
    } else if (key === "e" && !readOnly) {
      setPaperPicker(false);
      setTool((t) => (t === "eraser" ? "select" : "eraser"));
    } else if (key === "f" && !readOnly) addFrame();
    else if (key === "t") addText();
    else if (key === "n") addNote();
    else if (key === "i" && !readOnly) fileRef.current?.click();
    else if (e.key === "]") {
      if (tool === "pen" || tool === "highlighter") return;
      restack(e.ctrlKey || e.metaKey ? "front" : "forward");
    } else if (e.key === "[") {
      if (tool === "pen" || tool === "highlighter") return;
      restack(e.ctrlKey || e.metaKey ? "back" : "backward");
    }
    else if (e.key === "Enter" && selItems.length === 1 && !readOnly) {
      const item = selItems[0];
      if (item.kind === "note" && !item.locked) setEditing(item.id);
      else if (isCard(item)) openItem(item);
    } else if (e.key.startsWith("Arrow") && selItems.length) {
      e.preventDefault();
      const step = e.shiftKey ? 50 : 10;
      nudge(e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0, e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0);
    }
  };

  // ---- notes, menus ----

  const onEdit = useCallback(
    (item: CanvasItem | null, text?: string) => {
      if (item) {
        if (readOnly || item.locked) return;
        return setEditing(item.id);
      }
      const id = editingRef.current;
      setEditing(null);
      if (id === null || text === undefined || readOnly) return;
      const cur = itemsRef.current.find((i) => i.id === id);
      if (!cur || cur.locked) return;
      if (isTextBoxNote(cur) && text.trim().length === 0) {
        const inkDeletes = collectAttachedInkDeleteOps(new Set([cur.id]), itemsRef.current);
        canvas.commit([{ op: "delete_item", id: cur.id }, ...inkDeletes]);
        setSelected((prev) => {
          if (!prev.has(cur.id)) return prev;
          const next = new Set(prev);
          next.delete(cur.id);
          return next;
        });
        return;
      }
      if (cur.text !== text) canvas.commit([{ op: "upsert_item", item: { ...cur, text } }]);
    },
    [canvas, readOnly],
  );

  const openItem = useCallback(
    (item: CanvasItem) => {
      const card = cards.get(cardKey(item) ?? "");
      if (card !== undefined) openCard(card, item);
    },
    [cards, openCard],
  );

  const frameMediaKeys = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (item.kind !== "frame" || !isFrameAutoColor(item)) continue;
      const hashes = getFrameMediaHashes(item, items);
      if (hashes.length > 0) map.set(item.id, hashes.join("|"));
    }
    return map;
  }, [items]);

  const pinsByItem = useMemo(() => {
    const map = new Map<string, CanvasThreadItem[]>();
    for (const t of reviewBundle?.threads ?? []) {
      if (t.itemId && t.anchorX !== null && t.anchorY !== null) {
        const arr = map.get(t.itemId) ?? [];
        arr.push(t);
        map.set(t.itemId, arr);
      }
    }
    return map;
  }, [reviewBundle]);

  const mediaAssets = useMemo<MediaAsset[]>(() => {
    return items
      .filter((i) => (i.kind === "image" || i.kind === "asset" || i.kind === "sketch") && !!i.attachmentHash)
      .map((i) => {
        let name = i.text || i.kind;
        let mime: string | undefined;
        try {
          const m = JSON.parse(i.metaJson || "{}") as { name?: string; mime?: string };
          if (m.name) name = m.name;
          mime = m.mime;
        } catch {
          // ignore
        }
        return {
          blockId: i.id,
          kind: mediaKindFromAsset(i),
          hash: i.attachmentHash!,
          name,
          mime,
        };
      });
  }, [items]);

  const onAnswerQuestion = useCallback(
    async (item: CanvasItem, answer: string, status: "open" | "resolved" | "dismissed") => {
      try {
        await ipc.canvasQuestionAnswer(scopeKind, scopeId, item.id, answer, status);
        await canvas.reload();
        await loadReview();
      } catch (e) {
        setError(toAppError(e).message);
      }
    },
    [scopeKind, scopeId, canvas, loadReview, setError],
  );

  const onPreviewAsset = useCallback(
    (item: CanvasItem) => {
      const idx = mediaAssets.findIndex((a) => a.blockId === item.id);
      if (idx >= 0) setLightboxIndex(idx);
    },
    [mediaAssets],
  );

  const onAnnotateAsset = useCallback((item: CanvasItem) => {
    if (readOnly || item.locked) return;
    setAnnotateTarget(item);
  }, [readOnly]);
  const onAutoRatioAsset = useCallback((item: CanvasItem, natW: number, natH: number) => {
    if (readOnly) return;
    const fitted = fitMediaBox(natW, natH, 220, 180, 520, 540);
    const w = fitted.w + 24;
    const h = fitted.h + 46;
    if (w !== item.w || h !== item.h) {
      canvas.apply([{ op: "upsert_item", item: { ...item, w, h } }]);
    }
  }, [readOnly, canvas]);

  const onOpenPin = useCallback((_pin: CanvasThreadItem) => {
    setInspectorOpen(false);
    setRailOpen(true);
  }, []);

  const onExpandPaper = useCallback(async (item: CanvasItem) => {
    if (readOnly || item.locked) return;
    let doc: InkDocument | null = null;
    try {
      const m = JSON.parse(item.metaJson || "{}") as {
        strokesHash?: string;
        template?: PaperTemplate;
        pageSize?: PaperSize;
        tone?: PaperTone;
      };
      if (m.strokesHash) {
        const res = await fetch(attachmentUrl(m.strokesHash)).catch(() => null);
        if (res?.ok) doc = (await res.json()) as InkDocument;
      }
      if (doc) {
        doc = {
          ...doc,
          pageSize: m.pageSize && m.pageSize in PAPER_DIMS ? m.pageSize : doc.pageSize,
          pages: (doc.pages ?? []).map((p, idx) =>
            idx === 0
              ? {
                  ...p,
                  template: m.template ?? p.template,
                  tone: m.tone ?? p.tone,
                }
              : p,
          ),
        };
      } else {
        doc = {
          version: 1,
          title: item.text || "Paper sheet",
          pageSize: m.pageSize && m.pageSize in PAPER_DIMS ? m.pageSize : "a4",
          pages: [{ id: newId(), template: m.template ?? "dot", tone: m.tone ?? "auto", strokes: [] }],
          transcript: "",
        };
      }
    } catch {
      // start fresh doc
    }
    setPaperTarget({ item, doc });
  }, [readOnly]);

  const focusItemById = useCallback(
    (itemId: string) => {
      const target = itemsRef.current.find((i) => i.id === itemId);
      if (!target) return;
      setSelected(new Set([itemId]));
      fitItem(target);
    },
    [fitItem],
  );

  const openCount = (reviewBundle?.threads ?? []).filter((t) => t.status === "open").length;
  const reviewWaiting = !!reviewBundle?.boardState?.waitingUntil && reviewBundle.boardState.waitingUntil > new Date().toISOString();
  const reviewStatus = reviewBundle?.boardState?.status ?? "none";

  // Rebuilt on every right-click from the render that is current, so its actions see the live selection.
  const itemMenu = (e: React.MouseEvent, item: CanvasItem) => {
    e.preventDefault();
    e.stopPropagation();
    const inSelection = selected.has(item.id);
    if (!inSelection) {
      setSelected(new Set([item.id]));
      setEdgeSel(null);
    }
    const targetItems = inSelection ? selItems : [item];
    const inspectItems: MenuItem[] =
      targetItems.length > 1
        ? [
            {
              label: `Inspect selection (${targetItems.length})…`,
              onSelect: () => {
                setRailOpen(false);
                setInspectorOpen(true);
              },
            },
            {
              label: "Inspect this item…",
              onSelect: () => {
                setSelected(new Set([item.id]));
                setEdgeSel(null);
                setRailOpen(false);
                setInspectorOpen(true);
              },
            },
          ]
        : [
            {
              label: "Inspect…",
              onSelect: () => {
                setRailOpen(false);
                setInspectorOpen(true);
              },
            },
          ];
    const common: MenuItem[] = [
      ...inspectItems,
      ...(readOnly
        ? []
        : [
            {
              label: "Add comment pin",
              onSelect: () => {
                const w = worldAt(e.clientX, e.clientY);
                const ax = Math.max(0.05, Math.min(0.95, (w.x - item.x) / Math.max(1, item.w)));
                const ay = Math.max(0.05, Math.min(0.95, (w.y - item.y) / Math.max(1, item.h)));
                setPinPrompt({ itemId: item.id, ax, ay });
              },
              separated: true,
            },
          { label: item.locked ? "Unlock" : "Lock", onSelect: () => toggleLock(targetItems) },
          ...(fittableKinds.has(item.kind) && !item.locked
            ? [
                {
                  label: "Resize to fit content",
                  onSelect: () => fitToContent(targetItems),
                },
                { label: "Auto-fit and make room", onSelect: () => autoFitCards(targetItems) },
              ]
            : []),
          ...(targetItems.length > 1
            ? [
                { label: "Group selection (Ctrl+G)", onSelect: () => toggleGroup(false) },
                ...(targetItems.some((i) => typeof parseJsonObj(i.metaJson).groupId === "string")
                  ? [{ label: "Ungroup (Ctrl+Shift+G)", onSelect: () => toggleGroup(true) }]
                  : []),
              ]
            : []),
          { label: "Bring forward", onSelect: () => restack("forward", targetItems), separated: true },
          { label: "Send backward", onSelect: () => restack("backward", targetItems) },
          { label: "Bring to front", onSelect: () => restack("front", targetItems) },
          { label: "Send to back", onSelect: () => restack("back", targetItems) },
        ]),
    ];
    const isMediaItem = (item.kind === "image" || item.kind === "asset" || item.kind === "sketch") && !!item.attachmentHash;
    const mediaActions: MenuItem[] = isMediaItem
      ? [
          { label: "Preview", onSelect: () => onPreviewAsset(item) },
          {
            label: "Download…",
            onSelect: () => {
              const meta = parseJsonObj(item.metaJson);
              const name = typeof meta.name === "string" && meta.name ? meta.name : item.text || item.kind;
              void ipc.attachmentSaveHashAs(item.attachmentHash!, name).catch((err) => setError(toAppError(err).message));
            },
          },
        ]
      : [];
    const card = isCard(item) ? cardOf(item) : undefined;
    const own: MenuItem[] =
      card !== undefined
        ? cardMenu(card, item)
        : readOnly
          ? mediaActions
          : [
              ...mediaActions,
              ...(item.kind === "note" && !item.locked ? [{ label: "Edit text", onSelect: () => setEditing(item.id) }] : []),
              ...(["note", "question", "paper", "frame"].includes(item.kind)
                ? [
                    {
                      label: "Turn into page",
                      onSelect: async () => {
                        const ws = useWorkspace.getState().workspace;
                        if (!ws) return;
                        try {
                          const titleText = (item.text || item.kind).split(/\r?\n/)[0].slice(0, 80) || "Untitled";
                          const parentId = scopeKind === "board" ? scopeId : null;
                          const p = await ipc.pageCreate(ws.id, parentId, titleText);
                          if (parentId) {
                            useWorkspace.setState((s) => ({ expanded: { ...s.expanded, [parentId]: true } }));
                          }
                          await useWorkspace.getState().reloadTree();
                          useWorkspace.getState().notify(`Created page "${p.title || "Untitled"}"`, () => void useWorkspace.getState().openPage(p.id), "Open");
                        } catch (err) {
                          setError(toAppError(err).message);
                        }
                      },
                    },
                  ]
                : []),
              { label: "Duplicate", onSelect: () => duplicateSelection(targetItems) },
            ];
    const removable = !item.locked && (removableCards || !isCard(item));
    const deleteTargets = inSelection ? undefined : [item];
    const del: MenuItem[] = readOnly || !removable ? [] : [{ label: isCard(item) ? "Remove from canvas" : "Delete", onSelect: () => removeSelection(deleteTargets), danger: true, separated: true }];
    setMenu({ x: e.clientX, y: e.clientY, items: [...own, ...common, ...del] });
  };
  const itemMenuRef = useRef(itemMenu);
  itemMenuRef.current = itemMenu;
  const onItemMenu = useCallback((e: React.MouseEvent, item: CanvasItem) => itemMenuRef.current(e, item), []);

  const onBoardMenu = (e: React.MouseEvent) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    const at = worldAt(e.clientX, e.clientY);
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        ...(readOnly ? [] : [{ label: "New note here", onSelect: () => addNote(at) }, { label: "Add image…", onSelect: () => fileRef.current?.click() }, ...(boardMenu?.(at) ?? [])]),
        { label: "Select all", onSelect: selectAll, separated: !readOnly },
        { label: "Find on canvas (Ctrl+F)", onSelect: () => setSearchOpen(true) },
        { label: "Zoom to fit", onSelect: () => fitAll() },
        { label: "Zoom to 100%", onSelect: () => zoomPreset(1) },
        ...(!readOnly ? [{ label: "Auto-fit all cards", onSelect: () => autoFitCards(itemsRef.current) }] : []),
        {
          label: "Export Markdown brief",
          separated: true,
          onSelect: () => void import("./canvasExport").then((m) => m.exportCanvasMarkdown(itemsRef.current, edges)),
        },
        {
          label: "Export SVG",
          onSelect: () => void import("./canvasExport").then((m) => m.exportCanvasSvg(itemsRef.current, edges)),
        },
        {
          label: "Export PNG",
          onSelect: () => void import("./canvasExport").then((m) => m.exportCanvasPng(itemsRef.current, edges)),
        },
      ],
    });
  };

  const allNotes = selItems.length > 0 && selItems.every((i) => i.kind === "note");
  const noteColor = allNotes && selItems.every((i) => i.color === selItems[0].color) ? selItems[0].color : null;
  const allLocked = selItems.length > 0 && selItems.every((i) => i.locked);
  const hasGrouped = selItems.some((i) => typeof parseJsonObj(i.metaJson).groupId === "string");
  const edge = edgeSel ? edges.find((x) => x.id === edgeSel) : undefined;
  const edgeMidpoint = (x: CanvasEdge) => routedEdges.get(x.id)?.mid ?? { x: 0, y: 0 };
  const navigate = useCallback(
    (wx: number, wy: number, smooth = false) => {
      const { k } = vpRef.current;
      const s = sizeRef.current;
      const target = { k, x: s.w / 2 - wx * k, y: s.h / 2 - wy * k };
      if (smooth) animateTo(target);
      else jump(target);
    },
    [vpRef, animateTo, jump],
  );
  const selectEdgeFromLayer = useCallback((edgeId: string) => {
    boardRef.current?.focus({ preventScroll: true });
    setSelected(new Set());
    setEdgeSel(edgeId);
  }, []);
  let gridSize = 24 * vp.k;
  while (gridSize > 0 && gridSize < 8) gridSize *= 2;

  useEffect(() => () => toolDragCleanup.current?.(), []);

  const startToolDrag: StartToolDrag = useCallback((spec, downEvent, onActivate) => {
    toolDragCleanup.current?.();
    const sx = downEvent.clientX;
    const sy = downEvent.clientY;
    let active = false;

    const resolveWorld = (cx: number, cy: number) => {
      const r = boardRef.current?.getBoundingClientRect();
      if (!r || cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
      const under = document.elementFromPoint(cx, cy) as HTMLElement | null;
      if (hasOpenModalDialog() || isInCanvasOverlay(under)) return null;
      return toWorld(vpRef.current, cx - r.left, cy - r.top);
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", onMoveDrag);
      window.removeEventListener("pointerup", onUpDrag);
      window.removeEventListener("pointercancel", onCancelDrag);
      window.removeEventListener("keydown", onKeyDrag);
      toolDragCleanup.current = null;
    };

    const onMoveDrag = (e: PointerEvent) => {
      if (!active) {
        if (Math.hypot(e.clientX - sx, e.clientY - sy) < 5) return;
        active = true;
        onActivate();
      }
      setToolDrag({ spec, clientX: e.clientX, clientY: e.clientY, world: resolveWorld(e.clientX, e.clientY) });
    };

    const onUpDrag = (e: PointerEvent) => {
      cleanup();
      if (!active) return;
      const w = resolveWorld(e.clientX, e.clientY);
      setToolDrag(null);
      if (w) spec.onDrop(w, { x: e.clientX, y: e.clientY });
    };

    const onCancelDrag = () => {
      cleanup();
      setToolDrag(null);
    };

    const onKeyDrag = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancelDrag();
      }
    };

    window.addEventListener("pointermove", onMoveDrag);
    window.addEventListener("pointerup", onUpDrag);
    window.addEventListener("pointercancel", onCancelDrag);
    window.addEventListener("keydown", onKeyDrag, true);
    toolDragCleanup.current = cleanup;
  }, [vpRef]);

  return (
    <div className={`canvas-wrap${toolDrag ? " cv-tool-dragging" : ""}`}>
      {(canvas.error || notice) && (
        <p className="error-text" role="alert">
          {canvas.error ?? notice}{" "}
          {canvas.error && (
            <button type="button" className="link" onClick={canvas.clearError}>
              Dismiss
            </button>
          )}
        </p>
      )}
      <div
        ref={boardRef}
        className={`canvas-view${handMode ? " hand" : ""}${panning ? " panning" : ""}`}
        data-zoom-far={vp.k < 0.25 ? "" : undefined}
        style={{
          "--cv-zoom": String(vp.k),
          backgroundPosition: `${vp.x}px ${vp.y}px`,
          backgroundSize: `${gridSize}px ${gridSize}px`,
        } as React.CSSProperties}
        tabIndex={0}
        role="application"
        aria-label={doubleClickNote
          ? "Canvas. Scroll to zoom, hold Space and drag to pan, double-click to add a note. Press V for the select tool and H for the hand tool."
          : "Canvas. Scroll to zoom, hold Space and drag to pan. Press N to add a note, V for the select tool, and H for the hand tool."}
        onKeyDown={onKeyDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onLostPointerCapture={resetActiveDrag}
        onPointerDownCapture={(e) => {
          if (studioOpen || hasOpenModalDialog() || e.button !== 1 || isInCanvasOverlay(e.target)) return;
          e.preventDefault();
          e.stopPropagation();
          boardRef.current?.focus({ preventScroll: true });
          setMenu(null);
          startPan(e);
        }}
        onMouseDownCapture={(e) => {
          if (studioOpen || hasOpenModalDialog()) return;
          if (e.button === 1 && !isInCanvasOverlay(e.target)) e.preventDefault();
        }}
        onPointerDown={onBoardDown}
        onContextMenu={onBoardMenu}
        onDoubleClick={(e) => {
          if (studioOpen) return;
          // Pointer capture retargets the event to the board, so look at what is really under the pointer.
          const t = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null) ?? (e.target as HTMLElement);
          const hit = t.closest<HTMLElement>(".cv-item");
          if (hit) {
            // Captured presses deliver the double-click here rather than to the item, so do what the item would.
            const item = itemById.get(hit.dataset.itemId ?? "");
            if (item && isCard(item) && isCardHeaderTarget(t)) fitItem(item);
            else if (item && isCard(item)) openItem(item);
            else if (item?.kind === "note" && !readOnly) onEdit(item);
            else if (item?.kind === "paper" && !readOnly) void onExpandPaper(item);
            else if (item && (item.kind === "image" || item.kind === "asset" || item.kind === "sketch")) onPreviewAsset(item);
            return;
          }
          const onBackground = t === e.currentTarget || t.classList.contains("cv-world");
          if (!readOnly && doubleClickNote && onBackground && !t.closest(".cv-item, .cv-edge") && !isInCanvasOverlay(t) && !handMode) addNote(worldAt(e.clientX, e.clientY));
        }}
        onPaste={(e) => {
          if (readOnly || e.defaultPrevented || hasOpenModalDialog() || isInCanvasOverlay(e.target) || (e.target as Element).closest("[data-canvas-editor]")?.closest(".canvas-view") === e.currentTarget) return;
          if ((e.target as HTMLElement).closest("textarea, input, [contenteditable]")) return;
          const files = [...e.clipboardData.files].filter((f) =>
            f.type.startsWith("image/") || f.type.startsWith("video/") || f.type.startsWith("audio/") || f.type === "application/pdf"
          );
          if (files.length) {
            e.preventDefault();
            const center = viewCenter();
            files.forEach((f, n) => void addAsset(f, { x: center.x + n * 24, y: center.y + n * 24 }));
            return;
          }
          const pastedUrl = parsePublicHttpUrl(e.clipboardData.getData("text/plain") ?? "");
          if (pastedUrl) {
            e.preventDefault();
            void addMediaFromUrl(pastedUrl);
          }
        }}
        onDragOver={(e) => {
          if (readOnly || hasOpenModalDialog() || isInCanvasOverlay(e.target)) return;
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e) => {
          if (readOnly || e.defaultPrevented || hasOpenModalDialog() || isInCanvasOverlay(e.target) || (e.target as Element).closest("[data-canvas-editor]")?.closest(".canvas-view") === e.currentTarget) return;
          const files = [...e.dataTransfer.files];
          if (!files.length) return;
          e.preventDefault();
          const at = worldAt(e.clientX, e.clientY);
          files.forEach((f, n) => void addAsset(f, { x: at.x + n * 24, y: at.y + n * 24 }));
        }}
      >
        <div ref={worldRef} className="cv-world" style={{ transform: `translate3d(${vp.x}px, ${vp.y}px, 0) scale(${vp.k})` }}>
          <CanvasEdgesLayer
            scopeId={scopeId}
            visibleEdges={visibleEdges}
            routedEdges={routedEdges}
            edgeSel={edgeSel}
            handMode={handMode}
            ghost={ghost}
            guides={guides}
            onSelectEdge={selectEdgeFromLayer}
          />
          {visibleItems.map((i) => {
            const card = isCard(i) ? cardOf(i) : undefined;
            return (
              <CanvasNode
                key={i.id}
                item={i}
                card={card}
                label={card === undefined ? "" : cardLabel(card)}
                lod={lod}
                thumbEdge={thumbEdge}
                selected={selected.has(i.id)}
                isNew={!!lastSeen && i.authorKind === "agent" && !!i.createdAt && i.createdAt > lastSeen}
                pins={pinsByItem.get(i.id) ?? EMPTY_PINS}
                connectSource={ghost?.from === i.id}
                connectTarget={connectTarget === i.id}
                outlineHover={outlineHoverId === i.id}
                editing={editing === i.id}
                readOnly={readOnly}
                autoMediaKey={i.kind === "frame" ? frameMediaKeys.get(i.id) : undefined}
                renderCard={renderCard}
                onDown={onNodeDown}
                onDrillSelect={onDrillSelect}
                onEdit={onEdit}
                onOpen={openItem}
                onFitItem={fitItem}
                onMenu={onItemMenu}
                onAnswerQuestion={onAnswerQuestion}
                onPreviewAsset={onPreviewAsset}
                onAnnotateAsset={onAnnotateAsset}
                onAutoRatioAsset={onAutoRatioAsset}
                onOpenPin={onOpenPin}
                onExpandPaper={onExpandPaper}
              />
            );
          })}
          {items
            .filter((i) => i.kind === "ink" && (selected.has(i.id) || outlineHoverId === i.id))
            .map((i) => (
              <div
                key={`ink-sel-${i.id}`}
                className="cv-ink-selection"
                style={{ left: i.x, top: i.y, width: i.w, height: i.h }}
                aria-hidden="true"
              />
            ))}
          {marquee && <div className="cv-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h, borderWidth: 1 / vp.k }} />}
          {toolDrag?.world && toolDrag.spec.size && (
            <div
              className={`cv-drop-ghost kind-${toolDrag.spec.kind}`}
              style={{
                left: Math.round(toolDrag.world.x - toolDrag.spec.size.w / 2),
                top: Math.round(toolDrag.world.y - toolDrag.spec.size.h / 2),
                width: toolDrag.spec.size.w,
                height: toolDrag.spec.size.h,
                borderWidth: Math.max(1, 1.5 / vp.k),
              }}
              aria-hidden="true"
            >
              <CIcon name={toolDrag.spec.icon} size={20} />
              <span>{toolDrag.spec.label}</span>
            </div>
          )}
        </div>

        {(items.some((i) => i.kind === "ink") || tool === "pen" || tool === "highlighter" || tool === "eraser" || tool === "lasso" || tool === "laser" || tool === "shape") && (
          <Suspense fallback={null}>
            <InkLayer
              items={items}
              vp={vp}
              vpRef={vpRef}
              size={size}
              activeMode={tool === "pen" || tool === "highlighter" || tool === "eraser" || tool === "lasso" || tool === "laser" || tool === "shape" ? tool : null}
              paused={handMode || studioOpen}
              readOnly={readOnly}
              topZ={topZ}
              onModeChange={(m) => {
                setPaperPicker(false);
                setTool(m);
              }}
              onCommitOps={canvas.commit}
              onPatchOps={canvas.apply}
              liveDragRef={inkLiveDragRef}
              onRedrawReady={setInkRedraw}
            />
          </Suspense>
        )}

        {canvas.data && ready && items.length === 0 && (
          <div className="cv-empty-wrap">
            <p className="cv-empty">{readOnly ? "This canvas is empty." : (emptyHint ?? (doubleClickNote ? "Double-click to add a note, or paste an image." : "Press N to add a note, or paste an image."))}</p>
            {scopeKind === "board" && !readOnly && (
              <div className="cv-starters" onPointerDown={(e) => e.stopPropagation()}>
                <button type="button" className="btn" onClick={() => applyStarterTemplate("review")}>Agent Review</button>
                <button type="button" className="btn" onClick={() => applyStarterTemplate("critique")}>Design Critique</button>
                <button type="button" className="btn" onClick={() => applyStarterTemplate("brainstorm")}>Brainstorm</button>
                <button type="button" className="btn" onClick={() => applyStarterTemplate("study")}>Study Notes</button>
              </div>
            )}
          </div>
        )}

        {searchOpen && (
          <div
            className="cv-pill cv-search-bar"
            role="search"
            onPointerDown={(e) => e.stopPropagation()}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setSearchOpen(false);
            }}
          >
            <input
              type="search"
              autoFocus
              value={searchQuery}
              placeholder="Find on canvas…"
              aria-label="Find on canvas"
              onChange={(e) => { setSearchQuery(e.target.value); setSearchIdx(0); }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") setSearchOpen(false);
                else if (e.key === "Enter" && searchMatches.length) {
                  const next = (searchIdx + (e.shiftKey ? -1 : 1) + searchMatches.length) % searchMatches.length;
                  setSearchIdx(next);
                  focusItemById(searchMatches[next].id);
                }
              }}
            />
            {searchQuery && <span className="cv-count">{searchMatches.length ? `${(searchIdx % searchMatches.length) + 1}/${searchMatches.length}` : "0"}</span>}
            <button type="button" className="icon-btn" aria-label="Close search" onClick={() => setSearchOpen(false)}><Icon name="close" size={14} /></button>
          </div>
        )}

        {(() => {
          const anchor = edge && !readOnly ? edgeMidpoint(edge) : null;
          edgeAnchorRef.current = anchor;
          if (!edge || !anchor || readOnly) return null;
          const v = vpRef.current;
          const tx = `translate3d(${Math.round(anchor.x * v.k + v.x)}px, ${Math.round(anchor.y * v.k + v.y)}px, 0) translate(-50%, 8px)`;
          return (
            <EdgeEditor
              key={edge.id}
              editorRef={edgeEditorRef}
              edge={edge}
              transform={tx}
              onLabel={(label) => canvas.commit([{ op: "upsert_edge", edge: { ...edge, label } }])}
              onStyle={(patch) => {
                const next = { ...parseJsonObj(edge.styleJson), ...patch };
                canvas.commit([{ op: "upsert_edge", edge: { ...edge, styleJson: JSON.stringify(next) } }]);
              }}
              onDelete={() => {
                canvas.commit([{ op: "delete_edge", id: edge.id }]);
                setEdgeSel(null);
              }}
            />
          );
        })()}

        {selItems.length > 0 && (
          <SelectionBar
            count={selItems.length}
            onlyNote={allNotes && !readOnly}
            color={noteColor}
            colors={NOTE_COLORS}
            readOnly={readOnly}
            allLocked={allLocked}
            hasGrouped={hasGrouped}
            canDuplicate={!readOnly && deletable.length > 0}
            canDelete={!readOnly && deletable.length > 0}
            onAlign={align}
            onDistribute={distribute}
            onColor={setColor}
            onFront={() => restack("forward")}
            onBack={() => restack("backward")}
            onGroup={() => toggleGroup(false)}
            onUngroup={() => toggleGroup(true)}
            onToggleLock={toggleLock}
            onDuplicate={duplicateSelection}
            onDelete={() => removeSelection()}
            onFitSelection={fitSelection}
            onInspect={() => {
              setRailOpen(false);
              setInspectorOpen((v) => !v);
            }}
            onClearSelection={() => setSelected(new Set())}
          />
        )}

        <ToolDragProvider value={startToolDrag}>
          <ToolPill
            tool={tool}
            onTool={(t) => {
              setPaperPicker(false);
              if (t === "frame") {
                addFrame();
                return;
              }
              setTool(t);
            }}
            readOnly={readOnly}
            canUndo={canvas.canUndo}
            canRedo={canvas.canRedo}
            subbarOpen={!readOnly && (paperPicker || tool === "pen" || tool === "highlighter" || tool === "eraser" || tool === "lasso" || tool === "laser" || tool === "shape")}
            onText={(at) => addText(at)}
            onNote={(at) => addNote(at)}
            onPaper={() => setPaperPicker((p) => !p)}
            onDropPaper={(at) => addPaper("dot", "a4", "auto", at)}
            onDropFrame={(at) => addFrame(at)}
            onImage={(at) => {
              pendingAssetAt.current = at ?? null;
              fileRef.current?.click();
            }}
            extraTools={tools}
            onUndo={canvas.undo}
            onRedo={canvas.redo}
          />
          {paperPicker && !readOnly && (
            <div className="cv-pill cv-paper-picker" role="dialog" aria-label="Choose paper template" onPointerDown={(e) => e.stopPropagation()}>
              {(["dot", "grid", "lined", "cornell", "isometric", "blank"] as PaperTemplate[]).map((tpl) => (
                <button
                  key={tpl}
                  type="button"
                  className="cv-ink-chip cv-tool-draggable"
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    suppressPaperClick.current = null;
                    startToolDrag(
                      {
                        kind: "paper",
                        icon: "paper",
                        label: `${tpl[0].toUpperCase()}${tpl.slice(1)} paper`,
                        size: { w: 280, h: 380 },
                        onDrop: (at) => addPaper(tpl, "a4", "auto", at),
                      },
                      e,
                      () => {
                        suppressPaperClick.current = tpl;
                      },
                    );
                  }}
                  onClick={() => {
                    if (suppressPaperClick.current === tpl) {
                      suppressPaperClick.current = null;
                      return;
                    }
                    addPaper(tpl, "a4", "auto");
                  }}
                >
                  {tpl}
                </button>
              ))}
            </div>
          )}
        </ToolDragProvider>
        {(() => {
          const outlineBtn = (
            <button
              type="button"
              className={`cv-pill cv-outline-btn${outlineOpen ? " on" : ""}`}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerEnter={() => void loadOutlinePanel()}
              onFocus={() => void loadOutlinePanel()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={() => {
                setOutlineHoverId(null);
                setOutlineOpen((o) => !o);
              }}
              title="Canvas outline"
            >
              <span>Outline ({items.length})</span>
            </button>
          );
          return (
            <>
              {boardHeaderEl ? (
                createPortal(outlineBtn, boardHeaderEl)
              ) : (
                <div className="cv-top-left" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                  {outlineBtn}
                </div>
              )}
              <div className="cv-top-right" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className={`cv-pill cv-outline-btn${inspectorOpen ? " on" : ""}`}
                  onPointerEnter={() => void loadInspector()}
                  onFocus={() => void loadInspector()}
                  onClick={() => {
                    setInspectorOpen((v) => {
                      const next = !v;
                      if (next) setRailOpen(false);
                      return next;
                    });
                  }}
                  title="Inspect selection (Ctrl+I)"
                  aria-pressed={inspectorOpen}
                >
                  <Icon name="gear" size={14} />
                  <span>Inspect</span>
                </button>
                <button
                  type="button"
                  className={`cv-pill cv-review-btn${railOpen ? " on" : ""}${reviewWaiting ? " waiting" : ""}`}
                  onPointerEnter={() => void loadReviewRail()}
                  onFocus={() => void loadReviewRail()}
                  onClick={() => {
                    setRailOpen((r) => {
                      const next = !r;
                      if (next) setInspectorOpen(false);
                      return next;
                    });
                  }}
                  title="Canvas review & feedback"
                >
                  <Icon name="comment" size={14} />
                  <span>{reviewStatus === "requested" ? "Needs review" : "Review"}</span>
                  {openCount > 0 && <span className="cv-review-count">{openCount}</span>}
                </button>
              </div>
            </>
          );
        })()}
        {inspectorOpen && (
          <Suspense fallback={null}>
            <CanvasInspector
              items={selItems}
              allItems={items}
              readOnly={readOnly}
              zoom={vp.k}
              snapping={snapping}
              minimap={minimap}
              cardLabel={cardLabel}
              cardOf={cardOf}
              onClose={() => setInspectorOpen(false)}
              onCommitOps={canvas.commit}
              onToggleLock={toggleLock}
              onDuplicate={duplicateSelection}
              onDelete={removeSelection}
              onZoomToSelection={fitSelection}
              onToggleSnap={() => setSnapping((s) => (writePref("snap", !s), !s))}
              onToggleMinimap={() => setMinimap((m) => (writePref("minimap", !m), !m))}
              onRestack={restack}
              onAlign={align}
              onDistribute={distribute}
              onOpenItem={openItem}
              onSelectItem={(itemId) => {
                setEdgeSel(null);
                setSelected(new Set([itemId]));
              }}
              onPreviewAsset={onPreviewAsset}
              onAnnotateAsset={setAnnotateTarget}
              onFitFrameToChildren={(frame) => {
                const children = items.filter((i) => i.parentId === frame.id);
                const b = bounds(children);
                if (!b) return;
                const pad = 32;
                const topPad = 48;
                canvas.commit([
                  {
                    op: "upsert_item",
                    item: {
                      ...frame,
                      x: Math.round(b.x - pad),
                      y: Math.round(b.y - topPad),
                      w: Math.max(220, Math.round(b.w + pad * 2)),
                      h: Math.max(140, Math.round(b.h + topPad + pad)),
                    },
                  },
                ]);
              }}
            />
          </Suspense>
        )}
        {outlineOpen && (
          <Suspense fallback={null}>
            <CanvasOutlinePanel
              items={items}
              selected={selected}
              pinsByItem={pinsByItem}
              readOnly={readOnly}
              removableCards={removableCards}
              cardLabel={cardLabel}
              cardOf={cardOf}
              onClose={() => {
                setOutlineHoverId(null);
                setOutlineOpen(false);
              }}
              onHoverId={setOutlineHoverId}
              onFocusItem={focusItemById}
              onSelectItems={(ids, focusId) => {
                setEdgeSel(null);
                setSelected(ids);
                if (focusId) focusItemById(focusId);
              }}
              onInspectItem={(itemId) => {
                setEdgeSel(null);
                setSelected(new Set([itemId]));
                setRailOpen(false);
                setInspectorOpen(true);
              }}
              onItemMenu={onItemMenu}
              onRemove={removeSelection}
            />
          </Suspense>
        )}
        <ZoomPill
          zoom={vp.k}
          hasSelection={selItems.length > 0}
          snapping={snapping}
          minimap={minimap}
          readOnly={readOnly}
          onZoomOut={() => zoomStep(-1)}
          onZoomIn={() => zoomStep(1)}
          onZoomTo={zoomPreset}
          onFit={() => fitAll()}
          onFitSelection={fitSelection}
          onAutoFitCards={() => autoFitCards()}
          onToggleSnap={() => setSnapping((s) => (writePref("snap", !s), !s))}
          onToggleMinimap={() => setMinimap((m) => (writePref("minimap", !m), !m))}
        />
        {minimap && size.w > 0 && <Minimap items={items} vp={vp} size={size} onNavigate={navigate} registerSync={setMinimapSync} />}
        {railOpen && reviewBundle && (
          <Suspense fallback={null}>
            <CanvasReviewRail
              bundle={reviewBundle}
              items={items}
              readOnly={readOnly}
              onClose={() => setRailOpen(false)}
              onFocusItem={focusItemById}
              onAddNote={async (body, itemId) => {
                await ipc.canvasThreadAdd({ scopeKind, scopeId, itemId, kind: "feedback", body });
                await loadReview();
              }}
              onResolveThread={async (threadId, status) => {
                await ipc.canvasThreadResolve(threadId, status);
                await loadReview();
              }}
              onUpdateThread={async (threadId, body) => {
                await ipc.canvasThreadUpdate(threadId, body);
                await loadReview();
              }}
              onDeleteThread={async (threadId) => {
                await ipc.canvasThreadDelete(threadId);
                await loadReview();
              }}
              onDeleteThreads={async (threadIds) => {
                await Promise.all(threadIds.map((id) => ipc.canvasThreadDelete(id)));
                await loadReview();
              }}
              onDecide={async (status: CanvasReviewStatus, noteText: string) => {
                await ipc.canvasReviewDecide(scopeKind, scopeId, "", status, noteText || null);
                await loadReview();
              }}
            />
          </Suspense>
        )}
        <PromptDialog
          open={pinPrompt !== null}
          title="Add comment pin"
          description="Leave a note pinned to this spot on the canvas."
          placeholder="Write your comment…"
          confirmLabel="Add pin"
          multiline
          onCancel={() => setPinPrompt(null)}
          onSubmit={(text) => {
            const target = pinPrompt;
            setPinPrompt(null);
            if (!target) return;
            void ipc
              .canvasThreadAdd({
                scopeKind,
                scopeId,
                itemId: target.itemId,
                anchorX: target.ax,
                anchorY: target.ay,
                kind: "feedback",
                body: text,
              })
              .then(() => {
                setInspectorOpen(false);
                setRailOpen(true);
                return loadReview();
              })
              .catch((err) => setError(toAppError(err).message));
          }}
        />
        {lightboxIndex !== null && mediaAssets.length > 0 && (
          <Suspense fallback={null}>
            <MediaLightbox
              assets={mediaAssets}
              initialIndex={lightboxIndex}
              onClose={() => setLightboxIndex(null)}
              onAnnotate={
                readOnly
                  ? undefined
                  : (asset) => {
                      const match = items.find((i) => i.id === asset.blockId);
                      setLightboxIndex(null);
                      if (match && !match.locked) setAnnotateTarget(match);
                    }
              }
            />
          </Suspense>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/*,audio/*,video/*,application/pdf,*/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            const at = pendingAssetAt.current ?? undefined;
            pendingAssetAt.current = null;
            if (f) void addAsset(f, at);
          }}
        />
      </div>
      {(annotateTarget || paperTarget) && (
        <Suspense fallback={null}>
          <CanvasStudioModals
            annotateTarget={annotateTarget}
            paperTarget={paperTarget}
            scopeKind={scopeKind}
            scopeId={scopeId}
            canvas={canvas}
            itemsRef={itemsRef}
            topZ={topZ}
            loadReview={loadReview}
            onCloseAnnotate={() => setAnnotateTarget(null)}
            onClosePaper={() => setPaperTarget(null)}
          />
        </Suspense>
      )}
      {toolDrag && (
        <div
          className={`cv-drag-chip${toolDrag.world ? " ready" : ""}`}
          style={{ transform: `translate3d(${toolDrag.clientX + 12}px, ${toolDrag.clientY + 12}px, 0)` }}
          aria-hidden="true"
        >
          <CIcon name={toolDrag.spec.icon} size={14} />
          <span>{toolDrag.spec.label}</span>
        </div>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}

function EdgeEditor({
  editorRef,
  edge,
  transform,
  onLabel,
  onStyle,
  onDelete,
}: {
  editorRef: React.RefObject<HTMLDivElement | null>;
  edge: CanvasEdge;
  transform: string;
  onLabel: (label: string) => void;
  onStyle: (patch: Partial<EdgeStyle>) => void;
  onDelete: () => void;
}) {
  const st = edgeStyle(edge);
  const isCustomColor = !!st.color && !INK_SWATCHES.some((s) => s.id === st.color);
  const hasStyle = st.color !== null || st.width !== 1.5 || st.lineStyle !== "solid" || st.heads !== "end";
  return (
    <div ref={editorRef} className="cv-edge-editor" style={{ transform }} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
      <div className="cv-edge-row">
        <input
          type="text"
          aria-label="Arrow label"
          placeholder="Label"
          maxLength={200}
          defaultValue={edge.label}
          onBlur={(e) => e.currentTarget.value !== edge.label && onLabel(e.currentTarget.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
        <span className="cv-sep" aria-hidden="true" />
        {(
          [
            { id: "straight", label: "Straight arrow", icon: "edgeStraight" },
            { id: "curved", label: "Curved arrow", icon: "edgeCurved" },
            { id: "elbow", label: "Elbow arrow", icon: "edgeElbow" },
          ] as const
        ).map((r) => (
          <button
            key={r.id}
            type="button"
            className={`cv-ink-chip cv-edge-btn${st.routing === r.id ? " on" : ""}`}
            title={r.label}
            aria-label={r.label}
            aria-pressed={st.routing === r.id}
            onClick={() => onStyle({ routing: r.id })}
          >
            <Icon name={r.icon} size={15} />
          </button>
        ))}
        <span className="cv-sep" aria-hidden="true" />
        {(
          [
            { id: "solid", label: "Solid line", dash: undefined },
            { id: "dashed", label: "Dashed line", dash: "4 3" },
            { id: "dotted", label: "Dotted line", dash: "1.5 3" },
          ] as const
        ).map((ls) => (
          <button
            key={ls.id}
            type="button"
            className={`cv-ink-chip cv-edge-btn${st.lineStyle === ls.id ? " on" : ""}`}
            title={ls.label}
            aria-label={ls.label}
            aria-pressed={st.lineStyle === ls.id}
            onClick={() => onStyle({ lineStyle: ls.id, dashed: ls.id === "dashed" })}
          >
            <svg width="16" height="12" viewBox="0 0 16 12" aria-hidden="true">
              <line
                x1="1"
                y1="6"
                x2="15"
                y2="6"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap={ls.id === "dotted" ? "round" : "butt"}
                strokeDasharray={ls.dash}
              />
            </svg>
          </button>
        ))}
        <span className="cv-sep" aria-hidden="true" />
        {(
          [
            { id: "end", label: "One-way arrow", glyph: "→" },
            { id: "both", label: "Two-way arrow", glyph: "↔" },
            { id: "none", label: "Line (no arrowhead)", glyph: "—" },
          ] as const
        ).map((h) => (
          <button
            key={h.id}
            type="button"
            className={`cv-ink-chip cv-edge-btn${st.heads === h.id ? " on" : ""}`}
            title={h.label}
            aria-label={h.label}
            aria-pressed={st.heads === h.id}
            onClick={() => onStyle({ heads: h.id })}
          >
            <span aria-hidden="true">{h.glyph}</span>
          </button>
        ))}
        <button type="button" className="icon-btn" aria-label="Delete arrow" title="Delete arrow" onClick={onDelete}>
          <Icon name="close" />
        </button>
      </div>
      <div className="cv-edge-row cv-edge-style-row">
        <span className="cv-swatches" role="group" aria-label="Arrow color">
          <button
            type="button"
            className={`cv-swatch cv-swatch-default${st.color === null ? " on" : ""}`}
            title="Default color"
            aria-label="Default arrow color"
            aria-pressed={st.color === null}
            onClick={() => onStyle({ color: null })}
          />
          {INK_SWATCHES.map((s) => (
            <button
              key={s.id}
              type="button"
              className={`cv-swatch${st.color === s.id ? " on" : ""}`}
              style={{ background: s.id === "ink" ? "var(--fg)" : s.id }}
              title={s.label}
              aria-label={`Arrow color ${s.label}`}
              aria-pressed={st.color === s.id}
              onClick={() => onStyle({ color: s.id })}
            />
          ))}
          <CustomColor
            value={isCustomColor ? st.color : null}
            fallback={st.color && st.color !== "ink" ? st.color : "#3d63f0"}
            label="Custom arrow color"
            onChange={(next) => onStyle({ color: next })}
          />
        </span>
        <span className="cv-sep" aria-hidden="true" />
        <span className="cv-edge-widths" role="group" aria-label="Arrow thickness">
          {([1.5, ...BRUSH_WIDTHS] as const).map((w) => {
            const meta = w === 1.5 ? { label: "Thin", dot: 3 } : BRUSH_WIDTH_META[w];
            return (
              <button
                key={w}
                type="button"
                className={`cv-ink-chip cv-edge-btn${st.width === w ? " on" : ""}`}
                title={`${meta.label} (${w}px)`}
                aria-label={`${meta.label} thickness`}
                aria-pressed={st.width === w}
                onClick={() => onStyle({ width: w })}
              >
                <span
                  className="cv-width-dot"
                  style={{ width: meta.dot + 2, height: meta.dot + 2 }}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </span>
        {hasStyle && (
          <button
            type="button"
            className="cv-ink-chip cv-edge-reset"
            title="Reset arrow style"
            onClick={() => onStyle({ color: null, width: 1.5, lineStyle: "solid", dashed: false, heads: "end" })}
          >
            Reset
          </button>
        )}
      </div>
    </div>
  );
}

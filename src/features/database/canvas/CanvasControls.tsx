import { ColorPicker } from "../../../components/ColorPicker";
import { Icon, type IconName } from "../../../components/Icon";
import { createContext, Fragment, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ContextMenu, type MenuItem } from "../../../components/ContextMenu";
import { type Align, type Box, bounds, type Viewport } from "./viewport";

const CANVAS_ICONS = {
  "select": "cursor",
  "hand": "hand",
  "note": "stickyNote",
  "image": "image",
  "undo": "undo",
  "redo": "redo",
  "minus": "minus",
  "plus": "plus",
  "fit": "fit",
  "focus": "focus",
  "map": "minimap",
  "alignLeft": "alignObjectsLeft",
  "alignCenter": "alignObjectsCenter",
  "alignRight": "alignObjectsRight",
  "alignTop": "alignTop",
  "alignMiddle": "alignMiddle",
  "alignBottom": "alignBottom",
  "distributeX": "distributeX",
  "distributeY": "distributeY",
  "front": "front",
  "back": "sendBack",
  "duplicate": "duplicate",
  "trash": "trash",
  "palette": "palette",
  "page": "page",
  "snap": "snap",
  "pen": "canvas",
  "frame": "marquee",
  "paper": "page",
  "close": "close",
  "eraser": "eraser",
  "lasso": "lasso",
  "group": "group",
  "ungroup": "ungroup",
  "lock": "lock",
  "unlock": "unlock",
  "text": "text",
  "shapes": "corner-sharp",
  "inspect": "gear"
} as const satisfies Record<string, IconName>;

export type CanvasIconName = keyof typeof CANVAS_ICONS | "wand";

export function CIcon({ name, size = 16 }: { name: CanvasIconName; size?: number }) {
  if (name === "wand") {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.5 13.5 10 6" />
        <path d="m8.2 4.2 1.8 1.8" />
        <path d="M12 2v2M11 3h2M13.5 7.5v1.6M12.7 8.3h1.6M5.5 2.5v1.6M4.7 3.3h1.6" />
      </svg>
    );
  }
  return <Icon name={CANVAS_ICONS[name]} size={size} />;
}

/** A palette button beside the presets that opens the themed ColorPicker modal. */
export function CustomColor({ value, onChange, label = "Custom note color", fallback = "#fff4b8" }: { value: string | null; onChange: (c: string) => void; label?: string; fallback?: string }) {
  const hex = value && /^#[0-9a-f]{6}$/i.test(value) ? value : null;
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`cv-tool cv-custom${hex ? " on" : ""}`}
        title={label}
        aria-label={label}
        style={hex ? ({ "--custom": hex } as React.CSSProperties) : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
      >
        <CIcon name="palette" />
      </button>
      {open && (
        <ColorPicker
          title={label}
          hint="Applies to the active tool or selection"
          initial={hex ?? fallback}
          onUse={(next) => onChange(next.toLowerCase())}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** The pills live inside the board, which starts selecting or panning on any press; keep presses on a control to the control. */
const own = {
  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
  onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
  onContextMenu: (e: React.MouseEvent) => e.stopPropagation(),
};

export type ToolDragKind = "note" | "paper" | "frame" | "image" | "page";

export interface ToolDragSpec {
  kind: ToolDragKind;
  icon: CanvasIconName;
  label: string;
  /** World-space footprint shown on the board while dragging over it. */
  size?: { w: number; h: number };
  onDrop: (worldAt: { x: number; y: number }, clientAt: { x: number; y: number }) => void;
}

export type StartToolDrag = (spec: ToolDragSpec, e: React.PointerEvent, onActivate: () => void) => void;

const ToolDragContext = createContext<StartToolDrag | null>(null);
export const ToolDragProvider = ToolDragContext.Provider;
export const useStartToolDrag = () => useContext(ToolDragContext);

export function Tool({ icon, label, hint, on, disabled, drag, onClick, children }: { icon: CanvasIconName; label: string; hint?: string; on?: boolean; disabled?: boolean; drag?: ToolDragSpec; onClick: () => void; children?: React.ReactNode }) {
  const startDrag = useStartToolDrag();
  const suppressClick = useRef(false);
  const canDrag = !!drag && !disabled && !!startDrag;
  return (
    <button
      type="button"
      className={`cv-tool${on ? " on" : ""}${canDrag ? " cv-tool-draggable" : ""}`}
      aria-label={hint ? `${label} (${hint})` : label}
      title={hint ? `${label} (${hint})` : label}
      aria-pressed={on}
      disabled={disabled}
      onPointerDown={
        canDrag
          ? (e) => {
              if (e.button !== 0) return;
              suppressClick.current = false;
              startDrag(drag, e, () => {
                suppressClick.current = true;
              });
            }
          : undefined
      }
      onClick={() => {
        if (suppressClick.current) {
          suppressClick.current = false;
          return;
        }
        onClick();
      }}
    >
      <CIcon name={icon} />
      {children}
    </button>
  );
}

export type CanvasTool = "select" | "hand" | "pen" | "highlighter" | "eraser" | "lasso" | "laser" | "shape" | "frame";

/** The floating tool pill: choose Select, Hand, Ink, Frame, add things, undo and redo. */
export function ToolPill({ tool, onTool, readOnly, canUndo, canRedo, subbarOpen, onNote, onText, onPaper, onDropPaper, onDropFrame, onImage, extraTools, onUndo, onRedo }: {
  tool: CanvasTool;
  onTool: (t: CanvasTool) => void;
  readOnly: boolean;
  canUndo: boolean;
  canRedo: boolean;
  subbarOpen?: boolean;
  onNote: (at?: { x: number; y: number }) => void;
  onText?: (at?: { x: number; y: number }) => void;
  onPaper?: () => void;
  onDropPaper?: (at: { x: number; y: number }) => void;
  onDropFrame?: (at: { x: number; y: number }) => void;
  onImage: (at?: { x: number; y: number }) => void;
  /** Source-specific tools placed after Note and Image. */
  extraTools?: React.ReactNode;
  onUndo: () => void;
  onRedo: () => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const [availW, setAvailW] = useState<number>(960);

  useEffect(() => {
    const parent = barRef.current?.parentElement;
    if (!parent) return;
    const measure = () => {
      const pw = parent.clientWidth || window.innerWidth;
      const zoomW = parent.querySelector<HTMLElement>(".cv-zoom-pill")?.offsetWidth ?? 220;
      const minimapEl = parent.querySelector<Element>(".cv-minimap");
      const minimapW = minimapEl && getComputedStyle(minimapEl).display !== "none" ? Math.round(minimapEl.getBoundingClientRect().width) : 0;
      if (pw <= 1040) {
        const besideZoom = pw - zoomW - 42;
        setAvailW(besideZoom >= 280 ? besideZoom : Math.max(220, pw - 28));
      } else {
        const maxSide = Math.max(minimapW, zoomW);
        setAvailW(Math.max(220, pw - (maxSide + 28) * 2));
      }
    };
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(parent);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  type ToolGroup = { id: string; width: number; count: number; node: React.ReactNode };
  const groups: ToolGroup[] = [
    {
      id: "nav",
      width: 62,
      count: 2,
      node: (
        <span className="cv-selbar-group">
          <Tool icon="select" label="Select" hint="V" on={tool === "select"} onClick={() => onTool("select")} />
          <Tool icon="hand" label="Hand: drag to pan" hint="H" on={tool === "hand"} onClick={() => onTool("hand")} />
        </span>
      ),
    },
  ];
  if (!readOnly) {
    const createCount = 3 + (onText ? 1 : 0) + (onPaper ? 1 : 0) + (extraTools ? 1 : 0);
    groups.push(
      {
        id: "ink",
        width: 126,
        count: 4,
        node: (
          <span className="cv-selbar-group">
            <Tool icon="pen" label="Pen" hint="P" on={tool === "pen" || tool === "highlighter" || tool === "laser"} onClick={() => onTool(tool === "pen" || tool === "highlighter" || tool === "laser" ? "select" : "pen")} />
            <Tool icon="shapes" label="Shapes" hint="S" on={tool === "shape"} onClick={() => onTool(tool === "shape" ? "select" : "shape")} />
            <Tool icon="lasso" label="Lasso select" hint="L" on={tool === "lasso"} onClick={() => onTool(tool === "lasso" ? "select" : "lasso")} />
            <Tool icon="eraser" label="Eraser" hint="E" on={tool === "eraser"} onClick={() => onTool(tool === "eraser" ? "select" : "eraser")} />
          </span>
        ),
      },
      {
        id: "create",
        width: createCount * 30 + Math.max(0, createCount - 1) * 2,
        count: createCount,
        node: (
          <span className="cv-selbar-group">
            {onText && (
              <Tool
                icon="text"
                label="Add text box"
                hint="T"
                drag={{ kind: "note", icon: "text", label: "Text box", size: { w: 220, h: 64 }, onDrop: (at) => onText(at) }}
                onClick={() => onText()}
              />
            )}
            <Tool
              icon="note"
              label="Add note"
              hint="N"
              drag={{ kind: "note", icon: "note", label: "Note", size: { w: 200, h: 120 }, onDrop: (at) => onNote(at) }}
              onClick={() => onNote()}
            />
            {onPaper && (
              <Tool
                icon="paper"
                label="Add paper sheet"
                drag={onDropPaper ? { kind: "paper", icon: "paper", label: "Dot paper", size: { w: 280, h: 380 }, onDrop: onDropPaper } : undefined}
                onClick={onPaper}
              />
            )}
            <Tool
              icon="frame"
              label="Add frame"
              hint="F"
              on={tool === "frame"}
              drag={onDropFrame ? { kind: "frame", icon: "frame", label: "Frame", size: { w: 640, h: 440 }, onDrop: onDropFrame } : undefined}
              onClick={() => onTool(tool === "frame" ? "select" : "frame")}
            />
            <Tool
              icon="image"
              label="Add image or asset"
              hint="I"
              drag={{ kind: "image", icon: "image", label: "Image or asset", size: { w: 320, h: 240 }, onDrop: (at) => onImage(at) }}
              onClick={() => onImage()}
            />
            {extraTools}
          </span>
        ),
      },
      {
        id: "history",
        width: 62,
        count: 2,
        node: (
          <span className="cv-selbar-group">
            <Tool icon="undo" label="Undo" hint="Ctrl+Z" disabled={!canUndo} onClick={onUndo} />
            <Tool icon="redo" label="Redo" hint="Ctrl+Shift+Z" disabled={!canRedo} onClick={onRedo} />
          </span>
        ),
      },
    );
  }

  const { top, bottom } = partitionSelectionGroups(groups, availW, 0, 6);

  const renderRow = (list: readonly ToolGroup[]) =>
    list.map((g, idx) => (
      <Fragment key={g.id}>
        {idx > 0 && <span className="cv-sep" aria-hidden="true" />}
        {g.node}
      </Fragment>
    ));

  return (
    <div
      ref={barRef}
      className={`cv-pill cv-tools${bottom.length > 0 ? " is-split" : ""}`}
      role="toolbar"
      aria-label="Canvas tools"
      style={{ maxWidth: `${availW}px` }}
      data-tooltip-side={subbarOpen ? "below" : undefined}
      data-tooltip-fallback-gap={subbarOpen ? "52" : undefined}
      {...own}
    >
      {bottom.length > 0 ? (
        <>
          <span className="cv-tools-row">{renderRow(top)}</span>
          <span className="cv-tools-row">{renderRow(bottom)}</span>
        </>
      ) : (
        renderRow(top)
      )}
    </div>
  );
}

/** Zoom out, the zoom readout with its menu, zoom in, and a one-click "fit everything". */
export function ZoomPill({ zoom, hasSelection, snapping, minimap, readOnly, onZoomOut, onZoomIn, onZoomTo, onFit, onFitSelection, onAutoFitCards, onToggleSnap, onToggleMinimap }: {
  zoom: number;
  hasSelection: boolean;
  snapping: boolean;
  minimap: boolean;
  readOnly?: boolean;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onZoomTo: (k: number) => void;
  onFit: () => void;
  onFitSelection: () => void;
  onAutoFitCards?: () => void;
  onToggleSnap: () => void;
  onToggleMinimap: () => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLButtonElement>(null);
  const autoFitLabel = hasSelection ? "Auto-fit selected cards" : "Auto-fit cards";
  const items: MenuItem[] = [
    { label: "Zoom to fit (Shift+1)", onSelect: onFit },
    { label: "Zoom to selection (Shift+2)", onSelect: onFitSelection, disabled: !hasSelection },
    ...(!readOnly && onAutoFitCards ? [{ label: autoFitLabel, onSelect: onAutoFitCards }] : []),
    { label: "Zoom to 50%", onSelect: () => onZoomTo(0.5), separated: true },
    { label: "Zoom to 100% (Shift+0)", onSelect: () => onZoomTo(1) },
    { label: "Zoom to 200%", onSelect: () => onZoomTo(2) },
    { label: `${snapping ? "Turn off" : "Turn on"} alignment guides`, onSelect: onToggleSnap, separated: true },
    { label: `${minimap ? "Hide" : "Show"} minimap`, onSelect: onToggleMinimap },
  ];
  return (
    <div className="cv-pill cv-zoom-pill" role="toolbar" aria-label="Zoom" {...own}>
      <Tool icon="minus" label="Zoom out" hint="Ctrl+-" onClick={onZoomOut} />
      <button
        ref={ref}
        type="button"
        className="cv-readout"
        aria-haspopup="menu"
        aria-expanded={!!menu}
        title="Zoom options (middle-click to reset to 100%)"
        onMouseDown={(e) => {
          if (e.button === 1) e.preventDefault();
        }}
        onAuxClick={(e) => {
          if (e.button === 1) {
            e.preventDefault();
            e.stopPropagation();
            onZoomTo(1);
          }
        }}
        onClick={() => {
          if (!ref.current) return;
          const pill = ref.current.closest<HTMLElement>(".cv-zoom-pill") ?? ref.current;
          const r = pill.getBoundingClientRect();
          setMenu({ x: r.left, y: r.top - 8 });
        }}
      >
        {Math.round(zoom * 100)}%
      </button>
      <Tool icon="plus" label="Zoom in" hint="Ctrl++" onClick={onZoomIn} />
      <span className="cv-sep" aria-hidden="true" />
      <Tool icon="fit" label="Fit canvas to view" hint="Shift+1" onClick={onFit} />
      <Tool icon="map" label={minimap ? "Hide minimap" : "Show minimap"} on={minimap} onClick={onToggleMinimap} />
      {!readOnly && onAutoFitCards && (
        <>
          <span className="cv-sep" aria-hidden="true" />
          <Tool icon="wand" label={autoFitLabel} onClick={onAutoFitCards} />
        </>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} placement="above" items={items} onClose={() => setMenu(null)} />}
    </div>
  );
}

const ALIGN: { how: Align; icon: CanvasIconName; label: string }[] = [
  { how: "left", icon: "alignLeft", label: "Align left" },
  { how: "center", icon: "alignCenter", label: "Align horizontal centers" },
  { how: "right", icon: "alignRight", label: "Align right" },
  { how: "top", icon: "alignTop", label: "Align top" },
  { how: "middle", icon: "alignMiddle", label: "Align vertical centers" },
  { how: "bottom", icon: "alignBottom", label: "Align bottom" },
];

const PILL_PAD = 20;
const SEP_W = 14;

export function partitionSelectionGroups<T extends { id: string; width: number; count?: number }>(
  groups: readonly T[],
  availableWidth: number,
  extraSplit = 0,
  minBottomItems = 0,
): { top: T[]; bottom: T[] } {
  const rowWidth = (list: readonly T[]) =>
    list.length === 0 ? 0 : PILL_PAD + list.reduce((sum, g) => sum + g.width, 0) + (list.length - 1) * SEP_W;
  const itemCount = (list: readonly T[]) => list.reduce((sum, g) => sum + (g.count ?? 1), 0);

  if (groups.length <= 1 || (extraSplit === 0 && rowWidth(groups) <= availableWidth)) {
    return { top: [...groups], bottom: [] };
  }

  const top = groups.slice(0, -1);
  const bottom = [groups[groups.length - 1]];
  while (top.length > 1 && itemCount(bottom) < minBottomItems) {
    const moved = top.pop();
    if (moved) bottom.unshift(moved);
  }
  while (top.length > 1 && rowWidth(top) > availableWidth) {
    const moved = top.pop();
    if (moved) bottom.unshift(moved);
  }
  for (let i = 0; i < extraSplit && top.length > 1; i++) {
    const moved = top.pop();
    if (moved) bottom.unshift(moved);
  }
  return { top, bottom };
}

/** What can be done to the current selection, shown above the board while something is selected. */
export function SelectionBar({ count, onlyNote, color, colors, readOnly, allLocked, hasGrouped, canDuplicate, canDelete, onAlign, onDistribute, onColor, onFront, onBack, onGroup, onUngroup, onToggleLock, onDuplicate, onDelete, onFitSelection, onInspect, onClearSelection }: {
  count: number;
  onlyNote: boolean;
  color: string | null;
  colors: readonly string[];
  readOnly?: boolean;
  allLocked?: boolean;
  hasGrouped?: boolean;
  canDuplicate: boolean;
  canDelete: boolean;
  onAlign: (how: Align) => void;
  onDistribute: (axis: "x" | "y") => void;
  onColor: (c: string) => void;
  onFront: () => void;
  onBack: () => void;
  onGroup?: () => void;
  onUngroup?: () => void;
  onToggleLock?: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onFitSelection: () => void;
  onInspect?: () => void;
  onClearSelection?: () => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const alignBtnRef = useRef<HTMLButtonElement>(null);
  const [alignMenu, setAlignMenu] = useState<{ x: number; y: number } | null>(null);
  const [availW, setAvailW] = useState<number>(960);
  const [centerX, setCenterX] = useState<number | null>(null);
  const measureRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const el = barRef.current;
    const parent = el?.parentElement;
    if (!parent) return;
    const boardPage = parent.closest<HTMLElement>(".board-page");
    const headerEl = boardPage?.querySelector<HTMLElement>(":scope > .board-header") ?? null;
    const topRightEl = parent.querySelector<HTMLElement>(".cv-top-right");

    const measure = () => {
      const parentRect = parent.getBoundingClientRect();
      const pw = parent.clientWidth || window.innerWidth;
      const EDGE_GAP = 12;
      const headerRect = headerEl ? headerEl.getBoundingClientRect() : null;
      const leftReserve =
        headerRect && headerRect.width > 0 ? Math.max(14, Math.ceil(headerRect.right - parentRect.left) + EDGE_GAP) : 14;
      const rightRect = topRightEl ? topRightEl.getBoundingClientRect() : null;
      const rightReserve =
        rightRect && rightRect.width > 0 ? Math.max(14, Math.ceil(parentRect.right - rightRect.left) + EDGE_GAP) : 14;
      const freeW = Math.max(160, pw - leftReserve - rightReserve);

      setCenterX(leftReserve + freeW / 2);
      setAvailW(freeW);
    };
    measureRef.current = measure;
    measure();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(parent);
    if (headerEl) ro?.observe(headerEl);
    if (topRightEl) ro?.observe(topRightEl);
    window.addEventListener("resize", measure);
    return () => {
      measureRef.current = null;
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const trailingCount =
    (!readOnly ? (onToggleLock ? 1 : 0) + 2 : 0) +
    (canDuplicate ? 1 : 0) +
    (canDelete ? 1 : 0) +
    (onClearSelection ? 1 : 0);

  const metaCount = 1 + (onInspect ? 1 : 0) + (!readOnly && count > 1 && onGroup ? 1 : 0) + (!readOnly && hasGrouped && onUngroup ? 1 : 0);

  type SelGroup = { id: string; width: number; node: React.ReactNode };
  const groups: SelGroup[] = [
    {
      id: "count",
      width: Math.max(96, `${count} selected`.length * 8.5 + 24),
      node: <span className="cv-count">{count} selected</span>,
    },
  ];
  const alignMenuItems: MenuItem[] = [
    ...ALIGN.map((a) => ({ label: a.label, onSelect: () => onAlign(a.how) })),
    ...(count > 2
      ? [
          { label: "Space evenly across", onSelect: () => onDistribute("x"), separated: true },
          { label: "Space evenly down", onSelect: () => onDistribute("y") },
        ]
      : []),
  ];

  if (count > 1 && !readOnly) {
    groups.push({
      id: "align",
      width: 68,
      node: (
        <button
          ref={alignBtnRef}
          type="button"
          className="cv-align-btn"
          aria-haspopup="menu"
          aria-expanded={!!alignMenu}
          title="Align and distribute"
          onClick={() => {
            if (!alignBtnRef.current) return;
            const r = alignBtnRef.current.getBoundingClientRect();
            setAlignMenu({ x: r.left, y: r.bottom + 6 });
          }}
        >
          <CIcon name="alignLeft" size={14} />
          <span>Align</span>
        </button>
      ),
    });
  }
  if (onlyNote) {
    groups.push({
      id: "colors",
      width: colors.length * 18 + 22 + colors.length * 4 + 8,
      node: (
        <span className="cv-swatches" role="group" aria-label="Note color">
          {colors.map((c) => (
            <button key={c} type="button" className={`cv-swatch tone-${c}${color === c ? " on" : ""}`} aria-label={c} aria-pressed={color === c} onClick={() => onColor(c)} />
          ))}
          <CustomColor value={color} onChange={onColor} />
        </span>
      ),
    });
  }
  groups.push({
    id: "meta",
    width: metaCount * 30 + Math.max(0, metaCount - 1) * 2,
    node: (
      <span className="cv-selbar-group">
        <Tool icon="focus" label="Zoom to selection" hint="Shift+2" onClick={onFitSelection} />
        {onInspect && <Tool icon="inspect" label="Inspect selection" hint="Ctrl+I" onClick={onInspect} />}
        {!readOnly && count > 1 && onGroup && <Tool icon="group" label="Group selection" hint="Ctrl+G" onClick={onGroup} />}
        {!readOnly && hasGrouped && onUngroup && <Tool icon="ungroup" label="Ungroup" hint="Ctrl+Shift+G" onClick={onUngroup} />}
      </span>
    ),
  });
  if (trailingCount > 0) {
    groups.push({
      id: "trailing",
      width: trailingCount * 30 + Math.max(0, trailingCount - 1) * 2,
      node: (
        <span className="cv-selbar-group">
          {!readOnly && (
            <>
              {onToggleLock && <Tool icon={allLocked ? "unlock" : "lock"} label={allLocked ? "Unlock" : "Lock"} hint="Ctrl+Shift+L" on={allLocked} onClick={onToggleLock} />}
              <Tool icon="front" label="Bring forward" hint="]" onClick={onFront} />
              <Tool icon="back" label="Send backward" hint="[" onClick={onBack} />
            </>
          )}
          {canDuplicate && <Tool icon="duplicate" label="Duplicate" hint="Ctrl+D" onClick={onDuplicate} />}
          {canDelete && <Tool icon="trash" label="Delete" hint="Delete" onClick={onDelete} />}
          {onClearSelection && <Tool icon="close" label="Clear selection" hint="Esc" onClick={onClearSelection} />}
        </span>
      ),
    });
  }

  useEffect(() => {
    measureRef.current?.();
  }, [count, onlyNote, readOnly, hasGrouped, canDuplicate, canDelete]);

  const renderRow = (list: readonly SelGroup[]) =>
    list.map((g, idx) => (
      <Fragment key={g.id}>
        {idx > 0 && <span className="cv-sep" aria-hidden="true" />}
        {g.node}
      </Fragment>
    ));

  return (
    <div
      ref={barRef}
      className="cv-pill cv-selbar"
      role="toolbar"
      aria-label="Selection"
      style={{ maxWidth: `${availW}px`, left: centerX !== null ? `${centerX}px` : undefined }}
      {...own}
    >
      {renderRow(groups)}
      {alignMenu && <ContextMenu x={alignMenu.x} y={alignMenu.y} items={alignMenuItems} onClose={() => setAlignMenu(null)} />}
    </div>
  );
}

const MAP_W = 176;
const MAP_H = 116;

function computeMinimapTransform(itemsBounds: Box | null, view: Box) {
  const all = itemsBounds ? (bounds([itemsBounds, view]) ?? view) : view;
  const pad = Math.max(all.w, all.h) * 0.06;
  const world = { x: all.x - pad, y: all.y - pad, w: all.w + pad * 2, h: all.h + pad * 2 };
  const scale = Math.min(MAP_W / world.w, MAP_H / world.h);
  const ox = (MAP_W - world.w * scale) / 2 - world.x * scale;
  const oy = (MAP_H - world.h * scale) / 2 - world.y * scale;
  return { scale, ox, oy };
}

/** A small overview of the whole board with the visible area outlined; click or drag to move there. */
export const Minimap = memo(function Minimap({
  items,
  vp,
  size,
  onNavigate,
  registerSync,
}: {
  items: (Box & { id: string; kind: string })[];
  vp: Viewport;
  size: { w: number; h: number };
  onNavigate: (worldX: number, worldY: number, smooth?: boolean) => void;
  registerSync?: (fn: ((nextVp: Viewport) => void) | null) => void;
}) {
  const itemsBounds = useMemo(() => bounds(items), [items]);
  const initialView: Box = { x: -vp.x / vp.k, y: -vp.y / vp.k, w: size.w / vp.k, h: size.h / vp.k };
  const initialTransform = computeMinimapTransform(itemsBounds, initialView);
  const transformRef = useRef(initialTransform);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const itemsBoundsRef = useRef(itemsBounds);
  itemsBoundsRef.current = itemsBounds;
  const vpRef = useRef(vp);

  const mapRef = useRef<SVGSVGElement>(null);
  const itemsGroupRef = useRef<SVGGElement>(null);
  const viewRectRef = useRef<SVGRectElement>(null);
  const dragging = useRef(false);
  const moved = useRef(false);
  const downPos = useRef<{ x: number; y: number } | null>(null);

  const syncDom = useCallback((nextVp: Viewport) => {
    vpRef.current = nextVp;
    const sz = sizeRef.current;
    if (sz.w <= 0 || sz.h <= 0) return;
    const nextView: Box = {
      x: -nextVp.x / nextVp.k,
      y: -nextVp.y / nextVp.k,
      w: sz.w / nextVp.k,
      h: sz.h / nextVp.k,
    };
    const nextT = computeMinimapTransform(itemsBoundsRef.current, nextView);
    const prevT = transformRef.current;
    const worldChanged =
      Math.abs(nextT.scale - prevT.scale) > 1e-9 ||
      Math.abs(nextT.ox - prevT.ox) > 1e-4 ||
      Math.abs(nextT.oy - prevT.oy) > 1e-4;
    transformRef.current = nextT;

    const vr = viewRectRef.current;
    if (vr) {
      vr.setAttribute("x", String(nextView.x * nextT.scale + nextT.ox));
      vr.setAttribute("y", String(nextView.y * nextT.scale + nextT.oy));
      vr.setAttribute("width", String(nextView.w * nextT.scale));
      vr.setAttribute("height", String(nextView.h * nextT.scale));
    }

    if (worldChanged && itemsGroupRef.current) {
      const children = itemsGroupRef.current.children;
      const list = itemsRef.current;
      const count = Math.min(children.length, list.length);
      for (let idx = 0; idx < count; idx++) {
        const i = list[idx];
        const rect = children[idx];
        rect.setAttribute("x", String(i.x * nextT.scale + nextT.ox));
        rect.setAttribute("y", String(i.y * nextT.scale + nextT.oy));
        rect.setAttribute("width", String(Math.max(2, i.w * nextT.scale)));
        rect.setAttribute("height", String(Math.max(2, i.h * nextT.scale)));
      }
    }
  }, []);

  useEffect(() => {
    if (!registerSync) return;
    registerSync(syncDom);
    return () => registerSync(null);
  }, [registerSync, syncDom]);

  useEffect(() => {
    syncDom(vpRef.current);
  }, [items, size.w, size.h, syncDom]);
  useEffect(() => {
    const el = mapRef.current;
    const host = el?.closest<HTMLElement>(".page-panes");
    if (!el || !host) return;
    const sync = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) host.style.setProperty("--cv-minimap-h", `${h}px`);
    };
    sync();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      host.style.removeProperty("--cv-minimap-h");
    };
  }, []);
  const go = (e: React.PointerEvent<SVGSVGElement>, smooth: boolean) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = transformRef.current;
    onNavigate((e.clientX - r.left - t.ox) / t.scale, (e.clientY - r.top - t.oy) / t.scale, smooth);
  };
  return (
    <svg
      ref={mapRef}
      className="cv-minimap"
      width={MAP_W}
      height={MAP_H}
      role="img"
      aria-label="Minimap of the canvas"
      onPointerDown={(e) => {
        e.stopPropagation();
        dragging.current = true;
        moved.current = false;
        downPos.current = { x: e.clientX, y: e.clientY };
        e.currentTarget.setPointerCapture(e.pointerId);
        go(e, true);
      }}
      onPointerMove={(e) => {
        if (!dragging.current) return;
        if (!moved.current) {
          if (downPos.current && Math.hypot(e.clientX - downPos.current.x, e.clientY - downPos.current.y) < 3) return;
          moved.current = true;
        }
        go(e, false);
      }}
      onPointerUp={() => {
        dragging.current = false;
        moved.current = false;
        downPos.current = null;
      }}
      onPointerCancel={() => {
        dragging.current = false;
        moved.current = false;
        downPos.current = null;
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <g ref={itemsGroupRef}>
        {items.map((i) => (
          <rect
            key={i.id}
            className={`cv-map-item ${i.kind}`}
            x={i.x * initialTransform.scale + initialTransform.ox}
            y={i.y * initialTransform.scale + initialTransform.oy}
            width={Math.max(2, i.w * initialTransform.scale)}
            height={Math.max(2, i.h * initialTransform.scale)}
            rx={1.5}
          />
        ))}
      </g>
      <rect
        ref={viewRectRef}
        className="cv-map-view"
        x={initialView.x * initialTransform.scale + initialTransform.ox}
        y={initialView.y * initialTransform.scale + initialTransform.oy}
        width={initialView.w * initialTransform.scale}
        height={initialView.h * initialTransform.scale}
        rx={2}
      />
    </svg>
  );
}, (a, b) => a.items === b.items && a.size.w === b.size.w && a.size.h === b.size.h && a.onNavigate === b.onNavigate && a.registerSync === b.registerSync);

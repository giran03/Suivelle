import { type CSSProperties, memo, useEffect, useMemo, useState } from "react";
import { ColorPicker } from "../../../components/ColorPicker";
import { Icon } from "../../../components/Icon";
import { GoogleFontPicker } from "../../../components/GoogleFontPicker";
import { parseGoogleFontValue, toGoogleFontValue } from "../../../lib/googleFonts";
import { useWorkspace } from "../../../stores/workspace";
import type { CanvasItem, CanvasOp } from "../../../types";
import { PAPER_DIMS, type PaperSize, type PaperTemplate, type PaperTone } from "../../ink/inkEngine";
import { parseJsonObj } from "./CanvasNode";
import { getFrameMediaHashes, isFrameAutoColor, useAutoColorForKey } from "./autoColor";
import { groupToneColor, outlineItemLabel, parseItemGroupId } from "./canvasVisibility";
import {
  applyStylePatchToItem,
  CANVAS_MAX_COORD,
  CANVAS_MAX_SIZE,
  CANVAS_MIN_SIZE,
  type CanvasItemStyle,
  type CanvasItemStylePatch,
  type CardBorderStyle,
  type CardFontFamily,
  type CardFontWeight,
  type CardImageFit,
  type CardRadius,
  type CardShadow,
  type CardTextAlign,
  clampNumber,
  clearItemStyle,
  defaultStyleForItem,
  hasCustomStyle,
  isValidHexColor,
  MEDIA_KINDS,
  MIXED,
  NOTE_TONE_HEX,
  parseItemStyle,
  patchItemMeta,
  resolveRadiusPx,
  sharedValue,
  TEXT_BEARING_KINDS,
} from "./itemStyle";
import type { Align } from "./viewport";

const KIND_LABELS: Record<string, string> = {
  page: "Page",
  record: "Record",
  note: "Note",
  question: "Question",
  frame: "Frame",
  image: "Image",
  sketch: "Sketch",
  asset: "Asset",
  paper: "Paper",
  link: "Link",
  ink: "Ink",
};

const BG_SWATCHES: { id: string; hex: string; label: string }[] = [
  { id: "yellow", hex: NOTE_TONE_HEX.yellow, label: "Warm yellow" },
  { id: "blue", hex: NOTE_TONE_HEX.blue, label: "Soft blue" },
  { id: "green", hex: NOTE_TONE_HEX.green, label: "Soft green" },
  { id: "pink", hex: NOTE_TONE_HEX.pink, label: "Soft pink" },
  { id: "paper", hex: "#ffffff", label: "White" },
  { id: "slate", hex: "#1c2029", label: "Slate" },
];

const BORDER_SWATCHES: { id: string; hex: string; label: string }[] = [
  { id: "blue", hex: "#4c8bf5", label: "Blue" },
  { id: "violet", hex: "#8a42c4", label: "Violet" },
  { id: "green", hex: "#39a86d", label: "Green" },
  { id: "amber", hex: "#e5b822", label: "Amber" },
  { id: "rose", hex: "#e06c9f", label: "Rose" },
  { id: "slate", hex: "#5f6878", label: "Slate" },
];

const TEXT_SWATCHES: { id: string; hex: string; label: string }[] = [
  { id: "ink", hex: "#1b1f27", label: "Ink" },
  { id: "charcoal", hex: "#2b2a24", label: "Charcoal" },
  { id: "slate", hex: "#5f6878", label: "Muted slate" },
  { id: "paper", hex: "#fdfcf8", label: "Paper white" },
  { id: "accent", hex: "#385bdd", label: "Sapphire" },
];

const FRAME_STYLE_PRESETS: { id: string; label: string; borderColor: string | null; bgColor: string | null }[] = [
  { id: "auto", label: "Auto", borderColor: "auto", bgColor: null },
  { id: "none", label: "No fill", borderColor: null, bgColor: "none" },
  { id: "blue", label: "Cool", borderColor: "#4c8bf5", bgColor: null },
  { id: "green", label: "Sage", borderColor: "#39a86d", bgColor: null },
  { id: "amber", label: "Warm", borderColor: "#e5b822", bgColor: null },
  { id: "rose", label: "Rose", borderColor: "#e06c9f", bgColor: null },
];

const NOTE_STYLE_PRESETS: { id: string; label: string; bgColor: string | null; borderColor: string | null }[] = [
  { id: "default", label: "Auto", bgColor: null, borderColor: null },
  { id: "none", label: "No fill", bgColor: "none", borderColor: null },
  { id: "yellow", label: "Warm", bgColor: NOTE_TONE_HEX.yellow, borderColor: null },
  { id: "blue", label: "Cool", bgColor: NOTE_TONE_HEX.blue, borderColor: null },
  { id: "green", label: "Sage", bgColor: NOTE_TONE_HEX.green, borderColor: null },
  { id: "slate", label: "Slate", bgColor: "#1c2029", borderColor: "#343a48" },
];

const FONT_OPTIONS: { value: CardFontFamily; label: string }[] = [
  { value: "sans", label: "Sans" },
  { value: "serif", label: "Serif" },
  { value: "mono", label: "Mono" },
  { value: "display", label: "Display" },
];

const SIZE_PRESETS = [12, 14, 16, 20, 24, 32] as const;

const WEIGHT_OPTIONS: { value: CardFontWeight; label: string }[] = [
  { value: 400, label: "Regular" },
  { value: 500, label: "Medium" },
  { value: 600, label: "Semibold" },
  { value: 700, label: "Bold" },
];

const LINE_HEIGHT_OPTIONS: { value: number; label: string }[] = [
  { value: 1.25, label: "Compact" },
  { value: 1.45, label: "Normal" },
  { value: 1.7, label: "Relaxed" },
];

const BORDER_STYLES: { value: CardBorderStyle; label: string }[] = [
  { value: "solid", label: "Solid" },
  { value: "dashed", label: "Dashed" },
  { value: "dotted", label: "Dotted" },
  { value: "none", label: "None" },
];

const RADIUS_PRESETS: { value: CardRadius; label: string; px: number }[] = [
  { value: "sharp", label: "Sharp", px: 4 },
  { value: "soft", label: "Soft", px: 10 },
  { value: "round", label: "Round", px: 16 },
  { value: "pill", label: "Pill", px: 24 },
];

const SHADOW_OPTIONS: { value: CardShadow; label: string }[] = [
  { value: "none", label: "Flat" },
  { value: "soft", label: "Soft" },
  { value: "elevated", label: "Elevated" },
];

const PAPER_TEMPLATES: PaperTemplate[] = ["dot", "grid", "lined", "cornell", "isometric", "blank"];
const PAPER_SIZES: PaperSize[] = ["a4", "letter"];
const PAPER_TONES: PaperTone[] = ["auto", "white", "warm", "dark"];

const ALIGN_ACTIONS: { how: Align; icon: "alignObjectsLeft" | "alignObjectsCenter" | "alignObjectsRight" | "alignTop" | "alignMiddle" | "alignBottom"; label: string }[] = [
  { how: "left", icon: "alignObjectsLeft", label: "Align left" },
  { how: "center", icon: "alignObjectsCenter", label: "Align center" },
  { how: "right", icon: "alignObjectsRight", label: "Align right" },
  { how: "top", icon: "alignTop", label: "Align top" },
  { how: "middle", icon: "alignMiddle", label: "Align middle" },
  { how: "bottom", icon: "alignBottom", label: "Align bottom" },
];

function SwatchRow({
  label,
  value,
  swatches,
  pickerFallback,
  allowNone,
  noneLabel = "None",
  disabled,
  onPick,
  onReset,
}: {
  label: string;
  value: string | null | undefined | typeof MIXED;
  swatches: { id: string; hex: string; label: string }[];
  pickerFallback: string;
  allowNone?: boolean;
  noneLabel?: string;
  disabled: boolean;
  onPick: (hex: string) => void;
  onReset: () => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const currentHex = typeof value === "string" && isValidHexColor(value) ? value.toLowerCase() : null;
  const isMixed = value === MIXED;
  const isNone = !isMixed && value === "none";

  return (
    <div className="cv-insp-row">
      <div className="cv-insp-label-row">
        <span className="cv-insp-label">{label}</span>
        {isMixed ? (
          <span className="cv-insp-mixed">Mixed</span>
        ) : (
          value && (
            <button type="button" className="cv-insp-reset" disabled={disabled} onClick={onReset}>
              Reset
            </button>
          )
        )}
      </div>
      <div className="cv-insp-swatches">
        {allowNone && (
          <button
            type="button"
            className={`cv-insp-swatch cv-insp-swatch-none${isNone ? " on" : ""}`}
            title={noneLabel}
            aria-label={`${label}: ${noneLabel}`}
            aria-pressed={isNone}
            disabled={disabled}
            onClick={() => onPick("none")}
          />
        )}
        {swatches.map((s) => {
          const active = !isMixed && (currentHex === s.hex.toLowerCase() || value === s.id);
          return (
            <button
              key={s.id}
              type="button"
              className={`cv-insp-swatch${active ? " on" : ""}`}
              style={{ background: s.hex }}
              title={s.label}
              aria-label={`${label}: ${s.label}`}
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onPick(s.hex)}
            />
          );
        })}
        <button
          type="button"
          className={`cv-insp-swatch-custom${currentHex && !swatches.some((s) => s.hex.toLowerCase() === currentHex) ? " on" : ""}`}
          style={currentHex ? ({ "--custom": currentHex } as CSSProperties) : undefined}
          title={`Custom ${label.toLowerCase()}`}
          aria-label={`Custom ${label.toLowerCase()}`}
          disabled={disabled}
          onClick={() => setPickerOpen(true)}
        >
          <Icon name="palette" size={12} />
        </button>
      </div>
      {pickerOpen && (
        <ColorPicker
          title={`Custom ${label.toLowerCase()}`}
          hint="Applies to the current canvas selection"
          initial={currentHex ?? pickerFallback}
          onUse={(next) => onPick(next.toLowerCase())}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}

function Section({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className="cv-insp-section">
      <button type="button" className="cv-insp-sec-head" aria-expanded={open} onClick={onToggle}>
        <Icon name={open ? "chevronDown" : "chevron"} size={12} />
        <span>{title}</span>
      </button>
      {open && <div className="cv-insp-sec-body">{children}</div>}
    </section>
  );
}

export interface CanvasInspectorProps {
  items: readonly CanvasItem[];
  allItems: readonly CanvasItem[];
  readOnly: boolean;
  zoom: number;
  snapping: boolean;
  minimap: boolean;
  cardLabel: (card: unknown) => string;
  cardOf: (item: CanvasItem) => unknown;
  onClose: () => void;
  onCommitOps: (ops: CanvasOp[]) => void;
  onToggleLock: (targets?: CanvasItem[]) => void;
  onDuplicate: (targets?: CanvasItem[]) => void;
  onDelete: (targets?: CanvasItem[]) => void;
  onZoomToSelection: () => void;
  onToggleSnap: () => void;
  onToggleMinimap: () => void;
  onRestack: (dir: "forward" | "backward" | "front" | "back", targets?: CanvasItem[]) => void;
  onAlign: (how: Align) => void;
  onDistribute: (axis: "x" | "y") => void;
  onOpenItem: (item: CanvasItem) => void;
  onSelectItem?: (itemId: string) => void;
  onPreviewAsset: (item: CanvasItem) => void;
  onAnnotateAsset: (item: CanvasItem) => void;
  onFitFrameToChildren?: (frame: CanvasItem) => void;
}

export const CanvasInspector = memo(function CanvasInspector({
  items,
  allItems,
  readOnly,
  zoom,
  snapping,
  minimap,
  cardLabel,
  cardOf,
  onClose,
  onCommitOps,
  onToggleLock,
  onDuplicate,
  onDelete,
  onZoomToSelection,
  onToggleSnap,
  onToggleMinimap,
  onRestack,
  onAlign,
  onDistribute,
  onOpenItem,
  onSelectItem,
  onPreviewAsset,
  onAnnotateAsset,
  onFitFrameToChildren,
}: CanvasInspectorProps) {
const INSPECTOR_SECTIONS_KEY = "suivelle.canvas.inspectorSections";
const INSPECTOR_LOCK_RATIO_KEY = "suivelle.canvas.inspectorLockRatio";

function readInspectorSections() {
  const defaults = { surface: true, type: true, layout: true, specific: true };
  try {
    const raw = localStorage.getItem(INSPECTOR_SECTIONS_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw) as Partial<typeof defaults>;
    return {
      surface: typeof p.surface === "boolean" ? p.surface : true,
      type: typeof p.type === "boolean" ? p.type : true,
      layout: typeof p.layout === "boolean" ? p.layout : true,
      specific: typeof p.specific === "boolean" ? p.specific : true,
    };
  } catch {
    return defaults;
  }
}

  const [sections, setSections] = useState(readInspectorSections);
  const [lockRatio, setLockRatio] = useState(() => {
    try {
      return localStorage.getItem(INSPECTOR_LOCK_RATIO_KEY) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(INSPECTOR_SECTIONS_KEY, JSON.stringify(sections));
    } catch {
      // ignore storage errors
    }
  }, [sections]);
  useEffect(() => {
    try {
      localStorage.setItem(INSPECTOR_LOCK_RATIO_KEY, lockRatio ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [lockRatio]);

  const unlocked = useMemo(() => items.filter((i) => !i.locked), [items]);
  const single = items.length === 1 ? items[0] : null;
  const editable = !readOnly && unlocked.length > 0;
  const allLocked = items.length > 0 && unlocked.length === 0;
  const anyCustomStyle = useMemo(() => items.some((i) => hasCustomStyle(i)), [items]);

  const groupIndex = useMemo(() => {
    if (!single) return null;
    const targetGid = parseItemGroupId(single.metaJson);
    if (!targetGid) return null;
    const seen = new Set<string>();
    for (const item of allItems) {
      const gid = parseItemGroupId(item.metaJson);
      if (!gid || seen.has(gid)) continue;
      seen.add(gid);
      if (gid === targetGid) return seen.size;
    }
    return null;
  }, [allItems, single]);

  // Controlled text field drafts synced to single selected item.
  const singleMeta = useMemo(() => (single ? parseJsonObj(single.metaJson) : {}), [single]);
  const singleFrameAuto = !!single && isFrameAutoColor(single);
  const singleFrameMediaKey = useMemo(
    () => (single && single.kind === "frame" ? getFrameMediaHashes(single, allItems).join("|") : ""),
    [single, allItems],
  );
  const sampledFrameAccent = useAutoColorForKey(singleFrameMediaKey);
  const singleIsCard = single ? single.kind === "page" || single.kind === "record" : false;
  const singleIsMedia = single ? MEDIA_KINDS.has(single.kind) : false;
  const initialLabel = useMemo(() => {
    if (!single) return "";
    if (singleIsCard) return cardLabel(cardOf(single) ?? {}) || single.text || "";
    if (singleIsMedia) return typeof singleMeta.caption === "string" ? singleMeta.caption : "";
    return single.text;
  }, [single, singleIsCard, singleIsMedia, cardLabel, cardOf, singleMeta.caption]);

  const [labelDraft, setLabelDraft] = useState(initialLabel);
  const [linkUrlDraft, setLinkUrlDraft] = useState(typeof singleMeta.url === "string" ? singleMeta.url : "");
  const [linkTitleDraft, setLinkTitleDraft] = useState(typeof singleMeta.title === "string" ? singleMeta.title : "");
  const [geomDraft, setGeomDraft] = useState<{ x: string; y: string; w: string; h: string }>({
    x: "",
    y: "",
    w: "",
    h: "",
  });

  useEffect(() => {
    setLabelDraft(initialLabel);
    setLinkUrlDraft(typeof singleMeta.url === "string" ? singleMeta.url : "");
    setLinkTitleDraft(typeof singleMeta.title === "string" ? singleMeta.title : "");
    if (single) {
      setGeomDraft({
        x: String(Math.round(single.x)),
        y: String(Math.round(single.y)),
        w: String(Math.round(single.w)),
        h: String(Math.round(single.h)),
      });
    }
  }, [single?.id, single?.x, single?.y, single?.w, single?.h, initialLabel, singleMeta.url, singleMeta.title]);

  const toggleSection = (key: keyof typeof sections) =>
    setSections((prev) => ({ ...prev, [key]: !prev[key] }));

  const patchStyle = (patch: CanvasItemStylePatch) => {
    if (!editable) return;
    const ops: CanvasOp[] = unlocked.map((item) => ({
      op: "upsert_item",
      item: applyStylePatchToItem(item, patch),
    }));
    onCommitOps(ops);
  };

  const patchMeta = (patch: Record<string, unknown>, targets: readonly CanvasItem[] = unlocked) => {
    if (readOnly || targets.length === 0) return;
    onCommitOps(
      targets
        .filter((i) => !i.locked)
        .map((item) => ({
          op: "upsert_item",
          item: { ...item, metaJson: patchItemMeta(item.metaJson, patch) },
        })),
    );
  };

  const resetAllStyles = () => {
    if (!editable) return;
    onCommitOps(
      unlocked.map((item) => ({
        op: "upsert_item",
        item: clearItemStyle(item),
      })),
    );
  };

  const commitLabel = () => {
    if (!single || readOnly || single.locked) return;
    const trimmed = labelDraft;
    if (single.kind === "page" && single.pageId) {
      void useWorkspace.getState().renamePage(single.pageId, trimmed);
      return;
    }
    if (singleIsMedia) {
      if (trimmed === (typeof singleMeta.caption === "string" ? singleMeta.caption : "")) return;
      patchMeta({ caption: trimmed || undefined }, [single]);
      return;
    }
    if (singleIsCard) return;
    if (trimmed === single.text) return;
    onCommitOps([{ op: "upsert_item", item: { ...single, text: trimmed } }]);
  };

  const commitGeom = (field: "x" | "y" | "w" | "h", raw: string) => {
    if (!single || readOnly || single.locked) return;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      setGeomDraft({
        x: String(Math.round(single.x)),
        y: String(Math.round(single.y)),
        w: String(Math.round(single.w)),
        h: String(Math.round(single.h)),
      });
      return;
    }
    let next = { x: single.x, y: single.y, w: single.w, h: single.h };
    if (field === "x" || field === "y") {
      next[field] = Math.round(clampNumber(parsed, -CANVAS_MAX_COORD, CANVAS_MAX_COORD));
    } else if (field === "w") {
      const w = Math.round(clampNumber(parsed, CANVAS_MIN_SIZE, CANVAS_MAX_SIZE));
      if (lockRatio && single.w > 0) {
        const ratio = single.h / single.w;
        next = { ...next, w, h: Math.round(clampNumber(w * ratio, CANVAS_MIN_SIZE, CANVAS_MAX_SIZE)) };
      } else {
        next.w = w;
      }
    } else {
      const h = Math.round(clampNumber(parsed, CANVAS_MIN_SIZE, CANVAS_MAX_SIZE));
      if (lockRatio && single.h > 0) {
        const ratio = single.w / single.h;
        next = { ...next, h, w: Math.round(clampNumber(h * ratio, CANVAS_MIN_SIZE, CANVAS_MAX_SIZE)) };
      } else {
        next.h = h;
      }
    }
    if (next.x === single.x && next.y === single.y && next.w === single.w && next.h === single.h) return;
    onCommitOps([{ op: "upsert_item", item: { ...single, ...next } }]);
  };

  const showTypography = items.some((i) => TEXT_BEARING_KINDS.has(i.kind));
  const showMediaControls = items.some((i) => MEDIA_KINDS.has(i.kind));
  const showNoteControls = single?.kind === "note";
  const showPaperControls = single?.kind === "paper";
  const showLinkControls = single?.kind === "link";
  const showFrameControls = single?.kind === "frame";
  const showCardControls = single?.kind === "page" || single?.kind === "record";

  // Parse each selected item's style once per selection change instead of once per field.
  const parsedStyles = useMemo(() => items.map((i) => parseItemStyle(i.metaJson)), [items]);
  const itemDefaults = useMemo(() => items.map((i) => defaultStyleForItem(i)), [items]);

  const readShared = <K extends keyof CanvasItemStyle>(key: K) => {
    if (parsedStyles.length === 0) return undefined;
    const first = parsedStyles[0][key];
    for (let i = 1; i < parsedStyles.length; i++) {
      if (parsedStyles[i][key] !== first) return MIXED;
    }
    return first;
  };

  type EffectiveDefaults = ReturnType<typeof defaultStyleForItem>;
  const readEffective = <K extends keyof EffectiveDefaults>(key: K): EffectiveDefaults[K] | undefined | typeof MIXED => {
    if (parsedStyles.length === 0) return undefined;
    const getOne = (i: number): EffectiveDefaults[K] => {
      if (key === "borderStyle" && parsedStyles[i].borderColor === "none") {
        return "none" as EffectiveDefaults[K];
      }
      const explicit = parsedStyles[i][key];
      if (key === "radius") {
        return (resolveRadiusPx(explicit as number | CardRadius | undefined) ?? itemDefaults[i].radius) as EffectiveDefaults[K];
      }
      return (explicit !== undefined ? explicit : itemDefaults[i][key]) as EffectiveDefaults[K];
    };
    const first = getOne(0);
    for (let i = 1; i < parsedStyles.length; i++) {
      if (getOne(i) !== first) return MIXED;
    }
    return first;
  };

  const bgVal = readShared("bgColor");
  const borderVal = readShared("borderColor");
  const textVal = readShared("textColor");
  const opacityVal = readEffective("opacity");
  const borderStyleVal = readEffective("borderStyle");
  const borderWidthVal = readEffective("borderWidth");
  const radiusVal = readEffective("radius");
  const shadowVal = readEffective("shadow");
  const paddingVal = readEffective("padding");
  const fontVal = readEffective("fontFamily");
  const fontSizeVal = readEffective("fontSize");
  const fontWeightVal = readEffective("fontWeight");
  const alignVal = readEffective("textAlign");
  const leadingVal = readEffective("lineHeight");
  const fitVal = readEffective("imageFit");
  const showCaptionVal = readShared("showCaption");
  const showHeaderVal = readShared("showHeader");

  const resolvedOpacity = typeof opacityVal === "number" ? Math.round(opacityVal * 100) : 100;
  const resolvedBorderW = typeof borderWidthVal === "number" ? borderWidthVal : 1;
  const resolvedRadiusPx = typeof radiusVal === "number" ? radiusVal : undefined;
  const resolvedPadding = typeof paddingVal === "number" ? paddingVal : undefined;
  const resolvedFontSize = typeof fontSizeVal === "number" ? fontSizeVal : 14;
  const sharedKind = sharedValue(items, (i) => i.kind);
  const isMixedKind = sharedKind === MIXED;

  return (
    <aside
      className="cv-rail cv-inspector"
      aria-label="Canvas inspector"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div className="cv-rail-head">
        <div className="cv-insp-head-left">
          <h3 className="cv-rail-title">Inspector</h3>
          {items.length > 0 && (
            <span className="cv-insp-count">
              {items.length === 1 ? (KIND_LABELS[items[0].kind] ?? items[0].kind) : `${items.length} items`}
            </span>
          )}
        </div>
        <div className="cv-outline-head-actions">
          {anyCustomStyle && editable && (
            <button
              type="button"
              className="cv-outline-clean"
              onClick={resetAllStyles}
              title="Reset all style overrides on selection"
            >
              Reset
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="Close inspector" onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </div>
      </div>

      <div className="cv-rail-list cv-insp-body">
        {items.length === 0 ? (
          <div className="cv-insp-empty">
            <p className="cv-insp-empty-text">
              Select a card, note, frame, or media item to customize its colors, typography, and layout.
            </p>
            <div className="cv-insp-board-stats">
              <div className="cv-insp-stat">
                <span>Items</span>
                <strong>{allItems.length}</strong>
              </div>
              <div className="cv-insp-stat">
                <span>Zoom</span>
                <strong>{Math.round(zoom * 100)}%</strong>
              </div>
            </div>
            <div className="cv-insp-toggles">
              <button
                type="button"
                className={`cv-insp-toggle${snapping ? " on" : ""}`}
                aria-pressed={snapping}
                onClick={onToggleSnap}
              >
                <span>Snap to guides</span>
                <span className="cv-insp-toggle-state">{snapping ? "On" : "Off"}</span>
              </button>
              <button
                type="button"
                className={`cv-insp-toggle${minimap ? " on" : ""}`}
                aria-pressed={minimap}
                onClick={onToggleMinimap}
              >
                <span>Minimap</span>
                <span className="cv-insp-toggle-state">{minimap ? "Shown" : "Hidden"}</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Identity & Quick Actions */}
            <div className="cv-insp-identity">
              <div className="cv-insp-badges">
                <span className="cv-insp-kind-pill">
                  {isMixedKind ? "Mixed types" : KIND_LABELS[String(sharedKind)] ?? String(sharedKind)}
                </span>
                {groupIndex !== null && (
                  <span
                    className="cv-outline-group"
                    style={{ "--cv-group-color": groupToneColor(groupIndex) } as CSSProperties}
                    title={`Grouped (Group ${groupIndex})`}
                  >
                    <Icon name="group" size={11} />
                    <span>G{groupIndex}</span>
                  </span>
                )}
                {allLocked && (
                  <span className="cv-insp-lock-pill">
                    <Icon name="lock" size={11} />
                    <span>Locked</span>
                  </span>
                )}
              </div>

              {items.length > 1 && onSelectItem && (
                <label className="cv-insp-field">
                  <span className="cv-insp-label">Select single item</span>
                  <select
                    className="cv-insp-select"
                    value=""
                    aria-label="Select a single item from the selection"
                    onChange={(e) => {
                      if (e.target.value) onSelectItem(e.target.value);
                    }}
                  >
                    <option value="">All selected ({items.length})</option>
                    {items.map((item) => {
                      const kindLabel = KIND_LABELS[item.kind] ?? item.kind;
                      const name = outlineItemLabel(
                        item,
                        item.kind === "page" || item.kind === "record" ? cardLabel(cardOf(item) ?? {}) : undefined,
                      );
                      return (
                        <option key={item.id} value={item.id}>
                          {kindLabel} — {name}
                        </option>
                      );
                    })}
                  </select>
                </label>
              )}

              {single && single.kind !== "ink" && (
                <label className="cv-insp-field">
                  <span className="cv-insp-label">
                    {singleIsMedia ? "Caption" : single.kind === "frame" ? "Frame name" : singleIsCard ? "Title" : "Text"}
                  </span>
                  {single.kind === "note" || single.kind === "question" ? (
                    <textarea
                      className="cv-insp-input cv-insp-textarea"
                      rows={2}
                      value={labelDraft}
                      disabled={readOnly || single.locked}
                      onChange={(e) => setLabelDraft(e.target.value)}
                      onBlur={commitLabel}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          setLabelDraft(initialLabel);
                          e.currentTarget.blur();
                        }
                      }}
                    />
                  ) : (
                    <input
                      type="text"
                      className="cv-insp-input"
                      value={labelDraft}
                      readOnly={single.kind === "record"}
                      disabled={readOnly || single.locked || single.kind === "record"}
                      placeholder={singleIsMedia ? "Add caption…" : "Untitled"}
                      onChange={(e) => setLabelDraft(e.target.value)}
                      onBlur={commitLabel}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          commitLabel();
                          e.currentTarget.blur();
                        } else if (e.key === "Escape") {
                          setLabelDraft(initialLabel);
                          e.currentTarget.blur();
                        }
                      }}
                    />
                  )}
                </label>
              )}

              <div className="cv-insp-quick-actions" role="group" aria-label="Quick actions">
                <button
                  type="button"
                  className="icon-btn"
                  title="Zoom to selection"
                  aria-label="Zoom to selection"
                  onClick={onZoomToSelection}
                >
                  <Icon name="focus" size={14} />
                </button>
                {!readOnly && (
                  <button
                    type="button"
                    className={`icon-btn${allLocked ? " on" : ""}`}
                    title={allLocked ? "Unlock (Ctrl+Shift+L)" : "Lock (Ctrl+Shift+L)"}
                    aria-label={allLocked ? "Unlock selection" : "Lock selection"}
                    onClick={() => onToggleLock(items as CanvasItem[])}
                  >
                    <Icon name={allLocked ? "unlock" : "lock"} size={14} />
                  </button>
                )}
                {!readOnly && !allLocked && (
                  <button
                    type="button"
                    className="icon-btn"
                    title="Duplicate (Ctrl+D)"
                    aria-label="Duplicate selection"
                    onClick={() => onDuplicate(items as CanvasItem[])}
                  >
                    <Icon name="duplicate" size={14} />
                  </button>
                )}
                {single && singleIsCard && (
                  <button
                    type="button"
                    className="icon-btn"
                    title="Open page"
                    aria-label="Open page"
                    onClick={() => onOpenItem(single)}
                  >
                    <Icon name="open" size={14} />
                  </button>
                )}
                {!readOnly && !allLocked && (
                  <button
                    type="button"
                    className="icon-btn cv-insp-del"
                    title="Delete"
                    aria-label="Delete selection"
                    onClick={() => onDelete(items as CanvasItem[])}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                )}
              </div>
            </div>

            {/* Colors & Surface */}
            <Section title="Colors & Surface" open={sections.surface} onToggle={() => toggleSection("surface")}>
              {single?.kind === "frame" ? (
                <div className="cv-insp-row">
                  <div className="cv-insp-label-row">
                    <span className="cv-insp-label">Presets</span>
                    {singleFrameAuto && (
                      <span className="cv-insp-auto-note">
                        {sampledFrameAccent ? (
                          <>
                            <span className="cv-insp-auto-dot" style={{ background: sampledFrameAccent }} />
                            From media
                          </>
                        ) : (
                          "Default"
                        )}
                      </span>
                    )}
                  </div>
                  <div className="cv-insp-chip-row">
                    {FRAME_STYLE_PRESETS.map((p) => {
                      const active =
                        p.id === "auto"
                          ? singleFrameAuto
                          : p.id === "none"
                            ? bgVal === "none"
                            : !singleFrameAuto && (borderVal === p.borderColor || single.color === p.borderColor);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`cv-insp-chip${active ? " on" : ""}`}
                          disabled={!editable}
                          onClick={() => patchStyle({ borderColor: p.borderColor, bgColor: p.bgColor })}
                          title={p.id === "auto" ? "Match average color of photos & media inside this frame" : `${p.label} frame accent`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                items.every((i) => i.kind === "note") && (
                  <div className="cv-insp-row">
                    <span className="cv-insp-label">Presets</span>
                    <div className="cv-insp-chip-row">
                      {NOTE_STYLE_PRESETS.map((p) => {
                        const active = p.id === "default" ? !bgVal : bgVal === p.bgColor;
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`cv-insp-chip${active ? " on" : ""}`}
                            disabled={!editable}
                            onClick={() => patchStyle({ bgColor: p.bgColor, borderColor: p.borderColor, textColor: null })}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )
              )}
              <SwatchRow
                label="Fill"
                value={bgVal}
                swatches={BG_SWATCHES}
                pickerFallback="#fff4b8"
                allowNone
                noneLabel="No fill (transparent)"
                disabled={!editable}
                onPick={(hex) => patchStyle({ bgColor: hex })}
                onReset={() => patchStyle({ bgColor: null })}
              />
              <SwatchRow
                label="Border / Accent"
                value={borderVal}
                swatches={BORDER_SWATCHES}
                pickerFallback="#4c8bf5"
                allowNone
                noneLabel="No border"
                disabled={!editable}
                onPick={(hex) =>
                  patchStyle(
                    hex === "none"
                      ? { borderColor: "none", borderStyle: "none" }
                      : borderStyleVal === "none"
                        ? { borderColor: hex, borderStyle: null }
                        : { borderColor: hex },
                  )
                }
                onReset={() => patchStyle(borderVal === "none" ? { borderColor: null, borderStyle: null } : { borderColor: null })}
              />
              {showTypography && (
                <SwatchRow
                  label="Text"
                  value={textVal}
                  swatches={TEXT_SWATCHES}
                  pickerFallback="#1b1f27"
                  disabled={!editable}
                  onPick={(hex) => patchStyle({ textColor: hex })}
                  onReset={() => patchStyle({ textColor: null })}
                />
              )}

              <div className="cv-insp-row">
                <div className="cv-insp-label-row">
                  <span className="cv-insp-label">Opacity</span>
                  <span className="cv-insp-val">{opacityVal === MIXED ? "Mixed" : `${resolvedOpacity}%`}</span>
                </div>
                <input
                  type="range"
                  className="cv-insp-range"
                  min={15}
                  max={100}
                  step={5}
                  value={resolvedOpacity}
                  disabled={!editable}
                  aria-label="Opacity"
                  onChange={(e) => patchStyle({ opacity: Number(e.target.value) / 100 })}
                />
              </div>

              <div className="cv-insp-row">
                <div className="cv-insp-label-row">
                  <span className="cv-insp-label">Border style</span>
                  {borderStyleVal === MIXED && <span className="cv-insp-mixed">Mixed</span>}
                </div>
                <div className="cv-insp-seg" role="group" aria-label="Border style">
                  {BORDER_STYLES.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`cv-insp-seg-btn${borderStyleVal === opt.value ? " on" : ""}`}
                      aria-pressed={borderStyleVal === opt.value}
                      disabled={!editable}
                      onClick={() => {
                        if (opt.value !== "none" && (borderStyleVal === "none" || borderVal === "none")) {
                          const patch: CanvasItemStylePatch = { borderStyle: opt.value };
                          if (!borderVal || borderVal === "none") patch.borderColor = "#5f6878";
                          if (borderWidthVal === 0) patch.borderWidth = 1;
                          patchStyle(patch);
                        } else {
                          patchStyle({ borderStyle: opt.value });
                        }
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="cv-insp-two-col">
                <div className="cv-insp-field">
                  <span className="cv-insp-label">Border (px)</span>
                  <div className="cv-insp-stepper">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Decrease border width"
                      disabled={!editable}
                      onClick={() => patchStyle({ borderWidth: Math.round(clampNumber(resolvedBorderW - 1, 0, 6)) })}
                    >
                      <Icon name="minus" size={12} />
                    </button>
                    <input
                      type="number"
                      className="cv-insp-input cv-insp-num"
                      aria-label="Border width in pixels"
                      min={0}
                      max={6}
                      step={1}
                      value={borderWidthVal === MIXED ? "" : String(resolvedBorderW)}
                      placeholder={borderWidthVal === MIXED ? "Mix" : "1"}
                      disabled={!editable}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isFinite(n)) patchStyle({ borderWidth: Math.round(clampNumber(n, 0, 6)) });
                      }}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Increase border width"
                      disabled={!editable}
                      onClick={() => patchStyle({ borderWidth: Math.round(clampNumber(resolvedBorderW + 1, 0, 6)) })}
                    >
                      <Icon name="plus" size={12} />
                    </button>
                  </div>
                </div>
                <div className="cv-insp-field">
                  <span className="cv-insp-label">Radius (px)</span>
                  <div className="cv-insp-stepper">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Decrease corner radius"
                      disabled={!editable}
                      onClick={() => patchStyle({ radius: Math.round(clampNumber((resolvedRadiusPx ?? 10) - 1, 0, 48)) })}
                    >
                      <Icon name="minus" size={12} />
                    </button>
                    <input
                      type="number"
                      className="cv-insp-input cv-insp-num"
                      aria-label="Corner radius in pixels"
                      min={0}
                      max={48}
                      step={1}
                      value={resolvedRadiusPx === undefined ? "" : String(resolvedRadiusPx)}
                      placeholder={radiusVal === MIXED ? "Mix" : "10"}
                      disabled={!editable}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isFinite(n)) patchStyle({ radius: Math.round(clampNumber(n, 0, 48)) });
                      }}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Increase corner radius"
                      disabled={!editable}
                      onClick={() => patchStyle({ radius: Math.round(clampNumber((resolvedRadiusPx ?? 10) + 1, 0, 48)) })}
                    >
                      <Icon name="plus" size={12} />
                    </button>
                  </div>
                </div>
              </div>

              <div className="cv-insp-seg" role="group" aria-label="Corner radius presets">
                {RADIUS_PRESETS.map((p) => {
                  const active = resolvedRadiusPx === p.px;
                  return (
                    <button
                      key={p.value}
                      type="button"
                      className={`cv-insp-seg-btn${active ? " on" : ""}`}
                      aria-pressed={active}
                      disabled={!editable}
                      onClick={() => patchStyle({ radius: p.value })}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              <div className="cv-insp-row">
                <div className="cv-insp-label-row">
                  <span className="cv-insp-label">Shadow</span>
                  {shadowVal === MIXED && <span className="cv-insp-mixed">Mixed</span>}
                </div>
                <div className="cv-insp-seg" role="group" aria-label="Shadow elevation">
                  {SHADOW_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`cv-insp-seg-btn${shadowVal === opt.value ? " on" : ""}`}
                      aria-pressed={shadowVal === opt.value}
                      disabled={!editable}
                      onClick={() => patchStyle({ shadow: opt.value })}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </Section>

            {/* Typography */}
            {showTypography && (
              <Section title="Typography" open={sections.type} onToggle={() => toggleSection("type")}>
                <div className="cv-insp-row">
                  <div className="cv-insp-label-row">
                    <span className="cv-insp-label">Font</span>
                    {fontVal === MIXED && <span className="cv-insp-mixed">Mixed</span>}
                  </div>
                  <div className="cv-insp-seg" role="group" aria-label="Font family">
                    {FONT_OPTIONS.map((f) => (
                      <button
                        key={f.value}
                        type="button"
                        className={`cv-insp-seg-btn${fontVal === f.value ? " on" : ""}`}
                        aria-pressed={fontVal === f.value}
                        disabled={!editable}
                        onClick={() => patchStyle({ fontFamily: f.value })}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <GoogleFontPicker
                    compact
                    label="Google Font for selection"
                    emptyLabel="Default"
                    value={typeof fontVal === "string" ? parseGoogleFontValue(fontVal) : null}
                    disabled={!editable}
                    onChange={(family) => patchStyle({ fontFamily: family ? toGoogleFontValue(family) : null })}
                  />
                </div>

                <div className="cv-insp-two-col">
                  <div className="cv-insp-field">
                    <span className="cv-insp-label">Size (px)</span>
                    <div className="cv-insp-stepper">
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Decrease font size"
                        disabled={!editable}
                        onClick={() => patchStyle({ fontSize: clampNumber(resolvedFontSize - 1, 10, 72) })}
                      >
                        <Icon name="minus" size={12} />
                      </button>
                      <input
                        type="number"
                        className="cv-insp-input cv-insp-num"
                        aria-label="Font size in pixels"
                        min={10}
                        max={72}
                        value={fontSizeVal === MIXED ? "" : String(resolvedFontSize)}
                        placeholder={fontSizeVal === MIXED ? "Mix" : "14"}
                        disabled={!editable}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (Number.isFinite(n)) patchStyle({ fontSize: Math.round(clampNumber(n, 10, 72)) });
                        }}
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Increase font size"
                        disabled={!editable}
                        onClick={() => patchStyle({ fontSize: clampNumber(resolvedFontSize + 1, 10, 72) })}
                      >
                        <Icon name="plus" size={12} />
                      </button>
                    </div>
                  </div>
                  <label className="cv-insp-field">
                    <span className="cv-insp-label">Weight</span>
                    <select
                      className="cv-insp-select"
                      value={fontWeightVal === MIXED ? "" : String(fontWeightVal ?? 400)}
                      disabled={!editable}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if ([400, 500, 600, 700].includes(n)) patchStyle({ fontWeight: n as CardFontWeight });
                      }}
                    >
                      {fontWeightVal === MIXED && <option value="">Mixed</option>}
                      {WEIGHT_OPTIONS.map((w) => (
                        <option key={w.value} value={w.value}>
                          {w.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="cv-insp-chip-row">
                  {SIZE_PRESETS.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      className={`cv-insp-chip${fontSizeVal === sz ? " on" : ""}`}
                      disabled={!editable}
                      onClick={() => patchStyle({ fontSize: sz })}
                    >
                      {sz}
                    </button>
                  ))}
                </div>

                <div className="cv-insp-two-col">
                  <div className="cv-insp-field">
                    <span className="cv-insp-label">Align</span>
                    <div className="cv-insp-seg" role="group" aria-label="Text alignment">
                      {(["left", "center", "right"] as CardTextAlign[]).map((a) => (
                        <button
                          key={a}
                          type="button"
                          className={`cv-insp-seg-btn${alignVal === a ? " on" : ""}`}
                          aria-label={`Align ${a}`}
                          aria-pressed={alignVal === a}
                          disabled={!editable}
                          onClick={() => patchStyle({ textAlign: a })}
                        >
                          <Icon name={a === "left" ? "alignLeft" : a === "center" ? "alignCenter" : "alignRight"} size={13} />
                        </button>
                      ))}
                    </div>
                  </div>
                  <label className="cv-insp-field">
                    <span className="cv-insp-label">Line height</span>
                    <select
                      className="cv-insp-select"
                      value={leadingVal === MIXED ? "" : String(leadingVal ?? 1.45)}
                      disabled={!editable}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (Number.isFinite(n) && n >= 1.1) patchStyle({ lineHeight: n });
                      }}
                    >
                      {leadingVal === MIXED && <option value="">Mixed</option>}
                      {LINE_HEIGHT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </Section>
            )}

            {/* Layout & Geometry */}
            <Section title="Layout & Layering" open={sections.layout} onToggle={() => toggleSection("layout")}>
              {single && (
                <>
                  <div className="cv-insp-two-col">
                    <label className="cv-insp-field">
                      <span className="cv-insp-label">X</span>
                      <input
                        type="number"
                        className="cv-insp-input cv-insp-num"
                        value={geomDraft.x}
                        disabled={readOnly || single.locked}
                        onChange={(e) => setGeomDraft((g) => ({ ...g, x: e.target.value }))}
                        onBlur={(e) => commitGeom("x", e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                      />
                    </label>
                    <label className="cv-insp-field">
                      <span className="cv-insp-label">Y</span>
                      <input
                        type="number"
                        className="cv-insp-input cv-insp-num"
                        value={geomDraft.y}
                        disabled={readOnly || single.locked}
                        onChange={(e) => setGeomDraft((g) => ({ ...g, y: e.target.value }))}
                        onBlur={(e) => commitGeom("y", e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                      />
                    </label>
                  </div>
                  <div className="cv-insp-size-row">
                    <label className="cv-insp-field">
                      <span className="cv-insp-label">W</span>
                      <input
                        type="number"
                        className="cv-insp-input cv-insp-num"
                        value={geomDraft.w}
                        disabled={readOnly || single.locked}
                        onChange={(e) => setGeomDraft((g) => ({ ...g, w: e.target.value }))}
                        onBlur={(e) => commitGeom("w", e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                      />
                    </label>
                    <button
                      type="button"
                      className={`icon-btn cv-insp-ratio${lockRatio ? " on" : ""}`}
                      title={lockRatio ? "Unlock aspect ratio" : "Lock aspect ratio"}
                      aria-label={lockRatio ? "Unlock aspect ratio" : "Lock aspect ratio"}
                      aria-pressed={lockRatio}
                      onClick={() => setLockRatio((r) => !r)}
                    >
                      <Icon name="link" size={13} />
                    </button>
                    <label className="cv-insp-field">
                      <span className="cv-insp-label">H</span>
                      <input
                        type="number"
                        className="cv-insp-input cv-insp-num"
                        value={geomDraft.h}
                        disabled={readOnly || single.locked}
                        onChange={(e) => setGeomDraft((g) => ({ ...g, h: e.target.value }))}
                        onBlur={(e) => commitGeom("h", e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                      />
                    </label>
                  </div>
                </>
              )}

              <div className="cv-insp-row">
                <div className="cv-insp-label-row">
                  <span className="cv-insp-label">Padding</span>
                  {paddingVal === MIXED && <span className="cv-insp-mixed">Mixed</span>}
                </div>
                <div className="cv-insp-seg" role="group" aria-label="Padding">
                  {[
                    { label: "Tight", px: 6 },
                    { label: "Default", px: 12 },
                    { label: "Spacious", px: 22 },
                  ].map((opt) => (
                    <button
                      key={opt.px}
                      type="button"
                      className={`cv-insp-seg-btn${resolvedPadding === opt.px ? " on" : ""}`}
                      aria-pressed={resolvedPadding === opt.px}
                      disabled={!editable}
                      onClick={() => patchStyle({ padding: opt.px })}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="cv-insp-row">
                <span className="cv-insp-label">Layer order</span>
                <div className="cv-insp-seg" role="group" aria-label="Layer order">
                  <button type="button" className="cv-insp-seg-btn" disabled={!editable} onClick={() => onRestack("back", items as CanvasItem[])} title="Send to back">
                    Back
                  </button>
                  <button type="button" className="cv-insp-seg-btn" disabled={!editable} onClick={() => onRestack("backward", items as CanvasItem[])} title="Send backward">
                    Down
                  </button>
                  <button type="button" className="cv-insp-seg-btn" disabled={!editable} onClick={() => onRestack("forward", items as CanvasItem[])} title="Bring forward">
                    Up
                  </button>
                  <button type="button" className="cv-insp-seg-btn" disabled={!editable} onClick={() => onRestack("front", items as CanvasItem[])} title="Bring to front">
                    Front
                  </button>
                </div>
              </div>

              {items.length > 1 && !readOnly && (
                <div className="cv-insp-row">
                  <span className="cv-insp-label">Align & distribute</span>
                  <div className="cv-insp-align-row">
                    {ALIGN_ACTIONS.map((a) => (
                      <button
                        key={a.how}
                        type="button"
                        className="icon-btn"
                        title={a.label}
                        aria-label={a.label}
                        onClick={() => onAlign(a.how)}
                      >
                        <Icon name={a.icon} size={14} />
                      </button>
                    ))}
                    {items.length > 2 && (
                      <>
                        <button type="button" className="icon-btn" title="Distribute horizontally" aria-label="Distribute horizontally" onClick={() => onDistribute("x")}>
                          <Icon name="distributeX" size={14} />
                        </button>
                        <button type="button" className="icon-btn" title="Distribute vertically" aria-label="Distribute vertically" onClick={() => onDistribute("y")}>
                          <Icon name="distributeY" size={14} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </Section>

            {/* Kind-Specific Controls */}
            {(showNoteControls || showMediaControls || showPaperControls || showLinkControls || showFrameControls || showCardControls) && (
              <Section
                title={single ? `${KIND_LABELS[single.kind] ?? single.kind} options` : "Item options"}
                open={sections.specific}
                onToggle={() => toggleSection("specific")}
              >
                {showNoteControls && single && (
                  <>
                    <div className="cv-insp-row">
                      <span className="cv-insp-label">Style</span>
                      <div className="cv-insp-seg" role="group" aria-label="Note variant">
                        <button
                          type="button"
                          className={`cv-insp-seg-btn${singleMeta.variant !== "text" ? " on" : ""}`}
                          disabled={!editable}
                          onClick={() => patchMeta({ variant: undefined }, [single])}
                        >
                          Sticky note
                        </button>
                        <button
                          type="button"
                          className={`cv-insp-seg-btn${singleMeta.variant === "text" ? " on" : ""}`}
                          disabled={!editable}
                          onClick={() => patchMeta({ variant: "text" }, [single])}
                        >
                          Text box
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`cv-insp-toggle${singleMeta.role === "label" ? " on" : ""}`}
                      aria-pressed={singleMeta.role === "label"}
                      disabled={!editable}
                      onClick={() => patchMeta({ role: singleMeta.role === "label" ? undefined : "label" }, [single])}
                    >
                      <span>Center as label</span>
                      <span className="cv-insp-toggle-state">{singleMeta.role === "label" ? "On" : "Off"}</span>
                    </button>
                  </>
                )}

                {showMediaControls && (
                  <>
                    <div className="cv-insp-row">
                      <span className="cv-insp-label">Image fit</span>
                      <div className="cv-insp-seg" role="group" aria-label="Image fit">
                        {(["cover", "contain"] as CardImageFit[]).map((fit) => (
                          <button
                            key={fit}
                            type="button"
                            className={`cv-insp-seg-btn${(fitVal === fit || (!fitVal && fit === "cover")) ? " on" : ""}`}
                            disabled={!editable}
                            onClick={() => patchStyle({ imageFit: fit })}
                          >
                            {fit === "cover" ? "Cover" : "Contain"}
                          </button>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`cv-insp-toggle${showCaptionVal !== false ? " on" : ""}`}
                      aria-pressed={showCaptionVal !== false}
                      disabled={!editable}
                      onClick={() => patchStyle({ showCaption: showCaptionVal === false ? true : false })}
                    >
                      <span>Show caption</span>
                      <span className="cv-insp-toggle-state">{showCaptionVal === false ? "Off" : "On"}</span>
                    </button>
                    {single && single.attachmentHash && (
                      <div className="cv-insp-two-col">
                        <button type="button" className="btn cv-insp-btn" onClick={() => onPreviewAsset(single)}>
                          <Icon name="eye" size={13} />
                          <span>Preview</span>
                        </button>
                        {!readOnly && (
                          <button type="button" className="btn cv-insp-btn" onClick={() => onAnnotateAsset(single)}>
                            <Icon name="canvas" size={13} />
                            <span>Annotate</span>
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}

                {showPaperControls && single && (
                  <>
                    <label className="cv-insp-field">
                      <span className="cv-insp-label">Template</span>
                      <select
                        className="cv-insp-select"
                        value={typeof singleMeta.template === "string" ? singleMeta.template : "dot"}
                        disabled={!editable}
                        onChange={(e) => patchMeta({ template: e.target.value, previewDirty: single.attachmentHash ? true : undefined }, [single])}
                      >
                        {PAPER_TEMPLATES.map((tpl) => (
                          <option key={tpl} value={tpl}>
                            {tpl[0].toUpperCase() + tpl.slice(1)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="cv-insp-two-col">
                      <label className="cv-insp-field">
                        <span className="cv-insp-label">Page size</span>
                        <select
                          className="cv-insp-select"
                          value={typeof singleMeta.pageSize === "string" ? singleMeta.pageSize : "a4"}
                          disabled={!editable}
                          onChange={(e) => {
                            const nextSize = e.target.value as PaperSize;
                            const [pw, ph] = PAPER_DIMS[nextSize] ?? PAPER_DIMS.a4;
                            const nextH = Math.round((single.w - 2) * (ph / pw)) + 34;
                            onCommitOps([{
                              op: "upsert_item",
                              item: {
                                ...single,
                                h: nextH,
                                metaJson: patchItemMeta(single.metaJson, {
                                  pageSize: nextSize,
                                  previewDirty: single.attachmentHash ? true : undefined,
                                }),
                              },
                            }]);
                          }}
                        >
                          {PAPER_SIZES.map((sz) => (
                            <option key={sz} value={sz}>
                              {sz.toUpperCase()}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="cv-insp-field">
                        <span className="cv-insp-label">Tone</span>
                        <select
                          className="cv-insp-select"
                          value={typeof singleMeta.tone === "string" ? singleMeta.tone : "auto"}
                          disabled={!editable}
                          onChange={(e) => patchMeta({ tone: e.target.value, previewDirty: single.attachmentHash ? true : undefined }, [single])}
                        >
                          {PAPER_TONES.map((t) => (
                            <option key={t} value={t}>
                              {t[0].toUpperCase() + t.slice(1)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </>
                )}

                {showLinkControls && single && (
                  <>
                    <label className="cv-insp-field">
                      <span className="cv-insp-label">URL</span>
                      <input
                        type="url"
                        className="cv-insp-input"
                        value={linkUrlDraft}
                        placeholder="https://"
                        disabled={!editable}
                        onChange={(e) => setLinkUrlDraft(e.target.value)}
                        onBlur={() => patchMeta({ url: linkUrlDraft.trim() || undefined }, [single])}
                        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                      />
                    </label>
                    <label className="cv-insp-field">
                      <span className="cv-insp-label">Link title</span>
                      <input
                        type="text"
                        className="cv-insp-input"
                        value={linkTitleDraft}
                        placeholder="Display title"
                        disabled={!editable}
                        onChange={(e) => setLinkTitleDraft(e.target.value)}
                        onBlur={() => patchMeta({ title: linkTitleDraft.trim() || undefined }, [single])}
                        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                      />
                    </label>
                  </>
                )}

                {showFrameControls && single && (
                  <>
                    <button
                      type="button"
                      className={`cv-insp-toggle${showHeaderVal !== false ? " on" : ""}`}
                      aria-pressed={showHeaderVal !== false}
                      disabled={!editable}
                      onClick={() => patchStyle({ showHeader: showHeaderVal === false ? true : false })}
                    >
                      <span>Show frame header</span>
                      <span className="cv-insp-toggle-state">{showHeaderVal === false ? "Off" : "On"}</span>
                    </button>
                    {onFitFrameToChildren && editable && (
                      <button
                        type="button"
                        className="btn cv-insp-btn"
                        onClick={() => onFitFrameToChildren(single)}
                      >
                        <Icon name="fit" size={13} />
                        <span>Auto-fit to children</span>
                      </button>
                    )}
                  </>
                )}

                {showCardControls && single && (
                  <>
                    <button
                      type="button"
                      className={`cv-insp-toggle${showHeaderVal !== false ? " on" : ""}`}
                      aria-pressed={showHeaderVal !== false}
                      disabled={!editable}
                      onClick={() => patchStyle({ showHeader: showHeaderVal === false ? true : false })}
                    >
                      <span>Show card header</span>
                      <span className="cv-insp-toggle-state">{showHeaderVal === false ? "Off" : "On"}</span>
                    </button>
                    <button type="button" className="btn cv-insp-btn" onClick={() => onOpenItem(single)}>
                      <Icon name="open" size={13} />
                      <span>Open {single.kind === "page" ? "page" : "record"}</span>
                    </button>
                  </>
                )}
              </Section>
            )}
          </>
        )}
      </div>
    </aside>
  );
});

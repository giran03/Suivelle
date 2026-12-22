import { memo } from "react";
import { BrandMark } from "../../../components/BrandMark";
import { Icon } from "../../../components/Icon";
import type { CanvasEdge, CanvasItem, CanvasThreadItem } from "../../../types";
import { mediaKindFromAsset } from "./CanvasAssetNode";
import { CanvasAssetNode } from "./CanvasAssetNode";
import { CanvasLinkNode } from "./CanvasLinkNode";
import { CanvasNoteContent } from "./CanvasNoteContent";
import { CanvasPaperNode } from "./CanvasPaperNode";
import { CanvasQuestionNode } from "./CanvasQuestionNode";
import type { CanvasLod } from "./spatialIndex";
import { parseItemStyle, resolveItemCssVars } from "./itemStyle";
import { loadGoogleFont, parseGoogleFontValue } from "../../../lib/googleFonts";
import { isFrameAutoColor, useAutoColorForKey } from "./autoColor";
import type { EdgeRouting } from "./viewport";

export const EMPTY_PINS: CanvasThreadItem[] = [];

const MIN_W = 120;
const MIN_H = 72;

export function minSizeFor(item: CanvasItem): { minW: number; minH: number } {
  const portrait = item.h > item.w;
  if (item.kind === "image" || item.kind === "sketch") return portrait ? { minW: 120, minH: 160 } : { minW: 160, minH: 120 };
  if (item.kind === "asset") {
    const media = mediaKindFromAsset(item);
    if (media === "video") return portrait ? { minW: 220, minH: 260 } : { minW: 300, minH: 200 };
    if (media === "audio") return { minW: 240, minH: 104 };
    return { minW: 220, minH: 120 };
  }
  if (item.kind === "paper") return { minW: 200, minH: 180 };
  if (item.kind === "page" || item.kind === "record" || item.kind === "frame") return { minW: 220, minH: 140 };
  return { minW: MIN_W, minH: MIN_H };
}

export function fitMediaBox(natW: number, natH: number, minW: number, minH: number, maxW: number, maxH: number): { w: number; h: number } {
  let scale = Math.min(maxW / natW, maxH / natH, 1);
  if (natW * scale < minW || natH * scale < minH) {
    const up = Math.max(minW / natW, minH / natH);
    const maxScale = Math.min(maxW / natW, maxH / natH);
    scale = Math.min(up, maxScale);
  }
  return { w: Math.max(minW, Math.round(natW * scale)), h: Math.max(minH, Math.round(natH * scale)) };
}

export const isHexColor = (c: string | null): c is string => !!c && /^#[0-9a-f]{6}$/i.test(c);

/** Dark or light text, whichever reads better on a custom note color. */
export const inkFor = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#2b2a24" : "#fdfcf8";
};

export function parseJsonObj(raw?: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export type EdgeLineStyle = "solid" | "dashed" | "dotted";
export type EdgeArrowHeads = "end" | "both" | "none";

export interface EdgeStyle {
  routing: EdgeRouting;
  dashed: boolean;
  lineStyle: EdgeLineStyle;
  width: number;
  color: string | null;
  heads: EdgeArrowHeads;
}

export function edgeStyle(edge: CanvasEdge): EdgeStyle {
  const s = parseJsonObj(edge.styleJson);
  const routing: EdgeRouting = s.routing === "straight" || s.routing === "elbow" ? s.routing : "curved";
  const lineStyle: EdgeLineStyle =
    s.lineStyle === "dashed" || s.lineStyle === "dotted" || s.lineStyle === "solid"
      ? s.lineStyle
      : s.dashed
        ? "dashed"
        : "solid";
  const rawW = typeof s.width === "number" && Number.isFinite(s.width) ? s.width : 1.5;
  const width = Math.max(1, Math.min(12, rawW));
  const color = typeof s.color === "string" && s.color.trim() ? s.color.trim() : null;
  const heads: EdgeArrowHeads = s.heads === "both" || s.heads === "none" ? s.heads : "end";
  return { routing, dashed: lineStyle === "dashed", lineStyle, width, color, heads };
}

export function edgeMarkerKey(color: string): string {
  return color.replace(/[^a-z0-9]/gi, "");
}

export function resolveEdgeColor(color: string | null): string | undefined {
  if (!color) return undefined;
  return color === "ink" ? "var(--fg)" : color;
}

export const isCard = (i: CanvasItem) => i.kind === "record" || i.kind === "page";
export const cardKey = (i: CanvasItem) => (i.kind === "record" ? i.recordId : i.kind === "page" ? (i.pageId ?? null) : null);
export const isCardHeaderTarget = (t: Element | null) =>
  !!t?.closest(".cv-card-head, .cv-page-head") && !t.closest("input, textarea, button, a, [contenteditable='true']");

export interface CanvasNodeProps {
  item: CanvasItem;
  card: unknown;
  label: string;
  lod: CanvasLod;
  thumbEdge: 320 | 640 | 1280;
  selected: boolean;
  isNew: boolean;
  pins: CanvasThreadItem[];
  connectSource: boolean;
  connectTarget: boolean;
  outlineHover: boolean;
  editing: boolean;
  readOnly: boolean;
  autoMediaKey?: string;
  renderCard: (card: unknown, item: CanvasItem, open: () => void) => React.ReactNode;
  onDown: (e: React.PointerEvent, item: CanvasItem, handle: "body" | "resize" | "connect") => void;
  onDrillSelect?: (item: CanvasItem) => boolean;
  onEdit: (item: CanvasItem | null, text?: string) => void;
  onOpen: (item: CanvasItem) => void;
  onFitItem: (item: CanvasItem) => void;
  onMenu: (e: React.MouseEvent, item: CanvasItem) => void;
  onAnswerQuestion: (item: CanvasItem, answer: string, status: "open" | "resolved" | "dismissed") => Promise<void>;
  onPreviewAsset: (item: CanvasItem) => void;
  onAnnotateAsset: (item: CanvasItem) => void;
  onAutoRatioAsset: (item: CanvasItem, natW: number, natH: number) => void;
  onOpenPin: (pin: CanvasThreadItem) => void;
  onExpandPaper: (item: CanvasItem) => void;
}

function moveCaretToEnd(el: HTMLInputElement | HTMLTextAreaElement) {
  const end = el.value.length;
  el.setSelectionRange(end, end);
  if (el instanceof HTMLTextAreaElement) el.scrollTop = el.scrollHeight;
}

export const CanvasNode = memo(function CanvasNode({
  item,
  card,
  label,
  lod,
  thumbEdge,
  selected,
  isNew,
  pins,
  connectSource,
  connectTarget,
  outlineHover,
  editing,
  readOnly,
  autoMediaKey,
  renderCard,
  onDown,
  onDrillSelect,
  onEdit,
  onOpen,
  onFitItem,
  onMenu,
  onAnswerQuestion,
  onPreviewAsset,
  onAnnotateAsset,
  onAutoRatioAsset,
  onOpenPin,
  onExpandPaper,
}: CanvasNodeProps) {
  const frameIsAuto = isFrameAutoColor(item);
  const sampledFrameAccent = useAutoColorForKey(frameIsAuto && autoMediaKey ? autoMediaKey : "");
  if (item.kind === "ink") return null;
  const style: React.CSSProperties = {
    left: item.x,
    top: item.y,
    width: item.w,
    height: item.h,
    zIndex: item.kind === "frame" ? 0 : Math.max(2, item.z + 1),
  };
  const custom = item.kind === "note" && isHexColor(item.color) ? item.color : null;
  const frameHex = item.kind === "frame" && isHexColor(item.color) ? item.color : null;
  const noteMeta = item.kind === "note" ? parseJsonObj(item.metaJson) : null;
  const itemStyle = parseItemStyle(item.metaJson);
  const itemGoogleFont = parseGoogleFontValue(itemStyle.fontFamily);
  if (itemGoogleFont) loadGoogleFont(itemGoogleFont);
  const isTextBox = noteMeta?.variant === "text";
  if (custom) Object.assign(style, { "--note-bg": custom, "--note-ink": inkFor(custom) });
  if (frameHex) Object.assign(style, { "--frame-accent": frameHex });
  else if (frameIsAuto && sampledFrameAccent) Object.assign(style, { "--frame-accent": sampledFrameAccent });
  if (item.kind === "page" && item.color) Object.assign(style, { "--card-accent": item.color });
  Object.assign(style, resolveItemCssVars(item, itemStyle));
  const compactDot = lod === "dot" && !editing && !selected && item.kind !== "frame";
  const isMediaLod = item.kind === "image" || item.kind === "sketch" || item.kind === "asset";
  const lodMarkSize = Math.max(36, Math.min(88, Math.round(Math.min(item.w, item.h) * 0.34)));
  const lockedOrReadOnly = readOnly || !!item.locked;
  return (
    <div
      className={`cv-item kind-${item.kind}${isTextBox ? " cv-text-box" : ""}${compactDot ? " cv-lod-dot" : ""}${selected ? " selected" : ""}${isNew ? " cv-new" : ""}${item.locked ? " cv-locked" : ""}${itemStyle.showHeader === false ? " cv-no-header" : ""}${itemStyle.showCaption === false ? " cv-no-caption" : ""}${connectSource ? " connect-source" : ""}${connectTarget ? " connect-target" : ""}${outlineHover ? " outline-hover" : ""}${item.color && !custom && !frameHex ? ` tone-${item.color}` : ""}`}
      style={style}
      data-item-id={item.id}
      tabIndex={0}
      role="group"
      aria-label={isCard(item) ? label : item.kind === "note" ? "Note" : item.kind === "question" ? "Question" : "Canvas item"}
      onPointerDown={(e) => onDown(e, item, "body")}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (item.kind === "page" && (e.target as Element).closest("[data-canvas-editor]")) return;
        if (onDrillSelect?.(item)) return;
        if (isCard(item) && isCardHeaderTarget(e.target as Element)) {
          onFitItem(item);
          return;
        }
        if (isCard(item)) onOpen(item);
        else if (item.kind === "note" && !lockedOrReadOnly) onEdit(item);
        else if (item.kind === "paper" && !lockedOrReadOnly) void onExpandPaper(item);
        else if (item.kind === "image" || item.kind === "asset" || item.kind === "sketch") onPreviewAsset(item);
      }}
      onContextMenu={(e) => {
        if (item.kind === "page" && (e.target as Element).closest("[data-canvas-editor]")) {
          e.stopPropagation();
          return;
        }
        onMenu(e, item);
      }}
    >
      {compactDot ? (
        isMediaLod ? (
          <div className="cv-lod-media" aria-hidden="true">
            <BrandMark size={lodMarkSize} />
          </div>
        ) : (
          <div className="cv-lod-skeleton" aria-hidden="true">
            <span className="cv-lod-skel-title" />
            <span className="cv-lod-skel-line" />
            <span className="cv-lod-skel-line is-mid" />
            <span className="cv-lod-skel-line is-short" />
            <span className="cv-lod-skel-line is-break" />
            <span className="cv-lod-skel-line is-mid" />
            <span className="cv-lod-skel-line is-short" />
            <span className="cv-lod-skel-line is-break" />
            <span className="cv-lod-skel-line" />
            <span className="cv-lod-skel-line is-short" />
          </div>
        )
      ) : (
        <>
          {isCard(item) && renderCard(card, item, () => onOpen(item))}
          {item.kind === "note" &&
            (editing ? (
              <textarea
                className="cv-note-edit"
                autoFocus
                defaultValue={item.text}
                aria-label="Note text"
                onFocus={(e) => moveCaretToEnd(e.currentTarget)}
                onPointerDown={(e) => e.stopPropagation()}
                onBlur={(e) => onEdit(null, e.currentTarget.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Escape") onEdit(null);
                }}
              />
            ) : isTextBox && !item.text.trim() ? (
              <p className="cv-note-empty">Type text…</p>
            ) : (
              <CanvasNoteContent
                text={item.text}
                authorName={item.authorName}
                authorKind={item.authorKind}
                isLabel={noteMeta?.role === "label"}
              />
            ))}
          {item.kind === "question" && <CanvasQuestionNode item={item} readOnly={lockedOrReadOnly} onAnswer={onAnswerQuestion} />}
          {(item.kind === "image" || item.kind === "asset" || item.kind === "sketch") && (
            <CanvasAssetNode item={item} thumbEdge={thumbEdge} readOnly={lockedOrReadOnly} onPreview={onPreviewAsset} onAnnotate={onAnnotateAsset} onAutoRatio={onAutoRatioAsset} />
          )}
          {item.kind === "link" && <CanvasLinkNode item={item} />}
          {item.kind === "paper" && (
            <CanvasPaperNode
              item={item}
              thumbEdge={thumbEdge}
              readOnly={lockedOrReadOnly}
              onExpand={(p) => {
                if (onDrillSelect?.(p)) return;
                onExpandPaper(p);
              }}
            />
          )}
          {item.kind === "frame" && (
            <div className="cv-frame-head" title="Drag to move">
              <span className="cv-item-grip" aria-hidden="true"><Icon name="grip" size={14} /></span>
              {editing ? (
                <input
                  className="cv-frame-input"
                  autoFocus
                  defaultValue={item.text}
                  aria-label="Frame title"
                  onFocus={(e) => moveCaretToEnd(e.currentTarget)}
                  onPointerDown={(e) => e.stopPropagation()}
                  onBlur={(e) => onEdit(null, e.currentTarget.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") onEdit(null, e.currentTarget.value);
                    else if (e.key === "Escape") onEdit(null);
                  }}
                />
              ) : (
                <span
                  className="cv-frame-title"
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (onDrillSelect?.(item)) return;
                    if (!lockedOrReadOnly) onEdit(item);
                  }}
                >
                  {item.text || "Frame"}
                </span>
              )}
            </div>
          )}
        </>
      )}
      {pins.map((p, idx) => (
        <button
          key={p.id}
          type="button"
          className={`cv-pin${p.status !== "open" ? " resolved" : ""}`}
          style={{ left: `${Math.max(4, Math.min(94, (p.anchorX ?? 0.5) * 100))}%`, top: `${Math.max(4, Math.min(94, (p.anchorY ?? 0.2) * 100))}%` }}
          title={p.body}
          aria-label={`Comment pin ${idx + 1}: ${p.body}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenPin(p);
          }}
        >
          {idx + 1}
        </button>
      ))}
      {!lockedOrReadOnly && (
        <>
          {(item.kind === "note" || item.kind === "image" || item.kind === "sketch") && (
            <span className="cv-handle grip" data-handle="grip" title="Drag to move" onPointerDown={(e) => onDown(e, item, "body")}>
              <Icon name="grip" size={14} />
            </span>
          )}
          <span className="cv-handle connect" data-handle="connect" title="Drag to another item to draw an arrow" onPointerDown={(e) => onDown(e, item, "connect")} />
          <span className="cv-handle resize" data-handle="resize" title="Resize" onPointerDown={(e) => onDown(e, item, "resize")} />
        </>
      )}
    </div>
  );
});

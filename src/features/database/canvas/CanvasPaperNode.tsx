import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../components/Icon";
import { thumbUrl } from "../../../lib/attachments";
import type { CanvasItem } from "../../../types";
import {
  isDarkTheme,
  PAPER_DIMS,
  type PaperSize,
  type PaperTemplate,
  type PaperTone,
  renderTemplate,
  resolvePaperColors,
  subscribeThemeChange,
} from "../../ink/inkEngine";

export interface PaperMeta {
  template?: PaperTemplate;
  pageSize?: PaperSize;
  tone?: PaperTone;
  pageCount?: number;
  strokesHash?: string;
  transcript?: string;
}

function parseMeta(raw?: string): PaperMeta {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as PaperMeta;
  } catch {
    return {};
  }
}

export function CanvasPaperNode({
  item,
  thumbEdge,
  readOnly,
  onExpand,
}: {
  item: CanvasItem;
  thumbEdge: 320 | 640 | 1280;
  readOnly: boolean;
  onExpand: (item: CanvasItem) => void;
}) {
  const meta = parseMeta(item.metaJson);
  const template = meta.template ?? "dot";
  const tone: PaperTone = meta.tone ?? "auto";
  const pageSize: PaperSize = meta.pageSize && meta.pageSize in PAPER_DIMS ? meta.pageSize : "a4";
  const [paperW, paperH] = PAPER_DIMS[pageSize];
  const previewW = Math.min(paperW, 400);
  const previewH = Math.max(1, Math.round(paperH * (previewW / paperW)));
  const pageCount = meta.pageCount ?? 1;
  const previewRef = useRef<HTMLCanvasElement>(null);
  const [dark, setDark] = useState(isDarkTheme);

  useEffect(() => {
    if (tone !== "auto" || item.attachmentHash) return;
    setDark(isDarkTheme());
    return subscribeThemeChange(() => setDark(isDarkTheme()));
  }, [tone, item.attachmentHash]);

  useEffect(() => {
    if (item.attachmentHash) return;
    const canvas = previewRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const scale = previewW / paperW;
    const { bg } = resolvePaperColors(tone, dark);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, paperW, paperH);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, paperW, paperH);
    renderTemplate(ctx, paperW, paperH, template, tone, dark);
  }, [item.attachmentHash, paperW, paperH, previewW, template, tone, dark]);

  return (
    <div className={`cv-paper template-${template} tone-${tone}`}>
      <div className="cv-paper-head" title="Drag to move">
        <span className="cv-item-grip" aria-hidden="true"><Icon name="grip" size={14} /></span>
        <span className="cv-paper-title">{item.text || "Paper sheet"}</span>
        <span className="cv-paper-meta">{pageSize} · {template} · {pageCount}p</span>
        {!readOnly && (
          <button
            type="button"
            className="icon-btn cv-open"
            title="Open in Ink Studio"
            aria-label={`Open ${item.text || "Paper sheet"} in Ink Studio`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => onExpand(item)}
          >
            <Icon name="expand" size={13} />
          </button>
        )}
      </div>
      <div className="cv-paper-body" onDoubleClick={(e) => { e.stopPropagation(); if (!readOnly) onExpand(item); }}>
        {item.attachmentHash ? (
          <img
            className="cv-paper-sheet"
            style={{ aspectRatio: `${paperW} / ${paperH}` }}
            src={thumbUrl(item.attachmentHash, thumbEdge)}
            alt={item.text || "Paper sheet"}
            draggable={false}
            decoding="async"
          />
        ) : (
          <>
            <canvas
              ref={previewRef}
              width={previewW}
              height={previewH}
              className="cv-paper-sheet"
              style={{ aspectRatio: `${paperW} / ${paperH}` }}
              aria-label={`${pageSize} ${template} paper preview`}
            />
            {!readOnly && <span className="cv-paper-hint">Double-click to write</span>}
          </>
        )}
      </div>
    </div>
  );
}

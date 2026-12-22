import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../components/Icon";
import { attachmentUrl, thumbUrl } from "../../../lib/attachments";
import type { CanvasItem } from "../../../types";
import {
  type InkDocument,
  isDarkTheme,
  PAPER_DIMS,
  type PaperSize,
  type PaperTemplate,
  type PaperTone,
  renderPage,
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
  previewDirty?: boolean;
}

const docCache = new Map<string, InkDocument>();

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
  const useLiveCanvas = !item.attachmentHash || Boolean(meta.previewDirty);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const [dark, setDark] = useState(isDarkTheme);
  const [inkDoc, setInkDoc] = useState<InkDocument | null>(() => (meta.strokesHash ? docCache.get(meta.strokesHash) ?? null : null));

  useEffect(() => {
    if (!useLiveCanvas || tone !== "auto") return;
    setDark(isDarkTheme());
    return subscribeThemeChange(() => setDark(isDarkTheme()));
  }, [useLiveCanvas, tone]);

  useEffect(() => {
    const hash = meta.strokesHash;
    if (!useLiveCanvas || !hash) {
      setInkDoc(null);
      return;
    }
    const cached = docCache.get(hash);
    if (cached) {
      setInkDoc(cached);
      return;
    }
    let alive = true;
    fetch(attachmentUrl(hash))
      .then((res) => (res.ok ? (res.json() as Promise<InkDocument>) : null))
      .then((doc) => {
        if (!doc) return;
        docCache.set(hash, doc);
        if (alive) setInkDoc(doc);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [useLiveCanvas, meta.strokesHash]);

  useEffect(() => {
    if (!useLiveCanvas) return;
    const canvas = previewRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const scale = previewW / paperW;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, paperW, paperH);
    const page = inkDoc?.pages?.[0];
    if (page) {
      renderPage(ctx, { ...page, template, tone }, paperW, paperH, dark);
    } else {
      const { bg } = resolvePaperColors(tone, dark);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, paperW, paperH);
      renderTemplate(ctx, paperW, paperH, template, tone, dark);
    }
  }, [useLiveCanvas, inkDoc, paperW, paperH, previewW, template, tone, dark]);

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
        {!useLiveCanvas && item.attachmentHash ? (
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
            {!item.attachmentHash && !readOnly && <span className="cv-paper-hint">Double-click to write</span>}
          </>
        )}
      </div>
    </div>
  );
}

import { useEffect, useState } from "react";
import { Icon } from "../../../components/Icon";
import { attachmentUrl, thumbUrl } from "../../../lib/attachments";
import type { CanvasItem } from "../../../types";

interface AssetMeta {
  name?: string;
  mime?: string;
  size?: number;
  caption?: string;
}

function parseMeta(raw?: string): AssetMeta {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as AssetMeta;
  } catch {
    return {};
  }
}

function formatSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function mediaKindFromAsset(item: CanvasItem): "image" | "audio" | "video" | "pdf" | "file" {
  const meta = parseMeta(item.metaJson);
  const mime = (meta.mime ?? "").toLowerCase();
  const ext = (meta.name ?? "").split(".").pop()?.toLowerCase() ?? "";
  if (item.kind === "image" || item.kind === "sketch" || mime.startsWith("image/")) return "image";
  if (mime.startsWith("audio/") || ["mp3", "wav", "ogg", "m4a", "flac"].includes(ext)) return "audio";
  if (mime.startsWith("video/") || ["mp4", "webm", "mov", "mkv"].includes(ext)) return "video";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  return "file";
}

export function CanvasAssetNode({
  item,
  thumbEdge,
  readOnly,
  onPreview,
  onAnnotate,
  onAutoRatio,
}: {
  item: CanvasItem;
  thumbEdge: 320 | 640 | 1280;
  readOnly: boolean;
  onPreview?: (item: CanvasItem) => void;
  onAnnotate?: (item: CanvasItem) => void;
  onAutoRatio?: (item: CanvasItem, natW: number, natH: number) => void;
}) {
  const meta = parseMeta(item.metaJson);
  const kind = mediaKindFromAsset(item);
  const hash = item.attachmentHash;
  const label = meta.name || item.text || kind;
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [hash, thumbEdge]);

  if (!hash) {
    return (
      <div className="cv-asset-broken">
        <Icon name="image" size={18} />
        <span>Missing attachment</span>
      </div>
    );
  }

  if (kind === "image") {
    return (
      <div className="cv-asset-img-wrap">
        {imgError ? (
          <div className="cv-asset-broken">
            <Icon name="image" size={18} />
            <span>Image unavailable</span>
          </div>
        ) : (
          <img className="cv-image" src={thumbUrl(hash, thumbEdge)} alt={label} draggable={false} decoding="async" onError={() => setImgError(true)} />
        )}
        <div className="cv-asset-overlay">
          {onPreview && (
            <button type="button" className="cv-asset-btn" title="Preview" aria-label={`Preview ${label}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => onPreview(item)}>
              <Icon name="eye" size={13} />
            </button>
          )}
          {!readOnly && onAnnotate && (
            <button type="button" className="cv-asset-btn" title="Annotate / redline" aria-label={`Annotate ${label}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => onAnnotate(item)}>
              <Icon name="canvas" size={13} />
            </button>
          )}
        </div>
        {(meta.caption || item.text) && <span className="cv-asset-caption">{meta.caption || item.text}</span>}
      </div>
    );
  }

  return (
    <div className="cv-asset-card">
      <div className="cv-asset-head" title="Drag to move">
        <span className="cv-item-grip" aria-hidden="true"><Icon name="grip" size={14} /></span>
        <Icon name="page" size={15} />
        <span className="cv-asset-name" title={label}>{label}</span>
        {meta.size ? <span className="cv-asset-size">{formatSize(meta.size)}</span> : null}
      </div>
      {kind === "audio" && (
        <audio className="cv-asset-audio" controls preload="metadata" src={attachmentUrl(hash)} onPointerDown={(e) => e.stopPropagation()} />
      )}
      {kind === "video" && (
        <video
          className="cv-asset-video"
          controls
          preload="metadata"
          src={attachmentUrl(hash)}
          onPointerDown={(e) => e.stopPropagation()}
          onLoadedMetadata={(e) => {
            if (readOnly || !onAutoRatio) return;
            const v = e.currentTarget;
            if (v.videoWidth <= 0 || v.videoHeight <= 0) return;
            const bodyW = Math.max(1, item.w - 24);
            const bodyH = Math.max(1, item.h - 46);
            if (Math.abs(bodyH / bodyW - v.videoHeight / v.videoWidth) > 0.04) {
              onAutoRatio(item, v.videoWidth, v.videoHeight);
            }
          }}
        />
      )}
      {(kind === "pdf" || kind === "file") && (
        <div className="cv-asset-actions">
          {onPreview && (
            <button type="button" className="btn" onClick={() => onPreview(item)}>
              Open preview
            </button>
          )}
        </div>
      )}
      {(meta.caption || (item.text && item.text !== meta.name)) && <p className="cv-card-text">{meta.caption || item.text}</p>}
    </div>
  );
}

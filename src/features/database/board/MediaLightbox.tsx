import { useEffect, useRef, useState } from "react";
import { Icon } from "../../../components/Icon";
import { attachmentUrl } from "../../../lib/attachments";
import { ipc, toAppError } from "../../../lib/ipc";
import { useWorkspace } from "../../../stores/workspace";
import "./review-drawer.css";

export interface MediaAsset {
  blockId: string;
  kind: "image" | "audio" | "video" | "pdf" | "file";
  attachmentId?: string | null;
  hash: string;
  name: string;
  mime?: string;
}

export function MediaLightbox({
  assets,
  initialIndex,
  onClose,
  onAnnotate,
}: {
  assets: MediaAsset[];
  initialIndex: number;
  onClose: () => void;
  onAnnotate?: (asset: MediaAsset) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [index, setIndex] = useState(initialIndex);
  const [zoomed, setZoomed] = useState(false);
  const [zoomWidth, setZoomWidth] = useState<number | null>(null);
  const setError = useWorkspace((s) => s.setError);

  const asset = assets[index];

  useEffect(() => {
    const el = dialogRef.current;
    if (el && !el.open) el.showModal();
  }, []);

  useEffect(() => {
    setZoomed(false);
    setZoomWidth(null);
  }, [index]);

  const toggleZoom = () => {
    if (zoomed) {
      setZoomed(false);
      setZoomWidth(null);
      return;
    }
    const rectW = imgRef.current?.getBoundingClientRect().width ?? 0;
    const natW = imgRef.current?.naturalWidth ?? 0;
    const target = Math.round(Math.max(rectW * 1.75, natW > rectW ? natW : rectW * 1.75));
    setZoomWidth(target > 0 ? target : null);
    setZoomed(true);
  };

  if (!asset) return null;

  const prev = () => setIndex((i) => (i - 1 + assets.length) % assets.length);
  const next = () => setIndex((i) => (i + 1) % assets.length);
  const src = attachmentUrl(asset.hash);

  return (
    <dialog
      ref={dialogRef}
      className="media-lightbox"
      aria-label={asset.name}
      onClose={onClose}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onPointerCancel={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft" && assets.length > 1) {
          e.preventDefault();
          prev();
        } else if (e.key === "ArrowRight" && assets.length > 1) {
          e.preventDefault();
          next();
        }
      }}
    >
      <div className="lightbox-head">
        <span className="lightbox-title">{asset.name}</span>
        <div className="lightbox-actions">
          {asset.kind === "image" && onAnnotate && (
            <button type="button" className="btn" onClick={() => onAnnotate(asset)}>
              <Icon name="edit" size={14} />
              Annotate
            </button>
          )}
          {asset.kind === "image" && (
            <button type="button" className="btn" onClick={toggleZoom}>
              {zoomed ? "1x" : "2x"}
            </button>
          )}
          {(asset.attachmentId || asset.hash) && (
            <button
              type="button"
              className="btn"
              onClick={() =>
                void (asset.attachmentId
                  ? ipc.attachmentSaveAs(asset.attachmentId)
                  : ipc.attachmentSaveHashAs(asset.hash, asset.name)
                ).catch((err) => setError(toAppError(err).message))
              }
            >
              Download
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="Close preview" onClick={onClose}>
            <Icon name="close" size={16} />
          </button>
        </div>
      </div>

      <div className="lightbox-body">
        {assets.length > 1 && (
          <button type="button" className="icon-btn lightbox-nav prev" aria-label="Previous asset" onClick={prev}>
            <Icon name="back" size={18} />
          </button>
        )}

        <div className="lightbox-scroll">
          <div className={`lightbox-stage${zoomed ? " zoomed" : ""}`}>
            {asset.kind === "image" && (
              <img
                ref={imgRef}
                src={src}
                alt={asset.name}
                style={zoomed && zoomWidth ? { width: zoomWidth } : undefined}
                onClick={toggleZoom}
              />
            )}
            {asset.kind === "video" && <video src={src} controls />}
            {asset.kind === "audio" && <audio src={src} controls />}
            {asset.kind === "pdf" && <iframe src={src} title={asset.name} />}
            {asset.kind === "file" && (
              <div className="lightbox-file">
                <Icon name="page" size={32} />
                <p>{asset.name}</p>
              </div>
            )}
          </div>
        </div>

        {assets.length > 1 && (
          <button type="button" className="icon-btn lightbox-nav next" aria-label="Next asset" onClick={next}>
            <Icon name="forward" size={18} />
          </button>
        )}
      </div>
    </dialog>
  );
}

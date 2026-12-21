import { Icon } from "../../../components/Icon";
import type { CanvasItem } from "../../../types";

interface LinkMeta {
  url?: string;
  title?: string;
  description?: string;
}

function parseMeta(raw?: string): LinkMeta {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as LinkMeta;
  } catch {
    return {};
  }
}

function safeHttpUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function CanvasLinkNode({ item }: { item: CanvasItem }) {
  const meta = parseMeta(item.metaJson);
  const url = safeHttpUrl(meta.url ?? item.text);
  const host = url ? new URL(url).hostname : "Link";
  return (
    <div className="cv-link-card">
      <div className="cv-link-head" title="Drag to move">
        <span className="cv-item-grip" aria-hidden="true"><Icon name="grip" size={14} /></span>
        <Icon name="link" size={14} />
        <span className="cv-link-host">{host}</span>
        {url && (
          <a
            className="icon-btn cv-open"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${meta.title || host}`}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <Icon name="open" size={13} />
          </a>
        )}
      </div>
      <div className="cv-link-title">{meta.title || item.text || url || "Untitled link"}</div>
      {meta.description && <p className="cv-card-text">{meta.description}</p>}
    </div>
  );
}

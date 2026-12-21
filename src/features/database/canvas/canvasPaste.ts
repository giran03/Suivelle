import { ipc } from "../../../lib/ipc";
import type { Attachment } from "../../../types";

export type CanvasMediaKind = "image" | "audio" | "video" | "pdf";

/** Returns a sanitized public http/https URL if `raw` is a single URL without credentials. */
export function parsePublicHttpUrl(raw: string): string | null {
  const source = raw.trim();
  if (!source || source.length > 8192 || /\s/.test(source) || !/^https?:\/\/\S+$/i.test(source)) {
    return null;
  }
  try {
    const url = new URL(source);
    if (url.username || url.password) return null;
    return source;
  } catch {
    return null;
  }
}

/** Fast extension-based media kind hint for URLs before falling back to `media_url_info`. */
export function mediaExtHint(source: string): CanvasMediaKind | null {
  try {
    const ext = new URL(source).pathname.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
    if (!ext) return null;
    if (["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg", "apng"].includes(ext)) return "image";
    if (["mp3", "wav", "ogg", "oga", "m4a", "aac", "flac", "opus"].includes(ext)) return "audio";
    if (["mp4", "webm", "mov", "m4v", "ogv"].includes(ext)) return "video";
    if (ext === "pdf") return "pdf";
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolves whether `rawUrl` points to downloadable media (via extension hint or
 * `ipc.mediaUrlInfo`), then downloads and stores it as a workspace attachment.
 * Returns `null` when `rawUrl` is not a downloadable media URL.
 */
export async function importCanvasMediaUrl(
  workspaceId: string,
  rawUrl: string,
): Promise<Attachment | null> {
  const source = parsePublicHttpUrl(rawUrl);
  if (!source) return null;
  let kind = mediaExtHint(source);
  if (!kind) {
    try {
      kind = (await ipc.mediaUrlInfo(source))?.kind ?? null;
    } catch {
      return null;
    }
  }
  if (!kind) return null;
  return ipc.attachmentImportUrl(workspaceId, source);
}

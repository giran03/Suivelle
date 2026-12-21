import { afterEach, describe, expect, it, vi } from "vitest";
import { ipc } from "../../../lib/ipc";
import type { Attachment } from "../../../types";
import { importCanvasMediaUrl, mediaExtHint, parsePublicHttpUrl } from "./canvasPaste";

describe("canvasPaste", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates public http/https URLs and rejects credentials or whitespace", () => {
    expect(parsePublicHttpUrl("  https://example.com/pic.gif  ")).toBe("https://example.com/pic.gif");
    expect(parsePublicHttpUrl("https://user:pass@example.com/pic.jpg")).toBeNull();
    expect(parsePublicHttpUrl("ftp://example.com/pic.jpg")).toBeNull();
    expect(parsePublicHttpUrl("not a url")).toBeNull();
  });

  it("detects media extensions including animated gif and video", () => {
    expect(mediaExtHint("https://cdn.example.com/anim.gif?v=1")).toBe("image");
    expect(mediaExtHint("https://cdn.example.com/photo.JPG")).toBe("image");
    expect(mediaExtHint("https://cdn.example.com/clip.mp4")).toBe("video");
    expect(mediaExtHint("https://cdn.example.com/track.mp3")).toBe("audio");
    expect(mediaExtHint("https://cdn.example.com/doc.pdf")).toBe("pdf");
    expect(mediaExtHint("https://cdn.example.com/images?id=123")).toBeNull();
  });

  it("downloads extensionless image URLs after mediaUrlInfo confirms kind", async () => {
    const inspect = vi
      .spyOn(ipc, "mediaUrlInfo")
      .mockResolvedValue({ kind: "image", mime: "image/gif", name: "anim.gif", size: 420 });
    const fakeAtt = {
      id: "att-1",
      workspaceId: "ws-1",
      hash: "a".repeat(64),
      originalName: "anim.gif",
      mimeType: "image/gif",
      size: 420,
      createdAt: "2026-01-01T00:00:00Z",
    } as Attachment;
    const download = vi.spyOn(ipc, "attachmentImportUrl").mockResolvedValue(fakeAtt);

    const res = await importCanvasMediaUrl("ws-1", "https://media.example.com/fetch?id=99");
    expect(inspect).toHaveBeenCalledWith("https://media.example.com/fetch?id=99");
    expect(download).toHaveBeenCalledWith("ws-1", "https://media.example.com/fetch?id=99");
    expect(res).toEqual(fakeAtt);
  });

  it("skips download when URL is not media", async () => {
    vi.spyOn(ipc, "mediaUrlInfo").mockResolvedValue(null);
    const download = vi.spyOn(ipc, "attachmentImportUrl");

    const res = await importCanvasMediaUrl("ws-1", "https://example.com/article");
    expect(res).toBeNull();
    expect(download).not.toHaveBeenCalled();
  });
});

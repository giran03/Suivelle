import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { syncDialog } from "../../lib/dialog";
import { newId } from "../../lib/ids";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { CanvasBoard, CanvasItem, Page } from "../../types";
import { bounds, gridSlots } from "../database/canvas/viewport";
import { useSendToCanvas } from "./sendToCanvasStore";

export { useSendToCanvas };

const CARD_W = 560;
const CARD_H = 620;

export async function addPageToCanvas(canvasId: string, canvasTitle: string, targetPage: Page): Promise<void> {
  const data = await ipc.canvasBoardLoad(canvasId);
  if (data.items.some((i) => i.kind === "page" && i.pageId === targetPage.id)) {
    useWorkspace.getState().notify(`Already on “${canvasTitle || "Untitled canvas"}”`, () => void useWorkspace.getState().openPage(canvasId), "Open");
    return;
  }
  const all = bounds(data.items);
  const origin = all ? { x: all.x, y: all.y + all.h + 48 } : { x: 0, y: 0 };
  const [slot] = gridSlots(1, origin, { w: CARD_W, h: CARD_H });
  const z = data.items.reduce((m, i) => Math.max(m, i.z), 0) + 1;
  const item: CanvasItem = {
    id: newId(),
    kind: "page",
    recordId: null,
    pageId: targetPage.id,
    text: "",
    attachmentHash: null,
    x: Math.round(slot.x),
    y: Math.round(slot.y),
    w: CARD_W,
    h: CARD_H,
    z,
    color: null,
  };
  await ipc.canvasBoardApply(canvasId, [{ op: "upsert_item", item }]);
  useWorkspace.getState().notify(
    `Added to “${canvasTitle || "Untitled canvas"}”`,
    () => void useWorkspace.getState().openPage(canvasId),
    "Open",
  );
}

/** Modal picker to send an existing page onto an existing canvas or a brand-new canvas. */
export function SendToCanvasModal() {
  const page = useSendToCanvas((s) => s.page);
  const close = useSendToCanvas((s) => s.close);
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [boards, setBoards] = useState<CanvasBoard[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const el = dialogRef.current;
    if (el) syncDialog(el, !!page);
  }, [page]);

  useEffect(() => {
    if (!page || !workspaceId) return;
    let alive = true;
    setLoading(true);
    setError("");
    ipc
      .canvasBoardList(workspaceId)
      .then((list) => {
        if (alive) setBoards(list.filter((b) => b.id !== page.id));
      })
      .catch((e) => {
        if (alive) setError(toAppError(e).message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [page, workspaceId]);

  const pick = async (canvasId: string, canvasTitle: string) => {
    if (!page || busy) return;
    setBusy(true);
    setError("");
    try {
      await addPageToCanvas(canvasId, canvasTitle, page);
      close();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  const createWithPage = async () => {
    if (!page || busy) return;
    setBusy(true);
    setError("");
    try {
      const created = await useWorkspace.getState().createCanvas(null, page.title || "Untitled canvas");
      if (created) {
        await addPageToCanvas(created.id, created.title, page);
      }
      close();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal send-canvas-modal"
      aria-label="Send page to canvas"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) close();
      }}
    >
      {page && (
        <>
          <div className="modal-head">
            <h2>Send “{page.title || "Untitled"}” to canvas</h2>
            <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
              <Icon name="close" />
            </button>
          </div>
          <div className="modal-body">
            {error && <p className="error-text" role="alert">{error}</p>}
            <button type="button" className="btn primary" disabled={busy} onClick={() => void createWithPage()}>
              <Icon name="plus" size={14} />
              <span>New canvas with this page</span>
            </button>
            {loading ? (
              <p className="muted" role="status">Loading canvases…</p>
            ) : boards.length === 0 ? (
              <p className="muted">No other canvases in this workspace yet.</p>
            ) : (
              <ul className="send-canvas-list" aria-label="Existing canvases">
                {boards.map((b) => (
                  <li key={b.id}>
                    <button type="button" className="send-canvas-row" disabled={busy} onClick={() => void pick(b.id, b.name)}>
                      <Icon name="canvas" size={15} />
                      <span>{b.name || "Untitled canvas"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </dialog>
  );
}

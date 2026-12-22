import { lazy, Suspense } from "react";
import { newId } from "../../../lib/ids";
import { ipc } from "../../../lib/ipc";
import { useWorkspace } from "../../../stores/workspace";
import type { CanvasItem, CanvasScopeKind } from "../../../types";
import { type InkDocument, PAPER_DIMS } from "../../ink/inkEngine";
import { parseJsonObj } from "./CanvasNode";
import type { useCanvas } from "./useCanvas";

const InkStudio = lazy(() => import("../../ink/InkStudio").then((m) => ({ default: m.InkStudio })));

const PAPER_CHROME_X = 2;
const PAPER_CHROME_Y = 34;

export function CanvasStudioModals({
  annotateTarget,
  paperTarget,
  scopeKind,
  scopeId,
  canvas,
  itemsRef,
  topZ,
  loadReview,
  onCloseAnnotate,
  onClosePaper,
}: {
  annotateTarget: CanvasItem | null;
  paperTarget: { item: CanvasItem; doc: InkDocument | null } | null;
  scopeKind: CanvasScopeKind;
  scopeId: string;
  canvas: ReturnType<typeof useCanvas>;
  itemsRef: React.RefObject<readonly CanvasItem[]>;
  topZ: () => number;
  loadReview: () => Promise<void>;
  onCloseAnnotate: () => void;
  onClosePaper: () => void;
}) {
  const workspace = useWorkspace((s) => s.workspace);
  if (!workspace) return null;

  return (
    <>
      {annotateTarget && (
        <Suspense fallback={null}>
          <InkStudio
            workspaceId={workspace.id}
            initialBackdropHash={annotateTarget.attachmentHash}
            initialTitle={`Redline: ${annotateTarget.text || "image"}`}
            allowOverwrite
            onClose={onCloseAnnotate}
            onSave={async (res) => {
              if (res.saveMode === "overwrite") {
                const prevMeta = parseJsonObj(annotateTarget.metaJson);
                const updated: CanvasItem = {
                  ...annotateTarget,
                  text: res.title || annotateTarget.text,
                  attachmentHash: res.previewHash,
                  metaJson: JSON.stringify({
                    ...prevMeta,
                    strokesHash: res.strokesHash,
                    transcript: res.transcript,
                  }),
                };
                canvas.commit([{ op: "upsert_item", item: updated }]);
              } else {
                const redline: CanvasItem = {
                  id: newId(),
                  kind: "sketch",
                  recordId: null,
                  text: res.title,
                  attachmentHash: res.previewHash,
                  metaJson: JSON.stringify({ strokesHash: res.strokesHash, transcript: res.transcript, backdropItemId: annotateTarget.id }),
                  x: annotateTarget.x + 24,
                  y: annotateTarget.y + 24,
                  w: annotateTarget.w,
                  h: annotateTarget.h,
                  z: topZ(),
                  color: null,
                  parentId: annotateTarget.parentId ?? null,
                };
                canvas.commit([{ op: "upsert_item", item: redline }]);
              }
              if (res.postToThread) {
                await ipc.canvasThreadAdd({
                  scopeKind,
                  scopeId,
                  itemId: annotateTarget.id,
                  kind: "feedback",
                  body: res.transcript ? `Redline: ${res.transcript}` : `Added redline sketch (${res.title})`,
                  attachmentHashes: [res.previewHash],
                });
                await loadReview();
              }
              onCloseAnnotate();
            }}
          />
        </Suspense>
      )}
      {paperTarget && (
        <Suspense fallback={null}>
          <InkStudio
            workspaceId={workspace.id}
            initialDoc={paperTarget.doc}
            initialTitle={paperTarget.item.text || "Paper sheet"}
            onClose={onClosePaper}
            onAutoSave={(res) => {
              const live = itemsRef.current.find((i) => i.id === paperTarget.item.id) ?? paperTarget.item;
              const prevMeta = parseJsonObj(live.metaJson);
              delete prevMeta.previewDirty;
              const [pw, ph] = PAPER_DIMS[res.pageSize];
              const nextH = Math.round((live.w - PAPER_CHROME_X) * (ph / pw)) + PAPER_CHROME_Y;
              canvas.apply([
                {
                  op: "upsert_item",
                  item: {
                    ...live,
                    h: nextH,
                    text: res.title,
                    attachmentHash: res.previewHash,
                    metaJson: JSON.stringify({
                      ...prevMeta,
                      strokesHash: res.strokesHash,
                      pageSize: res.pageSize,
                      template: res.template,
                      tone: res.tone,
                      pageCount: res.pageCount,
                      transcript: res.transcript,
                    }),
                  },
                },
              ]);
            }}
            onSave={async (res) => {
              const live = itemsRef.current.find((i) => i.id === paperTarget.item.id) ?? paperTarget.item;
              const prevMeta = parseJsonObj(live.metaJson);
              delete prevMeta.previewDirty;
              const [pw, ph] = PAPER_DIMS[res.pageSize];
              const nextH = Math.round((live.w - PAPER_CHROME_X) * (ph / pw)) + PAPER_CHROME_Y;
              canvas.commit([
                {
                  op: "upsert_item",
                  item: {
                    ...live,
                    h: nextH,
                    text: res.title,
                    attachmentHash: res.previewHash,
                    metaJson: JSON.stringify({
                      ...prevMeta,
                      strokesHash: res.strokesHash,
                      pageSize: res.pageSize,
                      template: res.template,
                      tone: res.tone,
                      pageCount: res.pageCount,
                      transcript: res.transcript,
                    }),
                  },
                },
              ]);
              onClosePaper();
            }}
          />
        </Suspense>
      )}
    </>
  );
}

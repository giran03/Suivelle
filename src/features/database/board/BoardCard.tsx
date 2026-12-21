import { useDraggable, useDroppable } from "@dnd-kit/core";
import { memo, useState } from "react";
import { Icon } from "../../../components/Icon";
import { READ_ONLY } from "../../../lib/access";
import { thumbUrl } from "../../../lib/attachments";
import type { Property, RecordPreview, RecordRow } from "../../../types";
import { TaskScheduleHandle } from "../../calendar/taskDrag";
import { CardProp } from "../cells";
import { isEmptyValue } from "../model";
import { REVIEW_STATUS_LABEL } from "./useBoard";

export type CardDensity = "small" | "medium" | "large";
export type CardCoverMode = "none" | "cover" | "cover_excerpt";

const MAX_PROPS_BY_DENSITY: Record<CardDensity, number> = {
  small: 3,
  medium: 6,
  large: 8,
};

export interface BoardCardProps {
  row: RecordRow;
  preview?: RecordPreview;
  props: Property[];
  cellId: string;
  density: CardDensity;
  coverMode: CardCoverMode;
  editing: boolean;
  selected: boolean;
  focused: boolean;
  draggable: boolean;
  reorderable: boolean;
  dropIndicator: "before" | "after" | null;
  onOpen: (row: RecordRow) => void;
  onSelectToggle: (rowId: string) => void;
  onEditTitle: (rowId: string) => void;
  onMenu: (e: { clientX: number; clientY: number }, row: RecordRow) => void;
  onTitle: (row: RecordRow, title: string) => void;
  onFileDrop: (row: RecordRow, files: File[]) => void;
}

export const BoardCard = memo(function BoardCard({
  row,
  preview,
  props,
  cellId,
  density,
  coverMode,
  editing,
  selected,
  focused,
  draggable,
  reorderable,
  dropIndicator,
  onOpen,
  onSelectToggle,
  onEditTitle,
  onMenu,
  onTitle,
  onFileDrop,
}: BoardCardProps) {
  const [brokenHash, setBrokenHash] = useState<string | null>(null);
  const [fileOver, setFileOver] = useState(false);

  const drag = useDraggable({
    id: `card:${row.id}`,
    data: { row, cellId },
    disabled: READ_ONLY || !draggable || editing,
  });
  const drop = useDroppable({
    id: `drop:${cellId}|${row.id}`,
    data: { rowId: row.id, cellId },
    disabled: READ_ONLY || !reorderable || editing,
  });

  const setRefs = (el: HTMLDivElement | null) => {
    drag.setNodeRef(el);
    drop.setNodeRef(el);
  };

  const maxProps = MAX_PROPS_BY_DENSITY[density];
  const shown = props
    .filter((p) => !isEmptyValue(row.values[p.id]) || ["unique_id", "created_time", "updated_time"].includes(p.type))
    .slice(0, maxProps);

  const brokenCover = !!preview?.imageHash && brokenHash === preview.imageHash;
  const showCover = coverMode !== "none" && !!preview?.imageHash && !brokenCover;
  const showExcerpt = coverMode === "cover_excerpt" && !!preview?.text;
  const ageDays = row.updatedAt ? Math.floor((Date.now() - Date.parse(row.updatedAt)) / 86_400_000) : 0;
  const hasFooter =
    ageDays >= 7 ||
    (!!preview &&
      (!!preview.createdBy ||
        preview.attachmentCount > 0 ||
        preview.hasSketch ||
        preview.openQuestions > 0 ||
        preview.noteCount > 0 ||
        !!preview.reviewStatus ||
        preview.agentWaiting));

  const onDragOverFiles = (e: React.DragEvent) => {
    if (READ_ONLY || !e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (!fileOver) setFileOver(true);
  };

  const onDropFiles = (e: React.DragEvent) => {
    if (READ_ONLY || !e.dataTransfer.files?.length) return;
    e.preventDefault();
    e.stopPropagation();
    setFileOver(false);
    onFileDrop(row, Array.from(e.dataTransfer.files));
  };

  return (
    <div
      ref={setRefs}
      {...drag.listeners}
      data-card-id={row.id}
      tabIndex={focused ? 0 : -1}
      className={`card${drag.isDragging ? " dragging" : ""}${selected ? " selected" : ""}${fileOver ? " file-over" : ""}${dropIndicator ? ` drop-${dropIndicator}` : ""}`}
      onClick={(e) => {
        if (editing) return;
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          onSelectToggle(row.id);
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e, row);
      }}
      onDragOver={onDragOverFiles}
      onDragLeave={() => fileOver && setFileOver(false)}
      onDrop={onDropFiles}
    >
      {showCover && preview?.imageHash && (
        <div className="card-cover">
          <img
            src={thumbUrl(preview.imageHash, density === "small" ? 320 : 640)}
            alt={preview.imageName ?? ""}
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => setBrokenHash(preview.imageHash)}
          />
        </div>
      )}

      {editing ? (
        <input
          className="card-input"
          autoFocus
          aria-label="Card title"
          defaultValue={row.title}
          placeholder="Untitled"
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
          }}
          onBlur={(e) => onTitle(row, e.currentTarget.value)}
        />
      ) : (
        <button
          type="button"
          className="card-title"
          onClick={(e) => {
            if (e.ctrlKey || e.metaKey) return;
            onOpen(row);
          }}
          onDoubleClick={(e) => {
            if (READ_ONLY) return;
            e.stopPropagation();
            onEditTitle(row.id);
          }}
        >
          {row.title || <span className="cell-placeholder">Untitled</span>}
        </button>
      )}

      {!editing && <TaskScheduleHandle row={row} />}
      {!editing && (
        <button
          type="button"
          className="icon-btn card-menu"
          aria-label={`Actions for ${row.title || "Untitled"}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onMenu(e, row);
          }}
        >
          <Icon name="more" />
        </button>
      )}

      {showExcerpt && <p className="card-excerpt">{preview?.text}</p>}

      {shown.length > 0 && (
        <div className="card-props">
          {shown.map((p) => (
            <div key={p.id} className="card-prop" title={p.name}>
              <CardProp prop={p} row={row} />
            </div>
          ))}
        </div>
      )}

      {hasFooter && preview && (
        <div className="card-footer">
          {preview.agentWaiting && (
            <span className="card-badge waiting" title="Agent is waiting for your review">
              <span className="waiting-dot" aria-hidden="true" />
              Waiting
            </span>
          )}
          {preview.reviewStatus && preview.reviewStatus !== "none" && (
            <span className={`card-badge review-${preview.reviewStatus}`}>
              {REVIEW_STATUS_LABEL[preview.reviewStatus as keyof typeof REVIEW_STATUS_LABEL] ?? preview.reviewStatus.replace("_", " ")}
            </span>
          )}
          {preview.openQuestions > 0 && (
            <span className="card-badge questions" title={`${preview.openQuestions} open question(s)`}>
              ? {preview.openQuestions}
            </span>
          )}
          {ageDays >= 7 && (
            <span className="card-badge aging" title={`Updated ${ageDays} days ago`}>
              {ageDays}d
            </span>
          )}
          {preview.noteCount > 0 && (
            <span className="card-badge" title={`${preview.noteCount} note(s)`}>
              <Icon name="comment" size={11} />
              {preview.noteCount}
            </span>
          )}
          {preview.attachmentCount > 0 && (
            <span className="card-badge" title={`${preview.attachmentCount} attachment(s)`}>
              <Icon name="image" size={11} />
              {preview.attachmentCount}
            </span>
          )}
          {preview.hasSketch && (
            <span className="card-badge" title="Contains sketch">
              <Icon name="edit" size={11} />
              Sketch
            </span>
          )}
          {preview.createdBy && (
            <span className="card-badge agent" title={`Created by ${preview.createdBy}`}>
              <Icon name="agent" size={11} />
              {preview.createdBy}
            </span>
          )}
        </div>
      )}
    </div>
  );
});

import { useDroppable } from "@dnd-kit/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useRef, useState } from "react";
import { Icon } from "../../../components/Icon";
import { READ_ONLY } from "../../../lib/access";
import type { Property, RecordPreview, RecordRow } from "../../../types";
import { BoardCard, type CardCoverMode, type CardDensity } from "./BoardCard";
import type { BoardCell } from "./useBoard";

const VIRTUAL_THRESHOLD = 25;

const ESTIMATE_HEIGHT: Record<CardDensity, number> = {
  small: 64,
  medium: 92,
  large: 120,
};

export interface BoardColumnProps {
  id: string;
  cellId: string;
  label: string;
  droppable: boolean;
  isSwimlane: boolean;
  collapsed?: boolean;
  cell: BoardCell | undefined;
  rows: RecordRow[];
  count: number;
  wipLimit?: number;
  previews: Record<string, RecordPreview>;
  cardProps: Property[];
  density: CardDensity;
  coverMode: CardCoverMode;
  editingId: string | null;
  selectedIds: ReadonlySet<string>;
  focusedId: string | null;
  canDrag: boolean;
  canReorder: boolean;
  dropTarget: { rowId: string; pos: "before" | "after" } | null;
  draftAt: "top" | "bottom" | null;
  onDraftStart: (at: "top" | "bottom") => void;
  onDraftCancel: () => void;
  onDraftSubmit: (title: string, at: "top" | "bottom", keepAdding: boolean) => void;
  onExpandColumn?: () => void;
  onOpenCard: (row: RecordRow) => void;
  onSelectToggle: (rowId: string) => void;
  onEditTitle: (rowId: string) => void;
  onCardMenu: (e: { clientX: number; clientY: number }, row: RecordRow) => void;
  onCardTitle: (row: RecordRow, title: string) => void;
  onFileDropCard: (row: RecordRow, files: File[]) => void;
  onFileDropColumn: (files: File[]) => void;
  onMore: () => void;
}

export function BoardColumn({
  id,
  cellId,
  label,
  droppable,
  isSwimlane,
  collapsed = false,
  cell,
  rows,
  count,
  previews,
  cardProps,
  density,
  coverMode,
  editingId,
  selectedIds,
  focusedId,
  canDrag,
  canReorder,
  dropTarget,
  draftAt,
  onDraftStart,
  onDraftCancel,
  onDraftSubmit,
  onExpandColumn,
  onOpenCard,
  onSelectToggle,
  onEditTitle,
  onCardMenu,
  onCardTitle,
  onFileDropCard,
  onFileDropColumn,
  onMore,
}: BoardColumnProps) {
  const drop = useDroppable({ id, disabled: !droppable });
  const scrollRef = useRef<HTMLDivElement>(null);
  const [fileOver, setFileOver] = useState(false);
  const [draftValue, setDraftValue] = useState("");

  const virtualize = !isSwimlane && !collapsed && rows.length > VIRTUAL_THRESHOLD;
  const estimate = ESTIMATE_HEIGHT[density] + (coverMode === "none" ? 0 : 96) + (coverMode === "cover_excerpt" ? 32 : 0);

  const virtualizer = useVirtualizer({
    count: virtualize ? rows.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimate,
    overscan: 6,
    enabled: virtualize,
  });

  if (collapsed) {
    return (
      <div
        ref={drop.setNodeRef}
        className={`col-cards collapsed-drop${drop.isOver ? " over" : ""}`}
        aria-label={`${label} (collapsed, ${count} items)`}
      >
        <button type="button" className="col-collapsed-btn" onClick={onExpandColumn} title={`Expand ${label}`}>
          <span className="col-collapsed-count">{count}</span>
          <span className="col-collapsed-label">{label}</span>
        </button>
      </div>
    );
  }

  const renderDraft = (at: "top" | "bottom") => {
    if (draftAt !== at) return null;
    const submit = (keepAdding: boolean) => {
      const trimmed = draftValue.trim();
      setDraftValue("");
      if (!trimmed) {
        onDraftCancel();
        return;
      }
      onDraftSubmit(trimmed, at, keepAdding);
    };
    return (
      <div className="card card-draft">
        <input
          className="card-input"
          autoFocus
          value={draftValue}
          placeholder="Card title…"
          aria-label="New card title"
          onChange={(e) => setDraftValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit(true);
            } else if (e.key === "Escape") {
              e.preventDefault();
              setDraftValue("");
              onDraftCancel();
            }
          }}
          onBlur={() => submit(false)}
        />
      </div>
    );
  };

  const renderCard = (row: RecordRow) => (
    <BoardCard
      key={row.id}
      row={row}
      preview={previews[row.id]}
      props={cardProps}
      cellId={cellId}
      density={density}
      coverMode={coverMode}
      editing={editingId === row.id}
      selected={selectedIds.has(row.id)}
      focused={focusedId === row.id}
      draggable={canDrag}
      reorderable={canReorder}
      dropIndicator={dropTarget?.rowId === row.id ? dropTarget.pos : null}
      onOpen={onOpenCard}
      onSelectToggle={onSelectToggle}
      onEditTitle={onEditTitle}
      onMenu={onCardMenu}
      onTitle={onCardTitle}
      onFileDrop={onFileDropCard}
    />
  );

  return (
    <div
      ref={drop.setNodeRef}
      className={`col-cards${drop.isOver ? " over" : ""}${fileOver ? " file-over" : ""}`}
      onDragOver={(e) => {
        if (READ_ONLY || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!fileOver) setFileOver(true);
      }}
      onDragLeave={() => fileOver && setFileOver(false)}
      onDrop={(e) => {
        if (READ_ONLY || !e.dataTransfer.files?.length) return;
        e.preventDefault();
        setFileOver(false);
        onFileDropColumn(Array.from(e.dataTransfer.files));
      }}
    >
      {renderDraft("top")}
      <div ref={scrollRef} className={virtualize ? "col-cards-scroll" : "col-cards-flow"}>
        {virtualize ? (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative", width: "100%" }}>
            {virtualizer.getVirtualItems().map((v) => {
              const row = rows[v.index];
              return (
                <div
                  key={row.id}
                  data-index={v.index}
                  ref={virtualizer.measureElement}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${v.start}px)`,
                    paddingBottom: 8,
                  }}
                >
                  {renderCard(row)}
                </div>
              );
            })}
          </div>
        ) : (
          rows.map(renderCard)
        )}
      </div>
      {cell?.loading && !rows.length && count > 0 && <div className="card skeleton" aria-hidden="true" />}
      {cell?.next && (
        <button type="button" className="load-more" disabled={cell.loading} onClick={onMore}>
          {cell.loading ? "Loading…" : `Show more (${Math.max(0, count - rows.length)})`}
        </button>
      )}
      {renderDraft("bottom")}
      {!READ_ONLY && draftAt !== "bottom" && (
        <button type="button" className="col-new" onClick={() => onDraftStart("bottom")}>
          <Icon name="plus" size={14} />
          New
        </button>
      )}
    </div>
  );
}

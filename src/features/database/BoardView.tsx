import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
} from "@dnd-kit/core";
import { Suspense, lazy, useCallback, useMemo, useRef, useState } from "react";
import { ContextMenu, type MenuItem } from "../../components/ContextMenu";
import { Icon } from "../../components/Icon";
import { READ_ONLY } from "../../lib/access";
import { thumbUrl } from "../../lib/attachments";
import { ipc, toAppError } from "../../lib/ipc";
import { useWorkspace } from "../../stores/workspace";
import type { BlockType, DbView, GroupCount, RecordRow } from "../../types";
import { copyPageLink } from "../pages/pageMenu";
import { BoardColumn } from "./board/BoardColumn";
import { moveColumnOrder, orderGroups, toggleCollapsedColumn } from "./board/boardOrder";
import { useBoard } from "./board/useBoard";
import "./board/board.css";
import { GroupLabel } from "./GroupLabel";
import { groupLabel, valueForGroup } from "./groups";
import type { useDatabase } from "./useDatabase";

export { useBoard } from "./board/useBoard";

const CardReviewDrawer = lazy(() =>
  import("./board/CardReviewDrawer").then((m) => ({ default: m.CardReviewDrawer })),
);

type Db = ReturnType<typeof useDatabase>;
type QuickChip = "all" | "review" | "questions" | "media" | "agent";

function mediaKindForFile(file: File): BlockType {
  const mime = file.type.toLowerCase();
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (mime.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif"].includes(ext)) return "image";
  if (mime.startsWith("audio/") || ["mp3", "wav", "ogg", "m4a", "flac"].includes(ext)) return "audio";
  if (mime.startsWith("video/") || ["mp4", "webm", "mov", "mkv"].includes(ext)) return "video";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  return "file";
}

function titleFromFileName(name: string): string {
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? name.slice(0, dot) : name).trim() || "Untitled";
}

export function BoardView({
  db,
  view,
  queryVersion,
  embedded = false,
}: {
  db: Db;
  view: DbView;
  queryVersion: number;
  embedded?: boolean;
}) {
  const databaseId = db.detail!.database.id;
  const board = useBoard(databaseId, view, queryVersion);
  const setError = useWorkspace((s) => s.setError);
  const notify = useWorkspace((s) => s.notify);
  const openPage = useWorkspace((s) => s.openPage);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }),
  );

  const [dragging, setDragging] = useState<RecordRow | null>(null);
  const [dropTarget, setDropTarget] = useState<{ cellId: string; rowId: string; pos: "before" | "after" } | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [chip, setChip] = useState<QuickChip>("all");
  const [boardSearch, setBoardSearch] = useState("");
  const [draft, setDraft] = useState<{ cellId: string; at: "top" | "bottom" } | null>(null);
  const [wipEdit, setWipEdit] = useState<{ key: string; value: string } | null>(null);
  const [reviewRow, setReviewRow] = useState<RecordRow | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[]; placement?: "below" | "above" } | null>(null);
  const [collapsedLanes, setCollapsedLanes] = useState<Set<string>>(new Set());
  const boardRef = useRef<HTMLDivElement>(null);

  const cfg = view.config;
  const groupProp = db.byId.get(cfg.group?.propertyId ?? "");
  const subProp = db.byId.get(cfg.subgroup?.propertyId ?? "");
  const cardProps = useMemo(
    () =>
      db.columns
        .map((c) => c.property)
        .filter((p) => p.type !== "title" && p.id !== cfg.group?.propertyId && p.id !== cfg.subgroup?.propertyId),
    [db.columns, cfg.group?.propertyId, cfg.subgroup?.propertyId],
  );
  const canDrag = !READ_ONLY && !!groupProp && !!valueForGroup(groupProp, "x") && (!subProp || !!valueForGroup(subProp, "x"));
  const canReorder = canDrag && cfg.sorts.length === 0 && chip === "all" && !boardSearch.trim();
  const density = cfg.cardSize ?? "medium";
  const coverMode = cfg.cardCover ?? "cover";

  const groups = useMemo(() => {
    const ordered = orderGroups(board.groups ?? [], cfg.columnOrder);
    if (cfg.hideEmptyGroups && !dragging) return ordered.filter((g) => g.count > 0);
    return ordered;
  }, [board.groups, cfg.columnOrder, cfg.hideEmptyGroups, dragging]);
  const collapsedSet = useMemo(() => new Set(cfg.collapsedColumns ?? []), [cfg.collapsedColumns]);
  const lanes = cfg.subgroup ? (groups[0]?.subgroups ?? []) : [];

  const cellKeyStr = (g: string, s: string | null) => `${g}|${s ?? ""}`;

  const findCell = useCallback(
    (rowId: string): [string, string | null] | null => {
      for (const [k, c] of Object.entries(board.cells)) {
        if (c.rows.some((r) => r.id === rowId)) {
          const [g, s] = k.split("|");
          return [g, s === "" ? null : s];
        }
      }
      return null;
    },
    [board.cells],
  );

  const persistOrder = useCallback(
    async (entries: { recordId: string; position: number }[]) => {
      if (!canReorder || !entries.length) return;
      try {
        await ipc.boardSetOrder(view.id, entries);
      } catch (e) {
        setError(toAppError(e).message);
      }
    },
    [canReorder, view.id, setError],
  );

  const saveValues = useCallback(
    async (row: RecordRow, g: string, s: string | null, from: [string, string | null]) => {
      if (!groupProp) return;
      try {
        let updated = row;
        const gv = valueForGroup(groupProp, g);
        if (gv && g !== from[0]) updated = await ipc.recordSetValue(updated.id, groupProp.id, gv.value);
        const sv = subProp && s !== null ? valueForGroup(subProp, s) : undefined;
        if (sv && subProp && s !== from[1]) updated = await ipc.recordSetValue(updated.id, subProp.id, sv.value);
        board.replaceRow(updated);
      } catch (e) {
        setError(toAppError(e).message);
        board.reload();
      }
    },
    [groupProp, subProp, board, setError],
  );

  const move = useCallback(
    (row: RecordRow, from: [string, string | null], to: [string, string | null], toIndex = 0) => {
      const sameCell = from[0] === to[0] && from[1] === to[1];
      const persisted = board.moveCard(row, from, to, toIndex);
      if (canReorder) void persistOrder(persisted);
      if (!sameCell) {
        void saveValues(row, to[0], to[1], from);
        if (groupProp) {
          setAnnouncement(`Moved ${row.title || "Untitled"} to ${groupLabel(groupProp, to[0], cfg.group?.bucket)}`);
        }
      }
    },
    [board, canReorder, persistOrder, saveValues, groupProp, cfg.group?.bucket],
  );

  const createDraftCard = useCallback(
    async (g: string, s: string | null, title: string, at: "top" | "bottom", keepAdding: boolean) => {
      if (!groupProp) return;
      try {
        const values: Record<string, unknown> = {};
        const gv = valueForGroup(groupProp, g);
        if (gv && gv.value !== null) values[groupProp.id] = gv.value;
        const sv = subProp && s !== null ? valueForGroup(subProp, s) : undefined;
        if (sv && subProp && sv.value !== null) values[subProp.id] = sv.value;
        const row = await ipc.recordCreate({ databaseId, title, values });
        const persisted = board.addCard(g, s, row, at === "bottom");
        if (canReorder) void persistOrder(persisted);
        if (!keepAdding) setDraft(null);
      } catch (e) {
        setError(toAppError(e).message);
        setDraft(null);
      }
    },
    [groupProp, subProp, databaseId, board, canReorder, persistOrder, setError],
  );

  const attachFilesToCard = useCallback(
    async (row: RecordRow, files: File[]) => {
      const ws = useWorkspace.getState().workspace;
      if (!ws || READ_ONLY) return;
      let added = 0;
      for (const file of files) {
        if (file.size === 0) continue;
        try {
          const att = await ipc.attachmentImportBytes(ws.id, file.name || "attachment", await file.arrayBuffer());
          const type = mediaKindForFile(file);
          await ipc.blockCreate({
            pageId: row.pageId,
            type,
            dataJson: JSON.stringify({
              attachment: {
                id: att.id,
                hash: att.hash,
                name: att.originalName,
                mime: att.mimeType,
                size: att.size,
              },
            }),
          });
          added++;
        } catch (e) {
          setError(toAppError(e).message);
        }
      }
      if (added > 0) {
        board.refreshPreviews([row.id]);
        notify(`Attached ${added} file${added === 1 ? "" : "s"} to “${row.title || "Untitled"}”`);
      }
    },
    [board, notify, setError],
  );

  const attachFilesToColumn = useCallback(
    async (g: string, s: string | null, files: File[]) => {
      if (!groupProp || READ_ONLY) return;
      const ws = useWorkspace.getState().workspace;
      if (!ws) return;
      for (const file of files) {
        if (file.size === 0) continue;
        try {
          const values: Record<string, unknown> = {};
          const gv = valueForGroup(groupProp, g);
          if (gv && gv.value !== null) values[groupProp.id] = gv.value;
          const sv = subProp && s !== null ? valueForGroup(subProp, s) : undefined;
          if (sv && subProp && sv.value !== null) values[subProp.id] = sv.value;
          const row = await ipc.recordCreate({ databaseId, title: titleFromFileName(file.name), values });
          const persisted = board.addCard(g, s, row, true);
          if (canReorder) void persistOrder(persisted);
          await attachFilesToCard(row, [file]);
        } catch (e) {
          setError(toAppError(e).message);
        }
      }
    },
    [groupProp, subProp, databaseId, board, canReorder, persistOrder, attachFilesToCard, setError],
  );

  const filteredCells = useMemo(() => {
    const q = boardSearch.trim().toLowerCase();
    const out: Record<string, RecordRow[]> = {};
    for (const [cid, cell] of Object.entries(board.cells)) {
      if (!q && chip === "all") {
        out[cid] = cell.rows;
        continue;
      }
      out[cid] = cell.rows.filter((r) => {
        const p = board.previews[r.id];
        if (q) {
          const hay = `${r.title} ${p?.text ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (chip === "all") return true;
        if (chip === "review") return p?.reviewStatus === "requested" || p?.reviewStatus === "changes_requested" || !!p?.agentWaiting;
        if (chip === "questions") return (p?.openQuestions ?? 0) > 0;
        if (chip === "media") return (p?.attachmentCount ?? 0) > 0;
        return !!p?.createdBy;
      });
    }
    return out;
  }, [board.cells, board.previews, boardSearch, chip]);

  const onDragMove = (e: DragMoveEvent) => {
    if (READ_ONLY || !canReorder || !e.over) {
      if (dropTarget) setDropTarget(null);
      return;
    }
    const overId = String(e.over.id);
    if (!overId.startsWith("drop:")) {
      if (dropTarget) setDropTarget(null);
      return;
    }
    const rest = overId.slice(5);
    const sep = rest.lastIndexOf("|");
    const cellId = rest.slice(0, sep);
    const rowId = rest.slice(sep + 1);
    if (rowId === (e.active.data.current?.row as RecordRow | undefined)?.id) {
      if (dropTarget) setDropTarget(null);
      return;
    }
    const rect = e.over.rect;
    const activeTop = e.active.rect.current.translated?.top ?? 0;
    const activeHeight = e.active.rect.current.translated?.height ?? 0;
    const pointerY = activeTop + activeHeight / 2;
    const pos: "before" | "after" = pointerY < rect.top + rect.height / 2 ? "before" : "after";
    if (!dropTarget || dropTarget.cellId !== cellId || dropTarget.rowId !== rowId || dropTarget.pos !== pos) {
      setDropTarget({ cellId, rowId, pos });
    }
  };

  const onDragEnd = (e: DragEndEvent) => {
    const curDrop = dropTarget;
    setDragging(null);
    setDropTarget(null);
    if (READ_ONLY) return;
    const row = e.active.data.current?.row as RecordRow | undefined;
    const overId = e.over ? String(e.over.id) : null;
    if (!row || !overId) return;
    const at = findCell(row.id);
    if (!at) return;

    if (overId.startsWith("col:")) {
      const [g, s] = overId.slice(4).split("|");
      const to: [string, string | null] = [g, s === "" ? null : s];
      const destLen = board.cells[cellKeyStr(to[0], to[1])]?.rows.length ?? 0;
      move(row, at, to, destLen);
      return;
    }

    if (overId.startsWith("drop:")) {
      const rest = overId.slice(5);
      const sep = rest.lastIndexOf("|");
      const cellId = rest.slice(0, sep);
      const targetRowId = rest.slice(sep + 1);
      const [g, s] = cellId.split("|");
      const to: [string, string | null] = [g, s === "" ? null : s];
      const targetRows = (board.cells[cellId]?.rows ?? []).filter((r) => r.id !== row.id);
      let idx = targetRows.findIndex((r) => r.id === targetRowId);
      if (idx < 0) idx = targetRows.length;
      else if (curDrop?.rowId === targetRowId && curDrop.pos === "after") idx += 1;
      move(row, at, to, idx);
    }
  };

  const cardMenuItems = useCallback(
    (row: RecordRow, at: [string, string | null]): MenuItem[] => [
      { label: "Review & details", onSelect: () => setReviewRow(row) },
      { label: "Open full page", onSelect: () => void openPage(row.pageId) },
      {
        label: "Open on canvas",
        onSelect: () => {
          const existing = db.detail?.views.find((v) => v.type === "canvas");
          if (existing) db.setActiveView(existing.id);
          else if (!READ_ONLY) void db.createView("canvas", "Canvas");
        },
      },
      ...(!READ_ONLY ? [{ label: "Rename", onSelect: () => setEditingId(row.id) }] : []),
      { label: "Copy link", shortcut: "copy-link", onSelect: () => void copyPageLink(row.pageId) },
      ...(!READ_ONLY
        ? [
            {
              label: "Duplicate",
              shortcut: "duplicate",
              onSelect: async () => {
                try {
                  await ipc.recordDuplicate(row.id);
                  board.reload();
                } catch (error) {
                  setError(toAppError(error).message);
                }
              },
            },
          ]
        : []),
      ...(canDrag && groupProp
        ? groups.map((g, i) => ({
            label: `Move to ${groupLabel(groupProp, g.key, cfg.group?.bucket)}`,
            separated: i === 0,
            disabled: g.key === at[0],
            onSelect: () => move(row, at, [g.key, at[1]]),
          }))
        : []),
      ...(!READ_ONLY
        ? [
            {
              label: "Move to trash",
              danger: true,
              separated: true,
              onSelect: async () => {
                try {
                  await ipc.pageDelete(row.pageId);
                  board.reload();
                  notify(`Moved “${row.title || "Untitled"}” to trash`, async () => {
                    await ipc.pageRestore(row.pageId);
                    board.reload();
                  });
                } catch (e) {
                  setError(toAppError(e).message);
                }
              },
            },
          ]
        : []),
    ],
    [openPage, db, canDrag, groupProp, groups, cfg.group?.bucket, move, board, setError, notify],
  );

  const columnMenuItems = (g: GroupCount, idx: number): MenuItem[] => {
    const wip = cfg.wipLimits?.[g.key];
    return [
      { label: "Add card at top", onSelect: () => setDraft({ cellId: cellKeyStr(g.key, null), at: "top" }) },
      {
        label: "Collapse column",
        onSelect: () => void db.updateView({ collapsedColumns: toggleCollapsedColumn(cfg.collapsedColumns, g.key) }),
      },
      {
        label: wip ? `Edit WIP limit (${wip})…` : "Set WIP limit…",
        separated: true,
        onSelect: () => setWipEdit({ key: g.key, value: wip ? String(wip) : "5" }),
      },
      ...(wip
        ? [
            {
              label: "Clear WIP limit",
              onSelect: () => {
                const next = { ...(cfg.wipLimits ?? {}) };
                delete next[g.key];
                void db.updateView({ wipLimits: next });
              },
            },
          ]
        : []),
      {
        label: "Move column left",
        separated: true,
        disabled: idx === 0,
        onSelect: () => void db.updateView({ columnOrder: moveColumnOrder(groups, cfg.columnOrder, g.key, -1) }),
      },
      {
        label: "Move column right",
        disabled: idx === groups.length - 1,
        onSelect: () => void db.updateView({ columnOrder: moveColumnOrder(groups, cfg.columnOrder, g.key, 1) }),
      },
    ];
  };

  const toggleSelect = useCallback(
    (rowId: string) =>
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(rowId)) next.delete(rowId);
        else next.add(rowId);
        return next;
      }),
    [],
  );

  const openCard = useCallback((r: RecordRow) => setReviewRow(r), []);
  const editCardTitle = useCallback((id: string) => setEditingId(id), []);
  const openCardMenu = useCallback(
    (e: { clientX: number; clientY: number }, r: RecordRow) => {
      const at = findCell(r.id);
      if (!at) return;
      setMenu({ x: e.clientX, y: e.clientY, items: cardMenuItems(r, at) });
    },
    [findCell, cardMenuItems],
  );
  const saveCardTitle = useCallback(
    async (r: RecordRow, title: string) => {
      setEditingId(null);
      if (READ_ONLY || title === r.title) return;
      const titleProp = db.detail?.properties.find((p) => p.type === "title");
      if (!titleProp) return;
      try {
        board.replaceRow(await ipc.recordSetValue(r.id, titleProp.id, title));
      } catch (e) {
        setError(toAppError(e).message);
      }
    },
    [db.detail, board, setError],
  );

  if (!cfg.group || !groupProp) {
    const options = db.detail!.properties.filter((p) => ["status", "select", "checkbox", "date"].includes(p.type));
    return (
      <div className="view-empty">
        <p>A board needs a property to make columns from.</p>
        <select
          aria-label="Group board by"
          value=""
          onChange={(e) =>
            e.target.value &&
            db.updateView(
              { group: { propertyId: e.target.value, bucket: db.byId.get(e.target.value)?.type === "date" ? "month" : null } },
              { rows: true },
            )
          }
        >
          <option value="">Choose a property…</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {options.length === 0 && <p className="picker-muted">Add a Status or Select property first.</p>}
      </div>
    );
  }

  const handleBoardKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
      return;
    }
    if (e.key === "Escape") {
      setSelectedIds(new Set());
      setDraft(null);
      setWipEdit(null);
      return;
    }
    const visibleCols = groups.filter((g) => !collapsedSet.has(g.key));
    if (!visibleCols.length || lanes.length > 0) return;

    const currentAt = focusedId ? findCell(focusedId) : null;
    const colIdx = currentAt ? visibleCols.findIndex((g) => g.key === currentAt[0]) : 0;
    const activeCol = visibleCols[Math.max(0, colIdx)];
    const colRows = filteredCells[cellKeyStr(activeCol.key, null)] ?? [];
    const rowIdx = focusedId ? colRows.findIndex((r) => r.id === focusedId) : -1;

    if (!READ_ONLY && e.altKey && focusedId && currentAt && rowIdx >= 0) {
      const row = colRows[rowIdx];
      if (e.key === "ArrowLeft" && colIdx > 0 && canDrag) {
        e.preventDefault();
        move(row, currentAt, [visibleCols[colIdx - 1].key, null], 0);
      } else if (e.key === "ArrowRight" && colIdx < visibleCols.length - 1 && canDrag) {
        e.preventDefault();
        move(row, currentAt, [visibleCols[colIdx + 1].key, null], 0);
      } else if (e.key === "ArrowUp" && rowIdx > 0 && canReorder) {
        e.preventDefault();
        move(row, currentAt, currentAt, rowIdx - 1);
      } else if (e.key === "ArrowDown" && rowIdx < colRows.length - 1 && canReorder) {
        e.preventDefault();
        move(row, currentAt, currentAt, rowIdx + 1);
      }
      return;
    }

    let nextId: string | null = null;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      nextId = colRows[Math.min(colRows.length - 1, rowIdx + 1)]?.id ?? null;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      nextId = colRows[Math.max(0, rowIdx <= 0 ? 0 : rowIdx - 1)]?.id ?? null;
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      for (let i = colIdx + 1; i < visibleCols.length; i++) {
        const rows = filteredCells[cellKeyStr(visibleCols[i].key, null)] ?? [];
        if (rows.length) {
          nextId = rows[Math.min(Math.max(0, rowIdx), rows.length - 1)].id;
          break;
        }
      }
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      for (let i = colIdx - 1; i >= 0; i--) {
        const rows = filteredCells[cellKeyStr(visibleCols[i].key, null)] ?? [];
        if (rows.length) {
          nextId = rows[Math.min(Math.max(0, rowIdx), rows.length - 1)].id;
          break;
        }
      }
    } else if (e.key === "Enter" && focusedId && rowIdx >= 0) {
      e.preventDefault();
      setReviewRow(colRows[rowIdx]);
      return;
    }

    if (nextId) {
      setFocusedId(nextId);
      requestAnimationFrame(() => {
        boardRef.current?.querySelector<HTMLElement>(`[data-card-id="${nextId}"]`)?.focus({ preventScroll: false });
      });
    }
  };

  const renderColumn = (g: GroupCount, s: string | null, count: number) => {
    const cid = cellKeyStr(g.key, s);
    const cell = board.cells[cid];
    const rows = filteredCells[cid] ?? [];
    const collapsed = lanes.length === 0 && collapsedSet.has(g.key);
    return (
      <BoardColumn
        key={cid}
        id={`col:${cid}`}
        cellId={cid}
        label={groupLabel(groupProp, g.key, cfg.group?.bucket)}
        droppable={canDrag}
        isSwimlane={lanes.length > 0}
        collapsed={collapsed}
        cell={cell}
        rows={rows}
        count={count}
        wipLimit={cfg.wipLimits?.[g.key]}
        previews={board.previews}
        cardProps={cardProps}
        density={density}
        coverMode={coverMode}
        editingId={editingId}
        selectedIds={selectedIds}
        focusedId={focusedId}
        canDrag={canDrag}
        canReorder={canReorder}
        dropTarget={dropTarget?.cellId === cid ? { rowId: dropTarget.rowId, pos: dropTarget.pos } : null}
        draftAt={draft?.cellId === cid ? draft.at : null}
        onDraftStart={(at) => setDraft({ cellId: cid, at })}
        onDraftCancel={() => setDraft(null)}
        onDraftSubmit={(title, at, keep) => void createDraftCard(g.key, s, title, at, keep)}
        onExpandColumn={() => void db.updateView({ collapsedColumns: toggleCollapsedColumn(cfg.collapsedColumns, g.key) })}
        onOpenCard={openCard}
        onSelectToggle={toggleSelect}
        onEditTitle={editCardTitle}
        onCardMenu={openCardMenu}
        onCardTitle={saveCardTitle}
        onFileDropCard={attachFilesToCard}
        onFileDropColumn={(files) => void attachFilesToColumn(g.key, s, files)}
        onMore={() => board.loadMore(g.key, s)}
      />
    );
  };

  const bulkMove = async (targetGroupKey: string) => {
    if (READ_ONLY) return;
    const ids = [...selectedIds];
    setSelectedIds(new Set());
    const movedByCell = new Map<string, Map<string, { recordId: string; position: number }>>();
    for (const id of ids) {
      const at = findCell(id);
      const row = at ? board.cells[cellKeyStr(at[0], at[1])]?.rows.find((r) => r.id === id) : null;
      if (row && at && at[0] !== targetGroupKey) {
        const to: [string, string | null] = [targetGroupKey, at[1]];
        const persisted = board.moveCard(row, at, to, 0);
        if (canReorder && persisted.length) {
          const tk = cellKeyStr(to[0], to[1]);
          let byId = movedByCell.get(tk);
          if (!byId) {
            byId = new Map();
            movedByCell.set(tk, byId);
          }
          for (const entry of persisted) byId.set(entry.recordId, entry);
        }
        void saveValues(row, to[0], to[1], at);
      }
    }
    if (canReorder) {
      for (const byId of movedByCell.values()) {
        void persistOrder([...byId.values()]);
      }
    }
  };

  const bulkReview = async (status: "requested" | "approved" | "changes_requested") => {
    if (READ_ONLY) return;
    const ids = [...selectedIds];
    setSelectedIds(new Set());
    const pageIds: string[] = [];
    for (const id of ids) {
      const at = findCell(id);
      const row = at ? board.cells[cellKeyStr(at[0], at[1])]?.rows.find((r) => r.id === id) : null;
      if (row) pageIds.push(row.pageId);
    }
    try {
      await Promise.all(pageIds.map((pid) => ipc.cardReviewDecide({ pageId: pid, status })));
      board.refreshPreviews(ids);
      board.reload();
    } catch (e) {
      setError(toAppError(e).message);
    }
  };

  const bulkTrash = async () => {
    if (READ_ONLY) return;
    const ids = [...selectedIds];
    setSelectedIds(new Set());
    const pageIds: string[] = [];
    for (const id of ids) {
      const at = findCell(id);
      const row = at ? board.cells[cellKeyStr(at[0], at[1])]?.rows.find((r) => r.id === id) : null;
      if (row) pageIds.push(row.pageId);
    }
    try {
      await Promise.all(pageIds.map((pid) => ipc.pageDelete(pid)));
      board.reload();
      notify(`Moved ${pageIds.length} card${pageIds.length === 1 ? "" : "s"} to trash`, async () => {
        await Promise.all(pageIds.map((pid) => ipc.pageRestore(pid)));
        board.reload();
      });
    } catch (e) {
      setError(toAppError(e).message);
    }
  };

  const draggingPreview = dragging ? board.previews[dragging.id] : undefined;

  return (
    <div className="board-wrap">
      {!embedded && (
        <div className="board-chips" role="toolbar" aria-label="Quick board filters">
          {(
            [
              ["all", "All"],
              ["review", "Needs review"],
              ["questions", "Open questions"],
              ["media", "Has media"],
              ["agent", "Created by agent"],
            ] as [QuickChip, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`board-chip${chip === id ? " on" : ""}`}
              aria-pressed={chip === id}
              onClick={() => setChip(id)}
            >
              {label}
            </button>
          ))}
          <input
            type="search"
            className="board-search"
            value={boardSearch}
            placeholder="Filter cards…"
            aria-label="Filter cards"
            onChange={(e) => setBoardSearch(e.target.value)}
          />
          <button
            type="button"
            className={`board-chip${cfg.hideEmptyGroups ? " on" : ""}`}
            aria-pressed={!!cfg.hideEmptyGroups}
            onClick={() => void db.updateView({ hideEmptyGroups: !cfg.hideEmptyGroups })}
          >
            Hide empty
          </button>
        </div>
      )}

      {board.error && (
        <p className="error-text" role="alert">
          {board.error}{" "}
          <button type="button" className="link" onClick={board.reload}>
            Try again
          </button>
        </p>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={(e) => setDragging((e.active.data.current?.row as RecordRow) ?? null)}
        onDragMove={onDragMove}
        onDragEnd={onDragEnd}
        onDragCancel={() => {
          setDragging(null);
          setDropTarget(null);
        }}
      >
        <div
          ref={boardRef}
          className={`board size-${density}`}
          role="region"
          aria-label={`Board grouped by ${groupProp.name}`}
          onKeyDown={handleBoardKeyDown}
        >
          <div className="board-inner">
            <div className="board-heads">
              {groups.map((g, idx) => {
                const collapsed = lanes.length === 0 && collapsedSet.has(g.key);
                const wip = cfg.wipLimits?.[g.key];
                const wipClass = wip ? (g.count > wip ? " wip-over" : g.count === wip ? " wip-at" : "") : "";
                if (collapsed) {
                  return <div key={g.key} className="col-head collapsed" aria-hidden="true" />;
                }
                return (
                  <div key={g.key} className="col-head">
                    <GroupLabel prop={groupProp} groupKey={g.key} spec={cfg.group} />
                    <span
                      className={`group-count${wipClass}`}
                      aria-label={wip ? `${g.count} of ${wip} WIP limit` : `${g.count} items`}
                    >
                      {wip ? `${g.count.toLocaleString()}/${wip}` : g.count.toLocaleString()}
                    </span>
                    {wipEdit?.key === g.key && (
                      <input
                        className="card-input"
                        style={{ width: 52 }}
                        type="number"
                        min={1}
                        max={9999}
                        autoFocus
                        aria-label="WIP limit"
                        value={wipEdit.value}
                        onChange={(e) => setWipEdit({ key: g.key, value: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.currentTarget.blur();
                          else if (e.key === "Escape") setWipEdit(null);
                        }}
                        onBlur={() => {
                          const n = Number.parseInt(wipEdit.value, 10);
                          setWipEdit(null);
                          if (Number.isFinite(n) && n >= 1 && n <= 9999) {
                            void db.updateView({ wipLimits: { ...(cfg.wipLimits ?? {}), [g.key]: n } });
                          }
                        }}
                      />
                    )}
                    <span className="col-head-spacer" />
                    {!READ_ONLY && (
                      <div className="col-head-actions">
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Add card to ${groupLabel(groupProp, g.key, cfg.group?.bucket)}`}
                          onClick={() => setDraft({ cellId: cellKeyStr(g.key, null), at: "top" })}
                        >
                          <Icon name="plus" size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Column options for ${groupLabel(groupProp, g.key, cfg.group?.bucket)}`}
                          onClick={(e) => setMenu({ x: e.clientX, y: e.clientY, items: columnMenuItems(g, idx) })}
                        >
                          <Icon name="more" size={14} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {lanes.length === 0 ? (
              <div className="lane-cols">
                {groups.map((g) => (
                  <div key={g.key} className={`board-col${collapsedSet.has(g.key) ? " collapsed" : ""}`}>
                    {renderColumn(g, null, g.count)}
                  </div>
                ))}
              </div>
            ) : (
              lanes.map((lane) => {
                const total = groups.reduce((n, g) => n + (g.subgroups.find((x) => x.key === lane.key)?.count ?? 0), 0);
                const collapsed = collapsedLanes.has(lane.key);
                return (
                  <section key={lane.key} className="lane" aria-label={groupLabel(subProp, lane.key, cfg.subgroup?.bucket)}>
                    <button
                      type="button"
                      className="lane-title"
                      aria-expanded={!collapsed}
                      onClick={() =>
                        setCollapsedLanes((c) =>
                          c.has(lane.key) ? new Set([...c].filter((k) => k !== lane.key)) : new Set(c).add(lane.key),
                        )
                      }
                    >
                      <Icon name="chevron" size={14} />
                      <GroupLabel prop={subProp} groupKey={lane.key} spec={cfg.subgroup} />
                      <span className="group-count">{total.toLocaleString()}</span>
                    </button>
                    {!collapsed && (
                      <div className="lane-cols">
                        {groups.map((g) => (
                          <div key={g.key} className="board-col">
                            {renderColumn(g, lane.key, g.subgroups.find((x) => x.key === lane.key)?.count ?? 0)}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                );
              })
            )}
          </div>
        </div>

        <DragOverlay dropAnimation={null}>
          {dragging && (
            <div className="card overlay">
              {coverMode !== "none" && draggingPreview?.imageHash && (
                <div className="card-cover">
                  <img src={thumbUrl(draggingPreview.imageHash, 320)} alt="" />
                </div>
              )}
              <span className="card-title">{dragging.title || "Untitled"}</span>
            </div>
          )}
        </DragOverlay>
      </DndContext>

      {selectedIds.size > 0 && !READ_ONLY && (
        <div className="board-bulk" role="region" aria-label="Bulk card actions">
          <span>{selectedIds.size} selected</span>
          {canDrag && (
            <button
              type="button"
              className="btn"
              aria-haspopup="menu"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                setMenu({
                  x: rect.left,
                  y: rect.top - 4,
                  placement: "above",
                  items: groups.map((g) => ({
                    label: groupLabel(groupProp, g.key, cfg.group?.bucket),
                    onSelect: () => void bulkMove(g.key),
                  })),
                });
              }}
            >
              Move to…
              <Icon name="chevron" size={12} />
            </button>
          )}
          <button
            type="button"
            className="btn"
            aria-haspopup="menu"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setMenu({
                x: rect.left,
                y: rect.top - 4,
                placement: "above",
                items: [
                  { label: "Needs review", onSelect: () => void bulkReview("requested") },
                  { label: "Approved", onSelect: () => void bulkReview("approved") },
                  { label: "Changes requested", onSelect: () => void bulkReview("changes_requested") },
                ],
              });
            }}
          >
            Set review…
            <Icon name="chevron" size={12} />
          </button>
          <button type="button" className="btn danger" onClick={() => void bulkTrash()}>
            Trash
          </button>
          <button type="button" className="icon-btn" aria-label="Clear selection" onClick={() => setSelectedIds(new Set())}>
            <Icon name="close" size={14} />
          </button>
        </div>
      )}

      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} placement={menu.placement} onClose={() => setMenu(null)} />}

      {reviewRow && (
        <Suspense fallback={null}>
          <CardReviewDrawer
            row={reviewRow}
            onClose={() => setReviewRow(null)}
            onChanged={(rid) => {
              board.refreshPreviews([rid]);
              board.reload();
            }}
            onAttachFiles={attachFilesToCard}
          />
        </Suspense>
      )}
    </div>
  );
}

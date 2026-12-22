import { type CSSProperties, memo, useMemo, useRef } from "react";
import { Icon, type IconName } from "../../../components/Icon";
import { usePreferences } from "../../../stores/preferences";
import type { CanvasItem, CanvasThreadItem } from "../../../types";
import { isCard } from "./CanvasNode";
import { buildOutlineEntries, groupToneColor, invisibleItemReason, isTextBoxNote, outlineItemLabel } from "./canvasVisibility";

function outlineKindIcon(item: CanvasItem): IconName {
  switch (item.kind) {
    case "frame":
      return "marquee";
    case "page":
      return "page";
    case "record":
      return "table";
    case "note":
      return isTextBoxNote(item) ? "text" : "stickyNote";
    case "paper":
      return "note";
    case "image":
    case "asset":
      return "image";
    case "sketch":
      return "canvas";
    case "link":
      return "link";
    case "question":
      return "comment";
    case "ink": {
      if (item.metaJson?.includes('"highlighter"')) return "highlighter";
      return "canvas";
    }
    default:
      return "page";
  }
}

export const CanvasOutlinePanel = memo(function CanvasOutlinePanel({
  items,
  selected,
  pinsByItem,
  readOnly,
  removableCards,
  cardLabel,
  cardOf,
  onClose,
  onHoverId,
  onFocusItem,
  onSelectItems,
  onInspectItem,
  onItemMenu,
  onRemove,
}: {
  items: readonly CanvasItem[];
  selected: ReadonlySet<string>;
  pinsByItem: ReadonlyMap<string, CanvasThreadItem[]>;
  readOnly: boolean;
  removableCards: boolean;
  cardLabel: (card: unknown) => string;
  cardOf: (item: CanvasItem) => unknown;
  onClose: () => void;
  onHoverId: React.Dispatch<React.SetStateAction<string | null>>;
  onFocusItem: (itemId: string) => void;
  onSelectItems?: (ids: Set<string>, focusId?: string | null) => void;
  onInspectItem?: (itemId: string) => void;
  onItemMenu?: (e: React.MouseEvent, item: CanvasItem) => void;
  onRemove: (targets: CanvasItem[]) => void;
}) {
  const entries = useMemo(() => buildOutlineEntries(items), [items]);
  const showTextLabels = usePreferences((s) => s.canvasOutlineTextLabels);
  const anchorIdRef = useRef<string | null>(null);
  const entryIds = useMemo(() => entries.map((e) => e.item.id), [entries]);

  const selectRange = (fromId: string, toId: string): string[] => {
    const a = entryIds.indexOf(fromId);
    const b = entryIds.indexOf(toId);
    if (a === -1 || b === -1) return [toId];
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    return entryIds.slice(start, end + 1);
  };

  const handleRowClick = (e: React.MouseEvent, itemId: string) => {
    const mod = e.ctrlKey || e.metaKey;
    const shift = e.shiftKey;
    if (!onSelectItems || (!mod && !shift)) {
      anchorIdRef.current = itemId;
      onFocusItem(itemId);
      return;
    }
    if (shift && mod) {
      const anchor = anchorIdRef.current ?? itemId;
      const range = selectRange(anchor, itemId);
      const next = new Set(selected);
      for (const id of range) next.add(id);
      onSelectItems(next, null);
      return;
    }
    if (shift) {
      const anchor = anchorIdRef.current ?? itemId;
      const range = selectRange(anchor, itemId);
      onSelectItems(new Set(range), null);
      return;
    }
    // Ctrl/Cmd + LMB: toggle individual item manually without jumping viewport
    const next = new Set(selected);
    if (next.has(itemId)) next.delete(itemId);
    else next.add(itemId);
    anchorIdRef.current = itemId;
    onSelectItems(next, null);
  };

  const handleOutlineKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === "a" && onSelectItems) {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) {
        onSelectItems(new Set(), null);
      } else {
        onSelectItems(new Set(entryIds), null);
      }
      return;
    }
    if (e.key === "Escape") {
      e.stopPropagation();
      if (selected.size > 0 && onSelectItems) onSelectItems(new Set(), null);
      else onClose();
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && selected.size > 0 && !readOnly) {
      const targets = items.filter((i) => selected.has(i.id) && !i.locked && (removableCards || !isCard(i)));
      if (targets.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        onRemove(targets);
      }
      return;
    }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && entryIds.length > 0 && onSelectItems) {
      e.preventDefault();
      e.stopPropagation();
      const dir = e.key === "ArrowDown" ? 1 : -1;
      const current = anchorIdRef.current ?? [...selected][selected.size - 1] ?? null;
      const curIdx = current ? entryIds.indexOf(current) : -1;
      const nextIdx = curIdx === -1 ? (dir > 0 ? 0 : entryIds.length - 1) : Math.max(0, Math.min(entryIds.length - 1, curIdx + dir));
      const nextId = entryIds[nextIdx];
      if (e.shiftKey) {
        const rangeAnchor = anchorIdRef.current ?? current ?? nextId;
        if (!anchorIdRef.current) anchorIdRef.current = rangeAnchor;
        onSelectItems(new Set(selectRange(rangeAnchor, nextId)), null);
      } else {
        anchorIdRef.current = nextId;
        onSelectItems(new Set([nextId]), nextId);
      }
      return;
    }
    if (e.key === "Enter" && selected.size > 0) {
      const last = [...selected][selected.size - 1];
      if (last) {
        e.preventDefault();
        onFocusItem(last);
      }
    }
  };
  let branchCursor = -1;
  const emptyCleanable = useMemo(
    () =>
      items.filter((i) => {
        if (readOnly || i.locked) return false;
        const reason = invisibleItemReason(i);
        return reason === "empty-ink" || reason === "empty-text" || reason === "zero-size";
      }),
    [items, readOnly],
  );

  return (
    <aside
      className="cv-rail cv-outline"
      aria-label="Canvas outline"
      tabIndex={-1}
      onKeyDown={handleOutlineKeyDown}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <div className="cv-rail-head">
        <h3 className="cv-rail-title">Outline</h3>
        <div className="cv-outline-head-actions">
          {emptyCleanable.length > 0 && (
            <button
              type="button"
              className="cv-outline-clean"
              onClick={() => onRemove(emptyCleanable)}
              title="Remove empty invisible items"
            >
              Clean empty ({emptyCleanable.length})
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="Close outline" onClick={onClose}>
            <Icon name="close" size={14} />
          </button>
        </div>
      </div>
      <div className="cv-rail-list" onPointerLeave={() => onHoverId(null)}>
        {entries.map(({ item: i, depth, childCount, groupIndex, reason }, idx) => {
          const isParent = depth === 0 && childCount > 0;
          if (depth === 0) branchCursor += 1;
          const nextDepth = entries[idx + 1]?.depth ?? 0;
          const isLastChild = depth > 0 && nextDepth === 0;
          const toneSlot = branchCursor % 4;
          const hasBranchTint = isParent || depth > 0;
          const label = outlineItemLabel(i, isCard(i) ? cardLabel(cardOf(i) ?? {}) : undefined);
          const canDelete = !readOnly && !i.locked && (removableCards || !isCard(i));
          const openPins = (pinsByItem.get(i.id) ?? []).filter((p) => p.status === "open").length;
          return (
            <div
              key={i.id}
              className={`cv-outline-item${isParent ? " is-parent" : ""}${depth > 0 ? " is-child" : ""}${isLastChild ? " is-last" : ""}${hasBranchTint ? ` cv-outline-tone-${toneSlot}` : ""}${selected.has(i.id) ? " selected" : ""}${reason ? " is-invisible" : ""}`}
              onPointerEnter={() => onHoverId(i.id)}
              onPointerLeave={() => onHoverId((cur) => (cur === i.id ? null : cur))}
              onContextMenu={(e) => {
                if (onItemMenu) onItemMenu(e, i);
              }}
              onFocus={() => onHoverId(i.id)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) {
                  onHoverId((cur) => (cur === i.id ? null : cur));
                }
              }}
            >
              <button
                type="button"
                className="cv-outline-row"
                onClick={(e) => handleRowClick(e, i.id)}
              >
                {showTextLabels ? (
                  <span className="cv-outline-kind">{i.kind}</span>
                ) : (
                  <span className="cv-outline-kind-icon" title={i.kind} aria-hidden="true">
                    <Icon name={outlineKindIcon(i)} size={13} />
                  </span>
                )}
                <span
                  className="cv-outline-text"
                  onMouseEnter={(e) => {
                    const el = e.currentTarget;
                    if (el.scrollWidth > el.clientWidth) el.title = label;
                    else el.removeAttribute("title");
                  }}
                >
                  {label}
                </span>
                {childCount > 0 && (
                  <span className="cv-outline-count" title={`${childCount} item${childCount === 1 ? "" : "s"} in frame`}>
                    {childCount}
                  </span>
                )}
                {groupIndex !== null && (
                  <span
                    className="cv-outline-group"
                    style={{ "--cv-group-color": groupToneColor(groupIndex) } as CSSProperties}
                    title={`Grouped (Group ${groupIndex})`}
                  >
                    <Icon name="group" size={11} />
                    <span>G{groupIndex}</span>
                  </span>
                )}
                {openPins > 0 && (
                  <span className="cv-outline-flag" title={`${openPins} open comment${openPins === 1 ? "" : "s"}`}>
                    <Icon name="comment" size={11} />
                    <span>{openPins}</span>
                  </span>
                )}
                {i.locked && (
                  <span className="cv-outline-flag" title="Locked">
                    <Icon name="lock" size={11} />
                  </span>
                )}
                {reason && <span className="cv-outline-badge">{reason === "missing-asset" ? "Missing" : "Empty"}</span>}
              </button>
              <div className="cv-outline-actions">
                {onInspectItem && (
                  <button
                    type="button"
                    className="icon-btn cv-outline-inspect"
                    aria-label={`Inspect ${label}`}
                    title="Open in Inspector"
                    onClick={() => onInspectItem(i.id)}
                  >
                    <Icon name="gear" size={13} />
                  </button>
                )}
                {canDelete && (
                  <button
                    type="button"
                    className="icon-btn cv-outline-del"
                    aria-label={`Delete ${label}`}
                    title="Delete item"
                    onClick={() => onRemove([i])}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
});

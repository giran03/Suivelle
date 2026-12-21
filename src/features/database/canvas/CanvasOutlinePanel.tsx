import type { CSSProperties } from "react";
import { Icon } from "../../../components/Icon";
import type { CanvasItem, CanvasThreadItem } from "../../../types";
import { isCard } from "./CanvasNode";
import { buildOutlineEntries, groupToneColor, invisibleItemReason, outlineItemLabel } from "./canvasVisibility";

export function CanvasOutlinePanel({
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
  onInspectItem,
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
  onInspectItem?: (itemId: string) => void;
  onRemove: (targets: CanvasItem[]) => void;
}) {
  const entries = buildOutlineEntries(items);
  let branchCursor = -1;
  const emptyCleanable = items.filter((i) => {
    if (readOnly || i.locked) return false;
    const reason = invisibleItemReason(i);
    return reason === "empty-ink" || reason === "empty-text" || reason === "zero-size";
  });

  return (
    <aside
      className="cv-rail cv-outline"
      aria-label="Canvas outline"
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
              onFocus={() => onHoverId(i.id)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) {
                  onHoverId((cur) => (cur === i.id ? null : cur));
                }
              }}
            >
              <button type="button" className="cv-outline-row" onClick={() => onFocusItem(i.id)}>
                <span className="cv-outline-kind">{i.kind}</span>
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
}

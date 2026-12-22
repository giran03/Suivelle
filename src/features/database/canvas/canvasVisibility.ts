import type { CanvasItem } from "../../../types";

export type InvisibleItemReason = "empty-ink" | "empty-text" | "missing-asset" | "zero-size";

function parseMeta(raw?: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function parseInkStrokeCount(metaJson?: string): number {
  const strokes = parseMeta(metaJson).strokes;
  return Array.isArray(strokes) ? strokes.length : 0;
}

export function isTextBoxNote(item: CanvasItem): boolean {
  return item.kind === "note" && parseMeta(item.metaJson).variant === "text";
}

/** Identifies canvas items that render invisibly on the board despite occupying space on the minimap. */
export function invisibleItemReason(item: CanvasItem): InvisibleItemReason | null {
  if (
    !Number.isFinite(item.x) ||
    !Number.isFinite(item.y) ||
    !Number.isFinite(item.w) ||
    !Number.isFinite(item.h) ||
    item.w <= 0 ||
    item.h <= 0
  ) {
    return "zero-size";
  }
  if (item.kind === "ink" && parseInkStrokeCount(item.metaJson) === 0) return "empty-ink";
  if (isTextBoxNote(item) && item.text.trim().length === 0) return "empty-text";
  if ((item.kind === "image" || item.kind === "sketch" || item.kind === "asset") && !item.attachmentHash) {
    return "missing-asset";
  }
  return null;
}

export interface OutlineEntry {
  item: CanvasItem;
  depth: 0 | 1;
  childCount: number;
  groupIndex: number | null;
  reason: InvisibleItemReason | null;
}

const GROUP_TONES = [
  "var(--tone-blue)",
  "var(--tone-violet)",
  "var(--tone-green)",
  "var(--tone-orange)",
  "var(--tone-red)",
  "var(--accent-ui)",
] as const;

/** Returns a distinct, theme-aware CSS color for each 1-based group index. */
export function groupToneColor(groupIndex: number): string {
  const index = Math.max(1, Math.floor(groupIndex));
  if (index <= GROUP_TONES.length) return GROUP_TONES[index - 1];
  const hue = Math.round(((index - GROUP_TONES.length) * 137.508 + 165) % 360);
  return `light-dark(hsl(${hue} 68% 36%), hsl(${hue} 78% 72%))`;
}

export function parseItemGroupId(metaJson?: string): string | null {
  const groupId = parseMeta(metaJson).groupId;
  return typeof groupId === "string" && groupId.trim().length > 0 ? groupId : null;
}

/** Orders canvas items with frame children nested under their parent frame, clusters grouped items together, and assigns stable group indices. */
export function buildOutlineEntries(items: readonly CanvasItem[]): OutlineEntry[] {
  const frameIds = new Set(items.filter((i) => i.kind === "frame").map((i) => i.id));
  const childrenByFrame = new Map<string, CanvasItem[]>();
  const groupIndices = new Map<string, number>();
  const itemGroup = new Map<string, string>();
  let nextGroup = 1;

  for (const item of items) {
    const gid = parseItemGroupId(item.metaJson);
    if (gid) {
      itemGroup.set(item.id, gid);
      if (!groupIndices.has(gid)) groupIndices.set(gid, nextGroup++);
    }
    if (item.kind !== "frame" && item.parentId && frameIds.has(item.parentId)) {
      const list = childrenByFrame.get(item.parentId) ?? [];
      list.push(item);
      childrenByFrame.set(item.parentId, list);
    }
  }

  // Cluster items that share a groupId while preserving the relative order of each group's first member.
  const clusterByGroup = (list: readonly CanvasItem[]): CanvasItem[] => {
    if (groupIndices.size === 0 || list.length <= 1) return [...list];
    const membersByGroup = new Map<string, CanvasItem[]>();
    for (const item of list) {
      const gid = itemGroup.get(item.id);
      if (!gid) continue;
      const bucket = membersByGroup.get(gid) ?? [];
      bucket.push(item);
      membersByGroup.set(gid, bucket);
    }
    const emittedGroups = new Set<string>();
    const sorted: CanvasItem[] = [];
    for (const item of list) {
      const gid = itemGroup.get(item.id);
      if (!gid) {
        sorted.push(item);
      } else if (!emittedGroups.has(gid)) {
        emittedGroups.add(gid);
        sorted.push(...(membersByGroup.get(gid) ?? [item]));
      }
    }
    return sorted;
  };

  const toEntry = (item: CanvasItem, depth: 0 | 1): OutlineEntry => {
    const gid = itemGroup.get(item.id) ?? null;
    return {
      item,
      depth,
      childCount: item.kind === "frame" ? (childrenByFrame.get(item.id)?.length ?? 0) : 0,
      groupIndex: gid ? (groupIndices.get(gid) ?? null) : null,
      reason: invisibleItemReason(item),
    };
  };

  const topLevel = clusterByGroup(
    items.filter((item) => !(item.kind !== "frame" && item.parentId && frameIds.has(item.parentId))),
  );
  const out: OutlineEntry[] = [];
  for (const item of topLevel) {
    out.push(toEntry(item, 0));
    if (item.kind === "frame") {
      const children = childrenByFrame.get(item.id);
      if (children) {
        for (const child of clusterByGroup(children)) {
          out.push(toEntry(child, 1));
        }
      }
    }
  }
  return out;
}

const INK_TOOL_LABELS: Record<string, string> = {
  pen: "Pen",
  fountain: "Fountain",
  pencil: "Pencil",
  highlighter: "Highlight",
};

export function outlineItemLabel(item: CanvasItem, cardLabelText?: string): string {
  if (item.kind === "record" || item.kind === "page") return cardLabelText || item.text || item.kind;
  if (item.kind === "ink") {
    const trimmed = item.text.trim();
    if (trimmed) return trimmed;
    const rawStrokes = parseMeta(item.metaJson).strokes;
    const strokes = Array.isArray(rawStrokes) ? rawStrokes : [];
    const count = strokes.length;
    if (count === 0) return "Empty ink";
    const labels: string[] = [];
    for (const s of strokes) {
      const tool = s && typeof s === "object" ? (s as Record<string, unknown>).tool : undefined;
      const label = typeof tool === "string" ? INK_TOOL_LABELS[tool] : undefined;
      if (label && !labels.includes(label)) labels.push(label);
    }
    const prefix = labels.length === 1 ? labels[0] : labels.length === 2 ? `${labels[0]} + ${labels[1]}` : "Ink";
    return `${prefix} (${count} stroke${count === 1 ? "" : "s"})`;
  }
  const trimmed = item.text.trim();
  if (trimmed) return trimmed;
  if (isTextBoxNote(item)) return "Empty text";
  return item.kind;
}

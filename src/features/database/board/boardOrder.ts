import type { GroupCount } from "../../../types";

const STEP = 1000;
const MIN_GAP = 1e-6;

export interface InsertResult {
  position: number;
  /** Present when neighbors are too close; caller should persist these normalized positions [1000, 2000, ...]. */
  rebalance?: number[];
}

/** Computes a fractional-index position to insert a card at `index` within `positions` (sorted ascending). */
export function computeInsertPosition(positions: readonly number[], index: number): InsertResult {
  const n = positions.length;
  const clamped = Math.max(0, Math.min(index, n));
  if (n === 0) return { position: STEP };
  if (clamped === 0) return { position: positions[0] - STEP };
  if (clamped === n) return { position: positions[n - 1] + STEP };

  const prev = positions[clamped - 1];
  const next = positions[clamped];
  const gap = next - prev;
  if (gap > MIN_GAP) {
    return { position: prev + gap / 2 };
  }
  const rebalanced = Array.from({ length: n + 1 }, (_, i) => (i + 1) * STEP);
  return { position: rebalanced[clamped], rebalance: rebalanced };
}

/** Orders `groups` according to `columnOrder`, appending any unlisted groups in their original order. */
export function orderGroups(groups: GroupCount[], columnOrder?: string[]): GroupCount[] {
  if (!columnOrder?.length) return groups;
  const rank = new Map<string, number>();
  columnOrder.forEach((k, i) => {
    if (!rank.has(k)) rank.set(k, i);
  });
  return [...groups].sort((a, b) => {
    const ra = rank.get(a.key);
    const rb = rank.get(b.key);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0;
  });
}

export function toggleCollapsedColumn(list: string[] | undefined, key: string): string[] {
  const cur = list ?? [];
  return cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
}

export function moveColumnOrder(groups: GroupCount[], currentOrder: string[] | undefined, key: string, delta: -1 | 1): string[] {
  const keys = orderGroups(groups, currentOrder).map((g) => g.key);
  const idx = keys.indexOf(key);
  if (idx < 0) return keys;
  const next = idx + delta;
  if (next < 0 || next >= keys.length) return keys;
  const copy = [...keys];
  [copy[idx], copy[next]] = [copy[next], copy[idx]];
  return copy;
}

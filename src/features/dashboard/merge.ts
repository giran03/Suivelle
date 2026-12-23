import type { DashboardLayout } from "../../types";

/** Without the order of keys and the empty values: the backend writes both its own way. */
const plain = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(plain);
  if (!v || typeof v !== "object") return v;
  const kept = Object.entries(v).filter(([, x]) => x !== null && x !== undefined && x !== false && !(Array.isArray(x) && !x.length));
  return Object.fromEntries(kept.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, plain(x)]));
};

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(plain(a)) === JSON.stringify(plain(b));

/**
 * Items by id, from a common starting point. What only one side changed keeps that change, what both changed
 * keeps mine, and an item one side removed stays removed unless the other side edited it.
 */
function mergeList<T extends { id: string }>(base: T[], mine: T[], theirs: T[]): T[] {
  const byId = (list: T[]) => new Map(list.map((x) => [x.id, x]));
  const b = byId(base);
  const m = byId(mine);
  const t = byId(theirs);
  const out: T[] = [];
  for (const id of new Set([...theirs.map((x) => x.id), ...mine.map((x) => x.id)])) {
    const was = b.get(id);
    const my = m.get(id);
    const their = t.get(id);
    if (my && their) out.push(same(my, was) ? their : my);
    else if (my && (!was || !same(my, was))) out.push(my);
    else if (their && (!was || !same(their, was))) out.push(their);
  }
  return out;
}

/** My unsaved edits on top of what someone else saved meanwhile. */
export function mergeLayouts(base: DashboardLayout, mine: DashboardLayout, theirs: DashboardLayout): DashboardLayout {
  return {
    ...theirs,
    widgets: mergeList(base.widgets, mine.widgets, theirs.widgets),
    filters: mergeList(base.filters, mine.filters, theirs.filters),
    density: same(mine.density ?? null, base.density ?? null) ? theirs.density : mine.density,
    width: same(mine.width ?? null, base.width ?? null) ? theirs.width : mine.width,
  };
}

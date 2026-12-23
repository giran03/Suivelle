// The numbers of a chart as things that can be asked about: which records each one counts, and the keyboard
// behaviour they share. One tab stop with arrow keys once there are many, so a chart is not forty stops.

import { useState, type KeyboardEvent, type MouseEvent } from "react";
import type { ChartData, ChartSpec, Property } from "../../types";
import { EMPTY_KEY, type ChartModel } from "./chartModel";

/** A point as `chart_records` takes it. `across` says it stands for a whole row or a whole series. */
export interface PointRef {
  x: string | null;
  group: string | null;
  /** "groups": the category whatever its series. "categories": the series whatever its category. */
  across?: "groups" | "categories";
}

export type PointEvent = MouseEvent | KeyboardEvent;
/** A null point is the whole chart (a single number). */
export type OnPoint = (point: PointRef | null, label: string, count: number, event: PointEvent) => void;

export interface Target {
  point: PointRef;
  label: string;
  count: number;
}

export interface Targets {
  split: boolean;
  category: (ci: number) => Target;
  cell: (ci: number, si: number) => Target;
  series: (si: number) => Target;
}

const asKey = (k: string) => (k === EMPTY_KEY ? null : k);

export function pointTargets(spec: ChartSpec, props: Property[], data: ChartData, model: ChartModel): Targets {
  const split = !!spec.groupPropertyId && props.some((p) => p.id === spec.groupPropertyId);
  const counts = new Map<string, number>();
  for (const p of data.points) counts.set(`${p.x ?? EMPTY_KEY}|${split ? (p.group ?? EMPTY_KEY) : "all"}`, p.count);
  const count = (ci: number, si: number) => counts.get(`${model.categories[ci].key}|${model.series[si].key}`) ?? 0;
  const category = (ci: number): Target => ({
    point: { x: asKey(model.categories[ci].key), group: null, ...(split ? { across: "groups" as const } : {}) },
    label: model.categories[ci].label,
    count: model.records[ci],
  });
  return {
    split,
    category,
    cell: (ci, si) =>
      split ? { point: { x: asKey(model.categories[ci].key), group: asKey(model.series[si].key) }, label: `${model.categories[ci].label}, ${model.series[si].label}`, count: count(ci, si) } : category(ci),
    series: (si) => ({
      point: { x: null, group: asKey(model.series[si].key), across: "categories" },
      label: model.series[si].label,
      count: model.categories.reduce((n, _, ci) => n + count(ci, si), 0),
    }),
  };
}

export const pointLabel = (label: string, count: number) => `${label}, ${count.toLocaleString()} ${count === 1 ? "record. Show it." : "records. Show them."}`;

/** Past this many, a set of points takes one tab stop and the arrow keys move within it. */
const MANY = 8;
const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function useRoving() {
  const [active, setActive] = useState(0);
  const common = (i: number, total: number) => ({
    "data-point": "",
    tabIndex: total <= MANY || i === Math.min(active, total - 1) ? 0 : -1,
    onFocus: () => setActive(i),
  });
  const move = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !(e.key in STEP || e.key === "Home" || e.key === "End")) return false;
    const all = [...(e.currentTarget.closest("[data-points]")?.querySelectorAll<HTMLElement>("[data-point]") ?? [])];
    const at = all.indexOf(e.currentTarget as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (at + STEP[e.key] + all.length) % all.length;
    e.preventDefault();
    e.stopPropagation();
    all[next]?.focus();
    return true;
  };
  return {
    /** For a native button, which already answers Enter and Space. */
    button: (i: number, total: number, t: Target, run: OnPoint) => ({
      ...common(i, total),
      "aria-label": pointLabel(t.label, t.count),
      onClick: (e: MouseEvent) => run(t.point, t.label, t.count, e),
      onKeyDown: (e: KeyboardEvent) => void move(e),
    }),
    /** For a shape, which needs to be told it is a button. */
    svg: (i: number, total: number, t: Target, run: OnPoint) => ({
      ...common(i, total),
      role: "button",
      "aria-label": pointLabel(t.label, t.count),
      onClick: (e: MouseEvent) => run(t.point, t.label, t.count, e),
      onKeyDown: (e: KeyboardEvent) => {
        if (move(e) || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) run(t.point, t.label, t.count, e);
      },
    }),
  };
}
export type Roving = ReturnType<typeof useRoving>;

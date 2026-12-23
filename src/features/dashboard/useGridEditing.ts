import { useCallback, useEffect, useRef, useState } from "react";
import type { Widget } from "../../types";
import { boxOf, cellsFor, COLS, drop, minimumOf, place, sectionStep, settle, type Rect } from "./layout";

/** Moving, or resizing from the right edge, the bottom edge or the corner. */
export type DragMode = "move" | "e" | "s" | "se";

interface Drag {
  id: string;
  mode: DragMode;
  /** How far the pointer has gone, in the grid's own pixels. */
  dx: number;
  dy: number;
  next: Widget[];
}

/** The pointer must travel this far before a press becomes a drag. */
const THRESHOLD = 4;
/** How close to an edge the page starts to scroll, and how fast at most, per frame. */
const EDGE = 56;
const SPEED = 16;

function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

interface Options {
  grid: HTMLElement | null;
  widgets: Widget[];
  width: number;
  rowHeight: number;
  gap: number;
  commit: (next: Widget[]) => void;
  announce: (message: string) => void;
}

const spoken = (w: Rect) => `column ${w.x + 1}, row ${w.y + 1}`;

/**
 * Moving and resizing widgets by pointer and keyboard. Nothing changes until the pointer lets go, and Escape
 * puts everything back.
 */
export function useGridEditing(options: Options) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const now = useRef(options);
  now.current = options;
  const stop = useRef<(() => void) | null>(null);
  // Leaving mid-drag drops the drag, not the layout.
  useEffect(() => () => stop.current?.(), []);

  const begin = useCallback((e: React.PointerEvent<HTMLElement>, id: string, mode: DragMode) => {
    const { grid, widgets: base } = now.current;
    const w = base.find((x) => x.id === id);
    if (e.button !== 0 || !grid || !w || stop.current) return;
    if (mode === "move" && (e.target as Element).closest("button:not(.dw-grip), input, a")) return;
    const pointer = e.pointerId;
    const scroller = scrollerOf(grid);
    const start = { x: e.clientX, y: e.clientY, scroll: scroller?.scrollTop ?? 0 };
    const at = { x: e.clientX, y: e.clientY };
    let live: Drag | null = null;
    let frame = 0;

    const update = () => {
      const { width, rowHeight, gap } = now.current;
      // A zoomed canvas draws the grid larger or smaller than its own pixels.
      const scale = grid.offsetWidth ? grid.getBoundingClientRect().width / grid.offsetWidth : 1;
      const dx = (at.x - start.x) / scale;
      const dy = (at.y - start.y) / scale + (scroller ? scroller.scrollTop - start.scroll : 0);
      if (!live && Math.hypot(at.x - start.x, at.y - start.y) < THRESHOLD) return;
      const c = cellsFor(dx, dy, width, rowHeight, gap);
      let next: Widget[];
      if (mode === "move") next = drop(base, id, { ...w, x: w.x + c.dx, y: w.y + c.dy });
      else {
        const [mw, mh] = minimumOf(w);
        const size = { w: mode === "s" ? w.w : Math.min(COLS - w.x, Math.max(mw, w.w + c.dx)), h: mode === "e" ? w.h : Math.max(mh, w.h + c.dy) };
        next = place(base, id, { x: w.x, y: w.y, ...size });
      }
      live = { id, mode, dx, dy, next };
      setDrag(live);
    };
    const scroll = () => {
      frame = requestAnimationFrame(scroll);
      if (!live || !scroller) return;
      const r = scroller.getBoundingClientRect();
      const past = at.y < r.top + EDGE ? at.y - r.top - EDGE : at.y > r.bottom - EDGE ? at.y - r.bottom + EDGE : 0;
      if (past) scroller.scrollTop += Math.max(-SPEED, Math.min(SPEED, past / 4));
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      at.x = ev.clientX;
      at.y = ev.clientY;
      update();
    };
    const finish = (keep: boolean) => {
      stop.current?.();
      if (!live || !keep) return;
      const { commit, announce } = now.current;
      // Something may have been added or changed elsewhere during the drag: only the places come from it.
      const { widgets } = now.current;
      const places = new Map(live.next.map((x) => [x.id, x]));
      const moved = widgets.map((x) => {
        const p = places.get(x.id);
        return p ? { ...x, x: p.x, y: p.y, w: p.w, h: p.h } : x;
      });
      commit(widgets === base ? live.next : settle(moved, id));
      const done = live.next.find((x) => x.id === id);
      if (done) announce(mode === "move" ? `Moved to ${spoken(done)}.` : `Resized to ${done.w} columns by ${done.h} rows.`);
    };
    const up = (ev: PointerEvent) => ev.pointerId === pointer && finish(true);
    const cancel = (ev: PointerEvent) => ev.pointerId === pointer && finish(false);
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
      now.current.announce("Put back where it was.");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    scroller?.addEventListener("scroll", update);
    frame = requestAnimationFrame(scroll);
    stop.current = () => {
      stop.current = null;
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      scroller?.removeEventListener("scroll", update);
      setDrag(null);
    };
  }, []);

  /** One step by keyboard or menu. */
  const step = useCallback((id: string, dx: number, dy: number, resize: boolean) => {
    const { widgets, commit, announce } = now.current;
    const w = widgets.find((x) => x.id === id);
    if (!w) return;
    const [mw, mh] = minimumOf(w);
    let to: Rect;
    if (w.type === "section") {
      if (resize || !dy) return;
      to = { ...w, y: sectionStep(widgets, id, dy < 0 ? -1 : 1) };
    } else if (resize) to = { x: w.x, y: w.y, w: Math.min(COLS - w.x, Math.max(mw, w.w + dx)), h: Math.max(mh, w.h + dy) };
    else to = { x: w.x + dx, y: w.y + dy, w: w.w, h: w.h };
    let next = place(widgets, id, to);
    // One row down may only settle back up. Going past the widget below is what was meant.
    const below = widgets.filter((o) => o.id !== id && o.y >= w.y + w.h && o.x < w.x + w.w && w.x < o.x + o.w).sort((a, b) => a.y - b.y)[0];
    if (!resize && dy > 0 && below && w.type !== "section" && next.find((x) => x.id === id)!.y === w.y) next = place(widgets, id, { ...to, y: w.y + below.h });
    const done = next.find((x) => x.id === id)!;
    if (done.x === w.x && done.y === w.y && done.w === w.w && done.h === w.h) return announce("It can't go further that way.");
    commit(next);
    announce(resize ? `Resized to ${done.w} columns by ${done.h} rows.` : `Moved to ${spoken(done)}.`);
  }, []);

  const nudge = useCallback(
    (e: React.KeyboardEvent, id: string, resize = false) => {
      const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!way || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      step(id, way[0], way[1], resize || e.altKey);
    },
    [step],
  );

  /** Where the dragged widget is drawn: under the pointer, at any size, while its outline shows where it lands. */
  const floating = (w: Widget): React.CSSProperties | null => {
    if (!drag || drag.id !== w.id) return null;
    const { width, rowHeight, gap } = options;
    const box = boxOf(options.widgets.find((x) => x.id === w.id) ?? w, width, rowHeight, gap);
    if (drag.mode === "move") return { ...box, left: box.left + drag.dx, top: box.top + drag.dy };
    return { ...box, width: drag.mode === "s" ? box.width : Math.max(80, box.width + drag.dx), height: drag.mode === "e" ? box.height : Math.max(48, box.height + drag.dy) };
  };

  return { preview: drag?.next ?? null, dragging: drag?.id ?? null, floating, begin, nudge, step };
}

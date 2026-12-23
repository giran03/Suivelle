// How each dashboard was left, so that coming back to it is not starting over. Collapsed sections are remembered
// on this device; the rest only while the app is open.

import { useCallback, useEffect, useState } from "react";
import type { Widget } from "../../types";
import { groupsOf } from "./layout";

const scrolled = new Map<string, number>();
export const scrollOf = (pageId: string) => scrolled.get(pageId) ?? 0;
export const rememberScroll = (pageId: string, top: number) => void scrolled.set(pageId, top);

const key = (pageId: string) => `suivelle.dashboard.collapsed.${pageId}`;

function read(pageId: string): ReadonlySet<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key(pageId)) ?? "[]");
    return new Set(Array.isArray(ids) ? ids.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

const listeners = new Set<() => void>();

function write(pageId: string, ids: ReadonlySet<string>) {
  try {
    if (ids.size) localStorage.setItem(key(pageId), JSON.stringify([...ids]));
    else localStorage.removeItem(key(pageId));
  } catch {
    // Without storage it is only forgotten sooner.
  }
}

/** Opens the section a new widget landed in, so that adding it never looks like nothing happened. */
export function openSectionOf(pageId: string, widgets: Widget[], id: string) {
  const section = groupsOf(widgets).find((g) => g.items.some((w) => w.id === id))?.section;
  const ids = new Set(read(pageId));
  if (!section || !ids.delete(section.id)) return;
  write(pageId, ids);
  for (const l of listeners) l();
}

/** Which of a dashboard's sections are collapsed on this device. */
export function useCollapsed(pageId: string) {
  const [state, setState] = useState(() => ({ pageId, ids: read(pageId) }));
  const ids = state.pageId === pageId ? state.ids : read(pageId);
  useEffect(() => {
    const again = () => setState({ pageId, ids: read(pageId) });
    listeners.add(again);
    return () => void listeners.delete(again);
  }, [pageId]);
  const toggle = useCallback(
    (id: string) => {
      const next = new Set(read(pageId));
      if (!next.delete(id)) next.add(id);
      write(pageId, next);
      setState({ pageId, ids: next });
    },
    [pageId],
  );
  return [ids, toggle] as const;
}

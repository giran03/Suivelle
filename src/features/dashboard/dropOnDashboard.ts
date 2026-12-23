import { create } from "zustand";

/** Pages dragged from the sidebar and let go over a dashboard, waiting for a choice of what to make of them. */
export interface PageDrop {
  dashboardId: string;
  pageIds: string[];
  x: number;
  y: number;
}

export const usePageDrop = create<{ drop: PageDrop | null; clear: () => void }>((set) => ({ drop: null, clear: () => set({ drop: null }) }));

/** Hands pages to the dashboard under the pointer. False when there is none, or its layout cannot change. */
export function dropPagesOnDashboard(pageIds: string[], x: number, y: number): boolean {
  // The chip that follows the pointer is on top of whatever is being dropped on.
  const under = document.elementsFromPoint(x, y).find((e) => !e.closest(".drag-chip") && !e.querySelector(":scope > .drag-chip"));
  const el = under?.closest<HTMLElement>("[data-dashboard]");
  if (!el || el.dataset.editable !== "true") return false;
  // A page shown in a widget takes the drop itself, as a link in its text.
  const text = under?.closest(".ProseMirror");
  if (text && el.contains(text)) return false;
  const dashboardId = el.dataset.dashboard ?? "";
  const ids = pageIds.filter((id) => id !== dashboardId);
  if (!ids.length) return false;
  usePageDrop.setState({ drop: { dashboardId, pageIds: ids, x, y } });
  return true;
}

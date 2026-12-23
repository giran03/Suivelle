// What "Add to dashboard" is adding. Kept apart from the dialog so menus can ask without loading it.

import { create } from "zustand";
import { newId } from "../../lib/ids";
import type { DbView, Widget } from "../../types";

/** A widget without a place: the dashboard it is added to gives it one. */
export type NewWidget = Omit<Widget, "x" | "y">;

export interface AddRequest {
  make: () => NewWidget;
  /** What is being added, as the reader knows it. */
  label: string;
}

export const useAddToDashboard = create<{ request: AddRequest | null; open: (r: AddRequest) => void; close: () => void }>((set) => ({
  request: null,
  open: (request) => set({ request }),
  close: () => set({ request: null }),
}));

const id = () => `w${newId()}`;
const WIDE = new Set(["table", "board", "timeline"]);

/** A saved view, live. */
export const viewWidget = (view: DbView): NewWidget => ({ id: id(), type: "linked_view", databaseId: view.databaseId, viewId: view.id, w: WIDE.has(view.type) ? 12 : 6, h: 7 });

export const calendarWidget = (calendarId: string | null): NewWidget => ({ id: id(), type: "calendar", calendarId, days: 7, w: 4, h: 5 });

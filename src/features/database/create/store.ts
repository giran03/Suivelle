import { create } from "zustand";

interface NewDatabaseState {
  open: boolean;
  /** The page the database goes under; null for the top level. */
  parentId: string | null;
  show: (parentId: string | null) => void;
  hide: () => void;
}

/** The "New database" dialog, opened from the sidebar, the menus and the command palette. */
export const useNewDatabase = create<NewDatabaseState>((set) => ({
  open: false,
  parentId: null,
  show: (parentId) => set({ open: true, parentId }),
  hide: () => set({ open: false }),
}));

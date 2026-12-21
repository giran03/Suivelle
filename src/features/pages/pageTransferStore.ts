import { create } from "zustand";
import type { Page } from "../../types";

export interface TransferState {
  open: boolean;
  pages: Page[];
  mode: "move" | "copy";
  show: (pages: Page[], mode: "move" | "copy") => void;
  hide: () => void;
}

export const usePageTransfer = create<TransferState>((set) => ({
  open: false,
  pages: [],
  mode: "move",
  show: (pages, mode) => set({ open: true, pages, mode }),
  hide: () => set({ open: false }),
}));

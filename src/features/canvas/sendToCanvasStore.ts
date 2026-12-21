import { create } from "zustand";
import type { Page } from "../../types";

interface SendToCanvasState {
  page: Page | null;
  show: (page: Page) => void;
  close: () => void;
}

export const useSendToCanvas = create<SendToCanvasState>((set) => ({
  page: null,
  show: (page) => set({ page }),
  close: () => set({ page: null }),
}));

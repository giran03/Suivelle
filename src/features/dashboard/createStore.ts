import { create } from "zustand";
import type { DashboardDetail } from "../../types";

export interface CreateDashboardRequest {
  /** The page the dashboard goes under; null for the top level. */
  parentPageId: string | null;
  /** Instead of opening the new dashboard. */
  onCreated?: (made: DashboardDetail) => void;
}

/** The "New dashboard" dialog's opener, apart from the dialog so that opening it costs nothing until then. */
export const useCreateDashboard = create<{ request: CreateDashboardRequest | null; open: (request: CreateDashboardRequest) => void; close: () => void }>((set) => ({
  request: null,
  open: (request) => set({ request }),
  close: () => set({ request: null }),
}));

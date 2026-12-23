import { create } from "zustand";
import type { ChartRecordsQuery, SharedFilter } from "../../types";

/** The records behind a number: what to list and how to call it. */
export interface RecordsRequest {
  title: string;
  /** The database's page, for opening it. */
  databasePageId: string;
  query: ChartRecordsQuery;
  /** The count the reader clicked. */
  expected?: number;
  /** Offered as "Filter dashboard by this" when the point can be written as a dashboard filter. */
  filter?: SharedFilter | null;
  applyFilter?: (filter: SharedFilter) => void;
}

export const useRecordsPanel = create<{ request: RecordsRequest | null; show: (r: RecordsRequest) => void; close: () => void }>((set) => ({
  request: null,
  show: (request) => set({ request }),
  close: () => set({ request: null }),
}));

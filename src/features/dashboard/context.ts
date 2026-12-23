import { createContext, useContext } from "react";
import type { DatabaseDetail, DatabaseRef, SharedFilter, Widget } from "../../types";

/** What widgets know about the dashboard they are on. */
export interface DashboardInfo {
  pageId: string;
  /** The filters in use, saved or temporary. */
  filters: SharedFilter[];
  /** The layout can change (not locked, not read-only). */
  editable: boolean;
  refs: DatabaseRef[] | null;
  details: Record<string, DatabaseDetail>;
  /** Changes one widget. Does nothing on a locked dashboard. */
  patch: (id: string, change: Partial<Widget>) => void;
  /** Filters the dashboard until it is closed, without saving. */
  filterFor: (filter: SharedFilter) => void;
}

export const DashboardContext = createContext<DashboardInfo | null>(null);
export const useDashboardInfo = () => useContext(DashboardContext);

/** The pages being shown around this one, outermost first, so that a page never shows itself inside itself. */
export const ShownInContext = createContext<readonly string[]>([]);

import type { DatabaseDetail, DatabaseRef, Widget } from "../../types";
import { defaultChartSpec, describeChart } from "../charts/chartModel";

/** What a widget is called: its own title, or one made from what it shows. */
export function titleOf(w: Widget, detail: DatabaseDetail | undefined, ref: DatabaseRef | undefined): string {
  if (w.title?.trim()) return w.title.trim();
  if (w.type === "chart") return detail ? describeChart(w.chart ?? defaultChartSpec(detail.properties), detail.properties) : "Chart";
  if (w.type === "progress") return `${ref?.title || "Untitled"} progress`;
  if (w.type === "upcoming") return w.sources?.length ? "Coming up" : `Coming up in ${ref?.title || "Untitled"}`;
  if (w.type === "calendar") return "Calendar";
  if (w.type === "page") return "Page";
  if (w.type === "links") return w.linksMode === "favorites" ? "Favorites" : w.linksMode === "recent" ? "Recent pages" : "Links";
  if (w.type === "section") return "Untitled section";
  if (w.type === "unsupported") return "Unreadable widget";
  if (w.type === "quick_add") return `New in ${ref?.title || "Untitled"}`;
  if (w.type === "linked_view") {
    const v = detail?.views.find((x) => x.id === w.viewId);
    return `${ref?.title || "Untitled"}${v ? ` · ${v.name}` : ""}`;
  }
  return "";
}

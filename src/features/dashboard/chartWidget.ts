import { newId } from "../../lib/ids";
import type { DbView, Property } from "../../types";
import { defaultChartSpec } from "../charts/chartModel";
import type { NewWidget } from "./addToDashboardStore";

/** A chart view as a chart of its own, which keeps its filter as it is now. */
export function chartWidget(view: DbView, props: Property[]): NewWidget {
  const chart = view.config.chart ?? defaultChartSpec(props);
  const number = chart.chartType === "kpi";
  return { id: `w${newId()}`, type: "chart", databaseId: view.databaseId, chart, filter: view.config.filter ?? null, title: view.name, w: number ? 3 : 6, h: number ? 2 : 5 };
}

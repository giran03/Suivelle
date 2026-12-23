import { useMemo } from "react";
import type { DatabaseDetail, DatabaseRef, FilterNode, Widget } from "../../types";
import { Chart } from "../charts/Chart";
import { showPoint, useChartData } from "../charts/ChartView";
import { defaultChartSpec, describeChart } from "../charts/chartModel";
import { DatabaseView } from "../database/DatabaseView";
import { andFilters, ExtraFilterContext, useStable } from "../database/extraFilter";
import { useDashboardInfo } from "./context";
import { LinksBody } from "./LinksWidget";
import { Notice, SourceNotice, Stale, Waiting, type WidgetActions } from "./notices";
import { NumberBody } from "./NumberWidget";
import { PageBody } from "./PageWidget";
import { AgendaBody, ProgressBody, QuickAddBody, UpcomingBody } from "./RecordWidgets";
import { TextBody } from "./TextWidget";
import type { SourceState } from "./useDashboard";
import { missingProperties } from "./widgetRules";
import "./widgets.css";

export { Stale, type WidgetActions } from "./notices";

function ChartBody({ widget, detail, shared }: { widget: Widget; detail: DatabaseDetail; shared: FilterNode | null }) {
  const spec = widget.chart ?? defaultChartSpec(detail.properties);
  if (spec.chartType === "kpi") return <NumberBody widget={widget} detail={detail} spec={spec} shared={shared} />;
  return <PlotBody widget={widget} detail={detail} shared={shared} />;
}

function PlotBody({ widget, detail, shared }: { widget: Widget; detail: DatabaseDetail; shared: FilterNode | null }) {
  const spec = widget.chart ?? defaultChartSpec(detail.properties);
  const filter = useStable(andFilters(widget.filter, shared));
  const info = useDashboardInfo();
  const needsAxis = !spec.xPropertyId;
  const chart = useChartData({ databaseId: detail.database.id, chart: spec, filter, enabled: !needsAxis });
  if (needsAxis) return <p className="chart-empty">Choose a property to chart across in the widget settings.</p>;
  if (!chart.data) return chart.error ? <Notice actions={[{ label: "Try again", run: chart.reload }]}>{chart.error}</Notice> : <Waiting />;
  const onPoint = showPoint({ detail, spec, filter, title: widget.title?.trim() || describeChart(spec, detail.properties), applyFilter: info?.filterFor });
  return (
    <>
      <Chart spec={spec} props={detail.properties} data={chart.data} compact onPoint={onPoint} />
      {chart.error && <Stale error={chart.error} reload={chart.reload} />}
    </>
  );
}

function LinkedBody({ widget, detail, shared, actions }: { widget: Widget; detail: DatabaseDetail; shared: FilterNode | null; actions: WidgetActions }) {
  const value = useStable(andFilters(widget.filter, shared));
  const patch = useDashboardInfo()?.patch;
  if (!detail.views.some((v) => v.id === widget.viewId))
    return (
      <Notice actions={actions.editable ? [{ label: "Choose another view", run: actions.settings }, { label: "Remove widget", run: actions.remove }] : []}>
        The view this showed was deleted.
      </Notice>
    );
  return (
    <ExtraFilterContext.Provider value={value}>
      {/* A view picked from the toolbar is remembered; a widget always names one, so "the first" is not stored. */}
      <DatabaseView pageId={detail.page.id} embedded={{ viewId: widget.viewId!, tools: !!widget.tools, onView: (viewId) => viewId && patch?.(widget.id, { viewId }) }} />
    </ExtraFilterContext.Provider>
  );
}

/** The inside of a widget. */
export function WidgetBody({ widget, dbRef, detail, source, shared, actions }: { widget: Widget; dbRef: DatabaseRef | undefined; detail: DatabaseDetail | undefined; source: SourceState; shared: FilterNode | null; actions: WidgetActions }) {
  const lost = useMemo(() => (detail ? missingProperties(widget, detail.properties) : false), [widget, detail]);
  switch (widget.type) {
    case "text":
      return <TextBody widget={widget} />;
    case "calendar":
      return <AgendaBody widget={widget} actions={actions} />;
    case "page":
      return <PageBody widget={widget} actions={actions} />;
    case "links":
      return <LinksBody widget={widget} actions={actions} />;
    case "unsupported":
      return <Notice actions={actions.editable ? [{ label: "Remove widget", run: actions.remove }] : []}>This version of Suivelle can't show this widget. Its settings are kept.</Notice>;
    case "section":
      return null;
    // Several databases: each says for itself what is wrong with it, so one cannot hide the others.
    case "upcoming":
      return <UpcomingBody widget={widget} detail={dbRef ? detail : undefined} shared={shared} source={source} actions={actions} />;
  }
  // A database already on screen stays there while it is read again.
  const failed = source.state === "failed" ? source.error : null;
  if (!detail || !dbRef || (source.state !== "ready" && failed === null)) return <SourceNotice source={source} actions={actions} />;
  // A condition on a deleted property matches everything, so the number would be wrong.
  if (lost)
    return (
      <Notice actions={actions.editable ? [{ label: "Choose another", run: actions.settings }, { label: "Remove widget", run: actions.remove }] : []}>
        A property this widget uses was deleted.
      </Notice>
    );
  const body = databaseBody(widget, detail, shared, actions);
  // Reading it again failed: what was there is still worth seeing.
  if (failed === null) return body;
  return (
    <>
      {body}
      <Stale error={failed} reload={actions.retry} />
    </>
  );
}

function databaseBody(widget: Widget, detail: DatabaseDetail, shared: FilterNode | null, actions: WidgetActions) {
  switch (widget.type) {
    case "chart":
      return <ChartBody widget={widget} detail={detail} shared={shared} />;
    case "linked_view":
      return <LinkedBody widget={widget} detail={detail} shared={shared} actions={actions} />;
    case "progress":
      return <ProgressBody widget={widget} detail={detail} shared={shared} />;
    case "quick_add":
      return <QuickAddBody widget={widget} detail={detail} />;
    default:
      return null;
  }
}

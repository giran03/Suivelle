import { useCallback, useEffect, useMemo, useState } from "react";
import { ContextMenu } from "../../components/ContextMenu";
import { DateField } from "../../components/DateField";
import { Icon } from "../../components/Icon";
import { Popover, anchorOf, type Anchor } from "../../components/Popover";
import { READ_ONLY } from "../../lib/access";
import { ipc, toAppError } from "../../lib/ipc";
import { useLiveData } from "../../lib/liveData";
import { useWorkspace } from "../../stores/workspace";
import type { DatabaseDetail, FilterNode, Property, RecordRow, Widget } from "../../types";
import { daysBetween, shiftSpan, spanOf } from "../database/calendar";
import { CellContent } from "../database/cells";
import { andFilters, ExtraFilterContext, useStable } from "../database/extraFilter";
import { readDatabase } from "../database/databaseSync";
import { usePagedRecords } from "../database/usePagedRecords";
import "../database/database.css";
import { useDashboardInfo } from "./context";
import { Notice, restorePage, SourceNotice, Stale, Waiting, type WidgetActions } from "./notices";
import { openFrom } from "./openFrom";
import { calendarWindow, filterFor } from "./sharedFilters";
import { openEvent, useUpcomingEvents, type DueEvent } from "./upcomingEvents";
import type { SourceState } from "./useDashboard";
import { useToday } from "./useToday";
import { addDays, byDay, dayLabel, doneRule, doneValue, groupByDue, missingProperties, openFilter, type DoneRule } from "./widgetRules";

const ahead = (days: number) => (days === 0 ? "today" : days === 1 ? "today or tomorrow" : `in the next ${days} days`);
const NO_ACTIONS: WidgetActions = { editable: false, settings: () => {}, remove: () => {}, retry: () => {} };

function EventItem({ item }: { item: DueEvent }) {
  return (
    <li>
      <span className="dw-event-mark" aria-hidden="true">
        <Icon name="calendar" size={12} />
      </span>
      <button type="button" className="dw-due-title" onClick={(e) => (READ_ONLY ? openFrom(item.event.pageId, e) : openEvent(item))}>
        {item.title}
      </button>
      {item.time && <span className="dw-event-time">{item.time}</span>}
    </li>
  );
}

function EventErrors({ error, reload }: { error: string; reload: () => void }) {
  return (
    <p className="error-text" role="alert">
      Calendar events could not be read. {error}{" "}
      <button type="button" className="link" onClick={reload}>
        Try again
      </button>
    </p>
  );
}

/** The days the dashboard's date filters leave for this widget's events. */
function useEventWindow(widget: Widget, today: string) {
  const filters = useDashboardInfo()?.filters;
  return widget.ignoreFilters || !filters ? null : calendarWindow(filters, today);
}

/** Today and the next few events, from one calendar or all of them. */
export function AgendaBody({ widget, actions = NO_ACTIONS }: { widget: Widget; actions?: WidgetActions }) {
  const today = useToday();
  const days = widget.days ?? 7;
  const only = useEventWindow(widget, today);
  const { result, error, reload } = useUpcomingEvents({ today, days, calendarId: widget.calendarId, enabled: true, only });
  if (!result) return error ? <EventErrors error={error} reload={reload} /> : <Waiting />;
  if (widget.calendarId && !result.collections.some((c) => c.id === widget.calendarId))
    return (
      <Notice actions={actions.editable ? [{ label: "Choose another", run: actions.settings }, { label: "Remove widget", run: actions.remove }] : []}>
        This calendar is no longer available. It may have been moved to the trash.
      </Notice>
    );
  if (!result.collections.length) return <p className="chart-empty">Add a calendar to a page to see its events here.</p>;
  const keys = [...new Set(result.events.map((e) => e.day))];
  return (
    <div className="dw-due">
      {!result.events.length && <p className="dw-missing">{only ? `No events ${ahead(days)} match the date filter.` : `No events ${ahead(days)}.`}</p>}
      {keys.map((key) => (
        <section key={key} aria-label={dayLabel(key, today)}>
          <h4>{dayLabel(key, today)}</h4>
          <ul>
            {result.events.filter((e) => e.day === key).map((e) => (
              <EventItem key={e.id} item={e} />
            ))}
          </ul>
        </section>
      ))}
      {result.truncated && <p className="dw-missing">Only some events are listed.</p>}
      {error && <Stale error={error} reload={reload} />}
    </div>
  );
}

/** What one database contributes to the merged list. */
interface Report {
  /** It has answered, with records or with why it cannot. */
  settled: boolean;
  rows: RecordRow[];
  detail?: DatabaseDetail;
  propertyId?: string;
  rule?: DoneRule | null;
  hasMore?: boolean;
  loading?: boolean;
  loadMore?: () => void;
  removeRow?: (id: string) => void;
  refresh?: () => Promise<void>;
}

type OnReport = (key: string, report: Report) => void;
const SILENT: Report = { settled: true, rows: [] };

/** A database beyond the first: its detail from the dashboard, or read here so that one failing does not take the rest with it. */
function useSource(databaseId: string) {
  const info = useDashboardInfo();
  const held = info?.details[databaseId];
  const refs = info?.refs;
  const ref = refs?.find((r) => r.id === databaseId);
  const [own, setOwn] = useState<{ detail?: DatabaseDetail; state: SourceState }>({ state: { state: "loading" } });
  const [attempt, setAttempt] = useState(0);
  const pageId = ref?.pageId;
  const listed = !!refs;
  const has = !!held;

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks for a fresh read
  useEffect(() => {
    if (has || !listed) return;
    let alive = true;
    const fail = (e: unknown) => alive && setOwn({ state: { state: "failed", error: toAppError(e).message } });
    if (pageId) readDatabase(pageId).then((detail) => alive && setOwn({ detail, state: { state: "ready" } }), fail);
    else
      ipc.databaseWhereabouts([databaseId]).then((found) => {
        const f = found.find((x) => x.id === databaseId);
        if (alive) setOwn({ state: f?.deleted ? { state: "trashed", pageId: f.pageId, title: f.title } : { state: "gone" } });
      }, fail);
    return () => {
      alive = false;
    };
  }, [databaseId, pageId, listed, has, attempt]);

  // A database the list no longer has is in the trash or gone, whatever was read before.
  const gone = listed && !ref;
  const detail = gone ? undefined : (held ?? own.detail);
  const state: SourceState = detail ? { state: "ready" } : own.state;
  return { detail, state, retry: () => (setOwn({ state: { state: "loading" } }), setAttempt((n) => n + 1)) };
}

interface ReaderProps {
  reportKey: string;
  widget: Widget;
  detail: DatabaseDetail;
  datePropertyId?: string | null;
  /** The widget's own condition, for the first database only: it names that database's properties. */
  own: FilterNode | null;
  shared: FilterNode | null;
  until: string;
  onReport: OnReport;
  actions: WidgetActions;
}

function Rows({ reportKey, detail, propertyId, rule, until, onReport }: { reportKey: string; detail: DatabaseDetail; propertyId: string; rule: DoneRule | null; until: string; onReport: OnReport }) {
  const range = useStable({ propertyId, from: "0001-01-01", to: until, allRecords: true });
  const live = useLiveData();
  const { rows, done, error, hasMore, loading, loadMore, reload, removeRow, refresh } = usePagedRecords({ databaseId: detail.database.id, viewId: detail.views[0]?.id ?? "", queryVersion: live, range, pageSize: 50 });
  useEffect(() => {
    onReport(reportKey, { settled: done || !!error, rows, detail, propertyId, rule, hasMore, loading, loadMore, removeRow, refresh });
  }, [reportKey, rows, done, error, detail, propertyId, rule, hasMore, loading, loadMore, removeRow, refresh, onReport]);
  if (!error) return null;
  if (rows.length) return <Stale error={error} reload={reload} />;
  return (
    <p className="error-text" role="alert">
      {detail.page.title || "Untitled"} could not be read. {error}{" "}
      <button type="button" className="link" onClick={reload}>
        Try again
      </button>
    </p>
  );
}

/** Reads one database's dated records, or says why it cannot. */
function Reader({ reportKey, widget, detail, datePropertyId, own, shared, until, onReport, actions }: ReaderProps) {
  const dates = detail.properties.filter((p) => p.type === "date");
  const date = dates.find((p) => p.id === datePropertyId) ?? (datePropertyId ? undefined : dates[0]);
  const rule = useMemo(() => doneRule(detail.properties), [detail.properties]);
  const filter = useStable(andFilters(andFilters(own, shared), rule ? openFilter(rule) : null));
  const lost = !!datePropertyId && !date ? true : own !== null && missingProperties({ ...widget, datePropertyId: null, compare: null }, detail.properties);
  const silent = lost || !date;
  useEffect(() => {
    if (silent) onReport(reportKey, SILENT);
  }, [silent, reportKey, onReport]);
  const name = detail.page.title || "Untitled";
  if (lost)
    return (
      <Notice actions={actions.editable ? [{ label: "Choose another", run: actions.settings }, { label: "Remove widget", run: actions.remove }] : []}>
        {`A property this widget uses in ${name} was deleted.`}
      </Notice>
    );
  if (!date) return <p className="chart-empty">{dates.length ? `Choose a date for ${name} in the widget settings.` : `Add a date property to ${name} to list what is coming up.`}</p>;
  return (
    <ExtraFilterContext.Provider value={filter}>
      <Rows reportKey={reportKey} detail={detail} propertyId={date.id} rule={rule} until={until} onReport={onReport} />
    </ExtraFilterContext.Provider>
  );
}

function ExtraSource({ databaseId, reportKey, ...props }: Omit<ReaderProps, "detail" | "shared" | "own"> & { databaseId: string }) {
  const { detail, state, retry } = useSource(databaseId);
  const info = useDashboardInfo();
  const { onReport, widget } = props;
  const waiting = state.state === "loading";
  useEffect(() => {
    if (!detail) onReport(reportKey, { settled: !waiting, rows: [] });
  }, [detail, waiting, reportKey, onReport]);
  if (!detail) {
    if (state.state === "loading") return null;
    if (state.state === "failed") return <Notice actions={[{ label: "Try again", run: retry }]}>{`One database could not be read. ${state.error}`}</Notice>;
    if (state.state === "trashed") return <Notice actions={[{ label: "Restore it", run: () => restorePage(state.pageId) }]}>{`“${state.title || "Untitled"}” is in the trash.`}</Notice>;
    return <Notice actions={props.actions.editable ? [{ label: "Choose another", run: props.actions.settings }] : []}>One database in this list was permanently deleted.</Notice>;
  }
  const shared = widget.ignoreFilters || !info ? null : filterFor(info.filters, detail.properties, databaseId);
  return <Reader {...props} reportKey={reportKey} detail={detail} own={null} shared={shared} />;
}

function Reschedule({ row, propertyId, today, onMove }: { row: RecordRow; propertyId: string; today: string; onMove: (day: string, label: string) => void }) {
  const [menu, setMenu] = useState<Anchor | null>(null);
  const [picking, setPicking] = useState<Anchor | null>(null);
  const current = spanOf(row.values[propertyId]);
  const [day, setDay] = useState(current?.start.slice(0, 10) ?? today);
  const name = row.title || "Untitled";
  return (
    <>
      <button type="button" className="icon-btn dw-move" aria-haspopup="menu" aria-label={`Reschedule ${name}`} title="Reschedule" onClick={(e) => setMenu(anchorOf(e.currentTarget))}>
        <Icon name="clock" size={14} />
      </button>
      {menu && (
        <ContextMenu
          x={menu.left}
          y={menu.bottom}
          onClose={() => setMenu(null)}
          items={[
            { label: "Tomorrow", onSelect: () => onMove(addDays(today, 1), "tomorrow") },
            { label: "Next week", onSelect: () => onMove(addDays(today, 7), "next week") },
            { label: "Pick a date…", onSelect: () => setPicking(menu) },
          ]}
        />
      )}
      {picking && (
        <Popover anchor={picking} onClose={() => setPicking(null)} label={`New date for ${name}`} className="picker">
          <form
            className="dw-pick"
            onSubmit={(e) => {
              e.preventDefault();
              if (!day) return;
              setPicking(null);
              onMove(day, dayLabel(day, today));
            }}
          >
            <DateField label="Move to" value={day} onChange={setDay} required />
            <button type="submit" className="btn primary" disabled={!day}>
              Move
            </button>
          </form>
        </Popover>
      )}
    </>
  );
}

function DueRow({ row, report, today, shownIds, source }: { row: RecordRow; report: Report; today: string; shownIds: string[]; source: string | null }) {
  const { rule, propertyId, detail } = report;
  const name = row.title || "Untitled";
  const extra: Property[] = shownIds.length ? (detail?.properties.filter((p) => p.type !== "title" && shownIds.includes(p.id)) ?? []) : [];

  /** Writes a value and offers to put the old one back. */
  const write = async (property: string, value: unknown, message: string) => {
    const before = row.values[property] ?? null;
    const { notify, setError } = useWorkspace.getState();
    try {
      await ipc.recordSetValue(row.id, property, value);
      notify(message, async () => {
        await ipc.recordSetValue(row.id, property, before);
      });
    } catch (e) {
      setError(toAppError(e).message);
      void report.refresh?.();
    }
  };

  return (
    <li>
      {rule && !READ_ONLY && (
        <button
          type="button"
          className="dw-tick"
          aria-label={`Mark ${name} as done`}
          title="Mark as done"
          onClick={() => {
            report.removeRow?.(row.id);
            void write(rule.property.id, doneValue(rule), `“${name}” is done.`);
          }}
        >
          <Icon name="check" size={12} />
        </button>
      )}
      <button type="button" className="dw-due-title" onClick={(e) => openFrom(row.pageId, e)}>
        {name}
      </button>
      {(source || extra.length > 0) && (
        <span className="dw-row-props">
          {source && <span className="dw-row-source">{source}</span>}
          {extra.map((p) => (
            <CellContent key={p.id} prop={p} row={row} />
          ))}
        </span>
      )}
      {!READ_ONLY && propertyId && (
        <Reschedule
          row={row}
          propertyId={propertyId}
          today={today}
          onMove={(target, label) => {
            const span = spanOf(row.values[propertyId]);
            if (!span) return;
            // Moving the whole value keeps its time of day and how many days it spans.
            void write(propertyId, shiftSpan(span, daysBetween(span.start, target)), `“${name}” moved to ${label}.`);
          }}
        />
      )}
    </li>
  );
}

/**
 * Records by date from one or several databases: what is late, what is due today, and what comes next.
 * Finished ones are left out. Each database is read, and fails, on its own.
 */
export function UpcomingBody({ widget, detail, shared, source, actions = NO_ACTIONS }: { widget: Widget; detail: DatabaseDetail | undefined; shared: FilterNode | null; source?: SourceState; actions?: WidgetActions }) {
  const today = useToday();
  const days = widget.days ?? 7;
  const until = addDays(today, days);
  const [reports, setReports] = useState<Record<string, Report>>({});
  const onReport = useCallback<OnReport>((key, report) => setReports((r) => ({ ...r, [key]: report })), []);
  const only = useEventWindow(widget, today);
  const calendar = useUpcomingEvents({ today, days, enabled: !!widget.events, only });

  const primary = !!detail && (!source || source.state === "ready");
  const extras = (widget.sources ?? []).map((s) => ({ ...s, key: `${s.databaseId}:${s.datePropertyId ?? ""}` }));
  const keys = [...(primary ? ["first"] : []), ...extras.map((s) => s.key)];
  const live = keys.flatMap((k) => (reports[k] ? [reports[k]] : []));
  const settled = live.length === keys.length && live.every((r) => r.settled) && (!widget.events || !!calendar.result || !!calendar.error);

  const groups = new Map<string, { row: RecordRow; report: Report }[]>();
  for (const report of live) {
    for (const g of groupByDue(report.rows, report.propertyId ?? "", today)) groups.set(g.key, [...(groups.get(g.key) ?? []), ...g.rows.map((row) => ({ row, report }))]);
  }
  const events = calendar.result?.events ?? [];
  const dayKeys = [...new Set([...groups.keys(), ...events.map((e) => e.day)])].sort(byDay);
  const more = live.filter((r) => r.hasMore);
  const problems = !primary || live.some((r) => !r.detail);
  const many = keys.length + (primary ? 0 : 1) > 1;
  const shownIds = widget.propertyIds ?? [];
  const common = { widget, until, onReport, actions };

  return (
    <div className="dw-due">
      {!primary && source && <SourceNotice source={source} actions={actions} />}
      {primary && <Reader {...common} reportKey="first" detail={detail} datePropertyId={widget.datePropertyId} own={widget.filter ?? null} shared={shared} />}
      {extras.map((s) => (
        <ExtraSource {...common} key={s.key} reportKey={s.key} databaseId={s.databaseId} datePropertyId={s.datePropertyId} />
      ))}
      {calendar.error && <EventErrors error={calendar.error} reload={calendar.reload} />}
      {!settled ? (
        keys.length > 0 && <Waiting />
      ) : (
        <>
          {/* "Nothing due" would be a claim about databases that did not answer. */}
          {!dayKeys.length && !problems && !calendar.error && <p className="dw-missing">Nothing due {ahead(days)}.</p>}
          {dayKeys.map((key) => {
            const rows = (groups.get(key) ?? []).sort((a, b) => (spanOf(a.row.values[a.report.propertyId!])?.start ?? "").localeCompare(spanOf(b.row.values[b.report.propertyId!])?.start ?? ""));
            const dayEvents = events.filter((e) => e.day === key);
            return (
              <section key={key} aria-label={dayLabel(key, today)}>
                <h4 className={key === "overdue" ? "late" : undefined}>
                  {dayLabel(key, today)} <span>{rows.length + dayEvents.length}</span>
                </h4>
                <ul>
                  {dayEvents.map((e) => (
                    <EventItem key={e.id} item={e} />
                  ))}
                  {rows.map(({ row, report }) => (
                    <DueRow key={row.id} row={row} report={report} today={today} shownIds={shownIds} source={many ? report.detail?.page.title || "Untitled" : null} />
                  ))}
                </ul>
              </section>
            );
          })}
          {more.length > 0 && (
            <button type="button" className="load-more" disabled={more.some((r) => r.loading)} onClick={() => more.forEach((r) => r.loadMore?.())}>
              {more.some((r) => r.loading) ? "Loading…" : "Show more"}
            </button>
          )}
        </>
      )}
    </div>
  );
}

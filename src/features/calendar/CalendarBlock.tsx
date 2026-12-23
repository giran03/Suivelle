import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import FullCalendar, {
  type CalendarRef,
  type EventInput,
  type EventDropInfo,
  type EventResizeDoneInfo,
  type DropInfo,
} from "@fullcalendar/react";
import themePlugin from "@fullcalendar/react/themes/monarch";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import listPlugin from "@fullcalendar/react/list";
import multiMonthPlugin from "@fullcalendar/react/multimonth";
import interactionPlugin from "@fullcalendar/react/interaction";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/monarch/theme.css";
import { DateTime } from "luxon";
import { ipc, toAppError } from "../../lib/ipc";
import { READ_ONLY } from "../../lib/access";
import { Icon, iconCharacter } from "../../components/Icon";
import { TimezoneField } from "../../components/TimezoneField";
import { syncDialog } from "../../lib/dialog";
import { useWorkspace } from "../../stores/workspace";
import { usePreferences } from "../../stores/preferences";
import { openDailyNote } from "../journal/journal";
import { addDays } from "../database/calendar";
import type { Page, RecordRow } from "../../types";
import { ContextMenu, type MenuItem } from "../../components/ContextMenu";
import { calendarWidget, useAddToDashboard } from "../dashboard/addToDashboardStore";
import { PromptDialog } from "../../components/PromptDialog";
import { useLiveData } from "../../lib/liveData";
import { calendarMenu } from "./calendarMenu";
import { CalendarPicker } from "./CalendarPicker";
import { queryDateRows } from "./databaseDates";
import { DateSourceFields } from "./DateSourceFields";
import { calendarChanged, useCalendarComposer } from "./store";
import { CalendarSkeleton } from "./CalendarSkeleton";
import {
  CALENDAR_VIEWS,
  calendarConfig,
  daySummary,
  eventColor,
  overlaps,
  patchOccurrence,
  readableText,
  sourceKey,
  sourceLabel,
  wallTime,
  type CalendarConfig,
  type CalendarEvent,
  type CalendarOccurrence,
  type CalendarSource,
  type CalendarView,
} from "./model";
import { currentCalendarDay, useCalendarDay } from "./useCalendarDay";
import { unwatchLabel, watchLabel } from "./fitLabel";
import { readCalendarTask, useCalendarTaskDrag } from "./taskDrag";
import { scheduleTask } from "./timeBlocking";
import "./calendar.css";

const PLUGINS = [
  themePlugin,
  dayGridPlugin,
  timeGridPlugin,
  listPlugin,
  multiMonthPlugin,
  interactionPlugin,
];
type Snapshot = Awaited<ReturnType<typeof ipc.calendarSnapshot>>;
interface DisplayItem {
  input: EventInput;
  native?: CalendarEvent;
  occurrence?: CalendarOccurrence;
  row?: RecordRow;
  source: CalendarSource;
  value?: unknown;
}
const COLORS = ["#355aa4", "#387357", "#805834", "#785099", "#a34250"];

const eventOf = (target: EventTarget | null) =>
  target instanceof Element
    ? target.closest<HTMLElement>("[data-cal-event]")
    : null;
const sameEvent = (a: EventTarget | null, b: EventTarget | null) => {
  const id = eventOf(a)?.dataset.calEvent;
  return !!id && id === eventOf(b)?.dataset.calEvent;
};
/** A range cut at a week edge is several bars; they light up together. */
function linkEvent(root: HTMLElement, target: EventTarget | null, on: boolean) {
  const id = eventOf(target)?.dataset.calEvent;
  if (!id) return;
  root
    .querySelectorAll<HTMLElement>(`[data-cal-event="${CSS.escape(id)}"]`)
    .forEach((el) => el.toggleAttribute("data-linked", on));
}

type SourceErrors = Record<string, string>;

function SourceError({ name, message, retry }: { name?: string; message: string; retry: () => void }) {
  return (
    <p className="field-error calendar-source-error" role="alert">
      {name && <strong>{name}: </strong>}
      {message}{" "}
      <button type="button" className="link" onClick={retry}>
        Try again
      </button>
    </p>
  );
}

function Sources({
  config,
  collections,
  update,
  onError,
  add,
  hostPageId,
  errors,
  retry,
}: {
  errors: SourceErrors;
  retry: () => void;
  config: CalendarConfig;
  collections: Page[];
  update: (c: Partial<CalendarConfig>) => void;
  onError: (s: string) => void;
  add: (source: CalendarSource) => void;
  hostPageId: () => string | null;
}) {
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <section className="calendar-sources" aria-label="Calendar sources">
      <h3>Master Calendar sources</h3>
      <p className="set-hint">
        Overlay dates from several project tables, each with its own color. Calendar events and database dates share this view. Removing a source
        keeps its data.
      </p>
      <ul>
        {config.sources.map((s, i) => (
          <li key={sourceKey(s)}>
            <span>
              {sourceLabel(s, collections, "Connected source")}
            </span>
            <select
              aria-label={`Color for ${sourceLabel(s, collections, "source")}`}
              disabled={READ_ONLY}
              value={s.color ?? COLORS[i % COLORS.length]}
              onChange={(e) =>
                update({
                  sources: config.sources.map((x, at) =>
                    at === i ? { ...x, color: e.target.value } : x,
                  ),
                })
              }
            >
              {COLORS.map((c, at) => (
                <option key={c} value={c}>
                  {["Blue", "Green", "Amber", "Purple", "Red"][at]}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="icon-btn"
              disabled={READ_ONLY}
              aria-label={`Remove ${sourceLabel(s, collections, "source")} from this view`}
              onClick={() =>
                update({ sources: config.sources.filter((_, at) => at !== i) })
              }
            >
              <Icon name="close" size={14} />
            </button>
            {errors[sourceKey(s)] && <SourceError message={errors[sourceKey(s)]} retry={retry} />}
          </li>
        ))}
      </ul>
      {!READ_ONLY && (
        <>
          <label>
            Connect a calendar
            <select
              value=""
              onChange={(e) => {
                const p = collections.find((p) => p.id === e.target.value);
                if (p) add({ kind: "calendar", pageId: p.id, label: p.title });
              }}
            >
              <option value="">Choose a calendar…</option>
              {collections.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <div className="calendar-new-source">
            <input
              aria-label="New calendar name"
              placeholder="New calendar name"
              maxLength={200}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button
              type="button"
              className="btn"
              disabled={busy || !name.trim()}
              onClick={async () => {
                if (!workspaceId) return;
                setBusy(true);
                try {
                  const p = await ipc.calendarCreate(workspaceId, name.trim(), hostPageId());
                  add({ kind: "calendar", pageId: p.id, label: p.title });
                  setName("");
                  calendarChanged();
                  await useWorkspace.getState().reloadTree();
                } catch (e) {
                  onError(toAppError(e).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Create
            </button>
          </div>
          <DateSourceFields
            label="Connect database dates"
            timezone={config.timezone}
            sources={config.sources}
            add={add}
            remove={(source) => update({ sources: config.sources.filter((s) => sourceKey(s) !== sourceKey(source)) })}
            onError={onError}
          />
        </>
      )}
      <div className="calendar-two-fields">
        <label>
          Week starts
          <select
            value={config.weekStart}
            disabled={READ_ONLY}
            onChange={(e) => {
              const day = Number(e.target.value);
              usePreferences
                .getState()
                .setWeekStart(day === 1 ? "monday" : day === 6 ? "saturday" : "sunday");
              update({ weekStart: day });
            }}
          >
            <option value={0}>Sunday</option>
            <option value={1}>Monday</option>
            <option value={6}>Saturday</option>
          </select>
        </label>
        <label>
          Display timezone
          <TimezoneField label="Display timezone" value={config.timezone} disabled={READ_ONLY} onChange={timezone => update({ timezone })} />
        </label>
      </div>
      <label className="check-row">
        <input
          type="checkbox"
          checked={config.autoColor}
          disabled={READ_ONLY}
          onChange={(e) => update({ autoColor: e.target.checked })}
        />
        Give multi-day events their own colors
      </label>
      <label className="check-row">
        <input
          type="checkbox"
          checked={config.weekNumbers}
          disabled={READ_ONLY}
          onChange={(e) => update({ weekNumbers: e.target.checked })}
        />
        Show week numbers
      </label>
      <label className="check-row">
        <input
          type="checkbox"
          checked={config.weekends}
          disabled={READ_ONLY}
          onChange={(e) => update({ weekends: e.target.checked })}
        />
        Show weekends
      </label>
      <label>
        Block height
        <input
          type="range"
          min="320"
          max="1000"
          step="20"
          value={config.height}
          disabled={READ_ONLY}
          onChange={(e) => update({ height: Number(e.target.value) })}
        />
        <span className="field-hint">{config.height} px</span>
      </label>
      <div className="calendar-two-fields">
        <label>
          Workday starts
          <input
            type="time"
            value={config.workStart}
            disabled={READ_ONLY}
            onChange={(e) => update({ workStart: e.target.value })}
          />
        </label>
        <label>
          Workday ends
          <input
            type="time"
            value={config.workEnd}
            disabled={READ_ONLY}
            onChange={(e) => update({ workEnd: e.target.value })}
          />
        </label>
      </div>
    </section>
  );
}

export function CalendarBlock({
  raw,
  update,
  expanded = false,
  initialDate,
  editable = true,
  hostPageId = () => useWorkspace.getState().selectedPageId,
}: {
  raw: Record<string, unknown>;
  update: (c: Partial<CalendarConfig>) => void;
  expanded?: boolean;
  initialDate?: string;
  editable?: boolean;
  /** The page holding this block, which in a side pane is not the selected one. */
  hostPageId?: () => string | null;
}) {
  const weekStartPref = usePreferences((s) => s.weekStart);
  const globalFirstDay =
    weekStartPref === "monday" ? 1 : weekStartPref === "saturday" ? 6 : 0;
  const config = useMemo(
    () => ({ ...calendarConfig(raw), weekStart: globalFirstDay }),
    [raw, globalFirstDay],
  );
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const dataEpoch = useWorkspace((s) => s.dataEpoch);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [range, setRange] = useState(() => ({
    from: DateTime.local().startOf("month").minus({ days: 7 }).toISODate()!,
    to: DateTime.local().endOf("month").plus({ days: 7 }).toISODate()!,
  }));
  const [items, setItems] = useState<DisplayItem[]>([]);
  const [unscheduled, setUnscheduled] = useState<{ key: string; items: DisplayItem[]; partial: boolean; errors: SourceErrors } | null>(null);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [renaming, setRenaming] = useState<Page | null>(null);
  const live = useLiveData();
  const shownSignature = useRef("");
  // Menu actions and their undo run later, against whatever the block holds by then.
  const latest = useRef({ sources: config.sources, update });
  latest.current = { sources: config.sources, update };
  const databaseSources = config.sources.filter((s) => s.kind === "database");
  const hasSources = config.sources.length > 0;
  const [error, setError] = useState("");
  const [sourceErrors, setSourceErrors] = useState<SourceErrors>({});
  const [transferMessage, setTransferMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [version, setVersion] = useState(0);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hideCompleted, setHideCompleted] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerLimit, setDrawerLimit] = useState(100);
  useEffect(() => setDrawerLimit(100), [query, hidden]);
  const [blockMinutes, setBlockMinutes] = useState(60);
  const [scheduling, setScheduling] = useState(false);
  const schedulingRef = useRef(false);
  useCalendarTaskDrag();
  const timedView = config.view === "timeGridDay" || config.view === "timeGridWeek";
  const { today, day, setDay } = useCalendarDay(config.timezone);
  const calendarNow = useMemo(() => () => new Date(), [today, config.timezone]);
  const dayCellsRef = useRef<Map<HTMLElement, string>>(new Map());
  const dateCellsRef = useRef<Map<string, Set<HTMLElement>>>(new Map());
  const selectedDayRef = useRef(day);
  const applySelectedDom = useCallback((nextDay: string) => {
    const prev = selectedDayRef.current;
    if (prev !== nextDay) {
      dateCellsRef.current.get(prev)?.forEach((el) => el.removeAttribute("data-selected"));
      selectedDayRef.current = nextDay;
    }
    dateCellsRef.current.get(nextDay)?.forEach((el) => el.setAttribute("data-selected", ""));
  }, []);
  const selectDay = useCallback(
    (nextDay: string) => {
      applySelectedDom(nextDay);
      setDay(nextDay);
    },
    [applySelectedDom, setDay],
  );
  const mountDayCell = useCallback(({ el }: { el: HTMLElement }) => {
    const date = el.getAttribute("data-date");
    if (!date) return;
    dayCellsRef.current.set(el, date);
    let bucket = dateCellsRef.current.get(date);
    if (!bucket) {
      bucket = new Set();
      dateCellsRef.current.set(date, bucket);
    }
    bucket.add(el);
    if (date === selectedDayRef.current) el.setAttribute("data-selected", "");
    else el.removeAttribute("data-selected");
    const host = el.firstElementChild ?? el;
    if (host.querySelector(".calendar-day-add")) return;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "calendar-day-add";
    btn.dataset.addDate = date;
    btn.disabled = READ_ONLY;
    btn.setAttribute("aria-label", `Add event on ${date}`);
    btn.setAttribute("data-tooltip", "Add event");
    const stop = (e: Event) => e.stopPropagation();
    btn.addEventListener("pointerdown", stop);
    btn.addEventListener("mousedown", stop);
    const icon = document.createElement("i");
    icon.className = "app-icon";
    icon.dataset.icon = "plus";
    icon.dataset.glyph = iconCharacter("plus");
    icon.dataset.fallback = "+";
    icon.setAttribute("aria-hidden", "true");
    icon.style.cssText = "width:12px;height:12px;font-size:12px";
    btn.append(icon);
    host.append(btn);
  }, []);
  const unmountDayCell = useCallback(({ el }: { el: HTMLElement }) => {
    const date = dayCellsRef.current.get(el);
    dayCellsRef.current.delete(el);
    if (date) {
      const bucket = dateCellsRef.current.get(date);
      bucket?.delete(el);
      if (bucket && bucket.size === 0) dateCellsRef.current.delete(date);
    }
    el.querySelector(".calendar-day-add")?.remove();
  }, []);
  const [narrow, setNarrow] = useState(false);
  const displayView = config.view;
  const hasRoot = Boolean(snapshot || !loading);
  const [limit, setLimit] = useState(1000);
  const [truncated, setTruncated] = useState(false);
  const [full, setFull] = useState(false);
  const [agendaOpen, setAgendaOpen] = useState(false);
  const [databaseEdit, setDatabaseEdit] = useState<DisplayItem | null>(null);
  const [dateDraft, setDateDraft] = useState("");
  const [dateBusy, setDateBusy] = useState(false);
  const ref = useRef<CalendarRef>(null);
  const previousToday = useRef(today);
  useEffect(() => {
    const previous = previousToday.current;
    previousToday.current = today;
    if (previous !== today && day === today && previous >= range.from && previous < range.to && (today < range.from || today >= range.to)) {
      ref.current?.getApi().gotoDate(today);
    }
  }, [today, day, range.from, range.to]);
  const root = useRef<HTMLDivElement>(null);
  const fullRef = useRef<HTMLDialogElement>(null);
  const agendaRef = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const reload = useCallback(() => setVersion((n) => n + 1), []);
  useEffect(() => {
    window.addEventListener("calendar-changed", reload);
    return () => window.removeEventListener("calendar-changed", reload);
  }, [reload]);
  useEffect(() => {
    if (!root.current) return;
    const observer = new ResizeObserver(([e]) => {
      const width = e.contentRect.width;
      if (width > 0) setNarrow(width < 640);
    });
    observer.observe(root.current);
    return () => observer.disconnect();
  }, [hasRoot, hasSources]);
  useEffect(() => {
    if (fullRef.current) syncDialog(fullRef.current, full);
  }, [full]);
  useEffect(() => {
    if (agendaRef.current) syncDialog(agendaRef.current, agendaOpen);
  }, [agendaOpen]);
  const previousView = useRef(displayView);
  useEffect(() => {
    const api = ref.current?.getApi();
    if (!api) return;
    if (previousView.current === displayView) return;
    previousView.current = displayView;
    const next = currentCalendarDay(config.timezone);
    setDay(next);
    api.changeView(displayView, next);
  }, [displayView, config.timezone, setDay]);
  useEffect(() => {
    if (!workspaceId) return;
    let alive = true;
    setLoading(true);
    const load = async () => {
      const snap = await ipc.calendarSnapshot(
        workspaceId,
        range.from,
        range.to,
        config.sources
          .filter((s) => s.kind === "calendar")
          .map((s) => s.pageId),
      );
      if (!alive) return;
      const next: DisplayItem[] = [];
      let partial = snap.truncated;
      const failures: SourceErrors = {};
      for (const s of config.sources.filter((s) => s.kind === "calendar")) {
        const events = new Map(
          snap.events
            .filter((e) => e.data.calendarId === s.pageId)
            .map((e) => [e.pageId, e]),
        );
        for (const o of snap.occurrences) {
          const event = events.get(o.pageId);
          const color = event
            ? eventColor(
                { ...event.data, start: o.start, end: o.end, allDay: o.allDay },
                event.pageId,
                s.color,
                config.autoColor,
              )
            : undefined;
          if (event)
            next.push({
              source: s,
              native: event,
              occurrence: o,
              input: {
                id: `native:${o.id}`,
                title: event.title,
                start: o.start,
                end: o.end,
                allDay: o.allDay,
                color,
                textColor: color ? readableText(color) : "#ffffff",
                editable: !READ_ONLY,
                classNames: event.data.completed ? ["calendar-completed"] : [],
              },
            });
        }
        if (!snap.collections.some((p) => p.id === s.pageId))
          failures[sourceKey(s)] = "This calendar is missing or in the trash.";
      }
      const dated = config.sources.filter((s) => s.kind === "database");
      const results = await Promise.allSettled(
        dated.map((s) => queryDateRows(s, workspaceId, { from: range.from, to: range.to }, limit)),
      );
      results.forEach((result, at) => {
        const s = dated[at];
        if (result.status === "rejected") {
          failures[sourceKey(s)] = toAppError(result.reason).message;
          return;
        }
        partial ||= result.value.partial;
        for (const row of result.value.rows) {
          const value = row.values[s.propertyId!] as {
            start?: string;
            end?: string;
          } | null;
          if (!value?.start) continue;
          const allDay = value.start.length === 10;
          const zone = s.timezone ?? config.timezone;
          const start = allDay
            ? value.start
            : DateTime.fromISO(value.start, { zone }).toISO();
          const end = value.end
            ? allDay
              ? addDays(value.end.slice(0, 10), 1)
              : DateTime.fromISO(value.end, { zone }).toISO()
            : allDay
              ? addDays(value.start, 1)
              : DateTime.fromISO(value.start, { zone })
                  .plus({ hours: 1 })
                  .toISO();
          if (start && end)
            next.push({
              source: s,
              row,
              value,
              input: {
                id: `db:${row.id}:${s.propertyId}`,
                title: row.title,
                start,
                end,
                allDay,
                color: s.color,
                textColor: s.color ? readableText(s.color) : "#fff",
                editable: !READ_ONLY && s.writable !== false,
              },
            });
        }
      });
      if (!alive) return;
      setSourceErrors(failures);
      setError(snap.invalid ? `${snap.invalid} event schedules could not be read. Their pages are preserved.` : "");
      // Leave the grid alone when a refresh brought nothing new.
      const signature = JSON.stringify([snap, next, partial]);
      if (signature === shownSignature.current) return;
      shownSignature.current = signature;
      setSnapshot(snap);
      setItems([...new Map(next.map((i) => [i.input.id, i])).values()]);
      setTruncated(partial);
    };
    void load()
      .catch((e) => alive && setError(toAppError(e).message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [
    workspaceId,
    range.from,
    range.to,
    config.sources,
    config.timezone,
    config.autoColor,
    version,
    live,
    dataEpoch,
    limit,
  ]);
  // Records without a date are read only while their list is open, and a change of month does not reread them.
  const unscheduledKey = JSON.stringify([workspaceId, databaseSources, version, live, dataEpoch, limit]);
  const unscheduledOpen = timedView ? drawerOpen : recordsOpen;
  const unscheduledFresh = !databaseSources.length || unscheduled?.key === unscheduledKey;
  useEffect(() => {
    if (!workspaceId || !unscheduledOpen || unscheduledFresh) return;
    let alive = true;
    const sources = databaseSources;
    void Promise.allSettled(sources.map((s) => queryDateRows(s, workspaceId, null, limit))).then((results) => {
      if (!alive) return;
      const found: DisplayItem[] = [];
      const failures: SourceErrors = {};
      let partial = false;
      results.forEach((result, at) => {
        const s = sources[at];
        if (result.status === "rejected") {
          failures[sourceKey(s)] = toAppError(result.reason).message;
          return;
        }
        partial ||= result.value.partial;
        for (const row of result.value.rows)
          found.push({
            source: s,
            row,
            value: row.values[s.propertyId!],
            input: { id: `db:${row.id}:${s.propertyId}`, title: row.title },
          });
      });
      setUnscheduled({ key: unscheduledKey, items: found, partial, errors: failures });
    });
    return () => {
      alive = false;
    };
  }, [workspaceId, unscheduledOpen, unscheduledFresh, unscheduledKey, limit]);
  const undated = databaseSources.length ? (unscheduled?.items ?? []) : [];
  const visible = useMemo(
    () =>
      items.filter(
        (i) =>
          !hidden.has(sourceKey(i.source)) &&
          (!hideCompleted || !i.native?.data.completed) &&
          (!query.trim() ||
            `${i.input.title} ${i.native?.data.location ?? ""} ${i.source.label ?? ""}`
              .toLowerCase()
              .includes(query.trim().toLowerCase())),
      ),
    [items, hidden, hideCompleted, query],
  );
  const coversDay = useCallback(
    (i: DisplayItem, target: string) => {
      const start = i.input.allDay
        ? String(i.input.start).slice(0, 10)
        : DateTime.fromISO(String(i.input.start))
            .setZone(config.timezone)
            .toISODate()!;
      const end = i.input.allDay
        ? addDays(String(i.input.end).slice(0, 10), -1)
        : DateTime.fromISO(String(i.input.end))
            .setZone(config.timezone)
            .toISODate()!;
      return start <= target && end >= target;
    },
    [config.timezone],
  );
  const dayItems = useMemo(
    () => visible.filter((i) => coversDay(i, day)),
    [visible, coversDay, day],
  );
  const summary = useMemo(
    () =>
      daySummary(
        dayItems
          .filter((i) => i.native)
          .map((i) => ({
            start: String(i.input.start),
            end: String(i.input.end),
            allDay: i.input.allDay,
            busy: i.native!.data.busy,
            completed: i.native!.data.completed,
          })),
        day,
        config.timezone,
        config.workStart,
        config.workEnd,
      ),
    [dayItems, day, config.timezone, config.workStart, config.workEnd],
  );
  const events = useMemo(() => visible.map((i) => i.input), [visible]);
  const dayRows = useMemo(() => {
    const zone = config.timezone;
    const clock = (iso: unknown) =>
      DateTime.fromISO(String(iso))
        .setZone(zone)
        .toLocaleString(DateTime.TIME_SIMPLE);
    return [...dayItems]
      .sort(
        (a, b) =>
          Number(!!b.input.allDay) - Number(!!a.input.allDay) ||
          String(a.input.start).localeCompare(String(b.input.start)),
      )
      .map((item) => {
        const first = item.input.allDay
          ? String(item.input.start).slice(0, 10)
          : DateTime.fromISO(String(item.input.start)).setZone(zone).toISODate()!;
        const lastDay = item.input.allDay
          ? addDays(String(item.input.end).slice(0, 10), -1)
          : DateTime.fromISO(String(item.input.end)).setZone(zone).toISODate()!;
        const length =
          Math.round(
            DateTime.fromISO(lastDay).diff(DateTime.fromISO(first), "days").days,
          ) + 1;
        const index = Math.round(
          DateTime.fromISO(day).diff(DateTime.fromISO(first), "days").days,
        );
        const timed = !item.input.allDay;
        const counted = !!item.native && timed && item.native.data.busy;
        return {
          item,
          time: timed
            ? `${clock(item.input.start)} – ${clock(item.input.end)}`
            : "All day",
          note: length > 1 ? `Day ${index + 1} of ${length}` : "",
          overlapping:
            counted &&
            dayItems.some(
              (o) =>
                o !== item &&
                o.native?.data.busy &&
                !o.input.allDay &&
                overlaps(
                  { start: String(item.input.start), end: String(item.input.end) },
                  { start: String(o.input.start), end: String(o.input.end) },
                ),
            ),
        };
      });
  }, [dayItems, day, config.timezone]);
  const goToDay = (next: string) => {
    setDay(next);
    if (next < range.from || next >= range.to)
      ref.current?.getApi().gotoDate(next);
  };
  const scrollToNow = useCallback(
    (api = ref.current?.getApi()) => {
      if (!api) return;
      const now = DateTime.local().setZone(config.timezone);
      const target = now.hour > 0 ? now.minus({ hours: 1 }) : now.startOf("day");
      const timeStr = target.toFormat("HH:mm:ss");
      requestAnimationFrame(() => api.scrollToTime(timeStr));
    },
    [config.timezone],
  );
  const goToToday = useCallback(() => {
    const next = currentCalendarDay(config.timezone);
    setDay(next);
    const api = ref.current?.getApi();
    api?.gotoDate(next);
    if (timedView) scrollToNow(api);
  }, [config.timezone, setDay, timedView, scrollToNow]);
  const goToTodayRef = useRef(goToToday);
  goToTodayRef.current = goToToday;
  const headerToolbar = useMemo(
    () => ({ start: "title", center: "", end: "prev,next jumpToday" }),
    [],
  );
  const businessHours = useMemo(
    () => ({
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      startTime: config.workStart,
      endTime: config.workEnd,
    }),
    [config.workStart, config.workEnd],
  );
  const calendarButtons = useMemo(
    () => ({
      prev: { iconContent: () => <Icon name="chevronLeft" size={20} /> },
      next: { iconContent: () => <Icon name="chevron" size={20} /> },
      prevYear: { iconContent: () => <Icon name="chevronDoubleLeft" size={20} /> },
      nextYear: { iconContent: () => <Icon name="chevronDoubleRight" size={20} /> },
      jumpToday: {
        text: timedView ? "Now" : "Today",
        click: () => goToTodayRef.current(),
      },
    }),
    [timedView],
  );
  useEffect(() => {
    if (!timedView) return;
    const id = requestAnimationFrame(() => scrollToNow());
    return () => cancelAnimationFrame(id);
  }, [displayView, timedView, scrollToNow]);
  useEffect(() => {
    applySelectedDom(day);
  }, [day, applySelectedDom]);
  const add = (start = day, end?: string, allDay = true) => {
    const calendarId =
      config.sources.find(
        (s) => s.kind === "calendar" && !hidden.has(sourceKey(s)),
      )?.pageId ??
      config.sources.find((s) => s.kind === "calendar")?.pageId ??
      snapshot?.collections[0]?.id;
    useCalendarComposer.getState().show({
      calendarId,
      start,
      end,
      allDay,
      parentPageId: hostPageId(),
      onSaved: (savedCalendarId, savedCalendarTitle) => {
        if (
          READ_ONLY ||
          config.sources.some(
            (s) => s.kind === "calendar" && s.pageId === savedCalendarId,
          )
        )
          return;
        update({
          sources: [
            ...config.sources,
            {
              kind: "calendar",
              pageId: savedCalendarId,
              label: savedCalendarTitle,
              color: COLORS[config.sources.length % COLORS.length],
            },
          ],
        });
      },
    });
  };
  const connect = (source: CalendarSource) => {
    const { sources, update } = latest.current;
    if (sources.length >= 32) {
      setError("This calendar supports up to 32 sources. Remove one before adding another.");
      return;
    }
    if (sources.some((x) => sourceKey(x) === sourceKey(source))) return;
    update({ sources: [...sources, { ...source, color: source.color ?? COLORS[sources.length % COLORS.length] }] });
  };
  const collections = snapshot?.collections ?? [];
  const managed = config.sources.filter((s) => s.kind === "calendar" && collections.some((p) => p.id === s.pageId));
  const openMenu = (x: number, y: number) =>
    void calendarMenu({
      calendars: managed,
      editable,
      host: hostPageId(),
      rename: setRenaming,
      drop: (source) => {
        const { sources, update } = latest.current;
        update({ sources: sources.filter((s) => sourceKey(s) !== sourceKey(source)) });
      },
      restore: connect,
    })
      .then((items) => setMenu({ x, y, items: READ_ONLY ? items : [{ label: "Add to dashboard…", onSelect: () => useAddToDashboard.getState().open({ make: () => calendarWidget(managed.length === 1 ? managed[0].pageId : null), label: managed.length === 1 ? (managed[0].label ?? "This calendar") : "A list of what is coming up in your calendars" }) }, ...items] }))
      .catch((e) => setError(toAppError(e).message));
  const move = async (info: EventDropInfo | EventResizeDoneInfo) => {
    const item = items.find((i) => i.input.id === info.event.id);
    if (!item || READ_ONLY) {
      info.revert();
      return;
    }
    const start = info.event.startStr,
      end = info.event.endStr;
    if (!start || !end) {
      info.revert();
      return;
    }
    try {
      if (item.native) {
        const original = item.native;
        const a = wallTime(start, original.data.timezone, info.event.allDay);
        const b = wallTime(end, original.data.timezone, info.event.allDay);
        const data = patchOccurrence(
          { ...original.data, allDay: info.event.allDay },
          item.occurrence!.originalDate,
          a,
          b,
        );
        const saved = await ipc.calendarSave({
          workspaceId: workspaceId!,
          pageId: original.pageId,
          revision: original.revision,
          title: original.title,
          data,
        });
        useWorkspace
          .getState()
          .notify(
            original.data.recurrence
              ? "This occurrence rescheduled"
              : "Event rescheduled",
            async () => {
              await ipc.calendarSave({
                workspaceId: workspaceId!,
                pageId: saved.pageId,
                revision: saved.revision,
                title: original.title,
                data: original.data,
              });
              calendarChanged();
            },
          );
      } else if (item.row && item.source.propertyId) {
        const old = item.value;
        const allDay = info.event.allDay;
        const value = {
          start: wallTime(
            start,
            item.source.timezone ?? config.timezone,
            allDay,
          ),
          end: allDay
            ? addDays(end.slice(0, 10), -1)
            : wallTime(end, item.source.timezone ?? config.timezone, false),
        };
        await ipc.recordSetValue(item.row.id, item.source.propertyId, value);
        useWorkspace
          .getState()
          .notify(
            `Updated ${item.source.label || "database date"}`,
            async () => {
              await ipc.recordSetValue(
                item.row!.id,
                item.source.propertyId!,
                old,
              );
              calendarChanged();
            },
          );
      }
      calendarChanged();
    } catch (e) {
      info.revert();
      setError(toAppError(e).message);
    }
  };
  const dropTask = async (info: DropInfo) => {
    const task = readCalendarTask(info.draggedEl);
    if (!task || schedulingRef.current || READ_ONLY || !timedView) return;
    schedulingRef.current = true; setScheduling(true); setError("");
    try { await scheduleTask(task, info.dateStr, info.allDay, config.timezone, blockMinutes, config.sources); }
    catch (e) { setError(toAppError(e).message); }
    finally { schedulingRef.current = false; setScheduling(false); }
  };
  const errors: SourceErrors = { ...(unscheduledFresh ? unscheduled?.errors : undefined), ...sourceErrors };
  const drawerItems = undated.filter((i) => !hidden.has(sourceKey(i.source)) && (!query.trim() || `${i.row!.title} ${i.source.label ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())));
  if (!snapshot && loading) {
    return <CalendarSkeleton height={config.height} />;
  }
  if (!hasSources) {
    return (
      <div className="calendar-block" ref={root}>
        {editable && !READ_ONLY ? (
          <CalendarPicker collections={collections} timezone={config.timezone} hostPageId={hostPageId} add={connect} />
        ) : (
          <p className="dbv-none">No calendar chosen.</p>
        )}
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="calendar-block" ref={root}>
      <header className="calendar-block-head">
        <strong>
          <Icon name="calendar" size={16} />
          {config.sources.filter((s) => s.kind === "database").length > 1 ? "Master Calendar" : "Calendar"}
        </strong>
        <select
          aria-label="Calendar view"
          value={displayView}
          disabled={READ_ONLY}
          onChange={(e) => {
            const nextView = e.target.value as CalendarView;
            const nextDay = currentCalendarDay(config.timezone);
            previousView.current = nextView;
            setDay(nextDay);
            const api = ref.current?.getApi();
            api?.changeView(nextView, nextDay);
            update({ view: nextView });
            if (nextView === "timeGridDay" || nextView === "timeGridWeek") {
              requestAnimationFrame(() => scrollToNow(api));
            }
          }}
        >
          {Object.entries(CALENDAR_VIEWS).map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
        <span />
        {timedView && <button type="button" className="btn" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(!drawerOpen)}>Unscheduled Tasks{unscheduledFresh && ` (${drawerItems.length})`}</button>}
        <button
          type="button"
          className="btn"
          aria-expanded={sourceOpen}
          onClick={() => setSourceOpen(!sourceOpen)}
        >
          Sources
        </button>
        {!READ_ONLY && (
          <button type="button" className="btn primary" onClick={() => add()}>
            New event
          </button>
        )}
        {!expanded && (
          <button
            type="button"
            className="icon-btn"
            aria-label="Expand calendar"
            title="Expand calendar"
            onClick={() => setFull(true)}
          >
            <Icon name="open" />
          </button>
        )}
        {managed.length > 0 && (
          <button
            type="button"
            className="icon-btn"
            aria-haspopup="menu"
            aria-label="Calendar options"
            title="Options"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openMenu(r.left, r.bottom + 2);
            }}
          >
            <Icon name="more" />
          </button>
        )}
      </header>
      {sourceOpen && (
        <Sources
          config={config}
          collections={collections}
          update={update}
          onError={setError}
          add={connect}
          hostPageId={hostPageId}
          errors={errors}
          retry={reload}
        />
      )}
      <div className="calendar-filter-bar">
        <input
          aria-label="Search calendar"
          placeholder="Find an event…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="check-row">
          <input
            type="checkbox"
            checked={hideCompleted}
            onChange={(e) => setHideCompleted(e.target.checked)}
          />
          Hide completed
        </label>
        {config.sources.length > 1 && (
          <div className="calendar-source-switches">
            {config.sources.map((s) => (
              <button
                key={sourceKey(s)}
                type="button"
                className="btn ghost"
                aria-pressed={!hidden.has(sourceKey(s))}
                onClick={() =>
                  setHidden((h) => {
                    const next = new Set(h);
                    if (next.has(sourceKey(s))) next.delete(sourceKey(s));
                    else next.add(sourceKey(s));
                    return next;
                  })
                }
              >
                <i
                  aria-hidden="true"
                  className="calendar-legend-dot"
                  style={{ background: s.color }}
                />
                {sourceLabel(s, collections)}
              </button>
            ))}
          </div>
        )}
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}{" "}
          <button type="button" className="link" onClick={reload}>
            Try again
          </button>
        </p>
      )}
      {!sourceOpen &&
        config.sources
          .filter((s) => errors[sourceKey(s)])
          .map((s) => (
            <SourceError key={sourceKey(s)} name={sourceLabel(s, collections)} message={errors[sourceKey(s)]} retry={reload} />
          ))}
      {truncated && (
        <p className="set-hint" role="status">
          This view is showing a limited set of items. Narrow the sources or
          date range.
          {limit < 10000 && (
            <button
              type="button"
              className="link"
              onClick={() => setLimit((n) => Math.min(10000, n + 1000))}
            >
              {" "}
              Load more database records
            </button>
          )}
        </p>
      )}
      <div className={`calendar-planner${drawerOpen && timedView ? " with-drawer" : ""}`}>
      <div
        className="calendar-surface"
        data-view={displayView}
        aria-busy={loading}
        onClick={(e) => {
          if (!(e.target instanceof Element)) return;
          const addBtn = e.target.closest<HTMLButtonElement>(".calendar-day-add");
          if (addBtn) {
            const addDate = addBtn.dataset.addDate;
            if (addDate && !READ_ONLY) {
              e.preventDefault();
              e.stopPropagation();
              setDay(addDate);
              add(addDate);
            }
            return;
          }
          if (e.target.closest("[data-cal-event], button, a")) return;
          const date = e.target
            .closest<HTMLElement>('[role="cell"][data-date]')
            ?.getAttribute("data-date");
          if (date) selectDay(date.slice(0, 10));
        }}
        onDoubleClick={(e) => {
          if (
            !(e.target instanceof Element) ||
            e.target.closest("[data-cal-event], button, a")
          )
            return;
          const date = e.target
            .closest<HTMLElement>('[role="cell"][data-date]')
            ?.getAttribute("data-date")
            ?.slice(0, 10);
          if (date && visible.some((i) => coversDay(i, date))) {
            setDay(date);
            setAgendaOpen(true);
          }
        }}
        onPointerOver={(e) => linkEvent(e.currentTarget, e.target, true)}
        onPointerOut={(e) => {
          if (!sameEvent(e.target, e.relatedTarget))
            linkEvent(e.currentTarget, e.target, false);
        }}
        onFocus={(e) => linkEvent(e.currentTarget, e.target, true)}
        onBlur={(e) => linkEvent(e.currentTarget, e.target, false)}
      >
        <FullCalendar
          ref={ref}
          plugins={PLUGINS}
          initialView={displayView}
          initialDate={initialDate}
          height={expanded && !narrow ? "100%" : timedView ? config.height : narrow ? "auto" : config.height}
          headerToolbar={headerToolbar}
          buttons={calendarButtons}
          popoverCloseContent={() => <Icon name="close" size={20} />}
          now={calendarNow}
          timeZone={config.timezone}
          firstDay={config.weekStart}
          weekends={config.weekends}
          weekNumbers={config.weekNumbers}
          events={events}
          editable={!READ_ONLY}
          selectable={!READ_ONLY}
          droppable={!READ_ONLY && timedView && !scheduling}
          dropAccept={(el: HTMLElement) => !!readCalendarTask(el) && readCalendarTask(el)?.workspaceId === workspaceId}
          drop={(info) => void dropTask(info)}
          slotDuration="00:15:00"
          snapDuration="00:15:00"
          scrollTime={config.workStart}
          selectMinDistance={5}
          nowIndicator
          dayMaxEvents={displayView === "multiMonthYear" ? 0 : true}
          moreLinkClass="calendar-more-link"
          moreLinkContent={(arg) =>
            displayView === "multiMonthYear" ? arg.numericText : arg.text
          }
          multiMonthMaxColumns={expanded ? 3 : narrow ? 1 : 2}
          businessHours={businessHours}
          select={(info) => add(info.startStr, info.endStr, info.allDay)}
          dateClick={(info) => selectDay(info.dateStr.slice(0, 10))}
          eventDidMount={({ el, event, timeText }) => {
            el.dataset.calEvent = event.id;
            const tooltip = timeText ? `${timeText} · ${event.title}` : event.title;
            watchLabel(el, tooltip);
          }}
          eventWillUnmount={({ el }) => unwatchLabel(el)}
          dayCellDidMount={mountDayCell}
          dayCellWillUnmount={unmountDayCell}
          datesSet={(info) =>
            setRange((r) => {
              const from = info.startStr.slice(0, 10),
                to = info.endStr.slice(0, 10);
              return r.from === from && r.to === to ? r : { from, to };
            })
          }
          eventClick={(info) => {
            const item = items.find((i) => i.input.id === info.event.id);
            if (item?.native && !READ_ONLY)
              useCalendarComposer
                .getState()
                .show({ event: item.native, occurrence: item.occurrence });
            else if (item?.row) {
              setDatabaseEdit(item);
              setDateDraft(
                String((item.value as { start?: string })?.start ?? "").slice(
                  0,
                  10,
                ),
              );
            } else if (item?.native)
              void useWorkspace.getState().openPage(item.native.pageId);
          }}
          eventDrop={(info) => void move(info)}
          eventResize={(info) => void move(info)}
        />
      </div>
      {drawerOpen && timedView && <aside className="calendar-task-drawer" aria-label="Unscheduled Tasks" aria-busy={scheduling || !unscheduledFresh}>
        <header><h3>Unscheduled Tasks</h3><button type="button" className="icon-btn" aria-label="Close Unscheduled Tasks" onClick={() => setDrawerOpen(false)}><Icon name="close" size={14} /></button></header>
        <p className="set-hint">Drag a task onto a time slot to set its date in the source table.</p>
        <label>Time block length<select value={blockMinutes} onChange={(e) => setBlockMinutes(Number(e.target.value))}>
          {[15, 30, 45, 60, 90, 120].map((n) => <option key={n} value={n}>{n} minutes</option>)}
        </select></label>
        {scheduling && <p role="status">Scheduling task…</p>}
        {!drawerItems.length && <p className="set-hint">{unscheduledFresh ? "No unscheduled tasks in the visible sources." : "Loading tasks…"}</p>}
        {unscheduled?.partial && <p className="set-hint">Only the first tasks of a long list are shown.</p>}
        {!config.sources.some((s) => s.kind === "database") && <button type="button" className="btn" onClick={() => setSourceOpen(true)}>Connect a project table</button>}
        <ul>{drawerItems.slice(0, drawerLimit).map((i) => <li key={i.input.id}>
          <button type="button" className="calendar-task" disabled={READ_ONLY || scheduling || i.source.writable === false}
            data-calendar-task={!READ_ONLY && !scheduling && i.source.writable !== false ? JSON.stringify({ pageId: i.row!.pageId, title: i.row!.title, workspaceId, recordId: i.row!.id, propertyId: i.source.propertyId }) : undefined}
            title="Drag to a time slot, or click to choose a date"
            onClick={() => { setDatabaseEdit(i); setDateDraft(day); }}>
            <span>{i.row!.title || "Untitled"}</span><small><i className="calendar-legend-dot" style={{ background: i.source.color }} />{i.source.label || "Source table"}</small>
          </button>
        </li>)}</ul>
        {drawerItems.length > drawerLimit && <button type="button" className="btn" onClick={() => setDrawerLimit((n) => n + 100)}>Show more tasks ({drawerItems.length - drawerLimit})</button>}
      </aside>}
      </div>
      <section className="calendar-day" aria-label="Selected day">
        <header className="calendar-day-head">
          <button
            type="button"
            className="icon-btn"
            aria-label="Previous day"
            onClick={() => goToDay(addDays(day, -1))}
          >
            <Icon name="back" />
          </button>
          <div className="calendar-day-title-block">
            <h3>
              {DateTime.fromISO(day).toLocaleString({
                weekday: "long",
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </h3>
            <span>
              {dayItems.length === 0
                ? "Nothing scheduled"
                : `${dayItems.length} ${dayItems.length === 1 ? "item" : "items"}`}
              {summary.plannedMinutes > 0 &&
                ` · ${(summary.plannedMinutes / 60).toFixed(1)} h planned`}
              {summary.conflicts > 0 &&
                ` · ${summary.conflicts} overlapping ${summary.conflicts === 1 ? "pair" : "pairs"}`}
            </span>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Next day"
            onClick={() => goToDay(addDays(day, 1))}
          >
            <Icon name="forward" />
          </button>
          <span className="calendar-day-spacer" />
          {day !== today && (
            <button
              type="button"
              className="btn ghost"
              onClick={goToToday}
            >
              Today
            </button>
          )}
          {!READ_ONLY && (
            <button type="button" className="btn" onClick={() => add(day)}>
              <Icon name="plus" size={14} />
              Add event
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label="Open daily note"
            data-tooltip="Open daily note"
            disabled={READ_ONLY}
            onClick={() => void openDailyNote(DateTime.fromISO(day).toJSDate())}
          >
            <Icon name="page" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Export calendar"
            title="Export calendar (.ics)"
            onClick={async () => {
              try {
                // ical.js loads only when a calendar is exported or imported.
                const { exportCalendar } = await import("./transfer");
                const content = exportCalendar(
                  snapshot?.events.filter((e) =>
                    config.sources.some(
                      (s) =>
                        s.kind === "calendar" && s.pageId === e.data.calendarId,
                    ),
                  ) ?? [],
                );
                const url = URL.createObjectURL(
                  new Blob([content], { type: "text/calendar" }),
                );
                const a = document.createElement("a");
                a.href = url;
                a.download = "suivelle-calendar.ics";
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              } catch (error) {
                setTransferMessage(toAppError(error).message);
              }
            }}
            disabled={truncated || !snapshot?.events.length}
          >
            <Icon name="upload" />
          </button>
          {!READ_ONLY && (
            <button
              type="button"
              className="icon-btn"
              aria-label="Import calendar"
              title="Import calendar (.ics)"
              onClick={() => fileRef.current?.click()}
            >
              <Icon name="download" />
            </button>
          )}
          <input
            ref={fileRef}
            type="file"
            accept=".ics,text/calendar"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f || !workspaceId) return;
              const calendarId = config.sources.find(
                (s) => s.kind === "calendar",
              )?.pageId;
              if (!calendarId) {
                setError("Connect a calendar before importing events.");
                return;
              }
              try {
                const { importCalendar } = await import("./transfer");
                const imported = importCalendar(await f.text(), calendarId);
                setTransferMessage(imported.warnings.join(" "));
                if (
                  imported.events.length &&
                  !window.confirm(
                    `Import ${imported.events.length} events into this calendar?`,
                  )
                )
                  return;
                await ipc.calendarImport(workspaceId, imported.events);
                calendarChanged();
                await useWorkspace.getState().reloadTree();
              } catch (error) {
                setError(toAppError(error).message);
              }
            }}
          />
        </header>
        {transferMessage && (
          <p className="field-hint" role="status">
            {transferMessage}
          </p>
        )}
        {dayRows.length > 0 && (
          <ul className="calendar-day-list">
            {dayRows.map(({ item, time, note, overlapping }) => (
              <li key={item.input.id}>
                <button
                  type="button"
                  className="calendar-day-row"
                  data-completed={item.native?.data.completed || undefined}
                  onClick={() => {
                    if (item.native && !READ_ONLY)
                      useCalendarComposer
                        .getState()
                        .show({ event: item.native, occurrence: item.occurrence });
                    else
                      void useWorkspace
                        .getState()
                        .openPage(item.native?.pageId ?? item.row!.pageId);
                  }}
                >
                  <span className="calendar-day-time">{time}</span>
                  <i
                    aria-hidden="true"
                    className="calendar-legend-dot"
                    style={{
                      background: String(
                        item.input.color ?? item.source.color ?? "",
                      ),
                    }}
                  />
                  <span className="calendar-day-name">
                    {item.input.title || "Untitled"}
                  </span>
                  <span className="calendar-day-note">
                    {[note, overlapping && "Overlaps", item.native?.data.location]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      {databaseEdit && (
        <section
          className="calendar-record-editor"
          aria-label="Database date editor"
        >
          <strong>{databaseEdit.input.title}</strong>
          <p className="set-hint">
            Changing this date updates {databaseEdit.source.label}. A linked
            work session keeps the deadline separate.
          </p>
          <label>
            Date
            <input
              type="date"
              value={dateDraft}
              disabled={READ_ONLY || dateBusy}
              onChange={(e) => setDateDraft(e.target.value)}
            />
          </label>
          <div className="calendar-form-actions">
            <button
              type="button"
              className="btn"
              onClick={() =>
                void useWorkspace.getState().openPage(databaseEdit.row!.pageId)
              }
            >
              Open record
            </button>
            <button
              type="button"
              className="btn"
              disabled={READ_ONLY}
              onClick={() =>
                useCalendarComposer.getState().show({
                  calendarId: config.sources.find((s) => s.kind === "calendar")
                    ?.pageId,
                  link: {
                    pageId: databaseEdit.row!.pageId,
                    blockId: null,
                    label: databaseEdit.row!.title,
                  },
                  start: day,
                })
              }
            >
              Plan a work session
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => setDatabaseEdit(null)}
            >
              Close
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={READ_ONLY || dateBusy || !dateDraft}
              onClick={async () => {
                setDateBusy(true);
                try {
                  const current = databaseEdit.value as {
                    start?: string;
                    end?: string;
                  };
                  const oldDate = current.start?.slice(0, 10);
                  const delta = oldDate
                    ? DateTime.fromISO(dateDraft).diff(
                        DateTime.fromISO(oldDate),
                        "days",
                      ).days
                    : 0;
                  const value = {
                    ...current,
                    start: dateDraft + (current.start?.slice(10) ?? ""),
                    ...(current.end
                      ? {
                          end: DateTime.fromISO(current.end)
                            .plus({ days: delta })
                            .toFormat(
                              current.end.length === 10
                                ? "yyyy-MM-dd"
                                : "yyyy-MM-dd'T'HH:mm",
                            ),
                        }
                      : {}),
                  };
                  await ipc.recordSetValue(
                    databaseEdit.row!.id,
                    databaseEdit.source.propertyId!,
                    value,
                  );
                  setDatabaseEdit(null);
                  calendarChanged();
                } catch (e) {
                  setError(toAppError(e).message);
                } finally {
                  setDateBusy(false);
                }
              }}
            >
              Save date
            </button>
          </div>
        </section>
      )}
      {!timedView && databaseSources.length > 0 && (
        <details className="calendar-unscheduled" onToggle={(e) => setRecordsOpen(e.currentTarget.open)}>
          <summary>Unscheduled database records{unscheduledFresh && ` (${undated.length})`}</summary>
          {!undated.length && <p className="set-hint">{unscheduledFresh ? "Every record has a date." : "Loading records…"}</p>}
          <ul>
            {undated.slice(0, 100).map((i) => (
              <li key={i.input.id}>
                <button
                  type="button"
                  className="link"
                  onClick={() =>
                    void useWorkspace.getState().openPage(i.row!.pageId)
                  }
                >
                  {i.input.title || "Untitled"}
                </button>
                <span>{i.source.label}</span>
                <button
                  type="button"
                  className="btn"
                  disabled={READ_ONLY}
                  onClick={() => {
                    setDatabaseEdit(i);
                    setDateDraft(day);
                  }}
                >
                  Schedule…
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {!expanded && (
        <dialog
          ref={agendaRef}
          className="palette calendar-agenda-dialog"
          closedby="any"
          aria-label="Day agenda"
          onClick={(e) => {
            if ("closedBy" in HTMLDialogElement.prototype || e.target !== e.currentTarget) return;
            const r = e.currentTarget.getBoundingClientRect();
            if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
              setAgendaOpen(false);
          }}
          onCancel={(e) => {
            e.preventDefault();
            setAgendaOpen(false);
          }}
          onClose={() => setAgendaOpen(false)}
        >
          <header className="calendar-agenda-head">
            <div className="calendar-agenda-title">
              <Icon name="calendar" size={18} />
              <div>
                <h2>
                  {DateTime.fromISO(day).toLocaleString({
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                    year: "numeric",
                  })}
                </h2>
                <span className="calendar-agenda-sub">
                  {dayRows.length === 1 ? "1 event" : `${dayRows.length} events`}
                  {summary.busyMinutes > 0
                    ? ` · ${(summary.busyMinutes / 60).toFixed(1)} h planned`
                    : ""}
                </span>
              </div>
            </div>
            <div className="calendar-agenda-nav">
              <button
                type="button"
                className="icon-btn"
                aria-label="Previous day"
                data-tooltip="Previous day"
                onClick={() => goToDay(addDays(day, -1))}
              >
                <Icon name="back" size={15} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="Next day"
                data-tooltip="Next day"
                onClick={() => goToDay(addDays(day, 1))}
              >
                <Icon name="forward" size={15} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close day agenda"
                data-tooltip="Close (Esc)"
                onClick={() => setAgendaOpen(false)}
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          </header>
          <div className="calendar-agenda-body">
            {dayRows.length === 0 ? (
              <p className="calendar-agenda-empty">No events scheduled for this day.</p>
            ) : (
              <ul className="calendar-agenda-list">
                {dayRows.map(({ item, time, note, overlapping }) => (
                  <li key={item.input.id}>
                    <button
                      type="button"
                      className="calendar-agenda-item"
                      data-completed={item.native?.data.completed || undefined}
                      onClick={() => {
                        setAgendaOpen(false);
                        if (item.native && !READ_ONLY)
                          useCalendarComposer
                            .getState()
                            .show({ event: item.native, occurrence: item.occurrence });
                        else
                          void useWorkspace
                            .getState()
                            .openPage(item.native?.pageId ?? item.row!.pageId);
                      }}
                    >
                      <i
                        aria-hidden="true"
                        className="calendar-legend-dot"
                        style={{
                          background: String(
                            item.input.color ?? item.source.color ?? "",
                          ),
                        }}
                      />
                      <div className="calendar-agenda-content">
                        <div className="calendar-agenda-row-top">
                          <span className="calendar-agenda-name">
                            {item.input.title || "Untitled"}
                          </span>
                          <span className="calendar-agenda-time">{time}</span>
                        </div>
                        {(note || overlapping || item.native?.data.location || item.native?.notes) && (
                          <div className="calendar-agenda-meta">
                            {item.native?.data.location && (
                              <span className="calendar-agenda-location">
                                <Icon name="minimap" size={12} />
                                {item.native.data.location}
                              </span>
                            )}
                            {note && <span className="calendar-agenda-chip">{note}</span>}
                            {overlapping && (
                              <span className="calendar-agenda-chip is-warn">Overlaps</span>
                            )}
                            {item.native?.notes && (
                              <p className="calendar-agenda-notes">{item.native.notes}</p>
                            )}
                          </div>
                        )}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <footer className="calendar-agenda-foot">
            {!READ_ONLY && (
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  setAgendaOpen(false);
                  add(day, undefined, true);
                }}
              >
                <Icon name="plus" size={15} />
                <span>Add event</span>
              </button>
            )}
            <button
              type="button"
              className="btn ghost"
              onClick={() => setAgendaOpen(false)}
            >
              Close
            </button>
          </footer>
        </dialog>
      )}
      {!expanded && (
        <dialog
          ref={fullRef}
          className="palette calendar-expanded"
          aria-label="Expanded calendar"
          onClose={() => setFull(false)}
          onCancel={() => setFull(false)}
        >
          <header className="calendar-expanded-head">
            <h2>Calendar</h2>
            <button
              type="button"
              className="icon-btn"
              aria-label="Close expanded calendar"
              onClick={() => setFull(false)}
            >
              <Icon name="close" />
            </button>
          </header>
          {full && (
            <CalendarBlock
              raw={raw}
              update={update}
              editable={editable}
              hostPageId={hostPageId}
              initialDate={ref.current?.getApi().getDate().toISOString()}
              expanded
            />
          )}
        </dialog>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      <PromptDialog
        open={!!renaming}
        title="Rename calendar"
        initialValue={renaming?.title ?? ""}
        onCancel={() => setRenaming(null)}
        onSubmit={(value) => {
          const id = renaming!.id;
          setRenaming(null);
          void ipc
            .pageUpdate({ id, title: value })
            .then(async () => {
              await useWorkspace.getState().reloadTree();
              calendarChanged();
            })
            .catch((e) => setError(toAppError(e).message));
        }}
      />
    </div>
  );
}

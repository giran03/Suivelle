import { useEffect, useRef, useState } from "react";
import { DateTime } from "luxon";
import { ipc, toAppError } from "../../lib/ipc";
import { syncDialog } from "../../lib/dialog";
import { Icon, type IconName } from "../../components/Icon";
import { DateField } from "../../components/DateField";
import { TimezoneField } from "../../components/TimezoneField";
import { ColorPicker } from "../../components/ColorPicker";
import { rememberColor } from "../../lib/color";
import { copyText } from "../../components/editingMenu";
import { listPageTemplates } from "../templates/pageTemplates";
import { useWorkspace } from "../../stores/workspace";
import type { Page, SearchHit } from "../../types";
import {
  calendarChanged,
  useCalendarComposer,
  type CalendarRequest,
} from "./store";
import {
  autoColor,
  durationLabel,
  HEX_COLOR,
  newSchedule,
  parseQuickAdd,
  patchOccurrence,
  readableText,
  scheduleProblem,
  spanDays,
  wallTime,
  type CalendarSchedule,
} from "./model";
import "./calendar.css";

const TIME_SLOTS = Array.from({ length: 48 }, (_, i) => {
  const h = Math.floor(i / 2);
  const m = (i % 2) * 30;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
});

function formatTimeLabel(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function timeOptionsFor(current: string): string[] {
  if (!current || TIME_SLOTS.includes(current)) return TIME_SLOTS;
  return [...TIME_SLOTS, current].sort();
}

function defaultTimedSlot(day: string, durationMins = 60, now = DateTime.local()): { start: string; end: string } {
  const isToday = day === now.toISODate();
  if (!isToday) {
    const start = DateTime.fromISO(`${day}T09:00`);
    const end = start.plus({ minutes: durationMins });
    return {
      start: start.toFormat("HH:mm"),
      end: end.toISODate()! > day ? "23:59" : end.toFormat("HH:mm"),
    };
  }
  const nextHour = now.hour + 1;
  if (nextHour >= 24) {
    return { start: "23:00", end: "23:59" };
  }
  const start = DateTime.fromISO(`${day}T${String(nextHour).padStart(2, "0")}:00`);
  const end = start.plus({ minutes: durationMins });
  return {
    start: start.toFormat("HH:mm"),
    end: end.toISODate()! > day ? "23:59" : end.toFormat("HH:mm"),
  };
}

function Body({ request }: { request: CalendarRequest }) {
  const [collections, setCollections] = useState<Page[]>([]);
  const [title, setTitle] = useState(
    request.event?.title ?? request.draft?.title ?? request.link?.label ?? "",
  );
  const [data, setData] = useState<CalendarSchedule>(() => {
    const d = request.event
      ? structuredClone(request.event.data)
      : request.draft
        ? structuredClone(request.draft.data)
        : newSchedule(
          request.calendarId ?? "",
          request.start,
          request.end,
          request.allDay ?? true,
        );
    if (!request.event && !request.draft && request.allDay === false && (!request.start || !request.start.includes("T"))) {
      const day = d.start.slice(0, 10);
      const slot = defaultTimedSlot(day);
      d.start = `${day}T${slot.start}`;
      d.end = `${day}T${slot.end}`;
    }
    if (request.link) {
      d.links = [request.link];
      d.followSourceTitle = true;
    }
    if (request.occurrence) {
      d.start = wallTime(request.occurrence.start, d.timezone, d.allDay);
      d.end = wallTime(request.occurrence.end, d.timezone, d.allDay);
    }
    return d;
  });
  const [scope, setScope] = useState<"one" | "future" | "all">(
    request.event?.data.recurrence && request.occurrence ? "one" : "all",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [newName, setNewName] = useState("");
  const [templates, setTemplates] = useState<Page[]>([]);
  const [templateId, setTemplateId] = useState("");
  const [picking, setPicking] = useState(false);
  const [quick, setQuick] = useState("");
  const [creatingCalendar, setCreatingCalendar] = useState(false);
  const [activeTemplate, setActiveTemplate] = useState("");
  const startDay = data.start.slice(0, 10);
  const endDay = data.allDay
    ? (DateTime.fromISO(data.end).minus({ days: 1 }).toISODate() ?? startDay)
    : data.end.slice(0, 10);
  const startTime = data.allDay ? "09:00" : (data.start.split("T")[1]?.slice(0, 5) || "09:00");
  const endTime = data.allDay ? "10:00" : (data.end.split("T")[1]?.slice(0, 5) || "10:00");
  const [showMultiDay, setShowMultiDay] = useState(() => endDay > startDay);
  const isMultiDay = showMultiDay || endDay > startDay;
  const setStartDay = (day: string) => {
    if (!day) return;
    if (data.allDay) {
      const nextEndDay = !isMultiDay || day > endDay ? day : endDay;
      set({
        start: day,
        end: DateTime.fromISO(nextEndDay).plus({ days: 1 }).toISODate()!,
      });
    } else {
      const nextStart = `${day}T${startTime}`;
      if (!isMultiDay) {
        set({ start: nextStart, end: `${day}T${endTime}` });
      } else {
        const nextEndDay = day > endDay ? day : endDay;
        set({ start: nextStart, end: `${nextEndDay}T${endTime}` });
      }
    }
  };
  const setEndDay = (day: string) => {
    if (!day) return;
    if (data.allDay) {
      const nextStartDay = day < startDay ? day : startDay;
      set({
        start: nextStartDay,
        end: DateTime.fromISO(day).plus({ days: 1 }).toISODate()!,
      });
    } else {
      const nextStartDay = day < startDay ? day : startDay;
      set({
        start: `${nextStartDay}T${startTime}`,
        end: `${day}T${endTime}`,
      });
    }
  };
  const setStartTime = (time: string) => {
    if (!time) return;
    const prevStart = DateTime.fromISO(`${startDay}T${startTime}`);
    const prevEnd = DateTime.fromISO(`${endDay}T${endTime}`);
    const rawMins = prevEnd.diff(prevStart, "minutes").minutes;
    const durationMins = rawMins > 0 && rawMins <= 24 * 60 * 7 ? rawMins : 60;
    const nextStart = DateTime.fromISO(`${startDay}T${time}`);
    const nextEnd = nextStart.plus({ minutes: durationMins });
    if (nextEnd.toISODate()! > startDay) setShowMultiDay(true);
    set({
      start: nextStart.toFormat("yyyy-MM-dd'T'HH:mm"),
      end: nextEnd.toFormat("yyyy-MM-dd'T'HH:mm"),
    });
  };
  const setEndTime = (time: string) => {
    if (!time) return;
    set({ end: `${endDay}T${time}` });
  };
  const collapseToSingleDay = () => {
    setShowMultiDay(false);
    if (data.allDay) {
      set({ end: DateTime.fromISO(startDay).plus({ days: 1 }).toISODate()! });
    } else {
      const nextEnd = endTime > startTime
        ? `${startDay}T${endTime}`
        : DateTime.fromISO(`${startDay}T${startTime}`).plus({ hours: 1 }).toFormat("yyyy-MM-dd'T'HH:mm");
      set({ end: nextEnd });
    }
  };
  const applyQuick = () => {
    if (!quick.trim()) return;
    const q = parseQuickAdd(quick, DateTime.local());
    if (q.title) setTitle(q.title);
    set({ start: q.start, end: q.end, allDay: q.allDay });
    setQuick("");
  };
  const applyTemplate = (name: string) => {
    setActiveTemplate(name);
    if (!name) return;
    const day = data.start.slice(0, 10);
    if (name === "Deadline") {
      setTitle(name);
      set({
        ...newSchedule(data.calendarId, day, undefined, true),
        busy: false,
        timezone: data.timezone,
        links: data.links,
      });
    } else {
      const mins = name === "Focus session" ? 90 : name === "Review" ? 30 : 60;
      const slot = defaultTimedSlot(day, mins);
      const start = `${day}T${slot.start}`;
      const end = `${day}T${slot.end}`;
      setTitle(name);
      set({
        ...newSchedule(data.calendarId, start, end, false),
        timezone: data.timezone,
        links: data.links,
      });
    }
  };
  const needsFirstCalendar = !request.event && collections.length === 0;
  const showNewCalendar = creatingCalendar || needsFirstCalendar;
  useEffect(() => {
    let alive = true;
    if (!request.event)
      void listPageTemplates()
        .then((p) => alive && setTemplates(p))
        .catch(() => {});
    return () => {
      alive = false;
    };
  }, [request]);
  const [linkTitles, setLinkTitles] = useState<Record<string, string>>({});
  const one = scope === "one" && !!request.event?.data.recurrence;
  const problem = scheduleProblem(data);
  const length = durationLabel(data);
  const previewColor =
    data.color ??
    (request.event && spanDays(data) > 1
      ? autoColor(request.event.pageId)
      : null);
  const set = (patch: Partial<CalendarSchedule>) =>
    setData((d) => ({ ...d, ...patch }));
  useEffect(() => {
    let alive = true;
    const today = DateTime.local().toISODate()!;
    ipc
      .calendarSnapshot(request.workspaceId, today, today)
      .then((s) => {
        if (!alive) return;
        setCollections(s.collections);
        if (!request.event)
          setData((d) => ({
            ...d,
            calendarId:
              s.collections.some((p) => p.id === d.calendarId)
                ? d.calendarId
                : s.collections[0]?.id || "",
          }));
      })
      .catch((e) => alive && setError(toAppError(e).message));
    return () => {
      alive = false;
    };
  }, [request]);
  useEffect(() => {
    let alive = true;
    ipc
      .pageTitles(data.links.map((l) => l.pageId))
      .then((rows) => {
        if (alive)
          setLinkTitles(
            Object.fromEntries(
              rows.map((p) => [
                p.id,
                p.deleted ? "Page in trash" : p.title || "Untitled",
              ]),
            ),
          );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [data.links]);
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      if (!query.trim()) {
        setHits([]);
        return;
      }
      ipc
        .searchWorkspace({ workspaceId: request.workspaceId, query, limit: 12 })
        .then((r) => alive && setHits(r))
        .catch((e) => alive && setError(toAppError(e).message));
    }, 200);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, request.workspaceId]);
  const createCollection = async () => {
    if (!newName.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const parentId = request.parentPageId ?? useWorkspace.getState().selectedPageId;
      const p = await ipc.calendarCreate(request.workspaceId, newName.trim(), parentId);
      setCollections((c) => [...c, p]);
      set({ calendarId: p.id });
      setNewName("");
      setCreatingCalendar(false);
      calendarChanged();
      await useWorkspace.getState().reloadTree();
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (busy || useWorkspace.getState().workspace?.id !== request.workspaceId)
      return;
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError("");
    try {
      let targetCalendarId = data.calendarId;
      let targetTitle = collections.find((p) => p.id === targetCalendarId)?.title;
      if (!targetCalendarId && needsFirstCalendar) {
        const trimmed = newName.trim();
        if (!trimmed) {
          setError("Enter a name for your new calendar.");
          setBusy(false);
          return;
        }
        const parentId = request.parentPageId ?? useWorkspace.getState().selectedPageId;
        const created = await ipc.calendarCreate(request.workspaceId, trimmed, parentId);
        targetCalendarId = created.id;
        targetTitle = created.title;
        setCollections((c) => [...c, created]);
        set({ calendarId: created.id });
        setNewName("");
        setCreatingCalendar(false);
      }
      const schedule =
        one && request.event && request.occurrence
          ? patchOccurrence(
              request.event.data,
              request.occurrence.originalDate,
              data.start,
              data.end,
            )
          : { ...data, calendarId: targetCalendarId };
      const saved = await ipc.calendarSave({
        workspaceId: request.workspaceId,
        pageId: request.event?.pageId,
        revision: request.event?.revision,
        title: one ? request.event!.title : title.trim() || "Untitled event",
        data: schedule,
        ...(!request.event && templateId ? { templateId } : {}),
        ...(scope === "future"
          ? { splitDate: request.occurrence?.originalDate }
          : {}),
      });
      request.onSaved?.(schedule.calendarId, targetTitle);
      calendarChanged();
      await useWorkspace.getState().reloadTree();
      useCalendarComposer.getState().hide();
      useWorkspace.getState().notify(
        request.event ? "Event updated" : "Event created",
        request.event
          ? async () => {
              if (scope === "future") {
                const blocks = await ipc.blockList(request.event!.pageId);
                const old = blocks.find((b) => b.id === request.event!.blockId);
                if (!old)
                  throw new Error("The original series is unavailable.");
                await ipc.calendarSave({
                  workspaceId: request.workspaceId,
                  pageId: request.event!.pageId,
                  revision: old.revision,
                  title: request.event!.title,
                  data: request.event!.data,
                });
                await ipc.pageDelete(saved.pageId);
              } else
                await ipc.calendarSave({
                  workspaceId: request.workspaceId,
                  pageId: saved.pageId,
                  revision: saved.revision,
                  title: request.event!.title,
                  data: request.event!.data,
                });
              calendarChanged();
            }
          : async () => {
              await ipc.pageDelete(saved.pageId);
              calendarChanged();
              await useWorkspace.getState().reloadTree();
            },
      );
    } catch (e) {
      setError(toAppError(e).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!request.event || busy) return;
    setBusy(true);
    try {
      if (one && request.occurrence) {
        await ipc.calendarSave({
          workspaceId: request.workspaceId,
          pageId: request.event.pageId,
          revision: request.event.revision,
          title: request.event.title,
          data: {
            ...request.event.data,
            exceptions: [
              ...request.event.data.exceptions.filter(
                (x) => x.date !== request.occurrence!.originalDate,
              ),
              {
                date: request.occurrence.originalDate,
                cancelled: true,
                start: null,
                end: null,
              },
            ],
          },
        });
      } else if (
        scope === "future" &&
        request.occurrence &&
        request.event.data.recurrence
      ) {
        await ipc.calendarSave({
          workspaceId: request.workspaceId,
          pageId: request.event.pageId,
          revision: request.event.revision,
          title: request.event.title,
          data: {
            ...request.event.data,
            recurrence: {
              ...request.event.data.recurrence,
              until: DateTime.fromISO(request.occurrence.originalDate)
                .minus({ days: 1 })
                .toISODate()!,
            },
            exceptions: request.event.data.exceptions.filter(
              (x) => x.date < request.occurrence!.originalDate,
            ),
          },
        });
      } else {
        await ipc.pageDelete(request.event.pageId);
      }
      calendarChanged();
      useCalendarComposer.getState().hide();
      useWorkspace
        .getState()
        .notify(
          one
            ? "Occurrence cancelled"
            : scope === "future"
              ? "Future occurrences cancelled"
              : "Event moved to trash",
          async () => {
            if (one || scope === "future") {
              const current = await ipc.blockList(request.event!.pageId);
              const block = current.find(
                (b) => b.id === request.event!.blockId,
              );
              if (block)
                await ipc.calendarSave({
                  workspaceId: request.workspaceId,
                  pageId: request.event!.pageId,
                  revision: block.revision,
                  title: request.event!.title,
                  data: request.event!.data,
                });
            } else await ipc.pageRestore(request.event!.pageId);
            calendarChanged();
          },
        );
    } catch (e) {
      setError(toAppError(e).message);
      setBusy(false);
    }
  };
  const templateOptions: Array<{ name: string; icon: IconName }> = [
    { name: "Meeting", icon: "comment" },
    { name: "Focus session", icon: "target" },
    { name: "Review", icon: "eye" },
    { name: "Deadline", icon: "warning" },
  ];
  return (
    <form
      className="calendar-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <header className="calendar-form-head">
        <div className="calendar-form-title">
          <Icon name="calendar" size={18} />
          <h2>{request.event ? "Edit event" : "New event"}</h2>
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close event editor"
          data-tooltip="Close (Esc)"
          disabled={busy}
          onClick={() => useCalendarComposer.getState().hide()}
        >
          <Icon name="close" />
        </button>
      </header>
      <div className="calendar-form-body">
        <fieldset disabled={busy} className="calendar-fields">
          {request.event?.notes && (
            <details className="calendar-notes-box">
              <summary>
                <Icon name="page" size={14} />
                <span>Event notes</span>
              </summary>
              <p className="calendar-notes-preview">{request.event.notes}</p>
              <p className="cal-hint">
                Open this event as a page to edit its notes and attachments.
              </p>
            </details>
          )}
          {!request.event && (
            <div className="calendar-quick-group">
              <div className="calendar-input-wrap">
                <Icon name="bolt" size={15} />
                <input
                  aria-label="Quick add"
                  value={quick}
                  maxLength={200}
                  placeholder="Quick add: e.g. Review tomorrow 2–3:30pm…"
                  onChange={(e) => setQuick(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      applyQuick();
                    }
                  }}
                  onBlur={applyQuick}
                />
                {quick.trim() && (
                  <button
                    type="button"
                    className="icon-btn calendar-input-action"
                    aria-label="Apply quick add"
                    data-tooltip="Apply quick add (Enter)"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={applyQuick}
                  >
                    <Icon name="arrowRight" size={14} />
                  </button>
                )}
              </div>
              <div
                className="calendar-template-pills"
                role="group"
                aria-label="Event templates"
              >
                {templateOptions.map((t) => (
                  <button
                    key={t.name}
                    type="button"
                    className="calendar-template-pill"
                    aria-pressed={activeTemplate === t.name}
                    onClick={() => applyTemplate(activeTemplate === t.name ? "" : t.name)}
                  >
                    <Icon name={t.icon} size={13} />
                    <span>{t.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {request.event?.data.recurrence && request.occurrence && (
            <label className="cal-field">
              <span className="cal-label">
                <Icon name="restore" size={14} />
                <span>Edit scope</span>
              </span>
              <select
                value={scope}
                onChange={(e) => {
                  const next = e.target.value as "one" | "future" | "all";
                  setScope(next);
                  if (next === "all")
                    setData(structuredClone(request.event!.data));
                  else
                    setData({
                      ...request.event!.data,
                      start: wallTime(
                        request.occurrence!.start,
                        data.timezone,
                        data.allDay,
                      ),
                      end: wallTime(
                        request.occurrence!.end,
                        data.timezone,
                        data.allDay,
                      ),
                    });
                }}
              >
                <option value="one">This occurrence</option>
                <option
                  value="future"
                  disabled={
                    request.occurrence.originalDate ===
                    request.event.data.start.slice(0, 10)
                  }
                >
                  This and future occurrences
                </option>
                <option value="all">Entire series</option>
              </select>
            </label>
          )}
          <div className="cal-section">
            <label className="cal-field">
              <span className="cal-label">Title</span>
              <input
                className="calendar-title-input"
                autoFocus
                value={title}
                maxLength={500}
                disabled={one || data.followSourceTitle}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="What are you planning?"
              />
            </label>
            <div className="calendar-identity-row">
              <div className="cal-field">
                <label htmlFor="calendar-source-select" className="cal-label">
                  <Icon name="layers" size={14} />
                  <span>Current calendar</span>
                </label>
                <div className="calendar-source-row">
                  <select
                    id="calendar-source-select"
                    value={data.calendarId}
                    disabled={one || collections.length === 0}
                    required
                    onChange={(e) => set({ calendarId: e.target.value })}
                  >
                    {collections.length === 0 ? (
                      <option value="">No calendar yet</option>
                    ) : (
                      !data.calendarId && (
                        <option value="">Choose a calendar</option>
                      )
                    )}
                    {collections.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                  {!one && collections.length > 0 && (
                    <button
                      type="button"
                      className="btn icon calendar-source-add"
                      aria-label={showNewCalendar ? "Hide new calendar field" : "Create new calendar"}
                      aria-expanded={showNewCalendar}
                      data-tooltip="New calendar"
                      onClick={() => setCreatingCalendar((v) => !v)}
                    >
                      <Icon name={showNewCalendar ? "close" : "plus"} size={15} />
                    </button>
                  )}
                </div>
              </div>
              {!one && (
                <div className="cal-field calendar-color-col">
                  <span id="calendar-color-label" className="cal-label">
                    <Icon name="palette" size={14} />
                    <span>Color</span>
                  </span>
                  <div className="calendar-color-controls">
                    <button
                      type="button"
                      className="btn calendar-color-button"
                      aria-labelledby="calendar-color-label calendar-color-value"
                      aria-haspopup="dialog"
                      data-tooltip="Pick event color"
                      onClick={() => setPicking(true)}
                    >
                      <i
                        aria-hidden="true"
                        data-auto={!data.color || undefined}
                        style={previewColor ? { background: previewColor } : undefined}
                      />
                      <span id="calendar-color-value">
                        {data.color ?? "Auto"}
                      </span>
                    </button>
                    {data.color && (
                      <button
                        type="button"
                        className="btn icon ghost"
                        aria-label="Use automatic color"
                        data-tooltip="Reset to automatic"
                        onClick={() => set({ color: undefined })}
                      >
                        <Icon name="close" size={14} />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
            {!one && showNewCalendar && (
              <>
                <div className="calendar-new-source">
                  <input
                    aria-label="New calendar name"
                    value={newName}
                    maxLength={200}
                    placeholder="New calendar name…"
                    onChange={(e) => setNewName(e.target.value)}
                    onKeyDown={(e) => {
                      if (!needsFirstCalendar && e.key === "Enter" && newName.trim()) {
                        e.preventDefault();
                        void createCollection();
                      }
                    }}
                  />
                  {!needsFirstCalendar && (
                    <button
                      type="button"
                      className="btn"
                      disabled={!newName.trim()}
                      onClick={() => void createCollection()}
                    >
                      <Icon name="plus" size={14} />
                      <span>Create</span>
                    </button>
                  )}
                </div>
                {needsFirstCalendar && (
                  <p className="cal-hint">
                    This calendar will be created along with your event.
                  </p>
                )}
              </>
            )}
            {!one && !data.color && (
              <p className="cal-hint">
                Auto assigns multi-day events their own color; single-day events follow the calendar.
              </p>
            )}
          </div>

          <div className="cal-section cal-schedule-section">
            <div className="cal-section-head">
              <span className="cal-label">
                <Icon name="clock" size={14} />
                <span>Schedule</span>
                {!problem && length && (
                  <span className="calendar-duration-chip">{length}</span>
                )}
              </span>
              <div className="calendar-schedule-toggles">
                <label className="check-row calendar-allday-toggle">
                  <input
                    type="checkbox"
                    checked={isMultiDay}
                    disabled={one}
                    onChange={(e) => {
                      if (e.target.checked) setShowMultiDay(true);
                      else collapseToSingleDay();
                    }}
                  />
                  <span>Multi-day</span>
                </label>
                <label className="check-row calendar-allday-toggle">
                  <input
                    type="checkbox"
                    checked={data.allDay}
                    disabled={one}
                    onChange={(e) => {
                      const allDay = e.target.checked;
                      if (allDay) {
                        set({
                          allDay: true,
                          start: startDay,
                          end: DateTime.fromISO(endDay).plus({ days: 1 }).toISODate()!,
                        });
                      } else {
                        const slot = defaultTimedSlot(startDay);
                        set({
                          allDay: false,
                          start: `${startDay}T${slot.start}`,
                          end: `${endDay}T${slot.end}`,
                        });
                      }
                    }}
                  />
                  <span>All day</span>
                </label>
              </div>
            </div>
            {data.allDay ? (
              isMultiDay ? (
                <div className="calendar-date-pair">
                  <div className="cal-field">
                    <span className="cal-sublabel">Start date</span>
                    <DateField
                      label="Start date"
                      type="date"
                      value={startDay}
                      disabled={one}
                      onChange={setStartDay}
                    />
                  </div>
                  <span className="calendar-range-arrow" aria-hidden="true">
                    <Icon name="arrowRight" size={14} />
                  </span>
                  <div className="cal-field">
                    <span className="cal-sublabel">End date</span>
                    <DateField
                      label="End date"
                      type="date"
                      value={endDay}
                      min={startDay}
                      disabled={one}
                      onChange={setEndDay}
                    />
                  </div>
                </div>
              ) : (
                <DateField
                  label="Event date"
                  type="date"
                  value={startDay}
                  disabled={one}
                  onChange={setStartDay}
                />
              )
            ) : isMultiDay ? (
              <div className="calendar-multiday-grid">
                <span className="cal-sublabel">Start</span>
                <DateField
                  label="Start date"
                  type="date"
                  value={startDay}
                  disabled={one}
                  onChange={setStartDay}
                />
                <select
                  className="calendar-time-select"
                  aria-label="Start time"
                  value={startTime}
                  disabled={one}
                  onChange={(e) => setStartTime(e.target.value)}
                >
                  {timeOptionsFor(startTime).map((t) => (
                    <option key={t} value={t}>{formatTimeLabel(t)}</option>
                  ))}
                </select>
                <span className="cal-sublabel">End</span>
                <DateField
                  label="End date"
                  type="date"
                  value={endDay}
                  min={startDay}
                  disabled={one}
                  onChange={setEndDay}
                />
                <select
                  className="calendar-time-select"
                  aria-label="End time"
                  value={endTime}
                  disabled={one}
                  onChange={(e) => setEndTime(e.target.value)}
                >
                  {timeOptionsFor(endTime).map((t) => (
                    <option key={t} value={t}>{formatTimeLabel(t)}</option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="calendar-single-datetime">
                <DateField
                  label="Event date"
                  type="date"
                  value={startDay}
                  disabled={one}
                  onChange={setStartDay}
                />
                <div className="calendar-time-range">
                  <select
                    className="calendar-time-select"
                    aria-label="Start time"
                    value={startTime}
                    disabled={one}
                    onChange={(e) => setStartTime(e.target.value)}
                  >
                    {timeOptionsFor(startTime).map((t) => (
                      <option key={t} value={t}>{formatTimeLabel(t)}</option>
                    ))}
                  </select>
                  <span className="calendar-range-arrow" aria-hidden="true">
                    <Icon name="arrowRight" size={14} />
                  </span>
                  <select
                    className="calendar-time-select"
                    aria-label="End time"
                    value={endTime}
                    disabled={one}
                    onChange={(e) => setEndTime(e.target.value)}
                  >
                    {timeOptionsFor(endTime).map((t) => (
                      <option key={t} value={t}>{formatTimeLabel(t)}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}
            {problem && (
              <p className="field-error" role="alert">
                {problem}
              </p>
            )}
            {!data.allDay && (
              <label className="cal-field">
                <span className="cal-label">
                  <Icon name="orbit" size={14} />
                  <span>Timezone</span>
                </span>
                <TimezoneField value={data.timezone} disabled={one} onChange={timezone => set({ timezone })} />
              </label>
            )}
            {!one && (
              <>
                <div className="calendar-two-fields">
                  <label className="cal-field">
                    <span className="cal-label">
                      <Icon name="restore" size={14} />
                      <span>Repeat</span>
                    </span>
                    <select
                      value={data.recurrence?.frequency ?? "none"}
                      onChange={(e) =>
                        set({
                          recurrence:
                            e.target.value === "none"
                              ? null
                              : {
                                  frequency: e.target.value as NonNullable<
                                    CalendarSchedule["recurrence"]
                                  >["frequency"],
                                  interval: 1,
                                  days: [],
                                  until: null,
                                  count: null,
                                },
                          exceptions: [],
                        })
                      }
                    >
                      <option value="none">Does not repeat</option>
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                      <option value="monthly">Monthly</option>
                      <option value="yearly">Yearly</option>
                    </select>
                  </label>
                  <label className="cal-field">
                    <span className="cal-label">
                      <Icon name="bolt" size={14} />
                      <span>Reminders</span>
                    </span>
                    <select
                      value={data.reminders.join(",")}
                      onChange={(e) =>
                        set({
                          reminders: e.target.value
                            ? e.target.value.split(",").map(Number)
                            : [],
                        })
                      }
                    >
                      <option value="">None</option>
                      <option value="0">At start</option>
                      <option value="5">5 minutes before</option>
                      <option value="15">15 minutes before</option>
                      <option value="60">1 hour before</option>
                      <option value="1440">1 day before</option>
                      <option value="15,1440">1 day and 15 min before</option>
                    </select>
                  </label>
                </div>
                {data.recurrence && (
                  <div className="calendar-repeat">
                    <label className="cal-field">
                      <span className="cal-label">Every</span>
                      <input
                        type="number"
                        min={1}
                        max={99}
                        required
                        value={data.recurrence.interval}
                        onChange={(e) =>
                          set({
                            recurrence: {
                              ...data.recurrence!,
                              interval: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </label>
                    {data.recurrence.frequency === "weekly" && (
                      <div
                        className="calendar-weekdays"
                        role="group"
                        aria-label="Repeat on weekdays"
                      >
                        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(
                          (name, i) => (
                            <button
                              key={name}
                              type="button"
                              className="btn"
                              aria-pressed={data.recurrence!.days.includes(i)}
                              onClick={() =>
                                set({
                                  recurrence: {
                                    ...data.recurrence!,
                                    days: data.recurrence!.days.includes(i)
                                      ? data.recurrence!.days.filter((d) => d !== i)
                                      : [...data.recurrence!.days, i],
                                  },
                                })
                              }
                            >
                              {name}
                            </button>
                          ),
                        )}
                      </div>
                    )}
                    <div className="calendar-two-fields">
                      <label className="cal-field">
                        <span className="cal-label">Until (optional)</span>
                        <DateField
                          label="Repeat until"
                          type="date"
                          value={data.recurrence.until ?? ""}
                          onChange={(value) =>
                            set({
                              recurrence: {
                                ...data.recurrence!,
                                until: value || null,
                                count: null,
                              },
                            })
                          }
                        />
                      </label>
                      <label className="cal-field">
                        <span className="cal-label">Occurrences (optional)</span>
                        <input
                          type="number"
                          min={1}
                          max={10000}
                          value={data.recurrence.count ?? ""}
                          onChange={(e) =>
                            set({
                              recurrence: {
                                ...data.recurrence!,
                                count: e.target.value
                                  ? Number(e.target.value)
                                  : null,
                                until: null,
                              },
                            })
                          }
                        />
                      </label>
                    </div>
                    <p className="cal-hint">
                      Monthly dates that do not exist are skipped. Recurring times keep their local timezone.
                    </p>
                  </div>
                )}
                <p className="cal-hint">
                  Reminders run while Suivelle is open (tray included). All-day reminders fire at 9 a.m.
                </p>
              </>
            )}
          </div>

          {!one && (
            <div className="cal-section">
              <div className="cal-field">
                <label htmlFor="calendar-location-input" className="cal-label">
                  <Icon name="minimap" size={14} />
                  <span>Location</span>
                </label>
                <div className="calendar-input-wrap">
                  <Icon name="minimap" size={15} />
                  <input
                    id="calendar-location-input"
                    value={data.location}
                    maxLength={1000}
                    placeholder="Add a room, address, or meeting link…"
                    onChange={(e) => set({ location: e.target.value })}
                  />
                </div>
              </div>
              {!request.event && templates.length > 0 && (
                <label className="cal-field">
                  <span className="cal-label">
                    <Icon name="page" size={14} />
                    <span>Notes template</span>
                  </span>
                  <select
                    value={templateId}
                    onChange={(e) => setTemplateId(e.target.value)}
                  >
                    <option value="">Blank notes</option>
                    {templates.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="calendar-flags-row">
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={data.busy}
                    onChange={(e) => set({ busy: e.target.checked })}
                  />
                  <span>Counts as busy time</span>
                </label>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={data.completed}
                    onChange={(e) => set({ completed: e.target.checked })}
                  />
                  <span>Session completed</span>
                </label>
              </div>
              <details className="calendar-links" open={data.links.length > 0}>
                <summary>
                  <Icon name="link" size={14} />
                  <span>Linked pages and blocks</span>
                  <span className="calendar-count-badge">{data.links.length}</span>
                </summary>
                <ul>
                  {data.links.map((l, i) => (
                    <li key={`${l.pageId}:${l.blockId}`}>
                      <button
                        type="button"
                        className="link"
                        onClick={() => {
                          useCalendarComposer.getState().hide();
                          void useWorkspace
                            .getState()
                            .openPage(l.pageId, l.blockId);
                        }}
                      >
                        {linkTitles[l.pageId] ?? l.label ?? "Missing page"}
                        {l.blockId ? " · Block" : ""}
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Unlink ${l.label}`}
                        data-tooltip="Unlink"
                        onClick={() =>
                          set({ links: data.links.filter((_, at) => at !== i) })
                        }
                      >
                        <Icon name="close" size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="calendar-input-wrap calendar-link-search">
                  <Icon name="search" size={14} />
                  <input
                    aria-label="Find a page or block to link"
                    placeholder="Find a page or block…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>
                {hits.length > 0 && (
                  <ul className="calendar-link-results">
                    {hits.map((h) => (
                      <li key={`${h.pageId}:${h.blockId}`}>
                        <button
                          type="button"
                          onClick={() => {
                            const link = {
                              pageId: h.pageId,
                              blockId: h.blockId,
                              label: h.pageTitle,
                            };
                            if (
                              !data.links.some(
                                (l) =>
                                  l.pageId === link.pageId &&
                                  l.blockId === link.blockId,
                              )
                            )
                              set({ links: [...data.links, link] });
                            setQuery("");
                            setHits([]);
                          }}
                        >
                          {h.pageTitle}
                          {h.kind === "block"
                            ? ` · ${h.snippet.replace(/[\uE000\uE001]/g, "")}`
                            : ""}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            </div>
          )}
        </fieldset>
        {!one && data.links.length > 0 && (
          <label className="check-row calendar-follow-title">
            <input
              type="checkbox"
              checked={!!data.followSourceTitle}
              disabled={busy}
              onChange={(e) => set({ followSourceTitle: e.target.checked })}
            />
            <span>Follow the linked source title</span>
          </label>
        )}
        {error && (
          <p className="field-error calendar-form-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer className="calendar-form-actions">
        {request.event && <div className="calendar-event-tools" role="group" aria-label="Event tools">
          <button type="button" className="icon-btn" aria-label="Copy event link" data-tooltip="Copy link" disabled={busy}
            onClick={() => void copyText(`suivelle://page/${request.event!.pageId}`)}>
            <Icon name="link" size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label="Remind in 15 minutes" data-tooltip="Remind in 15 min" disabled={busy}
            onClick={async () => {
              try {
                await ipc.reminderCreate(request.event!.pageId,
                  DateTime.local().plus({ minutes: 15 }).toFormat("yyyy-MM-dd'T'HH:mm:ss"),
                  "Calendar reminder (snoozed)");
                useWorkspace.getState().notify("Reminder snoozed for 15 minutes");
              } catch (e) { setError(toAppError(e).message); }
            }}>
            <Icon name="clock" size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label="Duplicate event" data-tooltip="Duplicate event" disabled={busy}
            onClick={() => {
              const copy = { ...data, recurrence: one ? null : data.recurrence, exceptions: [], completed: false };
              useCalendarComposer.getState().hide();
              useCalendarComposer.getState().show({ draft: { title: `${title.trim() || "Event"} (copy)`, data: copy } });
            }}>
            <Icon name="duplicate" size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label="Open event as page" data-tooltip="Open as page" disabled={busy}
            onClick={() => { useCalendarComposer.getState().hide(); void useWorkspace.getState().openPage(request.event!.pageId); }}>
            <Icon name="open" size={16} />
          </button>
          <button type="button" className="icon-btn calendar-event-delete" disabled={busy}
            aria-label={one ? "Cancel occurrence" : scope === "future" ? "Cancel future occurrences" : "Move event to trash"}
            data-tooltip={one ? "Cancel occurrence" : scope === "future" ? "Cancel future occurrences" : "Move to trash"}
            onClick={() => void remove()}>
            <Icon name="trash" size={16} />
          </button>
        </div>}
        <div className="calendar-event-save" role="group" aria-label="Save event changes">
          <button type="button" className="btn ghost" disabled={busy} onClick={() => useCalendarComposer.getState().hide()}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || !(data.calendarId || (needsFirstCalendar && newName.trim())) || !!problem}>
            <Icon name={busy ? "clock" : request.event ? "check" : "plus"} size={15} />
            <span>{busy ? "Saving…" : request.event ? "Save changes" : needsFirstCalendar && newName.trim() ? "Create calendar & event" : "Create event"}</span>
          </button>
        </div>
      </footer>
      {picking && (
        <ColorPicker
          title="Event color"
          hint="Preview · used for this event's bar and dot"
          initial={
            data.color && HEX_COLOR.test(data.color)
              ? data.color
              : (previewColor ?? "#355AA4")
          }
          preview={(color) => (
            <span
              className="calendar-color-preview"
              style={{ background: color, color: readableText(color) }}
              aria-hidden="true"
            >
              {title.trim() || "Event"}
            </span>
          )}
          onUse={(color) => {
            rememberColor(color);
            set({ color: color.toLowerCase() });
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </form>
  );
}
export function CalendarComposer() {
  const request = useCalendarComposer((s) => s.request);
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (ref.current) syncDialog(ref.current, !!request);
  }, [request]);
  useEffect(() => {
    if (request && request.workspaceId !== workspaceId)
      useCalendarComposer.getState().hide();
  }, [request, workspaceId]);
  return (
    <dialog
      ref={ref}
      className="palette calendar-editor"
      closedby="any"
      aria-label="Calendar event"
      onClick={(e) => {
        if ("closedBy" in HTMLDialogElement.prototype || e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          useCalendarComposer.getState().hide();
      }}
      onCancel={(e) => {
        e.preventDefault();
        useCalendarComposer.getState().hide();
      }}
      onClose={() => useCalendarComposer.getState().hide()}
    >
      {request && <Body key={request.id} request={request} />}
    </dialog>
  );
}

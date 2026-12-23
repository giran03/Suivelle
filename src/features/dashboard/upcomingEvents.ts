import { DateTime } from "luxon";
import { useEffect, useState } from "react";
import { READ_ONLY } from "../../lib/access";
import { ipc, toAppError } from "../../lib/ipc";
import { useLiveData } from "../../lib/liveData";
import { useWorkspace } from "../../stores/workspace";
import type { Page } from "../../types";
import type { CalendarEvent, CalendarOccurrence } from "../calendar/model";
import { useCalendarComposer } from "../calendar/store";
import { addDays } from "./widgetRules";

export interface DueEvent {
  id: string;
  title: string;
  /** The day it is listed under: the day it starts, or today while it is running. */
  day: string;
  /** Empty for an all-day event. */
  time: string;
  start: string;
  event: CalendarEvent;
  occurrence: CalendarOccurrence;
}

type Snapshot = Awaited<ReturnType<typeof ipc.calendarSnapshot>>;

/** ISO days, both inclusive; an open end is unbounded. */
export interface DayWindow {
  start?: string;
  end?: string;
}

/** The events still ahead between today and `days` from now, in the order they happen. A dashboard's date filter narrows them further. */
export function eventsAhead(snapshot: Snapshot, today: string, days: number, now: DateTime = DateTime.local(), only?: DayWindow | null): DueEvent[] {
  const events = new Map(snapshot.events.map((e) => [e.pageId, e]));
  const last = addDays(today, days);
  const found: DueEvent[] = [];
  for (const occurrence of snapshot.occurrences) {
    const event = events.get(occurrence.pageId);
    if (!event || event.data.completed) continue;
    const { allDay } = occurrence;
    const start = DateTime.fromISO(occurrence.start);
    const end = DateTime.fromISO(occurrence.end);
    // An all-day end is the day after the last one.
    const first = allDay ? occurrence.start.slice(0, 10) : start.toISODate()!;
    const until = allDay ? addDays(occurrence.end.slice(0, 10), -1) : end.minus({ milliseconds: 1 }).toISODate()!;
    if (until < today || first > last || (!allDay && end <= now)) continue;
    if ((only?.start && until < only.start) || (only?.end && first > only.end)) continue;
    found.push({
      id: occurrence.id,
      title: event.title || "Untitled",
      day: first < today ? today : first,
      time: allDay ? "" : start.toLocaleString(DateTime.TIME_SIMPLE),
      start: allDay ? first : start.toISO()!,
      event,
      occurrence,
    });
  }
  return found.sort((a, b) => a.day.localeCompare(b.day) || Number(!!a.time) - Number(!!b.time) || a.start.localeCompare(b.start));
}

/** Reads the calendars' coming events and keeps them current. */
export function useUpcomingEvents({ today, days, calendarId, enabled, only }: { today: string; days: number; calendarId?: string | null; enabled: boolean; only?: DayWindow | null }) {
  const workspaceId = useWorkspace((s) => s.workspace?.id);
  const dataEpoch = useWorkspace((s) => s.dataEpoch);
  const live = useLiveData();
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{ events: DueEvent[]; collections: Page[]; truncated: boolean } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const changed = () => setVersion((n) => n + 1);
    window.addEventListener("calendar-changed", changed);
    // A timed event leaves the list once it is over.
    const tick = window.setInterval(changed, 5 * 60_000);
    return () => {
      window.removeEventListener("calendar-changed", changed);
      window.clearInterval(tick);
    };
  }, []);
  const from = only?.start;
  const to = only?.end;
  useEffect(() => {
    if (!workspaceId || !enabled) return;
    let alive = true;
    // A day either side covers events kept in another timezone.
    ipc
      .calendarSnapshot(workspaceId, addDays(today, -1), addDays(today, days + 1), calendarId ? [calendarId] : undefined)
      .then((snapshot) => {
        if (!alive) return;
        setError("");
        setResult({ events: eventsAhead(snapshot, today, days, DateTime.local(), { start: from, end: to }), collections: snapshot.collections, truncated: snapshot.truncated });
      })
      .catch((e) => alive && setError(toAppError(e).message));
    return () => {
      alive = false;
    };
  }, [workspaceId, enabled, today, days, calendarId, from, to, live, dataEpoch, version]);
  return { result: enabled ? result : null, error: enabled ? error : "", reload: () => setVersion((n) => n + 1) };
}

export function openEvent({ event, occurrence }: DueEvent) {
  if (READ_ONLY) void useWorkspace.getState().openPage(event.pageId);
  else useCalendarComposer.getState().show({ event, occurrence });
}

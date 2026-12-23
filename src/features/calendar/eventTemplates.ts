import type { IconName } from "../../components/Icon";
import { DateTime } from "luxon";
import { defaultTimedSlot, newSchedule, type CalendarRepeat, type CalendarSchedule } from "./model";

export interface EventTemplate {
  name: string;
  icon: IconName;
  /** Minutes for a timed event, or whole days. */
  minutes?: number;
  days?: number;
  repeat?: Partial<CalendarRepeat> & Pick<CalendarRepeat, "frequency">;
  /** Minutes before the start; has to be one of the choices in the Reminders menu. */
  reminders?: number[];
  /** Shows as free time. */
  free?: boolean;
}

export const EVENT_TEMPLATES: EventTemplate[] = [
  { name: "Meeting", icon: "comment", minutes: 60 },
  { name: "Focus session", icon: "target", minutes: 90 },
  { name: "Review", icon: "eye", minutes: 30 },
  { name: "Deadline", icon: "warning", days: 1, free: true },
  { name: "Weekday stand-up", icon: "clock", minutes: 15, repeat: { frequency: "weekly", days: [0, 1, 2, 3, 4] } },
  { name: "Weekly one-on-one", icon: "smile", minutes: 30, repeat: { frequency: "weekly" } },
  { name: "Appointment", icon: "bolt", minutes: 60, reminders: [15, 1440] },
  { name: "Birthday", icon: "star", days: 1, free: true, repeat: { frequency: "yearly" } },
  { name: "Trip", icon: "open", days: 3 },
];

/** A schedule in a template's shape, on the day (and with the calendar, zone and links) the form already has. */
export function scheduleFrom(t: EventTemplate, data: CalendarSchedule): CalendarSchedule {
  let day = data.start.slice(0, 10);
  // A series has to start on one of its own days.
  if (t.repeat?.days) {
    let at = DateTime.fromISO(day);
    while (!t.repeat.days.includes(at.weekday - 1)) at = at.plus({ days: 1 });
    day = at.toISODate()!;
  }
  const slot = t.minutes ? defaultTimedSlot(day, t.minutes) : null;
  const base = slot ? newSchedule(data.calendarId, `${day}T${slot.start}`, `${day}T${slot.end}`, false) : newSchedule(data.calendarId, day, DateTime.fromISO(day).plus({ days: t.days ?? 1 }).toISODate()!, true);
  return {
    ...base,
    busy: !t.free,
    reminders: t.reminders ?? [],
    recurrence: t.repeat ? { interval: 1, days: [], until: null, count: null, ...t.repeat } : null,
    timezone: data.timezone,
    links: data.links,
  };
}

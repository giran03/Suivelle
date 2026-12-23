import { describe, expect, it } from "vitest";
import { EVENT_TEMPLATES, scheduleFrom } from "./eventTemplates";
import { newSchedule, scheduleProblem } from "./model";

const form = { ...newSchedule("cal", "2031-03-08"), timezone: "Europe/Paris", links: [{ pageId: "p", label: "Notes" }] } as ReturnType<typeof newSchedule>;
const make = (name: string) => scheduleFrom(EVENT_TEMPLATES.find((t) => t.name === name)!, form);

describe("event templates", () => {
  it("all make an event that can be saved, on the form's calendar, zone and links", () => {
    for (const t of EVENT_TEMPLATES) {
      const made = scheduleFrom(t, form);
      expect(scheduleProblem(made), t.name).toBeFalsy();
      expect(made).toMatchObject({ calendarId: "cal", timezone: "Europe/Paris", links: form.links });
    }
  });
  it("start a weekday series on a weekday: 8 March 2031 is a Saturday", () => {
    expect(make("Weekday stand-up")).toMatchObject({ start: "2031-03-10T09:00", end: "2031-03-10T09:15", recurrence: { frequency: "weekly", days: [0, 1, 2, 3, 4], interval: 1 } });
  });
  it("cover whole days without blocking them out for a birthday", () => {
    expect(make("Trip")).toMatchObject({ allDay: true, start: "2031-03-08", end: "2031-03-11", busy: true });
    expect(make("Birthday")).toMatchObject({ allDay: true, busy: false, recurrence: { frequency: "yearly" } });
  });
});

import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import { eventsAhead } from "./upcomingEvents";

const today = "2026-12-23";
const now = DateTime.fromISO("2026-12-23T12:00");
const event = (pageId: string, completed = false) => ({ pageId, title: pageId, data: { completed } });
const allDay = (pageId: string, start: string, end: string) => ({ id: pageId, pageId, originalDate: start, start, end, allDay: true });
const timed = (pageId: string, start: string, end: string) => ({ id: pageId, pageId, originalDate: start.slice(0, 10), start: DateTime.fromISO(start).toISO()!, end: DateTime.fromISO(end).toISO()!, allDay: false });

describe("events ahead", () => {
  it("lists what is still ahead, running events under today", () => {
    const occurrences = [
      timed("later", "2026-12-23T15:00", "2026-12-23T16:00"),
      timed("over", "2026-12-23T08:00", "2026-12-23T09:00"),
      allDay("running", "2026-12-21", "2026-12-25"),
      allDay("ended", "2026-12-20", "2026-12-23"),
      allDay("tomorrow", "2026-12-24", "2026-12-25"),
      allDay("far", "2027-02-01", "2027-02-02"),
      allDay("done", "2026-12-24", "2026-12-25"),
    ];
    const events = occurrences.map((o) => event(o.pageId, o.pageId === "done"));
    const found = eventsAhead({ events, occurrences } as never, today, 7, now);
    expect(found.map((e) => [e.title, e.day])).toEqual([
      ["running", today],
      ["later", today],
      ["tomorrow", "2026-12-24"],
    ]);
  });
});

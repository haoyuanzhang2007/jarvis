import { describe, expect, it } from "vitest";
import { parseViewConfig } from "./database-query";
import { MS_PER_DAY, monthGrid, placeEvents } from "./calendar-multiday";
import { adjustSpan, calendarSpan, dayIndex, dayKey, dayRange, putOnDays, readSchedule } from "./calendar-schedule";

describe("calendar and timeline wall-day scheduling", () => {
  it("shows inclusive last days, overlapping weeks, leap days, and zone-neutral labels", () => {
    const span = calendarSpan({ start: "2024-02-28T00:05:00+08:00", end: "2024-03-02" });
    expect(span.end - span.start).toBe(MS_PER_DAY * 4);
    const events = placeEvents(monthGrid(2024, 2), [{ id: "trip", ...span }]);
    expect(events.weeks[0].placements[0]).toMatchObject({ startCol: 3, span: 4 });
    expect(dayKey(dayIndex("2024-02-29"))).toBe("2024-02-29");
    expect(dayRange({ start: "2024-02-29T23:30:00-05:00" }).start).toBe(dayIndex("2024-02-29"));
  });
  it("moves a timed range over DST without changing the clock, display format, or seconds", () => {
    const date = { start: "2026-03-07T09:30:15-05:00", end: "2026-03-07T16:00:00-05:00",
      timeZone: "America/New_York", display: "iso" as const, allDay: false };
    expect(putOnDays(date, adjustSpan(dayRange(date), "move", 1))).toEqual({
      ...date, start: "2026-03-08T09:30:15-04:00", end: "2026-03-08T16:00:00-04:00",
    });
    expect(putOnDays({ start: "2026-03-07T02:30:00-05:00", timeZone: date.timeZone },
      adjustSpan(dayRange(date), "move", 1))).toBeNull();
  });
  it("clamps resized edges and keeps single dates single when moved", () => {
    const original = { start: "2026-12-31" };
    const range = dayRange(original);
    expect(putOnDays(original, adjustSpan(range, "move", 1))).toEqual({ start: "2027-01-01", allDay: true });
    expect(putOnDays(original, adjustSpan(range, "end", 2))).toMatchObject({ start: "2026-12-31", end: "2027-01-02" });
    expect(adjustSpan(range, "start", 12)).toEqual(range);
    expect(adjustSpan(range, "end", -2)).toEqual(range);
    expect(putOnDays(null, { start: Infinity, end: 1 })).toBeNull();
  });
  it("parses only supported display options and round-trips height", () => {
    const config = { schedule: { propertyId: "due", endPropertyId: "finish", calendar: "week", scale: "year", wrap: false }, rowHeight: "tall" };
    expect(parseViewConfig(JSON.stringify(config))).toMatchObject(config);
    expect(readSchedule({ propertyId: "due", endPropertyId: "due", scale: "unknown", showTable: 1 })).toEqual({ propertyId: "due" });
    expect(parseViewConfig({ schedule: { scale: "huge" }, rowHeight: 11 })).toEqual({});
  });
});

import { describe, expect, it } from "vitest";
import { dayIndex, dayKey, timelineScales } from "./calendar-schedule";
import { DAY, adjustTimeline, shiftFocus, timeAxis, timeLabels, timelineEdits, timelineSpan, timelineStep, wallMinute } from "./timeline-scale";

const start = dayIndex("2026-03-07");
const day = { start: "2026-03-07", allDay: true };
const timed = {start: "2026-03-07T09:30:07-05:00", timeZone: "America/New_York", allDay: false };
const iso = {start: "2026-03-11", allDay: true, display: "iso" as const};
describe("timeline scales", () => {
  it("tiles all widths, centres the anchor and round trips wall minutes at every zoom", () => {
    for (const scale of timelineScales) for (const zoom of [1,2,4]) {
      const axis = timeAxis(scale, zoom, start);
      const labels = timeLabels(axis, 1, "en", start);
      expect(labels[0].left).toBe(0);
      expect(labels.reduce((sum, item) => sum + item.width, 0)).toBeCloseTo(axis.width);
      expect(axis.x(start * DAY)).toBeCloseTo(axis.width / 2);
      expect(axis.minute(axis.x(start * DAY + 13))).toBeCloseTo(start * DAY + 13);
      if (scale === "quarter") expect(new Date(labels[1].at * 60_000).getUTCDay()).toBe(1);
    }
  });
  it("moves by actual month and year lengths", () => {
    expect(dayKey(shiftFocus(dayIndex("2024-01-31"), "month", 1))).toBe("2024-02-29");
    expect(dayKey(shiftFocus(dayIndex("2024-02-29"), "year", 1))).toBe("2025-02-28");
    expect(shiftFocus(start, "week", -1)).toBe(start - 7);
    expect(shiftFocus(start, "hours", 1)).toBe(start + 1);
  });
  it("only admits small steps when both bounds contain times", () => {
    const axis = timeAxis("hours", 1, start);
    expect(timelineStep({from: day},axis)).toBe(DAY);
    expect(timelineStep({from: timed, until: iso},axis)).toBe(DAY);
    expect(timelineStep({from: timed},axis)).toBe(15);
    const span = timelineSpan({from: timed});
    expect(adjustTimeline(span, "move", 22, 15)).toEqual({start: span.start+15,end:span.end+15});
  });
});

describe("timeline writes", () => {
  it("extends, moves and clamps inclusive date-only bounds", () => {
    const dates = {from: day};
    const span = timelineSpan(dates);
    expect(span.end).toBe((start+1)*DAY);
    expect(adjustTimeline(span, "end", -DAY * 4, DAY)).toEqual(span);
    const resized = adjustTimeline(span, "end", DAY*2, DAY);
    expect(timelineEdits(dates,resized,"a")?.[0].after).toEqual({...day,end:"2026-03-09"});
    expect(timelineEdits(dates,adjustTimeline(span,"move",DAY,DAY),"a")?.[0].after).toEqual({...day,start:"2026-03-08"});
  });
  it("preserves seconds and clock time across DST and rejects nonexistent instants", () => {
    const dates = {from:timed};
    const move = adjustTimeline(timelineSpan(dates), "move",DAY,DAY);
    expect(timelineEdits(dates,move,"a")?.[0].after).toEqual({...timed,start:"2026-03-08T09:30:07-04:00"});
    expect(timelineEdits(dates,adjustTimeline(move,"move",-7*60,15),"a")).toBeNull();
    const resize = adjustTimeline(timelineSpan(dates),"end",15,15);
    expect(timelineEdits(dates,resize,"a")?.[0].after).toEqual({...timed,end:"2026-03-07T10:45:07-05:00"});
  });
  it("keeps the two date cells separate and shifts each property's own range", () => {
    const dates = {from:{...day, end:"2026-03-09"}, until:iso};
    const span = timelineSpan(dates);
    expect(span.end).toBe(wallMinute(iso.start)+DAY);
    const move = adjustTimeline(span,"move",DAY,DAY);
    expect(timelineEdits(dates,move,"a","b")).toEqual([
      {propertyId:"a",before:dates.from,after:{...day,start:"2026-03-08",end:"2026-03-10"}},
      {propertyId:"b",before:iso,after:{...iso,start:"2026-03-12"}},
    ]);
  });
  it("keeps a missing second date blank on move but fills it when dragging an edge", () => {
    const dates = {from:day, until:null};
    const span = timelineSpan(dates);
    expect(timelineEdits(dates,adjustTimeline(span,"move",DAY,DAY),"a","b")?.[1].after).toBeNull();
    expect(timelineEdits(dates,adjustTimeline(span,"end",DAY,DAY),"a","b")?.[1].after).toEqual({...day,start:"2026-03-08"});
  });
});

import { describe, expect, it } from "vitest";
import {
  dateCellLabel, datePartsIn, makeDateDraft, readStoredDate, selectDay, storeDate, validDay, zonedDateTime,
} from "./date-draft";

const now = new Date("2026-12-23T17:10:00.000Z");
const empty = makeDateDraft(null, {}, now, "Asia/Shanghai");

describe("database and inline dates", () => {
  it("uses the selected zone's calendar day near midnight", () => {
    expect(empty.start).toBe("2026-12-24");
    expect(datePartsIn(now, "America/New_York")).toBe("2026-12-23T12:10");
    expect(datePartsIn(new Date("2026-12-31T16:00:00.000Z"), "Asia/Shanghai")).toBe("2027-01-01T00:00");
  });
  it("keeps legacy all-day cells compact and never invents an end date", () => {
    const value = readStoredDate({ start: "2024-02-29" });
    expect(value?.end).toBeUndefined();
    expect(storeDate(makeDateDraft(value, {}, now, "UTC"))).toEqual({ start: "2024-02-29" });
    expect(readStoredDate("2024-02-30")).toBeNull();
    expect(validDay("2025-02-29")).toBe(false);
    expect(validDay("2024-02-29")).toBe(true);
  });
  it("keeps a same-day end explicit, sorts reverse picks and validates typed ends", () => {
    const range = { ...empty, range: true };
    const pair = selectDay(range, "end", "2026-11-28");
    expect(storeDate(pair)).toEqual({ start:"2026-11-28", end:"2026-12-24", allDay:true });
    expect(storeDate({ ...pair, end: "2026-11-10" })).toBeNull();
    expect(makeDateDraft(readStoredDate(storeDate(range)), {}, now, "UTC").range).toBe(true);
  });
  it("saves wall time and the offset at each end across DST, rejecting a gap", () => {
    const zone = "America/New_York";
    expect(zonedDateTime("2026-03-08", "02:30", zone)).toBeNull();
    const value = storeDate({
      ...empty, range:true, timed:true, zone, start:"2026-03-07", end:"2026-03-09",
    });
    expect(value?.start).toBe("2026-03-07T09:00:00-05:00");
    expect(value?.end).toBe("2026-03-09T09:00:00-04:00");
    expect(readStoredDate(value)).toEqual(value);
  });
  it("formats without converting a local date through UTC", () => {
    const value = storeDate({ ...empty, timed:true, fromTime:"00:15" })!;
    expect(value.start).toBe("2026-12-24T00:15:00+08:00");
    expect(dateCellLabel(value, "en")).toBe("December 24, 2026 00:15");
    expect(dateCellLabel({ ...value, display:"iso" }, "fr")).toBe("2026-12-24 00:15");
  });
  it("rejects impossible times and zones without accepting invalid stored formats", () => {
    expect(zonedDateTime("2025-02-29", "10:50", "UTC")).toBeNull();
    expect(zonedDateTime("2026-03-01", "24:00", "UTC")).toBeNull();
    expect(zonedDateTime("2026-03-01", "00:00", "unknown")).toBeNull();
    expect(readStoredDate({start:"2026-03-01", display:"bad"})?.display).toBeUndefined();
    expect(storeDate({ ...empty, range:true, timed:true, fromTime:"16:00", toTime:"15:00" })).toBeNull();
  });
});

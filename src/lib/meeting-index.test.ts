import { describe, expect, it } from "vitest";
import {
  meetingGroups,
  meetingStatus,
  parseMeetingView,
  defaultMeetingView as defaults,
  type MeetingIndexEntry,
  type MeetingView,
} from "./meeting-index";

function row(
  id: string,
  createdAt: string,
  attrs: Partial<MeetingIndexEntry> = {},
): MeetingIndexEntry {
  return {
    id,
    title: id,
    createdAt,
    updatedAt: "2026-12-03T12:25:30.000Z",
    icon: null,
    parentId: null,
    speakers: [],
    transcribed: false,
    summarized: false,
    duration: 0,
    ...attrs,
  };
}
const entries = [
  row("Study", "2026-12-01T10:02:03.000Z"),
  row("Lecture", "2026-11-30T22:00:00.000Z", {
    speakers: ["Nina"],
    transcribed: true,
  }),
  row("Exam", "2026-10-22T15:10:10.000Z", {
    parentId: "p",
    transcribed: true,
    summarized: true,
  }),
];
function get(view: Partial<MeetingView>, query = "", zone = "UTC") {
  return meetingGroups(
    entries,
    { ...defaults, ...view },
    query,
    "en-US",
    (id) => (id ? "School" : "Private"),
    meetingStatus,
    zone,
  ).map(([key, items]) => [key, ...items.map((i) => i.id)]);
}
describe("meeting center", () => {
  it("groups by the local month and sorts by the chosen timestamp", () => {
    expect(get({}, "", "Asia/Shanghai")).toEqual([
      ["Dec 2026", "Study", "Lecture"],
      ["Oct 2026", "Exam"],
    ]);
    expect(get({ ascending: true })[1]).toEqual(["Nov 2026", "Lecture"]);
    expect(get({ group: "updated" })).toEqual([
      ["Dec 2026", "Study", "Lecture", "Exam"],
    ]);
  });
  it("searches title, speaker and notebook, with summary and transcript states", () => {
    expect(get({ group: "none" }, "niNa")).toEqual([["", "Lecture"]]);
    expect(get({ group: "folder" }, "school")).toEqual([["School", "Exam"]]);
    expect(get({ filter: "transcribed", group: "status" })).toEqual([
      ["transcribed", "Lecture"],
      ["summarized", "Exam"],
    ]);
    expect(get({ filter: "notes" }, "Study")).toEqual([["Dec 2026", "Study"]]);
    expect(get({ filter: "summarized" }, "lecture")).toEqual([]);
  });
  it("recovers saved views, pins title and preserves new fields after upgrades", () => {
    expect(parseMeetingView("{")).toEqual(defaults);
    const saved = parseMeetingView(
      JSON.stringify({
        columns: ["status", "x"],
        order: ["duration", "status", "title", "duration", "y"],
        group: "invalid",
        ascending: 1,
      }),
    );
    expect(saved.order.slice(0, 3)).toEqual(["title", "duration", "status"]);
    expect(saved.order).toHaveLength(defaults.order.length);
    expect(saved.columns).toEqual(["title", "status"]);
    expect(saved.group).toBe("created");
    expect(saved.ascending).toBe(false);
  });
});

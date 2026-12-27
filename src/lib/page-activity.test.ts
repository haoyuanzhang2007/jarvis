import { expect, it } from "vitest";
import { activityTime, activityLabel } from "./page-activity";

const now = new Date(2026, 8, 12, 12).getTime();
const before = (minutes: number) =>
  new Date(now - minutes * 60_000).toISOString();

it("shows the same age in the page label and the two activity rows", () => {
  expect(activityLabel(before(180), now, "zh-CN")).toBe("3 小时前编辑");
  expect(activityTime(before(180), now, "zh-CN")).toBe("3 小时前");
  expect(activityLabel(before(180), now, "en")).toBe("Edited 3h ago");
  expect(activityLabel(before(59), now, "en")).toBe("Edited 59m ago");
  expect(activityLabel(before(1440), now, "zh")).toBe("1 天前编辑");
  expect(activityLabel(before(-2), now, "zh")).toBe("刚刚编辑");
});
it("uses a short local date for older edits and names past years", () => {
  expect(activityLabel(new Date(2026, 8, 1).toISOString(), now, "en")).toBe(
    "Edited Sep 1",
  );
  expect(activityTime(new Date(2025, 7, 31).toISOString(), now, "en")).toBe(
    "Aug 31, 2025",
  );
  expect(activityLabel("invalid", now, "zh")).toBe("活动");
});

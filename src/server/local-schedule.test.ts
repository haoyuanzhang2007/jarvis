import { describe, expect, it, vi } from "vitest";
import { nextLocalWakeAt } from "./local-schedule";

const owner = { workspaceId: "lab", userId: "lin" };

function dates(task: number | null, alarm: number | null) {
  const template = vi.fn().mockResolvedValue(task === null ? null : { nextRunAt: new Date(task) });
  const pageReminder = vi.fn().mockResolvedValue(alarm === null ? null : { dueAt: new Date(alarm) });
  const db = {
    template: { findFirst: template },
    pageReminder: { findFirst: pageReminder },
  } as unknown as Parameters<typeof nextLocalWakeAt>[0];
  return { db, template, pageReminder };
}

describe("local workspace clock", () => {
  it.each([
    [null, null, null],
    [10, null, 10],
    [null, 20, 20],
    [10, 20, 10],
    [20, 10, 10],
    [80, 80, 80],
    [null, 0, 0],
  ])("uses the earliest due instant for %s and %s", async (task, alarm, expected) => {
    expect(await nextLocalWakeAt(dates(task, alarm).db, owner)).toBe(expected);
  });

  it("reads only dates for this owner's pending work on live pages", async () => {
    const { db, template, pageReminder } = dates(null, null);
    await nextLocalWakeAt(db, owner);
    const page = { workspaceId: "lab", deletedAt: null, isArchived: false };
    expect(template).toHaveBeenCalledWith({
      where: {
        createdById: "lin",
        recurrence: { not: null },
        nextRunAt: { not: null },
        paused: false,
        databasePage: { ...page, type: "DATABASE" },
        config: { path: ["localScheduleBy"], equals: "lin" },
      },
      select: { nextRunAt: true },
      orderBy: { nextRunAt: "asc" },
    });
    expect(pageReminder).toHaveBeenCalledWith({
      where: { userId: "lin", deliveredAt: null, page },
      select: { dueAt: true },
      orderBy: { dueAt: "asc" },
    });
  });
});

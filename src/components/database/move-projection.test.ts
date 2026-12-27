import { describe, expect, it } from "vitest";
import { reverseBoardMove } from "@/lib/board-move";
import { undoSchedule } from "@/lib/calendar-schedule";
import type { DBRow, DBView } from "./database-types";
import { movedRow, movedViews, type SavedMove } from "./move-projection";

const row: DBRow = {
  id: "row",
  title: "Report",
  icon: null,
  discussionCount: 2,
  propertyValues: [
    { propertyId: "category", value: { optionId: "blue" } },
    {
      propertyId: "due",
      value: { start: "2026-05-01", allDay: true, reminder: "morning" },
    },
  ],
};
const board: DBView = {
  id: "board",
  name: "Status",
  type: "BOARD",
  config: { groupByPropertyId: "category" },
};
const views = [board, { ...board, id: "second" }];
const date: SavedMove = {
  rowId: row.id,
  edits: [
    {
      propertyId: "due",
      before: { start: "2026-05-01", allDay: true },
      after: { start: "2026-05-01", end: "2026-05-04", allDay: true },
    },
  ],
};
const card: SavedMove = {
  rowId: row.id,
  viewId: board.id,
  fields: [
    {
      propertyId: "category",
      before: ["blue"],
      after: ["green"],
      multiple: false,
    },
  ],
  order: { before: [], after: ["other", "row"] },
};

describe("confirmed database moves", () => {
  it("removes the old date range on undo without erasing reminders or unrelated changes", () => {
    const resized = movedRow(row, date);
    expect(resized.propertyValues.at(-1)?.value).toEqual({
      ...date.edits[0].after,
      reminder: "morning",
    });
    const edited = { ...resized, title: "Renamed", discussionCount: 4 };
    expect(
      movedRow(edited, { rowId: row.id, edits: undoSchedule(date.edits) }),
    ).toEqual({ ...row, title: edited.title, discussionCount: 4 });
    expect(movedViews(views, date)).toBe(views);
    expect(movedRow(row, { ...date, rowId: "other" })).toBe(row);
  });

  it("applies and undoes a card placement only in the affected view", () => {
    const placed = movedViews(views, card);
    expect(placed[0].config).toEqual({
      ...board.config,
      itemOrder: card.order?.after,
    });
    expect(placed[1]).toBe(views[1]);
    const changed = movedRow(row, card);
    expect(changed.propertyValues.at(-1)?.value).toEqual({ optionId: "green" });
    const undo = { ...reverseBoardMove(card), viewId: board.id };
    expect(movedViews(placed, undo)).toEqual(views);
    expect(movedRow(changed, undo).propertyValues).toEqual(
      expect.arrayContaining(row.propertyValues),
    );
  });

  it("clears an unassigned or unscheduled field instead of writing a null property", () => {
    const dropped = movedRow(row, {
      ...card,
      fields: [{ ...card.fields[0], after: [] }],
    });
    expect(
      movedRow(dropped, { ...date, edits: [{ ...date.edits[0], after: null }] })
        .propertyValues,
    ).toEqual([]);
  });
});

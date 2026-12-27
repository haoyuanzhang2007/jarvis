import { newSelection, type BoardChange } from "@/lib/board-move";
import { updatedDateValue, type DateEdit } from "@/lib/calendar-schedule";
import type { DBRow, DBView } from "./database-types";
import { updateLoadedCell } from "./loaded-rows";

export type SavedMove =
  | { rowId: string; edits: DateEdit[] }
  | {
      rowId: string;
      viewId: string;
      fields: BoardChange["fields"];
      order?: BoardChange["order"];
    };

/** Only patch the committed fields. Keep concurrent title and comment edits. */
export function movedRow(row: DBRow, move: SavedMove): DBRow {
  if (row.id !== move.rowId) return row;
  if ("edits" in move) {
    return move.edits.reduce((current, { propertyId, after }) => {
      const previous = current.propertyValues.find(
        (cell) => cell.propertyId === propertyId,
      )?.value;
      return updateLoadedCell(
        current,
        row.id,
        propertyId,
        after && updatedDateValue(previous, after),
      );
    }, row);
  }
  return move.fields.reduce(
    (current, field) =>
      updateLoadedCell(current, row.id, field.propertyId, newSelection(field)),
    row,
  );
}

export function movedViews(views: DBView[], move: SavedMove) {
  if (!("order" in move) || !move.order) return views;
  const { after } = move.order;
  return views.map((view) => {
    if (view.id !== move.viewId) return view;
    const config: NonNullable<DBView["config"]> & { itemOrder?: string[] } = {
      ...view.config,
    };
    if (after.length) config.itemOrder = after;
    else delete config.itemOrder;
    return { ...view, config };
  });
}

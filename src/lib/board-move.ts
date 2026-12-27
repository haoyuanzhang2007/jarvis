import { inViewOrder } from "./view-order";

export type BoardFieldChange = {
  propertyId: string;
  before: string[];
  after: string[];
  multiple: boolean;
};
export type BoardChange = {
  rowId: string;
  fields: BoardFieldChange[];
  order?: { before: string[]; after: string[] };
};
export type BoardDrop = Omit<BoardChange, "order"> & { placed?: string[] };

export function selectedIds(value: unknown): string[] {
  const cell = value as { optionIds?: string[]; optionId?: string } | null;
  const ids = Array.isArray(cell?.optionIds) ? cell.optionIds :
    Array.isArray(value) ? value : [typeof value === "string" ? value : cell?.optionId];
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && !!id))];
}

export function sameIds(before: readonly string[], after: readonly string[]) {
  return before.length === after.length && before.every((id, i) => after[i] === id);
}

/** A drag from a tag column only replaces that tag. Dropping into the
 * unassigned column explicitly clears all assignments on that axis. */
export function changeAxis(
  property: { id: string; type: string }, value: unknown,
  source: string | null, destination: string | null,
): BoardFieldChange | undefined {
  if (source === destination) return;
  const multiple = property.type === "MULTI_SELECT";
  const before = selectedIds(value);
  const after = !destination ? [] : multiple
    ? [...new Set([...before.filter(id => id !== source), destination])]
    : [destination];
  if (!sameIds(before, after)) return { propertyId: property.id, multiple, before, after };
}

export function newSelection(field: BoardFieldChange) {
  if (!field.after.length) return null;
  return field.multiple ? { optionIds: field.after } : { optionId: field.after[0] };
}

export function reverseBoardMove(change: BoardChange): BoardChange {
  const flip = <T extends { before: string[]; after: string[] }>(item: T) =>
    ({ ...item, before: item.after, after: item.before });
  return { rowId: change.rowId, fields: change.fields.map(flip), ...(change.order && { order: flip(change.order) }) };
}

/** Position in the receiving column is a gap, not another row's index.
 * Preserve the interleaved slots of all unrelated columns. */
export function placeCard(
  ids: string[], destination: string[], rowId: string, gap: number,
): string[] | undefined {
  if (!ids.includes(rowId) || gap < 0 || gap > destination.length || !Number.isInteger(gap)) return;
  const members = new Set([...destination, rowId]);
  const reordered = destination.filter(id => id !== rowId);
  const source = destination.indexOf(rowId);
  reordered.splice(source !== -1 && source < gap ? gap - 1 : gap, 0, rowId);
  if (reordered.length !== members.size || ids.filter(id => members.has(id)).length !== members.size) return;
  let slot = 0;
  const result = ids.map(id => members.has(id) ? reordered[slot++] : id);
  return sameIds(ids, result) ? undefined : result;
}

export function previewDrop<T extends { id: string; propertyValues: { propertyId: string; value: unknown }[] }>(
  rows: T[], move: BoardDrop,
): T[] {
  const result = rows.map(row => {
    if (!move.fields.length || row.id !== move.rowId) return row;
    const values = row.propertyValues.filter(cell => !move.fields.some(field => field.propertyId === cell.propertyId));
    for (const field of move.fields) values.push({ propertyId: field.propertyId, value: newSelection(field) });
    return { ...row, propertyValues: values };
  });
  return inViewOrder(result, move.placed);
}

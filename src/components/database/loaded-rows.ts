import type { DBRow } from "./database-types";

/** Only commit the edited value. An unrelated update to the row's title,
 * a second property or the comment flags may already have landed. */
export function updateLoadedCell(
  row: DBRow,
  id: string,
  propertyId: string,
  value: unknown,
) {
  if (row.id !== id) return row;
  const propertyValues = row.propertyValues.filter(
    (cell) => cell.propertyId !== propertyId,
  );
  if (value !== null && value !== undefined)
    propertyValues.push({ propertyId, value });
  return { ...row, propertyValues };
}

export type RowBoundary = Pick<DBRow, "id" | "position">;
function compareRows(a: RowBoundary, b: RowBoundary) {
  return (
    (a.position ?? 0) - (b.position ?? 0) ||
    (a.id === b.id ? 0 : a.id < b.id ? -1 : 1)
  );
}

/** Reconcile a completed database read with a potentially newer local row.
 * A removed or moved row is absent from the authorized response. Undefined
 * snapshots are specific restored/created rows or a displaced window boundary,
 * never permission to append arbitrary records to a filtered table. */
export function mergeLoadedRows(
  current: DBRow[],
  requested: ReadonlyMap<string, DBRow | undefined>,
  result: readonly DBRow[],
  hasMore = false,
  through?: RowBoundary,
): DBRow[] {
  const received = new Map(result.map((row) => [row.id, row]));
  let changed = false;
  let reorder = false;
  const next: DBRow[] = [];
  for (const row of current) {
    const saved = received.get(row.id);
    received.delete(row.id);
    if (requested.get(row.id) !== row) {
      next.push(row);
      continue;
    }
    changed = true;
    if (saved) {
      if (row.position !== saved.position) reorder = true;
      next.push(saved);
    }
  }
  const last = through ?? current.at(-1);
  for (const item of received.values()) {
    if (!requested.has(item.id) || requested.get(item.id) !== undefined)
      continue;
    // A new row outside the loaded range is available via its peek. Let
    // Load more return it in order instead of jumping over unseen rows.
    if (hasMore && (!last || compareRows(item, last) > 0)) continue;
    changed = true;
    reorder = true;
    next.push(item);
  }
  if (reorder) next.sort(compareRows);
  return changed ? next : current;
}

export type LoadedWindow = {
  head: DBRow[];
  rows: DBRow[];
  peekId: string | undefined;
  hasMore: boolean;
  through?: RowBoundary;
};

/** Decide which rows can be affected before making a server call. */
export function planRowRefresh(
  databaseId: string,
  window: LoadedWindow,
  ids: readonly string[],
  membership?: string,
) {
  const changed = new Set(ids);
  const entire = changed.has(databaseId);
  const structural = membership === databaseId;
  const refreshHead =
    structural || entire || window.head.some((r) => changed.has(r.id));
  const tail = new Set<string>();
  for (const item of window.rows) {
    if (entire || changed.has(item.id)) tail.add(item.id);
  }
  if (window.peekId && changed.has(window.peekId)) tail.add(window.peekId);
  if (structural && window.through) for (const id of changed) tail.add(id);
  return { refreshHead, tail };
}

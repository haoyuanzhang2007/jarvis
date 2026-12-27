/** The visible database at Send. No row text or answers in the bridge. */
export type DesktopView = {
  databaseId: string;
  viewId: string;
  peekId: string | null;
  selected: string[];
  rowIds: string[];
  partial: boolean;
  selectionIncomplete?: boolean;
  weekStart: number;
  locale: string;
};

type Selection = Pick<DesktopView, "databaseId" | "viewId" | "peekId" | "selected" | "selectionIncomplete">;
const listeners = new Set<() => void>();
let current: { view: DesktopView; clear?: () => void } | undefined;
let selection: Selection | undefined;
let scheduled = false;

// A view recomputes its visible order on every keystroke. Only notify chat
// when the selection or peek actually changes, coalescing React cleanup and
// re-registration during the same commit.
function publishSelection() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    const view = current?.view;
    if (
      view === selection ||
      (view &&
        selection &&
        view.databaseId === selection.databaseId &&
        view.viewId === selection.viewId &&
        view.peekId === selection.peekId &&
        view.selectionIncomplete === selection.selectionIncomplete &&
        view.selected.length === selection.selected.length &&
        view.selected.every((id, i) => id === selection?.selected[i]))
    )
      return;
    selection = view
      ? {
          databaseId: view.databaseId,
          viewId: view.viewId,
          peekId: view.peekId,
          selected: view.selected,
          selectionIncomplete: view.selectionIncomplete,
        }
      : undefined;
    for (const fn of listeners) fn();
  });
}

export function exposeView(view: DesktopView, clear?: () => void) {
  const entry = { view, clear };
  current = entry;
  publishSelection();
  return () => {
    if (current !== entry) return;
    current = undefined;
    publishSelection();
  };
}
export function activeDatabase(databaseId: string | null | undefined) {
  return current?.view.databaseId === databaseId ? current?.view : undefined;
}
export function subscribeView(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function activeRowSelection(databaseId: string | null | undefined) {
  return selection?.databaseId === databaseId ? selection : undefined;
}
export function clearSelectedRows(pick: Selection) {
  const view = current?.view;
  if (
    selection === pick &&
    view &&
    view.databaseId === pick.databaseId &&
    view.viewId === pick.viewId &&
    view.selected.length === pick.selected.length &&
    view.selected.every((id, i) => id === pick.selected[i])
  )
    current?.clear?.();
}

export type ScopedView = DesktopView & { name: string; type: string };

/** When a table has more than 1,000 displayed rows, keep all the rows that
 * the user actually selected in view order. Never silently narrow a request. */
export function visibleRowSnapshot(
  rows: readonly { id: string }[],
  selectedIds: readonly string[],
  hasMore: boolean,
) {
  const chosen = new Set(selectedIds);
  const selected = rows.filter((row) => chosen.has(row.id)).map((row) => row.id);
  let remaining = Math.max(0, 1000 - selected.length);
  const rowIds: string[] = [];
  for (const { id } of rows) {
    if (rowIds.length === 1000) break;
    if (chosen.has(id)) rowIds.push(id);
    else if (remaining > 0) {
      remaining--;
      rowIds.push(id);
    }
  }
  return {
    selected,
    rowIds,
    partial: hasMore || rowIds.length < rows.length,
    selectionIncomplete: selected.length > 1000,
  };
}

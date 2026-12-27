import { Plugin } from "@tiptap/pm/state";
import { columnResizingPluginKey, TableMap } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import { editTable } from "./simple-table";
import { moveDivider } from "@/lib/fit-columns";

const MINIMUM = 48;

// Round boundaries, not individual widths. Four equal 175.75px columns
// have 703px available between them, not 704.
function renderedWidths(table: HTMLTableElement, columns: HTMLElement[]) {
  // WebKit returns a zero rect for <col>. Use an unmerged row when
  // available, or its layout width if every row has merged cells.
  const row = Array.from(table.rows).find(row => row.cells.length === columns.length);
  let total = 0;
  return columns.map((col, i) => {
    const start = Math.round(total);
    total += row?.cells[i].getBoundingClientRect().width || col.getBoundingClientRect().width || col.offsetWidth;
    return Math.max(MINIMUM, Math.round(total) - start);
  });
}

/** Keep ProseMirror's hover decoration and merged-cell hit testing. Replace
 * its independent column preview with one bounded preview, then commit all
 * affected columns together. Moving the pointer never dispatches an edit. */
export function tableDividerPlugin() {
  let cancel: ((destroy?: boolean) => void) | undefined;

  function start(view: EditorView, event: MouseEvent) {
    if (!view.editable || view.composing || event.button !== 0 || event.defaultPrevented) return false;
    const handle = columnResizingPluginKey.getState(view.state)?.activeHandle;
    if (handle == null || handle < 0 || !(event.target instanceof Element)) return false;
    const table = event.target.closest("table");
    const win = view.dom.ownerDocument.defaultView;
    if (!table || !win || !table.parentElement?.classList.contains("tableWrapper")) return false;
    const cell = view.state.doc.resolve(handle);
    if (cell.depth < 2 || !cell.nodeAfter) return false;
    const node = cell.node(-1), pos = cell.before(-1);
    if (node.type.spec.tableRole !== "table" || view.nodeDOM(pos) !== table.parentElement) return false;
    const map = TableMap.get(node);
    const index = map.colCount(handle - pos - 1) + cell.nodeAfter.attrs.colspan - 1;
    const cols = Array.from(table.querySelectorAll<HTMLElement>(":scope > colgroup > col"));
    if (cols.length !== map.width || !cols[index]) return false;
    const widths = renderedWidths(table, cols);
    const original = cols.map(col => col.style.width);
    const width = table.style.width;
    const direction = getComputedStyle(table).direction === "rtl" ? -1 : 1;
    const last = index === widths.length - 1;
    const fitted = !last && (node.attrs.fitToWidth === true || !width);
    const first = event.clientX;
    let offset = 0;
    let next = widths;

    const preview = (x: number) => {
      const delta = Math.round(direction * (x - first));
      if (offset === delta) return;
      offset = delta;
      next = moveDivider(widths, index, delta);
      next.forEach((n, i) => {
        if (cols[i].style.width !== n + "px") cols[i].style.width = n + "px";
      });
      if (last) table.style.width = next.reduce((sum, n) => sum + n, 0) + "px";
    };
    const move = (e: MouseEvent) => { e.preventDefault(); preview(e.clientX); };
    const release = (e: MouseEvent) => { preview(e.clientX); finish(true); };
    const stop = () => finish(false);
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      stop();
    };
    const finish = (commit: boolean, destroy = false) => {
      cancel = undefined;
      win.removeEventListener("mousemove", move, true);
      win.removeEventListener("mouseup", release, true);
      win.removeEventListener("blur", stop);
      win.removeEventListener("keydown", key, true);
      cols.forEach((col, i) => { col.style.width = original[i]; });
      table.style.width = width;
      if (destroy || view.isDestroyed) return;
      const changed = commit && view.editable && widths[index] !== next[index];
      const tr = changed && editTable(view.state, { node, pos, axis: "column", index },
        { action: "resize", widths: next, fitted });
      view.dispatch((tr || view.state.tr).setMeta(columnResizingPluginKey, { setHandle: -1 }));
    };

    event.preventDefault();
    cancel?.();
    cancel = (destroy) => finish(false, destroy);
    view.dispatch(view.state.tr.setMeta(columnResizingPluginKey,
      { setDragging: { startX: first, startWidth: widths[index] } }));
    win.addEventListener("mousemove", move, true);
    win.addEventListener("mouseup", release, true);
    win.addEventListener("blur", stop);
    win.addEventListener("keydown", key, true);
    return true;
  }

  return new Plugin({
    props: { handleDOMEvents: { mousedown: start } },
    view: () => ({ destroy: () => cancel?.(true) }),
  });
}

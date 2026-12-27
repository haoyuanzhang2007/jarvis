import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { TableMap } from "@tiptap/pm/tables";
import { fitColumns, lineMeasure } from "@/lib/fit-columns";

// TableMap offsets include the row's opening token. A cell from the row
// above may occupy one or several columns before the next cell in this row.
function visitCells(table: PMNode, visit: (cell: PMNode, start: number, end: number, row: number) => void) {
  const map = TableMap.get(table);
  table.forEach((row, rowOffset, r) => {
    let col = 0;
    row.forEach((cell, offset) => {
      while (col < map.width && map.map[r * map.width + col] !== rowOffset + 1 + offset) col++;
      const end = Math.min(map.width, col + cell.attrs.colspan);
      if (end > col) visit(cell, col, end, r);
      col = end;
    });
  });
}

/** Measure only on explicit Fit. A merged heading contributes a share of
 * its natural width to each column, even across row spans. */
export function fitTableWidths(
  table: PMNode, available: number, measure: (cell: PMNode) => number, minimum = 48,
) {
  const needs = Array<number>(TableMap.get(table).width).fill(minimum);
  visitCells(table, (cell, start, end) => {
    const share = measure(cell) / (end - start);
    for (let i = start; i < end; i++) needs[i] = Math.max(needs[i], share);
  });
  return fitColumns(available, needs, minimum);
}

/** Use native cell attributes so every row, including a newly promoted
 * header, retains the same widths across a save, drag, copy or reorder. */
export function sizedTable(table: PMNode, widths: number[], fitted = true): PMNode | null {
  const map = TableMap.get(table);
  if (map.problems || widths.length !== map.width || !widths.every(n => Number.isSafeInteger(n) && n >= 48)) return null;
  const rows = Array.from({ length: map.height }, (): PMNode[] => []);
  visitCells(table, (cell, start, end, row) => {
    const colwidth = widths.slice(start, end);
    const same = colwidth.every((px, i) => cell.attrs.colwidth?.[i] === px);
    rows[row].push(same ? cell : cell.type.create({ ...cell.attrs, colwidth }, cell.content, cell.marks));
  });
  const content = rows.map((cells, i) => table.child(i).copy(Fragment.fromArray(cells)));
  return table.type.create({ ...table.attrs, fitToWidth: fitted || null }, content, table.marks);
}

function cellText(cell: PMNode) {
  return cell.textBetween(0, cell.content.size, "\n", leaf => {
    if (leaf.type.name === "hardBreak") return "\n";
    return String(leaf.attrs.label || leaf.attrs.latex || leaf.attrs.alt || "  ");
  });
}

export function measureTable(table: PMNode, wrapper: HTMLElement) {
  // A manually widened table may already protrude into the page margin.
  const parent = wrapper.parentElement;
  const style = parent && getComputedStyle(parent);
  const padding = style ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) : 0;
  const available = (parent?.clientWidth || wrapper.clientWidth) - (padding || 0);
  const measure = new Map<string, (text: string) => number>();
  return fitTableWidths(table, available - 1, cell => {
    const tag = cell.type.spec.tableRole === "header_cell" ? "th" : "td";
    let line = measure.get(tag);
    if (!line) {
      line = lineMeasure(wrapper.querySelector(tag + " p") || wrapper);
      measure.set(tag, line);
    }
    // Two 9px paddings, collapsed border and a little rounding room.
    return line(cellText(cell)) + 22;
  });
}

/** Restore the saved pixels immediately. If available space changes, adjust
 * only the view. Never measure text, save or add history on open or resize. */
export class FittedTable {
  private width = 0;
  private frame = 0;
  private observer = new ResizeObserver(([entry]) => {
    const width = Math.floor(entry.contentRect.width);
    if (width <= 0 || width === this.width) return;
    this.width = width;
    // Row heights also change. Don't resize the observed wrapper in the
    // middle of a ResizeObserver delivery.
    if (!this.frame) this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.layout();
    });
  });

  constructor(
    private wrapper: HTMLElement, private table: HTMLTableElement, private cols: Element, private minimum: number,
  ) {
    wrapper.dataset.fitWidth = "";
    this.observer.observe(wrapper);
  }

  private saved: number[] = [];
  update(node: PMNode) {
    this.saved = [];
    node.firstChild?.forEach(cell => {
      for (let i = 0; i < cell.attrs.colspan; i++) this.saved.push(cell.attrs.colwidth?.[i] || this.minimum);
    });
    this.layout();
  }

  private layout() {
    const saved = this.saved;
    const widths = this.width && this.width - 1 !== saved.reduce((a, b) => a + b, 0)
      ? fitColumns(this.width - 1, saved, this.minimum) : saved;
    this.table.style.width = "100%";
    this.table.style.minWidth = (widths.length * this.minimum + 1) + "px";
    widths.forEach((width, i) => {
      const col = this.cols.children[i] as HTMLElement | undefined;
      if (col && col.style.width !== width + "px") col.style.width = width + "px";
    });
  }

  destroy() {
    this.observer.disconnect();
    cancelAnimationFrame(this.frame);
    delete this.wrapper.dataset.fitWidth;
  }
}

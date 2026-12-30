import { NodeSelection, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { CellSelection, nextCell } from "@tiptap/pm/tables";
import { bandSelection, currentCell, liveTable } from "./simple-table";
import { WholeBlockSelection } from "./whole-block-selection";

export const insertedTable = "jarvis:inserted-table";

// Resolve the id after BlockIds runs. Don't select an enclosing column,
// callout or table when a table was inserted inside another block.
export function createdTableId(state: EditorState, tr: Transaction): string | null {
  if (!tr.getMeta(insertedTable) || !tr.docChanged || !state.selection.empty) return null;
  const { $from } = state.selection;
  if ($from.depth !== 4 || $from.node(1).type.spec.tableRole !== "table") return null;
  return $from.node(1).attrs.id || null;
}

export function editingSimpleCell({ selection }: EditorState) {
  const { $from, $to } = selection;
  return selection instanceof TextSelection && $from.sameParent($to) && $from.depth >= 4 &&
    $from.parent.type.name === "paragraph" && ["cell", "header_cell"].includes($from.node(-1).type.spec.tableRole);
}

/** A single selected cell edits at the end, without replacing its text.
 * On a newly inserted table allow typing immediately, including an IME or
 * a pasted grid. Never apply that convenience to a multi-block selection. */
export function tableInputCursor(state: EditorState) {
  const s = state.selection;
  if (s instanceof CellSelection && s.$anchorCell.pos === s.$headCell.pos) {
    const cell = s.$headCell.nodeAfter;
    if (!cell) return null;
    const end = s.$headCell.pos + cell.nodeSize - 1;
    const cursor = Selection.findFrom(state.doc.resolve(end), -1, true);
    return cursor instanceof TextSelection && cursor.from > s.$headCell.pos ? cursor : null;
  }
  if (s instanceof WholeBlockSelection && s.justInserted && s.$from.nodeAfter?.type.spec.tableRole === "table" &&
      s.$from.nodeAfter.nodeSize === s.to - s.from && s.resume instanceof TextSelection &&
      s.resume.empty && s.resume.from > s.from && s.resume.from < s.to) return s.resume;
  return null;
}

/** Escape steps from editing text to a cell to a row. Returning null
 * for a complete band lets the page select the table as a normal block. */
export function tableKeySelection(state: EditorState, key: string): Selection | null {
  const s = state.selection;
  if (key === "Escape") {
    if (editingSimpleCell(state)) return CellSelection.create(state.doc, s.$from.before(-1));
    if (!(s instanceof CellSelection)) return null;
    const here = currentCell(state);
    if (!here) return null;
    if (s.isRowSelection() || s.isColSelection() && s.$anchorCell.pos !== s.$headCell.pos) {
      // A nested table must never select the containing callout/column.
      return state.doc.resolve(here.pos).depth ? NodeSelection.create(state.doc, here.pos) : null;
    }
    const rect = liveTable(state.doc, here.pos);
    if (rect) return bandSelection(state.doc, rect, "row", here.head.top);
  }
  if (key === "Enter" && s instanceof NodeSelection && s.node.type.spec.tableRole === "table") {
    const start = Selection.findFrom(s.$from, 1, true);
    if (start && start.from < s.to) return TextSelection.create(state.doc, start.$from.end());
  }
  if (!(s instanceof CellSelection)) return null;
  if (key === "Enter") return tableInputCursor(state);
  if (key !== "ArrowLeft" && key !== "ArrowRight" && key !== "ArrowUp" && key !== "ArrowDown") return null;
  const axis = key === "ArrowLeft" || key === "ArrowRight" ? "horiz" : "vert";
  const dir = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  const next = nextCell(s.$headCell, axis, dir);
  if (!next) return s;
  if (s.isRowSelection() && axis === "vert" && s.$anchorCell.pos !== s.$headCell.pos)
    return CellSelection.rowSelection(next);
  if (s.isColSelection() && axis === "horiz" && s.$anchorCell.pos !== s.$headCell.pos)
    return CellSelection.colSelection(next);
  return new CellSelection(next);
}

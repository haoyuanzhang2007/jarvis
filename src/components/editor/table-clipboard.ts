import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Slice, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { Selection, type EditorState, type Transaction } from "@tiptap/pm/state";
import {
  CellSelection, TableMap, __clipCells, __insertCells, __pastedCells,
} from "@tiptap/pm/tables";
import { normalizePasteHtml } from "@/lib/paste";
import { inferHeaderRow } from "@/lib/paste-matrix";
import { csvToMatrix } from "@/lib/serialize";
import { continueAfterBlock } from "./line-edit";
import { cleanClipboardHtml } from "./page-editor-clipboard";
import { canReorder, currentCell, isHeader } from "./simple-table";
import { replacesBlocks } from "./block-target";

function textTable(schema: Schema, matrix: string[][], header: boolean, id?: string) {
  const { table, tableRow, tableHeader, tableCell, paragraph, hardBreak } = schema.nodes;
  return table.create({ id }, matrix.map((row, i) => {
    const type = i === 0 && header ? tableHeader : tableCell;
    return tableRow.create(null, row.map(text => {
      const content: PMNode[] = [];
      text.split("\n").forEach((line, index) => {
        if (index) content.push(hardBreak.create());
        if (line) content.push(schema.text(line));
      });
      return type.create(null, paragraph.create(null, content));
    }));
  }));
}

/** Consume a complete pipe row only. Explicitly enter the first body cell
 * instead of letting the replacement map the old cursor to the last one. */
export function insertPipeTable(state: EditorState, range: { from: number; to: number }, cells: string[]) {
  if (!cells.length || !state.schema.nodes.table) return null;
  const $from = state.doc.resolve(range.from);
  const parent = $from.parent;
  if (parent.type !== state.schema.nodes.paragraph || $from.parentOffset || range.to !== $from.end() ||
      currentCell(state)) return null;
  const index = $from.index(-1);
  if (!$from.node(-1).canReplaceWith(index, index + 1, state.schema.nodes.table)) return null;
  const table = textTable(state.schema, [cells, cells.map(() => "")], true, parent.attrs.id);
  const at = $from.before();
  const tr = state.tr.replaceWith(at, $from.after(), table);
  const body = at + 1 + table.firstChild!.nodeSize;
  return tr.setSelection(Selection.near(tr.doc.resolve(body), 1)).setStoredMarks([]).scrollIntoView();
}

/** Require actual tab-separated columns. A comma in prose, an indented
 * outline or a ragged set of lines must not silently become a grid. */
function spreadsheet(state: EditorState, raw: string, inside: boolean) {
  if (!raw.includes("\t")) return null;
  const text = raw.replace(/\r\n?/g, "\n");
  const unquoted = text.replace(/(^|[\t\n])"(?:[^"]|"")*"(?=\t|\n|$)/g, "$1x");
  if (unquoted.includes('"') || unquoted.includes("\n\n")) return null;
  let data: string[][];
  try {
    data = csvToMatrix(text, "\t", true, 10_000);
  } catch {
    return null;
  }
  const width = data[0]?.length ?? 0;
  if (width < 2 || (!inside && data.length < 2) || data.some(row => row.length !== width) ||
      (!inside && data.every(row => !row[0].trim()))) return null;
  return textTable(state.schema, data, !inside && inferHeaderRow(data));
}

function htmlGrid(state: EditorState, html: string) {
  const { blocks } = normalizePasteHtml(cleanClipboardHtml(html).html);
  if (blocks.length !== 1 || blocks[0].type !== "table") return null;
  try {
    const node = state.schema.nodeFromJSON(blocks[0]);
    node.check();
    return node;
  } catch {
    return null;
  }
}

/** Fill a grid with the table plugin's own span, expansion and rectangular
 * selection logic. Header positions and widths belong to the destination. */
export function fillCells(state: EditorState, source: PMNode): Transaction | null {
  const here = currentCell(state);
  if (!here || source.type.spec.tableRole !== "table" ||
      (!state.selection.empty && !(state.selection instanceof CellSelection))) return null;
  let area = __pastedCells(new Slice(Fragment.from(source), 0, 0));
  if (!area?.width || !area.height) return null;
  const { box, node: target } = here;
  if (state.selection instanceof CellSelection) {
    area = __clipCells(area, box.right - box.left, box.bottom - box.top);
  }
  if (canReorder(source) && canReorder(target)) {
    const header = isHeader(target, "row"), side = isHeader(target, "column");
    const { tableHeader, tableCell } = state.schema.nodes;
    area.rows = area.rows.map((row, y) => Fragment.fromArray(row.content.map((cell, x) => {
      const r = y + box.top, c = x + box.left;
      const old = target.maybeChild(r)?.maybeChild(c);
      const type = old?.type ?? ((r === 0 && header) || (c === 0 && side) ? tableHeader : tableCell);
      const attrs = old?.attrs ?? { colwidth: target.firstChild?.maybeChild(c)?.attrs.colwidth ?? null };
      return type.create(attrs, cell.content);
    })));
  }
  let result: Transaction | null = null;
  __insertCells(state, tr => {
    // When a paste grows the table downward, the plugin creates blank
    // cells left/right of the pasted range with no manual column widths.
    const table = tr.doc.nodeAt(here.pos)!;
    for (const issue of TableMap.get(table).problems ?? []) {
      if (issue.type === "colwidth mismatch") {
        tr.setNodeAttribute(here.pos + 1 + issue.pos, "colwidth", issue.colwidth);
      }
    }
    result = closeHistory(tr);
  }, here.pos + 1, box, area);
  return result;
}

export function pasteTable(state: EditorState, raw: string, html: string) {
  const isHtmlTable = /<table\b/i.test(html);
  if (!state.schema.nodes.table || !(raw.includes("\t") || isHtmlTable)) return null;
  const { $from, empty } = state.selection;
  const inside = !!currentCell(state);
  const blocks = replacesBlocks(state.selection);
  if (!inside && !blocks && (!empty || $from.depth !== 1 || $from.parent.type.name !== "paragraph" ||
      $from.parent.content.size)) return null;
  const source = isHtmlTable ? htmlGrid(state, html) :
    !html ? spreadsheet(state, raw, inside) : null;
  if (!source) return null;
  let tr: Transaction | null;
  if (inside) {
    tr = fillCells(state, source);
  } else if (blocks) {
    tr = closeHistory(state.tr).replaceWith(state.selection.from, state.selection.to, source);
    continueAfterBlock(tr, state.selection.from);
  } else {
    const table = source.type.create({ ...source.attrs, id: $from.parent.attrs.id }, source.content);
    tr = closeHistory(state.tr).replaceWith($from.before(), $from.after(), table);
    continueAfterBlock(tr, $from.before());
  }
  return tr?.setMeta("paste", true).setMeta("preventAutolink", true).scrollIntoView() ?? null;
}

/** Clipboard text for spreadsheets. HTML still carries rich cells. */
export function cellSelectionText(state: EditorState) {
  if (!(state.selection instanceof CellSelection)) return "";
  const here = currentCell(state);
  if (!here) return "";
  const { box, node: table } = here;
  const map = TableMap.get(table);
  const rows: string[] = [];
  for (let r = box.top; r < box.bottom; r++) {
    const row: string[] = [];
    for (let c = box.left; c < box.right; c++) {
      const index = r * map.width + c;
      const at = map.map[index];
      const covered = (c && at === map.map[index - 1]) || (r && at === map.map[index - map.width]);
      const cell = covered ? null : table.nodeAt(at);
      const value = cell
        ? cell.textBetween(0, cell.content.size, "\n", n => n.type.name === "hardBreak" ? "\n" : n.attrs.url ?? "")
        : "";
      row.push(/[\t\n\r"]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value);
    }
    rows.push(row.join("\t"));
  }
  return rows.join("\n");
}

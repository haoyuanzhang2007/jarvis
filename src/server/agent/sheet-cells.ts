import { z } from "zod";
import { check, str, type Args } from "./common";
import type { Extraction } from "./reader";

const ref = /^([A-Z]{1,3})([1-9]\d{0,6})$/;
const edits = z
  .array(
    z
      .object({
        cell: z.string().trim().toUpperCase().regex(ref),
        from: z.string().max(32767),
        to: z.union([z.string().max(32767), z.number().finite(), z.boolean()]),
      })
      .strict(),
  )
  .min(1)
  .max(100);
export type SheetUpdate = z.infer<typeof edits>[number];
const missing =
  "Choose a visible worksheet and use cell addresses from read_file_cells.";
const stale =
  "That cell does not match the value supplied. Check it with read_file_cells.";
export const shown = (value: SheetUpdate["to"]) =>
  typeof value === "boolean" ? (value ? "TRUE" : "FALSE") : String(value);

export function sheetUpdates(input: unknown) {
  const result = edits.safeParse(input);
  check(
    result.success,
    "Provide 1 to 100 cell updates with cell, from (the exact displayed text) and to.",
  );
  const seen = new Set<string>();
  for (const update of result.data) {
    check(!seen.has(update.cell), "Only one update is allowed per cell.");
    seen.add(update.cell);
    const value = shown(update.to);
    check(
      !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(value) &&
        Buffer.from(value).toString() === value,
      "Provide a plain text or numeric cell value.",
    );
  }
  return result.data;
}

function coordinate(cell: string) {
  const m = ref.exec(cell);
  check(m, missing);
  const row = Number(m[2]),
    col = [...m[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  check(row <= 1048576 && col <= 16384, missing);
  return { row, col };
}
function address(row: number, col: number) {
  let letters = "";
  while (col > 0) {
    col--;
    letters = String.fromCharCode(65 + (col % 26)) + letters;
    col = Math.floor(col / 26);
  }
  return letters + row;
}

type Cell = { from: number; to: number; value: string; quoted: boolean };
type Grid = Map<string, Cell>;
type Sheet = NonNullable<Extraction["tables"]>[number];
const malformed =
  "This is not a rectangular CSV or TSV with standard delimiters.";

/** Keep the spelling of untouched records, quotes, multiline fields, a BOM
 * and even mixed CRLF/LF endings. Never serialize the entire input grid. */
function delimited(text: string, separator: string) {
  const grid: Grid = new Map();
  let at = text.startsWith("\uFEFF") ? 1 : 0,
    row = 1,
    col = 1;
  const end = (c: string) => c === "\r" || c === "\n" || c === separator;
  while (at < text.length || col > 1) {
    check(
      grid.size < 100000 && col <= 16384,
      "Limit the spreadsheet to 100,000 cells.",
    );
    const from = at;
    const quoted = text[at] === '"';
    let value;
    if (quoted) {
      at++;
      for (; at < text.length; at++) {
        if (text[at] !== '"') continue;
        if (text[at + 1] !== '"') break;
        at++;
      }
      check(at < text.length, malformed);
      value = text.slice(from + 1, at).replaceAll('""', '"');
      at++;
      check(at === text.length || end(text[at]), malformed);
    } else {
      while (at < text.length && !end(text[at])) at++;
      value = text.slice(from, at);
      check(!value.includes('"'), malformed);
    }
    grid.set(address(row, col), { from, to: at, value, quoted });
    if (at === text.length) break;
    if (text[at] === separator) {
      col++;
      at++;
    } else {
      if (text[at] === "\r" && text[at + 1] === "\n") at++;
      at++;
      row++;
      col = 1;
    }
  }
  return grid;
}

export function excelSheet(data: Extraction, sheet?: unknown) {
  const tables = data.tables;
  check(tables?.length, missing);
  const matches = sheet
    ? tables.filter((table) => table.name === sheet)
    : tables;
  check(matches.length === 1, missing);
  return matches[0];
}
function excelCell(sheet: Sheet, cell: string) {
  const { row, col } = coordinate(cell);
  const index = sheet.rowNumbers ? sheet.rowNumbers.indexOf(row) : row - 1;
  return sheet.rows[index]?.[col - 1];
}
export function verifyExcel(
  sheet: Sheet,
  updates: SheetUpdate[],
  after = false,
) {
  for (const change of updates) {
    check(
      (excelCell(sheet, change.cell) ?? "") ===
        (after ? shown(change.to) : change.from),
      stale,
    );
    if (!after) check(excelCell(sheet, change.cell) !== undefined, missing);
  }
}

export function readCells(name: string, data: Extraction, args: Args) {
  const excel = /\.xlsx$/i.test(name);
  const grid = excel
    ? null
    : delimited(data.text, /\.tsv$/i.test(name) ? "\t" : ",");
  const sheet = excel ? excelSheet(data, args.sheet) : null;
  const parts = str(args.range).toUpperCase().trim().split(":");
  check(parts.length <= 2, "Specify one rectangular range.");
  const a = coordinate(parts[0]),
    b = coordinate(parts[1] ?? parts[0]);
  check(
    a.row <= b.row &&
      a.col <= b.col &&
      (b.row - a.row + 1) * (b.col - a.col + 1) <= 200,
    "Read up to 200 cells at a time.",
  );
  const cells: Record<string, string> = {};
  for (let r = a.row; r <= b.row; r++)
    for (let c = a.col; c <= b.col; c++) {
      const key = address(r, c);
      const value = sheet ? excelCell(sheet, key) : grid?.get(key)?.value;
      if (value !== undefined) cells[key] = value;
    }
  return { name, sheet: sheet?.name, cells };
}

const unsafeValue = (value: string) =>
  /^\s*[=+@\-＝＋＠－]/u.test(value) &&
  !/^[+-]?\d+(\.\d+)?([Ee][+-]?\d+)?$/.test(value);
const noFormula = "CSV edits accept plain values, not spreadsheet formulas.";

// Raw text edits (e.g. appending a record) have to maintain the same
// invariant as cell edits. Existing formula strings may remain in place.
export function checkDelimitedChange(
  name: string,
  before: string,
  after: string,
) {
  if (!/\.(csv|tsv)$/i.test(name) || before === after) return;
  const sep = /\.tsv$/i.test(name) ? "\t" : ",";
  const original = delimited(before, sep);
  const next = delimited(after, sep);
  let nonempty = false;
  for (const [key, cell] of next) {
    if (unsafeValue(cell.value))
      check(original.get(key)?.value === cell.value, noFormula);
    if (cell.value.trim()) nonempty = true;
  }
  check(nonempty, "The entire spreadsheet cannot be erased.");
}

export function changeDelimited(
  name: string,
  text: string,
  updates: SheetUpdate[],
) {
  const separator = /\.tsv$/i.test(name) ? "\t" : ",";
  const grid = delimited(text, separator);
  const changes = updates
    .map(({ cell, from, to }) => {
      const prior = grid.get(cell);
      check(prior && prior.value === from, stale);
      const value = shown(to);
      if (prior.value === value)
        return { ...prior, replacement: text.slice(prior.from, prior.to) };
      check(!unsafeValue(value), noFormula);
      const replacement =
        prior.quoted ||
        value.includes(separator) ||
        /[\r\n"]/.test(value) ||
        /^\s|\s$/.test(value)
          ? '"' + value.replaceAll('"', '""') + '"'
          : value;
      return { ...prior, replacement };
    })
    .sort((a, b) => a.from - b.from);
  const chunks = [];
  let offset = 0;
  for (const change of changes) {
    chunks.push(text.slice(offset, change.from), change.replacement);
    offset = change.to;
  }
  chunks.push(text.slice(offset));
  const after = chunks.join("");
  check(
    after.replace(/[\s",]/g, ""),
    "The entire spreadsheet cannot be erased.",
  );
  return after;
}

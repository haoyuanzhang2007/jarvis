import { inlineText, parseMarkdown, type Block } from "./markdown";

export type AnswerTable = Extract<Block, { type: "table" }>;
export type TableData = { headers: string[]; rows: string[][] };
export type TableOrder = { column: number; ascending: boolean } | null;

export function tableData(block: AnswerTable): TableData {
  const width = block.rows.reduce((max, cells) => Math.max(max, cells.length), block.header.length);
  const values = (cells: AnswerTable["header"]) =>
    Array.from({ length: width }, (_, i) => inlineText(cells[i] ?? []));
  return { headers: values(block.header), rows: block.rows.map(values) };
}

export function answerTable(text: string, blockIndex: number) {
  const blocks = parseMarkdown(text);
  const block = blocks[blockIndex];
  if (block?.type !== "table") return;
  const data = tableData(block);
  const heading = blocks.slice(0, blockIndex).reverse().find(item => item.type === "heading");
  const title = (heading && inlineText(heading.content).trim()) ||
    data.headers.filter(Boolean).slice(0, 3).join(" · ") || "Table";
  return { ...data, title: Array.from(title).slice(0, 120).join("") };
}

export function nextOrder(previous: TableOrder, column: number): TableOrder {
  if (previous?.column !== column) return { column, ascending: true };
  return previous.ascending ? { column, ascending: false } : null;
}

/** The original indices keep links and marks attached to their own cells. */
export function visibleRows(rows: string[][], query: string, sort: TableOrder, locale = "en") {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const indices = rows.map((_, i) => i).filter(i =>
    !words.length || words.every(q => rows[i].some(cell => cell.toLowerCase().includes(q))));
  if (!sort) return indices;
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const decimal = /^[-+]?\d+(?:\.\d+)?%?$/;
  return indices.sort((i, j) => {
    const a = rows[i][sort.column]?.trim() || "";
    const b = rows[j][sort.column]?.trim() || "";
    if (!a || !b) return Number(!a) - Number(!b);
    const order = decimal.test(a) && decimal.test(b) && a.endsWith("%") === b.endsWith("%")
      ? parseFloat(a) - parseFloat(b) : collator.compare(a, b);
    return order * (sort.ascending ? 1 : -1);
  });
}

/** Do not allow model text pasted into a spreadsheet to become a formula.
 * Negative numbers remain numeric. Quote line breaks and separators. */
export function tableExport(data: TableData, indices: number[], delimiter: "," | "\t") {
  const format = (input: string) => {
    const scalar = /^[-+]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?%?$/.test(input.trim());
    const value = (!scalar && /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]/.test(input)) ? "'" + input : input;
    return value.includes(delimiter) || /[\r\n"]/.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
  };
  return [data.headers, ...indices.map(i => data.rows[i])].map(row => row.map(format).join(delimiter)).join("\r\n");
}

export const IMPORT_BOUNDS = { rows: 500, columns: 40, cells: 6000, title: 500, text: 10000 };

export function importIssue(data: TableData) {
  const { rows, headers } = data;
  if (!rows.length || !headers.length) return "empty";
  if (rows.length > IMPORT_BOUNDS.rows || headers.length > IMPORT_BOUNDS.columns ||
    rows.length * headers.length > IMPORT_BOUNDS.cells) return "size";
  if (rows.some(row => row.length !== headers.length)) return "columns";
  if (rows.some(row => row.some((v, i) => v.length > (i ? IMPORT_BOUNDS.text : IMPORT_BOUNDS.title) ||
    v.includes("\0"))) || headers.some(v => v.length > 80 || v.includes("\0"))) return "length";
}

export function columnNames(headers: string[]) {
  const seen = new Set<string>();
  return headers.map((value, i) => {
    const base = value.trim() || "Column " + (i + 1);
    let name = base;
    let n = 1;
    while (seen.has(name.toLowerCase())) {
      const suffix = " " + ++n;
      name = base.slice(0, 80 - suffix.length).replace(/[\uD800-\uDBFF]$/, "") + suffix;
    }
    seen.add(name.toLowerCase());
    return name;
  });
}

// Only lossless conversions. Postal codes, account identifiers, currency,
// ambiguous local dates and numbers carrying trailing zeroes stay text.
export function columnType(rows: string[][], index: number) {
  const values = rows.map(row => row[index]).filter(Boolean);
  if (index === 0 || !values.length) return "TEXT";
  if (values.every(v => /^(true|false)$/i.test(v)) && values.length === rows.length) return "CHECKBOX";
  if (values.every(v => /^-?\d+(\.\d+)?$/.test(v) && String(Number(v)) === v &&
      Math.abs(Number(v)) <= Number.MAX_SAFE_INTEGER)) return "NUMBER";
  if (values.every(v => /^\d{4}-\d\d-\d\d$/.test(v) && Number.isFinite(Date.parse(v)) &&
      new Date(v).toISOString().slice(0, 10) === v)) return "DATE";
  return "TEXT";
}

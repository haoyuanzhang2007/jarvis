import type { Prisma } from "@prisma/client";
import type { AgentChange } from "@/lib/agent-changes";
import { answerTable, columnNames, columnType, importIssue, tableData, type TableData } from "@/lib/assistant-table";
import { parseMarkdown } from "@/lib/markdown";
import { assertScopedParent } from "@/lib/page-parent";
import { contentHashOf } from "@/lib/page-snapshots";
import { pageSearchText } from "@/lib/search";
import { csvToMatrix } from "@/lib/serialize";
import { prisma } from "@/lib/db";
import { type Tx, type Actor, asObject, check, json, ownedThread, required, str, ToolError } from "./common";
import { appendReceipt, recordPatch, type Writer } from "./journal";
import { selectedDocument } from "./files";
import { readDocument } from "./local-documents";
import { encodeCell } from "./cells";
import { createScopedPage } from "./pages";
import { tableState } from "./table-state";

const messages = {
  empty: "Provide a header and at least one data row.",
  columns: "Every row must match the number of columns in the header.",
  size: "Split this into tables with at most 500 rows, 40 columns and 6,000 cells each.",
  length: "Limit headers to 80 characters, row titles to 500, and other cells to 10,000.",
};

async function importTable(tx: Tx, actor: Actor, title: string, parent: string | null, data: TableData) {
  const issue = importIssue(data);
  if (issue) throw new ToolError(messages[issue]);
  const { page } = await createScopedPage(tx, actor, title, parent, { database: true });
  const { workspaceId, userId } = actor;
  const scope = await assertScopedParent({ workspaceId, parentId: page.id }, tx);
  check("ok" in scope && scope.parentId, "Could not attach the rows to the database.");
  const parentId = scope.parentId;
  const names = columnNames(data.headers);
  const columns = await tx.property.createManyAndReturn({
    data: names.map((name, i) => ({
      databasePageId: parentId, type: columnType(data.rows, i), name, position: (i + 1) * 1000,
      ...(i === 0 && { config: { primary: true } }),
    })),
  });
  columns.sort((a, b) => a.position - b.position);
  await tx.databaseView.create({ data: { databasePageId: parentId, name: "Table", type: "TABLE", position: 1000 } });
  const pages = await tx.page.createManyAndReturn({
    data: data.rows.map(([label], i) => ({
      workspaceId, parentId, title: label, position: (i + 1) * 1000,
      createdById: userId, teamspaceId: page.teamspaceId, searchText: pageSearchText(label, null),
    })),
    select: { id: true, position: true },
  });
  pages.sort((a, b) => a.position - b.position);
  const values: Prisma.PropertyValueCreateManyInput[] = [];
  for (const [i, row] of data.rows.entries()) {
    for (const [j, cell] of row.entries()) {
      if (cell === "") continue;
      const prop = columns[j];
      const value = encodeCell(prop, prop.type === "CHECKBOX" ? cell.toLowerCase() : cell);
      values.push({ propertyId: prop.id, pageId: pages[i].id, value: json(value) });
    }
  }
  for (let i = 0; i < values.length; i += 500) {
    await tx.propertyValue.createMany({ data: values.slice(i, i + 500) });
  }
  const state = await tableState(tx, actor, page.id);
  check(state && state.rows.length === data.rows.length && state.cells.length === values.length);
  return {
    state, summary: { pageId: page.id, label: title },
    result: { id: page.id, title, rows: pages.length, columns: columns.map(({ id, name, type }) => ({ id, name, type })) },
  };
}

/** Import a delimited attachment without sending each cell through the model.
 * No paths are accepted, only this turn's private attachment descriptors. */
export const createTable: Writer = async ({ tx, run, record, signal }, args) => {
  check(("fileId" in args) !== ("markdown" in args), "Provide either a Markdown table or an attached CSV/TSV file.");
  check(!("entryId" in args) || "fileId" in args, "Choose an attached ZIP.");
  let data: TableData;
  if ("fileId" in args) {
    const doc = selectedDocument(run, args);
    const source = await readDocument(doc,signal,args.entryId);
    check(/\.(csv|tsv|xlsx)$/i.test(source.name), "Select an attached CSV, TSV or Excel file.");
    const { text } = source;
    if (source.tables) {
      const tables = source.tables;
      const sheet = args.sheet ? tables.find(t => t.name === args.sheet) : tables.length === 1 ? tables[0] : undefined;
      check(sheet, "Specify an exact visible sheet name from read_local_file.");
      check(!source.uncached, "This workbook contains formulas without saved values. Recalculate it before importing.");
      const [headers, ...rows] = sheet.rows;
      data = { headers: headers ?? [], rows };
    } else {
      try {
        const [headers, ...rows] = csvToMatrix(text, /\.tsv$/i.test(source.name) ? "\t" : ",", true);
        data = { headers: headers ?? [], rows };
      } catch {
        throw new ToolError("Check the delimiters and quotation marks in your file.");
      }
    }
  } else {
    const blocks = parseMarkdown(str(args.markdown));
    check(blocks.length === 1 && blocks[0].type === "table", "Provide one complete Markdown table with a header.");
    const { rows, header } = blocks[0];
    check(rows.every(r => r.length === header.length), messages.columns);
    data = tableData(blocks[0]);
  }
  const { state, summary, result } = await importTable(tx, run, required(args.title, "database title", 500),
    str(args.parentId) || null, data);
  record("table", null, state);
  return { ...summary, result };
};

/** The toolbar only sends a message locator. Derive data from the saved
 * answer, never a client-supplied object, and preserve all other receipts. */
export async function saveAnswerTable(owner: Actor, threadId: string, messageId: string, index: number, version: string) {
  return prisma.$transaction(async tx => {
    await ownedThread(tx, owner, threadId);
    const message = await tx.chatMessage.findFirst({
      where: { threadId, id: messageId, role: "assistant", userId: null },
      select: { meta: true, body: true, _count: { select: { changes: true } },
        thread: { select: { page: { select: { id: true, type: true } } } } },
    });
    check(message && contentHashOf(message.body) === version, "The response changed. Reopen it and try again.");
    const meta = asObject(message.meta);
    check(meta.provider === "codex" && !meta.interrupted, "Choose a completed Codex answer.");
    const changes: AgentChange[] = Array.isArray(meta.changes) ? meta.changes : [];
    const existing = changes.find(change => !change.undone && change.tableIndex === index);
    if (existing) return { pageId: existing.pageId, title: existing.label };
    check(changes.length === message._count.changes && changes.length < 50, "Start a new conversation to create more tables.");
    const data = answerTable(message.body, index);
    check(data, "Table not found.");
    const parentId = message.thread.page?.type === "PAGE" ? message.thread.page.id : null;
    const { state, summary } = await importTable(tx, owner, data.title, parentId, data);
    const patch = recordPatch("table", null, state);
    check(patch);
    await appendReceipt(tx, messageId, changes.length, "create_database_from_table",
      { ...summary, verb: "create", tableIndex: index }, [patch], meta, changes);
    return { pageId: summary.pageId, title: summary.label };
  }, { isolationLevel: "Serializable", timeout: 25_000 });
}

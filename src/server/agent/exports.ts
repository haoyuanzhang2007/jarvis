import { basename } from "node:path";
import { answerTable, importIssue, tableExport } from "@/lib/assistant-table";
import { csvToMatrix } from "@/lib/serialize";
import { parseMarkdown } from "@/lib/markdown";
import { fromMarkdown } from "./documents";
import { check, str, type Args } from "./common";
import type { Writer } from "./journal";

export const formats = {
  md: "text/markdown;charset=utf-8",
  txt: "text/plain;charset=utf-8",
  csv: "text/csv;charset=utf-8",
  tsv: "text/tab-separated-values;charset=utf-8",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
export type ExportFormat = keyof typeof formats;
export type Download = { name: string; format: ExportFormat; bytes: Buffer };
export type DownloadPatch = { kind: "download"; format: ExportFormat; data: string };

export function exportName(filename: unknown) {
  const name = str(filename).normalize("NFC").trim();
  const dot = name.lastIndexOf(".");
  const format = name.slice(dot + 1).toLowerCase() as ExportFormat;
  const title = name.slice(0, dot).trim();
  check(name === basename(name) && !name.startsWith(".") && !!title && dot > 0 && Object.hasOwn(formats, format) &&
    Buffer.byteLength(name) <= 180 && !/[\\<>:"/|?*\p{Cc}\p{Cf}]/u.test(name) && !name.includes("..") &&
    !/\.(app|exe|command|sh|js|html?|dmg|pkg|url|webloc|scpt|lnk|scr)$/i.test(title),
    "Supply a simple filename ending in .md, .txt, .csv, .tsv, .pdf, .docx, .xlsx or .pptx, without a folder.");
  return { name: title + "." + format, format, title };
}

function flatTable(content: string, format: ExportFormat) {
  let data;
  if (format === "xlsx" || /^\s*\|/.test(content)) {
    const blocks = parseMarkdown(content);
    if (blocks.length === 1 && blocks[0].type === "table") data = answerTable(content, 0);
  }
  if (!data) {
    const [headers, ...rows] = csvToMatrix(content, format === "tsv" ? "\t" : ",", true);
    data = { headers: headers ?? [], rows };
  }
  check(!importIssue(data), "Provide one rectangular table with headers, up to 40 columns, 500 rows and 6,000 cells.");
  return data;
}

export async function makeDownload(args: Args): Promise<Download> {
  const { name, format, title } = exportName(args.filename);
  const content = str(args.content);
  check(content.trim() && content.length <= 180_000 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(content) &&
    Buffer.from(content).toString() === content, "Provide non-empty, valid text up to 180,000 characters.");
  let bytes: Buffer;
  if (format === "xlsx" || format === "csv" || format === "tsv") {
    const data = flatTable(content, format);
    bytes = format === "xlsx" ? await (await import("./spreadsheet")).workbook(data) :
      Buffer.from("\uFEFF" + tableExport(data, data.rows.map((_, i) => i), format === "tsv" ? "\t" : ",") + "\r\n");
  } else if (format === "docx") {
    bytes = await (await import("./reports")).wordDocument(title, content);
  } else if (format === "pptx") {
    bytes = await (await import("./reports")).slideDeck(title, content);
  } else if (format === "pdf") {
    check(content.length < 50000, "Split the report into parts of up to 50,000 characters.");
    const { docToPdf } = await import("@/lib/pdf");
    bytes = await docToPdf(title, fromMarkdown(content));
  } else {
    bytes = Buffer.from(content);
  }
  check(bytes.length && bytes.length <= 3 * 1024 * 1024, "This file is too large. Split it into smaller parts.");
  return { bytes, name, format };
}

/** Generated documents live with the private change receipt. They never
 * appear in chat metadata, history prompts or public workspace attachments. */
export const createDownload: Writer = async (j, args) => {
  check(j.run.changes.filter(item => item.download).length < 5, "Create up to five downloads at a time.");
  const { name, bytes, format } = await makeDownload(args);
  j.recordDownload({ kind: "download", format, data: bytes.toString("base64") });
  return {
    label: name, download: { size: bytes.length, format },
    result: { filename: name, bytes: bytes.length, availableInChat: true },
  };
}

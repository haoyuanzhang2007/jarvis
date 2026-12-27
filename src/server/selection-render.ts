import { buildMarkdownExport, docBlocks } from "@/lib/page-export";
import { documentToHtml, escapeHtml } from "@/lib/html-export";
import type { RichBlock } from "@/lib/markdown";
import { exportDatabaseJson } from "@/lib/json-export";
import type { SelectionOptions } from "@/lib/selection-export";
import { tableCsv, type ExportTable } from "./selection-table";

export type Annotation = {
  body: string;
  quote: string | null;
  author: { name: string | null };
  createdAt: Date;
};
export type ExportDocument = {
  title: string;
  content: unknown;
  coverUrl: string | null;
  comments: Annotation[];
  table?: ExportTable;
};

export const selectionMimes = {
  html: "text/html; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  json: "application/json; charset=utf-8",
  pdf: "application/pdf",
  zip: "application/zip",
};

const media = new Set([
  "image",
  "animatedImage",
  "pdfPreview",
  "file",
  "audio",
  "video",
  "inlineEmoji",
]);
function stripFiles(blocks: RichBlock[]): RichBlock[] {
  return blocks
    .filter((block) => !media.has(block.type ?? ""))
    .map((block) =>
      block.content ? { ...block, content: stripFiles(block.content) } : block,
    );
}

export function textContent(doc: unknown) {
  return { type: "doc", content: stripFiles(docBlocks(doc)) };
}

function offlineHtml(
  blocks: RichBlock[],
  { title, comments, table }: ExportDocument,
) {
  const cells = (row: string[], tag: "th" | "td") =>
    "<tr>" +
    row.map((cell) => `<${tag}>${escapeHtml(cell)}</${tag}>`).join("") +
    "</tr>";
  const data = table
    ? `<table><thead>${cells(table.header, "th")}</thead><tbody>${table.rows.map((row) => cells(row, "td")).join("")}</tbody></table>`
    : "";
  const annotations = comments.length
    ? "<section><h2>Comments</h2>" +
      comments
        .map(
          ({ body, quote, author, createdAt }) =>
            `<article><strong>${escapeHtml(author.name ?? "")}</strong> <time>${createdAt.toISOString()}</time>${quote ? "<blockquote>" + escapeHtml(quote) + "</blockquote>" : ""}<p>${escapeHtml(body).replace(/\n/g, "<br>")}</p></article>`,
        )
        .join("") +
      "</section>"
    : "";
  // Interactive blocks keep their escaped source and readable fallback. Do
  // not execute them, load network embeds, or grant them access to local files.
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data:; media-src 'self' data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`;
  return documentToHtml(blocks, { title })
    .replace('<meta charset="utf-8" />', '<meta charset="utf-8" />\n' + policy)
    .replace("</body>", () => data + annotations + "\n</body>");
}

export function extension(
  format: SelectionOptions["format"],
  database: boolean,
) {
  return format === "md" && database ? "csv" : format;
}

export async function renderSelection(
  doc: ExportDocument,
  settings: SelectionOptions,
  assets: ReadonlyMap<string, Uint8Array>,
) {
  const { title, table, content, coverUrl } = doc;
  const blocks = docBlocks(content);
  if (
    coverUrl &&
    settings.includeFiles &&
    !table &&
    /^(?:https?:\/\/|\/api\/files\/|data:image\/)/i.test(coverUrl)
  ) {
    blocks.unshift({ type: "image", attrs: { src: coverUrl, alt: title } });
  }
  switch (settings.format) {
    case "pdf": {
      const { renderSelectionPdf } = await import("./selection-pdf");
      return renderSelectionPdf(title, blocks, table, settings, assets);
    }
    case "json":
      return table
        ? exportDatabaseJson(table.data, { pretty: true })
        : JSON.stringify(
            {
              title,
              content: content ?? { type: "doc", content: [] },
              ...(coverUrl && settings.includeFiles ? { coverUrl } : {}),
            },
            null,
            2,
          );
    case "html":
      return offlineHtml(blocks, doc);
    case "md":
      return table
        ? tableCsv(table)
        : buildMarkdownExport(title, { type: "doc", content: blocks }).body;
  }
}

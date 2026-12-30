import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { readZipDirectory, readZipEntry } from "@/lib/zip-archive";
import { attachmentFormat, MAX_TEXT_BYTES } from "@/lib/agent-files";
import { matrixToCsv } from "@/lib/serialize";
import { check, ToolError } from "./common";

export type Extraction = {
  text: string;
  pages?: number;
  tables?: { name: string; rows: string[][]; rowNumbers?: number[] }[];
  uncached?: number;
};

const result = z.object({
  text: z.string().optional(),
  pages: z.number().int().positive().max(500).optional(),
  tables: z
    .array(
      z.object({
        name: z.string().max(255),
        rowNumbers: z
          .array(z.number().int().positive().max(1048576))
          .optional(),
        rows: z.array(z.array(z.string())),
      }),
    )
    .max(40)
    .optional(),
  uncached: z.number().int().nonnegative().optional(),
  error: z.enum(["protected", "empty", "invalid", "limit"]).optional(),
});
const invalid = "This document could not be read. Try a different export.";
const size =
  "This document is too large to extract. Split it into smaller files.";
const errors = {
  invalid,
  limit: size,
  protected: "This document is password protected. Choose an unlocked copy.",
  empty:
    "No selectable text was found. For scanned pages choose an OCR or text export.",
};
export const allowedOfficeParts = {
  docx: /^word\/document\.xml$/,
  pptx: /^ppt\/(presentation\.xml|_rels\/presentation\.xml\.rels|slides\/slide\d+\.xml)$/,
  xlsx: /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/sheet\d+\.xml)$/,
};

function xmlFiles(data: Buffer, kind: keyof typeof allowedOfficeParts) {
  const directory = readZipDirectory(data);
  check(
    directory.ok,
    !directory.ok && directory.reason === "encrypted"
      ? errors.protected
      : invalid,
  );
  check(directory.entries.length <= 3500, size);
  const selected = new Map<string, string>();
  let budget = 14 * MAX_TEXT_BYTES;
  for (const entry of directory.entries) {
    if (entry.dir || !allowedOfficeParts[kind].test(entry.name)) continue;
    check(!selected.has(entry.name), invalid);
    const limit = Math.min(budget, 6 * MAX_TEXT_BYTES);
    check(entry.uncompressedSize <= limit, size);
    const part = readZipEntry(data, entry, limit);
    check(part.ok, !part.ok && part.reason === "too-large" ? size : invalid);
    budget -= part.bytes.length;
    check(budget >= 0, size);
    selected.set(
      entry.name,
      new TextDecoder("utf-8", { fatal: true }).decode(part.bytes),
    );
  }
  check(selected.size, invalid);
  return Buffer.from(JSON.stringify(Array.from(selected)));
}

/** Run the fixed reader with a short deadline and no inherited secrets.
 * The input file itself is never accessible through a path in the helper. */
export function runReader(kind: string, input: Buffer, signal?: AbortSignal) {
  const root = process.cwd();
  const dev = join(root, "scripts", "desktop", "agent-reader.mjs");
  const program = existsSync(dev) ? dev : join(root, "agent-reader.mjs");
  const args = [
    "--permission",
    "--no-addons",
    "--max-old-space-size=192",
    "--no-warnings",
    "--allow-fs-read=" + program,
    "--allow-fs-read=" + join(dirname(program), "agent-office.mjs"),
    "--allow-fs-read=" + join(root, "node_modules", "unpdf"),
    ...(kind === "pdf" || kind === "pages-pdf"
      ? ["--allow-fs-read=" + join(root, "public", "vendor", "pdfjs", "cmaps")]
      : []),
    "--allow-fs-read=" + join(root, "node_modules", "sax"),
    program,
    kind,
  ];
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      process.execPath,
      args,
      {
        cwd: root,
        env: { LANG: "en_US.UTF-8", NODE_ENV: "production" },
        timeout: 15_000,
        maxBuffer: 4 * MAX_TEXT_BYTES,
        killSignal: "SIGKILL",
        encoding: "utf8",
        signal,
        windowsHide: true,
      },
      (error, output) => {
        if (error) reject(new ToolError(error.killed ? size : invalid));
        else resolve(output);
      },
    );
    // An aborted parser closes its stdin early. execFile settles the request.
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}

export async function extractAttachment(
  name: string,
  data: Buffer,
  signal?: AbortSignal,
): Promise<Extraction> {
  signal?.throwIfAborted();
  const kind = attachmentFormat(name);
  check(kind && kind !== "text" && kind !== "zip" && kind !== "media", invalid);
  try {
    const bytes = kind === "pdf" ? data : xmlFiles(data, kind);
    const parsed = result.parse(
      JSON.parse(await runReader(kind, bytes, signal)),
    );
    if (parsed.error) throw new ToolError(errors[parsed.error]);
    if (parsed.tables) {
      const note = parsed.uncached
        ? "[Warning: " +
          parsed.uncached +
          " formula cells have no cached value.]\n"
        : "";
      const text =
        note +
        parsed.tables
          .map(
            ({ name, rows }, i) =>
              "[Sheet " +
              (i + 1) +
              " — " +
              name +
              "]\n" +
              (rows.length ? matrixToCsv(rows[0], rows.slice(1)) : ""),
          )
          .join("\n");
      check(Buffer.byteLength(text) <= MAX_TEXT_BYTES, size);
      return { tables: parsed.tables, text, uncached: parsed.uncached };
    }
    check(
      parsed.text &&
        parsed.text.trim() &&
        Buffer.byteLength(parsed.text) <= MAX_TEXT_BYTES,
      errors.empty,
    );
    return { text: parsed.text, pages: parsed.pages };
  } catch (error) {
    signal?.throwIfAborted();
    throw error instanceof ToolError ? error : new ToolError(invalid);
  }
}

/** Read one section per physical page, without handing the workspace
 * importer a combined string with ambiguous page markers. */
export async function extractDocumentPages(
  kind: "pdf" | "pptx",
  data: Buffer,
  signal?: AbortSignal,
): Promise<string[]> {
  signal?.throwIfAborted();
  try {
    const bytes = kind === "pdf" ? data : xmlFiles(data, kind);
    const parsed = result.extend({
      sections: z.array(z.string()).min(1).max(500).optional(),
    }).parse(JSON.parse(await runReader("pages-" + kind, bytes, signal)));
    if (parsed.error) throw new ToolError(errors[parsed.error]);
    check(parsed.sections, invalid);
    check(parsed.sections.reduce((n, s) => n + Buffer.byteLength(s), 0) <= MAX_TEXT_BYTES, size);
    return parsed.sections;
  } catch (error) {
    signal?.throwIfAborted();
    throw error instanceof ToolError ? error : new ToolError(invalid);
  }
}

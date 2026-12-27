import { crc32 } from "node:zlib";
import { z } from "zod";
import {
  MAX_EDITABLE_OFFICE_BYTES as limit,
  MAX_TEXT_BYTES,
  officeFormat,
} from "@/lib/agent-files";
import { readZipDirectory, readZipEntry } from "@/lib/zip-archive";
import { check, ToolError } from "./common";
import { allowedOfficeParts, extractAttachment, runReader } from "./reader";
import type { SheetUpdate } from "./sheet-cells";

export type OfficeChange =
  | { find: string; text: string; slide?: number }
  | { sheet: string; updates: SheetUpdate[] };

const invalid =
  "This document cannot be changed safely. Use an unprotected, standard Office file.";
const tooLarge =
  "Only Office files up to 2 MB with compact contents can be edited in place.";
const issues: Record<string, string> = {
  protected: "The document or worksheet is protected. Its original was kept.",
  limit: tooLarge,
  invalid,
  missing:
    "No such visible cell or matching phrase. Check the current file and page or sheet.",
  formula: "Formula cells are read-only. Choose a cell with a plain value.",
  complex:
    "The target contains fields, revisions, merged cells or special formatting that cannot be preserved.",
  ambiguous:
    "The phrase occurs more than once. Include more text on either side.",
};
const response = z.object({
  error: z.string().optional(),
  patch: z
    .object({
      path: z.string(),
      changes: z
        .array(
          z.object({
            from: z.number().int().nonnegative(),
            to: z.number().int().nonnegative(),
            text: z.string(),
          }),
        )
        .max(50000),
    })
    .optional(),
});

function packageParts(
  data: Buffer,
  kind: NonNullable<ReturnType<typeof officeFormat>>,
) {
  check(data.length <= limit, tooLarge);
  const directory = readZipDirectory(data, { metadata: true });
  check(directory.ok && data.readUInt32LE(0) === 0x04034b50, invalid);
  check(directory.entries.length <= 2200, tooLarge);
  const seen = new Set<string>();
  const xml = new Map<string, string>();
  const parts = new Map<string, Buffer>();
  const decoder = new TextDecoder("utf8", { fatal: true });
  let budget = 24 * MAX_TEXT_BYTES;
  let xmlBudget = 14 * MAX_TEXT_BYTES;
  for (const entry of directory.entries) {
    const { name, metadata, dir, method, uncompressedSize, localOffset } =
      entry;
    const mode = (metadata?.mode ?? 0) & 0o170000;
    const normalized = name.normalize("NFC").toLowerCase();
    check(
      metadata &&
        metadata.originalName === name &&
        name.length <= 512 &&
        !name.startsWith("/") &&
        !/[\p{Cc}\p{Cf}\uFFFD\\:]/u.test(name) &&
        !name
          .split("/")
          .some((n) => n === "." || n === ".." || n === "__proto__") &&
        !seen.has(normalized) &&
        (!mode || mode === (dir ? 0o040000 : 0o100000)) &&
        [0, 8].includes(method),
      invalid,
    );
    check(
      dir ||
        !/(?:_xmlsignatures|vbaproject|activex\/|embeddings\/|macrosheets\/|\.bin$|\.exe$|\.vba$)/i.test(
          name,
        ),
      invalid,
    );
    seen.add(normalized);
    if (dir) {
      check(name.endsWith("/") && uncompressedSize === 0, invalid);
      continue;
    }
    check(
      localOffset + 30 <= data.length &&
        data.readUInt16LE(localOffset + 8) === method &&
        !(data.readUInt16LE(localOffset + 6) & 1),
      invalid,
    );
    const localName = data.subarray(
      localOffset + 30,
      localOffset + 30 + data.readUInt16LE(localOffset + 26),
    );
    check(localName.equals(Buffer.from(name)), invalid);
    const max = Math.min(budget, 8 * MAX_TEXT_BYTES);
    check(max > 0 && uncompressedSize <= max, tooLarge);
    const part = readZipEntry(data, entry, max);
    check(
      part.ok &&
        part.bytes.length === uncompressedSize &&
        crc32(part.bytes) === metadata.checksum,
      invalid,
    );
    budget -= uncompressedSize;
    const bytes = Buffer.from(part.bytes);
    parts.set(name, bytes);
    if (name === "[Content_Types].xml") {
      check(
        !/(?:macroEnabled|digital-signature|vbaProject|activeX)/i.test(
          decoder.decode(bytes),
        ),
        invalid,
      );
    }
    if (allowedOfficeParts[kind].test(name) || name === "word/settings.xml") {
      xmlBudget -= bytes.length;
      check(xmlBudget >= 0 && bytes.length <= 6 * MAX_TEXT_BYTES, tooLarge);
      xml.set(name, decoder.decode(bytes));
    }
  }
  check(
    parts.has("[Content_Types].xml") && parts.has("_rels/.rels") && xml.size,
    invalid,
  );
  return { parts, xml };
}

/** Parse untrusted XML only in the isolated reader. Repackage previously
 * bounded bytes. No library receives arbitrary ZIP input for unbounded load. */
export async function patchOffice(
  name: string,
  data: Buffer,
  command: OfficeChange,
  signal?: AbortSignal,
) {
  const kind = officeFormat(name);
  check(kind && (kind === "xlsx") === "updates" in command, invalid);
  signal?.throwIfAborted();
  try {
    const { parts, xml } = packageParts(data, kind);
    const input = Buffer.from(
      JSON.stringify({ xml: [...xml.entries()], command }),
    );
    const { error, patch } = response.parse(
      JSON.parse(await runReader(kind, input, signal)),
    );
    if (error) throw new ToolError(issues[error] ?? invalid);
    check(patch && allowedOfficeParts[kind].test(patch.path), invalid);
    const original = xml.get(patch.path);
    check(original, invalid);
    if (!patch.changes.length)
      return { data, extracted: await extractAttachment(name, data, signal) };
    const segments: string[] = [];
    let last = 0;
    for (const { from, to, text } of patch.changes) {
      check(from >= last && to > from && to <= original.length, invalid);
      segments.push(original.slice(last, from), text);
      last = to;
    }
    segments.push(original.slice(last));
    const edited = segments.join("");
    const raw = parts.get(patch.path)!;
    const bom = raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf;
    const updated = Buffer.from((bom ? "\uFEFF" : "") + edited);
    check(updated.length <= 6 * MAX_TEXT_BYTES, tooLarge);
    parts.set(patch.path, updated);
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    for (const [key, value] of parts)
      zip.file(key, value, { createFolders: false });
    const after = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
      compressionOptions: { level: 6 },
    });
    signal?.throwIfAborted();
    check(after.length <= limit, tooLarge);
    const extracted = await extractAttachment(name, after, signal);
    return { data: after, extracted };
  } catch (error) {
    signal?.throwIfAborted();
    throw error instanceof ToolError ? error : new ToolError(invalid);
  }
}

import { crc32 } from "node:zlib";
import {
  attachmentFormat,
  attachmentLimit,
  MAX_DOCUMENT_BYTES,
} from "@/lib/agent-files";
import {
  readZipDirectory,
  readZipEntry,
  type ZipEntry,
} from "@/lib/zip-archive";
import { check, str } from "./common";

const invalid = "This ZIP could not be read. Use a standard unencrypted ZIP.";
const tooLarge =
  "This ZIP contains too many documents. Split it into smaller archives.";
const maxMembers = 500;
export const sensitiveName = (name: string) =>
  /(?:^|[._ -])(?:passwords?|passphrases?|credentials?|secrets?|private[-_ ]?keys?|recovery[-_ ]?codes?|api[-_ ]?keys?)(?:[._ -]|$)/i.test(
    name,
  );

function allowed(entry: ZipEntry) {
  const { name, metadata, method, dir, uncompressedSize } = entry;
  const format = attachmentFormat(name);
  if (
    dir ||
    !format ||
    format === "zip" ||
    format === "media" ||
    !metadata ||
    ![0, 8].includes(method)
  )
    return false;
  const fileType = metadata.mode & 0o170000;
  if ((fileType && fileType !== 0o100000) || metadata.mode & 0o7111)
    return false;
  if (
    name !== metadata.originalName ||
    name.length > 300 ||
    /[\p{Cc}\uFFFD\u202a-\u202e\u2066-\u2069\\:]/u.test(name)
  )
    return false;
  const parts = name.split("/");
  if (
    parts.length > 20 ||
    parts.some(
      (p) =>
        !p.trim() || p.startsWith(".") || p === "__MACOSX" || sensitiveName(p),
    )
  )
    return false;
  return uncompressedSize <= attachmentLimit(name);
}

/** A ZIP is a container, never a directory. Return no OS handles, follow no
 * paths or links and expand at most one supported entry per invocation. */
export function openArchive(bytes: Buffer, entryId?: unknown) {
  check(bytes.length <= MAX_DOCUMENT_BYTES, tooLarge);
  const archive = readZipDirectory(bytes, { metadata: true });
  check(archive.ok, invalid);
  check(archive.entries.length <= 3500, tooLarge);
  let skipped = 0;
  const safe: ZipEntry[] = [];
  const names = new Set<string>();
  for (const entry of archive.entries) {
    if (entry.dir) continue;
    if (!allowed(entry)) {
      skipped++;
      continue;
    }
    const normalized = entry.name.normalize("NFC").toLowerCase();
    check(
      !names.has(normalized),
      "This ZIP has duplicate file names. Provide distinct documents.",
    );
    names.add(normalized);
    safe.push(entry);
    check(safe.length <= maxMembers, tooLarge);
  }
  check(safe.length, "No supported documents found in this ZIP.");
  if (entryId === undefined) {
    const text = safe
      .map((entry, index) =>
        JSON.stringify({
          entryId: String(index + 1),
          name: entry.name,
          size: entry.uncompressedSize,
        }),
      )
      .join("\n");
    return { kind: "index" as const, text, count: safe.length, skipped };
  }
  const id = str(entryId);
  const entry = safe[Number(id) - 1];
  check(
    /^[1-9]\d{0,2}$/.test(id) && entry,
    "Use an entryId from this attachment's ZIP index.",
  );
  const start = entry.localOffset;
  check(
    start + 30 <= bytes.length &&
      !(bytes.readUInt16LE(start + 6) & 1) &&
      bytes.readUInt16LE(start + 8) === entry.method,
    invalid,
  );
  const nameLength = bytes.readUInt16LE(start + 26);
  check(
    bytes.toString("utf8", start + 30, start + 30 + nameLength) === entry.name,
    invalid,
  );
  const read = readZipEntry(bytes, entry, Math.max(1, entry.uncompressedSize));
  check(
    read.ok &&
      read.bytes.length === entry.uncompressedSize &&
      crc32(read.bytes) === entry.metadata?.checksum,
    invalid,
  );
  return {
    kind: "member" as const,
    name: entry.name,
    bytes: Buffer.from(read.bytes),
  };
}

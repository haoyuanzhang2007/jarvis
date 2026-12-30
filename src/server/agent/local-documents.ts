import { windowsHost } from "@/lib/desktop-host";
import { privateEntry, openPrivateFile } from "../desktop-files";
import { createHash } from "node:crypto";
import { AssetBatch } from "./asset-batch";
import { checkDelimitedChange } from "./sheet-cells";
import { openArchive, sensitiveName } from "./archive";
import { constants, type BigIntStats } from "node:fs";
import {
  lstat,
  open,
  realpath,
  unlink,
  type FileHandle,
} from "node:fs/promises";
import { basename, isAbsolute, join, sep } from "node:path";
import { attachmentFolder as folders, reserveCopy } from "./file-recovery";
import {
  attachmentFormat,
  attachmentLimit,
  officeFormat,
  MAX_EDITABLE_OFFICE_BYTES,
  MAX_TEXT_BYTES,
} from "@/lib/agent-files";
import { extractAttachment, type Extraction } from "./reader";
import {
  type Actor,
  type Args,
  asObject,
  check,
  fingerprint,
  str,
  ToolError,
} from "./common";

const MAX_BYTES = MAX_TEXT_BYTES;
const GRANT_LIFETIME = 30 * 60 * 1_000;
const handleFormat = /^[0-9a-f]{64}$/;
const { O_NOFOLLOW, O_NONBLOCK, O_RDONLY, O_RDWR } = constants;
const missing =
  "Select the local file again using Add files in the desktop app.";
const conflict =
  "This file changed outside this conversation. The newer content has been kept. Attach it again to continue.";
const unsupported =
  "Choose text up to 1 MB, an image, video or audio file up to 10 MB, or a PDF, DOCX, XLSX, PPTX or ZIP up to 16 MB.";

type FileIdentity = { path: string; dev: string; ino: string };
type Version = { modified: string; size: number };
export type LocalDocument = FileIdentity &
  Version & {
    name: string;
    grant: string;
    editable?: boolean;
    /** A write must follow a read from this particular turn. */
    digest?: string;
    extracted?: ReadContent;
  };
export type FilePatch = {
  kind: "file";
  encoding?: "base64";
  target: FileIdentity;
  before: string;
  after: string;
};

function safePath(path: string, data: string) {
  check(
    isAbsolute(path) &&
      (windowsHost()
        ? /^[a-z]:\\/i.test(path) && !path.slice(2).includes(":") &&
          !path.toLowerCase().startsWith(data.toLowerCase() + sep)
        : !path.startsWith(data + sep)) &&
      !path.split(sep).some((part) => part.startsWith(".")),
    unsupported,
  );
  check(
    attachmentFormat(basename(path)) &&
      !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(path),
    unsupported,
  );
  check(
    !sensitiveName(basename(path)),
    "Do not attach a credential file to a chat.",
  );
}

function compare(stat: BigIntStats, target: FileIdentity, version?: Version) {
  check(
    stat.isFile() &&
      (windowsHost() ? process.env.JARVIS_PRIVATE_FILES === "1" : stat.uid.toString() === String(process.getuid?.())) &&
      stat.nlink === BigInt(1) &&
      !(Number(stat.mode) & 0o7111) &&
      Number(stat.size) <= attachmentLimit(basename(target.path)),
    unsupported,
  );
  check(
    target.dev === String(stat.dev) && target.ino === String(stat.ino),
    conflict,
  );
  if (version)
    check(
      String(stat.mtimeNs) === version.modified &&
        Number(stat.size) === version.size,
      conflict,
    );
  return { modified: String(stat.mtimeNs), size: Number(stat.size) };
}

async function checkPath(
  target: FileIdentity,
  root: string,
  version?: Version,
) {
  safePath(target.path, root);
  check((await realpath(target.path)) === target.path, conflict);
  const stat = await lstat(target.path, { bigint: true });
  compare(stat, target, version);
  return stat;
}

/** Only opaque handles are accepted. Metadata supplied by the UI or by a
 * model (including a filename) never determines what is opened. */
export async function selectedDocuments(
  input: unknown,
  workspaceSlug: string,
): Promise<LocalDocument[]> {
  if (input == null || (Array.isArray(input) && input.length === 0)) return [];
  check(
    Array.isArray(input) &&
      input.length <= 5 &&
      new Set(input).size === input.length &&
      input.every(
        (item) => typeof item === "string" && handleFormat.test(item),
      ),
    missing,
  );
  try {
    const { root, grants } = await folders();
    const found: LocalDocument[] = [];
    for (const id of input) {
      const grant = join(grants, id + ".grant");
      const file = await openPrivateFile(grant);
      let entry: Args;
      try {
        const stat = await file.stat();
        check(
          stat.isFile() &&
            stat.nlink === 1 &&
            privateEntry(stat) &&
            stat.size < 16_384 &&
            Date.now() - stat.mtimeMs <= GRANT_LIFETIME &&
            stat.mtimeMs <= Date.now() + 1000,
          missing,
        );
        entry = asObject(JSON.parse(await file.readFile("utf8")));
      } finally {
        await file.close();
      }
      check(
        typeof entry.slug === "string" &&
          decodeURIComponent(entry.slug) === workspaceSlug,
        missing,
      );
      const path = str(entry.path);
      const doc = {
        path,
        dev: str(entry.dev),
        ino: str(entry.ino),
        name: basename(path),
        grant,
        size: Number(entry.size),
        modified: str(entry.modified),
      };
      const stat = await checkPath(doc, root, doc);
      const text = attachmentFormat(doc.name) === "text";
      const editable =
        !!(Number(stat.mode) & 0o200) &&
        (text
          ? entry.editable !== false
          : !!officeFormat(doc.name) &&
            doc.size <= MAX_EDITABLE_OFFICE_BYTES &&
            entry.editable === true);
      check(
        !found.some((d) => d.dev === doc.dev && d.ino === doc.ino),
        "Attach each document only once.",
      );
      found.push({ ...doc, editable });
    }
    return found;
  } catch (error) {
    throw error instanceof ToolError ? error : new ToolError(missing);
  }
}

/** Delete each ticket just before accepting a turn. Two requests racing on
 * the same native selection cannot both use it. */
export async function consumeSelection(documents: LocalDocument[]) {
  for (const doc of documents) {
    try {
      await unlink(doc.grant);
    } catch {
      throw new ToolError(missing);
    }
  }
}

export function validateText(text: string) {
  check(
    Buffer.byteLength(text) <= MAX_BYTES &&
      !/[\p{Cc}]/u.test(text.replace(/[\t\n\r]/g, "")) &&
      Buffer.from(text, "utf8").toString("utf8") === text,
    unsupported,
  );
  check(
    !/(?:-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|\bsk-(?:proj-|svcacct-)?[a-zA-Z0-9_-]{25,}\b|(?:API_KEY|ACCESS_TOKEN|SECRET_KEY)\s*=\s*\S{12,})/i.test(
      text,
    ),
    "This document appears to contain credentials. Remove them before attaching.",
  );
}

async function bytesFrom(
  file: FileHandle,
  target: FileIdentity,
  expected?: Version,
) {
  const version = compare(await file.stat({ bigint: true }), target, expected);
  const buf = Buffer.alloc(version.size + 1);
  let used = 0;
  while (used < buf.length) {
    const { bytesRead } = await file.read(buf, used, buf.length - used, used);
    if (!bytesRead) break;
    used += bytesRead;
  }
  check(used === version.size, conflict);
  compare(await file.stat({ bigint: true }), target, version);
  return { bytes: buf.subarray(0, used), version };
}

/** Read the same, still-authorized original for a preview or insertion. No
 * filenames, paths or expected hashes are supplied by model arguments. */
export async function readOriginal(doc: LocalDocument, signal?: AbortSignal) {
  try {
    signal?.throwIfAborted();
    const { root } = await folders();
    await checkPath(doc, root, doc);
    const file = await open(doc.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    try {
      const { bytes } = await bytesFrom(file, doc, doc);
      const digest = attachmentFormat(doc.name) === "text"
        ? fileDigest(doc.name, bytes) : createHash("sha256").update(bytes).digest("hex");
      check(!doc.digest || doc.digest === digest, conflict);
      await checkPath(doc, root, doc);
      signal?.throwIfAborted();
      // Merely copying a document must not satisfy the read-before-edit precondition.
      return bytes;
    } finally {
      await file.close();
    }
  } catch (error) {
    signal?.throwIfAborted();
    throw error instanceof ToolError ? error : new ToolError(missing);
  }
}

async function textFrom(
  file: FileHandle,
  target: FileIdentity,
  expected?: Version,
) {
  check(
    attachmentFormat(target.path) === "text",
    "Choose a plain text attachment.",
  );
  const { bytes, version } = await bytesFrom(file, target, expected);
  const text = bytes.toString("utf8");
  check(Buffer.from(text, "utf8").equals(bytes), unsupported);
  validateText(text);
  return { text, version };
}

type ReadContent = Extraction & {
  name: string;
  entryId?: string;
  archive?: { count: number; skipped: number };
};

async function documentBody(
  doc: LocalDocument,
  data: Buffer,
  entryId: unknown,
  signal?: AbortSignal,
): Promise<ReadContent> {
  const digest = createHash("sha256").update(data).digest("hex");
  check(!doc.digest || digest === doc.digest, conflict);
  if (doc.extracted && doc.extracted.entryId === entryId) return doc.extracted;
  let bytes = data;
  let name = doc.name;
  if (attachmentFormat(name) === "zip") {
    const part = openArchive(data, entryId);
    if (part.kind === "index") {
      doc.digest = digest;
      return {
        name,
        text: part.text,
        archive: { count: part.count, skipped: part.skipped },
      };
    }
    name = part.name;
    bytes = part.bytes;
  }
  let content: Extraction;
  if (attachmentFormat(name) === "text") {
    const text = bytes.toString("utf8");
    check(Buffer.from(text, "utf8").equals(bytes), unsupported);
    content = { text };
  } else content = await extractAttachment(name, bytes, signal);
  validateText(content.text);
  doc.digest = digest;
  doc.extracted = {
    ...content,
    name,
    ...(entryId !== undefined ? { entryId: str(entryId) } : {}),
  };
  return doc.extracted;
}

export async function readDocument(
  doc: LocalDocument,
  signal?: AbortSignal,
  entryId?: unknown,
): Promise<ReadContent> {
  try {
    const { root } = await folders();
    await checkPath(doc, root, doc);
    signal?.throwIfAborted();
    check(
      entryId === undefined || attachmentFormat(doc.name) === "zip",
      "Only ZIP files have entry ids.",
    );
    check(attachmentFormat(doc.name) !== "media", "Use inspect_image for a picture or insert_attachment to add media to a page.");
    const file = await open(doc.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    try {
      let content: ReadContent;
      if (attachmentFormat(doc.name) === "text") {
        const { text } = await textFrom(file, doc, doc);
        const digest = fingerprint(text);
        check(!doc.digest || doc.digest === digest, conflict);
        doc.digest = digest;
        content = { name: doc.name, text };
      } else {
        const { bytes } = await bytesFrom(file, doc, doc);
        content = await documentBody(doc, bytes, entryId, signal);
      }
      await checkPath(doc, root, doc);
      signal?.throwIfAborted();
      return content;
    } finally {
      await file.close();
    }
  } catch (error) {
    signal?.throwIfAborted();
    throw error instanceof ToolError ? error : new ToolError(missing);
  }
}

/** Normalize line endings in inserted text only. The remaining bytes,
 * including a UTF-8 BOM, retain their original spelling. */
export function changedText(before: string, args: Args) {
  const bom = before.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = before.slice(bom.length);
  const eol = body.match(/\r\n|\r|\n/)?.[0] ?? "\n";
  const normalized = (s: string) => s.replace(/\r\n?|\n/g, eol);
  check(typeof args.text === "string", "Provide the exact replacement text.");
  const text = normalized(args.text.replace(/^\uFEFF/, ""));
  let after: string;
  switch (args.action) {
    case "append":
      after = body + text;
      break;
    case "prepend":
      after = text + body;
      break;
    case "replace_all":
      check(
        text.trim(),
        "A complete rewrite must include the new file contents.",
      );
      after = text;
      break;
    case "replace_text": {
      const find = normalized(str(args.find));
      const first = body.indexOf(find);
      check(
        find && first >= 0,
        "No matching text. Read the attached document first.",
      );
      check(
        args.all === true || body.indexOf(find, first + 1) === -1,
        "Multiple matches. Specify more surrounding text.",
      );
      // Check expansion before allocating. Both the source and the
      // replacement can be large even though each fits on its own.
      let size = Buffer.byteLength(before);
      const growth = Buffer.byteLength(text) - Buffer.byteLength(find);
      if (growth > 0) {
        for (
          let at = first;
          at >= 0;
          at = body.indexOf(find, at + find.length)
        ) {
          size += growth;
          check(size <= MAX_BYTES, unsupported);
        }
      }
      after = body.replaceAll(find, () => text);
      break;
    }
    default:
      throw new ToolError("Unsupported file operation.");
  }
  check(!body.trim() || after.trim(), "The entire file cannot be erased.");
  validateText(bom + after);
  return bom + after;
}

type Plan = {
  file: FileHandle;
  target: FileIdentity;
  version: Version;
  original: Buffer;
  next: Buffer;
  doc?: LocalDocument;
  changed?: Version;
  key: string;
  grants: string;
  backup?: Awaited<ReturnType<typeof reserveCopy>>;
  keep?: boolean;
};

function fileDigest(name: string, bytes: Buffer) {
  if (officeFormat(name))
    return createHash("sha256").update(bytes).digest("hex");
  const text = bytes.toString("utf8");
  check(Buffer.from(text, "utf8").equals(bytes), unsupported);
  validateText(text);
  return fingerprint(text);
}

async function writeTo(file: FileHandle, buffer: Buffer) {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await file.write(
      buffer,
      offset,
      buffer.length - offset,
      offset,
    );
    check(bytesWritten, "Could not finish writing the document.");
    offset += bytesWritten;
  }
  await file.truncate(buffer.length);
  await file.sync();
}

/** Multiple edits to one file are undone in reverse order in memory, then
 * flushed once. Keep the descriptor open to preserve Finder tags, ownership
 * and permissions even when another program renames the path. An exclusive
 * private recovery copy is synced before writing and retained until commit. */
export class FileBatch {
  private plans = new Map<string, Plan>();
  readonly assets: AssetBatch;
  constructor(private actor: Actor) { this.assets = new AssetBatch(actor); }

  private async plan(target: FileIdentity) {
    check(
      attachmentFormat(target.path) === "text" || officeFormat(target.path),
      "This attachment is read-only.",
    );
    const key = fingerprint([target.dev, target.ino]);
    const known = this.plans.get(key);
    if (known) {
      check(known.target.path === target.path, conflict);
      return known;
    }
    const { root, grants } = await folders();
    await checkPath(target, root);
    const file = await open(target.path, O_RDWR | O_NOFOLLOW | O_NONBLOCK);
    try {
      const { bytes, version } = await bytesFrom(file, target);
      check(
        !officeFormat(target.path) || bytes.length <= MAX_EDITABLE_OFFICE_BYTES,
        unsupported,
      );
      const plan: Plan = {
        target,
        file,
        version,
        original: bytes,
        next: bytes,
        grants,
        key,
      };
      this.plans.set(key, plan);
      return plan;
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  async update(
    doc: LocalDocument,
    transform: (input: Buffer) => Promise<Buffer>,
  ) {
    check(doc.editable, "This attachment is read-only.");
    check(
      doc.digest,
      "Use read_local_file on the attachment before editing it.",
    );
    const target = { path: doc.path, dev: doc.dev, ino: doc.ino };
    const plan = await this.plan(target);
    check(
      plan.version.modified === doc.modified &&
        doc.digest === fileDigest(doc.name, plan.next),
      conflict,
    );
    const before = plan.next;
    const after = await transform(Buffer.from(before));
    const office = officeFormat(doc.name);
    if (office)
      check(
        after.length <= MAX_EDITABLE_OFFICE_BYTES,
        "The edited Office file would exceed 2 MB.",
      );
    else {
      const result = after.toString("utf8");
      validateText(result);
      checkDelimitedChange(doc.name, before.toString("utf8"), result);
    }
    const patch: FilePatch = {
      kind: "file",
      target,
      after: fileDigest(doc.name, after),
      before: before.toString(office ? "base64" : "utf8"),
      ...(office ? { encoding: "base64" as const } : {}),
    };
    plan.next = after;
    plan.doc = doc;
    return { patch, before, after };
  }

  async edit(doc: LocalDocument, args: Args) {
    check(
      attachmentFormat(doc.name) === "text",
      "Use a document-specific editing tool for Office attachments.",
    );
    const { patch, before, after } = await this.update(doc, async (bytes) =>
      Buffer.from(changedText(bytes.toString("utf8"), args), "utf8"),
    );
    return {
      patch,
      before: before.toString("utf8"),
      after: after.toString("utf8"),
    };
  }

  async undo(value: unknown) {
    const item = asObject(value);
    const { path, dev, ino } = asObject(item.target);
    check(
      item.kind === "file" &&
        typeof path === "string" &&
        typeof ino === "string" &&
        typeof dev === "string" &&
        typeof item.before === "string",
      conflict,
    );
    const plan = await this.plan({ path, dev, ino });
    const office = officeFormat(path);
    check(
      office ? item.encoding === "base64" : item.encoding === undefined,
      conflict,
    );
    check(item.after === fileDigest(path, plan.next), conflict);
    if (office) {
      const bytes = Buffer.from(item.before, "base64");
      check(
        bytes.length &&
          bytes.length <= MAX_EDITABLE_OFFICE_BYTES &&
          bytes.toString("base64") === item.before,
        conflict,
      );
      plan.next = bytes;
    } else {
      validateText(item.before);
      plan.next = Buffer.from(item.before, "utf8");
    }
  }

  async flush(signal?: AbortSignal) {
    for (const plan of this.plans.values()) {
      if (plan.original.equals(plan.next)) continue;
      signal?.throwIfAborted();
      plan.backup = await reserveCopy(
        plan.grants,
        plan.key,
        this.actor,
        basename(plan.target.path),
        plan.original,
      );
      this.locked.add(plan);
    }
    for (const plan of this.locked) {
      const { file, target, version } = plan;
      const { root } = await folders();
      await checkPath(target, root, version);
      check(
        (await bytesFrom(file, target, version)).bytes.equals(plan.original),
        conflict,
      );
      signal?.throwIfAborted();
      try {
        await writeTo(file, plan.next);
        const read = await bytesFrom(file, target);
        check(read.bytes.equals(plan.next), conflict);
        plan.changed = read.version;
        await checkPath(target, root, plan.changed);
      } catch (error) {
        // Retain the private copy when a write may be incomplete.
        if (!plan.changed) {
          plan.keep = true;
          throw new ToolError(
            "The write may be incomplete. Find the original in Settings → AI → Recovery copies.",
          );
        }
        throw error;
      }
    }
  }

  private locked = new Set<Plan>();

  async finish(committed: boolean) {
    await this.assets.finish(committed);
    let failed = false;
    for (const plan of this.plans.values()) {
      try {
        if (plan.changed && !committed) {
          const now = await bytesFrom(plan.file, plan.target, plan.changed);
          check(now.bytes.equals(plan.next), conflict);
          await writeTo(plan.file, plan.original);
          check(
            (await bytesFrom(plan.file, plan.target)).bytes.equals(
              plan.original,
            ),
            conflict,
          );
        } else if (plan.changed && plan.doc) {
          Object.assign(plan.doc, plan.changed, {
            digest: fileDigest(plan.doc.name, plan.next),
            extracted: undefined,
          });
        }
        if (plan.keep) await plan.backup?.preserve();
        else await plan.backup?.discard();
      } catch {
        failed = true;
        await plan.backup?.preserve().catch(() => {});
      } finally {
        await plan.file.close().catch(() => {});
      }
    }
    if (failed && !committed)
      throw new ToolError(
        "The file may have changed. Find the original in Settings → AI → Recovery copies.",
      );
  }
}

export async function withFiles<T>(
  actor: Actor,
  operation: (batch: FileBatch) => Promise<T>,
): Promise<T> {
  const batch = new FileBatch(actor);
  let committed = false;
  try {
    const result = await operation(batch);
    committed = true;
    return result;
  } finally {
    await batch.finish(committed);
  }
}

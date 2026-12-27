import type { Prisma } from "@prisma/client";
import type { RichNode } from "@/lib/blocks";
import { prisma } from "@/lib/db";
import { MAX_TEXT_BYTES } from "@/lib/agent-files";
import { mimeForExt } from "@/lib/file-type";
import { pageSearchText } from "@/lib/search";
import { localMode } from "@/lib/local-mode";
import { parsePageContent } from "@/lib/validation";
import { readZipDirectory, readZipEntry } from "@/lib/zip-archive";
import { AssetBatch } from "./agent/asset-batch";
import { canFileIn, type DestinationActor } from "./page-destination";
import { check, ToolError } from "./agent/common";
import { extractDocumentPages } from "./agent/reader";
import { readEpub } from "./import-book";
import { recordImport } from "./import-history";

/** Only pass a freshly bounded package to the Word converter. A second
 * unzipper may interpret duplicate paths and advertised sizes differently. */
export async function boundedWordDocument(file: File) {
  const bad = "That file is not a readable .docx document.";
  const tooLarge = "This Word document is too large to convert.";
  const data = Buffer.from(await file.arrayBuffer());
  const directory = readZipDirectory(data);
  check(
    directory.ok &&
      directory.entries.some((e) => e.name === "word/document.xml"),
    bad,
  );
  check(directory.entries.length <= 3500, tooLarge);
  const { default: JSZip } = await import("jszip");
  const archive = new JSZip();
  let budget = 28 * MAX_TEXT_BYTES;
  const seen = new Set<string>();
  for (const entry of directory.entries) {
    if (entry.dir) continue;
    const name = entry.name;
    if (!/^(?:word\/|_rels\/|docProps\/|\[Content_Types\]\.xml$)/.test(name))
      continue;
    check(!seen.has(name), bad);
    seen.add(name);
    const limit = Math.min(budget, 8 * MAX_TEXT_BYTES);
    check(entry.uncompressedSize <= limit, tooLarge);
    const content = readZipEntry(data, entry, limit);
    check(content.ok, bad);
    budget -= content.bytes.byteLength;
    if (/\.(xml|rels)$/i.test(name))
      check(
        !/<!DOCTYPE|<!ENTITY/i.test(new TextDecoder().decode(content.bytes)),
        bad,
      );
    archive.file(name, content.bytes);
  }
  return new File(
    [await archive.generateAsync({ type: "arraybuffer" })],
    file.name,
    { type: mimeForExt("docx") },
  );
}

export function decodeText(data: Uint8Array) {
  try {
    const text = new TextDecoder("utf-8", { fatal: true })
      .decode(data)
      .replace(/\r\n?/g, "\n");
    if (text.includes("\u0000")) throw new Error();
    check(text.trim(), "That file is empty.");
    return text;
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError("Choose a UTF-8 text file.");
  }
}

export function textParagraphs(text: string): RichNode[] {
  const lines = text.split("\n");
  check(
    lines.length <= 20000,
    "This document contains too many lines for one page.",
  );
  return lines.map((line) =>
    line
      ? { type: "paragraph", content: [{ type: "text", text: line }] }
      : { type: "paragraph" },
  );
}

export function sectionsToBlocks(
  sections: string[],
  kind: "pdf" | "pptx",
  zh: boolean,
) {
  const content: RichNode[] = [];
  let empty = 0;
  sections.forEach((text, i) => {
    if (!text.trim()) {
      empty++;
      return;
    }
    const title =
      kind === "pdf"
        ? zh
          ? "第 " + (i + 1) + " 页"
          : "Page " + (i + 1)
        : zh
          ? "幻灯片 " + (i + 1)
          : "Slide " + (i + 1);
    content.push({
      type: "heading",
      attrs: { level: 2 },
      content: [{ type: "text", text: title }],
    });
    content.push(...textParagraphs(text));
  });
  return { content, empty };
}

/** The caller has verified workspace edit access. Imports are always new
 * pages. A failed import must not leave a page or an orphaned original. */
export async function saveDocument(
  actor: DestinationActor,
  file: File,
  kind: "text" | "pdf" | "pptx" | "epub",
  zh: boolean,
  signal: AbortSignal,
  editedTitle?: string,
  parentId: string | null = null,
) {
  const { userId, workspaceId } = actor;
  const data = Buffer.from(await file.arrayBuffer());
  const title = (
    editedTitle?.trim() ||
    file.name.replace(/\.[^.]+$/, "").trim() ||
    file.name
  ).slice(0, 200);
  const localOriginal = kind !== "text" && localMode();
  const warnings: string[] = [];
  let pages = 1;
  let content: RichNode[];
  if (kind === "epub") {
    const book = await readEpub(data);
    content = book.blocks;
    pages = book.chapters;
  } else if (kind === "text") {
    content = textParagraphs(decodeText(data));
  } else {
    const sections = await extractDocumentPages(kind, data, signal);
    const blocks = sectionsToBlocks(sections, kind, zh);
    pages = sections.length;
    content = blocks.content;
    check(content.length || localOriginal, "No selectable text was found.");
    if (blocks.empty === pages)
      warnings.push("The original was saved. No selectable text was found.");
    else if (blocks.empty)
      warnings.push(
        "Some pages contain no selectable text. Their page numbers were skipped.",
      );
  }
  signal.throwIfAborted();
  const batch = new AssetBatch(actor);
  let committed = false;
  try {
    const page = await prisma.$transaction(async (tx) => {
      if (parentId)
        check(
          await canFileIn(actor, parentId, "PAGE", tx),
          "Choose a page you can edit in this workspace.",
        );
      const last = await tx.page.findFirst({
        where: { workspaceId, parentId },
        orderBy: { position: "desc" },
        select: { position: true },
      });
      const page = await tx.page.create({
        data: {
          title,
          parentId,
          workspaceId,
          createdById: userId,
          icon: kind === "epub" ? "📖" : "📄",
          position: (last?.position ?? 0) + 1000,
        },
        select: { id: true },
      });
      if (localOriginal) {
        const { url } = await batch.copy(
          tx,
          page.id,
          file.name,
          data,
          kind,
          kind === "epub" ? "application/epub+zip" : mimeForExt(kind),
        );
        content.unshift(
          kind === "pdf"
            ? { type: "pdfPreview", attrs: { url, title: file.name } }
            : {
                type: "image",
                attrs: { src: url, alt: file.name, mediaType: "file" },
              },
        );
      }
      const result = parsePageContent(JSON.stringify({ type: "doc", content }));
      if (!result.ok) throw new ToolError(result.error);
      signal.throwIfAborted();
      await tx.page.update({
        where: { id: page.id },
        data: {
          content: result.doc as Prisma.InputJsonValue,
          searchText: pageSearchText(title, result.doc),
        },
      });
      return page;
    });
    committed = true;
    await recordImport(workspaceId, userId, page.id, kind);
    return {
      ok: true,
      id: page.id,
      pages,
      warnings,
      counts: { imported: 1, failed: 0, skippedCells: 0, skippedColumns: 0 },
    };
  } finally {
    await batch.finish(committed);
  }
}

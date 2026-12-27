import { posix } from "node:path";
import { parseStringPromise, processors } from "xml2js";
import { z } from "zod";
import type { RichNode } from "@/lib/blocks";
import { HTML_TOO_COMPLEX_ERROR, underHtmlScanBudget } from "@/lib/html-budget";
import { parseGoogleDoc } from "@/lib/import-gdocs";
import { MAX_TEXT_BYTES } from "@/lib/agent-files";
import { readZipDirectory, readZipEntry } from "@/lib/zip-archive";
import { check, ToolError } from "./agent/common";

const invalid = "That EPUB could not be read. Choose an unprotected book.";
const large = "This book is too large to import as one page.";
const noChapter = "No readable chapters were found in this book.";
const root = z.object({
  container: z.object({
    rootfiles: z
      .array(
        z.object({
          rootfile: z
            .array(z.object({ $: z.object({ "full-path": z.string() }) }))
            .nonempty(),
        }),
      )
      .nonempty(),
  }),
});
const manifest = z.object({
  package: z.object({
    manifest: z
      .array(
        z.object({
          item: z.array(
            z.object({
              $: z.object({
                id: z.string(),
                href: z.string(),
                "media-type": z.string(),
              }),
            }),
          ),
        }),
      )
      .nonempty(),
    spine: z
      .array(
        z.object({
          itemref: z.array(
            z.object({
              $: z.object({ idref: z.string(), linear: z.string().optional() }),
            }),
          ),
        }),
      )
      .nonempty(),
  }),
});

function path(base: string, href: string) {
  const file = decodeURIComponent(href.split(/[?#]/, 1)[0]);
  check(file && !/^\/|:|\\|\0/.test(file), invalid);
  const target = posix.join(base, file);
  check(target !== ".." && !target.startsWith("../"), invalid);
  return target;
}
function metadata(xml: string) {
  check(!/<!DOCTYPE|<!ENTITY/i.test(xml), invalid);
  return parseStringPromise(xml, {
    strict: true,
    tagNameProcessors: [processors.stripPrefix],
  });
}

/** Follow the OPF spine, never the archive's physical order. Do not open
 * external resources or extract files to the filesystem. */
export async function readEpub(buffer: Buffer) {
  try {
    const directory = readZipDirectory(buffer);
    check(directory.ok, invalid);
    check(directory.entries.length <= 5000, large);
    const entries = new Map(directory.entries.map((e) => [e.name, e]));
    check(entries.size === directory.entries.length, invalid);
    let remaining = MAX_TEXT_BYTES * 5;
    function read(name: string, max = MAX_TEXT_BYTES) {
      const file = entries.get(name);
      check(file && !file.dir, invalid);
      const cap = Math.min(max, remaining);
      check(file.uncompressedSize <= cap, large);
      const part = readZipEntry(buffer, file, cap);
      check(part.ok, invalid);
      remaining -= part.bytes.length;
      return new TextDecoder("utf-8", { fatal: true }).decode(part.bytes);
    }
    const container = root.parse(
      await metadata(read("META-INF/container.xml", 65536)),
    );
    const opf = path(
      "",
      container.container.rootfiles[0].rootfile[0].$["full-path"],
    );
    const { manifest: items, spine } = manifest.parse(
      await metadata(read(opf)),
    ).package;
    const files = new Map(items[0].item.map(({ $ }) => [$.id, $]));
    check(spine[0].itemref.length <= 500, large);
    const blocks: RichNode[] = [];
    let chapters = 0;
    for (const { $ } of spine[0].itemref) {
      const file = files.get($.idref);
      if (
        $.linear === "no" ||
        !file ||
        !["application/xhtml+xml", "text/html"].includes(file["media-type"])
      )
        continue;
      const html = read(
        path(posix.dirname(opf), file.href),
        2 * MAX_TEXT_BYTES,
      );
      check(!/<!ENTITY/i.test(html), invalid);
      check(underHtmlScanBudget(html), HTML_TOO_COMPLEX_ERROR);
      const section = parseGoogleDoc({ html });
      if (!section.blocks.length) continue;
      check(blocks.length + section.blocks.length < 20000, large);
      if (chapters++) blocks.push({ type: "horizontalRule" });
      blocks.push(...section.blocks);
    }
    check(chapters, noChapter);
    return { blocks, chapters };
  } catch (error) {
    throw error instanceof ToolError ? error : new ToolError(invalid);
  }
}

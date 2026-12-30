// Isolated, single-use extraction. Only receives bytes from the attachment
// descriptor on stdin. No path, workspace, inherited environment or API key.
// Office XML entries are decompressed under hard byte limits by the parent.
import { stdin, stdout } from "node:process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

// This is a data-only loader for the packaged Adobe maps. It accepts no
// document-provided URL or path, and cannot fetch fonts or remote resources.
class LocalCharacterMaps {
  async fetch({ kind, filename }) {
    if (kind !== "cMapUrl" || typeof filename !== "string" ||
        !/^[A-Za-z0-9_-]{1,80}\.bcmap$/.test(filename)) throw new Error("invalid");
    const bytes = await readFile(join("public", "vendor", "pdfjs", "cmaps", filename));
    return new Uint8Array(bytes);
  }
}

const MAX_TEXT = 1024 * 1024;
const limit = () => {
  throw new Error("limit");
};
const invalid = () => {
  throw new Error("invalid");
};

async function readPdf(buffer, sections = false) {
  if (!buffer.subarray(0, 1024).includes(Buffer.from("%PDF-"))) invalid();
  const { getDocumentProxy, extractText } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(buffer), {
    isEvalSupported: false,
    useWasm: false,
    useWorkerFetch: false,
    cMapPacked: true,
    BinaryDataFactory: LocalCharacterMaps,
    useSystemFonts: false,
    disableFontFace: true,
    enableXfa: false,
    disableAutoFetch: true,
    verbosity: 0,
    maxImageSize: 0,
  });
  try {
    if (pdf.numPages > 500) limit();
    const parts = [];
    let bytes = 0;
    for (let i = 1; i <= pdf.numPages; ++i) {
      const page = (await extractText(pdf, { pages: [i] })).text[0]
        .replaceAll("\0", "")
        .trim();
      bytes += Buffer.byteLength(page);
      if (bytes > MAX_TEXT) limit();
      if (sections) parts.push(page);
      else if (page) parts.push("[Page " + i + "]\n" + page);
      (await pdf.getPage(i)).cleanup();
    }
    if (sections) return { sections: parts };
    return { text: parts.join("\n\n"), pages: pdf.numPages };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

async function office(kind, buffer, sections = false) {
  const { default: sax } = await import("sax");
  const input = JSON.parse(buffer.toString("utf8"));
  const command = Array.isArray(input) ? null : input.command;
  const xml = new Map(command ? input.xml : input);
  const edit = command ? await import("./agent-office.mjs") : null;
  let count = 0;
  function walk(name, open, text = () => {}, close = () => {}) {
    const body = xml.get(name);
    if (!body || /<!DOCTYPE|<!ENTITY/i.test(body)) invalid();
    const parser = sax.parser(true, { strictEntities: true });
    let depth = 0;
    parser.onopentag = (tag) => {
      if (++depth > 96 || ++count > 500000) limit();
      open(tag.name, tag.attributes, parser);
    };
    parser.ontext = parser.oncdata = text;
    parser.onclosetag = (name) => {
      depth--;
      close(name, parser);
    };
    parser.write(body).close();
  }

  if (edit) edit.guardParts(xml, walk);

  // Only relationship ids to other named entries in this document can
  // resolve. No external URLs, templates, macros or formula evaluation.
  function relationships(path, base) {
    const targets = new Map();
    if (xml.has(path))
      walk(path, (tag, attrs) => {
        if (
          tag !== "Relationship" ||
          !attrs.Target ||
          attrs.TargetMode === "External"
        )
          return;
        const target = attrs.Target.startsWith("/")
          ? attrs.Target.slice(1)
          : base + attrs.Target;
        if (xml.has(target)) targets.set(attrs.Id, target);
      });
    return targets;
  }

  // Keep the text search used for editing in step with the model's
  // visible reading. A skipped run is a boundary, never a join between
  // two words on either side of a hidden field or a deleted revision.
  function walkVisible(path, open, read, close) {
    const frames = [];
    let skip = 0;
    walk(
      path,
      (tag, attrs, parser) => {
        if (skip) {
          skip++;
          return;
        }
        let owner;
        if (
          ["w:vanish", "w:webHidden", "w:specVanish"].includes(tag) &&
          !["0", "false", "off"].includes(attrs["w:val"])
        )
          owner = "w:r";
        if (tag === "p:cNvPr" && ["true", "1"].includes(attrs.hidden)) {
          owner = frames.findLast((n) =>
            ["p:sp", "p:grpSp", "p:graphicFrame", "p:cxnSp", "p:pic"].includes(
              n,
            ),
          );
        }
        const i = owner ? frames.lastIndexOf(owner) : -1;
        if (i >= 0) {
          skip = frames.length - i + 1;
          frames.length = i;
        } else if (
          tag === "w:del" ||
          tag === "w:moveFrom" ||
          tag === "mc:AlternateContent" ||
          (tag === "p:sld" && ["0", "false"].includes(attrs.show))
        ) {
          skip = 1;
        }
        if (skip) {
          open("latent:gap", {}, parser);
          close("latent:gap", parser);
          return;
        }
        frames.push(tag);
        open(tag, attrs, parser);
      },
      (value) => {
        if (!skip) read(value);
      },
      (tag, parser) => {
        if (skip) {
          skip--;
          return;
        }
        frames.pop();
        close(tag, parser);
      },
    );
  }

  function prose(path, prefix) {
    let out = "",
      reading = false;
    walkVisible(
      path,
      (tag) => {
        if (tag === prefix + "t") reading = true;
        if (tag === prefix + "tab") out += "\t";
        if (tag === prefix + "br") out += "\n";
      },
      (value) => {
        if (reading) out += value;
      },
      (tag) => {
        if (tag === prefix + "t") reading = false;
        if (tag === prefix + "p" || tag === prefix + "tr") out += "\n";
        if (tag === prefix + "tc") out = out.replace(/\n$/, "\t");
      },
    );
    return out.replace(/\n{3,}/g, "\n\n").trim();
  }
  if (kind === "docx" && edit)
    return {
      patch: edit.proseChange(
        xml,
        walkVisible,
        "word/document.xml",
        "w:",
        command,
      ),
    };
  if (kind === "docx") return { text: prose("word/document.xml", "w:") };
  if (kind === "pptx") {
    const map = relationships("ppt/_rels/presentation.xml.rels", "ppt/");
    const slides = [];
    if (xml.has("ppt/presentation.xml"))
      walk("ppt/presentation.xml", (tag, attrs) => {
        if (tag === "p:sldId" && map.has(attrs["r:id"]))
          slides.push(map.get(attrs["r:id"]));
      });
    if (!slides.length) {
      slides.push(
        ...[...xml.keys()]
          .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
          .sort((a, b) => a.localeCompare(b, "en", { numeric: true })),
      );
    }
    if (slides.length > 500) limit();
    if (sections && !slides.length) invalid();
    if (edit)
      return {
        patch: edit.proseChange(
          xml,
          walkVisible,
          slides[command.slide - 1],
          "a:",
          command,
        ),
      };
    let bytes = 0;
    const parts = slides.map((name, i) => {
      const body = prose(name, "a:");
      bytes += Buffer.byteLength(body);
      if (bytes > MAX_TEXT) limit();
      if (sections) return body;
      return body && "[Slide " + (i + 1) + "]\n" + body;
    });
    if (sections) return { sections: parts };
    return { text: parts.filter(Boolean).join("\n\n"), pages: slides.length };
  }
  if (kind !== "xlsx") invalid();

  const map = relationships("xl/_rels/workbook.xml.rels", "xl/");
  const sheets = [];
  let from1904 = false;
  walk("xl/workbook.xml", (tag, attrs) => {
    if (tag === "workbookPr")
      from1904 = attrs.date1904 === "1" || attrs.date1904 === "true";
    if (tag !== "sheet" || (attrs.state && attrs.state !== "visible")) return;
    const path = map.get(attrs["r:id"]);
    if (!path) invalid();
    sheets.push({ name: attrs.name, path });
  });
  if (sheets.length > 40) limit();
  const shared = [];
  if (xml.has("xl/sharedStrings.xml")) {
    let entry = "",
      reading = false,
      phonetic = false;
    walk(
      "xl/sharedStrings.xml",
      (tag) => {
        if (tag === "si") entry = "";
        if (tag === "rPh") phonetic = true;
        if (tag === "t" && !phonetic) reading = true;
      },
      (value) => {
        if (reading) entry += value;
      },
      (tag) => {
        if (tag === "rPh") phonetic = false;
        if (tag === "t") reading = false;
        if (tag === "si") shared.push(entry);
      },
    );
  }

  // Serial dates are numbers in Excel, with the display format on the
  // cell style. Do not turn a plain identifier or measurement into a date.
  const dateFormats = new Set([
    14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 55,
    56, 57, 58,
  ]);
  const dates = new Set();
  if (xml.has("xl/styles.xml")) {
    let inStyles = false,
      style = 0;
    walk(
      "xl/styles.xml",
      (tag, attrs) => {
        if (
          tag === "numFmt" &&
          /([dy]{2}|yy)/i.test((attrs.formatCode || "").replace(/"[^"]*"/g, ""))
        ) {
          dateFormats.add(Number(attrs.numFmtId));
        }
        if (tag === "cellXfs") inStyles = true;
        if (inStyles && tag === "xf") {
          if (dateFormats.has(Number(attrs.numFmtId))) dates.add(style);
          style++;
        }
      },
      undefined,
      (tag) => {
        if (tag === "cellXfs") inStyles = false;
      },
    );
  }
  if (edit) {
    const chosen = sheets.filter((item) => item.name === command.sheet);
    if (chosen.length !== 1) invalid();
    return { patch: edit.cellChanges(xml, walk, chosen[0], command, dates) };
  }
  let cells = 0,
    length = 0,
    uncached = 0;
  const tables = sheets.map(({ name, path }) => {
    const rows = [],
      rowNumbers = [],
      hiddenColumns = new Set();
    let rowNumber = 0,
      previous = 0,
      explicit = false,
      phonetic = false;
    let row,
      hidden = false,
      date = false,
      type = "",
      col = -1,
      reading = false,
      formula = false,
      value = "",
      width = 0;
    walk(
      path,
      (tag, attrs) => {
        if (
          tag === "col" &&
          (attrs.hidden === "1" || attrs.hidden === "true")
        ) {
          const first = Number(attrs.min),
            last = Math.min(200, Number(attrs.max));
          if (first >= 1 && Number.isInteger(first))
            for (let n = first; n <= last; n++) hiddenColumns.add(n - 1);
        }
        if (tag === "row") {
          previous = rowNumber;
          explicit = attrs.r !== undefined;
          rowNumber = explicit ? Number(attrs.r) : previous + 1;
          if (
            !Number.isInteger(rowNumber) ||
            rowNumber <= previous ||
            rowNumber > 1048576
          )
            invalid();
          hidden = attrs.hidden === "1" || attrs.hidden === "true";
          row = [];
          col = -1;
        }
        if (!row || hidden) return;
        if (tag === "c") {
          const ref = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(attrs.r);
          if (attrs.r !== undefined && !ref) invalid();
          if (ref) {
            if (!explicit && col === -1) rowNumber = Number(ref[2]);
            if (
              Number(ref[2]) !== rowNumber ||
              rowNumber <= previous ||
              rowNumber > 1048576
            )
              invalid();
          }
          const next = ref
            ? [...ref[1]].reduce(
                (sum, c) => sum * 26 + c.charCodeAt(0) - 64,
                0,
              ) - 1
            : col + 1;
          if (next <= col) invalid();
          col = next;
          type = attrs.t;
          date = dates.has(Number(attrs.s || 0));
          value = "";
          formula = false;
        }
        if (tag === "f") formula = true;
        if (tag === "rPh") phonetic = true;
        if (tag === "v" || (type === "inlineStr" && tag === "t" && !phonetic))
          reading = true;
      },
      (v) => {
        if (reading && row && !hidden) value += v;
      },
      (tag) => {
        if (tag === "rPh") phonetic = false;
        if (tag === "t" || tag === "v") reading = false;
        if (row && !hidden && tag === "c") {
          if (hiddenColumns.has(col)) return;
          if (formula && !value) uncached++;
          if (!value) return;
          if (col < 0 || col >= 200) limit();
          if (
            date &&
            (!type || type === "n") &&
            Number.isFinite(Number(value))
          ) {
            const serial = Number(value);
            if (
              serial >= 0 &&
              serial < 2958466 &&
              (from1904 || serial !== 60)
            ) {
              const origin = from1904 ? 24107 : serial < 60 ? 25568 : 25569;
              const iso = new Date(
                Math.round((serial - origin) * 86400000),
              ).toISOString();
              value = Number.isInteger(serial)
                ? iso.slice(0, 10)
                : iso.slice(0, 19);
            }
          }
          if (type === "s") value = shared[Number(value)] ?? "";
          if (type === "b") value = value === "1" ? "TRUE" : "FALSE";
          length += value.length;
          if (length > MAX_TEXT) limit();
          row[col] = value;
          width = Math.max(width, col + 1);
        }
        if (tag === "row") {
          if (!hidden && row?.length) {
            rows.push(row);
            rowNumbers.push(rowNumber);
          }
          row = undefined;
        }
      },
    );
    cells += width * rows.length;
    if (cells > 100000) limit();
    return {
      name,
      rowNumbers,
      rows: rows.map((r) =>
        Array.from({ length: width }, (_, i) => r[i] ?? ""),
      ),
    };
  });
  return { tables, uncached };
}

async function main() {
  const kind = process.argv[2];
  const chunks = [];
  let length = 0;
  for await (const chunk of stdin) {
    length += chunk.length;
    if (length > 32 * 1024 * 1024) limit();
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  // Preserve the numbered boundaries (including empty pages) for the
  // workspace importer. Never infer those boundaries from document text.
  if (kind === "pages-pdf") return readPdf(bytes, true);
  if (kind === "pages-pptx") return office("pptx", bytes, true);
  const result =
    kind === "pdf" ? await readPdf(bytes) : await office(kind, bytes);
  if (result.text && Buffer.byteLength(result.text) > MAX_TEXT) limit();
  if (result.patch) return result;
  if (!result.tables?.some((sheet) => sheet.rows.length) && !result.text)
    return { error: "empty" };
  return result;
}

try {
  stdout.write(JSON.stringify(await main()));
} catch (error) {
  const code = [
    "ambiguous",
    "complex",
    "formula",
    "missing",
    "protected",
  ].includes(error?.message)
    ? error.message
    : error?.name === "PasswordException"
      ? "protected"
      : error?.message === "limit"
        ? "limit"
        : "invalid";
  stdout.write(JSON.stringify({ error: code }));
}

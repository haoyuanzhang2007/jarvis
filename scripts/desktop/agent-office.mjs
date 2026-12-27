// Used only by the isolated Office reader. Return a small set of offsets
// in the already parsed XML, never an archive, filename supplied by the
// model, or filesystem instructions.
const reject = (code) => {
  throw new Error(code);
};
const escape = (value) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const flag = (raw) => raw === "true" || raw === "1" || raw === "on";
const protectedNode =
  /^(?:.*:)?(?:documentProtection|writeProtection|modifyVerifier|sheetProtection|workbookProtection|trackRevisions|fileSharing)$/;

export function guardParts(parts, walk) {
  for (const name of [
    "word/settings.xml",
    "ppt/presentation.xml",
    "xl/workbook.xml",
  ]) {
    if (parts.has(name))
      walk(name, (tag, attrs) => {
        if (
          tag === "w:trackRevisions" &&
          ["0", "false", "off"].includes(attrs["w:val"])
        )
          return;
        if (protectedNode.test(tag)) reject("protected");
      });
  }
}

export function proseChange(parts, walk, part, prefix, { find, text }) {
  const source = parts.get(part);
  if (!source) reject("missing");
  if (!find || /[\r\n\t]/.test(find + text)) reject("invalid");
  const hidden = new Set([
    "w:del",
    "w:moveFrom",
    "w:fldSimple",
    "w:sdt",
    "w:instrText",
    "w:hyperlink",
    "a:fld",
    "mc:AlternateContent",
  ]);
  let skip = 0,
    paragraph = 0,
    field = 0,
    run,
    paragraphText = "",
    spans = [],
    matches = 0;
  let changes = [];
  function scan() {
    const at = paragraphText.indexOf(find);
    if (at !== -1) {
      if (++matches > 1 || paragraphText.indexOf(find, at + 1) !== -1)
        reject("ambiguous");
      const end = at + find.length;
      let inserted = false;
      for (const span of spans) {
        if (span.to <= at || span.from >= end) continue;
        // Removing or rewriting a field, a revision or a macro isn't an
        // ordinary text edit. Preserve every element and every run.
        if (span.special) reject("complex");
        const before = span.value.slice(0, Math.max(0, at - span.from));
        const after = span.value.slice(Math.max(0, end - span.from));
        const replacement = before + (inserted ? "" : text) + after;
        inserted = true;
        if (replacement === span.value) continue;
        let start = source.slice(span.start, span.inner);
        if (
          prefix === "w:" &&
          /^\s|\s$/u.test(replacement) &&
          !/\bxml:space\s*=/.test(start)
        ) {
          start = start.slice(0, -1) + ' xml:space="preserve">';
        }
        changes.push({
          from: span.start,
          to: span.end,
          text: start + escape(replacement),
        });
      }
    }
    spans = [];
    paragraphText = "";
  }
  walk(
    part,
    (tag, attrs, parser) => {
      if (protectedNode.test(tag)) reject("protected");
      if (skip) {
        skip++;
        return;
      }
      if (tag === "latent:gap") {
        scan();
        return;
      }
      if (hidden.has(tag)) {
        scan();
        skip = 1;
        return;
      }
      if (tag === "w:fldChar") {
        if (attrs["w:fldCharType"] === "begin") field++;
        else if (attrs["w:fldCharType"] === "end")
          field = Math.max(0, field - 1);
        scan();
        return;
      }
      if (tag === prefix + "p") {
        scan();
        paragraph++;
      }
      if (!paragraph || field) return;
      if (tag === "w:ins" || tag === "w:moveTo") reject("complex");
      if (
        tag === prefix + "br" ||
        tag === prefix + "tab" ||
        tag === "w:cr" ||
        tag === "w:drawing"
      ) {
        scan();
        return;
      }
      if (tag === prefix + "t" && !parser.tag?.isSelfClosing) {
        if (run) reject("invalid");
        run = {
          from: paragraphText.length,
          value: "",
          start: parser.startTagPosition - 1,
          inner: parser.position,
        };
      }
    },
    (value) => {
      if (run && !skip) run.value += value;
    },
    (tag, parser) => {
      if (skip) {
        skip--;
        return;
      }
      if (tag === prefix + "t" && run) {
        const end = parser.startTagPosition - 1;
        if (end < run.inner) {
          run = undefined;
          return;
        }
        paragraphText += run.value;
        if (paragraphText.length > 1024 * 1024 || spans.length > 50000)
          reject("limit");
        if (run.value)
          spans.push({
            ...run,
            to: paragraphText.length,
            end,
            special: source.slice(run.inner, end).includes("<"),
          });
        run = undefined;
      }
      if (tag === prefix + "p") {
        scan();
        paragraph--;
      }
    },
  );
  if (matches !== 1) reject("missing");
  return { path: part, changes };
}

function address(raw) {
  const m = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(raw);
  if (!m) reject("invalid");
  return {
    col: [...m[1]].reduce((n, c) => 26 * n + c.charCodeAt(0) - 64, 0),
    row: Number(m[2]),
  };
}

/** Replace an existing value without touching styles, column widths, other
 * shared-string users or the sheet layout. No formula entry point. */
export function cellChanges(parts, walk, sheet, { updates }, dates) {
  const source = parts.get(sheet.path);
  if (!source) reject("missing");
  const requested = new Map(updates.map((update) => [update.cell, update]));
  const changes = [];
  const hiddenCols = [];
  let hidden = false,
    cell,
    inside = false;
  walk(
    sheet.path,
    (tag, attrs, parser) => {
      if (protectedNode.test(tag)) reject("protected");
      if (tag === "sheetData") inside = true;
      if (tag === "col" && flag(attrs.hidden))
        hiddenCols.push([Number(attrs.min), Number(attrs.max)]);
      if (tag === "mergeCell" && attrs.ref) {
        const [a, b] = attrs.ref.split(":").map(address);
        if (
          b &&
          updates.some((update) => {
            const { col, row } = address(update.cell);
            return col >= a.col && col <= b.col && row >= a.row && row <= b.row;
          })
        )
          reject("complex");
      }
      if (tag === "row") hidden = flag(attrs.hidden);
      if (tag === "c" && inside) {
        if (!requested.has(attrs.r)) return;
        if (
          cell ||
          hidden ||
          hiddenCols.some(([min, max]) => {
            const c = address(attrs.r).col;
            return c >= min && c <= max;
          })
        )
          reject("missing");
        if (
          attrs.cm ||
          attrs.vm ||
          attrs.ph ||
          attrs.t === "e" ||
          attrs.t === "str" ||
          attrs.t === "d" ||
          dates.has(Number(attrs.s || 0))
        )
          reject("complex");
        cell = {
          start: parser.startTagPosition - 1,
          inner: parser.position,
          r: attrs.r,
          style: attrs.s,
          type: attrs.t || "n",
        };
      } else if (cell) {
        if (tag === "f") reject("formula");
        if (!["v", "is", "t"].includes(tag)) reject("complex");
      }
    },
    undefined,
    (tag, parser) => {
      if (tag === "sheetData") inside = false;
      if (tag !== "c" || !cell) return;
      const { r, style, start, inner } = cell;
      const { to } = requested.get(r);
      if (style !== undefined && !/^\d{1,8}$/.test(style)) reject("invalid");
      const xml = source.slice(start, inner);
      // Unknown attributes can encode references, extensions or rich types
      // whose interpretation changes when the cell type changes.
      if (!/^<c(?:\s+(?:r|s|t)\s*=\s*(?:"[^"]*"|'[^']*'))*\s*\/?>$/.test(xml))
        reject("complex");
      if (!["n", "s", "inlineStr", "b"].includes(cell.type)) reject("complex");
      const begin =
        '<c r="' + r + '"' + (style == null ? "" : ' s="' + style + '"');
      let body;
      if (typeof to === "boolean") body = ' t="b"><v>' + (to ? 1 : 0) + "</v>";
      else if (typeof to === "number")
        body = ' t="n"><v>' + String(to) + "</v>";
      else
        body =
          ' t="inlineStr"><is><t xml:space="preserve">' +
          escape(to) +
          "</t></is>";
      changes.push({
        from: start,
        to: parser.position,
        text: begin + body + "</c>",
      });
      cell = undefined;
    },
  );
  if (changes.length !== requested.size) reject("missing");
  return { path: sheet.path, changes };
}

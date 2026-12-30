import { listItemAttrs, orderedStart, exportedListStyles } from "./list-markers";
import { columnHtmlAttrs } from "./article-columns";
import { cellHtmlAttrs } from "./table-cell";
import { calloutIconHtml } from "./callout-decoration";
import { customEmojiHtml } from "./custom-emoji";
import { tabInfo } from "./article-tabs";
import {visualMarkdown,visualText,visualNode,readVisualFence} from "./visuals/spec";
import { meetingText } from "./meeting-notes";
import { mediaHtml, parseMediaLine } from "./media-export";
import { toggleContent } from "./toggle-content";
import { chatAttribution } from "./chat-import/share-link";
import { xPostAttribution } from "./x-post";
/**
 * Import/export helpers. `markdownToDoc` is a small, deliberately scoped
 * Markdown parser (headings, lists, tasks, quotes, code fences, rules, inline
 * marks) used by the Markdown import. `pageToMarkdown` reuses the block
 * serialiser. CSV output is generic (columns + matrix) and fully escaped.
 */

import { docToMarkdown, type BlockDoc, type RichNode } from "./blocks";
import { blockToTipTap, inlineToTipTap, listToTipTap, parseInline, readMarkdownList, readMarkdownTable } from "./markdown";
import { parseIndented } from "./indent-markdown";
import { latexFence } from "./full-latex";
import { parseFenceOptions, formatCaption } from "./code-block";
import { diagramToMermaid } from "./diagrams/uml";
import { TAG_SEQUENCE } from "./palette";
import { DEFAULT_PULL_QUOTE_SIZE, isPullQuoteSize } from "./pull-quote";
import { sanitizeHref } from "./validation";

/**
 * Recognise the optional `{lineNumbers caption="…"}` fence options the editor
 * writes out (`code-block.ts`'s `formatCaption` normalises the caption). The
 * language is whatever precedes the trailing `{…}` group, so a language-less
 * fence keeps working; unknown tokens are ignored.
 */
function parseFenceInfo(info: string | undefined): {
  language: string;
  lineNumbers?: boolean;
  wrap?: boolean;
  caption?: string;
} {
  const text = (info ?? "").trim();
  const optionMatch = /\{([^}]*)\}\s*$/.exec(text);
  const language = (optionMatch ? text.slice(0, optionMatch.index) : text).trim();
  const options = optionMatch?.[1] ?? "";
  return { language, ...parseFenceOptions(options) };
}

/** A leading `[!large]` line inside a blockquote marks it as a pull quote. */
const PULL_QUOTE_MARKER = /^\[!large\]$/i;

type ImportedNode = ReturnType<typeof inlineToTipTap>[number];
const paragraph = (text: string): ImportedNode => ({
  type: "paragraph",
  content: inlineToTipTap(parseInline(text)),
});

function readEquation(lines: string[], start: number) {
  const first = lines[start].trim();
  const end = first.startsWith("$$") ? "$$" : first.startsWith("\\[") ? "\\]" : null;
  if (!end) return null;
  let value = first.slice(2);
  let next = start + 1;
  while (!value.includes(end) && next < lines.length && value.length <= 8192) {
    value += "\n" + lines[next++];
  }
  const close = value.indexOf(end);
  if (close < 0 || value.slice(close + 2).trim() || close > 8194) return null;
  const latex = value.slice(0, close).trim();
  return latex ? { latex, next } : null;
}

function importBlocks(markdown: string, depth = 0): ImportedNode[] {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const content: ImportedNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    const marker=/^(`{3,}|~{3,})/.exec(line.trimStart())?.[1];
    if (marker) {
      const fence = parseFenceInfo(line.trim().slice(marker.length));
      const buffer: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i].trim().startsWith(marker)&&/^[`~]+$/.test(lines[i].trim()))) {
        buffer.push(lines[i]);
        i += 1;
      }
      const body = buffer.join("\n");
      const closed = i < lines.length;
      if (closed) i += 1;
      if (closed && latexFence(fence.language, body)) {
        content.push({ type: "blockMath", attrs: { latex: body } });
        continue;
      }
      const visual = closed && readVisualFence(fence.language, body, fence.caption);
      if(visual){content.push(visualNode(visual));continue}
      content.push({
        type: "codeBlock",
        attrs: {
          language: fence.language || null,
          ...(fence.lineNumbers ? { lineNumbers: true } : {}),
          ...(fence.wrap?{wrap:true}:{}),
          ...(fence.caption ? { caption: fence.caption } : {}),
        },
        content: body ? [{ type: "text", text: body }] : [],
      });
      continue;
    }

    const equation = readEquation(lines, i);
    if (equation) {
      content.push({ type: "blockMath", attrs: { latex: equation.latex } });
      i = equation.next;
      continue;
    }
    const table = readMarkdownTable(lines, i, true);
    if (table) {
      content.push(...blockToTipTap(table.block));
      i = table.next;
      continue;
    }

    const media = parseMediaLine(line);
    if (media) {
      content.push(media);
      i += 1;
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      content.push({
        type: "heading",
        attrs: { level: heading[1].length },
        content: inlineToTipTap(parseInline(heading[2])),
      });
      i += 1;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      content.push({ type: "horizontalRule" });
      i += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const buffer: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        buffer.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      // A leading `[!large]` marker (the pull-quote form, see `pull-quote.ts`)
      // sets the display scale and is consumed, not quoted.
      const marker = buffer.findIndex((entry) => entry.trim() !== "");
      const isLarge = marker !== -1 && PULL_QUOTE_MARKER.test(buffer[marker].trim());
      if (isLarge) buffer.splice(marker, 1);
      const inner = depth < 32 ? importBlocks(buffer.join("\n"), depth + 1) : [paragraph(buffer.join(" "))];
      content.push({
        type: "blockquote",
        ...(isLarge ? { attrs: { size: "large" } } : {}),
        content: inner.length ? inner : [{ type: "paragraph" }],
      });
      continue;
    }

    const list = readMarkdownList(lines, i);
    if (list) {
      content.push(listToTipTap(list.block));
      i = list.next;
      continue;
    }

    if (line.trim() === "") {
      i += 1;
      continue;
    }

    let body = line;
    while (body.endsWith("  ") && lines[i + 1]?.trim()) {
      body = body.slice(0, -2) + "\n" + lines[++i];
    }
    content.push(paragraph(body));
    i += 1;
  }

  return content;
}

export function markdownToDoc(markdown: string): BlockDoc {
  const content = parseIndented<ImportedNode>(
    markdown, importBlocks,
    children => ({ type: "indentGroup", content: children }),
    () => ({ type: "paragraph" }),
  );
  if (content.length === 0) content.push({ type: "paragraph" });
  return { type: "doc", content };
}

/** Render a page as a Markdown document (title as an H1). */
export function pageToMarkdown(title: string, doc: unknown): string {
  const body = docToMarkdown(doc);
  const heading = title ? `# ${title}\n\n` : "";
  return `${heading}${body}\n`.trimEnd() + "\n";
}

/** Escape a single CSV field. */
export function csvEscape(value: string): string {
  const text = value ?? "";
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Build a CSV document from a header row and a matrix of string cells. */
export function matrixToCsv(header: string[], rows: string[][]): string {
  const all = [header, ...rows];
  return `${all.map((row) => row.map(csvEscape).join(",")).join("\r\n")}\r\n`;
}

/** Parse a CSV document into a matrix (handles quotes, escaped quotes, CRLF). */
export function csvToMatrix(text: string, delimiter: "," | "\t" = ",", strict = false, maxCells = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cells=0;
  function pushField(){
    if(++cells>maxCells)throw new Error("This file is too large to import.");
    row.push(field);
    field="";
  }
  let field = "";
  let inQuotes = false;
  const source = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
    } else if (char === delimiter) {
      pushField();
    } else if (char === "\n") {
      if(!row.length && !field)continue;
      pushField();
      rows.push(row);
      row = [];
    } else if (char !== "\r") {
      field += char;
    }
  }
  if (strict && inQuotes) throw new Error("Unclosed quoted field.");
  if (field !== "" || row.length > 0) {
    pushField();
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * The colours a `style` attribute may carry: the design system's tag
 * foreground tokens (`var(--tag-<hue>-fg)`) the editor writes, and a plain
 * hex value for a document stored before the token migration.
 */
const ALLOWED_STYLE_COLORS = new Set(TAG_SEQUENCE.map((hue) => `var(--tag-${hue}-fg)`));

/** `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` - the legacy stored colour form. */
const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * The colour a `textStyle` mark may render, or `null` when the value is not
 * on the allowlist. A stored mark can therefore never push a second CSS
 * declaration (or a `url()`) into the exported `style` attribute.
 */
export function styleColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;
  if (ALLOWED_STYLE_COLORS.has(value) || HEX_COLOR.test(value)) return value;
  return null;
}

function inlineHtml(nodes: RichNode[] = []): string {
  return nodes
    .map((node) => {
      if (node.type === "hardBreak") return "<br/>";
      if (node.type === "mention") {
        return `<span class="mention">@${escapeHtml(String(node.attrs?.label ?? ""))}</span>`;
      }
      if (node.type === "inlineEmoji") return customEmojiHtml(node.attrs);
      if (node.type === "inlineMath") {
        return `<code>${escapeHtml(String(node.attrs?.latex ?? ""))}</code>`;
      }
      let html = escapeHtml(node.text ?? inlineHtml(node.content));
      for (const mark of node.marks ?? []) {
        if (mark.type === "bold") html = `<strong>${html}</strong>`;
        else if (mark.type === "italic") html = `<em>${html}</em>`;
        else if (mark.type === "underline") html = `<u>${html}</u>`;
        else if (mark.type === "strike") html = `<s>${html}</s>`;
        else if (mark.type === "code") html = `<code>${html}</code>`;
        else if (mark.type === "highlight") html = `<mark>${html}</mark>`;
        else if (mark.type === "textStyle" && mark.attrs?.color) {
          // Only an allowlisted colour reaches the `style` attribute; the text
          // itself always survives.
          const color = styleColor(mark.attrs.color);
          if (color) html = `<span style="color:${escapeHtml(color)}">${html}</span>`;
        } else if (mark.type === "link" && mark.attrs?.href) {
          // `sanitizeHref` is the shared scheme allowlist: a `javascript:`
          // (or `data:`, protocol-relative, encoded-colon) target loses its
          // anchor, the label survives - the rule `html-export.ts` uses.
          const href = sanitizeHref(mark.attrs.href);
          if (href) html = `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer noopener">${html}</a>`;
        }
      }
      return html;
    })
    .join("");
}

function blockHtml(node: RichNode): string {
  switch (node.type) {
    case "chatShare":
    case "xPost": {
      const body = (node.content ?? []).map(blockHtml).join("");
      const source = node.type === "xPost" ? xPostAttribution(node.attrs) : chatAttribution(node.attrs);
      if (!source) return body;
      const tag = node.type === "xPost" && node.attrs?.quoted === true ? "blockquote" : "article";
      const date = "date" in source && typeof source.date === "string" ? escapeHtml(source.date) : "";
      return "<" + tag + '><p><a href="' + escapeHtml(source.url) + '" target="_blank" rel="noopener noreferrer">' +
        escapeHtml(source.label) + "</a>" + date + "</p>" + body + "</" + tag + ">";
    }
    case "paragraph":
      return `<p>${inlineHtml(node.content)}</p>`;
    case "heading": {
      const level = Math.min(Math.max(Number(node.attrs?.level ?? 1), 1), 6);
      return `<h${level}>${inlineHtml(node.content)}</h${level}>`;
    }
    case "bulletList":
      return `<ul>${(node.content ?? []).map(blockHtml).join("")}</ul>`;
    case "orderedList": {
      const start=orderedStart(node.attrs?.start);
      return `<ol${start===1?"":' start="'+start+'"'}>${(node.content ?? []).map(blockHtml).join("")}</ol>`;
    }
    case "taskList":
      return `<ul class="tasks">${(node.content ?? []).map(blockHtml).join("")}</ul>`;
    case "listItem":
    case "taskItem": {
      const checked = node.type === "taskItem" && node.attrs?.checked;
      const box = node.type === "taskItem" ? `<input type="checkbox" disabled ${checked ? "checked" : ""}/> ` : "";
      return `<li${listItemAttrs(node.attrs?.listFormat)}>${box}${(node.content ?? []).map(blockHtml).join("")}</li>`;
    }
    case "blockquote": {
      // A pull quote (see `pull-quote.ts`) keeps its display scale on the
      // element as `data-size`, matching the editor's parseHTML contract.
      const size = node.attrs?.size;
      const large = isPullQuoteSize(size) && size !== DEFAULT_PULL_QUOTE_SIZE;
      return `<blockquote${large ? ' data-size="large"' : ""}>${(node.content ?? []).map(blockHtml).join("")}</blockquote>`;
    }
    case "codeBlock": {
      // `data-line-numbers` / `data-caption` mirror `code-block.tsx`'s
      // renderHTML so the exported HTML re-imports through the editor intact;
      // the caption is normalised with the shared `formatCaption`.
      const rawCaption = node.attrs?.caption;
      const caption = formatCaption(typeof rawCaption === "string" ? rawCaption : null);
      const flags = `${node.attrs?.wrap ? ' data-wrap="true"' : ""}${node.attrs?.lineNumbers ? ' data-line-numbers="true"' : ""}${
        caption ? ` data-caption="${escapeHtml(caption)}"` : ""
      }`;
      return `<pre${flags}><code>${escapeHtml(inlineHtml(node.content))}</code></pre>`;
    }
    case "horizontalRule":
      return "<hr/>";
    case "pdfPreview":
    case "animatedImage":
    case "image":
      return mediaHtml(node, escapeHtml, true);
    case "callout":
      return `<div class="callout">${calloutIconHtml(node.attrs?.emoji,escapeHtml)} ${(node.content ?? []).map(blockHtml).join("")}</div>`;
    case "toggle": {
      const {title,summary,body} = toggleContent(node);
      const head = title ? inlineHtml(title.content) : escapeHtml(summary);
      return "<details"+(node.attrs?.open === false ? "" : " open")+"><summary>"+head+"</summary>"+body.map(blockHtml).join("")+"</details>";
    }
    case "indentGroup":
      return '<div data-indent-group class="latent-indent">'+ (node.content??[]).map(blockHtml).join("") + "</div>";
    case "tabSet":
      return '<div class="tabs">'+(node.content??[]).map((panel,i)=>
        "<details open><summary>"+escapeHtml(tabInfo(panel.attrs,i).title)+"</summary>"+
        (panel.content ?? []).map(blockHtml).join("")+"</details>"
      ).join("")+"</div>";
    case "tabPanel":
      return (node.content ?? []).map(blockHtml).join("");
    case "columns":
      return `<div class="columns" data-columns="">${(node.content ?? []).map(blockHtml).join("")}</div>`;
    case "column":
      return `<div ${columnHtmlAttrs(node.attrs?.width)}>${(node.content ?? []).map(blockHtml).join("")}</div>`;
    case "table":
      return `<table><tbody>${(node.content ?? []).map(blockHtml).join("")}</tbody></table>`;
    case "tableRow":
      return `<tr>${(node.content ?? []).map(blockHtml).join("")}</tr>`;
    case "tableHeader":
      return `<th${cellHtmlAttrs(node.attrs)}>${(node.content ?? []).map(blockHtml).join("")}</th>`;
    case "tableCell":
      return `<td${cellHtmlAttrs(node.attrs)}>${(node.content ?? []).map(blockHtml).join("")}</td>`;
    case "interactiveVisual":
      return '<details data-interactive-visual=""><summary>'+escapeHtml(visualText(node.attrs))+'</summary><pre><code>'+escapeHtml(visualMarkdown(node.attrs))+'</code></pre></details>';
    case "meetingNotes":
      return '<section data-meeting-notes=""><h3>Meeting notes</h3><p>'+escapeHtml(meetingText(node.attrs)).replace(/\n/g,"<br>")+'</p></section>';
    case "umlDiagram":
      return `<pre data-uml-diagram="" data-uml-data="${escapeHtml(JSON.stringify(node.attrs?.data ?? {}))}"><code class="language-mermaid">${escapeHtml(diagramToMermaid(node.attrs?.data))}</code></pre>`;
    case "blockMath":
      return `<div class="math">${escapeHtml(String(node.attrs?.latex ?? ""))}</div>`;
    case "bookmark":
    case "embed": {
      const url = String(node.attrs?.url ?? "#");
      // The same scheme allowlist as the inline link: an unsafe target keeps
      // its title and loses the anchor.
      const href = sanitizeHref(url);
      const title = String(node.attrs?.title ?? url);
      return href
        ? `<p><a href="${escapeHtml(href)}">${escapeHtml(title)}</a></p>`
        : `<p>${escapeHtml(title)}</p>`;
    }
    case "pageEmbed":
      return `<p><em>Synced view: ${escapeHtml(String(node.attrs?.title ?? ""))}</em></p>`;
    default:
      return (node.content ?? []).map(blockHtml).join("");
  }
}

/** Render a document to an HTML fragment. */
export function docToHtml(doc: unknown): string {
  const root = doc as RichNode | null;
  if (!root?.content) return "";
  return root.content.map(blockHtml).join("\n");
}

/** Render a page to a standalone HTML document. */
export function pageToHtml(title: string, doc: unknown): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>${escapeHtml(title || "Untitled")}</title>
<style>
  body { font-family: ui-sans-serif, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; color: #37352f; max-width: 46rem; margin: 3rem auto; padding: 0 1.25rem; line-height: 1.65; }
  h1 { font-size: 1.9rem; } h2 { font-size: 1.5rem; } h3 { font-size: 1.2rem; }
  code { background: #f1f1ef; padding: .1rem .3rem; border-radius: 4px; font-size: .9em; }
  pre { background: #f1f1ef; padding: .75rem 1rem; border-radius: 6px; overflow-x: auto; }
  blockquote { border-inline-start: 3px solid currentColor; padding-inline-start: 22px; margin:12px 0; }
  blockquote[data-size=large], blockquote.pull-quote { font-size:1.2em; line-height:1.5; font-weight:400; }
  .callout { background: #f1f1ef; padding: .75rem 1rem; border-radius: 4px; }
  ${exportedListStyles}
  .columns { display:flex; gap:min(64px,10%); margin-block:20px; }
  .columns>.column { flex:1 1 0; overflow-wrap:anywhere; min-width:0; }
  table { border-collapse: collapse; width: 100%; } td, th { border: 1px solid #e9e9e7; padding: 6px 8px; }
  .latent-indent > :not(:first-child) { margin-inline-start: 26px; }
  .columns { display: flex; gap: 1rem; } .column { flex: 1; }
  .mention { background: #e7f0fd; border-radius: 3px; padding: 0 3px; }
  img { max-width: 100%; }
  .tasks { list-style: none; padding-left: 0; }
</style>
</head>
<body>
<h1>${escapeHtml(title || "Untitled")}</h1>
${docToHtml(doc)}
</body>
</html>
`;
}


import { calloutIconMarkdown } from "./callout-decoration";
import { customEmojiMarkdown } from "./custom-emoji";
import { tabHeading } from "./article-tabs";
import { latexFence, markdownEquation, markdownInlineEquation } from "./full-latex";
import {visualMarkdown,visualNode,readVisualFence} from "./visuals/spec";
import { mediaMarkdown, parseMediaLine } from "./media-export";
import { toggleContent } from "./toggle-content";
/**
 * Markdown for AI output.
 *
 * Two pure, dependency-free halves:
 *   • `parseMarkdown`  — Markdown/GFM subset → a typed AST
 *   • `markdownToTipTap` — the same AST → TipTap/ProseMirror JSON
 *
 * Nothing here ever produces HTML strings, so answers can be rendered with
 * React elements only (no `dangerouslySetInnerHTML`, therefore no XSS surface).
 * `safeHref` is the single gate for link targets.
 *
 * Supported: headings, paragraphs, hard breaks, bold, italic, strikethrough,
 * inline code, fenced code, blockquotes, ordered/unordered/task lists with
 * nesting, GFM tables, horizontal rules, links, autolinks and bare URLs, plus
 * the app's `[[page:<id>|Title]]` note references.
 *
 * Import/export fidelity (MISSING_FEATURES §12/§1) adds the reverse
 * directions as further dependency-free halves:
 *   • `parseFrontmatter` — YAML-ish `---` head of a `.md` file → typed data
 *   • `blocksToMarkdown` / `selectionToMarkdown` / `blocksToMarkdownTree` —
 *     editor blocks → Markdown (nested content, copy, subpage export)
 *
 * Optional block variants survive the round trip too, reusing the editor's own
 * conventions rather than forking them: a pull quote is a blockquote carrying
 * `size: "large"` (see `pull-quote.ts`), and a code block may carry
 * `lineNumbers` / `caption` (see `code-block.ts`, whose `formatCaption`
 * normalises the text).
 */

import { indentMarkdown,parseIndented } from "./indent-markdown";
import { orderedStart } from "./list-markers";
import { textLinkAt } from "./text-links";
import { parseFenceOptions, codeFenceOptions } from "./code-block";
import { DEFAULT_PULL_QUOTE_SIZE, isPullQuoteSize } from "./pull-quote";
import type { PullQuoteSize } from "./pull-quote";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Inline =
  | { type:"math"; value:string; display:boolean }
  | { type: "text"; value: string }
  | { type: "strong"; children: Inline[] }
  | { type: "em"; children: Inline[] }
  | { type: "del"; children: Inline[] }
  | { type: "code"; value: string }
  | { type: "link"; href: string; children: Inline[] }
  | { type: "ref"; pageId: string; title: string }
  | { type: "br" };

/** Flatten inline nodes to their text (a heading's label, a paragraph's words…). */
export function inlineText(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case "text":
        case "code":
        case "math":
          return node.value;
        case "ref":
          return node.title;
        case "br":
          return "\n";
        default:
          return inlineText(node.children);
      }
    })
    .join("");
}

export type ListItem = {
  content: Inline[];
  checked: boolean | null;
  /** Blocks after the initial paragraph, in document order. */
  children: (ListBlock | { type: "paragraph"; content: Inline[] })[];
};

export type ListBlock = { type: "list"; ordered: boolean; start?: number; items: ListItem[] };

export type Block =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; content: Inline[] }
  | { type: "paragraph"; content: Inline[] }
  | { type: "code"; lang: string | null; value: string; incomplete?: boolean; lineNumbers?: boolean; wrap?: boolean; caption?: string }
  | { type: "quote"; blocks: Block[]; size?: PullQuoteSize }
  | ListBlock
  | { type: "table"; align: (("left" | "center" | "right") | null)[]; header: Inline[][]; rows: Inline[][][] }
  | { type: "hr" }
  | { type: "image"; src: string; alt: string; caption: string | null };

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/** Allow only hrefs we would happily follow; block `javascript:`, `data:`… */
export function safeHref(href: string): string | null {
  // B59/H2: mirror WHATWG URL normalisation first - control characters (tab,
  // LF and CR are stripped from inside schemes before parsing) go away, then
  // the ends are trimmed, so `java\nscript:` is seen as `javascript:` and
  // rejected. Protocol-relative `//host` (and its `\\` twin) is rejected too.
  const value = (href ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!value) return null;
  if (/^[\\/]{2}/.test(value)) return null;
  if (/^(https?:|mailto:|tel:)/i.test(value)) return value;
  if (/^[/#]/.test(value)) return value; // relative or in-page
  if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(value)) return `https://${value}`;
  return null;
}

// ---------------------------------------------------------------------------
// Inline
// ---------------------------------------------------------------------------

/** An explicit label can itself contain a URL. Keep one destination. */
function linkLabel(nodes: Inline[]): Inline[] {
  return nodes.flatMap((node): Inline[] => {
    if (node.type === "link") return linkLabel(node.children);
    if (node.type === "ref") return [{ type: "text", value: node.title }];
    return ["children" in node ? { ...node, children: linkLabel(node.children) } : node];
  });
}

const INLINE_RULES: {
  type: Inline["type"];
  re: RegExp;
  build: (match: RegExpExecArray) => Inline | null;
}[] = [
  {
    type: "code",
    re: /^`([^`]+)`/,
    build: (m) => ({ type: "code", value: m[1] }),
  },
  {
    type: "ref",
    re: /^\[\[page:([a-z0-9]+)\|([^\]]+)\]\]/i,
    build: (m) => ({ type: "ref", pageId: m[1], title: m[2] }),
  },
  {
    type: "br",
    re: /^<br\s*\/?>/i,
    build: () => ({ type: "br" }),
  },
  {
    type: "strong",
    re: /^\*\*([\s\S]+?)\*\*/,
    build: (m) => ({ type: "strong", children: parseInline(m[1]) }),
  },
  {
    type: "strong",
    re: /^__([\s\S]+?)__/,
    build: (m) => ({ type: "strong", children: parseInline(m[1]) }),
  },
  {
    type: "del",
    re: /^~~([\s\S]+?)~~/,
    build: (m) => ({ type: "del", children: parseInline(m[1]) }),
  },
  {
    type: "link",
    re: /^\[([^\]]*)\]\(\s*((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\s*\)/,
    build: (m) => {
      const href = safeHref(m[2]);
      if (!href) return { type: "text", value: m[1] || m[0] };
      return { type: "link", href, children: linkLabel(parseInline(m[1] || m[2])) };
    },
  },
  {
    type: "link",
    re: /^<((?:https?|mailto):[^>\s]+)>/,
    build: (m) => ({ type: "link", href: m[1], children: [{ type: "text", value: m[1] }] }),
  },
  {
    type: "em",
    re: /^\*([^*\n][\s\S]*?)\*/,
    build: (m) => ({ type: "em", children: parseInline(m[1]) }),
  },
  {
    type: "em",
    re: /^_([^_\n][\s\S]*?)_/,
    build: (m) => ({ type: "em", children: parseInline(m[1]) }),
  },
];

// Parse delimiters at the current cursor, before Markdown can interpret
// TeX backslashes, subscripts or products. Code spans and fences are already
// consumed by their dedicated rules. A bare price has no closing delimiter.
function matchMath(input:string,at:number) {
  const rest=input.slice(at);
  const single=input[at]==="$"&&input[at+1]!=="$";
  if(single&&/[\w\\$]/.test(input[at-1]??""))return;
  const hit=rest.startsWith("\\[")?/^\\\[([\s\S]{1,8192}?)\\\]/.exec(rest):
    rest.startsWith("\\(")?/^\\\(([^\n]{1,4096}?)\\\)/.exec(rest):
    rest.startsWith("$$")?/^\$\$([\s\S]{1,8192}?)\$\$/.exec(rest):
    single?/^\$([^\s$\n][^$\n]{0,1200}?)\$(?![\w$])/.exec(rest):null;
  const value=hit?.[1].trim();
  if(!hit||!value||single&&/^\d+(?:[,.]\d+)?\s/.test(value))return;
  const display=rest.startsWith("\\[")||rest.startsWith("$$");
  return {node:{type:"math" as const,value,display},length:hit[0].length};
}

/** Parse inline Markdown. Nested emphasis works because rules recurse. */
export function parseInline(input: string): Inline[] {
  const nodes: Inline[] = [];
  let buffer = "";
  let index = 0;

  const flush = () => {
    if (buffer) {
      nodes.push({ type: "text", value: buffer });
      buffer = "";
    }
  };

  // Literal prose is by far the most common input in a transcript.
  // Stop before every possible opener from INLINE_RULES, math, escapes or
  // a line break. A fresh sticky matcher keeps recursion independent.
  const literal = /[^`[*_~<hHwW$\\\n]+/y;
  while (index < input.length) {
    literal.lastIndex = index;
    const plain = literal.exec(input);
    if (plain) {
      buffer += plain[0];
      index = literal.lastIndex;
      continue;
    }
    const char = input[index];

    if (char === "h" || char === "H" || char === "w" || char === "W") {
      const link = textLinkAt(input, index);
      if (link) {
        flush();
        nodes.push({ type: "link", href: link.href, children: [{ type: "text", value: link.text }] });
        index = link.end;
        continue;
      }
    }

    if(char==="$"||char==="\\"){
      const equation=matchMath(input,index);
      if(equation){
        flush();nodes.push(equation.node);
        index+=equation.length;
        continue;
      }
    }
    if (char === "\\" && /[!-/:-@[-\x60{-~]/.test(input[index + 1] ?? "")) {
      buffer += input[index + 1];
      index += 2;
      continue;
    }
    if (char === "\n") {
      flush();
      nodes.push({ type: "br" });
      index += 1;
      continue;
    }

    const rest = input.slice(index);
    let matched = false;
    for (const rule of INLINE_RULES) {
      const match = rule.re.exec(rest);
      if (!match) continue;
      const node = rule.build(match);
      if (!node) continue;
      flush();
      nodes.push(node);
      index += match[0].length;
      matched = true;
      break;
    }
    if (!matched) {
      buffer += char;
      index += 1;
    }
  }
  flush();
  return nodes;
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

const FENCE = /^(```+|~~~+)\s*([\w+#.-]*)\s*(?:\{([^}]*)\})?\s*$/;
const HEADING = /^(#{1,6})\s+(.*)$/;

const HR = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const QUOTE = /^\s*>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(?:\s+|$)(\[[ xX]?\](?:\s+|$))?(.*)$/;

function listBlock(marker: string, items: ListItem[]): ListBlock {
  const ordered = /\d/.test(marker) && items[0]?.checked === null;
  const start = ordered ? orderedStart(marker.slice(0, -1)) : 1;
  return { type: "list", ordered, ...(start !== 1 && { start }), items };
}

function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    const char = trimmed[i];
    if (char === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (char === "|") {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

/** Split one pipe-separated table row into trimmed cells (`\|` stays a pipe). */
export const splitTableRow = splitRow;

type TableBlock = Extract<Block, { type: "table" }>;

/** Older page exports inserted a blank line between every pipe row.
 * Recognise that specific layout only when reading a file or page source. */
export function readMarkdownTable(lines: string[], index: number, legacy = false) {
  const first = lines[index];
  if (!first?.includes("|")) return null;
  const spaced = legacy && /^\s*\|.*\|\s*$/.test(first) &&
    lines[index + 1]?.trim() === "" && /^\s*\|.*\|\s*$/.test(lines[index + 2] ?? "");
  const separator = index + (spaced ? 2 : 1);
  if (!TABLE_SEP.test(lines[separator] ?? "")) return null;
  const cells = (line: string) =>
    splitRow(line).map(cell => parseInline(cell.replace(/<br\s*\/?>/gi, "\n")));
  const header = cells(first);
  const align = splitRow(lines[separator]).map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) return "center" as const;
    if (right) return "right" as const;
    if (left) return "left" as const;
    return null;
  });
  if (header.length !== align.length) return null;
  const rows: Inline[][][] = [];
  let next = separator + 1;
  while (next < lines.length) {
    const row = spaced && !lines[next].trim() ? next + 1 : next;
    if (!lines[row]?.includes("|")) break;
    if (spaced && (!/^\s*\|.*\|\s*$/.test(lines[row]) ||
        (lines[row + 1]?.trim() === "" && TABLE_SEP.test(lines[row + 2] ?? "")))) break;
    rows.push(cells(lines[row]));
    next = row + 1;
  }
  const block: TableBlock = { type: "table", align, header, rows };
  return { block, next };
}

function parseList(
  lines: string[],
  start: number,
  indent: number,
  ordered: boolean,
): [ListItem[], number] {
  const items: ListItem[] = [];
  let index = start;

  while (index < lines.length) {
    const line = lines[index];
    const match = LIST_ITEM.exec(line);
    if (!match) break;
    const lineIndent = match[1].replace(/\t/g, "  ").length;
    const isOrdered = /\d/.test(match[2]);
    if (lineIndent !== indent) break;
    if (isOrdered !== ordered && items.length > 0) break;

    const checked = match[3] ? /\[[xX]\]/.test(match[3]) : null;
    // The editor schema requires homogeneous lists. Keep adjacent task and
    // ordinary runs separate at every depth, including inside a parent item.
    if (items.length && (items[0].checked === null) !== (checked === null)) break;
    const item: ListItem = { content: [], checked, children: [] };
    let text: string | null = match[4];
    let first = true;
    const finishParagraph = () => {
      if (text === null) return;
      const content = parseInline(text.trim());
      if (first) item.content = content;
      else item.children.push({ type: "paragraph", content });
      first = false;
      text = null;
    };
    index += 1;

    // A nested list ends when the next paragraph returns to this item's
    // indentation. Preserve paragraphs both before and after a sublist.
    while (index < lines.length) {
      const blank = !lines[index].trim();
      const at = blank ? index + 1 : index;
      const next = lines[at];
      if (!next?.trim()) break;
      const nextIndent = next.match(/^\s*/)![0].replace(/\t/g, "  ").length;
      if (nextIndent <= indent) break;
      if (blank) finishParagraph();
      const nested = LIST_ITEM.exec(next);
      if (nested) {
        finishParagraph();
        const [children, end] = parseList(lines, at, nextIndent, /\d/.test(nested[2]));
        item.children.push(listBlock(nested[2], children));
        index = end;
        continue;
      }
      if (text !== null) {
        const hard: boolean = text.endsWith("  ") || text.endsWith("\\");
        if (text.endsWith("\\")) text = text.slice(0, -1);
        text = text.trimEnd() + (hard ? "\n" : " ");
      }
      text = (text ?? "") + next.trimStart();
      index = at + 1;
    }
    finishParagraph();
    items.push(item);
  }

  return [items, index];
}

/** Read just the current list. The file importer owns its other block types,
 * but the same outline must survive imports, paste and source editing. */
export function readMarkdownList(lines: string[], index: number) {
  const item = LIST_ITEM.exec(lines[index]);
  if (!item) return null;
  const indent = item[1].replace(/\t/g, "  ").length;
  const [items, next] = parseList(lines, index, indent, /\d/.test(item[2]));
  if (!items.length) return null;
  return { block: listBlock(item[2], items), next };
}

/** Parse a Markdown document into blocks. */
export function parseMarkdown(input: string): Block[] {
  const lines = (input ?? "").replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let index = 0;
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const content = parseInline(paragraph.join("\n").trim());
    let start=0;
    for(let i=0;i<content.length;i++){
      const node=content[i];
      if(node.type!=="math"||!node.display)continue;
      const end=content[i-1]?.type==="br"?i-1:i;
      if(end>start)blocks.push({type:"paragraph",content:content.slice(start,end)});
      blocks.push({type:"paragraph",content:[node]});
      start=content[i+1]?.type==="br"?i+2:i+1;
    }
    if (content.length > start) blocks.push({ type: "paragraph", content:start?content.slice(start):content });
    paragraph = [];
  };

  while (index < lines.length) {
    const line = lines[index];

    if (line.trim() === "") {
      flushParagraph();
      index += 1;
      continue;
    }

    const fence = FENCE.exec(line.trim());
    if (fence) {
      flushParagraph();
      const marker = fence[1];
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !(lines[index].trim().startsWith(marker) && /^[`~]+$/.test(lines[index].trim()))) {
        body.push(lines[index]);
        index += 1;
      }
      const closed=index<lines.length;
      if(closed)index += 1;
      blocks.push({ type: "code", lang: fence[2] || null, value: body.join("\n"),...(!closed?{incomplete:true}:{}), ...parseFenceOptions(fence[3]) });
      continue;
    }

    if (HR.test(line) && paragraph.length === 0) {
      flushParagraph();
      blocks.push({ type: "hr" });
      index += 1;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph();
      blocks.push({
        type: "heading",
        level: Math.min(heading[1].length, 6) as 1 | 2 | 3 | 4 | 5 | 6,
        content: parseInline(heading[2].trim()),
      });
      index += 1;
      continue;
    }

    const image = line.startsWith("![") ? parseMediaLine(line) : null;
    if (image?.type === "image") {
      const src = safeHref(image.attrs.src);
      if (src) {
        flushParagraph();
        blocks.push({
          type: "image",
          src,
          alt: image.attrs.alt.trim(),
          caption: image.attrs.caption.trim() || null,
        });
      }
      index += 1;
      continue;
    }

    const table = readMarkdownTable(lines, index);
    if (table) {
      flushParagraph();
      blocks.push(table.block);
      index = table.next;
      continue;
    }

    const quote = QUOTE.exec(line);
    if (quote) {
      flushParagraph();
      const inner: string[] = [];
      while (index < lines.length) {
        const nested = QUOTE.exec(lines[index]);
        if (!nested) break;
        inner.push(nested[1]);
        index += 1;
      }
      // A leading `[!large]` marker (the markdown form of a pull quote, see
      // `pull-quote.ts`) sets the display scale; it is consumed, not quoted.
      const marker = inner.findIndex((text) => text.trim() !== "");
      const sized: { type: "quote"; blocks: Block[]; size?: PullQuoteSize } = {
        type: "quote",
        blocks: [],
      };
      if (marker !== -1 && /^\[!large\]$/i.test(inner[marker].trim())) {
        sized.size = "large";
        inner.splice(marker, 1);
      }
      sized.blocks = parseMarkdown(inner.join("\n"));
      blocks.push(sized);
      continue;
    }

    const list = readMarkdownList(lines, index);
    if (list) {
      flushParagraph();
      blocks.push(list.block);
      index = list.next;
      continue;
    }

    paragraph.push(line);
    index += 1;
  }

  flushParagraph();
  return blocks;
}

/** True when the text contains anything Markdown would change. */
export function hasMarkdown(text: string): boolean {
  if (!text) return false;
  if (/(^|\n)\s*(#{1,6}\s|[-*+]\s|\d+[.)]\s|>\s|```|\|)|(\*\*|__|~~|`|\[\[page:)/.test(text)) return true;
  // A single equation is also rich content. Reuse the parser so that prices
  // and escaped delimiters don't change the plain-text line break behavior.
  return /\\(?:\(|\[)|\$/.test(text) && parseInline(text).some((node) => node.type === "math");
}

// ---------------------------------------------------------------------------
// Frontmatter (Markdown import, MISSING_FEATURES §12)
// ---------------------------------------------------------------------------

/** What `parseFrontmatter` peels off the head of a `.md` file. */
export type FrontmatterResult = {
  /** YAML-ish `key: value` pairs with scalars coerced to plain JS values. */
  data: Record<string, unknown>;
  /** Everything after the frontmatter block, line endings normalised to `\n`. */
  body: string;
};

/** `key: value` at the start of a line; keys starting `-`, `#`, `*`… are not pairs. */
const FRONTMATTER_PAIR = /^([^\s#*+-][^:]*)\s*:\s*(.*)$/;
/** One sequence item of a block list (`- x` / `* x`, any indentation). */
const FRONTMATTER_ITEM = /^\s*[-*]\s+(.*)$/;
/** Plain YAML numbers (`3`, `-1.5`, `2e3`); dates and versions stay strings. */
const FRONTMATTER_NUMBER = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Split an inline list on top-level commas only (quotes/brackets nest). */
function splitFrontmatterList(inner: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let quote: string | null = null;
  for (const char of inner) {
    if (quote) {
      if (char === quote) quote = null;
      current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === "[") depth += 1;
    if (char === "]") depth -= 1;
    if (char === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim());
}

/** Coerce one YAML-ish scalar: quotes → string, `true/false` → bool, digits → number. */
function frontmatterScalar(raw: string): unknown {
  const value = raw.trim();
  if (value === "") return null;
  const first = value[0];
  if (first === '"' || first === "'") {
    const close = value.indexOf(first, 1);
    // Quoted values are verbatim: no number/bool coercion, comments stay out.
    return close === -1 ? value : value.slice(1, close);
  }
  const plain = value.replace(/\s+#.*$/, "").trim(); // drop a trailing ` # comment`
  if (plain === "") return null;
  if (plain.startsWith("[") && plain.endsWith("]")) {
    const inner = plain.slice(1, -1).trim();
    return inner === "" ? [] : splitFrontmatterList(inner).map(frontmatterScalar);
  }
  if (/^(?:true|false)$/i.test(plain)) return plain.toLowerCase() === "true";
  if (FRONTMATTER_NUMBER.test(plain)) return Number(plain);
  return plain;
}

/** Parse the lines between the fences; anything that is not a pair is ignored. */
function frontmatterData(lines: string[]): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    index += 1;
    if (line.trim() === "" || /^\s*#/.test(line)) continue;
    const pair = FRONTMATTER_PAIR.exec(line);
    if (!pair) continue; // tolerate stray/nested shapes instead of failing
    const key = pair[1].trim().replace(/^["']|["']$/g, "");
    if (pair[2].trim() !== "") {
      data[key] = frontmatterScalar(pair[2]);
      continue;
    }
    // An inline-less key may own an indented — or YAML "indentless" — block list.
    const items: string[] = [];
    while (index < lines.length) {
      const next = lines[index];
      if (next.trim() === "") {
        index += 1;
        continue;
      }
      const item = FRONTMATTER_ITEM.exec(next);
      if (!item) break;
      items.push(item[1]);
      index += 1;
    }
    data[key] = items.length > 0 ? items.map(frontmatterScalar) : null;
  }
  return data;
}

/**
 * Split the `---\nkey: value\n---` frontmatter block off a Markdown document
 * so the import can capture title/tags/date as page data before the block
 * parser sees the body.
 *
 * Deliberately YAML-*ish* and tolerant (no dependency, never throws):
 * CRLF, quoted values, `#` comments, inline `[a, b]` and block lists are
 * handled; a missing closing fence lets the block end at the first blank
 * line (or at EOF). A leading block with no `key: value` pair is NOT
 * frontmatter — a document that merely starts with a `---` rule keeps every
 * byte of its body.
 */
export function parseFrontmatter(markdown: string): FrontmatterResult {
  const input = (markdown ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = input.split("\n");

  let start = 0;
  while (start < lines.length && lines[start].trim() === "") start += 1;
  if (lines[start]?.trim() !== "---") return { data: {}, body: input };

  // Closing fence wins; without one the block stops at the first blank line.
  let end = -1;
  let boundary = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (lines[i].trim() === "---") {
      end = i;
      boundary = i;
      break;
    }
    if (lines[i].trim() === "") {
      boundary = i;
      break;
    }
  }

  const data = frontmatterData(lines.slice(start + 1, boundary));
  if (Object.keys(data).length === 0) return { data: {}, body: input };

  const body = lines
    .slice(end === -1 ? boundary : end + 1)
    .join("\n")
    .replace(/^(?:[ \t]*\n)+/, ""); // drop blank lines right after the fence
  return { data, body };
}

// ---------------------------------------------------------------------------
// Markdown shortcuts (editor input rules)
// ---------------------------------------------------------------------------

/**
 * The pure spec behind the editor's markdown shortcuts: given the text of a
 * block up to the cursor (including the just-typed character), report which
 * trigger fired, the exact text it consumed, and the payload the transform
 * needs (heading level, list start, checked state, fence language, table
 * cells…).
 *
 * Block-level triggers are anchored at the start of the block (leading
 * indentation is allowed) and are terminated by a space or the newline that
 * arrives with Enter. Inline triggers (`~~…~~`, `==…==`) anchor at the cursor
 * instead. Everything here is dependency-free so each rule is unit-testable
 * without an editor.
 */
export type MarkdownShortcutKind =
  | "heading"
  | "bullet"
  | "ordered"
  | "quote"
  | "code"
  | "task"
  | "hr"
  | "strike"
  | "highlight"
  | "table";

export type MarkdownShortcut = {
  kind: MarkdownShortcutKind;
  /** Exact text consumed by the trigger. */
  trigger: string;
  /** Payload for the transform: marker, language, inner text, pipe row… */
  value: string;
  /** Index in the inspected text where the trigger starts. */
  from: number;
  /** Index just past the trigger. */
  to: number;
  /** Heading level (1-6). */
  level?: number;
  /** Task checkbox state. */
  checked?: boolean;
  /** Ordered-list start number. */
  start?: number;
  /** Fence language, or `null` when the fence carries none. */
  lang?: string | null;
  /** Table cells split from the pipe row. */
  cells?: string[];
};

const SHORTCUT_HEADING = /^(\s*)(#{1,6})\s$/;
const SHORTCUT_HR = /^(\s*)(-{3,}|\*{3,}|_{3,})\s$/;
const SHORTCUT_BULLET = /^(\s*)([-*+])\s$/;
const SHORTCUT_ORDERED = /^(\s*)(\d{1,9})[.)]\s$/;
const SHORTCUT_QUOTE = /^(\s*)>\s$/;
const SHORTCUT_FENCE = /^(\s*)(```+|~~~+)([\w+#.-]*)\s$/;
const SHORTCUT_TASK = /^(\s*)\[([ xX]?)\]\s$/;
const SHORTCUT_TABLE = /^\s*\|(.+)\|\s*\n$/;
const SHORTCUT_STRIKE = /~~([^~\n]+)~~$/;
const SHORTCUT_HIGHLIGHT = /==([^=\n]+)==$/;

/** Match a markdown shortcut against the text before the cursor. */
export function matchMarkdownShortcut(text: string): MarkdownShortcut | null {
  const input = text ?? "";
  let match: RegExpExecArray | null;

  if ((match = SHORTCUT_HEADING.exec(input))) {
    return {
      kind: "heading",
      trigger: match[0],
      value: match[2],
      from: 0,
      to: match[0].length,
      level: match[2].length,
    };
  }
  if ((match = SHORTCUT_HR.exec(input))) {
    return { kind: "hr", trigger: match[0], value: match[2], from: 0, to: match[0].length };
  }
  if ((match = SHORTCUT_BULLET.exec(input))) {
    return { kind: "bullet", trigger: match[0], value: match[2], from: 0, to: match[0].length };
  }
  if ((match = SHORTCUT_ORDERED.exec(input))) {
    return {
      kind: "ordered",
      trigger: match[0],
      value: match[2],
      from: 0,
      to: match[0].length,
      start: Number(match[2]),
    };
  }
  if ((match = SHORTCUT_QUOTE.exec(input))) {
    return { kind: "quote", trigger: match[0], value: ">", from: 0, to: match[0].length };
  }
  if ((match = SHORTCUT_FENCE.exec(input))) {
    return {
      kind: "code",
      trigger: match[0],
      value: match[3],
      from: 0,
      to: match[0].length,
      lang: match[3] || null,
    };
  }
  if ((match = SHORTCUT_TASK.exec(input))) {
    return {
      kind: "task",
      trigger: match[0],
      value: match[2],
      from: 0,
      to: match[0].length,
      checked: /[xX]/.test(match[2]),
    };
  }
  if ((match = SHORTCUT_TABLE.exec(input))) {
    return {
      kind: "table",
      trigger: match[0],
      value: match[1],
      from: 0,
      to: match[0].length,
      cells: splitRow(match[1]),
    };
  }
  if ((match = SHORTCUT_STRIKE.exec(input))) {
    return {
      kind: "strike",
      trigger: match[0],
      value: match[1],
      from: input.length - match[0].length,
      to: input.length,
    };
  }
  if ((match = SHORTCUT_HIGHLIGHT.exec(input))) {
    return {
      kind: "highlight",
      trigger: match[0],
      value: match[1],
      from: input.length - match[0].length,
      to: input.length,
    };
  }
  return null;
}

// ---------------------------------------------------------------------------
// TipTap / ProseMirror conversion
// ---------------------------------------------------------------------------

type TipTapNode = { type: string; attrs?: Record<string, unknown>; content?: TipTapNode[]; text?: string; marks?: { type: string; attrs?: Record<string, unknown> }[] };

export function inlineToTipTap(nodes: Inline[], marks: TipTapNode["marks"] = []): TipTapNode[] {
  const out: TipTapNode[] = [];
  for (const node of nodes) {
    switch (node.type) {
      case "math":
        out.push({type:"inlineMath",attrs:{latex:node.value}});
        break;
      case "text":
        out.push({ type: "text", text: node.value, ...(marks && marks.length ? { marks } : {}) });
        break;
      case "strong":
        out.push(...inlineToTipTap(node.children, [...(marks ?? []), { type: "bold" }]));
        break;
      case "em":
        out.push(...inlineToTipTap(node.children, [...(marks ?? []), { type: "italic" }]));
        break;
      case "del":
        out.push(...inlineToTipTap(node.children, [...(marks ?? []), { type: "strike" }]));
        break;
      case "code":
        // TipTap's inline code mark excludes all other marks.
        out.push({ type: "text", text: node.value, marks: [{ type: "code" }] });
        break;
      case "link":
        out.push(...inlineToTipTap(node.children, marks.some(mark => mark.type === "link")
          ? marks : [...marks, { type: "link", attrs: { href: node.href } }]));
        break;
      case "ref":
        out.push({ type: "text", text: node.title, marks: [...(marks ?? []), { type: "bold" }] });
        break;
      case "br":
        out.push({ type: "hardBreak" });
        break;
    }
  }
  return out;
}

export function listToTipTap(block: ListBlock): TipTapNode {
  const items = block.items.map((item) => {
    const paragraph: TipTapNode = { type: "paragraph", content: inlineToTipTap(item.content) };
    return {
      type: item.checked === null ? "listItem" : "taskItem",
      ...(item.checked !== null && { attrs: { checked: item.checked } }),
      content: [paragraph, ...item.children.flatMap(blockToTipTap)],
    };
  });
  const type = block.ordered ? "orderedList" : items[0]?.type === "taskItem" ? "taskList" : "bulletList";
  return { type, ...(block.start !== undefined && { attrs: { start: block.start } }), content: items };
}

export function blockToTipTap(block: Block): TipTapNode[] {
  switch (block.type) {
    case "heading":
      return [
        {
          type: "heading",
          attrs: { level: block.level },
          content: inlineToTipTap(block.content),
        },
      ];
    case "paragraph":
      if(block.content.length===1&&block.content[0].type==="math"&&block.content[0].display)
        return [{type:"blockMath",attrs:{latex:block.content[0].value}}];
      return block.content.length > 0 ? [{ type: "paragraph", content: inlineToTipTap(block.content) }] : [];
    case "code": {
      if (!block.incomplete && latexFence(block.lang,block.value))
        return [{ type:"blockMath", attrs:{latex:block.value} }];
      const visual=!block.incomplete&&readVisualFence(block.lang,block.value,block.caption);
      if(visual)return [visualNode(visual)];
      const attrs: Record<string, unknown> = {};
      if (block.lang) attrs.language = block.lang;
      if (block.lineNumbers) attrs.lineNumbers = true;
      if (block.wrap) attrs.wrap = true;
      if (block.caption) attrs.caption = block.caption;
      return [{ type: "codeBlock", ...(Object.keys(attrs).length > 0 ? { attrs } : {}), content: block.value ? [{ type: "text", text: block.value }] : [] }];
    }
    case "quote": {
      const inner = block.blocks.flatMap(blockToTipTap);
      // A large quote keeps its `blockquote` wrapper + `size` attr; a plain
      // quote flattens exactly as before (the editor path this always fed).
      if (block.size && block.size !== DEFAULT_PULL_QUOTE_SIZE) {
        return [{ type: "blockquote", attrs: { size: block.size }, content: inner }];
      }
      return inner;
    }
    case "list":
      return [listToTipTap(block)];
    case "table":
      return [
        {
          type: "table",
          content: [
            { type: "tableRow", content: block.header.map((cell) => ({ type: "tableHeader", content: [{ type: "paragraph", content: inlineToTipTap(cell) }] })) },
            ...block.rows.map((row) => ({ type: "tableRow", content: row.map((cell) => ({ type: "tableCell", content: [{ type: "paragraph", content: inlineToTipTap(cell) }] })) })),
          ],
        },
      ];
    case "hr":
      return [{ type: "horizontalRule" }];
    case "image":
      return [
        {
          type: "image",
          attrs: { src: block.src, alt: block.alt, caption: block.caption ?? "" },
        },
      ];
  }
}

/** Convert Markdown to ProseMirror JSON so it can be inserted into the editor. */
export function markdownToTipTap(markdown: string): TipTapNode[] {
  return parseIndented<TipTapNode>(markdown??"",raw=>parseMarkdown(raw).flatMap(blockToTipTap),
    content=>({type:"indentGroup",content}),()=>({type:"paragraph"}));
}

/** Flatten Markdown to plain text (search, previews, titles). */
export function markdownToText(markdown: string): string {
  const walk = (nodes: Inline[]): string =>
    nodes
      .map((node) => {
        switch (node.type) {
          case "text":
            return node.value;
          case "code":
          case "math":
            return node.value;
          case "ref":
            return node.title;
          case "br":
            return "\n";
          default:
            return walk(node.children);
        }
      })
      .join("");
  const outline = (list: ListBlock): string => list.items.map(item =>
    ["- " + walk(item.content), ...item.children.map(child =>
      indentLines(child.type === "list" ? outline(child) : walk(child.content), INDENT)
    )].join("\n")
  ).join("\n");
  return parseMarkdown(markdown)
    .map((block) => {
      switch (block.type) {
        case "heading":
        case "paragraph":
          return walk(block.content);
        case "code":
          return block.value;
        case "quote":
          return block.blocks.map((inner) => ("content" in inner ? walk(inner.content) : "")).join("\n");
        case "list":
          return outline(block);
        case "table":
          return [block.header, ...block.rows].map((row) => row.map(walk).join(" | ")).join("\n");
        case "hr":
          return "---";
      }
    })
    .join("\n\n")
    .trim();
}

// ---------------------------------------------------------------------------
// Markdown export (blocks → Markdown, MISSING_FEATURES §12 / §1)
// ---------------------------------------------------------------------------

/** One mark on a text node (TipTap/ProseMirror JSON). */
export type BlockMark = { type: string; attrs?: Record<string, unknown> };

/**
 * A block as the editor stores it: TipTap/ProseMirror JSON — the same shape
 * `docToMarkdown` in `blocks.ts` serialises. Structural (no tiptap import)
 * so the export helpers stay pure and tolerate unknown/future node types.
 */
export type RichBlock = {
  type?: string;
  text?: string;
  marks?: BlockMark[];
  attrs?: Record<string, unknown>;
  content?: RichBlock[];
};

const LIST_TYPES = new Set(["bulletList", "orderedList", "taskList"]);
/** Block-level children a list item's inline "head" must not swallow. */
const CONTAINER_TYPES = new Set([
  ...LIST_TYPES,
  "chatShare",
  "xPost",
  "meetingNotes",
  "divider",
  "toggle",
  "indentGroup",
  "blockquote",
  "interactiveVisual",
  "codeBlock",
  "table",
  "blockMath",
  "callout",
  "horizontalRule",
  "tabSet",
  "tabPanel",
  "columns",
  "column",
]);
/** What the unknown-block fallback recognises as block (vs inline) children. */
const BLOCK_KID_TYPES = new Set([
  ...CONTAINER_TYPES,
  "paragraph",
  "heading",
  "listItem",
  "taskItem",
  "image",
  "animatedImage",
  "pdfPreview",
  "bookmark",
  "embed",
  "pageEmbed",
]);
/** One list/toggle nesting level — the parser reads two-space steps back. */
const INDENT = "  ";

function indentLines(markdown: string, pad: string): string {
  return markdown
    .split("\n")
    .map((line) => (line === "" ? line : pad + line))
    .join("\n");
}

function quoteLines(markdown: string): string {
  return markdown
    .split("\n")
    .map((line) => (line === "" ? ">" : `> ${line}`))
    .join("\n");
}

/** Wrap a text run in its marks (innermost first, link last — like the exporter). */
function applyBlockMarks(value: string, marks: readonly BlockMark[] | undefined): string {
  if (!marks || marks.length === 0) return value;
  const has = (type: string): boolean => marks.some((mark) => mark.type === type);
  let out = value;
  if (has("code")) out = `\`${out}\``;
  if (has("bold") || has("strong")) out = `**${out}**`;
  if (has("italic") || has("em")) out = `*${out}*`;
  if (has("strike") || has("del")) out = `~~${out}~~`;
  if (has("highlight") || has("mark")) out = `==${out}==`;
  // B109: the output side applies the same allowlist the input side applies
  // (`safeHref`) — a target the allowlist refuses is written as plain text,
  // never as a link.
  const link = marks.find((mark) => mark.type === "link");
  const href = typeof link?.attrs?.href === "string" ? safeHref(link.attrs.href) : null;
  if (href) out = `[${out}](${href})`;
  return out;
}

function inlineToMarkdown(nodes: readonly RichBlock[] | undefined): string {
  if (!nodes) return "";
  let out = "";
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (!node || typeof node !== "object") continue;
    switch (node.type) {
      case "hardBreak":
        out += "  \n";
        break;
      case "mention":
        out += `@${String(node.attrs?.label ?? "")}`;
        break;
      case "inlineEmoji":
        out += customEmojiMarkdown(node.attrs);
        break;
      case "inlineMath":
        out += markdownInlineEquation(String(node.attrs?.latex ?? ""), nodes[i - 1], nodes[i + 1]);
        break;
      case "animatedImage":
      case "pdfPreview":
      case "image":
        out += mediaMarkdown(node);
        break;
      case "bookmark":
      case "embed": {
        const title = String(node.attrs?.title ?? "");
        const href = safeHref(String(node.attrs?.url ?? ""));
        if (href) out += `[${title || href}](${href})`;
        else if (title) out += title;
        break;
      }
      case "pageEmbed":
        out += `/w/…/${String(node.attrs?.pageId ?? "")} — ${String(node.attrs?.title ?? "")}`;
        break;
      default:
        if (typeof node.text === "string") out += applyBlockMarks(node.text, node.marks);
        else out += inlineToMarkdown(node.content);
    }
  }
  return out;
}

/** The second line of a hard break may itself start with a literal marker. */
function listParagraph(text: string) {
  // Two trailing spaces before an empty line are indistinguishable from a
  // paragraph separator. A literal break tag survives whitespace trimming.
  return text.replace(/(?:  \n){2,}|^  \n|  \n$/g, breaks => "<br>".repeat(breaks.length / 3))
    .replace(/\n([-+*])(?=\s|$)/g, "\n\\$1")
    .replace(/\n(\d{1,9})([.)])(?=\s|$)/g, "\n$1\\$2");
}

/** Keep every continuation at the same level, including paragraphs following
 * sublists. The rich and plain exporters differ only in how they print marks
 * and the other block types inside a row. */
export function listToMarkdown(
  list: RichBlock,
  inline: (nodes: RichBlock[]) => string = inlineToMarkdown,
  options: { gfm?: boolean; renderBlock?: (block: RichBlock) => string } = {},
): string {
  const start = orderedStart(list.attrs?.start);
  const lines: string[] = [];
  (list.content ?? []).forEach((item, index) => {
    if (!item || typeof item !== "object") return;
    const checked = item.attrs?.checked;
    const marker = list.type === "orderedList"
      ? String(start + index) + "."
      : options.gfm !== false && typeof checked === "boolean"
        ? checked ? "- [x]" : "- [ ]"
        : "-";
    const kids = (item.content ?? []).filter(Boolean);
    // A normal row begins with a paragraph. Keep older bare inline runs too.
    const firstBlock = kids.findIndex(kid => BLOCK_KID_TYPES.has(kid.type ?? ""));
    const headCount = kids[0]?.type === "paragraph" ? 1 : firstBlock < 0 ? kids.length : firstBlock;
    const head = listParagraph(inline(kids.slice(0, headCount)));
    const [first, ...rest] = head.split("\n");
    lines.push(first ? marker + " " + first : marker);
    for (const continuation of rest) lines.push(INDENT + continuation);
    for (const child of kids.slice(headCount)) {
      if (child.type === "paragraph") {
        lines.push("", indentLines(listParagraph(inline(child.content ?? [])), INDENT));
        continue;
      }
      const nested = LIST_TYPES.has(child.type ?? "")
        ? listToMarkdown(child, inline, options)
        : (options.renderBlock ?? blockToMarkdown)(child);
      if (nested) lines.push(indentLines(nested, INDENT));
    }
  });
  return lines.join("\n");
}

export function tableToMarkdown(table: RichBlock, inline: (nodes: RichBlock[]) => string = inlineToMarkdown): string {
  const rows = (table.content ?? [])
    .map((row) =>
      (row?.content ?? [])
        .map((cell) => inline(cell?.content ?? []).replace(/\|/g, "\\|").replace(/ *\n/g, "<br>")),
    )
    .filter((cells) => cells.length > 0);
  if (rows.length === 0) return "";
  const [header, ...body] = rows;
  const line = (cells: string[]): string => {
    while (cells.length < header.length) cells.push("");
    return "| " + cells.join(" | ") + " |";
  };
  const separator = `| ${header.map(() => "---").join(" | ")} |`;
  return [line(header), separator, ...body.map(line)].join("\n");
}

/**
 * Serialise a node whose `type` is unknown (a block type this build does not
 * know yet): render block children as blocks, fall back to inline text, and
 * otherwise emit nothing — never throw, never lose what we can read.
 */
function unknownBlockToMarkdown(block: RichBlock): string {
  const kids = (block.content ?? []).filter(Boolean);
  if (kids.some((kid) => BLOCK_KID_TYPES.has(kid.type ?? ""))) {
    return kids.map(blockToMarkdown).filter((part) => part !== "").join("\n\n");
  }
  const inline = inlineToMarkdown(kids);
  if (inline !== "") return inline;
  if (typeof block.text === "string") return applyBlockMarks(block.text, block.marks);
  return "";
}

function blockToMarkdown(block: RichBlock): string {
  if (!block || typeof block !== "object") return ""; // junk in a selection must not throw
  switch (block.type) {
    case "heading": {
      const level = Math.min(Math.max(Number(block.attrs?.level ?? 1), 1), 6);
      const text = inlineToMarkdown(block.content);
      return text ? `${"#".repeat(level)} ${text}` : "";
    }
    case "paragraph":
      return inlineToMarkdown(block.content);
    case "interactiveVisual": return visualMarkdown(block.attrs);
    case "codeBlock": {
      const code = inlineToMarkdown(block.content);
      const run = code.match(/`+/g)?.reduce((max, tick) => Math.max(max, tick.length), 0) ?? 0;
      const fence = "`".repeat(Math.max(3, run + 1));
      const lang = block.attrs?.language == null ? "" : String(block.attrs.language);
      return `${fence}${lang}${codeFenceOptions(block.attrs)}\n${code}\n${fence}`;
    }
    case "blockquote": {
      const inner = (block.content ?? [])
        .map(blockToMarkdown)
        .filter((part) => part !== "")
        .join("\n\n");
      if (!inner) return "";
      // A large pull quote (see `pull-quote.ts`) leads with a `[!large]` marker
      // inside the quote; every other quote round-trips byte-for-byte as before.
      const size = block.attrs?.size;
      const body =
        isPullQuoteSize(size) && size !== DEFAULT_PULL_QUOTE_SIZE ? `[!${size}]\n${inner}` : inner;
      return quoteLines(body);
    }
    case "bulletList":
    case "orderedList":
    case "taskList":
      return listToMarkdown(block);
    case "tabSet":
      return (block.content??[]).map((panel,i)=>[tabHeading(panel.attrs,i),blocksToMarkdown(panel.content??[])].filter(Boolean).join("\n\n")).join("\n\n");
    case "tabPanel":
      return blocksToMarkdown(block.content??[]);
    case "indentGroup":return indentMarkdown((block.content??[]).map(blockToMarkdown));
    case "toggle": {
      const parts = toggleContent(block);
      const summary = parts.title ? inlineToMarkdown(parts.title.content) : parts.summary;
      const head = summary ? `- ${summary}` : "";
      const kids = parts.body.map(blockToMarkdown).filter((part) => part !== "");
      if (kids.length === 0) return head;
      const body = indentLines(kids.join("\n"), INDENT);
      return head ? `${head}\n${body}` : body;
    }
    case "callout": {
      const text = inlineToMarkdown(block.content);
      return `> ${[calloutIconMarkdown(block.attrs?.emoji), text].filter(Boolean).join(" ")}`;
    }
    case "animatedImage":
    case "pdfPreview":
    case "image":
      return mediaMarkdown(block);
    case "bookmark":
    case "embed": {
      const title = String(block.attrs?.title ?? "");
      const href = safeHref(String(block.attrs?.url ?? ""));
      if (href) return `[${title || href}](${href})`;
      return title;
    }
    case "pageEmbed":
      return `/w/…/${String(block.attrs?.pageId ?? "")} — ${String(block.attrs?.title ?? "")}`;
    case "blockMath":
      return markdownEquation(String(block.attrs?.latex ?? ""));
    case "table":
      return tableToMarkdown(block);
    case "horizontalRule":
      return "---";
    default:
      return unknownBlockToMarkdown(block);
  }
}

/**
 * Serialize editor blocks to Markdown with their nesting intact: lists
 * indent two spaces per level, toggles indent their children, quotes prefix
 * every line (nested quotes nest their `>`), tables get their separator row
 * and code keeps a fence longer than anything inside it. Empty blocks are
 * dropped; unknown block types degrade to their children or text instead of
 * throwing. Pure — the DB-free counterpart of the export route's serializer.
 */
export function blocksToMarkdown(blocks: readonly RichBlock[]): string {
  const parts: string[] = [];
  let previous: string | undefined;
  for (const block of blocks ?? []) {
    const part = blockToMarkdown(block);
    if (!part) continue;
    // A change between a checkbox and a bullet needs two wrappers in
    // ProseMirror, but is still one contiguous list in Markdown.
    const adjacent = (previous === "taskList" && block.type === "bulletList") ||
      (previous === "bulletList" && block.type === "taskList");
    if (parts.length) parts.push(adjacent ? "\n" : "\n\n");
    parts.push(part);
    previous = block.type;
  }
  return parts.join("");
}

/**
 * "Copy as Markdown" (§1): the copied block range as a Markdown string.
 * Same serializer as the export path — a selection is just the top slice of
 * a document — so a copied range pastes as the exported page would read.
 */
export function selectionToMarkdown(blocks: readonly RichBlock[]): string {
  return blocksToMarkdown(blocks);
}

/** A page as the subpage-export tree walk sees it. */
export type MarkdownTreeNode = {
  id?: string;
  title?: string;
  /** The page's blocks: a stored `{ type: "doc" }`, a bare block, or an array. */
  blocks?: RichBlock[] | RichBlock | null;
};

/** One path segment — mirrors the workspace export route's `safeName`. */
function pathSegment(title?: string): string {
  return (title ?? "")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "untitled";
}

function nodeBlocks(node: MarkdownTreeNode): RichBlock[] {
  const blocks = node.blocks;
  if (!blocks) return [];
  if (Array.isArray(blocks)) return blocks;
  if (blocks.type === "doc") return blocks.content ?? [];
  return [blocks];
}

/** Deduplicate a path by appending ` (1)`, ` (2)`… before `.md` (route parity). */
function uniqueMarkdownPath(path: string, used: Set<string>): string {
  let candidate = path;
  const dot = path.lastIndexOf(".");
  const slash = path.lastIndexOf("/");
  const hasExtension = dot > slash + 1;
  const base = hasExtension ? path.slice(0, dot) : path;
  const extension = hasExtension ? path.slice(dot) : "";
  let n = 1;
  while (used.has(candidate)) {
    candidate = `${base} (${n++})${extension}`;
  }
  used.add(candidate);
  return candidate;
}

/**
 * Serialize a page and its descendants into the map of path → markdown the
 * subpage/zip export consumes: `Roadmap.md`, `Roadmap/Phase-1.md`,
 * `Roadmap/Phase-1/Kickoff.md`… Depth-first pre-order; each page is visited
 * at most once (keyed by id, falling back to identity), so parent cycles
 * terminate. Paths mirror the workspace export route: sanitised title
 * segments joined by `/`, colliding paths suffixed ` (1)`.
 */
export function blocksToMarkdownTree<T extends MarkdownTreeNode>(
  root: T,
  getChildren: (page: T) => readonly T[] | null | undefined,
): Map<string, string> {
  const tree = new Map<string, string>();
  const used = new Set<string>();
  const seen = new Set<unknown>();
  const stack: { page: T; ancestors: string[] }[] = [{ page: root, ancestors: [] }];

  while (stack.length > 0) {
    const frame = stack.pop() as { page: T; ancestors: string[] };
    const { page, ancestors } = frame;
    if (!page || typeof page !== "object") continue;
    const key = page.id ?? page;
    if (seen.has(key)) continue;
    seen.add(key);

    const segment = pathSegment(page.title);
    const path =
      ancestors.length > 0 ? `${ancestors.join("/")}/${segment}.md` : `${segment}.md`;
    tree.set(uniqueMarkdownPath(path, used), blocksToMarkdown(nodeBlocks(page)));

    const children = getChildren(page) ?? [];
    for (let i = children.length - 1; i >= 0; i -= 1) {
      stack.push({ page: children[i], ancestors: [...ancestors, segment] });
    }
  }
  return tree;
}

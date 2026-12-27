import { prosemirrorToText, type RichNode } from "./blocks";
import { attributeBlocks, type BlockAttributionKind } from "./version-history";
import {
  diffText,
  commonPrefix,
  commonSuffix,
  type TextDiff,
} from "./text-diff";
import type { AgentChange } from "./agent-changes";

export type HistoryEntry = {
  id: string | null;
  title: string;
  createdAt: string;
  label: string | null;
  kind: "person" | "agent" | "undo" | "restore" | "original";
  author: string | null;
  model?: string;
  threadId?: string;
  previousId: string | null;
  summary: string | null;
};
export type HistoryTask = {
  change: AgentChange;
  threadId: string;
  messageId: string;
  createdAt: string;
  model?: string;
};
export type HistoryList = {
  entries: HistoryEntry[];
  next: string | null;
  workspaceId: string;
  slug: string;
  canEdit: boolean;
  currentStamp: string;
  hasAgentLog: boolean;
};
export type Revision = { title: string; content: unknown };
export type PreviewStyle = { start: number; end: number; marks: string[] };
export type PreviewCell = {
  header: boolean;
  removed?: true;
  colSpan: number;
  rowSpan: number;
  pieces: TextDiff;
  styles?: PreviewStyle[];
};
export type PreviewBlock = {
  table?: PreviewCell[][];
  id: string;
  kind: BlockAttributionKind;
  type: string;
  level?: number;
  previousType?: string;
  from?: number;
  pieces: TextDiff;
  styles?: PreviewStyle[];
};
export type RevisionPreview = {
  heading: TextDiff;
  blocks: PreviewBlock[];
  total: number;
  modified: number;
  omitted: boolean;
};

// The first native edit of an AI/imported document may materialize
// Tiptap defaults. Missing and null layout attributes are equivalent.
function visibleNode(node: RichNode): RichNode {
  const { attrs, content, ...rest } = node;
  const fields = Object.entries(attrs ?? {}).filter(([, v]) => v !== null);
  return {
    ...rest,
    ...(fields.length ? { attrs: Object.fromEntries(fields) } : {}),
    ...(Array.isArray(content) && content.length
      ? { content: content.filter(Boolean).map(visibleNode) }
      : {}),
  };
}

function nodes(body: unknown) {
  const items = (body as RichNode | null)?.content;
  if (!Array.isArray(items)) return [];
  const ids = new Set<string>();
  return items.flatMap((node, index) => {
    if (!node || typeof node !== "object") return [];
    const keyed = node.attrs?.id;
    const key =
      typeof keyed === "string" && keyed ? "id:" + keyed : "index:" + index;
    const id = ids.has(key) ? "duplicate:" + index : key;
    ids.add(id);
    return [{ id, node: visibleNode(node) }];
  });
}

// A revision is an inert projection. Even custom HTML, links and files in
// historical pages must not execute code, fetch URLs or replay tools here.
function display(node: RichNode) {
  const styles: PreviewStyle[] = [];
  let text = "";
  const add = (n: RichNode, depth: number) => {
    if (!n || typeof n !== "object" || depth > 64) return;
    const attrs = n.attrs ?? {};
    if (typeof n.text === "string") {
      const marks = Array.isArray(n.marks)
        ? n.marks
            .map((mark) => mark?.type)
            .filter((m) =>
              [
                "bold",
                "italic",
                "strike",
                "code",
                "underline",
                "link",
                "highlight",
              ].includes(m),
            )
        : [];
      if (marks.length)
        styles.push({
          start: text.length,
          end: text.length + n.text.length,
          marks,
        });
      text += n.text;
      return;
    }
    const children = Array.isArray(n.content) ? n.content : [];
    const attr = (key: string) =>
      typeof attrs[key] === "string" ? (attrs[key] as string) : "";
    switch (n.type) {
      case "hardBreak":
        text += "\n";
        return;
      case "inlineMath":
      case "blockMath":
        text += attr("latex");
        return;
      case "mention":
        text += "@" + attr("label");
        return;
      case "image":
      case "animatedImage":
      case "pdfPreview":
      case "video":
      case "file":
      case "bookmark":
      case "embed":
        text += [attr("alt") || attr("title") || attr("name"), attr("caption")]
          .filter(Boolean)
          .join(" · ");
        return;
      case "interactiveVisual": {
        const kind = attr("kind");
        text +=
          attr("title") ||
          (
            {
              openui: "OpenUI",
              html: "HTML",
              svg: "SVG",
              mermaid: "Mermaid",
              database: "Database chart",
            } as Record<string, string>
          )[kind] ||
          "";
        if (attrs.state && typeof attrs.state === "object") {
          const state = Object.entries(attrs.state)
            .filter(([, v]) =>
              ["number", "boolean", "string"].includes(typeof v),
            )
            .slice(0, 12)
            .map(
              ([key, value]) =>
                key.replace(/^(?:\$|control:)/, "") +
                " = " +
                String(value).slice(0, 80),
            );
          if (state.length) text += "  ·  " + state.join("  ·  ");
        }
        return;
      }
      case "meetingNotes":
      case "umlDiagram":
        text += prosemirrorToText({ type: "doc", content: [n] });
        return;
      case "callout":
        text += (attr("emoji") || "💡") + " ";
        break;
      case "toggle":
        if (!attrs.titleFirst && attr("summary"))
          text += "▸ " + attr("summary") + (children.length ? "\n" : "");
        else text += "▸ ";
        break;
      case "button":
      case "templateButton":
      case "pageEmbed":
        text += attr("label") || attr("title");
        return;
    }
    children.forEach((child, i) => {
      if (i && n.type === "tableRow") text += "   │   ";
      else if (
        i &&
        !["paragraph", "heading", "codeBlock"].includes(n.type ?? "")
      )
        text += "\n";
      if (n.type === "orderedList") text += String(i + 1) + ". ";
      if (n.type === "bulletList") text += "• ";
      if (n.type === "taskList") text += child?.attrs?.checked ? "☑ " : "☐ ";
      add(child, depth + 1);
    });
  };
  add(node, 0);
  return { text, styles };
}

// A small word dictionary lets the same diff engine keep "May" and
// "July" intact, while CJK and emoji still align at code point boundaries.
function wordDiff(a: string, b: string): TextDiff {
  const dictionary = new Map<string, number>(),
    terms: string[] = [];
  function encode(v: string) {
    let result = "";
    for (const [word] of v.matchAll(
      /[\p{Script=Latin}\p{M}\p{N}_]+|[\s\S]/gu,
    )) {
      let code = dictionary.get(word);
      if (code === undefined) {
        code = terms.length;
        terms.push(word);
        dictionary.set(word, code);
      }
      result += String.fromCharCode(code);
    }
    return result;
  }
  return diffText(encode(a), encode(b)).map((piece) => ({
    op: piece.op,
    text: Array.from(piece.text, (c) => terms[c.charCodeAt(0)]).join(""),
  }));
}

// Keep a global work budget. Myers is quadratic on unrelated input, so
// isolate long replacements with common prefix/suffix instead of diffing
// the entire article or doing expensive work for every changed paragraph.
function comparer() {
  let budget = 2_500_000;
  return (a: string, b: string): TextDiff => {
    if (a === b) return [{ op: "equal", text: b }];
    const start = commonPrefix(a, b),
      end = commonSuffix(a, b, start);
    const work = (a.length + b.length - 2 * (start + end)) ** 2;
    if (work <= Math.min(500_000, budget)) {
      budget -= work;
      // Keep the dictionary tiny even for a one-word edit in a huge block.
      return a.length + b.length <= 4096 ? wordDiff(a, b) : diffText(a, b);
    }
    const segments: TextDiff = [
      { op: "equal", text: b.slice(0, start) },
      { op: "delete", text: a.slice(start, a.length - end) },
      { op: "insert", text: b.slice(start, b.length - end) },
      { op: "equal", text: b.slice(b.length - end) },
    ];
    return segments.filter((s) => s.text);
  };
}

/** Shared order for the full version viewer and the compact activity feed. */
export function revisionChanges(before: unknown, after: unknown) {
  const right = nodes(after);
  const changes = attributeBlocks(
    before === null ? right : nodes(before),
    right,
  );
  // Keep consecutive deletions near their original position.
  const removed = changes.filter((c) => c.bIndex === null);
  if (!removed.length) return changes;
  const ordered: typeof changes = [];
  let cursor = 0;
  for (const c of changes) {
    if (c.bIndex === null) continue;
    while (
      cursor < removed.length &&
      c.aIndex !== null &&
      removed[cursor].aIndex! < c.aIndex
    )
      ordered.push(removed[cursor++]);
    ordered.push(c);
  }
  while (cursor < removed.length) ordered.push(removed[cursor++]);
  return ordered;
}

export function revisionText(node: RichNode) {
  return display(node).text;
}

// Preserve table structure without ever mounting historical editor nodes.
// Retain the existing bounded text projection for malformed or oversized grids.
function tablePreview(
  left: RichNode | undefined,
  right: RichNode | undefined,
  compare: ReturnType<typeof comparer>,
  budget: { cells: number },
): PreviewCell[][] | undefined {
  if ((left && left.type !== "table") || (right && right.type !== "table"))
    return;
  const before = left?.content ?? [],
    after = right?.content ?? [];
  if (!Array.isArray(before) || !Array.isArray(after)) return;
  const height = Math.max(before.length, after.length);
  if (!height || height > budget.cells) return;
  const span = (n: unknown) =>
    typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 64 ? n : 1;
  const rows: PreviewCell[][] = [];
  let count = 0;
  for (let r = 0; r < height; r++) {
    const old = before[r]?.content ?? [],
      current = after[r]?.content ?? [];
    if (!Array.isArray(old) || !Array.isArray(current)) return;
    const width = Math.max(old.length, current.length);
    if (!width || width > 64 || count + width > budget.cells) return;
    const row: PreviewCell[] = [];
    for (let i = 0; i < width; i++) {
      const cell = current[i] ?? old[i];
      if (cell?.type !== "tableCell" && cell?.type !== "tableHeader") return;
      const { text, styles } = display(cell);
      const colSpan = span(cell.attrs?.colspan);
      const rowSpan = span(cell.attrs?.rowspan);
      count += colSpan * rowSpan;
      if (count > budget.cells) return;
      const pieces: TextDiff = !current[i]
        ? [{ op: "delete", text }]
        : !old[i]
          ? [{ op: "insert", text }]
          : old[i] === current[i]
            ? [{ op: "equal", text }]
            : compare(revisionText(old[i]), text);
      row.push({
        header: cell.type === "tableHeader",
        colSpan,
        rowSpan,
        pieces,
        ...(!current[i] ? { removed: true as const } : {}),
        ...(styles.length && styles.length < 2500 ? { styles } : {}),
      });
    }
    rows.push(row);
  }
  budget.cells -= count;
  return rows;
}

export function revisionPreview(
  before: Revision | null,
  selected: Revision,
): RevisionPreview {
  const compare = comparer();
  const heading = compare(before?.title ?? selected.title, selected.title);
  const changes = revisionChanges(
    before ? (before.content ?? {}) : null,
    selected.content,
  );
  const blocks: PreviewBlock[] = [];
  const tableBudget = { cells: 2000 };
  let modified = 0,
    remaining = 650_000;
  const push = (c: (typeof changes)[number]) => {
    if (c.kind !== "unchanged") modified++;
    if (remaining <= 0 || blocks.length >= 5000) return;
    const previous = c.before?.node as RichNode | undefined;
    const current = c.after?.node as RichNode | undefined;
    const node = (current ?? previous)!;
    const type = typeof node.type === "string" ? node.type : "paragraph";
    const prior = c.changed && previous ? display(previous).text : "";
    const { text, styles } = display(node);
    const limit = Math.min(remaining, 120_000);
    const truncated = text.length > limit || prior.length > limit;
    const shortened = (value: string) =>
      value.length > limit ? value.slice(0, limit) + "…" : value;
    const pieces: TextDiff = c.changed
      ? compare(shortened(prior), shortened(text))
      : [
          {
            op:
              c.kind === "added"
                ? "insert"
                : c.kind === "removed"
                  ? "delete"
                  : "equal",
            text: shortened(text),
          },
        ];
    remaining -= text.length + prior.length;
    if (truncated) clipped = true;
    const table =
      type === "table" && !truncated
        ? tablePreview(
            c.kind === "unchanged" || c.kind === "moved" ? current : previous,
            current,
            compare,
            tableBudget,
          )
        : undefined;
    blocks.push({
      id: c.id,
      ...(table ? { table } : {}),
      type,
      kind: c.kind,
      pieces,
      ...(type === "heading"
        ? { level: Math.max(1, Math.min(3, Number(node.attrs?.level) || 1)) }
        : {}),
      ...(c.moved && c.aIndex !== null ? { from: c.aIndex + 1 } : {}),
      ...(previous && previous.type !== type
        ? { previousType: previous.type }
        : {}),
      ...(!table && styles.length && styles.length < 2500 ? { styles } : {}),
    });
  };
  let clipped = false;
  for (const change of changes) push(change);
  return {
    heading,
    blocks,
    total: changes.length,
    modified: modified + (before && before.title !== selected.title ? 1 : 0),
    omitted: clipped || blocks.length < changes.length,
  };
}

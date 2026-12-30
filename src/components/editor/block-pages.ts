import type { DocumentParts } from "./document-parts";
import type { Node as PMNode } from "@tiptap/pm/model";
import { MIN_WINDOW_BLOCKS } from "@/lib/document-chunks";

export type PageBlock = { node: PMNode; pos: number };
export type BlockPage = {
  start: number;
  rows: PageBlock[];
  initial: boolean;
  live: boolean;
  height: number;
  measured: boolean;
  pinned?: boolean;
  first?: HTMLElement;
  last?: HTMLElement;
};

const ROWS = 32;
// A run can be removed from layout as a unit only if it has no nested
// editor, children with their own state, block embeds, or fold controls.
// Headings stay in the document so the existing outline and jumps work.
export function simple(node: PMNode) {
  if (
    node.type.name !== "paragraph" ||
    !node.childCount ||
    node.attrs.indent ||
    node.attrs.blockColor ||
    node.marks.length
  )
    return false;
  for (const n of node.content.content) {
    if (n.isText || n.type.name === "hardBreak") {
      if (
        n.marks.some(
          (m) =>
            ![
              "italic",
              "bold",
              "underline",
              "strike",
              "code",
              "highlight",
              "textStyle",
            ].includes(m.type.name),
        )
      )
        return false;
    } else if (
      n.type.name !== "inlineMath" ||
      n.marks.length ||
      typeof n.attrs.latex !== "string" ||
      n.attrs.latex.length > 2048
    )
      return false;
  }
  return true;
}

// Keep all deferred rows inside noneditable runs, even short ones between
// headings. Loaded rows and directory entries never share an initial run.
export function blockPages(doc: PMNode, parts?: DocumentParts) {
  parts?.capture(doc);
  const pages: BlockPage[] = [];
  if (doc.childCount < MIN_WINDOW_BLOCKS) return pages;
  let rows: PageBlock[] = [];
  let start = 0;
  // Dense exercise sheets can have hundreds of math descendants per row.
  // Limit the work to a handful of equations per scroll increment.
  let math = 0;
  let deferred = false;
  function flush() {
    if (rows.length >= 6 || (rows.length && deferred)) {
      const live =
        !deferred && (start < 64 || start + rows.length === doc.childCount);
      pages.push({
        start,
        rows,
        initial: live,
        live,
        height: rows.length * 32 - 2,
        measured: false,
      });
    }
    rows = [];
    math = 0;
  }
  doc.forEach((node, pos, index) => {
    const ref = parts?.ref(node);
    if (rows.length && !!ref !== deferred) flush();
    deferred = !!ref;
    if (!ref && !simple(node)) {
      flush();
      return;
    }
    if (!rows.length) start = index;
    rows.push({ node, pos });
    if (
      ref?.math ||
      node.content.content.some((n) => n.type.name === "inlineMath")
    )
      math++;
    if (rows.length === ROWS || math >= 8) flush();
  });
  flush();
  return pages;
}

export function pageRange(
  pages: BlockPage[],
  top: number,
  bottom: number,
  y: (index: number) => number,
) {
  function at(offset: number) {
    let lo = 0,
      hi = pages.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (y(mid) <= offset) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(0, lo - 1);
  }
  return [at(top), at(bottom)] as const;
}

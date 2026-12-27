import type { EditorState } from "@tiptap/pm/state";
import type { ResolvedPos } from "@tiptap/pm/model";

export type SelectionPoint = { path: number[]; offset: number };
export type SelectionRange =
  | { kind: "blocks"; first: number; last: number; visualPath?:number[] }
  | { kind: "text"; from: SelectionPoint; to: SelectionPoint };
export type PageSelection = { pageId: string; range: SelectionRange; excerpt: string; count: number };
export type SelectionAnchor = { pageId: string; range: SelectionRange; hash: string };

function point(pos: ResolvedPos) {
  return {
    path: Array.from({ length: pos.depth }, (_, index) => pos.index(index)),
    offset: pos.parentOffset,
  };
}

/** These coordinates target text blocks regardless of marks. The display
 * excerpt is local only. The server reads the actual selection independently. */
export function pageSelection(pageId: string, state: Pick<EditorState,"doc"|"selection">, selected: readonly string[] = []): PageSelection | null {
  const { doc, selection } = state;
  const { $from, $to } = selection;
  let first = $from.index(0), last = $to.index(0);
  let range: SelectionRange;
  let excerpt: string;
  if (selected.length) {
    const ids = new Set(selected);
    const indices: number[] = [];
    doc.forEach((node, _, index) => { if (ids.has(node.attrs.id)) indices.push(index); });
    if (!indices.length || indices.length !== selected.length) return null;
    first = indices[0];
    last = indices[indices.length - 1];
    if (last - first + 1 !== indices.length) return null;
    range = { kind: "blocks", first, last };
    excerpt = doc.child(first).textContent;
  } else if (!selection.empty && $from.depth && $to.depth && $from.parent.isTextblock && $to.parent.isTextblock) {
    range = { kind: "text", from: point($from), to: point($to) };
    if (first !== last && $from.depth === 1 && $to.depth === 1 &&
        !$from.parentOffset && $to.parentOffset === $to.parent.content.size) {
      range = { kind: "blocks", first, last };
    }
    excerpt = doc.textBetween($from.pos, Math.min($to.pos, $from.pos + 140), " ", " ");
  } else {
    return null;
  }
  return { pageId, range, count: last - first + 1, excerpt: excerpt.trim().replace(/\s+/g, " ").slice(0, 120) };
}


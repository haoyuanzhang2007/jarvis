import { documentFeatures } from "./document-features";
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import type { Node as PMNode } from "@tiptap/pm/model";

export type OutlineItem = {
  id: string;
  pos: number;
  end: number;
  level: number;
  explicit: boolean;
  titleEnd: number;
};

/** Fold only siblings owned by this heading, including inside a column,
 * list item or callout. A fold must never cross a container boundary. */
const outlines = new WeakMap<PMNode, OutlineItem[]>();
export function outlineOf(doc: PMNode) {
  const cached = outlines.get(doc);
  if (cached) return cached;
  const result: OutlineItem[] = [];
  function visit(group: PMNode, start: number, path: string) {
    const open: OutlineItem[] = [];
    group.forEach((node, offset, index) => {
      if (node.isInline) return;
      const pos = start + offset;
      const raw = node.attrs.id;
      const id = path + (typeof raw === "string" && raw ? raw : "#" + index);
      if (node.type.name === "heading") {
        const level = Number(node.attrs.level);
        while (open.length && open[open.length - 1].level >= Math.min(3, level))
          open.pop()!.end = pos;
        if (
          [1, 2, 3].includes(level) &&
          (group === doc || node.attrs.toggleHeading === true)
        ) {
          const item: OutlineItem = {
            id,
            pos,
            titleEnd: pos + node.nodeSize,
            end: start + group.content.size,
            level,
            explicit: node.attrs.toggleHeading === true,
          };
          result.push(item);
          open.push(item);
        }
      } else if (!node.isLeaf && !node.isTextblock) {
        visit(node, pos + 1, id + "/");
      }
    });
  }
  if (documentFeatures(doc).headings.length) visit(doc, 0, "");
  outlines.set(doc, result);
  return result;
}

/** Collapsing around the caret must not leave keystrokes editing hidden text. */
export function keepCaretVisible(
  tr: Transaction,
  collapsing: readonly OutlineItem[],
) {
  const { from, to } = tr.selection;
  const section = collapsing.find(
    (item) =>
      item.titleEnd < item.end &&
      ((from >= item.titleEnd && from < item.end) ||
        (to > item.titleEnd && to <= item.end)),
  );
  if (section)
    tr.setSelection(TextSelection.create(tr.doc, section.titleEnd - 1));
  return tr;
}

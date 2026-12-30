import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, Selection } from "@tiptap/pm/state";
import type { Mappable } from "@tiptap/pm/transform";

/** Whole sibling rows, including their children. A single item uses the
 * native NodeSelection. The parent list is never part of the selection. */
export class ListSelection extends Selection {
  override visible = false;

  static rows(point: ResolvedPos, anchor: number, head: number): Selection {
    const at = (index: number) => point.posAtIndex(index);
    if (anchor === head) return NodeSelection.create(point.doc, at(anchor));
    return new ListSelection(
      point.doc.resolve(at(anchor > head ? anchor + 1 : anchor)),
      point.doc.resolve(at(anchor > head ? head : head + 1)),
    );
  }

  eq(other: Selection) {
    return other instanceof ListSelection && other.anchor === this.anchor && other.head === this.head;
  }

  map(doc: PMNode, mapping: Mappable): Selection {
    const start = doc.resolve(mapping.map(this.from, 1));
    const end = doc.resolve(mapping.map(this.to, -1));
    if (!start.sameParent(end) || start.parent.type !== this.$from.parent.type ||
        end.index() - start.index() !== this.$to.index() - this.$from.index() ||
        start.pos !== start.posAtIndex(start.index()) || end.pos !== end.posAtIndex(end.index()))
      return Selection.near(start);
    return this.anchor > this.head ? new ListSelection(end, start) : new ListSelection(start, end);
  }

  getBookmark() { return Selection.near(this.$from).getBookmark(); }
  toJSON() { return Selection.near(this.$from).toJSON(); }
}

export function selectedItem(selection: Selection) {
  return selection instanceof ListSelection || (selection instanceof NodeSelection &&
    ["listItem", "taskItem"].includes(selection.node.type.name));
}

export function extendListSelection(selection: Selection, step: number) {
  const { $from, $to } = selection;
  const backwards = selection.anchor > selection.head;
  const first = $from.index(), last = $to.index() - 1;
  const head = (backwards ? first : last) + step;
  if (head < 0 || head >= $from.parent.childCount) return selection;
  return ListSelection.rows($from, backwards ? last : first, head);
}

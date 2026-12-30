import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { Selection, TextSelection, type EditorState } from "@tiptap/pm/state";
import type { Mappable } from "@tiptap/pm/transform";
import type { BlockRange } from "@/lib/block-selection";
import { selectedBlocks } from "./block-commands";

/** One closed ProseMirror range, including the block boundaries. The rounded
 * decorations provide its highlight. Native clipboard and editing commands
 * must see the same range, not the text caret from before Escape. */
export class WholeBlockSelection extends Selection {
  override visible = false;

  constructor($anchor: ResolvedPos, $head: ResolvedPos, readonly resume: Selection,
    readonly justInserted = false) {
    super($anchor, $head);
  }

  eq(other: Selection) {
    return other instanceof WholeBlockSelection &&
      this.anchor === other.anchor && this.head === other.head && this.justInserted === other.justInserted;
  }

  // Preview attributes, formatting and edits outside the range do not end
  // block mode. A replacement, split or changed endpoint must drop it.
  map(doc: PMNode, mapping: Mappable): Selection {
    if (doc === this.$from.doc) return this;
    const resume = this.resume.map(doc, mapping);
    const start = doc.resolve(mapping.map(this.from, 1));
    const end = doc.resolve(mapping.map(this.to, -1));
    const count = this.$to.index() - this.$from.index();
    if (start.depth || end.depth || start.pos >= end.pos || end.index() - start.index() !== count)
      return resume;
    for (let i = 0; i < count; i++) {
      const before = this.$from.doc.child(this.$from.index() + i);
      const after = doc.child(start.index() + i);
      if (after !== before && (before.type !== after.type || before.attrs.id !== after.attrs.id ||
          before.nodeSize !== after.nodeSize || before.textContent !== after.textContent)) return resume;
    }
    return this.anchor > this.head
      ? new WholeBlockSelection(end, start, resume, this.justInserted)
      : new WholeBlockSelection(start, end, resume, this.justInserted);
  }

  // Undo restores a normal caret, never a destructive invisible selection.
  getBookmark() { return this.resume.getBookmark(); }
  toJSON() { return this.resume.toJSON(); }
}

export function wholeBlockSelection(state: EditorState, range: BlockRange, justInserted = false) {
  const run = selectedBlocks(state, range);
  if (!run) return null;
  const { doc, selection } = state;
  const reverse = run.nodes[0].attrs.id === range.headId && run.first !== run.last;
  const first = doc.resolve(run.from);
  const last = doc.resolve(run.to);
  const previous = selection instanceof WholeBlockSelection ? selection.resume : selection;
  const head = reverse ? first : last;
  const dir = reverse ? 1 : -1;
  const nearest = Selection.near(head, dir);
  // Opening a selected bookmark or pressing Escape there must not leave
  // a destructive NodeSelection over the card on return from the browser.
  const resume = previous instanceof TextSelection && previous.empty &&
      (previous.$from.index(0) === (reverse ? run.first : run.last) || !(nearest instanceof TextSelection))
    ? previous
    : nearest instanceof TextSelection ? nearest
    : Selection.findFrom(head, -dir, true) ?? Selection.findFrom(head, dir, true) ?? nearest;
  return new WholeBlockSelection(reverse ? last : first, reverse ? first : last, resume, justInserted);
}

/** A new card is selected for block commands, but continuing to type or paste
 * belongs on the following line. Manual selections still replace the range. */
export function resumeAfterBookmark(state: EditorState) {
  const s = state.selection;
  if (!(s instanceof WholeBlockSelection) || !s.justInserted || !(s.resume instanceof TextSelection) ||
      !s.resume.empty || s.resume.from !== s.to + 1 || s.$from.nodeAfter?.type.name !== "bookmark") return null;
  return state.tr.setSelection(s.resume).setStoredMarks([]);
}

/** Keyboard insertText and non-keyboard beforeinput should both replace the
 * selected rows with a paragraph, without joining it to either neighbour. */
export function replaceSelectedBlocks(state: EditorState, text: string) {
  const { selection, schema } = state;
  if (!(selection instanceof WholeBlockSelection) || !text || !schema.nodes.paragraph) return null;
  const next = resumeAfterBookmark(state);
  if (next) return closeHistory(next).insertText(text).scrollIntoView();
  const paragraph = schema.nodes.paragraph.create(null, schema.text(text));
  const tr = closeHistory(state.tr).replaceWith(selection.from, selection.to, paragraph);
  return tr.setSelection(TextSelection.create(tr.doc, selection.from + 1 + text.length))
    .setStoredMarks([]).scrollIntoView();
}

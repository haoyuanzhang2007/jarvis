import type { Node as PMNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { canSplit, liftTarget } from "@tiptap/pm/transform";

/** Resume typing after the block without overwriting the next paragraph.
 * Reuse an existing blank line, including its persistent block ID. */
export function continueAfterBlock(tr: Transaction, at: number) {
  const block = tr.doc.nodeAt(at);
  if (!block?.isBlock) return tr;
  const end = at + block.nodeSize;
  const $end = tr.doc.resolve(end);
  const { paragraph } = tr.doc.type.schema.nodes;
  const next = $end.nodeAfter;
  if (next?.type !== paragraph || next.content.size) {
    if (!paragraph || !$end.parent.canReplaceWith($end.index(), $end.index(), paragraph)) return tr;
    tr.insert(end, paragraph.create());
  }
  return tr.setSelection(TextSelection.create(tr.doc, end + 1)).setStoredMarks([]).scrollIntoView();
}

// A visually blank suffix can still contain spaces left by an input method.
// Never treat a hard break, mention or other inline object as disposable text.
export function blankRange(node: PMNode, from = 0, to = node.content.size) {
  if (from === to) return true;
  return node.content.cut(from, to).content.every(
    child => child.isText && /^[\t\p{Zs}\u200b\ufeff]*$/u.test(child.text!),
  );
}

// A Shift+Return (hardBreak) is a visual line boundary inside one block.
// Offsets count inline atoms too, unlike textContent.
export function lineBounds(row: PMNode, offset: number) {
  let start = 0, end = row.content.size;
  row.forEach((node, at) => {
    if (node.type.name !== "hardBreak") return;
    if (at < offset) start = at + 1;
    else end = Math.min(end, at);
  });
  return { start, end };
}

// WKWebView can replace an entire heading with a paragraph when it removes
// the marked pinyin (deleteCompositionText), before inserting the candidate.
// Restore the wrapper in the same transaction batch. Leave the IME's text,
// selection and subsequent insertFromComposition to ProseMirror.
export function preserveComposingHeading(
  transactions: readonly Transaction[],
  previous: EditorState,
  current: EditorState,
) {
  const { heading, paragraph } = current.schema.nodes;
  const { $from: before, $to } = previous.selection;
  if (before.parent.type !== heading || !before.sameParent($to) ||
      !transactions.some(tr => tr.docChanged && tr.getMeta("composition"))) return null;

  const { $from: after } = current.selection;
  if (after.parent.type !== paragraph || before.depth !== after.depth ||
      before.before() !== after.before() ||
      before.node(-1).childCount !== after.node(-1).childCount ||
      !heading.validContent(after.parent.content)) return null;

  const tr = current.tr.setNodeMarkup(after.before(), heading, before.parent.attrs, before.parent.marks);
  // WebKit leaves a placeholder BR in the temporary paragraph. Don't save
  // it as a soft line break, or remove a break that the user actually typed.
  if (after.parent.childCount === 1 && after.parent.firstChild?.type.name === "hardBreak" &&
      before.parent.content.content.every(node => node.isText)) {
    tr.delete(after.start(), after.end());
  }
  return tr;
}

/** Return exits a quote. Shift+Return stays a hard break. Do not discard or
 * reorder later children of imported multi-paragraph or nested quotes. */
export function finishQuote(state: EditorState, key: "Enter" | "Backspace" = "Enter") {
  const { selection, schema: { nodes: { blockquote, paragraph } } } = state;
  const { $from, $to } = selection;
  if (!(selection instanceof TextSelection) || !$from.sameParent($to) ||
      $from.depth < 2 || $from.parent.type !== paragraph || $from.node(-1).type !== blockquote) return null;
  const quote = $from.node(-1);
  const last = $from.index(-1) === quote.childCount - 1;
  if (!last || (key === "Backspace" && (!selection.empty || $from.parentOffset || quote.childCount > 1)))
    return null;

  const tr = state.tr.deleteSelection();
  const pos = tr.selection.$from;
  const parent = pos.node(-2);
  const index = pos.index(-2);
  const start = pos.before(-1);
  if (key === "Enter" && pos.parent.content.size) {
    if (!pos.parentOffset && quote.childCount === 1) {
      if (!parent.canReplaceWith(index, index, paragraph)) return null;
      // Map the cursor into the original quote, not into the new blank above it.
      return tr.insert(start, paragraph.create()).scrollIntoView();
    }
    if (pos.parentOffset === pos.parent.content.size) {
      if (!parent.canReplaceWith(index + 1, index + 1, paragraph)) return null;
      const end = pos.after(-1);
      tr.insert(end, paragraph.create());
      return tr.setSelection(TextSelection.create(tr.doc, end + 1)).setStoredMarks([]).scrollIntoView();
    }
    // A split followed by a lift maps inline comments and keeps marks on
    // the suffix. Rebuilding the entire quote would collapse those ranges.
    if (!canSplit(tr.doc, pos.pos)) return null;
    tr.split(pos.pos, 1, [{ type: paragraph }]);
    tr.setSelection(TextSelection.create(tr.doc, pos.pos + 2));
  }
  const range = tr.selection.$from.blockRange();
  if (!range || liftTarget(range) !== pos.depth - 2) return null;
  tr.lift(range, pos.depth - 2);
  if (quote.attrs.id && quote.childCount === 1 && tr.doc.nodeAt(start)?.type === paragraph)
    tr.setNodeAttribute(start, "id", quote.attrs.id);
  return tr.setStoredMarks([]).scrollIntoView();
}

/** Finish a heading in one undo step. The default split inherits the heading
 * whenever there is anything to the right of the caret, even a single space. */
export function finishHeading(state: EditorState) {
  const { $from, empty } = state.selection;
  const { heading, paragraph } = state.schema.nodes;
  const row = $from.parent;
  if (!empty || !paragraph || !heading) return null;

  if (row.type !== heading && row.type !== paragraph) return null;
  const { start, end } = lineBounds(row, $from.parentOffset);
  const atLineEnd = blankRange(row, $from.parentOffset, end);

  // An IME may commit the marker and title together, bypassing the space rule.
  // Keep compact ##标题, without interpreting #标签 or an inline # as a heading.
  const first = row.childAfter(start).node;
  const prefix = row.type === paragraph && $from.depth === 1 &&
    first?.isText && !first.marks.some(mark => mark.type.spec.code) && atLineEnd &&
    /^(?:#{1,3}[ \u3000]+(?=\S)|##(?=[\p{L}\p{N}]))/u.exec(first.text!)?.[0];
  if (row.type !== heading && !prefix) return null;
  const { tr } = state;
  if (blankRange(row)) {
    tr.delete($from.start(), $from.end());
    return tr.setNodeMarkup($from.before(), paragraph, { id: row.attrs.id })
      .setStoredMarks([]).scrollIntoView();
  }
  if (!$from.parentOffset) return null; // Return before the title inserts above it.
  if (row.type === heading && $from.parentOffset === row.content.size) {
    // Insert a sibling without replacing or splitting the committed heading.
    const after = $from.after();
    const index = $from.indexAfter(-1);
    if (!$from.node(-1).canReplaceWith(index, index, paragraph)) return null;
    tr.insert(after, paragraph.create());
    return tr.setSelection(TextSelection.create(tr.doc, after + 1))
      .setStoredMarks([]).scrollIntoView();
  }
  if (atLineEnd) {
    // Replace one line break with the block boundary, keeping the next line.
    tr.delete($from.pos, $from.start() + Math.min(end + 1, row.content.size));
  }
  if (prefix) {
    const level = prefix.trim().length;
    if (start) {
      const br = $from.start() + start - 1;
      tr.delete(br, br + 1 + prefix.length);
      tr.split(br, 1, [{ type: heading, attrs: { level } }]);
    } else {
      tr.delete($from.start(), $from.start() + prefix.length);
      tr.setNodeMarkup($from.before(), heading, { ...row.attrs, level });
    }
  }
  const pos = tr.selection.from;
  const types = [{ type: paragraph }];
  if (!canSplit(tr.doc, pos, 1, types)) return null;
  tr.split(pos, 1, types);
  return tr.setSelection(TextSelection.create(tr.doc, pos + 2))
    .setStoredMarks([]).scrollIntoView();
}

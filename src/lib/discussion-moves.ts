import {
  type DiscussionIndex,
  type DiscussionSpan,
  resolveSpans,
} from "./discussion-spans";

/** All offsets refer to the same *before* document. Edit descriptions are
 * produced by the matching code, never read directly from a chat prompt. */
export type PassageEdit = {
  root: number;
  from: number;
  find: string;
  text: string;
};

export function groupEdits(edits: PassageEdit[]) {
  const groups = new Map<number, PassageEdit[]>();
  for (const edit of edits) {
    const group = groups.get(edit.root);
    if (group) group.push(edit);
    else groups.set(edit.root, [edit]);
  }
  for (const group of groups.values()) group.sort((a, b) => a.from - b.from);
  return groups;
}

/** A model may return a sentence to replace just one word. Ignore matching
 * edges only when the proposed range crosses the actual selection.
 * An exact match on the whole quote should include a new prefix or suffix. */
function trimEdges(edit: PassageEdit) {
  let left = 0,
    right = 0;
  const size = Math.min(edit.find.length, edit.text.length);
  while (left < size && edit.find[left] === edit.text[left]) left++;
  while (
    right < size - left &&
    edit.find.at(-right - 1) === edit.text.at(-right - 1)
  )
    right++;
  if (/[\uDC00-\uDFFF]/.test(edit.find.charAt(left))) left--;
  if (/[\uDC00-\uDFFF]/.test(edit.find.charAt(edit.find.length - right)))
    right--;
  return {
    from: edit.from + left,
    find: edit.find.slice(left, edit.find.length - right),
    text: edit.text.slice(left, edit.text.length - right),
  };
}

function move(span: DiscussionSpan, text: string, edits: PassageEdit[]) {
  let delta = 0,
    cursor = 0;
  const parts: string[] = [];
  for (const item of edits) {
    if (item.from >= span.to) break;
    if (!text.startsWith(item.find, item.from)) return null;
    if (item.find === item.text) continue;
    const change =
      item.from < span.from || item.from + item.find.length > span.to
        ? trimEdges(item)
        : item;
    const end = change.from + change.find.length;
    if (end <= span.from) {
      delta += change.text.length - change.find.length;
      continue;
    }
    if (change.from >= span.to) continue;
    // No defensible boundary when the replacement absorbs only part of
    // this quote or the selected passage disappears into a larger rewrite.
    if (
      change.from < span.from ||
      end > span.to ||
      change.from - span.from < cursor
    )
      return null;
    parts.push(span.quote.slice(cursor, change.from - span.from), change.text);
    cursor = end - span.from;
  }
  const from = span.from + delta;
  const quote = parts.join("") + span.quote.slice(cursor);
  return { blockId: span.blockId, from, quote, to: from + quote.length };
}

/** undefined = no movement. [] = known lost range, even if a different
 * sentence in the same block still has the old wording. A complete result
 * must also pass the existing validation against the persisted document. */
export function translateSpans(
  spans: DiscussionSpan[],
  before: DiscussionIndex,
  after: DiscussionIndex,
  edits: ReturnType<typeof groupEdits>,
) {
  if (!spans.length) return;
  const translated: DiscussionSpan[] = [];
  let changed = false;
  for (const span of spans) {
    const block = before.get(span.blockId);
    if (!block || !block.text.startsWith(span.quote, span.from)) return;
    const matches = edits.get(block.index);
    if (!matches) {
      translated.push(span);
      continue;
    }
    const next = move(span, block.text, matches);
    if (!next) return [];
    if (next.from !== span.from || next.quote !== span.quote) changed = true;
    translated.push(next);
  }
  if (!changed) return;
  return resolveSpans(after, translated) ?? [];
}

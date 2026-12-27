import { parseCommentBody } from "./comment-body";

type Reference = { start: number; end: number; token: string };
export type CommentDraft = {
  value: string;
  references: Reference[];
};

/** The editor displays labels, but keeps each link's original id. Matching
 * the title again at send time would silently select a different namesake. */
export function displayComment(text: string): CommentDraft {
  if (!text.includes("@[")) return { value: text, references: [] };
  const references: Reference[] = [];
  let cursor = 0,
    value = "";
  parseCommentBody(text, (from, to, label) => {
    if (!label || /[\n\r]/.test(label)) return;
    value += text.slice(cursor, from);
    const start = value.length;
    value += "@" + label;
    references.push({ start, end: value.length, token: text.slice(from, to) });
    cursor = to;
  });
  return { value: value + text.slice(cursor), references };
}

/** Preserve references wholly outside the edit. Editing *through* a label
 * turns it into ordinary text, without exposing half a stored token. */
export function replaceInComment(
  { value, references }: CommentDraft,
  start: number,
  end: number,
  insert: string,
) {
  const visible = value.slice(0, start) + insert + value.slice(end);
  if (!references.length) return visible;
  const delta = insert.length - (end - start);
  let result = "",
    cursor = 0;
  for (const reference of references) {
    if (reference.start < end && reference.end > start) continue;
    const offset = reference.start >= end ? delta : 0;
    const a = reference.start + offset;
    // Keep in sync with parseCommentBody, including when the space that
    // separated two words was just removed.
    // Two adjacent stored references are separated by the first token's
    // closing parenthesis, even when the first visible label ends in a word.
    const prior = a === cursor ? undefined : visible[a - 1];
    if (prior && /[\p{L}\p{N}_]/u.test(prior) && !/\p{Script=Han}/u.test(prior))
      continue;
    result += visible.slice(cursor, a) + reference.token;
    cursor = reference.end + offset;
  }
  return result + visible.slice(cursor);
}

/** The browser owns native selection, dictation, IME and paste. Prefer
 * the unchanged suffix after its caret to disambiguate repeated titles. */
export function editCommentDraft(
  draft: CommentDraft,
  next: string,
  caret: number,
) {
  if (!draft.references.length) return next;
  const previous = draft.value;
  let right = 0,
    left = 0;
  while (
    right < next.length - caret &&
    right < previous.length &&
    previous.at(-1 - right) === next.at(-1 - right)
  )
    right++;
  while (
    left < previous.length - right &&
    left < next.length - right &&
    previous[left] === next[left]
  )
    left++;
  return replaceInComment(
    draft,
    left,
    previous.length - right,
    next.slice(left, next.length - right),
  );
}

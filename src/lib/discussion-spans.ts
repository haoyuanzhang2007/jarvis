import type { JSONContent } from "@tiptap/core";
import type { SelectionAnchor, SelectionPoint } from "./agent-selection";
import { contentHashOf } from "./page-snapshots";
import { type CommentAnchorRange } from "./comment-anchors";

export const MAX_DISCUSSION_BLOCKS = 48;
export const MAX_DISCUSSION_CHARS = 24000;
export type DiscussionSpan = CommentAnchorRange & { blockId: string };
type Root = {
  blockId: string | null;
  anchorFrom?: number | null;
  anchorTo?: number | null;
  quote: string | null;
  anchorRanges?: unknown;
  anchorMoves?: { spans: unknown }[];
};
type Item = { node: JSONContent; text: string; index: number; photoPath?: number[] };
export type DiscussionIndex = Map<string, Item>;
function textOf(node: JSONContent): string {
  return (
    node.text ??
    (Array.isArray(node.content) ? node.content.map(textOf).join("") : "")
  );
}
export function discussionIndex(content: unknown) {
  const map: DiscussionIndex = new Map();
  const nodes = (content as JSONContent | null)?.content;
  const duplicates = new Set<string>();
  function add(node: JSONContent, index: number, photoPath?: number[]) {
    const id = node?.attrs?.id;
    if (!id || typeof id !== "string") return;
    if (map.has(id)) duplicates.add(id);
    map.set(id, { node, index, text: textOf(node), ...(photoPath ? { photoPath } : {}) });
  }
  // Text offsets belong to the whole post. Each photo (including photos
  // in a quote) can additionally own a thread without any text selection.
  function photos(post: JSONContent, path: number[]) {
    if (!Array.isArray(post.content)) return;
    post.content.forEach((child, i) => {
      if (child?.type === "image") add(child, path[0], [...path, i]);
      if (child?.type === "xPost") photos(child, [...path, i]);
    });
  }
  if (Array.isArray(nodes))
    nodes.forEach((node, index) => {
      add(node, index);
      if (node?.type === "xPost") photos(node, [index]);
    });
  for (const duplicate of duplicates) map.delete(duplicate);
  return map;
}
function isSpan(value: unknown): value is DiscussionSpan {
  const p = value as DiscussionSpan;
  return (
    !!p &&
    typeof p.blockId === "string" &&
    !!p.blockId &&
    p.blockId.length <= 200 &&
    typeof p.quote === "string" &&
    p.quote.length <= MAX_DISCUSSION_CHARS &&
    p.quote.trim().length > 0 &&
    Number.isInteger(p.from) &&
    Number.isInteger(p.to) &&
    p.from >= 0 &&
    p.to > p.from &&
    p.quote.length === p.to - p.from
  );
}
export function originalSpans(root: Root): DiscussionSpan[] {
  if (
    Array.isArray(root.anchorRanges) &&
    root.anchorRanges.length &&
    root.anchorRanges.every(isSpan)
  )
    return root.anchorRanges;
  const span = {
    blockId: root.blockId,
    from: root.anchorFrom,
    to: root.anchorTo,
    quote: root.quote,
  };
  return isSpan(span) ? [span] : [];
}
/** Do not invent a position if a quote occurs twice. Matching by block
 * identity also keeps comments attached when the whole block moves. */
export function relocateQuote(text: string, span: DiscussionSpan) {
  if (text.slice(span.from, span.to) === span.quote) return span;
  const start = text.indexOf(span.quote);
  return start >= 0 && start === text.lastIndexOf(span.quote)
    ? { ...span, from: start, to: start + span.quote.length }
    : null;
}
export function resolveSpans(
  index: DiscussionIndex,
  input: unknown,
  relocate = false,
) {
  if (
    !Array.isArray(input) ||
    !input.length ||
    input.length > MAX_DISCUSSION_BLOCKS
  )
    return null;
  const output: DiscussionSpan[] = [];
  let previous = -1,
    size = 0;
  for (const raw of input) {
    if (!isSpan(raw)) return null;
    const item = index.get(raw.blockId);
    if (!item || item.index <= previous) return null;
    const span = relocate ? relocateQuote(item.text, raw) : raw;
    if (!span) return null;
    size += span.quote.length;
    if (
      size > MAX_DISCUSSION_CHARS ||
      item.text.slice(span.from, span.to) !== span.quote
    )
      return null;
    output.push({
      blockId: span.blockId,
      from: span.from,
      to: span.to,
      quote: span.quote,
    });
    previous = item.index;
  }
  return output;
}
/** A known replacement takes precedence over the original, even if the old
 * phrase happens to return at its old offset. Only Undo or an explicit
 * historical restore may select a previous projection. */
export function currentSpans(
  index: DiscussionIndex,
  root: Root,
  alternates: unknown[] = [],
) {
  const original = originalSpans(root);
  if (!original.length) return [];
  const latest = root.anchorMoves?.[0];
  const candidates = latest
    ? [storedSpans(latest.spans)]
    : [...alternates, original];
  for (const candidate of candidates) {
    const match = resolveSpans(index, candidate, true);
    if (match && match[0].blockId === original[0].blockId) return match;
  }
  return [];
}

/** Only anchored blocks need to match a version. Edits in another paragraph
 * and changes to markup do not alter plain-text offsets. The checksum is a
 * fast filter. Always validate the full quote and offsets before using them. */
function signature(index: DiscussionIndex, spans: DiscussionSpan[]) {
  return contentHashOf(
    spans.map(({ blockId }) => [blockId, index.get(blockId)?.text]),
  );
}

export function storedMove(
  before: DiscussionIndex,
  after: DiscussionIndex,
  prior: DiscussionSpan[],
  current: DiscussionSpan[],
) {
  return {
    prior,
    current,
    before: signature(before, prior),
    after: signature(after, prior),
  };
}

function storedSpans(raw: unknown) {
  // The first version stored the translated array by itself.
  return Array.isArray(raw)
    ? raw
    : (raw as { current?: unknown } | null)?.current;
}

/** Version restore is the only path that searches older moves. Normal page
 * loads only read the latest projection, regardless of the change history. */
export function restoredSpans(
  index: DiscussionIndex,
  blockId: string,
  moves: { spans: unknown; changeId: string | null }[],
) {
  for (const move of moves) {
    const raw = move.spans as ReturnType<typeof storedMove> | null;
    if (
      !raw ||
      !Array.isArray(raw.prior) ||
      !raw.prior.length ||
      raw.prior.length > MAX_DISCUSSION_BLOCKS ||
      !raw.prior.every(isSpan) ||
      raw.prior[0].blockId !== blockId
    )
      continue;
    const key = signature(index, raw.prior);
    const applied = raw.after === key;
    if (!applied && raw.before !== key) continue;
    const spans = applied ? raw.current : raw.prior;
    if (!Array.isArray(spans)) continue;
    if (spans.length && resolveSpans(index, spans)?.[0]?.blockId !== blockId)
      continue;
    return { spans, changeId: applied ? move.changeId : null };
  }
}

/** Plain-text offsets omit inline atoms. Translate each endpoint back to
 * its own ProseMirror text block. Never count marks as extra characters. */
function point(
  item: Item,
  offset: number,
  end: boolean,
): SelectionPoint | null {
  let total = 0;
  function visit(node: JSONContent, path: number[]): SelectionPoint | null {
    let size = 0;
    for (const [i, child] of (node.content ?? []).entries()) {
      if (child.type === "text" && child.text) {
        const n = child.text.length;
        if (
          offset >= total &&
          (end ? offset <= total + n : offset < total + n)
        ) {
          if (!["paragraph", "heading", "codeBlock"].includes(node.type ?? ""))
            return null;
          return { path, offset: size + offset - total };
        }
        total += n;
        size += n;
      } else if (child.content?.length) {
        const found = visit(child, [...path, i]);
        if (found) return found;
      } else size++;
    }
    return null;
  }
  return visit(item.node, [item.index]);
}

export function discussionSelection(
  pageId: string,
  content: unknown,
  index: DiscussionIndex,
  root: Root,
  spans: DiscussionSpan[],
): SelectionAnchor | null {
  const first = root.blockId ? index.get(root.blockId) : null;
  if (!first) return null;
  const hash = contentHashOf(content);
  if (!spans.length) {
    if (originalSpans(root).length) return null;
    return {
      pageId,
      hash,
      range: { kind: "blocks", first: first.index, last: first.index },
    };
  }
  let previous = first.index - 1;
  for (const [i, s] of spans.entries()) {
    const item = index.get(s.blockId);
    if (
      !item ||
      item.index !== previous + 1 ||
      item.text.slice(s.from, s.to) !== s.quote
    )
      return null;
    if (i > 0 && item.text.slice(0, s.from).trim()) return null;
    if (i < spans.length - 1 && item.text.slice(s.to).trim()) return null;
    previous = item.index;
  }
  const last = spans.at(-1)!;
  const from = point(first, spans[0].from, false);
  const to = point(index.get(last.blockId)!, last.to, true);
  if (!from || !to) return null;
  return { pageId, hash, range: { kind: "text", from, to } };
}

/** Carry an exact, single-block selection through an agent replacement.
 * Preserve the original anchor separately so undo restores the highlight. */
export function replacedSpan(
  span: DiscussionSpan,
  before: DiscussionIndex,
  after: DiscussionIndex,
) {
  const a = before.get(span.blockId)?.text,
    b = after.get(span.blockId)?.text;
  if (
    a == null ||
    b == null ||
    a === b ||
    a.slice(span.from, span.to) !== span.quote
  )
    return null;
  const left = a.slice(0, span.from),
    right = a.slice(span.to);
  if (!b.startsWith(left) || !b.endsWith(right)) return null;
  const candidate = {
    ...span,
    quote: b.slice(left.length, b.length - right.length),
    to: b.length - right.length,
  };
  return isSpan(candidate) ? candidate : null;
}

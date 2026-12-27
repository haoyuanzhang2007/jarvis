export type InlineMode = "default" | "minimal";
type InlineThread = {
  id: string;
  blockId: string | null;
  resolved: boolean;
  replies: unknown[];
  body?: string;
};
/** The server only stores a blank root on a quote with a reaction.
 * Written comments keep their badge even if they also have reactions. */
export function reactionOnly(thread: { body?: string; blockId?: string | null; replies: readonly unknown[] }) {
  return thread.body === "" && !!thread.blockId && thread.replies.length === 0;
}
export const FOCUS_DISCUSSIONS = "latent:focus-discussions";
export const DISCUSSION_EVENT = "latent:open-discussions";
export const preferenceKey = (pageId: string) => "latent:comments:" + pageId;
export function openDiscussions(pageId: string, threadId?: string) {
  window.dispatchEvent(
    new CustomEvent(DISCUSSION_EVENT, { detail: { pageId, threadId } }),
  );
}
export function commentDisplay(value: unknown): InlineMode {
  return value === "minimal" ? "minimal" : "default";
}
export function blockThreads<T extends InlineThread>(
  comments: readonly T[],
  includeReactions = false,
) {
  const blocks = new Map<string, { records: T[]; size: number }>();
  for (const comment of comments) {
    if (!comment.blockId || comment.resolved || (!includeReactions && reactionOnly(comment))) continue;
    const group = blocks.get(comment.blockId) ?? { records: [], size: 0 };
    group.records.push(comment);
    group.size += 1 + comment.replies.length;
    blocks.set(comment.blockId, group);
  }
  return blocks;
}

type NoteBox = { id: string; top: number; height: number; order?: number };

/** Positions are relative to the document, so scrolling the page never moves
 * one thread relative to the next. Preserve the active passage when nearby
 * notes compete for space. Keep DOM / keyboard order in reading order. */
export function fitThreadCards(
  rows: readonly NoteBox[],
  active?: string,
  gap = 6,
  minimum = 0,
  viewport?: { bottom: number; height: number },
) {
  const notes = rows
    .map((r) => ({
      id: r.id,
      height: Math.max(1, Math.ceil(r.height)),
      anchor: Math.max(minimum, Math.round(r.top)),
      order: r.order ?? 0,
      top: 0,
      limit: undefined as number | undefined,
    }))
    .sort((a, b) => a.anchor - b.anchor || a.order - b.order);
  const pivot = notes.findIndex((n) => n.id === active);
  if (pivot >= 0 && viewport) {
    const firstFree = notes
      .slice(0, pivot)
      .reduce((y, row) => y + row.height + gap, minimum);
    const card = notes[pivot];
    // Compute bounds after sorting by the original text coordinates. Making
    // a card taller should never move it ahead of its older neighbours.
    const room = Math.max(1, Math.floor(viewport.bottom - firstFree));
    const limit = Math.min(viewport.height, Math.max(228, room));
    card.limit = limit;
    card.height = Math.min(card.height, limit);
    card.anchor = Math.max(
      minimum,
      Math.min(card.anchor, Math.floor(viewport.bottom - card.height)),
    );
  }
  let edge = minimum;
  for (let i = 0; i < notes.length; i++) {
    const row = notes[i];
    row.top = Math.max(edge, row.anchor);
    edge = row.top + row.height + gap;
  }
  if (pivot > 0 && notes[pivot].top > notes[pivot].anchor) {
    // Move only the notes that would obscure this thread. Never push the
    // first one above the beginning of the document.
    let limit = notes[pivot].anchor;
    for (let i = pivot - 1; i >= 0; i--) {
      const row = notes[i];
      limit -= row.height + gap;
      if (row.top <= limit) break;
      row.top = limit;
    }
    edge = minimum;
    for (let i = 0; i < notes.length; i++) {
      const row = notes[i];
      row.top = Math.max(edge, i < pivot ? row.top : row.anchor);
      edge = row.top + row.height + gap;
    }
  }
  return notes;
}

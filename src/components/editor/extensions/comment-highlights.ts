/**
 * Inline-comment decorations.
 *
 * The persisted anchor is the source of truth; decorations are a projection of
 * it over the live document. They never touch `doc` and never mark text whose
 * quote no longer matches the current slice - a stale range is simply not
 * painted (the panel keeps the quote and its "Text changed" badge).
 */
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { forEachAddressableBlock } from "./block-ids";
import { rangeFromAnchor } from "@/components/editor/comment-anchor";

export type CommentHighlightAnchor = {
  readonly commentId: string;
  readonly relocate?: boolean;
  readonly photo?: boolean;
  readonly blockId: string;
  readonly from?: number | null;
  readonly to?: number | null;
  readonly quote?: string | null;
};

type ActiveHighlights = string | readonly string[] | null;

type CommentHighlightState = {
  readonly anchors: readonly CommentHighlightAnchor[];
  readonly activeId: ActiveHighlights;
  readonly draft: readonly CommentHighlightAnchor[];
  readonly decorations: DecorationSet;
};

type CommentHighlightMeta =
  | { type: "setAnchors"; anchors: readonly CommentHighlightAnchor[] }
  | { type: "draft"; anchors: readonly CommentHighlightAnchor[] }
  | { type: "setActive"; id: ActiveHighlights };

export const commentHighlightPluginKey = new PluginKey<CommentHighlightState>(
  "commentHighlights",
);

/** Build the decoration set for `anchors`; stale anchors are skipped. */
export function commentHighlightDecorations(
  doc: PMNode,
  anchors: readonly CommentHighlightAnchor[],
  activeId: ActiveHighlights = null,
): DecorationSet {
  const decorations: Decoration[] = [];
  // ProseMirror merges attributes on overlapping inline decorations. Partition
  // at the endpoints so the intersection can reopen *all* matching threads.
  const edges: { at: number; id: string; delta: number }[] = [];
  const activeIds = activeId && typeof activeId !== "string" ? new Set(activeId) : null;
  let photo: string | undefined;
  for (const anchor of anchors) {
    if (anchor.photo) {
      if (activeIds?.has(anchor.commentId) || activeId === anchor.commentId)
        photo = anchor.blockId;
      continue;
    }
    const span = rangeFromAnchor(doc, anchor);
    if (!span || span.to <= span.from) continue;
    edges.push(
      { at: span.from, id: anchor.commentId, delta: 1 },
      { at: span.to, id: anchor.commentId, delta: -1 },
    );
  }
  // A thread on a photo has no text range. Highlight just that photo on
  // hover/open, without changing its contents or intercepting media clicks.
  if (photo) forEachAddressableBlock(doc, (node, pos, parentId) => {
    if (parentId && node.type.name === "image" && node.attrs.id === photo)
      decorations.push(Decoration.node(pos, pos + node.nodeSize, {
        "data-photo-highlight": "true",
      }));
  });
  const covering = new Map<string, number>();
  let start = 0;
  for (const { at, id, delta } of edges.sort((a, b) => a.at - b.at)) {
    if (at > start && covering.size) {
      const ids = Array.from(covering.keys());
      const active = activeIds
        ? ids.find(id => activeIds.has(id))
        : typeof activeId === "string" && covering.has(activeId) ? activeId : undefined;
      decorations.push(
        Decoration.inline(start, at, {
          class: active
            ? "latent-comment-highlight latent-comment-highlight-active"
            : "latent-comment-highlight",
          "data-comment-id": active ?? ids[0],
          "data-comment-active": active ? "true" : "false",
          ...(ids.length > 1 ? { "data-comment-ids": ids.join(" ") } : {}),
          ...(covering.has("draft") ? { "data-comment-draft": "true" } : {}),
        }),
      );
    }
    const n = (covering.get(id) ?? 0) + delta;
    if (n > 0) covering.set(id, n);
    else covering.delete(id);
    start = at;
  }
  return DecorationSet.create(doc, decorations);
}

export type CommentHighlightsOptions = {
  anchors: readonly CommentHighlightAnchor[];
};

export const CommentHighlights = Extension.create<CommentHighlightsOptions>({
  name: "commentHighlights",

  addOptions() {
    return { anchors: [] };
  },

  addProseMirrorPlugins() {
    const initialAnchors = this.options.anchors;
    return [
      new Plugin<CommentHighlightState>({
        key: commentHighlightPluginKey,
        state: {
          init: (_config, state) => ({
            anchors: initialAnchors,
            activeId: null,
            draft: [],
            decorations: commentHighlightDecorations(
              state.doc,
              initialAnchors,
              null,
            ),
          }),
          apply(transaction, value, _oldState, newState) {
            const meta = transaction.getMeta(commentHighlightPluginKey) as
              CommentHighlightMeta | undefined;
            if (meta === undefined && !transaction.docChanged) return value;
            const anchors =
              meta?.type === "setAnchors" ? meta.anchors : value.anchors;
            const activeId =
              meta?.type === "setActive" ? meta.id : value.activeId;
            const draft = meta?.type === "draft" ? meta.anchors : value.draft;
            return {
              anchors,
              draft,
              activeId,
              decorations: commentHighlightDecorations(
                newState.doc,
                draft.length ? [...anchors, ...draft] : anchors,
                draft.length ? "draft" : activeId,
              ),
            };
          },
        },
        props: {
          decorations(state) {
            return (
              commentHighlightPluginKey.getState(state)?.decorations ?? null
            );
          },
        },
      }),
    ];
  },
});

/** Replace the anchor list (after a refresh/reload) without a document write. */
export function setCommentHighlightAnchors(
  view: EditorView,
  anchors: readonly CommentHighlightAnchor[],
): void {
  const current = commentHighlightPluginKey.getState(view.state)?.anchors;
  if (current === anchors || (current?.length === 0 && anchors.length === 0)) return;
  view.dispatch(
    view.state.tr.setMeta(commentHighlightPluginKey, {
      type: "setAnchors",
      anchors,
    } satisfies CommentHighlightMeta),
  );
}

/** A quote activates one passage. A counter can open several at once. */
export function setActiveCommentHighlight(
  view: EditorView,
  id: ActiveHighlights,
): void {
  if (
    view.isDestroyed ||
    commentHighlightPluginKey.getState(view.state)?.activeId === id
  )
    return;
  view.dispatch(
    view.state.tr.setMeta(commentHighlightPluginKey, {
      type: "setActive",
      id,
    } satisfies CommentHighlightMeta),
  );
}

/** A selection keeps its highlight while focus moves into a floating composer. */
export function setDraftCommentHighlight(
  view: EditorView,
  spans: readonly import("@/lib/discussion-spans").DiscussionSpan[],
) {
  if (view.isDestroyed || !commentHighlightPluginKey.getState(view.state))
    return;
  view.dispatch(
    view.state.tr.setMeta(commentHighlightPluginKey, {
      type: "draft",
      anchors: spans.map((span) => ({ ...span, commentId: "draft" })),
    } satisfies CommentHighlightMeta),
  );
}

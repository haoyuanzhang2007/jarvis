import type { EditorView } from "@tiptap/pm/view";
import { prepareBlockAnchors } from "./extensions/block-ids";
import { liveTextSelection } from "./live-selection";
import { COMMENT_EVENT, type CommentRequest } from "@/lib/editor-events";
import { selectionSpans } from "./block-comment";
export { blockComment, selectionSpans } from "./block-comment";

export function commentSelection(view: EditorView, pageId?: string, reaction = false) {
  const selection = liveTextSelection(view);
  const tr = view.state.tr.setMeta("latent-format-selection", "hide");
  if (!tr.selection.eq(selection)) tr.setSelection(selection);
  if (view.editable) prepareBlockAnchors(tr);
  view.dispatch(tr);

  // Read the committed document for both the ranges and the bounds check.
  const state = view.state;
  const { from, to, $from, empty } = state.selection;
  const photo = $from.parent.type.name === "xPost" && $from.node(1).type.name === "xPost"
    ? state.doc.nodeAt(from) : null;
  const id = photo?.type.name === "image" && to === from + photo.nodeSize
    ? photo.attrs.id
    : $from.depth > 0 ? $from.node(1).attrs.id : state.doc.nodeAt(from)?.attrs.id;
  const { spans, oversized } = selectionSpans(
    state.doc,
    from,
    to,
    empty ? id : undefined,
  );
  const detail: CommentRequest = {
    pageId,
    ...(reaction ? { reaction } : {}),
    ...spans[0],
    blockId: spans[0]?.blockId ?? id ?? undefined,
    spans: empty && oversized ? [] : spans,
    oversized: !empty && oversized,
    bounds: () => {
      if (view.isDestroyed || view.state.doc !== state.doc) return null;
      try {
        const first = view.coordsAtPos(from),
          last = view.coordsAtPos(to);
        return {
          left: first.left,
          right: last.right,
          top: first.top,
          bottom: last.bottom,
        };
      } catch {
        return null;
      }
    },
  };
  window.dispatchEvent(new CustomEvent(COMMENT_EVENT, { detail }));
}

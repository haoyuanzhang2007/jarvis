// Block and margin actions only need the document. Keep the live selection
// implementation and ProseMirror runtime off the database loading path.
import type { Node as PMNode } from "@tiptap/pm/model";
import type { CommentRequest } from "@/lib/editor-events";
import { normalizeAnchorSelection } from "@/lib/comment-anchors";
import {
  MAX_DISCUSSION_BLOCKS,
  MAX_DISCUSSION_CHARS,
  type DiscussionSpan,
} from "@/lib/discussion-spans";

export function selectionSpans(
  doc: PMNode,
  from: number,
  to: number,
  wholeBlockId?: string,
) {
  const spans: DiscussionSpan[] = [];
  let length = 0,
    oversized = false;
  doc.forEach((node, pos) => {
    const blockId = node.attrs.id;
    if (!blockId || oversized || node.isLeaf) return;
    const start = pos + 1,
      end = pos + node.nodeSize - 1;
    if (wholeBlockId ? wholeBlockId !== blockId : from >= end || to <= start)
      return;
    const a = wholeBlockId
      ? 0
      : doc.textBetween(start, Math.max(start, from), "", "").length;
    const b = wholeBlockId
      ? node.textContent.length
      : doc.textBetween(start, Math.min(end, to), "", "").length;
    const range = normalizeAnchorSelection(
      node.textContent,
      a,
      b,
      MAX_DISCUSSION_CHARS + 1,
    );
    if (!range) return;
    length += range.quote.length;
    if (
      length > MAX_DISCUSSION_CHARS ||
      spans.length >= MAX_DISCUSSION_BLOCKS
    ) {
      oversized = true;
      return;
    }
    spans.push({ blockId, ...range });
  });
  return { spans, oversized };
}
export function blockComment(
  doc: PMNode,
  blockId: string,
  pageId?: string,
): CommentRequest {
  const { spans, oversized } = selectionSpans(doc, 0, 0, blockId);
  // A block larger than the text limit can be addressed by id on its own.
  return oversized
    ? { blockId, pageId }
    : { ...spans[0], blockId, pageId, spans };
}

import type { CommentRequest } from "@/lib/editor-events";
import { anchorPreview } from "@/lib/comment-anchors";

/** Both comments and reactions carry all ranges. Only the legacy primary
 * quote is limited to the length of a preview. */
export function commentRange(anchor?: CommentRequest) {
  const first = anchor?.spans?.[0] ?? anchor;
  const quote = first?.quote ? anchorPreview(first.quote) : undefined;
  return {
    blockId: first?.blockId ?? anchor?.blockId ?? undefined,
    quote,
    propertyId: anchor?.propertyId,
    from: first?.from,
    to: first?.from != null && quote ? first.from + quote.length : first?.to,
    ...(anchor?.spans?.length ? { spans: anchor.spans } : {}),
  };
}

import { createElement, type ReactNode } from "react";
import type { JSONContent } from "@tiptap/core";
import { commentTextRange } from "./comment-anchor";
import type { CommentHighlightAnchor } from "./extensions/comment-highlights";

type Range = { from: number; to: number };

// These spans only reproduce the paint and word boundaries of the editable
// version. IDs, event handlers and draft selections stay in ProseMirror.
function highlight(text: string, offset: number, ranges: readonly Range[]) {
  if (!ranges.length) return text;
  const pieces: ReactNode[] = [];
  let cursor = 0;
  for (const range of ranges) {
    const start = Math.max(cursor, range.from - offset);
    const end = Math.min(text.length, range.to - offset);
    if (end <= start) continue;
    if (start > cursor) pieces.push(text.slice(cursor, start));
    pieces.push(<span className="latent-comment-highlight" key={start}>{text.slice(start, end)}</span>);
    cursor = end;
  }
  if (cursor === 0) return text;
  if (cursor < text.length) pieces.push(text.slice(cursor));
  return pieces;
}

function leadText(node: JSONContent, index: number, offset: number, ranges: readonly Range[]) {
  if (node?.type === "hardBreak") return <br key={index} />;
  if (node?.type !== "text" || typeof node.text !== "string") return null;
  const marks = node.marks ?? [];
  if (!Array.isArray(marks) || marks.length > 4) return null;
  let child: ReactNode = highlight(node.text, offset, ranges);
  for (const mark of marks) {
    switch (mark?.type) {
      case "bold": child = <strong key={index}>{child}</strong>; break;
      case "italic": child = <em key={index}>{child}</em>; break;
      case "strike": child = <s key={index}>{child}</s>; break;
      case "underline": child = <u key={index}>{child}</u>; break;
      default: return null;
    }
  }
  return child;
}

/**
 * Several screens of readable text for the period between HTML delivery and Tiptap
 * mounting. Use the existing page payload, with no second body request.
 * Leave complex blocks and all links to the editor. A following section
 * might be folded in local storage, which the server cannot read.
 */
export function DocumentLead({ content, anchors = [] }: {
  content: unknown;
  anchors?: readonly CommentHighlightAnchor[];
}) {
  const doc = content as JSONContent | null;
  const blocks: ReactNode[] = [];
  // Reserve a few screens for scrolling before hydration. Bound all three
  // dimensions so a single huge paragraph or deeply marked run cannot
  // duplicate the entire document in the HTML.
  let chars = 0;
  let pieces = 0;
  if (doc?.type === "doc" && Array.isArray(doc.content)) {
    // Duplicate block ids are ambiguous, as in the editor. Bound the
    // preview work even if a page has thousands of highlights or blocks.
    const unique = new Map<string, boolean>();
    if (anchors.length && anchors.length <= 128 && doc.content.length <= 5000) {
      for (const block of doc.content) {
        const id = block?.attrs?.id;
        if (typeof id === "string" && id.trim()) unique.set(id, !unique.has(id));
      }
    }
    for (const block of doc.content) {
      if (blocks.length >= 96 || block?.attrs?.blockColor) break;
      const heading = block?.type === "heading";
      if (!heading && block?.type !== "paragraph") break;
      const level = block.attrs?.level ?? 1;
      if (heading && (block.attrs?.toggleHeading || !Number.isInteger(level) || level < 1 || level > 4)) break;
      const inlines = block.content ?? [];
      if (!Array.isArray(inlines) || pieces + inlines.length > 512) break;
      pieces += inlines.length;
      for (const child of inlines) chars += child?.text?.length ?? 0;
      if (chars > 20_000) break;
      const id = block.attrs?.id;
      const ranges: Range[] = [];
      if (unique.get(id)) {
        const text = inlines.map(node => typeof node?.text === "string" ? node.text : "").join("");
        for (const anchor of anchors) {
          if (anchor.blockId !== id) continue;
          const range = commentTextRange(text, anchor);
          if (range) ranges.push(range);
        }
        ranges.sort((a, b) => a.from - b.from);
      }
      let offset = 0;
      const children = inlines.map((node, index) => {
        const part = leadText(node, index, offset, ranges);
        offset += node?.text?.length ?? 0;
        return part;
      });
      if (children.includes(null)) break;
      const tag = heading ? "h" + level : "p";
      blocks.push(createElement(tag, { key: blocks.length }, children.length ? children : <br />));
      if (heading) break;
    }
  }
  if (!blocks.length) return <div className="h-40 animate-pulse rounded-card bg-surface" />;
  return (
    <div className="latent-editor latent-page-canvas" aria-hidden="true" inert>
      <div className="document-lead" translate="no">{blocks}</div>
    </div>
  );
}

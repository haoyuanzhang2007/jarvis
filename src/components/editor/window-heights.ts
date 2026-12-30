import type { Node as PMNode } from "@tiptap/pm/model";
import type { BlockPage } from "./block-pages";
import type { DocumentParts } from "./document-parts";

// Match the database hint (one code point plus its UTF-8 byte count).
// This distinguishes wide CJK lines without sending their text. Learn actual
// line wrapping and equation metrics at the current zoom and column width.
export function predictHeights(
  pages: BlockPage[],
  parts: DocumentParts,
  average: number,
) {
  const encoder = new TextEncoder();
  const sample = (node: PMNode) => {
    const stored = parts.ref(node);
    if (stored) return stored;
    const text = node.textContent;
    return {
      math: node.content.content.some((n) => n.type.name === "inlineMath"),
      width: 1 + Array.from(text).length + encoder.encode(text).length,
    };
  };
  const plain = new Map<number, number>(),
    math = new Map<number, number>();
  for (const page of pages) {
    if (!page.live || !page.first) continue;
    let el: Element | null = page.first;
    for (const row of page.rows) {
      if (!el || el.tagName !== "P") break;
      const height = el.getBoundingClientRect().height;
      if (height > 0) {
        const hint = sample(row.node);
        (hint.math ? math : plain).set(hint.width, height + 2);
      }
      el = el.nextElementSibling;
    }
  }
  const cache = new Map<number, number>();
  function estimate(node: PMNode) {
    const { math: equation, width } = sample(node);
    const key = equation ? -width : width;
    const hit = cache.get(key);
    if (hit) return hit;
    let best = average,
      delta = Math.max(18, width * 0.12);
    for (const [size, height] of equation ? math : plain) {
      const diff = Math.abs(size - width);
      if (diff < delta) {
        best = height;
        delta = diff;
      }
    }
    cache.set(key, best);
    return best;
  }
  for (const page of pages)
    if (!page.live && !page.measured)
      page.height = page.rows.reduce(
        (sum, { node }) => sum + estimate(node),
        -2,
      );
}

import type { JSONContent } from "@tiptap/core";
import { canonicalJson } from "./page-snapshots";

function textEdit(before: JSONContent, after: JSONContent) {
  const { content: a, ...left } = before;
  const { content: b, ...right } = after;
  const plain = (node: JSONContent) => node.type === "text" || node.type === "hardBreak";
  return (before.type === "paragraph" || before.type === "heading") &&
    canonicalJson(left) === canonicalJson(right) &&
    (!a || a.every(plain)) && (!b || b.every(plain));
}

/**
 * Only combine disjoint text runs under existing, unique block IDs. A changed
 * atom, heading level, wrapper, order or ID is a manual comparison. Never
 * infer identity from a position, label, abbreviated hash or rendered text.
 */
export function reconcileParagraphs(base: JSONContent, local: JSONContent, remote: JSONContent) {
  const rows = base.content;
  if (!rows?.length || ![base, local, remote].every(doc =>
    doc.type === "doc" && Array.isArray(doc.content) && doc.content.length === rows.length &&
    Object.keys(doc).every(key => key === "type" || key === "content")
  )) return null;
  const seen = new Set<string>();
  const content: JSONContent[] = [];
  let mine = false, theirs = false;
  for (const [i, original] of rows.entries()) {
    const id = original?.attrs?.id;
    const left = local.content![i], right = remote.content![i];
    if (typeof id !== "string" || !id.trim() || seen.has(id) ||
        left?.attrs?.id !== id || right?.attrs?.id !== id) return null;
    seen.add(id);
    const was = canonicalJson(original);
    const changedHere = canonicalJson(left) !== was;
    const changedThere = canonicalJson(right) !== was;
    if (changedHere && changedThere) return null;
    if ((changedHere || changedThere) && !textEdit(original, changedHere ? left : right)) return null;
    mine ||= changedHere;
    theirs ||= changedThere;
    content.push(changedHere ? left : right);
  }
  return mine && theirs ? { type: "doc", content } : null;
}

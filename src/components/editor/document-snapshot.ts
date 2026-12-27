import type { Node as PMNode } from "@tiptap/pm/model";
import type { DraftSnapshot } from "@/lib/draft-store";

/**
 * ProseMirror shares immutable nodes between document versions. Key by node
 * identity, never by a user-visible id (a changed block keeps the same id).
 * Rebuild the arrays in the live order so moves, undo, copies and deletions
 * remain byte-for-byte equivalent to JSON.stringify(editor.getJSON()).
 *
 * Do not keep a full snapshot per doc in this cache. Undo history can keep
 * many previous nodes alive. A small page uses the faster native serializer.
 */
const blocks = new WeakMap<PMNode, { json: string; escaped: string }>();
const suffix = "]}";

export function documentSnapshot(doc: PMNode): DraftSnapshot {
  if (doc.childCount < 64 || doc.type.name !== "doc" || doc.marks.length) {
    return { payload: JSON.stringify(doc.toJSON()) };
  }
  // The editor's global BlockIds extension also adds id:null to the document.
  // ProseMirror serializes attrs between type and content, even for a null id.
  const attrs = Object.keys(doc.attrs).length ? doc.attrs : undefined;
  const prefix = JSON.stringify({ type: "doc", attrs, content: [] }).slice(
    0,
    -2,
  );
  const escapedPrefix = JSON.stringify(prefix).slice(1, -1);
  const content: string[] = [],
    draft: string[] = [];
  doc.forEach((node) => {
    let stored = blocks.get(node);
    if (!stored) {
      const json = JSON.stringify(node.toJSON());
      stored = { json, escaped: JSON.stringify(json).slice(1, -1) };
      blocks.set(node, stored);
    }
    content.push(stored.json);
    draft.push(stored.escaped);
  });
  return {
    payload: prefix + content.join(",") + suffix,
    quoted: '"' + escapedPrefix + draft.join(",") + suffix + '"',
  };
}

/** StarterKit appends a paragraph on the first transaction after a terminal
 * list, heading or atom. Seed that caret position before the first focus or
 * comment decoration, otherwise simply reading a document becomes a save.
 * The persisted baseline stays exactly as returned by the server. */
export function editingDocument(input: unknown) {
  const doc = (input as {
    type?: string;
    content?: { type?: string }[];
  } | null) ?? {
    type: "doc",
    content: [{ type: "paragraph" }],
  };
  if (
    doc.type !== "doc" ||
    !Array.isArray(doc.content) ||
    !doc.content.length ||
    doc.content.at(-1)?.type === "paragraph"
  )
    return doc;
  return { ...doc, content: [...doc.content, { type: "paragraph" }] };
}

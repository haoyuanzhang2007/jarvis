import type { JSONContent } from "@tiptap/core";
import type { EditorState } from "@tiptap/pm/state";
import { canonicalJson } from "@/lib/page-snapshots";
import { pageSaveSnapshot } from "@/lib/page-save";
import { reconcileParagraphs } from "@/lib/reconcile-paragraphs";
import { reconcileVisualInputs } from "@/lib/visuals/reconcile";
import { externalEdit } from "./extensions/agent-edits";

/** Plan without touching the live editor. Refuse unknown nodes, invalid
 * structures, truncated documents or an edit whose storage round trip is lossy. */
export function conflictEdit(state: EditorState, original: string, payload: string, latest: unknown) {
  try {
    const base = JSON.parse(original);
    const local = JSON.parse(payload);
    const remote = latest as JSONContent;
    const paragraphs = reconcileParagraphs(base, local, remote);
    if (!paragraphs && !original.includes('"interactiveVisual"')) return null;
    const merged = paragraphs ?? reconcileVisualInputs(
      { type: "doc", content: state.schema.nodeFromJSON(base).toJSON().content }, local, remote,
    );
    if (!merged) return null;
    const next = state.schema.nodeFromJSON(merged);
    next.check();
    if (paragraphs) {
      const before = pageSaveSnapshot(JSON.stringify(state.doc.toJSON()));
      const after = pageSaveSnapshot(JSON.stringify(next.toJSON()));
      if (!before.ok || !after.ok || canonicalJson(JSON.parse(before.payload)) !== canonicalJson(local) ||
          canonicalJson(JSON.parse(after.payload)) !== canonicalJson(merged)) return null;
      // Map history through each remote block separately. One replacement
      // spanning two changes would erase undo for the user's block in between.
      const tr = state.tr;
      state.doc.forEach((node, offset, i) => {
        const replacement = next.child(i);
        if (node.eq(replacement)) return;
        const pos = tr.mapping.map(offset);
        tr.replaceWith(pos, pos + node.nodeSize, replacement);
      });
      if (!tr.doc.eq(next)) return null;
      return tr.setMeta("preventUpdate", true).setMeta("addToHistory", false);
    }
    return externalEdit(state, next, false);
  } catch {
    return null;
  }
}

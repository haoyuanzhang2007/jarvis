import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export const agentEditsKey = new PluginKey<DecorationSet>("agentEdits");

/** Replace just the changed range. History and a live caret on either side
 * map through the transaction normally, without recording the agent as typing. */
export function externalEdit(state: EditorState, next: PMNode, highlight = true) {
  const before = state.doc;
  const start = before.content.findDiffStart(next.content);
  const end = before.content.findDiffEnd(next.content);
  if (start === null || !end) return null;
  const overlap = Math.max(0, start - Math.min(end.a, end.b));
  let tr = state.tr;
  try {
    tr.replace(start, end.a + overlap, next.slice(start, end.b + overlap));
  } catch {
    // A structural edit can split incompatible wrapping nodes.
    tr = state.tr;
  }
  if (!tr.doc.eq(next)) tr = state.tr.replaceWith(0, before.content.size, next.content);
  tr.setMeta("addToHistory", false).setMeta("preventUpdate", true);
  if (highlight) tr.setMeta(agentEditsKey, true);
  return tr;
}

export function changedBlocks(previous: PMNode, next: PMNode) {
  const known = new Map<string, PMNode>();
  previous.forEach(node => { if (node.attrs.id) known.set(node.attrs.id, node); });
  const changes: Decoration[] = [];
  next.forEach((node, from, index) => {
    const old = known.get(node.attrs.id) ?? previous.maybeChild(index);
    if (old?.eq(node)) return;
    // Older documents can acquire ids on their first write.
    if (old && (!old.attrs.id || !node.attrs.id) && old.type === node.type && old.content.eq(node.content) &&
        old.hasMarkup(node.type, { ...node.attrs, id: old.attrs.id }, node.marks)) return;
    changes.push(Decoration.node(from, from + node.nodeSize, { class: "agent-edited" }));
  });
  return DecorationSet.create(next, changes);
}

export const AgentEdits = Extension.create({
  name: "agentEdits",
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: agentEditsKey,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, previous) {
          if (tr.getMeta(agentEditsKey) === true) return changedBlocks(tr.before, tr.doc);
          if (tr.docChanged || tr.getMeta(agentEditsKey) === false) return DecorationSet.empty;
          return previous;
        },
      },
      props: { decorations: state => agentEditsKey.getState(state) },
      view() {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        return {
          update(view, prev) {
            const active = agentEditsKey.getState(view.state);
            if (active === agentEditsKey.getState(prev)) return;
            clearTimeout(timeout);
            if (active && active !== DecorationSet.empty) {
              timeout = setTimeout(() => {
                if (!view.isDestroyed && active === agentEditsKey.getState(view.state)) {
                  view.dispatch(view.state.tr.setMeta(agentEditsKey, false).setMeta("addToHistory", false));
                }
              }, 1100);
            }
          },
          destroy() { clearTimeout(timeout); },
        };
      },
    })];
  },
});


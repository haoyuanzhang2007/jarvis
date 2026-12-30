import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";

type Marker = { from: number; to: number };
const dismissed = new PluginKey<Marker | null>("dismissed-inline-trigger");

/** Escape makes this marker literal. Keep that decision while editing the
 * query. Replacing the marker itself, even at the same offset, resets it. */
export function dismissedTriggerPlugin() {
  return new Plugin<Marker | null>({
    key: dismissed,
    state: {
      init: () => null,
      apply(tr, current) {
        const marker = tr.getMeta(dismissed) as Marker | undefined;
        if (marker) return marker;
        if (!current || !tr.docChanged) return current;
        const from = tr.mapping.mapResult(current.from, 1);
        const to = tr.mapping.mapResult(current.to, -1);
        if (from.deleted || to.deleted || to.pos - from.pos !== current.to - current.from) return null;
        return from.pos === current.from ? current : { from: from.pos, to: to.pos };
      },
    },
  });
}

export function dismissTrigger(view: Pick<EditorView, "state" | "dispatch">, from: number) {
  const { state } = view;
  if (from < 0 || from >= state.doc.content.size) return;
  const start = state.doc.textBetween(from, Math.min(from + 2, state.doc.content.size), "\n", "\uFFFC");
  const marker = /^(?:\[\[|【【|［［|[/／:：@＠+＋])/u.exec(start)?.[0];
  if (!marker) return;
  view.dispatch(state.tr.setMeta(dismissed, { from, to: from + marker.length }).setMeta("addToHistory", false));
}

export function triggerDismissed(state: EditorState, from: number) {
  return dismissed.getState(state)?.from === from;
}

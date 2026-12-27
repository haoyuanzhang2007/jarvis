import { closeHistory } from "@tiptap/pm/history";
import type { EditorState } from "@tiptap/pm/state";

/** The typed filter is transient UI. Map older history across its deletion,
 * then start a new event for the actual block/mark operation. This also works
 * when the user stops to read the results before pressing Enter. */
export function consumeSlash(state: EditorState, from: number, to: number) {
  const { selection, doc } = state;
  if (
    !selection.empty ||
    selection.from !== to ||
    from < selection.$from.start() ||
    from > to ||
    to > doc.content.size
  )
    return null;
  const tr = closeHistory(state.tr).setMeta("addToHistory", false);
  if (from !== to) tr.delete(from, to);
  return tr;
}

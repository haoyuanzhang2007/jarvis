import { closeHistory } from "@tiptap/pm/history";
import {
  TextSelection,
  type EditorState,
  type Transaction,
} from "@tiptap/pm/state";
import { sanitizeHref } from "@/lib/validation";

export function safeLink(input: string): string | null {
  const raw = input.trim();
  if (
    !raw ||
    raw.length > 4096 ||
    /[\u0000-\u001f\u007f\\]/.test(raw) ||
    !sanitizeHref(raw)
  )
    return null;
  if (/^[#/?]/.test(raw)) return raw;
  if (/^(mailto|tel):\S+$/i.test(raw)) return raw;
  if (!/^https?:\/\//i.test(raw)) return null;
  try {
    const parsed = new URL(raw);
    return parsed.host && !parsed.username && !parsed.password ? raw : null;
  } catch {
    return null;
  }
}

export function canLinkSelection(state: EditorState) {
  const { from, to, empty } = state.selection;
  const link = state.schema.marks.link;
  if (!link || empty || !(state.selection instanceof TextSelection))
    return false;
  let text = false;
  state.doc.nodesBetween(from, to, (node, _pos, parent) => {
    if (
      node.isText &&
      parent?.type.allowsMarkType(link) &&
      !node.marks.some((mark) => mark.type.excludes(link) && mark.type !== link)
    )
      text = true;
    return !text;
  });
  return text;
}

/** Mark the actual text range. A round trip through textBetween would
 * flatten bold/italic runs, inline atoms and even block boundaries. */
export function linkSelection(
  state: EditorState,
  url: string,
  newTab: boolean,
  title?: string,
): Transaction | null {
  const href = safeLink(url);
  if (!href || !canLinkSelection(state)) return null;
  const selection = state.selection;
  const { from, to, $from, $to } = selection;
  const mark = state.schema.marks.link.create({
    href,
    target: newTab ? "_blank" : null,
  });
  const tr = closeHistory(state.tr);
  if (title?.trim() && title !== state.doc.textBetween(from, to, " ")) {
    if (
      !$from.sameParent($to) ||
      $from.parent.content
        .cut($from.parentOffset, $to.parentOffset)
        .content.some((n) => !n.isText)
    )
      return null;
    const base = $from.marksAcross($to) ?? [];
    if (base.some((m) => m.type.excludes(mark.type) && m.type !== mark.type))
      return null;
    tr.replaceWith(
      from,
      to,
      state.schema.text(title.trim(), mark.addToSet(base)),
    );
  } else {
    state.doc.nodesBetween(from, to, (node, pos, parent) => {
      if (
        !node.isText ||
        !parent?.type.allowsMarkType(mark.type) ||
        node.marks.some(
          (m) => m.type.excludes(mark.type) && m.type !== mark.type,
        )
      )
        return;
      tr.addMark(Math.max(from, pos), Math.min(to, pos + node.nodeSize), mark);
    });
  }
  tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(to)));
  return tr.removeStoredMark(mark.type).scrollIntoView();
}

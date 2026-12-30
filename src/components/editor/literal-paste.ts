import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Slice } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { pasteListText, pasteMarkdownText } from "./list-paste";
import type { TextPasteMode } from "./plain-paste-intent";

// Inherit typography only. A link, suggestion or comment at the insertion
// point must never turn into metadata on the incoming text.
const styleMarks = new Set([
  "bold", "italic", "underline", "strike", "code", "subscript", "superscript", "textStyle", "highlight",
]);

/** Preserve an intentional empty line in ordinary, unformatted prose after
 * the more specific list and URL handlers have had a chance to run. */
export function pasteTextLines(state: EditorState, raw: string) {
  return pasteListText(state, raw) ?? pasteMarkdownText(state, raw) ??
    (raw.replace(/\r\n?/g, "\n").includes("\n\n") ? literalPaste(state, raw, Slice.empty, "plain") : null);
}

/** Code always takes text, even when the source also supplies a styled
 * webpage. For HTML-only sources use the schema's parsed slice. Never give
 * literal text back to the URL, Markdown or equation paste rules. */
export function literalPaste(state: EditorState, raw: string, parsed: Slice, mode?: TextPasteMode) {
  const { $from, $to } = state.selection;
  const code = $from.sameParent($to) && $from.parent.type.spec.code;
  if (!code && !mode) return null;
  const source = raw || parsed.content.textBetween(0, parsed.content.size, "\n",
    node => node.type.name === "hardBreak" ? "\n" : "");
  if (!source) return null;
  const text = source.replace(/\r\n?/g, "\n");
  const tr = closeHistory(state.tr);
  if (code) {
    tr.insertText(text);
  } else {
    // Stock clipboard parsing collapses consecutive line breaks. Keep
    // deliberate blank lines, including a final newline, in a plain paste.
    const { paragraph } = state.schema.nodes;
    if (!paragraph) return null;
    const marks = mode === "match" && $from.parent.inlineContent
      ? (state.storedMarks ?? (state.selection.empty ? $from.marks() : $from.marksAcross($to) ?? $from.marks()))
        .filter(mark => styleMarks.has(mark.type.name))
      : [];
    const lines = text.split("\n").map(line =>
      paragraph.create(null, line ? state.schema.text(line, marks) : null));
    const open = $from.parent.inlineContent && $to.parent.inlineContent ? 1 : 0;
    tr.replaceSelection(new Slice(Fragment.fromArray(lines), open, open));
  }
  return tr.docChanged
    ? tr.setMeta("paste", true).setMeta("preventAutolink", true).scrollIntoView()
    : null;
}

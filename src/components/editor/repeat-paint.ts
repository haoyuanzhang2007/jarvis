import { closeHistory } from "@tiptap/pm/history";
import { TextSelection, type EditorState } from "@tiptap/pm/state";
import type { MaybeRange } from "@/lib/block-selection";
import { TAG_SEQUENCE } from "@/lib/palette";
import { selectedBlocks } from "./block-commands";
import { changeRows, MarqueeRows } from "./marquee-rows";

type ColorKind = "text" | "highlight" | "background";
type Hue = (typeof TAG_SEQUENCE)[number];
export type Paint = { kind: ColorKind; hue: Hue | null };
const key = "latent:last-editor-color";
let recent: Paint = { kind: "highlight", hue: "yellow" };

export function parsePaint(kind: unknown, value: unknown): Paint | null {
  if (kind !== "text" && kind !== "highlight" && kind !== "background")
    return null;
  if (value === null) return { kind, hue: null };
  const hue = TAG_SEQUENCE.find(
    (name) =>
      name === value ||
      value === `var(--tag-${name}-${kind === "text" ? "fg" : "bg"})`,
  );
  return hue && !(kind === "background" && hue === "teal")
    ? { kind, hue }
    : null;
}
export function rememberPaint(kind: ColorKind, value: string | null) {
  const paint = parsePaint(kind, value);
  if (!paint) return;
  recent = paint;
  try {
    localStorage.setItem(key, JSON.stringify(paint));
  } catch {
    /* in-memory fallback */
  }
}
export function readPaint() {
  try {
    const entry = JSON.parse(localStorage.getItem(key) ?? "null");
    return parsePaint(entry?.kind, entry?.hue) ?? recent;
  } catch {
    return recent;
  }
}

/** Repeat a block background on a block, a text highlight on an exact
 * selection, and either one on the current line when the caret is empty. */
export function repeatPaint(
  state: EditorState,
  paint: Paint,
  range?: MaybeRange,
) {
  const tr = closeHistory(state.tr);
  const { selection, schema } = state;
  const { kind, hue } = paint;
  if (selection instanceof MarqueeRows && kind === "background")
    return changeRows(state, selection, { color: hue });
  const run =
    !(selection instanceof MarqueeRows) && (range || !(selection instanceof TextSelection))
      ? selectedBlocks(state, range)
      : null;
  if (range && !run) return null;
  const { $from, empty } = selection;
  const from = run?.from ?? (empty ? $from.start() : selection.from);
  const to = run?.to ?? (empty ? $from.end() : selection.to);
  if (kind === "background") {
    if (run) {
      let pos = run.from;
      for (const node of run.nodes) {
        if ("blockColor" in node.attrs && node.attrs.blockColor !== hue)
          tr.setNodeAttribute(pos, "blockColor", hue);
        pos += node.nodeSize;
      }
    } else if ($from.sameParent(selection.$to)) {
      for (let d = $from.depth; d > 0; d--) {
        const node = $from.node(d);
        if (!("blockColor" in node.attrs)) continue;
        tr.setNodeMarkup($from.before(d), undefined, {
          ...node.attrs,
          blockColor: hue,
        });
        break;
      }
    } else
      state.doc.nodesBetween(from, to, (node, pos) => {
        if (node.isTextblock && "blockColor" in node.attrs)
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, blockColor: hue });
      });
  } else {
    const mark = schema.marks[kind === "text" ? "textStyle" : "highlight"];
    if (!mark) return null;
    const color = hue
      ? `var(--tag-${hue}-${kind === "text" ? "fg" : "bg"})`
      : null;
    if (from === to && $from.parent.type.allowsMarkType(mark)) {
      if (color) tr.addStoredMark(mark.create({ color }));
      else tr.removeStoredMark(mark);
    } else for (const { from: left, to: right } of
        (selection instanceof MarqueeRows && selection.picked) || [{ from, to }])
      state.doc.nodesBetween(left, right, (node, pos, parent) => {
        // The payload of an imported card is not editable document prose.
        if (!node.isText && (node.isAtom || ["xPost","chatShare"].includes(node.type.name))) return false;
        if (
          !node.isText ||
          !parent?.type.allowsMarkType(mark) ||
          node.marks.some((v) => v.type !== mark && v.type.excludes(mark))
        )
          return;
        const start = Math.max(left, pos),
          end = Math.min(right, pos + node.nodeSize);
        const attrs = { ...mark.isInSet(node.marks)?.attrs, color };
        if (Object.values(attrs).some((v) => v != null))
          tr.addMark(start, end, mark.create(attrs));
        else tr.removeMark(start, end, mark);
      });
  }
  return tr.docChanged || tr.storedMarksSet ? tr : null;
}

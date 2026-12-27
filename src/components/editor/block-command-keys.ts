import { readPaint,repeatPaint } from "./repeat-paint";
import { keepCaretVisible, outlineOf } from "./heading-groups";
import { toggleHeadingPluginKey } from "./extensions/custom-blocks";
import { Selection, TextSelection, NodeSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { extendSelection, resolveRange, type MaybeRange } from "@/lib/block-selection";
import { OPEN_BLOCK_MENU, type BlockMenuRequest } from "@/lib/editor-events";
import { editBlocks, selectedBlocks, toggleCurrentBlock, type BlockAction } from "./block-commands";
import { topLevelBlockIds } from "./page-editor-blockrefs";

export function applyBlockAction(
  view: EditorView,
  action: BlockAction,
  range?: MaybeRange,
  paint?: (range: MaybeRange) => void,
  at?: number,
) {
  if (!view.editable || view.isDestroyed || view.composing) return false;
  const run = selectedBlocks(view.state, range, at);
  if (!run) return false;
  const result = editBlocks(view.state, run, action);
  if (!result) return false;
  view.dispatch(result.transaction);
  if (paint && range && action !== "delete") {
    const ids = topLevelBlockIds(view.state.doc);
    const first = view.state.doc.resolve(result.destination).index(0);
    const start = ids[first];
    const end = ids[first + run.nodes.length - 1];
    if (start && end) paint({ anchorId: start, headId: end });
  }
  return true;
}

export function handleBlockKey(
  view: EditorView,
  event: KeyboardEvent,
  range: MaybeRange,
  paint: (range: MaybeRange) => void,
  openPage: (id: string) => void,
) {
  if (!view.editable || view.composing || event.isComposing || event.keyCode === 229 ||
      event.defaultPrevented || view.isDestroyed) return false;
  const { state } = view;
  const { selection, doc } = state;
  const { $from } = selection;
  const key = event.key.toLowerCase();
  const mod = event.metaKey || event.ctrlKey;
  const plainMod = mod && !event.altKey && !event.shiftKey;
  const vertical = key === "arrowup" || key === "arrowdown";
  const consume = () => { event.preventDefault(); return true; };

  if (mod && event.shiftKey && !event.altKey && key==="h"){
    const tr=repeatPaint(state,readPaint(),range);
    if(tr)view.dispatch(tr);
    return consume();
  }
  if (plainMod && key === "d") {
    applyBlockAction(view, "duplicate", range, paint);
    return consume();
  }
  if (vertical && ((!mod && event.altKey && !event.shiftKey) ||
      (mod && event.shiftKey && !event.altKey && (range || selection instanceof NodeSelection)))) {
    applyBlockAction(view, key === "arrowup" ? "up" : "down", range, paint);
    return consume();
  }
  if (plainMod && (key === "/" || event.code === "Slash")) {
    const run = selectedBlocks(state, range);
    if (!run) return false;
    const coords = view.coordsAtPos(run.from);
    const detail: BlockMenuRequest = { pos: run.from, x: coords.left, y: coords.bottom, range };
    view.dom.dispatchEvent(new CustomEvent(OPEN_BLOCK_MENU, { detail }));
    return consume();
  }
  if (mod && event.altKey && !event.shiftKey && (event.code === "KeyT" || key === "t")) {
    const headings = outlineOf(doc).filter(item => item.explicit);
    const collapsed = toggleHeadingPluginKey.getState(state)?.collapsed;
    const expand = headings.some(item => collapsed?.has(item.id));
    const tr = toggleCurrentBlock(state, true, expand ? true : undefined);
    if (!tr && !headings.length) return false;
    const change = tr ?? state.tr;
    if (headings.length) {
      const open = expand || tr?.getMeta("latent-toggle-expanded") === true;
      if (!open) keepCaretVisible(change, headings);
      change.setMeta(toggleHeadingPluginKey, { set: headings.map(item => item.id), open });
    }
    view.dispatch(change);
    return consume();
  }
  if (plainMod && key === "enter") {
    const heading = outlineOf(doc).find(item => item.explicit &&
      selection.from >= item.pos && selection.from < item.titleEnd);
    if (heading) {
      view.dispatch(state.tr.setMeta(toggleHeadingPluginKey, { toggle: heading.id }));
      return consume();
    }
    const tr = toggleCurrentBlock(state);
    if (tr) {
      view.dispatch(tr);
      return consume();
    }
    const node = $from.parent;
    const child = node.childCount === 1 ? node.firstChild : null;
    if (child?.type.name === "mention" && child.attrs.type === "page" && child.attrs.id) {
      openPage(child.attrs.id);
      return consume();
    }
    return false;
  }
  if (plainMod && key === "a" && !range && $from.parent.isTextblock && $from.sameParent(selection.$to)) {
    const from = $from.start(), to = $from.end();
    if (from === to || (selection.from === from && selection.to === to)) return false;
    view.dispatch(state.tr.setSelection(TextSelection.create(doc, from, to)));
    return consume();
  }
  if (mod || event.altKey) return false;
  if (key === "escape") {
    if (range) paint(null);
    else {
      if (view.dom.closest(".db-peek, [data-writing=true]") ||
          document.querySelector(".page-find, [role=listbox], [role=dialog][data-state=open]")) return false;
      const id = doc.maybeChild($from.index(0))?.attrs.id;
      if (!id) return false;
      if (!selection.empty) view.dispatch(state.tr.setSelection(Selection.near($from)));
      paint({ anchorId: id, headId: id });
    }
    return consume();
  }
  if (!range) return false;
  if (vertical) {
    const ids = topLevelBlockIds(doc);
    const index = ids.indexOf(range.headId);
    if (index < 0) { paint(null); return false; }
    const step = key === "arrowdown" ? 1 : -1;
    const next = Math.min(ids.length - 1, Math.max(0, index + step));
    const id = ids[next];
    if (!id) return false;
    paint(extendSelection(ids, event.shiftKey ? range : null, { extendId: id }));
    const pos = doc.resolve(0).posAtIndex(next, 0);
    const element = view.nodeDOM(pos);
    if (element instanceof HTMLElement) element.scrollIntoView({ block: "nearest" });
    return consume();
  }
  if (key === "enter" && !event.shiftKey) {
    const run = selectedBlocks(state, range);
    if (!run) return false;
    const block = run.nodes[0];
    const child = block.childCount === 1 ? block.firstChild : null;
    paint(null);
    if (child?.type.name === "mention" && child.attrs.type === "page" && child.attrs.id) openPage(child.attrs.id);
    else view.dispatch(state.tr.setSelection(Selection.near(doc.resolve(run.from), 1)).scrollIntoView());
    return consume();
  }
  if (key === "backspace" || key === "delete") {
    if (resolveRange(topLevelBlockIds(doc), range).length) applyBlockAction(view, "delete", range);
    paint(null);
    return consume();
  }
  if (event.key.length === 1) paint(null);
  return false;
}

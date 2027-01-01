import { readPaint,repeatPaint } from "./repeat-paint";
import { keepCaretVisible, outlineOf } from "./heading-groups";
import { animateTaskTick, toggleHeadingPluginKey } from "./extensions/custom-blocks";
import { AttrStep } from "@tiptap/pm/transform";
import { Selection, TextSelection, NodeSelection } from "@tiptap/pm/state";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { extendSelection, resolveRange, selectAll, type MaybeRange } from "@/lib/block-selection";
import { OPEN_BLOCK_MENU, pageFindAllowed, type BlockMenuRequest } from "@/lib/editor-events";
import { editBlocks, selectedBlocks, toggleCurrentBlock, toggleRows, toggleSelectedBlocks, type BlockAction } from "./block-commands";
import { PREVIEW_IMAGE } from "./media-insert";
import { REPLACE_BOOKMARK } from "./bookmark-preview";
import { continueAfterBlock } from "./line-edit";
import { separateEdit } from "./edit-history";
import { topLevelBlockIds } from "./page-editor-blockrefs";
import { extendListSelection, ListSelection, selectedItem } from "./list-selection";
import { moveRow } from "./move-row";
import { stepRows } from "./row-selection";
import { MarqueeRows } from "./marquee-rows";

export type PaintRange = (range: MaybeRange) => void;

// Leave the keys to native text navigation inside code and table cells,
// including a list nested in a cell or a backwards range ending there.
function hasLocalNavigation(point: ResolvedPos) {
  if (point.parent.type.spec.code) return true;
  for (let depth = point.depth; depth > 0; depth--) {
    if (point.node(depth).type.spec.tableRole) return true;
  }
  return false;
}

// The title is a separate textarea. Treat it as the line above the first
// body row, without sending a caret into another pane or a database editor.
function movePageCaret(view: EditorView, up: boolean, command: boolean) {
  const { selection, doc } = view.state;
  if (!(selection instanceof TextSelection) || !selection.empty || hasLocalNavigation(selection.$head)) return false;
  const atTop = up && selection.$head.start() === Selection.atStart(doc).from;
  if (!atTop && !command) return false;
  const root = view.dom;
  const owner = root.closest<HTMLElement>("[data-editor-page]");
  if (!owner || !view.hasFocus() || root.ownerDocument.querySelector("[role=listbox]") ||
      !pageFindAllowed(false, root)) return false;
  if (atTop && view.endOfTextblock("up")) {
    const title = root.closest(".document-root")?.querySelector<HTMLTextAreaElement>("textarea.latent-page-title");
    if (title && !title.readOnly && !title.disabled && title.dataset.titlePage === owner.dataset.editorPage) {
      title.focus();
      title.setSelectionRange(title.value.length, title.value.length);
      title.scrollIntoView({ block: "nearest" });
      return true;
    }
  }
  // The browser's default Command+Arrow jumps across the whole editable
  // document. Native line movement preserves the visual column and skips
  // folded children, including when the next row has different indentation.
  const caret = command && root.ownerDocument.getSelection();
  if (!caret || !caret.isCollapsed || !root.contains(caret.focusNode) || !caret.modify) return false;
  caret.modify("move", up ? "backward" : "forward", "line");
  return true;
}

// Moving a range must preserve which end Shift+Arrow adjusts. The menu
// may supply a range independently of the current text selection.
function reversed(first: PMNode, selection: Selection, range?: MaybeRange) {
  return range ? range.anchorId !== range.headId && range.headId === first.attrs.id
    : selection instanceof ListSelection && selection.anchor > selection.head;
}

/** A list's id identifies the entire list. Use the item's actual node range
 * for nested rows, so subsequent commands cannot act on its neighbours. */
function selectRun(view: EditorView, paint: PaintRange, pos: number, count: number, reverse = false) {
  const { state } = view;
  const point = state.doc.resolve(pos);
  if (point.depth === 0) {
    const first = point.index();
    const start = point.nodeAfter?.attrs.id;
    const end = state.doc.maybeChild(first + count - 1)?.attrs.id;
    if (start && end)
      paint(reverse ? { anchorId: end, headId: start } : { anchorId: start, headId: end });
  } else if (["listItem", "taskItem"].includes(point.nodeAfter?.type.name ?? "")) {
    const first = point.index(), last = first + count - 1;
    const rows = ListSelection.rows(point, reverse ? last : first, reverse ? first : last);
    view.dispatch(state.tr.setSelection(rows).scrollIntoView());
  } else if (count > 1 && point.index() + count <= point.parent.childCount) {
    // A visual move can enter an open branch. Keep its selected children
    // without promoting the parent title to a member of the range.
    const end = point.posAtIndex(point.index() + count);
    const rows = MarqueeRows.between(state.doc, reverse ? end : pos, reverse ? pos : end);
    view.dispatch(state.tr.setSelection(rows).scrollIntoView());
  } else if (count === 1 && point.nodeAfter?.isBlock && NodeSelection.isSelectable(point.nodeAfter)) {
    view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, pos)).scrollIntoView());
  }
}

export function retainBlockSelection(view: EditorView, paint: PaintRange) {
  const run = selectedBlocks(view.state);
  if (run) selectRun(view, paint, run.from, run.nodes.length);
}

/** Enter edits the end of the row's title, before any nested children. */
export function editRowTitle(doc: PMNode, from: number) {
  const row = doc.nodeAt(from);
  const first = Selection.findFrom(doc.resolve(from), 1, true);
  if (!row || !first || first.from >= from + row.nodeSize) return Selection.near(doc.resolve(from), 1);
  return TextSelection.create(doc, first.$from.end());
}

export function applyBlockAction(
  view: EditorView,
  action: BlockAction,
  range?: MaybeRange,
  paint?: PaintRange,
  at?: number,
) {
  if (!view.editable || view.isDestroyed || view.composing) return false;
  const run = selectedBlocks(view.state, range, at);
  if (!run) return false;
  const reverse = reversed(run.nodes[0], view.state.selection, range);
  const result = range && (action === "up" || action === "down")
    ? moveRow(view.state, run, action)
    : editBlocks(view.state, run, action);
  if (!result) return false;
  const keep = !!range || selectedItem(view.state.selection);
  view.dispatch(result.transaction);
  if (paint && (action === "duplicate" || (keep && action !== "delete"))) {
    selectRun(view, paint, result.destination, run.nodes.length, reverse);
  }
  return true;
}

export function handleBlockKey(
  view: EditorView,
  event: KeyboardEvent,
  range: MaybeRange,
  paint: PaintRange,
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

  if (vertical && !range && !event.altKey && !event.shiftKey && !event.ctrlKey &&
      movePageCaret(view, key === "arrowup", event.metaKey)) return consume();

  if (mod && event.shiftKey && !event.altKey && key==="h"){
    const tr=repeatPaint(state,readPaint(),range);
    if(tr)view.dispatch(tr);
    return consume();
  }
  if (plainMod && key === "d") {
    applyBlockAction(view, "duplicate", range, paint);
    return consume();
  }
  if (vertical && mod && event.shiftKey && !event.altKey) {
    const selected = range || selection instanceof NodeSelection || selectedItem(selection);
    // Text selections travel with the touched rows. Only whole-block
    // selections should be repainted, which would lose the text endpoints.
    if (!selected && (!(selection instanceof TextSelection) ||
        hasLocalNavigation($from) || hasLocalNavigation(selection.$to))) return false;
    const run = selectedBlocks(state, range);
    if (!run) return false;
    const move = moveRow(state, run, key === "arrowup" ? "up" : "down");
    if (move) {
      view.dispatch(move.transaction);
      if (selected) selectRun(view, paint, move.destination, run.nodes.length,
        reversed(run.nodes[0], selection, range));
    }
    return consume();
  }
  if (vertical && !mod && event.altKey && !event.shiftKey) {
    applyBlockAction(view, key === "arrowup" ? "up" : "down", range, paint);
    return consume();
  }
  if (plainMod && (key === "/" || event.code === "Slash")) {
    const run = selectedBlocks(state, range);
    if (!run) return false;
    const pos = selection instanceof MarqueeRows ? selection.from : run.from;
    const coords = view.coordsAtPos(pos);
    const detail: BlockMenuRequest = { pos, x: coords.left, y: coords.bottom, range };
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
  if (key === "enter" && !event.altKey && !event.shiftKey &&
      (range || selection instanceof NodeSelection)) {
    const node = selection.$from.nodeAfter;
    if (node?.type.name === "bookmark" && selection.from + node.nodeSize === selection.to) {
      const pos = selection.from;
      if (range) paint(null);
      else {
        const next = Selection.findFrom(selection.$to, 1, true) ?? Selection.findFrom($from, -1, true);
        if (next) view.dispatch(state.tr.setSelection(next));
      }
      const dom = view.nodeDOM(pos);
      if (dom instanceof Element) {
        if (mod) dom.querySelector<HTMLElement>(".latent-bookmark-link")?.click();
        else dom.querySelector("[data-bookmark]")?.dispatchEvent(new Event(REPLACE_BOOKMARK));
      }
      return consume();
    }
  }
  if (plainMod && key === "enter") {
    const run = range || selectedItem(selection) ? selectedBlocks(state, range) : null;
    if (range && !run) return consume();
    const mixed = selection instanceof MarqueeRows;
    const heading = !mixed && (!run || run.nodes.length === 1) && outlineOf(doc).find(item => item.explicit &&
      selection.from >= item.pos && selection.from < item.titleEnd);
    if (heading) {
      view.dispatch(state.tr.setMeta(toggleHeadingPluginKey, { toggle: heading.id }));
      return consume();
    }
    const tr = mixed
      ? toggleRows(state, selection.rows().map(({ from }) => ({ node: doc.nodeAt(from)!, pos: from })))
      : run ? toggleSelectedBlocks(state, run) : toggleCurrentBlock(state);
    if (tr) {
      view.dispatch(tr);
      // Keyboard changes do not emit the checkbox's native change event.
      // Only animate changed rows. For bulk edits keep the CSS transitions
      // without resolving DOM positions across an entire long document.
      if (tr.steps.length <= 48 && !view.isDestroyed) {
        for (const step of tr.steps) {
          if (!(step instanceof AttrStep) || step.attr !== "checked") continue;
          const row = view.nodeDOM(step.pos);
          const box = row instanceof Element && row.querySelector<HTMLInputElement>(":scope > label > input[type=checkbox]");
          if (box && box.checked === step.value) animateTaskTick(box);
        }
      }
      return consume();
    }
    const node = run?.nodes.length === 1 ? run.nodes[0] : $from.parent;
    const child = node.childCount === 1 ? node.firstChild : null;
    if (child?.type.name === "mention" && child.attrs.type === "page" && child.attrs.id) {
      openPage(child.attrs.id);
      return consume();
    }
    // StarterKit's fallback inserts a hard break, replacing the whole range.
    return range || mixed || selection instanceof NodeSelection || selectedItem(selection) ? consume() : false;
  }
  if (plainMod && key === "a" && (range || selection instanceof MarqueeRows || selectedItem(selection))) {
    paint(selectAll(topLevelBlockIds(doc)));
    return consume();
  }
  if (plainMod && key === "a" && !range && $from.parent.isTextblock && $from.sameParent(selection.$to)) {
    const from = $from.start(), to = $from.end();
    if (from === to || (selection.from === from && selection.to === to)) return false;
    view.dispatch(state.tr.setSelection(TextSelection.create(doc, from, to)));
    return consume();
  }
  if (mod || event.altKey) return false;
  if (vertical && stepRows(view, paint, key === "arrowdown" ? 1 : -1, event.shiftKey)) return consume();
  if (!range && selectedItem(selection)) {
    if (vertical) {
      const step = key === "arrowup" ? -1 : 1;
      if (event.shiftKey) {
        const next = extendListSelection(selection, step);
        if (!next.eq(selection)) view.dispatch(state.tr.setSelection(next).scrollIntoView());
      } else {
        // Enter the first child when stepping down from a parent. In reverse
        // the nearest editable paragraph is the preceding row's last child.
        const title = $from.nodeAfter?.firstChild;
        const at = step > 0 && title ? doc.resolve(selection.from + 1 + title.nodeSize) : $from;
        const next = Selection.findFrom(at, step);
        if (next) {
          const point = next.$from;
          let pos = point.posAtIndex(point.index(0), 0);
          for (let d = point.depth; d > 0; d--) {
            if (["listItem", "taskItem"].includes(point.node(d).type.name)) {
              pos = point.before(d);
              break;
            }
          }
          selectRun(view, paint, pos, 1);
        }
      }
      return consume();
    }
    if (key === "backspace" || key === "delete") {
      applyBlockAction(view, "delete");
      return consume();
    }
    if (key === "enter" && event.shiftKey) return consume();
  }
  if (!range && !event.shiftKey && (selectedItem(selection) || (selection instanceof NodeSelection &&
      (selection.node.isTextblock || selection.node.type.name === "toggle"))) &&
      (key === "enter" || key === "escape" || key === "arrowleft" || key === "arrowright")) {
    const next = key === "arrowleft" ? Selection.near($from, 1) : editRowTitle(doc, selection.from);
    view.dispatch(state.tr.setSelection(next).scrollIntoView());
    return consume();
  }
  if (key === "escape") {
    if (range) paint(null);
    else {
      if (view.dom.closest(".db-peek, [data-writing=true]") ||
          document.querySelector(".page-find, [role=listbox], [role=dialog][data-state=open]")) return false;
      if (selection.empty) {
        const run = selectedBlocks(state);
        if (run && ["listItem", "taskItem"].includes(run.nodes[0].type.name)) {
          selectRun(view, paint, run.from, 1);
          return consume();
        }
      }
      const id = doc.maybeChild($from.index(0))?.attrs.id;
      if (!id) return false;
      if (!selection.empty) view.dispatch(state.tr.setSelection(Selection.near($from)));
      paint({ anchorId: id, headId: id });
    }
    return consume();
  }
  if (!range) return false;
  if (key === " " || event.code === "Space") {
    const run = selectedBlocks(state, range);
    if (run?.nodes.some(node => node.type.name === "image")) {
      if (!event.shiftKey && run.nodes.length === 1) {
        const dom = view.nodeDOM(run.from);
        if (dom instanceof Element)
          dom.querySelector("[data-image-figure]")?.dispatchEvent(new Event(PREVIEW_IMAGE));
      }
      return consume();
    }
  }
  if (key === "enter" && event.shiftKey) {
    const run = selectedBlocks(state, range);
    if (run) {
      const last = run.nodes[run.nodes.length - 1];
      view.dispatch(continueAfterBlock(separateEdit(state.tr), run.to - last.nodeSize));
    }
    return consume();
  }
  if (!event.shiftKey && (key === "arrowleft" || key === "arrowright")) {
    const run = selectedBlocks(state, range);
    if (!run) { paint(null); return false; }
    const left = key === "arrowleft";
    const edge = doc.resolve(left ? run.from : run.to);
    const next = Selection.findFrom(edge, left ? 1 : -1, true) ??
      Selection.findFrom(edge, left ? -1 : 1, true) ?? Selection.near(edge);
    paint(null);
    view.dispatch(view.state.tr.setSelection(next).scrollIntoView());
    return consume();
  }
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
    if (block.type.name === "bookmark") return consume();
    if (child?.type.name === "mention" && child.attrs.type === "page" && child.attrs.id) {
      openPage(child.attrs.id);
    } else {
      view.dispatch(view.state.tr.setSelection(editRowTitle(doc, run.from)).scrollIntoView());
    }
    return consume();
  }
  if (key === "backspace" || key === "delete") {
    if (resolveRange(topLevelBlockIds(doc), range).length) applyBlockAction(view, "delete", range);
    paint(null);
    return consume();
  }
  return false;
}

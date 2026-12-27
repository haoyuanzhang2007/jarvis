import { Fragment, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { defaultBlockIdFactory } from "./extensions/block-ids";
import { tabInfo } from "@/lib/article-tabs";

type ViewState = {
  active: Map<number, number>;
  caret: number | null;
  decorations: DecorationSet;
};
type FocusPanel = { pos: number; index: number };
export const tabsKey = new PluginKey<ViewState>("articleTabs");

export function makePanel(schema: Schema, label: string) {
  return schema.nodes.tabPanel.create(
    { label, tabId: defaultBlockIdFactory() },
    schema.nodes.paragraph.create(),
  );
}

export function panelAt(set: PMNode, pos: number, index: number) {
  let start = pos + 1;
  for (let i = 0; i < index; i++) start += set.child(i).nodeSize;
  return start;
}

export function choosePanel(
  tr: Transaction,
  pos: number,
  index: number,
  placeCaret = false,
) {
  const set = tr.doc.nodeAt(pos);
  if (!set || set.type.name !== "tabSet" || !set.maybeChild(index))
    return false;
  if (placeCaret)
    tr.setSelection(
      Selection.near(tr.doc.resolve(panelAt(set, pos, index) + 1)),
    );
  tr.setMeta(tabsKey, { pos, index } satisfies FocusPanel);
  if (!tr.docChanged) tr.setMeta("addToHistory", false);
  return true;
}

export type PanelEdit =
  | { type: "insert"; label: string }
  | { type: "remove"; index: number }
  | { type: "move"; index: number; target: number }
  | { type: "update"; index: number; label?: string; icon?: string | null };

/** Change the panel and its selection in a single undoable PM transaction.
 * Never reserialize children when moving them. */
export function editPanels(
  tr: Transaction,
  pos: number,
  active: number,
  action: PanelEdit,
) {
  const set = tr.doc.nodeAt(pos);
  if (set?.type.name !== "tabSet") return null;
  const list = set.content.content.slice();
  if (action.type !== "insert" && !list[action.index]) return null;
  let focus = active;
  if (action.type === "update") {
    const index = action.index;
    const item = list[index];
    const attrs = { ...item.attrs };
    if (action.label !== undefined)
      attrs.label = action.label.trim().slice(0, 160);
    if (action.icon !== undefined) attrs.icon = action.icon;
    if (attrs.label === item.attrs.label && attrs.icon === item.attrs.icon)
      return null;
    tr.setNodeMarkup(panelAt(set, pos, index), undefined, attrs);
  } else {
    if (action.type === "insert") {
      focus = list.length;
      list.push(makePanel(tr.doc.type.schema, action.label));
    }
    if (action.type === "remove") {
      if (list.length <= 1) return null;
      list.splice(action.index, 1);
      if (action.index < active) focus--;
      else if (action.index === active)
        focus = Math.min(action.index, list.length - 1);
    }
    if (action.type === "move") {
      if (!list[action.target] || action.index === action.target) return null;
      const item = list[active];
      list.splice(action.target, 0, ...list.splice(action.index, 1));
      focus = list.indexOf(item);
    }
    tr.replaceWith(pos + 1, pos + set.nodeSize - 1, Fragment.fromArray(list));
  }
  choosePanel(tr, pos, focus);
  return focus;
}

function selected(state: { selection: Selection }): FocusPanel[] {
  const { $head } = state.selection;
  const path: FocusPanel[] = [];
  for (let depth = $head.depth; depth > 0; depth--)
    if ($head.node(depth).type.name === "tabSet")
      path.push({ pos: $head.before(depth), index: $head.index(depth) });
  return path;
}

/** Visibility is ephemeral. Opening a tab does not edit a document, dirty
 * its autosave or move another window to that tab. A find result or comment
 * selection inside a hidden panel reveals the entire nested path. */
function visibility(
  doc: PMNode,
  positions: Map<number, number>,
  empty: string,
  caret: number | null,
  hint: string,
): ViewState {
  const active = new Map<number, number>();
  const decorations: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) return false;
    if (node.type.name !== "tabSet") return;
    const index = Math.min(
      Math.max(0, positions.get(pos) ?? 0),
      node.childCount - 1,
    );
    active.set(pos, index);
    node.forEach((panel, offset, i) => {
      const from = pos + 1 + offset;
      const blank =
        panel.childCount === 1 &&
        panel.firstChild?.type.name === "paragraph" &&
        !panel.firstChild.content.size;
      decorations.push(
        Decoration.node(from, from + panel.nodeSize, {
          ...(i !== index
            ? { class: "tab-panel-inactive", "aria-hidden": "true" }
            : {}),
          ...(blank
            ? {
                "data-tab-empty": empty,
                ...(from === caret ? { "data-tab-caret": hint } : {}),
              }
            : {}),
        }),
      );
    });
  });
  return { active, caret, decorations: DecorationSet.create(doc, decorations) };
}

export function tabVisibility(locale: string) {
  const hint = locale.startsWith("zh")
    ? "按 / 插入内容块"
    : "Press / to insert blocks";
  const empty = locale.startsWith("zh")
    ? "空白标签页。点击这里或拖入内容块。"
    : "Empty tab. Click or drop blocks inside.";
  return new Plugin<ViewState>({
    key: tabsKey,
    state: {
      init: (_, state) => visibility(state.doc, new Map(), empty, null, hint),
      apply(tr, previous, oldState, current) {
        const explicit = tr.getMeta(tabsKey) as FocusPanel | undefined;
        if (
          !tr.docChanged &&
          !explicit &&
          (!previous.active.size || !tr.selectionSet)
        )
          return previous;
        const active = new Map<number, number>();
        if (tr.docChanged) {
          for (const [pos, index] of previous.active) {
            const target = tr.mapping.map(pos, 1);
            const set = tr.doc.nodeAt(target);
            if (set?.type.name !== "tabSet") continue;
            const old = oldState.doc.nodeAt(pos)?.maybeChild(index);
            const key = old ? tabInfo(old.attrs, index).key : undefined;
            const found = key
              ? set.content.content.findIndex(
                  (p, i) => tabInfo(p.attrs, i).key === key,
                )
              : -1;
            active.set(target, found < 0 ? index : found);
          }
        } else previous.active.forEach((index, pos) => active.set(pos, index));
        let changed = tr.docChanged;
        const choices = explicit
          ? [explicit]
          : tr.selectionSet
            ? selected(current)
            : [];
        for (const { pos, index } of choices)
          if (active.get(pos) !== index) {
            active.set(pos, index);
            changed = true;
          }
        const { $head } = tr.selection;
        const caret =
          $head.depth >= 2 &&
          $head.node(-1).type.name === "tabPanel" &&
          $head.parent.content.size === 0
            ? $head.before(-1)
            : null;
        return changed || caret !== previous.caret
          ? visibility(tr.doc, active, empty, caret, hint)
          : previous;
      },
    },
    props: {
      decorations: (state) => tabsKey.getState(state)?.decorations,
      createSelectionBetween(view, $anchor, $head) {
        // WebKit normalises a DOM range around a non-atom node to the first
        // editable character inside and the first character of the next line.
        // Retain a genuine node selection on that exact round trip.
        const selection = view.state.selection;
        if (
          selection instanceof NodeSelection &&
          selection.node.type.name === "tabSet" &&
          $anchor.doc === selection.$from.doc &&
          $anchor.pos === selection.from + 1 &&
          $head.pos === selection.to + 1
        )
          return selection;
        return null;
      },
      handleKeyDown(view, event) {
        if (
          event.shiftKey ||
          event.altKey ||
          event.metaKey ||
          event.ctrlKey ||
          event.isComposing ||
          !view.state.selection.empty ||
          !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
            event.key,
          )
        )
          return false;
        const { $head } = view.state.selection;
        const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
        for (let d = $head.depth; d > 1; d--) {
          if ($head.node(d).type.name !== "tabPanel") continue;
          if (
            forward
              ? $head.pos !== $head.end(d) - 1
              : $head.pos !== $head.start(d) + 1
          )
            return false;
          const boundary = forward ? $head.after(d - 1) : $head.before(d - 1);
          const next = TextSelection.findFrom(
            view.state.doc.resolve(boundary),
            forward ? 1 : -1,
            true,
          );
          if (next)
            view.dispatch(view.state.tr.setSelection(next).scrollIntoView());
          return true;
        }
        return false;
      },
    },
  });
}

/** Grip drops inside a tab, column or open toggle target its own block list.
 * Positions refer to the document before deletion, including for a multi-block drag.
 * Consume self drops without deleting or cloning anything. */
export function dropIntoPanel(
  tr: Transaction,
  source: number,
  count: number,
  target: number,
  after: (block: number) => boolean,
) {
  const $target = tr.doc.resolve(target);
  let depth = $target.depth;
  while (depth > 0 && !["tabPanel","column","toggle"].includes($target.node(depth).type.name)) depth--;
  if (!depth) return false;
  const panel = $target.node(depth);
  if(panel.type.name==="toggle"&&(!panel.attrs.open||panel.attrs.titleFirst&&$target.index(depth)===0))return false;
  const $source = tr.doc.resolve(source);
  if (
    count < 1 ||
    $source.textOffset ||
    $source.index() + count > $source.parent.childCount
  )
    return true;
  const children = Fragment.fromArray(
    $source.parent.content.content.slice(
      $source.index(),
      $source.index() + count,
    ),
  );
  const end = source + children.size;
  if (source <= target && end >= target) return true;
  const index = $target.index(depth);
  const blank =
    !panel.attrs.titleFirst && panel.childCount === 1 &&
    panel.firstChild?.type.name === "paragraph" &&
    !panel.firstChild.content.size;
  let at = $target.posAtIndex(index, depth);
  const candidate = panel.maybeChild(index);
  let insertIndex = index;
  if (!blank && candidate && $target.depth > depth && after(at)) {
    at += candidate.nodeSize;
    insertIndex++;
  }
  if ($source.parent === panel && at >= source && at <= end) return true;
  if (!panel.canReplace(insertIndex, blank ? 1 : insertIndex, children))
    return true;
  tr.delete(source, end);
  const next = tr.mapping.map(at);
  tr.replaceWith(next, blank ? next + panel.content.size : next, children);
  tr.setSelection(Selection.near(tr.doc.resolve(next)));
  tr.setMeta("uiEvent", "drop").scrollIntoView();
  return true;
}

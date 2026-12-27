import { toggleOpen } from "./toggle-edit";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import { type BlockRange } from "@/lib/block-selection";
import { topLevelBlockIds } from "./page-editor-blockrefs";
import { nodeAtOffset } from "./block-target";

export type BlockAction = "duplicate" | "delete" | "up" | "down";
export type BlockRun = {
  parent: PMNode;
  first: number;
  last: number;
  from: number;
  to: number;
  nodes: PMNode[];
};

/** Shift+Arrow may place the DOM start on the final character boundary
 * of the previous line (or the end on the next line at offset zero).
 * A selected paragraph break alone shouldn't restyle that neighbour. */
export function visibleBlockSelection(selection:Selection){
  if (!(selection instanceof TextSelection) || selection.empty) return selection;
  const {$from,$to}=selection;
  if ($from.sameParent($to)) return selection;
  let from=$from.pos,to=$to.pos;
  if($from.depth && $from.parentOffset>0 && $from.parentOffset===$from.parent.content.size) {
    const next=Selection.findFrom($from.doc.resolve($from.after()),1);
    if(next instanceof TextSelection && next.from<to)from=next.from;
  }
  if($to.depth && $to.parentOffset===0 && $to.parent.content.size>0){
    const previous=Selection.findFrom($to.doc.resolve($to.before()),-1);
    if(previous instanceof TextSelection && previous.to>from)to=previous.to;
  }
  if(from===$from.pos&&to===$to.pos)return selection;
  return selection.anchor>selection.head
    ?TextSelection.create($from.doc,to,from):TextSelection.create($from.doc,from,to);
}

/** Use the complete task/list item (including children), not its first paragraph. */
export function selectedBlocks(state: EditorState, range?: BlockRange | null, at?: number, inner = false): BlockRun | null {
  const { doc } = state;
  const selection=visibleBlockSelection(state.selection);
  if (at !== undefined && !nodeAtOffset(doc, at)) return null;
  const start = at === undefined ? selection.$from : doc.resolve(at);
  const end = at === undefined ? selection.$to : start;
  let depth = 0;
  let first: number;
  let last: number;
  if (range) {
    const ids = topLevelBlockIds(doc);
    const anchor = ids.indexOf(range.anchorId);
    const head = ids.indexOf(range.headId);
    // A collaboration edit can remove an endpoint while the menu is open.
    if (anchor < 0 || head < 0 || !range.anchorId || !range.headId) return null;
    first = Math.min(anchor, head);
    last = Math.max(anchor, head);
  } else {
    for (let d = start.sharedDepth(end.pos); d > 0; d--) {
      const parent = start.node(d).type.name;
      const titleFirst = parent === "indentGroup" || (parent === "toggle" && start.node(d).attrs.titleFirst);
      if ((titleFirst && start.index(d) > 0) ||
          (inner && !titleFirst && ["callout","blockquote","toggle"].includes(parent)) ||
          ["taskList", "bulletList", "orderedList", "tableCell", "tableHeader", "column"].includes(parent)) {
        depth = d;
        break;
      }
    }
    first = start.index(depth);
    last = end.index(depth);
    if (end.depth === depth && end.pos > start.pos && last > first) last--;
  }
  const parent = start.node(depth);
  if (first < 0 || last < first || last >= parent.childCount) return null;
  const nodes = Array.from({ length: last - first + 1 }, (_, index) => parent.child(first + index));
  if (nodes.some(node => !node.isBlock)) return null;
  return { parent, first, last, from: start.posAtIndex(first, depth), to: start.posAtIndex(last + 1, depth), nodes };
}

function copyBlock(node: PMNode): PMNode {
  // Only the outer block is assigned a new anchor. Keep mention targets,
  // marks, checkbox state, media and synced block references untouched.
  if (!node.attrs.id) return node;
  return node.type.create({ ...node.attrs, id: null }, node.content, node.marks);
}

function placeCaret(state: EditorState, tr: Transaction, run: BlockRun, destination: number) {
  const current = visibleBlockSelection(state.selection);
  const offset = destination - run.from;
  if (current.from >= run.from && current.to <= run.to) {
    if (current instanceof TextSelection) {
      return TextSelection.create(tr.doc, current.anchor + offset, current.head + offset);
    }
    if (current instanceof NodeSelection) return NodeSelection.create(tr.doc, current.from + offset);
  }
  return Selection.near(tr.doc.resolve(destination), 1);
}

/** Exactly one history step for a move, duplicate or deletion, including a range. */
export function editBlocks(state: EditorState, run: BlockRun, action: BlockAction) {
  const { nodes, parent, first, last, from, to } = run;
  if (nodes.some((node, i) => parent.maybeChild(first + i) !== node) ||
      state.doc.nodeAt(from) !== nodes[0] || state.doc.resolve(from).parent !== parent) return null;
  const tr = closeHistory(state.tr);
  let destination = from;
  if (action === "duplicate") {
    const fragment = Fragment.fromArray(nodes.map(copyBlock));
    if (!parent.canReplace(last + 1, last + 1, fragment)) return null;
    tr.insert(to, fragment);
    destination = to;
  } else if (action === "delete") {
    // deleteRange can lift out of the last item of a list, as well as leave
    // the schema's required empty paragraph when the document becomes blank.
    tr.deleteRange(from, to);
    if (!tr.docChanged) return null;
    tr.setSelection(Selection.near(tr.doc.resolve(Math.min(from, tr.doc.content.size)), 1));
  } else {
    const up = action === "up";
    if (up && first === 1 && (parent.type.name === "indentGroup" ||
        (parent.type.name === "toggle" && parent.attrs.titleFirst))) return null;
    const sibling = parent.maybeChild(up ? first - 1 : last + 1);
    if (!sibling) return null;
    const fragment = Fragment.fromArray(up ? [...nodes, sibling] : [sibling, ...nodes]);
    if (!parent.canReplace(up ? first - 1 : first, up ? last + 1 : last + 2, fragment)) return null;
    const width = sibling.nodeSize;
    tr.replaceWith(up ? from - width : from, up ? to : to + width, fragment);
    destination += up ? -width : width;
  }
  if (action !== "delete") tr.setSelection(placeCaret(state, tr, run, destination));
  return { transaction: tr.scrollIntoView(), destination };
}

/** Toggle one current to-do/toggle, or the entire document's toggle list. */
export function toggleCurrentBlock(state: EditorState, all = false, forceExpand?: boolean) {
  const targets: { node: PMNode; pos: number }[] = [];
  if (all) {
    state.doc.descendants((node, pos) => {
      if (node.type.name === "toggle") targets.push({ node, pos });
    });
  } else {
    const { $from } = state.selection;
    if (state.selection instanceof NodeSelection && ["taskItem", "toggle"].includes(state.selection.node.type.name)) {
      targets.push({ node: state.selection.node, pos: state.selection.from });
    } else {
      for (let depth = $from.depth; depth > 0; depth--) {
        const node = $from.node(depth);
        if (!["taskItem", "toggle"].includes(node.type.name)) continue;
        targets.push({ node, pos: $from.before(depth) });
        break;
      }
    }
  }
  if (!targets.length) return null;
  const expand = forceExpand ?? targets.some(item => !item.node.attrs.open);
  const tr = closeHistory(state.tr).setMeta("latent-toggle-expanded", expand);
  for (const { node, pos } of targets) {
    if (node.type.name === "taskItem") tr.setNodeMarkup(pos, undefined, {...node.attrs, checked:!node.attrs.checked});
    else toggleOpen(tr,pos,expand);
  }
  return tr;
}

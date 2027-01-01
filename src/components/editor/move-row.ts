import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { canJoin } from "@tiptap/pm/transform";
import { editBlocks, placeCaret, recordRowMotion, rowMotion, type BlockRun } from "./block-commands";
import { separateEdit } from "./edit-history";
import { collapseIndent } from "./indent-edit";
import { isList, listPart } from "./list-edit";

// A visual row may be an item in a shared list. Only unpack the affected
// wrappers; never normalise (or renumber) the rest of the document.
type Row = { node: PMNode; list?: PMNode };
const rows = (block: PMNode): Row[] => isList(block)
  ? block.content.content.map(node => ({ node, list: block }))
  : [{ node: block }];

function pack(input: Row[]) {
  const output: PMNode[] = [];
  const used = new Map<PMNode, number>();
  for (let i = 0; i < input.length;) {
    const { node, list } = input[i++];
    if (!list) {
      output.push(node);
      continue;
    }
    const group = [node];
    while (input[i]?.list === list) group.push(input[i++].node);
    const offset = used.get(list) ?? 0;
    output.push(listPart(list, offset, group));
    used.set(list, offset + group.length);
  }
  return output;
}

function hasTitle(node: PMNode) {
  return ["listItem", "taskItem", "indentGroup"].includes(node.type.name) ||
    (node.type.name === "toggle" && node.attrs.titleFirst);
}

function openBranch(node: PMNode) {
  if (node.type.name === "toggle") return node.attrs.open && node.attrs.titleFirst;
  return hasTitle(node) && node.childCount > 1;
}

// Entering a different list must retain the marker and checkbox type.
// Reuse the destination wrapper only when its type matches the moving rows.
function transfer(moving: Row[], neighbor?: PMNode) {
  const source = moving[0].list;
  if (!source) return moving;
  const list = neighbor?.type === source.type ? neighbor
    : source.childCount === moving.length ? source
    : source.type.create({ ...source.attrs, id: null, start: 1 }, source.content);
  return moving.map(({ node }) => ({ node, list }));
}

function enter(parent: PMNode, moving: Row[], up: boolean) {
  const children = parent.content.content.slice();
  const edge = up ? children.length - 1 : 1;
  const child = children[edge];
  const inner = transfer(moving, child);
  if (child && inner[0].list === child) {
    const other = rows(child);
    children.splice(edge, 1, ...pack(up ? [...other, ...inner] : [...inner, ...other]));
  } else children.splice(up ? children.length : 1, 0, ...pack(inner));
  const content = Fragment.fromArray(children);
  return parent.type.validContent(content) ? parent.copy(content) : null;
}

/** A paragraph moved between two items splits their list. On moving it
 * back out, rejoin only compatible runs at the newly exposed boundary. */
function joinLists(tr: Transaction, pos: number) {
  const { nodeBefore: a, nodeAfter: b } = tr.doc.resolve(pos);
  if (!a || !b || !isList(a) || a.type !== b.type || !canJoin(tr.doc, pos)) return;
  if (a.type.name === "orderedList" && a.attrs.start + a.childCount !== b.attrs.start) return;
  if (Object.keys(a.attrs).some(key => key !== "id" && key !== "start" && a.attrs[key] !== b.attrs[key])) return;
  tr.join(pos);
}

/** Move a row one visible step. A closed toggle is a single sibling. At the
 * edge of an open branch, reverse the same step to leave before/after it. */
export function moveRow(state: EditorState, run: BlockRun, action: "up" | "down") {
  const up = action === "up";
  const { parent, nodes, first, last } = run;
  const point = state.doc.resolve(run.from);
  if (point.parent !== parent || point.index() !== first ||
      nodes.some((n, i) => parent.maybeChild(first + i) !== n)) return null;
  const list = isList(parent) ? parent : undefined;
  const depth = point.depth - (list ? 1 : 0);
  const scope = point.node(depth);
  const start = point.index(depth);
  const end = list ? start + 1 : last + 1;
  const boundary = hasTitle(scope) ? 1 : 0;
  const local = up ? first > 0 : last + 1 < parent.childCount;
  const beside = up ? start > boundary : end < scope.childCount;
  const outsideList = list && !local;
  const adjacent = beside ? scope.child(up ? start - 1 : end) : null;
  const sibling = list && local ? parent.child(up ? first - 1 : last + 1) : adjacent;
  // Ordinary moves use a minimal two-sibling replacement, including within
  // large lists. Explicit selections of whole list containers stay whole.
  if (nodes.some(isList) || (sibling && !outsideList && !isList(sibling) && !openBranch(sibling)))
    return editBlocks(state, run, action);
  if (!sibling && (!depth || !hasTitle(scope))) return null;

  // A fresh identity locates the destination even when two rows have equal
  // content or share the same immutable node after duplication.
  const marker = nodes[0].type.create(nodes[0].attrs, nodes[0].content, nodes[0].marks);
  const moving = nodes.map((node, i) => ({ node: i ? node : marker, list }));
  const left = list ? rows(list).slice(0, first) : [];
  const right = list ? rows(list).slice(last + 1) : [];
  let from = point.posAtIndex(start, depth);
  let to = point.posAtIndex(end, depth);
  let output: PMNode[];

  if (sibling) {
    if (!list || !local) {
      if (up) { from -= sibling.nodeSize; left.unshift(...rows(sibling)); }
      else { to += sibling.nodeSize; right.push(...rows(sibling)); }
    }
    const neighbor = up ? left.pop()! : right.shift()!;
    if (openBranch(neighbor.node)) {
      const next = enter(neighbor.node, moving, up);
      if (!next) return null;
      output = pack([...left, { ...neighbor, node: next }, ...right]);
    } else {
      const order = up ? [...moving, neighbor] : [neighbor, ...moving];
      output = pack([...left, ...order, ...right]);
    }
  } else {
    const children = scope.content.content.slice();
    children.splice(start, end - start, ...pack([...left, ...right]));
    const rest = Fragment.fromArray(children);
    if (!scope.type.validContent(rest) && scope.type.name !== "indentGroup") return null;
    const branch = scope.type.name === "indentGroup" ? collapseIndent(scope, children) : scope.copy(rest);
    const outer = point.node(depth - 1);
    if (isList(outer)) {
      const at = point.index(depth - 1);
      const neighbors = rows(outer);
      neighbors[at] = { node: branch, list: outer };
      neighbors.splice(up ? at : at + 1, 0, ...transfer(moving, outer));
      output = pack(neighbors);
      from = point.before(depth - 1);
      to = point.after(depth - 1);
    } else {
      const items = pack(transfer(moving));
      output = up ? [...items, branch] : [branch, ...items];
      from = point.before(depth);
      to = point.after(depth);
    }
  }

  const a = state.doc.resolve(from), b = state.doc.resolve(to);
  const replacement = Fragment.fromArray(output);
  if (!a.sameParent(b) || !a.parent.canReplace(a.index(), b.index(), replacement)) return null;
  let destination = -1;
  replacement.descendants((node, pos) => {
    if (node === marker) destination = from + pos;
    return destination < 0 && (isList(node) || hasTitle(node));
  });
  if (destination < 0) return null;
  const tr = separateEdit(state.tr).replaceWith(from, to, replacement);
  if (sibling && isList(sibling) !== !!list && !openBranch(sibling)) {
    // Only one side loses its separator. The other side may be a
    // deliberately separate list with its own block link.
    const joinBefore = up === !!list;
    joinLists(tr, joinBefore ? from : from + replacement.size);
    destination = tr.mapping.slice(1).map(destination);
  }
  tr.setSelection(placeCaret(state, tr, run, destination));
  recordRowMotion(tr, run, destination);
  return { transaction: tr.scrollIntoView(), destination };
}

/** Swap a mixed selection with one adjacent visual row. Only its two edge
 * lists may need to split. Repacking one span avoids a series of destructive
 * partial deletes and gives the motion tracker exact old/new row pairs. */
export function moveRowGroup(
  state: EditorState, range: EditorState["selection"], up: boolean, picked?: Set<number>,
) {
  const { doc } = state;
  const { $from, $to, from, to } = range;
  const nested = $from.depth > 1 || $to.depth > 1;
  if ($from.doc !== doc ||
      (nested && (!picked || !$from.sameParent($to) || !isList($from.parent)))) return null;
  // A nested group stays among its siblings. Crossing the list edge
  // would otherwise swap a child with its parent’s title paragraph.
  const depth = nested ? $from.depth - 1 : 0;
  const scope = $from.node(depth);
  let start = $from.index(depth);
  let end = $to.index(depth) + Number($to.depth > depth);
  if (!nested && up && (!$from.depth || !$from.index())) start--;
  if (!nested && !up && (!$to.depth || $to.index() === $to.parent.childCount)) end++;
  if (start < 0 || end > scope.childCount) return null;
  const at = $from.posAtIndex(start, depth);
  const input: (Row & { pos: number })[] = [];
  let pos = at;
  for (let i = start; i < end; i++) {
    const block = scope.child(i);
    if (isList(block)) {
      block.forEach((node, offset) => input.push({ node, list: block, pos: pos + offset + 1 }));
    } else input.push({ node: block, pos });
    pos += block.nodeSize;
  }
  const first = input.findIndex(r => r.pos >= from);
  const after = input.findIndex(r => r.pos >= to);
  const last = (after < 0 ? input.length : after) - 1;
  if (first < 0 || first > last || (up ? !first : last + 1 === input.length)) return null;
  const adjacent = picked ? null : input.splice(up ? first - 1 : last + 1, 1)[0];
  if (adjacent) input.splice(up ? last : first, 0, adjacent);
  else {
    // Move each run exactly one visual row, keeping the gaps between
    // separate picks. Walk from the leading edge to avoid double swaps.
    const step = up ? -1 : 1;
    for (let i = up ? first : last; i >= first && i <= last; i -= step) {
      if (!picked?.has(input[i].pos)) continue;
      [input[i], input[i + step]] = [input[i + step], input[i]];
    }
  }
  const output = pack(input);
  const content = Fragment.fromArray(output);
  if (!scope.canReplace(start, end, content)) return null;
  const tr = separateEdit(state.tr).replaceWith(at, pos, content);
  const offsets: number[] = [];
  pos = at;
  for (const block of output) {
    if (isList(block)) block.forEach((_, offset) => offsets.push(pos + offset + 1));
    else offsets.push(pos);
    pos += block.nodeSize;
  }
  const a = first + (up ? -1 : 1), b = last + (up ? -1 : 1);
  // Reconnect the runs exposed by removing the previous separator.
  if (adjacent?.list) {
    const seam = up ? last : first;
    const left = input[seam - 1], right = input[seam + 1];
    if (left?.list && left.list !== adjacent.list && left.pos + left.node.nodeSize !== adjacent.pos)
      joinLists(tr, offsets[seam] - 1);
    if (right?.list && right.list !== adjacent.list && right.pos !== adjacent.pos + adjacent.node.nodeSize)
      joinLists(tr, tr.mapping.slice(1).map(offsets[seam + 1] - 1));
  }
  const mapping = tr.mapping.slice(1);
  const pairs = [];
  for (let i = Math.min(first, a); i <= Math.max(last, b) && pairs.length < 48; i++)
    pairs.push({ from: input[i].pos, to: mapping.map(offsets[i]) });
  tr.setMeta(rowMotion, pairs);
  const moved = picked ? input.flatMap((item, i) => picked.has(item.pos)
    ? [{ from: offsets[i], to: offsets[i] + item.node.nodeSize }] : []) : null;
  return { tr, moved, from: mapping.map(offsets[a]), to: mapping.map(offsets[b] + input[b].node.nodeSize, -1) };
}

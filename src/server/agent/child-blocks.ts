import type { RichNode } from "@/lib/blocks";
import { check, fingerprint, str } from "./common";

// The nested editor does not mint stable ids for every child. Attach a
// short revision of its top-level group to the path handed to this turn.
// A re-ordered or changed group can never silently target a different row.
const containers = new Set([
  "indentGroup",
  "xPost",
  "chatShare",
  "toggle",
  "callout",
  "blockquote",
  "columns",
  "column",
  "orderedList",
  "bulletList",
  "taskList",
  "listItem",
  "taskItem",
  "table",
  "tableRow",
  "tableHeader",
  "tableCell",
]);
const structural = new Set([
  "columns",
  "orderedList",
  "bulletList",
  "taskList",
  "table",
  "tableRow",
]);
const nested = /^child:(\d{1,6}(?:\.\d{1,6}){1,32}):([0-9a-f]{24})$/;
const stale = "Block not found or changed. Read the page again.";

export type BlockScope = {
  parent?: RichNode;
  nodes: RichNode[];
  path: number[];
};
export type Located = BlockScope & { at: number; node: RichNode };

export const childCount = (node: RichNode) =>
  containers.has(str(node.type)) ? (node.content?.length ?? 0) : 0;
const revision = (root: RichNode) => fingerprint(root).slice(0, 24);

export function blockKeys(roots: RichNode[], path: number[]) {
  const stamp = path.length ? revision(roots[path[0]]) : "";
  return (at: number) =>
    path.length
      ? `child:${path.join(".")}.${at}:${stamp}`
      : str(roots[at]?.attrs?.id) || "index_" + at;
}

export function childScope(parent: Located): BlockScope {
  check(
    childCount(parent.node) > 0 &&
      parent.node.content &&
      parent.path.length < 32,
    "Select a readable group with child blocks.",
  );
  return {
    parent: parent.node,
    nodes: parent.node.content,
    path: [...parent.path, parent.at],
  };
}

export function locate(roots: RichNode[], blockId: string): Located {
  check(blockId && blockId.length <= 512, stale);
  const match = nested.exec(blockId);
  if (!match) {
    const at = roots.findIndex(
      (node, i) => (node.attrs?.id || "index_" + i) === blockId,
    );
    check(at >= 0, stale);
    return { nodes: roots, at, node: roots[at], path: [] };
  }
  const [first, ...rest] = match[1].split(".").map(Number);
  check(roots[first] && revision(roots[first]) === match[2], stale);
  let location: Located = {
    nodes: roots,
    at: first,
    node: roots[first],
    path: [],
  };
  for (const at of rest) {
    const scope = childScope(location);
    check(scope.nodes[at], stale);
    location = { ...scope, at, node: scope.nodes[at] };
  }
  return location;
}

export function sameLevel(roots: RichNode[], start: Located, endId: unknown) {
  const end = endId === undefined ? start : locate(roots, str(endId));
  check(
    start.nodes === end.nodes && start.at <= end.at,
    "Choose siblings in forward order in the same group.",
  );
  return end.at;
}

export function bodyFrom(parent?: RichNode) {
  return parent &&
    (["indentGroup", "listItem", "taskItem"].includes(str(parent.type)) ||
      (parent.type === "toggle" && parent.attrs?.titleFirst))
    ? 1
    : 0;
}

/** Structural rows and a group's mandatory title can't accept arbitrary
 * siblings. The text inside them can still be styled or edited in place. */
export function checkSlot(scope: BlockScope, index: number) {
  check(
    !structural.has(str(scope.parent?.type)),
    "Choose a text or media block inside that row, cell or column.",
  );
  check(
    index >= bodyFrom(scope.parent),
    "Keep the title in the first position. Use replace_text or style to edit its text.",
  );
}

export function normalizeScope({ parent, nodes }: BlockScope) {
  if (!parent) return;
  if (parent.type === "indentGroup" && nodes.length === 1) {
    const [title] = nodes;
    parent.type = title.type;
    parent.attrs = { ...title.attrs, id: parent.attrs?.id ?? title.attrs?.id };
    if (title.content) parent.content = title.content;
    else delete parent.content;
    if (title.marks) parent.marks = title.marks;
    else delete parent.marks;
  } else if (!nodes.length) {
    nodes.push({ type: "paragraph" });
  }
}

export function moveWithin(
  roots: RichNode[],
  from: Located,
  before: string,
  after: string,
) {
  check(!(before && after), "Specify only one destination.");
  const target = before || after ? locate(roots, before || after) : null;
  check(
    target?.node !== from.node,
    "A block cannot be moved relative to itself.",
  );
  // Reordering ordinary rows within one list keeps the list item schema.
  const sameList =
    from.parent &&
    ["taskList", "bulletList", "orderedList"].includes(str(from.parent.type)) &&
    (!target || from.parent === target.parent);
  const destination = target ?? from;
  const index = target ? target.at + Number(Boolean(after)) : from.nodes.length;
  if (!sameList) {
    checkSlot(from, from.at);
    checkSlot(destination, index);
  }
  const path = [...from.path, from.at];
  check(
    path.some((v, i) => destination.path[i] !== v),
    "A block cannot be moved inside itself.",
  );
  from.nodes.splice(from.at, 1);
  const adjust = destination.nodes === from.nodes && index > from.at;
  destination.nodes.splice(index - Number(adjust), 0, from.node);
  normalizeScope(from);
}

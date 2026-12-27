import type { Node as PMNode, Schema } from "@tiptap/pm/model";
import type { Block, Suggestion } from "@/lib/suggestions";

const snapshots = new WeakMap<PMNode, Block>();

/** PM nodes are immutable. Reuse untouched entries when typing on long pages. */
export function captureBlock(id: string, node: PMNode): Block {
  const existing = snapshots.get(node);
  if (existing?.id === id) return existing;
  const block = {
    id, type: node.type.name, json: JSON.stringify(node.toJSON()),
    ...(node.isTextblock ? { text: node.textContent } : {}),
  };
  snapshots.set(node, block);
  return block;
}

export function restoreBlock(schema: Schema, block: Block): PMNode | null {
  if (block.json) {
    try {
      const node = schema.nodeFromJSON(JSON.parse(block.json));
      node.check();
      return node.isBlock && node.type.name === block.type ? node : null;
    } catch {
      return null;
    }
  }
  // Compatibility with sessions recorded before rich snapshots.
  const type = schema.nodes[block.type ?? "paragraph"];
  if (!type || !type.isTextblock) return null;
  return type.createAndFill(undefined, block.text ? schema.text(block.text) : null);
}

function changed(a: PMNode, b: PMNode) {
  const from = a.content.findDiffStart(b.content);
  const end = a.content.findDiffEnd(b.content);
  if (from === null || !end) return null;
  const overlap = Math.max(0, from - Math.min(end.a, end.b));
  return { from, oldTo: end.a + overlap, newTo: end.b + overlap };
}

/** After the user stops suggesting, normal edits on either side of the
 * marked range must survive rejection. Edits overlapping the proposal
 * continue to belong to it. Apply slices so marks and inline nodes survive. */
function advanceOriginal(schema: Schema, original: Block, proposal: Block, current: Block) {
  if (proposal.json === current.json && proposal.text === current.text) return original;
  const before = restoreBlock(schema, original);
  const old = restoreBlock(schema, proposal);
  const next = restoreBlock(schema, current);
  if (!before || !old || !next || old.type !== next.type || before.type !== old.type) return original;
  const proposed = changed(before, old);
  const direct = changed(old, next);
  if (!direct) {
    if (!old.sameMarkup(next) && before.sameMarkup(old))
      return captureBlock(original.id, next.copy(before.content));
    return original;
  }
  let offset = 0;
  if (proposed) {
    if (direct.from >= proposed.newTo) offset = proposed.oldTo - proposed.newTo;
    else if (direct.oldTo > proposed.from) return original;
  }
  try {
    const restored = before.replace(
      direct.from + offset, direct.oldTo + offset, next.slice(direct.from, direct.newTo),
    );
    return captureBlock(original.id, restored);
  } catch {
    // A structural change crossed an open slice. Keep the last good base.
    return original;
  }
}

export function advancePausedBase(
  schema: Schema,
  base: readonly Block[],
  pending: readonly Suggestion[],
  proposed: readonly Block[],
): Block[] {
  const edits = new Map(pending.map(edit => [edit.blockId, edit]));
  const next: Block[] = [];
  for (const block of proposed) {
    const edit = edits.get(block.id);
    if (edit?.kind === "insert") continue;
    if (edit?.kind === "replace" && edit.before && edit.after)
      next.push(advanceOriginal(schema, edit.before, edit.after, block));
    else next.push(block);
  }
  // Retain deletions at their original position until they are reviewed.
  const present = new Set(next.map(block => block.id));
  const preceding = new Map<string | undefined, Block[]>();
  let gap: Block[] = [];
  for (const block of base) {
    if (present.has(block.id)) {
      if (gap.length) preceding.set(block.id, gap);
      gap = [];
    } else if (edits.get(block.id)?.kind === "delete") gap.push(block);
  }
  if (!preceding.size) return next.concat(gap);
  return next.flatMap(block => (preceding.get(block.id) ?? []).concat(block)).concat(gap);
}

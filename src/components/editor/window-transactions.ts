import type { EditorView } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { simple, type BlockPage } from "./block-pages";
import type { DocumentParts } from "./document-parts";

export const partRead = "jarvis:part-read";

// One non-history transaction per landing. Replace only untouched references,
// from the end, so existing PM history, cursor bookmarks and plugin positions
// are mapped through the exact changes. Never dispatch while composing text.
export function hydrate(
  view: EditorView,
  parts: DocumentParts,
  runs: BlockPage[],
) {
  const { state } = view;
  const tr = state.tr;
  for (let i = runs.length - 1; i >= 0; i--) {
    const { rows } = runs[i];
    if (!rows.some(({ node }) => parts.ref(node))) continue;
    const nodes = rows.map(({ node }) => parts.resolve(node));
    if (!nodes.every((node): node is PMNode => !!node)) continue;
    const last = rows[rows.length - 1];
    tr.replaceWith(rows[0].pos, last.pos + last.node.nodeSize, nodes);
  }
  if (tr.docChanged)
    view.dispatch(
      tr
        .setMeta(partRead, true)
        .setMeta("addToHistory", false)
        .setMeta("preventUpdate", true),
    );
}

export function previewRows(group: BlockPage, parts?: DocumentParts) {
  if (!parts) return group;
  const rows = [];
  for (const row of group.rows) {
    const node = parts.resolve(row.node);
    if (!node) return;
    rows.push({ node, pos: row.pos });
  }
  return { ...group, rows };
}

// A local split, join, deletion, list conversion or multi-row paste does
// not invalidate the rest of the viewport. Follow immutable siblings across
// index shifts. Retire only the affected live runs (now native blocks).
export function reindex(groups: BlockPage[], next: PMNode, reading: boolean) {
  const offsets = new Map<PMNode, number>();
  if (!reading) next.forEach((node, _, i) => offsets.set(node, i));
  const positions: number[] = [];
  next.forEach((_, pos) => positions.push(pos));
  let changed = false;
  for (let i = groups.length - 1; i >= 0; i--) {
    const page = groups[i];
    const sameRows =
      page.live &&
      page.rows.every((row, k) => {
        const node = next.maybeChild(page.start + k);
        return (
          !!node &&
          (node === row.node ||
            (!!row.node.attrs.id &&
              row.node.attrs.id === node.attrs.id &&
              simple(node)))
        );
      });
    const start =
      reading || sameRows ? page.start : offsets.get(page.rows[0].node);
    if (
      start === undefined ||
      (!reading &&
        !sameRows &&
        page.rows.some((row, k) => next.maybeChild(start + k) !== row.node))
    ) {
      page.live = true;
      page.pinned = true;
      groups.splice(i, 1);
      changed = true;
      continue;
    }
    page.start = start;
    if (
      !reading &&
      !page.live &&
      page.first &&
      page.first.dataset.run !== String(start)
    )
      page.first.dataset.run = String(start);
    for (let k = 0; k < page.rows.length; k++) {
      const row = page.rows[k];
      row.node = next.child(start + k);
      row.pos = positions[start + k];
    }
  }
  if (!reading) groups.sort((a, b) => a.start - b.start);
  return changed;
}

import type { PageTreeNode } from "@/server/queries";
import { searchDescendants } from "./quick-find-filters";

/** Build one index from the visible tree. No destination can be a child of
 * the source, even if a parent appears after its descendants in that tree. */
export function pageDestinations(pages: readonly PageTreeNode[], source: string) {
  const blocked = searchDescendants(pages, [source]);
  blocked.add(source);
  const byId = new Map<string, PageTreeNode>();
  const children = new Map<string | null, PageTreeNode[]>();
  for (const item of pages) {
    if (blocked.has(item.id) || byId.has(item.id)) continue;
    byId.set(item.id, item);
    const row = children.get(item.parentId) ?? [];
    row.push(item);
    children.set(item.parentId, row);
  }
  return { byId, children };
}

export type DestinationRow = { node: PageTreeNode; depth: number; expandable: boolean; expanded: boolean };
export function destinationRows(
  index: ReturnType<typeof pageDestinations>, recent: readonly string[], expanded: ReadonlySet<string>, query: string,
) {
  const { byId, children } = index;
  const term = query.trim().toLowerCase();
  const matches = (page: PageTreeNode) => page.title.toLowerCase().includes(term);
  const suggested = recent.map(id => byId.get(id)).filter((item): item is PageTreeNode => !!item && !item.parentId);
  const roots = term ? [...byId.values()].filter(matches) : [...suggested, ...(children.get(null) ?? [])];
  const results: DestinationRow[] = [];
  const visited = new Set<string>();
  const queue = roots.reverse().map(node => ({ node, depth: 0 }));
  while (queue.length) {
    const { node, depth } = queue.pop()!;
    if (visited.has(node.id)) continue;
    visited.add(node.id);
    const kids = children.get(node.id);
    const open = !!kids?.length && expanded.has(node.id);
    results.push({ node, depth, expanded: open, expandable: !!kids?.length });
    if (open) for (let i = kids!.length - 1; i >= 0; i--) queue.push({ node: kids![i], depth: depth + 1 });
  }
  return results;
}

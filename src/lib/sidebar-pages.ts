import type { PageTreeNode } from "@/server/queries/workspaces";

/** Limit root pages, never their descendants. If a deep link opens a
 * different branch keep that branch visible without changing manual order. */
export function visibleBranches<T extends PageTreeNode>(
  tree: T[],
  limit: number,
  sort: "edited" | "manual",
  activeRoot: string | undefined,
  closed = false,
) {
  const roots = tree.filter((p) => !p.parentId && !p.teamspaceId);
  const hasMore = roots.length > limit;
  if (!closed && !hasMore && sort === "manual") return { tree, hasMore };
  const modified = (node: T) =>
    node.updatedAt ? new Date(node.updatedAt).getTime() : 0;
  if (sort === "edited") roots.sort((a, b) => modified(b) - modified(a));
  const shown = closed ? [] : roots.slice(0, limit);
  if (
    !closed &&
    activeRoot &&
    hasMore &&
    !shown.some((p) => p.id === activeRoot)
  ) {
    const extra = roots.find((p) => p.id === activeRoot);
    if (extra) shown.push(extra);
  }
  if (!hasMore && !closed)
    return {
      tree: [...shown, ...tree.filter((p) => p.parentId || p.teamspaceId)],
      hasMore,
    };

  const hidden = new Set(
    roots.filter((p) => !shown.includes(p)).map((p) => p.id),
  );
  const children = new Map<string, string[]>();
  for (const node of tree)
    if (node.parentId) {
      const rows = children.get(node.parentId) ?? [];
      rows.push(node.id);
      children.set(node.parentId, rows);
    }
  // A Set iterator visits new entries, and handles corrupt cycles safely.
  for (const id of hidden)
    for (const child of children.get(id) ?? []) hidden.add(child);
  return {
    tree: [
      ...shown,
      ...tree.filter((p) => (p.parentId || p.teamspaceId) && !hidden.has(p.id)),
    ],
    hasMore,
  };
}

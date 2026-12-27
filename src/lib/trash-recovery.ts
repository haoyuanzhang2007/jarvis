type DeletedNode = { id: string; parentId: string | null; deletedAt: Date | null };
export type RecoveryGroup = { deletedAt: number; ids: string[] };

/** A single delete sets the same timestamp for its live subtree. Restore the
 * selected subtree from that operation plus only the ancestors needed for its
 * original path. Independent deletions and siblings stay in Trash. */
export function recoveryGroups(nodes: readonly DeletedNode[], id: string): RecoveryGroup[] {
  const byId = new Map(nodes.map(row => [row.id, row]));
  const root = byId.get(id);
  if (!root?.deletedAt) return [];
  const deleted = root.deletedAt.getTime();
  const children = new Map<string, string[]>();
  for (const node of nodes) {
    if (!node.parentId || node.deletedAt?.getTime() !== deleted) continue;
    const branch = children.get(node.parentId) ?? [];
    branch.push(node.id);
    children.set(node.parentId, branch);
  }
  const selected = new Set<string>([id]);
  const pending = [id];
  for (let i = 0; i < pending.length; i++) {
    for (const child of children.get(pending[i]) ?? []) {
      if (selected.has(child)) return [];
      selected.add(child);
      pending.push(child);
    }
  }
  const groups = new Map([[deleted, pending]]);
  let parent = root.parentId && byId.get(root.parentId);
  while (parent && parent.deletedAt) {
    if (selected.has(parent.id)) return [];
    selected.add(parent.id);
    const stamp = parent.deletedAt.getTime();
    const ids = groups.get(stamp) ?? [];
    ids.push(parent.id);
    groups.set(stamp, ids);
    parent = parent.parentId && byId.get(parent.parentId);
  }
  return Array.from(groups, ([deletedAt, ids]) => ({ deletedAt, ids }));
}

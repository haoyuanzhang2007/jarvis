/** The two counts belong to different scopes. A row counts page-level
 * threads, and each property reports only whether it has an open thread. */
export function rowDiscussions(
  threads: readonly { propertyId: string | null }[],
) {
  const properties = new Set<string>();
  let count = 0;
  for (const { propertyId } of threads) {
    if (propertyId === null) count++;
    else if (propertyId) properties.add(propertyId);
  }
  return {
    discussed: [...properties],
    ...(count ? { discussionCount: count } : {}),
  };
}
export type RowDiscussions = ReturnType<typeof rowDiscussions>;
export function mergeRowDiscussions<
  T extends { id: string; discussed?: string[]; discussionCount?: number },
>(rows: T[], updates: ReadonlyMap<string, RowDiscussions>) {
  if (!updates.size) return rows;
  let changed = false;
  const result = rows.map((row) => {
    const badge = updates.get(row.id);
    if (!badge) return row;
    const existing = row.discussed ?? [];
    if (
      (row.discussionCount ?? 0) === (badge.discussionCount ?? 0) &&
      existing.length === badge.discussed.length &&
      existing.every((id) => badge.discussed.includes(id))
    )
      return row;
    changed = true;
    return {
      ...row,
      discussed: badge.discussed,
      discussionCount: badge.discussionCount,
    };
  });
  return changed ? result : rows;
}

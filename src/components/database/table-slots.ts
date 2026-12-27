/** A page with two tags is rendered twice. Animate and collapse each
 * occurrence separately, but select and edit the underlying page only once. */
type Row = { id: string };
type Slot<T> = { row: T; key: string; group?: string };
export function tableSlots<T extends Row>(
  rows: readonly T[],
  groups: readonly { key: string; rows: readonly T[] }[] | null,
  collapsed: Record<string, boolean>,
) {
  const slots: Slot<T>[] = groups
    ? groups.flatMap((g) =>
        collapsed[g.key] === true
          ? []
          : g.rows.map((row) => ({
              row,
              key: JSON.stringify([g.key, row.id]),
              group: g.key,
            })),
      )
    : rows.map((row) => ({ row, key: row.id }));
  return {
    slots,
    visibleRows: Array.from(
      new Map(slots.map(({ row }) => [row.id, row])).values(),
    ),
  };
}
export function slotsByGroup<T extends Row>(slots: readonly Slot<T>[]) {
  const byGroup = new Map<string, Slot<T>[]>();
  for (const item of slots) {
    if (item.group === undefined) continue;
    const list = byGroup.get(item.group) ?? [];
    list.push(item);
    byGroup.set(item.group, list);
  }
  return byGroup;
}

/** Stable, view-local positions. Never rewrite Page.position to move a filtered subset. */
export function readOrder(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > 10_000) return;
  const ids = new Set<string>();
  for (const id of value) {
    if (typeof id === "string" && /^[\w-]{1,128}$/.test(id) && !Object.hasOwn(Object.prototype, id)) ids.add(id);
  }
  if (ids.size) return [...ids];
}

export function inViewOrder<T extends { id: string }>(rows: T[], order?: readonly string[]): T[] {
  if (!order?.length) return rows;
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...rows].sort((a, b) => (rank.get(a.id) ?? order.length) - (rank.get(b.id) ?? order.length));
}

/** Only the moved rows trade places. Archived and filtered items retain their slots. */
export function replaceVisibleOrder(
  ids: readonly string[], saved: readonly string[] | undefined, next: readonly string[],
): string[] | undefined {
  const incoming = new Set(next);
  if (incoming.size !== next.length || !next.length) return;
  const all = new Set(saved);
  for (const id of ids) all.add(id);
  if (all.size > 10_000 || next.some(id => !all.has(id))) return;
  let slot = 0;
  return [...all].map(id => incoming.has(id) ? next[slot++] : id);
}

export function moveToSlot(ids: string[], dragged: string, target: string): string[] {
  const from = ids.indexOf(dragged);
  const to = ids.indexOf(target);
  if (from < 0 || to < 0 || from === to) return ids;
  const result = [...ids];
  result.splice(from, 1);
  result.splice(to, 0, dragged);
  return result;
}

export type ListLayout = { hideIcon?: boolean; wrap?: boolean; density?: "comfortable" | "compact" };

export function readListLayout(value: unknown): ListLayout | undefined {
  if (typeof value !== "object" || !value || Array.isArray(value)) return;
  const { hideIcon, wrap, density } = value as Record<string, unknown>;
  const layout: ListLayout = {};
  if (typeof hideIcon === "boolean") layout.hideIcon = hideIcon;
  if (typeof wrap === "boolean") layout.wrap = wrap;
  if (density === "comfortable" || density === "compact") layout.density = density;
  return Object.keys(layout).length ? layout : undefined;
}

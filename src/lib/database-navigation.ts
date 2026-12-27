import type { PageTreeNode } from "@/server/queries";

export type RowOpenMode = "side" | "center" | "page";
export type TabDisplay = "both" | "icon" | "text";

export function isRowOpenMode(value: unknown): value is RowOpenMode {
  return value === "side" || value === "center" || value === "page";
}

export function rowOpenMode(type: string, mode?: unknown): RowOpenMode {
  if (isRowOpenMode(mode)) return mode;
  return type === "GALLERY" || type === "CALENDAR" || type === "FEED" ? "center" : "side";
}

/** Always point to a workspace view. Do not copy a share token, other query
 * parameters, or the block fragment of a page that happened to be open. */
export function viewHref(slug: string, databaseId: string, viewId: string) {
  return "/w/" + encodeURIComponent(slug) + "/" + encodeURIComponent(databaseId)
    + "?v=" + encodeURIComponent(viewId);
}

export function resolveViewId(ids: string[], requested?: string | null, stored?: string | null) {
  if (requested && ids.includes(requested)) return requested;
  if (stored && ids.includes(stored)) return stored;
  return ids[0] ?? "";
}

export function moveView(ids: readonly string[], from: string, target: string, after: boolean): string[] {
  if (from === target || !ids.includes(from) || !ids.includes(target)) return ids.slice();
  const next = ids.filter(id => id !== from);
  next.splice(next.indexOf(target) + (after ? 1 : 0), 0, from);
  return next;
}

export function sameViews(left: readonly string[], right: readonly string[]) {
  if (left.length !== right.length) return false;
  const unique = new Set(left);
  return unique.size === left.length && right.every(id => unique.delete(id));
}

/** Keep the active tab in the strip, even if it lives at the end of the list.
 * Widths already include the inter-tab gaps and the active disclosure button. */
export function visibleViewTabs(
  widths: number[], active: number, available: number, overflowWidth: number,
) {
  if (widths.reduce((a, b) => a + b, 0) <= available) return widths.map((_, i) => i);
  if (active < 0 || active >= widths.length) return [];
  const visible = [active];
  let room = available - overflowWidth - widths[active];
  for (let i = 0; i < widths.length; i++) {
    if (i === active) continue;
    if (widths[i] > room) break;
    visible.push(i);
    room -= widths[i];
  }
  return visible.sort((a, b) => a - b);
}

export type NavigationRow = PageTreeNode & { viewId?: string };

/** Database views are links, never draggable pages. Keep the original tree
 * for page moves, recent visits, references, permissions and breadcrumbs. */
export function viewNavigationRows(tree: readonly PageTreeNode[]): NavigationRow[] {
  const databases = new Set(tree.filter(page => page.type === "DATABASE" && page.views?.length)
    .map(page => page.id));
  if (databases.size === 0) return tree.slice();
  const byParent = new Map<string, string[]>();
  for (const page of tree) {
    if (!page.parentId) continue;
    const children = byParent.get(page.parentId) ?? [];
    children.push(page.id);
    byParent.set(page.parentId, children);
  }
  const hidden = new Set<string>();
  const queue = Array.from(databases);
  for (const id of queue) {
    for (const child of byParent.get(id) ?? []) {
      if (hidden.has(child)) continue;
      hidden.add(child);
      queue.push(child);
    }
  }
  const result: NavigationRow[] = [];
  for (const page of tree) {
    if (hidden.has(page.id)) continue;
    result.push(page);
    if (!databases.has(page.id)) continue;
    page.views?.forEach((view, i) => result.push({
      id: "view:" + view.id, viewId: view.id, parentId: page.id, teamspaceId: page.teamspaceId,
      title: view.name, type: "PAGE", position: i, icon: null, isFavorite: false,
    }));
  }
  return result;
}

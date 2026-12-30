import type { PageTreeNode } from "@/server/queries/workspaces";

/**
 * A record hidden behind a database view must still be available to tabs,
 * mentions, search and navigation. Keep every authorized page in the shell.
 * Send the common fields once per row and reference parents by their index.
 * A missing (e.g. trashed) parent remains an id. Rows need not be sorted by
 * depth. The small-tree path avoids a second encode/decode for short lists.
 */
type Details = {
  icon?: string;
  coverUrl?: string;
  teamspaceId?: string;
  views?: { id: string; name: string }[];
  database?: true;
  shelf?: true;
  favorite?: true;
  edited?: number;
};
type Entry = [
  id: string,
  title: string,
  parent: number | string | null,
  position: number,
  details?: Details,
];

export type WorkspaceIndex = PageTreeNode[] | string;

export function packWorkspaceIndex(pages: PageTreeNode[]): WorkspaceIndex {
  // Navigation-only guest ancestors have neither a cover nor named views.
  if (
    pages.length < 64 ||
    pages.some(
      (page) => page.views === undefined || page.coverUrl === undefined,
    )
  ) {
    return pages;
  }
  const ordinals = new Map(pages.map(({ id }, i) => [id, i]));
  const rows = pages.map((page): Entry => {
    const {
      id,
      title,
      parentId,
      position,
      teamspaceId,
      icon,
      type,
      isFavorite,
      coverUrl,
      views,
    } = page;
    const parent =
      parentId === null ? null : (ordinals.get(parentId) ?? parentId);
    const row: Entry = [id, title, parent, position];
    if (
      icon !== null ||
      coverUrl != null ||
      teamspaceId !== null ||
      views?.length ||
      type === "DATABASE" ||
      isFavorite ||
      (page.updatedAt && parentId === null)
    ) {
      row.push({
        ...(icon !== null && { icon }),
        ...(coverUrl != null && { coverUrl }),
        ...(teamspaceId !== null && { teamspaceId }),
        ...(views?.length && {
          views: views.map(({ id, name }) => ({ id, name })),
        }),
        ...(type === "DATABASE" && { database: true }),
        ...(page.isShelf && { shelf: true }),
        ...(isFavorite && { favorite: true }),
        ...(page.updatedAt && parentId === null && { edited: new Date(page.updatedAt).getTime() }),
      });
    }
    return row;
  });
  // Flight transmits a long string as a single length-prefixed text chunk.
  return JSON.stringify(rows);
}

export function unpackWorkspaceIndex(index: WorkspaceIndex): PageTreeNode[] {
  if (typeof index !== "string") return index;
  const rows: Entry[] = JSON.parse(index);
  return rows.map(([id, title, parent, position, details]) => ({
    id,
    title,
    position,
    parentId: typeof parent === "number" ? rows[parent][0] : parent,
    icon: details?.icon ?? null,
    coverUrl: details?.coverUrl ?? null,
    teamspaceId: details?.teamspaceId ?? null,
    isFavorite: !!details?.favorite,
    ...(details?.shelf && { isShelf: true as const }),
    ...(typeof details?.edited === "number" && {updatedAt:new Date(details.edited)}),
    type: details?.database ? "DATABASE" : "PAGE",
    views: details?.views ?? [],
  }));
}

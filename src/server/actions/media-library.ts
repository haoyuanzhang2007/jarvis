"use server";

import { requireUser } from "@/lib/auth";
import { fileKeyFromUrl } from "@/lib/asset-key";
import { prisma } from "@/lib/db";
import { getWorkspaceAccess } from "@/lib/permissions";

const pageSize = 36;
const raster = ["image/jpeg", "image/png", "image/webp", "image/avif"];
const fields = { name: true, id: true, url: true } as const;

/** Uploads are scoped by a storage key even when Asset.pageId is null.
 * Listing all uploads is limited to the local workspace owner. */
export async function pictureLibraryAction(
  workspaceId: string,
  gif: boolean,
  term: string,
  after: string | null = null,
) {
  const empty = {
    items: [] as { name: string; id: string; url: string }[],
    next: null,
  };
  if (
    typeof workspaceId !== "string" ||
    !/^[\w-]{1,128}$/.test(workspaceId) ||
    typeof term !== "string" ||
    term.length > 160 ||
    typeof gif !== "boolean" ||
    (after !== null &&
      (typeof after !== "string" || !/^[\w-]{1,128}$/.test(after)))
  )
    return empty;
  const user = await requireUser();
  const access = await getWorkspaceAccess(user.id, workspaceId);
  if (access?.role !== "OWNER") return empty;
  const escapeLike = (text: string) => text.replace(/[%_\\]/g, "\\$&");
  const where = {
    url: { startsWith: "/api/files/" + escapeLike(workspaceId) + "/" },
    mimeType: { in: gif ? ["image/gif"] : raster },
    ...(term.trim()
      ? {
          name: {
            contains: escapeLike(term.trim()),
            mode: "insensitive" as const,
          },
        }
      : {}),
  };
  if (
    after &&
    !(await prisma.asset.findFirst({
      where: { ...where, id: after },
      select: { id: true },
    }))
  )
    return empty;
  const rows = await prisma.asset.findMany({
    where,
    select: fields,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: pageSize + 1,
    ...(after ? { cursor: { id: after }, skip: 1 } : {}),
  });
  const next = rows.length > pageSize ? rows[pageSize - 1].id : null;
  const items = rows
    .slice(0, pageSize)
    .filter((item) => fileKeyFromUrl(item.url, workspaceId));
  return { items, next };
}

import { rowDiscussions } from "@/lib/row-discussions";
import type { DBRow } from "@/components/database/database-types";
import { galleryBody } from "@/lib/gallery-layout";
import type { DatabaseData } from "./database";

/** The initial render, cursor windows and targeted refreshes must contain the
 * same display fields. Keep full article bodies, search text and participant
 * records on the server. Never label the author of an anonymous submission. */
export function displayRows({
  rows,
  lastEditedBy,
}: Pick<DatabaseData, "rows" | "lastEditedBy">): DBRow[] {
  return rows.map((row) => {
    const anonymous = !!row.formResponse?.anonymous;
    const creator = anonymous ? null : (row.createdBy?.name ?? null);
    return {
      id: row.id,
      title: row.title,
      icon: row.icon,
      coverUrl: row.coverUrl,
      preview: galleryBody(row.content),
      locked: row.locked,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      formResponse: row.formResponse,
      ...rowDiscussions(row.comments ?? []),
      createdByName: creator,
      lastEditedByName: anonymous ? null : (lastEditedBy[row.id] ?? creator),
      subOfId: row.subOfId,
      position: row.position,
      propertyValues: row.propertyValues.map(({ propertyId, value }) => ({
        propertyId,
        value,
      })),
    };
  });
}

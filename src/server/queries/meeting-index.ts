import { prisma } from "@/lib/db";
import type { MeetingIndexEntry } from "@/lib/meeting-index";

/** Called only for members by the workspace route and the sidebar action.
 * Read the actual blocks so renames, restores, pasted notes and Codex edits
 * cannot leave an out-of-date list. Project only the fields used by the UI. */
export async function meetingIndex(
  workspaceId: string,
  limit?: number,
): Promise<MeetingIndexEntry[]> {
  const rows = await prisma.$queryRaw<
    Array<
      Omit<MeetingIndexEntry, "createdAt" | "updatedAt" | "duration"> & {
        createdAt: Date;
        updatedAt: Date;
        duration: string | null;
      }
    >
  >`
    WITH notes AS (
      SELECT "id","title","icon","parentId","createdAt","updatedAt",
        jsonb_path_query_first("content", '$.** ? (@.type == "meetingNotes")')->'attrs' AS data
      FROM "Page"
      WHERE "workspaceId"=${workspaceId} AND "deletedAt" IS NULL AND "isArchived"=FALSE
        AND "content" @? '$.** ? (@.type == "meetingNotes")'
      ORDER BY "createdAt" DESC, "id" DESC
      LIMIT ${limit ?? null}
    )
    SELECT "id","title","icon","parentId","createdAt","updatedAt",
      LEFT(data->>'duration', 16) AS duration,
      COALESCE(LENGTH(data->>'summary')>0,FALSE) AS summarized,
      COALESCE(jsonb_typeof(data->'transcript')='array' AND data->'transcript'<>'[]'::jsonb,FALSE) AS transcribed,
      ARRAY(SELECT DISTINCT LEFT(TRIM(value #>> '{}'),60)
        FROM jsonb_path_query(data,'$.transcript[*].speaker') AS value
        WHERE jsonb_typeof(value)='string' AND TRIM(value #>> '{}')<>''
        ORDER BY 1 LIMIT 48) AS speakers
    FROM notes ORDER BY "createdAt" DESC,"id" DESC
  `;
  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    duration: Math.max(0, Math.min(359999, Number(row.duration) || 0)),
  }));
}

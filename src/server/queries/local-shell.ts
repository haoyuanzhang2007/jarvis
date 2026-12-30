import { prisma } from "@/lib/db";
import type {
  WorkspaceShellDatasets,
  ShellMeetingEvent,
} from "../workspace-shell";

type Thread = {
  id: string;
  title: string;
  pageId: string | null;
  agentId: string | null;
  updated: number;
  pin: number | null;
  unread: boolean;
};
type EventRow = Omit<ShellMeetingEvent, "start" | "end"> & {
  start: number;
  end: number | null;
};
type Row = Omit<WorkspaceShellDatasets, "meetingEvents" | "chatThreads"> & {
  unreadCount: number;
  meetingEvents: EventRow[];
  chatThreads: Thread[];
};

// One round trip on the single embedded connection. Restrict the result to
// a verified local owner, including an explicit downgrade in WorkspaceMember.
// Project bodies, milestones, messages, feed addresses and credentials never
// enter this result. The caller still uses normal per-role reads elsewhere.
export async function localOwnerShell({
  workspaceId,
  userId,
}: {
  workspaceId: string;
  userId: string;
}): Promise<{ unreadCount: number; shell: WorkspaceShellDatasets } | null> {
  const from = new Date(Date.now() - 12 * 60 * 60 * 1000);
  const [row] = await prisma.$queryRaw<Row[]>`
    SELECT
      (SELECT count(*)::int FROM "Notification" n
       WHERE n."userId"=w."ownerId" AND NOT n.read AND n."archivedAt" IS NULL
       AND n.payload -> 'workspaceId' = to_jsonb(w.id)) AS "unreadCount",
      (SELECT count(*)::int FROM "Ticket" t
       WHERE t."workspaceId"=w.id AND NOT t.archived
       AND t.status NOT IN ('done','cancelled')) AS "openTickets",
      (SELECT coalesce(json_agg(json_build_object('id', t.id, 'name', t.name, 'icon', t.icon)
         ORDER BY t."createdAt"), '[]') FROM "Teamspace" t WHERE t."workspaceId"=w.id) AS teamspaces,
      (SELECT coalesce(json_agg(json_build_object('id', p.id, 'name', p.name, 'icon', p.icon)
         ORDER BY p.position, p."createdAt"), '[]')
       FROM "Project" p WHERE p."workspaceId"=w.id) AS projects,
      (SELECT coalesce(json_agg(json_build_object('id', f.id, 'name', f.name, 'color', f.color,
            '_count', json_build_object('events', (SELECT count(*) FROM "CalendarEvent" e
              WHERE e."feedId"=f.id AND e."workspaceId"=w.id)))
         ORDER BY f."createdAt"), '[]') FROM "CalendarFeed" f
       WHERE f."workspaceId"=w.id) AS "calendarFeeds",
      (SELECT coalesce(json_agg(item), '[]') FROM (
        SELECT e.id, e.title, extract(epoch FROM e.start)*1000 AS "start",
          extract(epoch FROM e."end")*1000 AS "end", e."allDay", e.location,
          e.url, e."notesPageId", CASE WHEN f.id IS NOT NULL THEN
            json_build_object('name', f.name, 'color', f.color) END AS feed
        FROM "CalendarEvent" e LEFT JOIN "CalendarFeed" f
          ON f.id=e."feedId" AND f."workspaceId"=w.id
        WHERE e."workspaceId"=w.id AND e.start>=${from}
        ORDER BY e.start LIMIT 25
      ) item) AS "meetingEvents",
      -- Match chatIndex's independent recent and pinned limits. A very old
      -- pin still belongs on the list, but cannot evict a recent thread.
      (WITH eligible AS NOT MATERIALIZED (
        SELECT c.id,c.title,c."pageId",c."agentId",c."updatedAt",
          pin."createdAt" AS pinned,coalesce(m.unread,false) AS unread
        FROM "ChatThread" c
        LEFT JOIN "ChatMarker" m ON m."threadId"=c.id AND m."userId"=w."ownerId"
        LEFT JOIN "ChatPin" pin ON pin."threadId"=c.id AND pin."userId"=w."ownerId"
        WHERE c."workspaceId"=w.id AND c."createdById"=w."ownerId" AND m."archivedAt" IS NULL
      ), chosen AS (
        (SELECT * FROM eligible ORDER BY "updatedAt" DESC,id DESC LIMIT 101)
        UNION
        (SELECT * FROM eligible WHERE pinned IS NOT NULL ORDER BY "updatedAt" DESC,id DESC LIMIT 101)
      )
      SELECT coalesce(json_agg(json_build_object('id',id,'title',title,'pageId',"pageId",
        'agentId',"agentId",'updated',extract(epoch FROM "updatedAt")*1000,
        'pin',extract(epoch FROM pinned)*1000,'unread',unread)
        ORDER BY pinned DESC NULLS LAST,"updatedAt" DESC,id DESC), '[]') FROM chosen
      ) AS "chatThreads"
    FROM "Workspace" w WHERE w.id=${workspaceId} AND w."ownerId"=${userId}
      AND NOT EXISTS (SELECT 1 FROM "WorkspaceMember" m WHERE m."workspaceId"=w.id
        AND m."userId"=w."ownerId" AND m.role <> 'OWNER')
  `;
  if (!row) return null;
  const { unreadCount, chatThreads, meetingEvents, ...common } = row;
  return {
    unreadCount,
    shell: {
      ...common,
      chatThreads: chatThreads.map(({ updated, pin, ...thread }) => ({
        ...thread,
        updatedAt: new Date(updated),
        pinnedAt: pin === null ? null : new Date(pin),
        archivedAt: null,
        messages: [],
        page: null,
        summaryOnly: true,
      })),
      meetingEvents: meetingEvents.map(({ start, end, ...event }) => ({
        ...event,
        start: new Date(start),
        end: end === null ? null : new Date(end),
      })),
    },
  };
}

import type { DBProperty, DBView } from "@/components/database/database-types";
import { displayRows } from "./display-rows";
import { prisma } from "@/lib/db";
import type { DatabaseData } from "./database";

/** An inline source and its full page share exactly the same projection,
 * including the rule that anonymous form submissions have no author. */
export function displayDatabase(database:DatabaseData) {
  return {
    templates:database.templates, relationData:database.relationData,
    properties:database.properties.map(({id,name,type,config})=>({
      id,name,type,config:(config??null) as DBProperty["config"],
    })),
    views:database.views.map(v=>({
      id:v.id, name:v.name, type:v.type,
      responseCount:v.type==="FORM"?v._count.responses:undefined,
      config:(v.config??null) as DBView["config"],
    })),
    rows:displayRows(database),nextRowCursor:database.nextRowCursor,
    dependencyEdges:database.dependencies.map(edge=>({from:edge.blockerId,to:edge.blockedId})),
  };
}

/** Links only add a destination to the switcher. They never grant read access. */
export function attachedSourceIds(hostId: string, workspaceId: string, scope: ReadonlySet<string> | null) {
  return prisma.databaseSource.findMany({
    where: {
      hostId,
      source: { workspaceId, type: "DATABASE", deletedAt: null, isArchived: false },
      ...(scope ? { sourceId: { in: [...scope] } } : {}),
    },
    orderBy: [{ createdAt: "asc" }, { sourceId: "asc" }],
    select: { sourceId: true },
  }).then(rows => rows.map(row => row.sourceId));
}

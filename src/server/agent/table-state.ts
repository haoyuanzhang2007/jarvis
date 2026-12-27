import { IMPORT_BOUNDS } from "@/lib/assistant-table";
import { type Actor, type Tx, check } from "./common";

function withoutTime<T extends { updatedAt: Date }>(item: T) {
  const { updatedAt, ...data } = item;
  void updatedAt;
  return data;
}

/** One immutable fingerprint covers the complete imported table. This keeps
 * undo proportional to one database, not one round trip per cell. This state
 * is hashed inside the transaction and never returned in the conversation. */
export async function tableState(tx: Tx, owner: Actor, id: string) {
  const clean = {
    workspaceId: owner.workspaceId, createdById: owner.userId, deletedAt: null,
    locked: false, schemaLocked: false, comments: { none: {} }, assets: { none: {} },
    templates: { none: {} }, shareLinks: { none: {} }, permissions: { none: {} },
    suggestionSession: null, dependenciesFrom: { none: {} }, dependenciesTo: { none: {} },
  };
  const table = await tx.page.findFirst({
    where: {
      ...clean, id, type: "DATABASE", propertyValues: { none: {} },
      views: { every: { shareLinks: { none: {} } } },
      children: { every: {
        ...clean, type: "PAGE", children: { none: {} }, properties: { none: {} }, views: { none: {} },
        propertyValues: { every: { property: { databasePageId: id } } },
      } },
    },
    include: {
      properties: { orderBy: { id: "asc" }, take: IMPORT_BOUNDS.columns + 1 },
      views: { orderBy: { id: "asc" }, take: 2 },
      children: { orderBy: { id: "asc" }, take: IMPORT_BOUNDS.rows + 1 },
    },
  });
  if (!table) return null;
  const { properties, views, children, ...page } = table;
  check(children.length <= IMPORT_BOUNDS.rows && properties.length <= IMPORT_BOUNDS.columns &&
    views.length === 1, "The database has changed. Its newer data has been kept.");
  const cells = await tx.propertyValue.findMany({
    where: { property: { databasePageId: id } }, orderBy: { id: "asc" },
    take: IMPORT_BOUNDS.cells + 1,
  });
  return {
    ...page, columns: properties.map(withoutTime), views: views.map(withoutTime),
    rows: children.map(withoutTime), cells: cells.map(withoutTime),
  };
}

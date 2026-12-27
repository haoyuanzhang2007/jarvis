import { layoutOf } from "@/lib/dashboard";
import { prisma } from "@/lib/db";
import {
  applyFilterTree,
  FILTER_OPERATORS,
  type FilterNode,
  type FilterOperator,
  type QueryProperty,
} from "@/lib/database-query";
import { asObject, check, str, type AgentRun, type Args } from "./common";
import { rememberCells } from "./cell-versions";
import { resultWindow } from "./result-window";

const order = [{ position: "asc" }, { id: "asc" }] satisfies {
  position?: "asc";
  id?: "asc";
}[];
const columns = {
  id: true,
  name: true,
  type: true,
  config: true,
  position: true,
  updatedAt: true,
} as const;

async function databaseFor(run: AgentRun, args: Args) {
  const id = str(args.databaseId);
  check(!run.limit || run.limit.databases.has(id), "Database not in scope.");
  const database = await prisma.page.findFirst({
    where: {
      id,
      workspaceId: run.workspaceId,
      type: "DATABASE",
      deletedAt: null,
    },
    select: { id: true, title: true, icon: true, updatedAt: true },
  });
  check(database, "Database not found.");
  return database;
}

export async function readSchema(run: AgentRun, args: Args) {
  const database = await databaseFor(run, args);
  const where = { databasePageId: database.id };
  const [properties, views] = await Promise.all([
    prisma.property.findMany({ where, orderBy: order, select: columns }),
    prisma.databaseView.findMany({ where, orderBy: order, select: columns }),
  ]);
  const all = [
    ...properties.map((property) => ({ property })),
    ...views.map((view) => ({ view: {...view, type:layoutOf(view)} })),
  ];
  const { items, pagination } = resultWindow(
    all.slice(Number(args.offset ?? 0)),
    args,
    all.length,
  );
  const seen = pagination.part
    ? all.slice(pagination.part.offset, pagination.part.offset + 1)
    : items;
  for (const item of seen) {
    if ("property" in item)
      run.seen.set(
        "property/" + item.property.id,
        item.property.updatedAt.toISOString(),
      );
    else
      run.seen.set(
        "databaseView/" + item.view.id,
        item.view.updatedAt.toISOString(),
      );
  }
  return {
    database,
    properties: items.flatMap((item) =>
      "property" in item ? [item.property] : [],
    ),
    views: items.flatMap((item) => ("view" in item ? [item.view] : [])),
    ...pagination,
  };
}

function validateFilter(
  raw: unknown,
  fields: QueryProperty[],
  ids: Set<string>,
  depth = 0,
): FilterNode {
  const item = asObject(raw);
  check(depth <= 6, "Use a shallower filter.");
  for (const group of ["and", "or"] as const) {
    if (!Object.hasOwn(item, group)) continue;
    const parts = item[group];
    check(
      Object.keys(item).length === 1 &&
        Array.isArray(parts) &&
        parts.length > 0 &&
        parts.length <= 40,
      "Use one and/or array per group.",
    );
    const nodes = parts.map((part) =>
      validateFilter(part, fields, ids, depth + 1),
    );
    return group === "and" ? { and: nodes } : { or: nodes };
  }
  check(
    Object.keys(item).every((key) =>
      ["operator", "propertyId", "value"].includes(key),
    ),
    "Expected a filter with propertyId, operator and value.",
  );
  const label = str(item.propertyId).trim();
  const field = fields.find((field) => field.id === label);
  const matches = field
    ? [field]
    : fields.filter(
        (field) => field.name.toLowerCase() === label.toLowerCase(),
      );
  check(
    label && matches.length === 1,
    "Use a unique property id from get_database_schema.",
  );
  const propertyId = matches[0].id;
  ids.add(propertyId);
  const operator = str(item.operator) as FilterOperator;
  check(
    FILTER_OPERATORS.includes(operator),
    "Use an operator from this tool's description.",
  );
  if (["checked", "unchecked", "is_empty", "is_not_empty"].includes(operator))
    return { propertyId, operator };
  check(
    typeof item.value === "string" || typeof item.value === "number",
    "Specify a filter value.",
  );
  return { propertyId, operator, value: String(item.value) };
}

/** Local Codex can seek records outside the loaded view. Scan just the filter
 * columns in bounded batches, retaining at most one result page. Fetch the
 * remaining fields only for those rows, scoped to this database again. */
export async function readDatabaseRows(
  run: AgentRun,
  args: Args,
  signal: AbortSignal,
) {
  const database = await databaseFor(run, args);
  const databasePageId = database.id;
  const offset = Number(args.offset ?? 0);
  const size = Number(args.pageSize ?? 50);
  const rowId = str(args.rowId);
  check(
    Number.isSafeInteger(offset) &&
      offset >= 0 &&
      Number.isInteger(size) &&
      size >= 1 &&
      size <= 100,
  );
  const where = {
    workspaceId: run.workspaceId,
    parentId: database.id,
    deletedAt: null,
    ...(rowId ? { id: rowId } : {}),
  };
  let matched: string[] | undefined;
  let total: number;
  if (args.filter !== undefined) {
    check(JSON.stringify(args.filter).length <= 4800, "Use a shorter filter.");
    const properties = (await prisma.property.findMany({
      where: { databasePageId },
      select: columns,
    })) as QueryProperty[];
    const ids = new Set<string>();
    const filter = validateFilter(args.filter, properties, ids);
    matched = [];
    total = 0;
    let cursor: string | undefined;
    const batchSize = 512;
    for (;;) {
      signal.throwIfAborted();
      const batch = await prisma.page.findMany({
        where,
        orderBy: order,
        take: batchSize,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: {
          id: true,
          title: true,
          icon: true,
          propertyValues: {
            where: {
              propertyId: { in: [...ids] },
              property: { databasePageId },
            },
            select: { propertyId: true, value: true },
          },
        },
      });
      for (const row of applyFilterTree(batch, properties, [filter])) {
        if (total >= offset && matched.length < size) matched.push(row.id);
        total++;
      }
      if (batch.length < batchSize) break;
      cursor = batch[batch.length - 1].id;
    }
  } else {
    total = await prisma.page.count({ where });
  }
  signal.throwIfAborted();
  const rows = await prisma.page.findMany({
    where: { ...where, ...(matched ? { id: { in: matched } } : {}) },
    orderBy: order,
    skip: matched ? 0 : offset,
    take: size,
    select: {
      id: true,
      title: true,
      icon: true,
      updatedAt: true,
      locked: true,
      propertyValues: {
        where: { property: { databasePageId } },
        orderBy: { propertyId: "asc" },
        select: { propertyId: true, value: true },
      },
    },
  });
  check(rows.length || offset >= total, "The database changed. Query again.");
  const { items, pagination } = resultWindow(rows, args, total);
  rememberCells(run, pagination.part ? [rows[0]] : items);
  return {
    databaseId: database.id,
    title: database.title,
    rows: items,
    total,
    next_offset: pagination.nextOffset,
    ...pagination,
  };
}

import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Database row keyset pagination: the initial window returns at most
 * `rowLimit` rows plus an opaque cursor, and the next window uses the
 * `(position, id)` tuple so it neither repeats nor skips a row.
 */

const db = vi.hoisted(() => ({
  pageFindUnique: vi.fn(),
  pageFindFirst: vi.fn(),
  pageFindMany: vi.fn(),
  propertyFindMany: vi.fn(),
  viewFindMany: vi.fn(),
  templateFindMany: vi.fn(),
  dependencyFindMany: vi.fn(),
  pagedEdges: vi.fn(),
  activityFindMany: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    $queryRaw: db.pagedEdges,
    page: { findUnique: db.pageFindUnique, findMany: db.pageFindMany, findFirst: db.pageFindFirst },
    property: { findMany: db.propertyFindMany },
    databaseView: { findMany: db.viewFindMany },
    template: { findMany: db.templateFindMany },
    rowDependency: { findMany: db.dependencyFindMany },
    activity: { findMany: db.activityFindMany },
  },
}));

import { decodeCursor } from "@/lib/cursor-pagination";
import { getDatabase } from "./database";

function row(index: number) {
  return {
    id: `row-${String(index).padStart(3, "0")}`,
    title: `Row ${index}`,
    icon: null,
    subOfId: null,
    position: index * 1000,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    createdBy: { name: "Ada" },
    propertyValues: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  db.pageFindUnique.mockResolvedValue({ workspaceId: "ws-1" });
  db.propertyFindMany.mockResolvedValue([]);
  db.viewFindMany.mockResolvedValue([]);
  db.templateFindMany.mockResolvedValue([]);
  db.dependencyFindMany.mockResolvedValue([]);
  db.pagedEdges.mockResolvedValue([]);
  db.activityFindMany.mockResolvedValue([]);
});

describe("getDatabase row pagination", () => {
  it("projects only display fields for each batch and linked row", async () => {
    db.pageFindMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    db.propertyFindMany.mockResolvedValueOnce([
      { id: "link", type: "RELATION", config: { targetDatabaseId: "db-2" } },
    ]);
    db.pageFindFirst.mockResolvedValueOnce({ id: "db-2", workspaceId: "ws-1" });
    await getDatabase("db-1", null, { rowLimit: 100 });
    const [main, related] = db.pageFindMany.mock.calls.map(([q]) => q);
    const propertyValues = { select: { propertyId: true, value: true } };
    expect(main.select).toMatchObject({ propertyValues, content: true, subOfId: true });
    expect(main.select).not.toHaveProperty("searchText");
    expect(related.select).toEqual({ propertyValues, id: true, title: true, icon: true });
    expect(related.where).toMatchObject({ parentId: "db-2", workspaceId: "ws-1" });
  });

  it("reads just the requested full-page row and no sibling templates", async () => {
    db.pageFindMany.mockResolvedValueOnce([row(201)]);
    const page = await getDatabase("db-1", null, { rowId: "row-201" });
    expect(db.pageFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { parentId: "db-1", workspaceId: "ws-1", deletedAt: null, id: "row-201" },
    }));
    expect(page.rows.map(item => item.id)).toEqual(["row-201"]);
    expect(db.templateFindMany).not.toHaveBeenCalled();
    expect(db.dependencyFindMany).not.toHaveBeenCalled();
    expect(db.pagedEdges).not.toHaveBeenCalled();
  });

  it("checks both ends of cross-window dependencies without re-fetching the schema", async () => {
    db.pageFindMany.mockResolvedValueOnce([row(145)]);
    const scope = new Set(["db-1", "row-145", "row-022"]);
    const edge = { blockerId: "row-022", blockedId: "row-145" };
    db.pagedEdges.mockResolvedValueOnce([edge]);
    const page = await getDatabase("db-1", scope, { rowsOnly: true, rowLimit: 500 });
    const endpoint = {
      workspaceId: "ws-1", parentId: "db-1", deletedAt: null, id: { in: [...scope] },
    };
    expect(db.pageFindMany.mock.calls[0][0]).toMatchObject({ where: endpoint, take: 501 });
    const [strings, from, to, filter, ...scopeArgs] = db.pagedEdges.mock.calls[0];
    const sql = strings.join("?");
    expect(sql).toContain('("blockerId" = ANY(?::text[]) OR "blockedId" = ANY(?::text[]))');
    expect(from).toEqual(["row-145"]);
    expect(to).toEqual(from);
    expect(filter.values).toEqual([[...scope], [...scope]]);
    expect(filter.sql).toContain('AND "blockerId" = ANY(?::text[])');
    expect(filter.sql).toContain('AND "blockedId" = ANY(?::text[])');
    for (const [alias, key] of [["a", "blockerId"], ["b", "blockedId"]]) {
      expect(sql).toContain('JOIN "Page" ' + alias + ' ON ' + alias + '."id" = e."' + key + '"');
      expect(sql).toContain(alias + '."workspaceId" = ? AND ' + alias + '."parentId" = ? AND ' + alias + '."deletedAt" IS NULL');
    }
    expect(scopeArgs).toEqual(["ws-1", "db-1", "ws-1", "db-1"]);
    expect(page.dependencies).toEqual([edge]);
    for (const fn of [db.propertyFindMany, db.viewFindMany, db.templateFindMany]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it("returns the first window and a (position, id) cursor", async () => {
    db.pageFindMany.mockResolvedValueOnce(
      Array.from({ length: 101 }, (_, index) => row(index)),
    );

    const page = await getDatabase("db-1", null, { rowLimit: 100 });

    const [, from, to, filter] = db.pagedEdges.mock.calls[0];
    expect(from).toEqual(page.rows.map(r => r.id));
    expect(to).toEqual(from);
    expect(filter.sql).toBe("");
    expect(page.rows).toHaveLength(100);
    expect(page.rows[0].id).toBe("row-000");
    expect(page.rows[99].id).toBe("row-099");
    expect(page.nextRowCursor).toBeTruthy();
    expect(decodeCursor(page.nextRowCursor!)).toEqual({
      key: 99_000,
      tiebreaker: "row-099",
    });

    const args = db.pageFindMany.mock.calls[0][0];
    expect(args.take).toBe(101);
    expect(args.orderBy).toEqual([{ position: "asc" }, { id: "asc" }]);
    expect(args.where).toMatchObject({
      parentId: "db-1",
      workspaceId: "ws-1",
      deletedAt: null,
    });
  });

  it("feeds the cursor into the strict (position, id) boundary", async () => {
    db.pageFindMany.mockResolvedValueOnce(
      Array.from({ length: 101 }, (_, index) => row(index)),
    );
    const first = await getDatabase("db-1", null, { rowLimit: 100 });
    db.pageFindMany.mockResolvedValueOnce([row(100)]);

    const next = await getDatabase("db-1", null, {
      rowLimit: 100,
      rowCursor: first.nextRowCursor,
    });

    expect(next.nextRowCursor).toBeNull();
    expect(next.rows.map((entry) => entry.id)).toEqual(["row-100"]);
    const args = db.pageFindMany.mock.calls[1][0];
    expect(args.where.OR).toEqual([
      { position: { gt: 99_000 } },
      { position: 99_000, id: { gt: "row-099" } },
    ]);
  });

  it("keeps the historical unbounded read when no limit is supplied", async () => {
    db.pageFindMany.mockResolvedValueOnce([row(0), row(1)]);
    const page = await getDatabase("db-1");
    expect(page.rows).toHaveLength(2);
    expect(page.nextRowCursor).toBeNull();
    expect(db.pageFindMany.mock.calls[0][0].take).toBeUndefined();
  });
});

describe("targeted row refresh",()=>{
  it("retains workspace, parent and guest scope without loading schema or relations",async()=>{
    db.pageFindMany.mockResolvedValueOnce([row(145)]);
    const result=await getDatabase("db-1",new Set(["db-1","row-145"]),{refreshRowIds:["row-145","not-shared"]});
    expect(db.pageFindMany.mock.calls[0][0].where).toEqual({
      parentId:"db-1",workspaceId:"ws-1",deletedAt:null,id:{in:["row-145"]},
    });
    expect(result.rows.map(r=>r.id)).toEqual(["row-145"]);
    for(const fn of [db.viewFindMany,db.templateFindMany,db.propertyFindMany,db.dependencyFindMany,db.pagedEdges])expect(fn).not.toHaveBeenCalled();
  });
  it("omits raw bodies, search material and authors of anonymous responses in all windows",async()=>{
    const {displayRows}=await import("./display-rows");
    db.pageFindMany.mockResolvedValueOnce([{...row(161),formResponse:{anonymous:true,viewId:"form"},
      content:{type:"doc",content:[{type:"paragraph",content:[{type:"text",text:"preview"}]}]},
      searchText:"private-index",createdById:"actor",comments:[{propertyId:"status"},{propertyId:null}],
      propertyValues:[{id:"skip",propertyId:"status",value:0}]},row(162)]);
    db.activityFindMany.mockResolvedValueOnce([{targetId:"row-161",actor:{name:"Clare"}}]);
    const result=displayRows(await getDatabase("db-1",null,{refreshRowIds:["row-161","row-162"]}));
    expect(result[0]).toMatchObject({createdByName:null,lastEditedByName:null,discussed:["status"],discussionCount:1,propertyValues:[{propertyId:"status",value:0}]});
    expect(result[0].preview).toBeDefined();
    for(const key of ["createdBy","createdById","searchText","comments","content"])expect(result[0]).not.toHaveProperty(key);
    expect(result[1].lastEditedByName).toBe("Ada");
  });
});

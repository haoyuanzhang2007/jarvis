import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SEARCH_FILTERS } from "@/lib/quick-find-filters";
import { findInWorkspace, searchFilterSchema } from "./quick-find";

const db = vi.hoisted(() => ({ list: vi.fn(), search: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { page: { findMany: db.list } } }));
vi.mock("./search", () => ({ searchPages: db.search }));

describe("quick find server search", () => {
  beforeEach(() => { vi.resetAllMocks(); });

  it("rejects unexpected search keys, unbounded ids and inverted ranges", () => {
    for (const invalid of [
      { order: "madeUp" }, { where: {} }, { parents: Array(120).fill("p") },
      { date: { field: "updatedAt", from: 4, until: 3 } },
    ]) expect(searchFilterSchema.safeParse({ ...DEFAULT_SEARCH_FILTERS, ...invalid }).success).toBe(false);
  });

  it("keeps the original full-text engine and guest scope for ordinary searches", async () => {
    const scope = new Set(["p"]);
    db.search.mockResolvedValue([{ id: "p", snippet: "Excerpt" }]);
    const result = await findInWorkspace("ws", "Query", scope, DEFAULT_SEARCH_FILTERS);
    expect(db.search).toHaveBeenCalledWith("ws", "Query", scope, { take: 50 });
    expect(result[0].snippet).toEqual("Excerpt");
    expect(db.list).not.toHaveBeenCalled();
  });

  it("resolves parents in scope, then applies dates and authors to the actual hits", async () => {
    db.list.mockResolvedValueOnce([{ id: "p", parentId: null }, { id: "r", parentId: "p" }])
      .mockResolvedValueOnce([{ id: "r" }]);
    db.search.mockResolvedValue([]);
    await findInWorkspace("ws", "x", new Set(["p", "r"]), {
      ...DEFAULT_SEARCH_FILTERS, parents: ["p"], authors: ["owner"], teams: ["team"],
      date: { field: "updatedAt", from: 10, until: 20 },
    });
    expect(db.list.mock.calls[0][0].where).toEqual({ workspaceId: "ws", deletedAt: null, id: { in: ["p", "r"] } });
    expect(db.list.mock.calls[1][0].where).toEqual({
      workspaceId: "ws", deletedAt: null, id: { in: ["r"] },
      createdById: { in: ["owner"] }, teamspaceId: { in: ["team"] },
      updatedAt: { gte: new Date(10), lt: new Date(20) },
    });
    expect(db.search.mock.calls[0][2]).toEqual(new Set(["r"]));
  });

  it("keeps empty scopes empty and only fetches metadata for title-only search", async () => {
    db.list.mockResolvedValue([]);
    await findInWorkspace("ws", "q", new Set(), { ...DEFAULT_SEARCH_FILTERS, parents: ["p"] });
    expect(db.search).not.toHaveBeenCalled();
    await findInWorkspace("ws", "q", new Set(["p"]), { ...DEFAULT_SEARCH_FILTERS, titleOnly: true, order: "createdAsc" });
    expect(db.list.mock.calls[1][0]).toMatchObject({
      where: { id: { in: ["p"] }, title: { contains: "q", mode: "insensitive" } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    expect(db.list.mock.calls[1][0].select.content).toBeUndefined();
    expect(db.search).not.toHaveBeenCalled();
  });
});

describe("full search result windows", () => {
  beforeEach(() => { vi.resetAllMocks(); });
  it("scopes database hits before paging, including beyond the first 50", async () => {
    db.list.mockResolvedValueOnce([{id:"db"}]);
    db.search.mockResolvedValueOnce([]);
    await findInWorkspace("ws","field",new Set(["db","p"]),DEFAULT_SEARCH_FILTERS,
      {take:51, offset:50, type:"database"});
    expect(db.list.mock.calls[0][0].where).toEqual({
      workspaceId:"ws",deletedAt:null,id:{in:["db","p"]},type:"DATABASE",
    });
    expect(db.search).toHaveBeenCalledWith("ws","field",new Set(["db"]),
      {take:51,offset:50,includeBlocks:true});
  });
  it("pages a title match without disclosing its search mirror", async () => {
    db.list.mockResolvedValueOnce([{id:"b",title:"record",searchText:"x".repeat(300)+"record"}]);
    const page = await findInWorkspace("ws","record",null,{...DEFAULT_SEARCH_FILTERS,titleOnly:true},
      {take:51,offset:50,type:"page"});
    expect(db.list.mock.calls[0][0]).toMatchObject({
      take:51,skip:50,where:{type:"PAGE",deletedAt:null,title:{contains:"record", mode:"insensitive"}},
    });
    expect(page[0]).not.toHaveProperty("searchText");
    expect(page[0].snippet).toContain("record");
    expect(page[0].snippet.length).toBeLessThan(100);
  });
  it("keeps unrelated types out and filters parents before page types", async () => {
    expect(await findInWorkspace("ws","doc",null,DEFAULT_SEARCH_FILTERS,{take:51,offset:0,type:"ticket"})).toEqual([]);
    expect(db.list).not.toHaveBeenCalled();
    db.list.mockResolvedValueOnce([{id:"db",parentId:null},{id:"p",parentId:"db"}]).mockResolvedValueOnce([]);
    await findInWorkspace("ws","",null,{...DEFAULT_SEARCH_FILTERS,parents:["db"]},{take:51,offset:0,type:"page"});
    expect(db.list.mock.calls[0][0].where).not.toHaveProperty("type");
    expect(db.list.mock.calls[1][0].where).toMatchObject({type:"PAGE",id:{in:["p"]}});
  });
});

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAncestorTrail } from "./workspaces";

const db = vi.hoisted(() => ({ query: vi.fn(), page: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { $queryRaw: db.query, page: { findUnique: db.page } } }));

describe("document breadcrumb reads", () => {
  const pg = new PGlite();
  beforeAll(async () => {
    await pg.exec(`
      CREATE TABLE "Page" (id text PRIMARY KEY, title text, "parentId" text, "workspaceId" text, "deletedAt" timestamp);
      INSERT INTO "Page" VALUES
        ('root', 'Root', NULL, 'ws', NULL),
        ('mid', 'Folder', 'root', 'ws', NULL),
        ('other', 'Private', 'root', 'elsewhere', NULL),
        ('trash', 'Gone', 'root', 'ws', now()),
        ('orphan', 'Orphan', 'other', 'ws', NULL),
        ('a', 'A', 'b', 'ws', NULL),
        ('b', 'B', 'a', 'ws', NULL);
      INSERT INTO "Page" SELECT 'p' || n, 'Item', 'p' || (n+1), 'ws', NULL FROM generate_series(1, 60) n;
    `);
  }, 30000);
  afterAll(() => pg.close());
  beforeEach(() => {
    vi.resetAllMocks();
    db.query.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.reduce((text, next, i) => text + "$" + i + next);
      return (await pg.query(sql, values)).rows;
    });
  });

  it("resolves the path in root-first order in one read", async () => {
    expect(await getAncestorTrail("ws", "leaf", "mid")).toEqual([
      { id: "root", title: "Root" }, { id: "mid", title: "Folder" },
    ]);
    expect(db.page).not.toHaveBeenCalled();
    expect(db.query).toHaveBeenCalledOnce();
  });
  it("skips reads for root pages and self references", async () => {
    expect(await getAncestorTrail("ws", "root", null)).toEqual([]);
    expect(await getAncestorTrail("ws", "a", "a")).toEqual([]);
    expect(db.query).not.toHaveBeenCalled();
    expect(db.page).not.toHaveBeenCalled();
  });
  it("stops at foreign, absent or deleted ancestors", async () => {
    for (const id of ["other", "missing", "trash"]) {
      expect(await getAncestorTrail("ws", "leaf", id)).toEqual([]);
    }
    expect(await getAncestorTrail("ws", "leaf", "orphan")).toEqual([{ id: "orphan", title: "Orphan" }]);
  });
  it("cuts off cycles before the current page or a duplicate and caps long chains", async () => {
    expect(await getAncestorTrail("ws", "a", "b")).toEqual([{ id: "b", title: "B" }]);
    expect((await getAncestorTrail("ws", "leaf", "b")).map(p => p.id)).toEqual(["a", "b"]);
    expect(await getAncestorTrail("ws", "leaf", "p1")).toHaveLength(50);
  });
  it("scopes the initial lookup if the parent is unknown", async () => {
    db.page.mockResolvedValueOnce({ parentId: "root" });
    expect(await getAncestorTrail("ws", "mid")).toEqual([{ id: "root", title: "Root" }]);
    expect(db.page).toHaveBeenCalledWith({ where: { id: "mid", workspaceId: "ws", deletedAt: null }, select: { parentId: true } });
  });
});

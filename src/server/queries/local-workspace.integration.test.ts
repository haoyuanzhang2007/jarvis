import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { getWorkspaceAccess } from "@/lib/permissions";
import { packWorkspaceIndex } from "@/lib/workspace-index";
import { embeddedDatabase } from "../testing/embedded";
import { localOwnerNavigation } from "./local-workspace";
import { getFavorites, getPageTree, getWorkspaceBySlug } from "./workspaces";

const ctx = vi.hoisted(() => ({ db: null as PrismaClient | null }));
vi.mock("@/lib/db", () => ({
  get prisma() {
    if (!ctx.db) throw Error("Missing test database");
    return ctx.db;
  },
}));
vi.mock("@/lib/local-mode", () => ({ localMode: () => true }));

describe("desktop workspace render reads", () => {
  const owner = { userId: "owner", workspaceId: "main" };
  let instance: Awaited<ReturnType<typeof embeddedDatabase>>;
  beforeAll(async () => {
    instance = await embeddedDatabase();
    const db = ctx.db = instance.client;
    await db.user.createMany({ data: ["owner", "member", "guest", "other"].map(id => ({
      id, name: id, email: id + "@example.invalid", passwordHash: "!",
    })) });
    await db.workspace.create({
      data: { id: "main", slug: "main", name: "Main", ownerId: "owner",
        members: { create: [
          { userId: "owner", role: "OWNER" }, { userId: "member", role: "MEMBER" },
          { userId: "guest", role: "GUEST" },
        ] } },
    });
    await db.workspace.create({
      data: { id: "limited", slug: "limited", name: "Limited", ownerId: "owner",
        members: { create: { userId: "owner", role: "GUEST" } } },
    });
    await db.workspace.createMany({ data: [
      { id: "second", slug: "second", name: "Second", ownerId: "owner" },
      { id: "foreign", slug: "foreign", name: "Foreign", ownerId: "other" },
    ] });
    const base = { workspaceId: "main", createdById: "owner", createdAt: new Date("2026-12-05") };
    await db.teamspace.create({ data: { id: "team", name: "Team", workspaceId: "main" } });
    await db.page.createMany({ data: [
      { ...base, id: "table", type: "DATABASE", icon: "🌙", title: "A table", teamspaceId: "team" },
      { ...base, id: "gone", deletedAt: new Date() },
      { ...base, id: "detached", parentId: "gone", position: -0.01 },
      { ...base, id: "secret", workspaceId: "foreign", title: "Private title" },
      { ...base, id: "limited", workspaceId: "limited", title: "Restricted title" },
      { ...base, id: "solo", workspaceId: "second" },
      ...Array.from({ length: 120 }, (_, i) => ({
        ...base, id: "row-" + i, parentId: "table", title: "海浪🌊 " + i, position: (i % 5) / 10,
        coverUrl: "cover-" + i, isFavorite: i % 5 === 0, content: { secret: "Body" },
      })),
    ] });
    await db.databaseView.createMany({ data: ["a", "c", "b"].map(id => ({
      databasePageId: "table", id, name: "View " + id, position: id === "c" ? -1 : 0,
      config: { secret: "private config" },
    })) });
    await db.favorite.createMany({ data: [
      { id: "f3", userId: "owner", pageId: "table" },
      { id: "f1", userId: "owner", pageId: "row-7" },
      { id: "f2", userId: "member", pageId: "row-9" },
      { id: "f4", userId: "owner", pageId: "secret" },
      { id: "f5", userId: "owner", pageId: "gone" },
    ] });
  }, 30_000);
  afterAll(async () => { await instance?.close(); });

  it("resolves the same effective roles as getWorkspaceAccess, including downgraded owners", async () => {
    for (const slug of ["main", "second", "limited", "foreign", "missing"]) {
      const workspace = await getWorkspaceBySlug(slug);
      for (const id of ["owner", "other", "guest", "member", "unknown"]) {
        const access = await getWorkspaceAccess(id, slug);
        expect(await getWorkspaceBySlug(slug, id)).toEqual(access
          ? { ...workspace, viewerRole: access.role } : null);
      }
    }
  });
  it("retains the exact tree, view ordering, timestamps and independent favorite list", async () => {
    for (const workspaceId of ["main", "second"]) {
      const [tree, favorites] = await localOwnerNavigation({ ...owner, workspaceId });
      const expected = await getPageTree(workspaceId, null);
      expect(tree).toEqual(expected);
      expect(packWorkspaceIndex(tree)).toEqual(packWorkspaceIndex(expected));
      expect(favorites).toEqual(await getFavorites(owner.userId, workspaceId, null));
      expect(JSON.stringify([tree, favorites])).not.toMatch(/private config|Body|Private title/);
    }
  });
  it("marks only the backing database even when an ordinary one has the same name", async () => {
    const db=ctx.db!;
    const base={workspaceId:"main", createdById:"owner",type:"DATABASE" as const,title:"收藏的资料"};
    await db.page.create({data:{...base,id:"other-table"}});
    await db.page.create({data:{...base,id:"shelf-table",properties:{create:{
      type:"TEXT",name:"标题",config:{jarvisShelf:"title"}
    }}}});
    const [tree]=await localOwnerNavigation(owner);
    expect(tree.filter(x=>x.isShelf).map(x=>x.id)).toEqual(["shelf-table"]);
    expect(tree.some(x=>x.id==="other-table")).toBe(true);
  });
  it("never supplies the unrestricted navigation to another actor or a restricted owner", async () => {
    for (const userId of ["member", "guest", "other", "unknown"])
      expect(await localOwnerNavigation({ ...owner, userId })).toEqual([[], []]);
    for (const workspaceId of ["limited", "foreign", "missing"])
      expect(await localOwnerNavigation({ ...owner, workspaceId })).toEqual([[], []]);
  });
});

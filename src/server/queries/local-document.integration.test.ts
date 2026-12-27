import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { embeddedDatabase } from "../testing/embedded";
import { localOwnerDocument } from "./local-document";
import { getPageDetail } from "./workspaces";

const ctx = vi.hoisted(() => ({ db: null as PrismaClient | null }));
vi.mock("@/lib/db", () => ({
  get prisma() {
    if (!ctx.db) throw Error("Missing test database");
    return ctx.db;
  },
}));

describe("desktop owner document snapshot", () => {
  let instance: Awaited<ReturnType<typeof embeddedDatabase>>;
  beforeAll(async () => {
    instance = await embeddedDatabase();
    const db = ctx.db = instance.client;
    await db.user.createMany({ data: ["owner", "member", "other"].map(id => ({
      id, name: id, email: id + "@example.invalid", passwordHash: "!",
    })) });
    await db.workspace.create({
      data: { id: "ws", slug: "ws", name: "Test", ownerId: "owner",
        members: { create: [{ userId: "owner", role: "OWNER" }, { userId: "member", role: "MEMBER" }] } },
    });
    await db.workspace.create({ data: { id: "second", slug: "second", name: "Second",
      ownerId: "member", members: { create: { userId: "owner", role: "MEMBER" } } } });
    await db.workspace.create({ data: { id: "secret", slug: "secret", name: "Private", ownerId: "other" } });
    await db.teamspace.createMany({ data: ["ws", "secret"].map(workspaceId => ({
      id: "team-" + workspaceId, workspaceId, name: workspaceId, icon: "🍐",
    })) });
    const base = { workspaceId: "ws", createdById: "member" };
    await db.page.create({ data: { ...base, id: "table", type: "DATABASE" } });
    await db.page.createMany({ data: [
      { ...base, id: "doc", title: "Summary", icon: "🎒", locked: true, smallText: true,
        lineSpacing: "normal", content: { type: "doc", content: [{ type: "paragraph" }] } },
      { ...base, id: "commented" }, { ...base, id: "deleted", deletedAt: new Date() },
      { ...base, id: "row", parentId: "table" },
      { ...base, id: "private", workspaceId: "secret" },
    ] });
    await db.comment.create({ data: { pageId: "commented", body: "hi", authorId: "owner" } });
    await db.pageVersion.create({ data: {
      id: "version", title: "Earlier", pageId: "doc", createdById: "owner",
      content: { type: "doc", text: "old version body" },
      summary: "Edited", origin: { kind: "editor" },
    } });
    await db.pageSuggestionSession.create({ data: { pageId: "doc", base: { type: "doc" } } });
    await db.pageFollow.create({ data: { pageId: "doc", userId: "owner" } });
  }, 30_000);
  afterAll(async () => { await instance?.close(); });

  it("matches canonical document fields and returns only the visible directory", async () => {
    const snapshot = await localOwnerDocument("ws", "doc", "owner");
    expect(snapshot?.page).toEqual(await getPageDetail("doc"));
    expect(snapshot?.following).toBe(true);
    expect(snapshot?.userWorkspaces).toEqual([{ id: "second", name: "Second", slug: "second" }]);
    expect(snapshot?.teamspaces).toEqual([{ id: "team-ws", name: "ws", icon: "🍐" }]);
    expect(snapshot?.members.map(m => m.id).sort()).toEqual(["member", "owner"]);
    expect(JSON.stringify(snapshot)).not.toMatch(/old version body|secret|@example/);
  });
  it("recognizes a database parent without reading every database", async () => {
    const snapshot = await localOwnerDocument("ws", "row", "owner");
    expect(snapshot?.parentDatabase).toBe(true);
    expect(snapshot?.following).toBe(false);
    expect(snapshot?.page).toEqual(await getPageDetail("row"));
  });
  it("leaves discussions, databases and trash on their full routes", async () => {
    for (const id of ["commented", "deleted", "table", "missing"])
      expect(await localOwnerDocument("ws", id, "owner")).toBeNull();
  });
  it("cannot cross workspace or actor boundaries", async () => {
    expect(await localOwnerDocument("ws", "private", "owner")).toBeNull();
    expect(await localOwnerDocument("secret", "private", "owner")).toBeNull();
    expect(await localOwnerDocument("ws", "doc", "member")).toBeNull();
    expect(await localOwnerDocument("ws", "doc", "other")).toBeNull();
  });
});

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { embeddedDatabase } from "../testing/embedded";
import { localDocumentParts, localOwnerDocument } from "./local-document";
import { getAncestorTrail, getPageDetail } from "./workspaces";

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
      { ...base, id: "private", workspaceId: "secret", title: "Forbidden title" },
      { ...base, id: "child", parentId: "row", title: "Child" },
      { ...base, id: "orphan", parentId: "private" },
      { ...base, id: "hidden", parentId: "deleted" },
      { ...base, id: "cycle-a", parentId: "cycle-b" },
      { ...base, id: "cycle-b", parentId: "cycle-a" },
      ...Array.from({ length: 53 }, (_, i) => ({
        ...base, id: "depth-" + i, parentId: i === 0 ? null : "depth-" + (i - 1),
      })),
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
  it("matches the scoped breadcrumb path for nested pages, cycles, depth and visibility boundaries", async () => {
    for (const id of ["doc", "row", "child", "orphan", "hidden", "cycle-a", "depth-52"]) {
      const snapshot = await localOwnerDocument("ws", id, "owner");
      expect(snapshot?.breadcrumbTrail).toEqual(await getAncestorTrail("ws", id));
      expect(snapshot?.parentDatabase).toBe(id === "row");
    }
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

  it("projects imported rows without changing the original or trusting duplicate IDs", async () => {
    const db = instance.client;
    const content = {type:"doc", content:Array.from({length:270}, (_,i) => ({
      type:"paragraph", content:[{type:"text", text:"Import " + i}],
    }))};
    await db.page.create({data:{id:"anonymous",workspaceId:"ws",createdById:"owner",content}});
    const value = (await localOwnerDocument("ws", "anonymous", "owner"))!;
    expect(value.directory?.slots[0]).toEqual([null, expect.any(Number)]);
    const parts = await localDocumentParts("ws","anonymous","owner",value.directory!.revision,1,2);
    expect(parts.flatMap(part => part.body)).toEqual(content.content.slice(128));
    expect((await db.page.findUniqueOrThrow({where:{id:"anonymous"}})).content).toEqual(content);
    const duplicates = content.content.map(row => ({...row, attrs:{id:"duplicate"}}));
    await db.page.update({where:{id:"anonymous"},data:{content:{type:"doc",content:duplicates}}});
    expect((await localOwnerDocument("ws","anonymous","owner"))?.directory).toBeNull();
  });

  it("streams a bounded mixed outline without scattering placeholders between headings", async () => {
    const db = instance.client;
    const mixed = (count: number, text = "x") => ({
      type: "doc",
      content: Array.from({ length: count }, (_, i) => i % 2 ? {
        type: "paragraph", content: [{ type: "inlineMath", attrs: { latex: text } }],
      } : {
        type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Section " + i }],
      }),
    });
    const content = mixed(512);
    await db.page.create({ data: { id: "mixed", workspaceId: "ws", createdById: "owner", content } });
    const read = () => localOwnerDocument("ws", "mixed", "owner");
    const snapshot = await read();
    expect(snapshot?.page.content).toEqual(content);
    expect(snapshot?.directory).toBeNull();
    expect(await localOwnerDocument("ws", "mixed", "member")).toBeNull();
    expect(await localOwnerDocument("secret", "mixed", "owner")).toBeNull();

    // A small on-disk representation is not a bound on transferred JSON.
    for (const large of [mixed(1026), mixed(600, "x".repeat(1800))]) {
      await db.page.update({ where: { id: "mixed" }, data: { content: large } });
      const indexed = await read();
      expect(indexed?.directory?.count).toBe(large.content.length);
      expect(indexed?.page.content).toEqual({ ...large, content: large.content.slice(0, 128) });
    }
  });

  it("reads a prefix, then just the requested ranges of one authorized revision", async () => {
    const db = instance.client;
    const rows = Array.from({ length: 650 }, (_, i) => ({
      type: i === 500 ? "heading" : "paragraph", attrs: { id: "id_" + i },
      content: [{ type: "text", text: "private_row_" + i + "_end" }],
    }));
    const content = { type: "doc", content: rows };
    await db.page.create({ data: { id: "parts", workspaceId: "ws", createdById: "owner", content } });
    const first = (await localOwnerDocument("ws", "parts", "owner"))!;
    expect(first.page.content).toEqual({ type: "doc", content: rows.slice(0,128) });
    expect(first.directory!.count).toBe(650);
    expect(first.directory!.slots[500-128]).toEqual(rows[500]);
    expect(JSON.stringify(first)).not.toContain("private_row_400_end");
    const rev = first.directory!.revision;
    const read = (actor = "owner", ws = "ws") => localDocumentParts(ws,"parts",actor,rev,3,2);
    expect(await read()).toEqual([{part:3,body:rows.slice(384,512)}, {part:4,body:rows.slice(512,640)}]);
    expect(await read("member")).toEqual([]);
    expect(await read("owner","secret")).toEqual([]);
    await db.page.update({where:{id:"parts"}, data:{title:"Renamed"}});
    expect((await read()).length).toBe(2);
    const ids = () => db.$queryRaw<{part:number; physical:string}[]>`SELECT part,ctid::text AS physical FROM "DocumentPart" WHERE "pageId"='parts' ORDER BY part`;
    const before = await ids();
    rows[410].content[0].text = "revised";
    await db.page.update({where:{id:"parts"}, data:{content}});
    expect(await read()).toEqual([]);
    expect((await ids()).filter((r,i)=>r.physical!==before[i].physical).map(r=>r.part)).toEqual([3]);
    const second = (await localOwnerDocument("ws", "parts", "owner"))!;
    const readTail=()=>localDocumentParts("ws","parts","owner",second.directory!.revision,5,1);
    expect((await readTail())[0].body).toEqual(rows.slice(640));
    await db.page.update({where:{id:"parts"},data:{deletedAt:new Date()}});
    expect(await readTail()).toEqual([]);
    await db.page.update({where:{id:"parts"},data:{deletedAt:null,content:{type:"doc",content:rows.slice(0,12)}}});
    expect(await ids()).toEqual([]);
    expect((await localOwnerDocument("ws","parts","owner"))?.directory).toBeNull();
  });
});

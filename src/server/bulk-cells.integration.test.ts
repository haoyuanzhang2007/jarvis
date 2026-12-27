import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { embeddedDatabase } from "./testing/embedded";
import { editCellsRequest, writeSelectedCells } from "./bulk-cells";
import { bulkDelta, invertCellChanges, type CellDelta } from "@/lib/bulk-cells";

let db: Awaited<ReturnType<typeof embeddedDatabase>>;
const auth = { actor: "editor", workspaceId: "test", databaseId: "db", canLink: true, canEdit: () => true };
const edit = (propertyId: string, changes: CellDelta[], actor = auth) =>
  db.client.$transaction(
    (tx) => writeSelectedCells(tx, actor, propertyId, editCellsRequest.parse({ propertyId, changes }).changes),
    { isolationLevel: "Serializable" },
  );
const cell = async (pageId: string, propertyId: string) =>
  (await db.client.propertyValue.findUnique({ where: { propertyId_pageId: { pageId, propertyId } } }))?.value;
const change = (rowId: string, before: unknown, after: unknown) => ({ rowId, before, after });
beforeAll(async () => {
  db = await embeddedDatabase();
  const { client } = db;
  await client.user.create({
    data: { id: "editor", name: "Test", email: "rows@example.invalid", passwordHash: "!" },
  });
  await client.workspace.create({ data: { id: "test", name: "Test", slug: "test", ownerId: "editor" } });
  const base = { workspaceId: "test", createdById: "editor" };
  await client.page.createMany({
    data: ["db", "related"].map((id) => ({ id, type: "DATABASE" as const, ...base })),
  });
  await client.page.createMany({
    data: [
      ...["a", "b", "locked", "gone"].map((id) => ({
        id,
        title: id,
        parentId: "db",
        locked: id === "locked",
        deletedAt: id === "gone" ? new Date() : null,
        ...base,
      })),
      { id: "target", title: "Target", parentId: "related", ...base },
    ],
  });
  await client.property.createMany({
    data: [
      { id: "name", databasePageId: "db", name: "Name", type: "TEXT", config: { primary: true } },
      { id: "size", databasePageId: "db", name: "Size", type: "NUMBER", config: { min: 0, max: 50 } },
      {
        id: "status",
        databasePageId: "db",
        name: "Status",
        type: "STATUS",
        config: { options: [{ id: "ok", name: "OK" }] },
      },
      { id: "date", databasePageId: "db", name: "Date", type: "DATE" },
      { id: "file", databasePageId: "db", name: "Notes", type: "FILES" },
      { id: "auto", databasePageId: "db", name: "Auto", type: "UNIQUE_ID" },
      {
        id: "link",
        databasePageId: "db",
        name: "Link",
        type: "RELATION",
        config: { targetDatabaseId: "related", inversePropertyId: "back" },
      },
      {
        id: "back",
        databasePageId: "related",
        name: "Back",
        type: "RELATION",
        config: { targetDatabaseId: "db", inversePropertyId: "link" },
      },
    ],
  });
}, 45_000);
afterAll(async () => db?.close(), 20_000);

describe("bulk property edits in a desktop database", () => {
  it("rejects missing, locked, out-of-scope rows and invalid values before any writes", async () => {
    const a = change("a", null, { number: 5 });
    expect(editCellsRequest.safeParse({ propertyId: "size", changes: [a, a] }).success).toBe(false);
    for (const id of ["missing", "locked", "gone", "target"]) {
      expect(await edit("size", [a, { ...a, rowId: id }])).toHaveProperty("error");
    }
    for (const bad of [{ number: -1 }, { number: 51 }, { checked: true }, { number: 3, unknown: "field" }]) {
      expect(await edit("size", [a, change("b", null, bad)])).toHaveProperty("error");
    }
    expect(await edit("size", [a], { ...auth, canEdit: () => false })).toHaveProperty("error");
    for (const field of ["auto", "back", "absent"]) expect(await edit(field, [a])).toHaveProperty("error");
    expect(await edit("status", [change("a", null, { optionId: "no" })])).toHaveProperty("error");
    expect(
      await edit("file", [change("a", null, { files: [{ name: "a", url: "/api/files/other/a" }] })]),
    ).toHaveProperty("error");
    expect(await db.client.activity.count()).toBe(0);
    expect(await cell("a", "size")).toBeUndefined();
  });
  it("inverts a whole column edit, compares JSON regardless of key order and keeps newer changes", async () => {
    const changes = ["a", "b"].map((id) => change(id, null, { number: 5 }));
    expect(await edit("size", changes)).toEqual({ ok: true });
    expect(await db.client.activity.count()).toBe(2);
    const inverse = invertCellChanges(changes);
    await edit("size", [change("b", { number: 5 }, { number: 7 })]);
    expect(await edit("size", inverse)).toHaveProperty("error");
    expect(await cell("a", "size")).toEqual({ number: 5 });
    expect(await cell("b", "size")).toEqual({ number: 7 });
    await edit("size", [change("b", { number: 7 }, { number: 5 })]);
    expect(await edit("size", inverse)).toEqual({ ok: true });
    expect(await cell("a", "size")).toBeUndefined();
    expect(await edit("size", changes)).toEqual({ ok: true });
    const date = { start: "2026-01-02", allDay: true, reminder: "1d" };
    await edit("date", [change("a", null, date)]);
    const patch = bulkDelta(
      [{ id: "a", title: "a", propertyValues: [{ propertyId: "date", value: date }] }],
      { id: "date", type: "DATE" },
      { start: "2026-04-03", allDay: true },
      "set",
    );
    expect(await edit("date", patch)).toEqual({ ok: true });
    expect(await cell("a", "date")).toMatchObject({ reminder: "1d", start: "2026-04-03" });
    expect(await edit("date", invertCellChanges(patch))).toEqual({ ok: true });
    expect(await cell("a", "date")).toEqual(date);
  });
  it("synchronizes titles, title properties, search text and page history", async () => {
    const changes = bulkDelta(
      ["a", "b"].map((id) => ({ id, title: id, propertyValues: [] })),
      { id: "name", type: "TEXT" },
      { text: "Prefix " },
      "prefix",
      true,
    );
    expect(await edit("name", changes)).toEqual({ ok: true });
    const row = await db.client.page.findUniqueOrThrow({ where: { id: "a" } });
    expect(row.title).toBe("Prefix a");
    expect(row.searchText?.toLowerCase()).toContain("prefix a");
    expect(await cell("a", "name")).toEqual({ text: "Prefix a" });
    expect(await db.client.pageVersion.count()).toBe(2);
    expect(await edit("name", invertCellChanges(changes))).toEqual({ ok: true });
    expect(await cell("a", "name")).toEqual({ text: "a" });
  });
  it("updates a shared inverse only once and refuses silent evictions on a single relation", async () => {
    const changes = ["a", "b"].map((id) => change(id, null, { pageIds: ["target"] }));
    expect(await edit("link", changes, { ...auth, canLink: false })).toHaveProperty("error");
    expect(await edit("link", [change("a", null, { pageIds: ["b"] })])).toHaveProperty("error");
    expect(await edit("link", changes)).toEqual({ ok: true });
    expect(await cell("target", "back")).toEqual({ pageIds: ["a", "b"] });
    expect(await edit("link", invertCellChanges(changes))).toEqual({ ok: true });
    expect(await cell("target", "back")).toEqual({ pageIds: [] });
    await db.client.property.update({
      where: { id: "back" },
      data: { config: { targetDatabaseId: "db", inversePropertyId: "link", multi: false } },
    });
    expect(await edit("link", changes)).toHaveProperty("error");
    expect(await cell("a", "link")).toBeUndefined();
  });
});

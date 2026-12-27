import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { embeddedDatabase } from "./testing/embedded";
import { boardChange, writeBoardMove } from "./board-move";
import { reverseBoardMove, type BoardChange } from "@/lib/board-move";

let db: Awaited<ReturnType<typeof embeddedDatabase>>;
const auth = { actor: "tester", workspaceId: "test", databaseId: "db", editRow: () => true };
const move: BoardChange = {
  rowId: "card1",
  fields: [
    { propertyId: "status", before: ["open"], after: ["done"], multiple: false },
    { propertyId: "tags", before: ["a", "b"], after: ["a", "c"], multiple: true },
  ],
  order: { before: [], after: ["card2", "card1"] },
};
const initial = { groupByPropertyId: "status", laneBy: "tags", cardSize: "small", other: { keep: true } };
const apply = (change: BoardChange, editor = auth) =>
  db.client.$transaction(tx => writeBoardMove(tx, editor, "board", boardChange.parse(change)), { isolationLevel: "Serializable" });
const current = async () => {
  const fields = await db.client.propertyValue.findMany({ where: { pageId: "card1" }, orderBy: { propertyId: "asc" } });
  const view = await db.client.databaseView.findUniqueOrThrow({ where: { id: "board" } });
  return { fields: fields.map(field => field.value), config: view.config };
};

beforeAll(async () => {
  db = await embeddedDatabase();
  const { client } = db;
  await client.user.create({ data: { id: auth.actor, name: "Test", email: "test@example.invalid", passwordHash: "!" } });
  await client.workspace.create({ data: { id: "test", name: "Test", slug: "test", ownerId: auth.actor } });
  const creator = { workspaceId: auth.workspaceId, createdById: auth.actor };
  await client.page.create({ data: { id: "db", type: "DATABASE", ...creator } });
  await client.page.createMany({ data: ["card1", "card2"].map(id => ({ id, parentId: "db", ...creator })) });
  await client.databaseView.create({ data: { id: "board", name: "Board", type: "BOARD", databasePageId: "db", config: initial } });
  await client.property.createMany({ data: [
    { id: "status", databasePageId: "db", name: "Status", type: "STATUS", config: { options: [{ id: "open" }, { id: "done" }] } },
    { id: "tags", databasePageId: "db", name: "Tags", type: "MULTI_SELECT", config: { options: [{ id: "a" }, { id: "b" }, { id: "c" }] } },
  ] });
  await client.propertyValue.createMany({ data: [
    { pageId: "card1", propertyId: "status", value: { optionId: "open" } },
    { pageId: "card1", propertyId: "tags", value: { optionIds: ["a", "b"] } },
  ] });
}, 45_000);
afterAll(async () => db?.close(), 20_000);

describe("board changes in the desktop database", () => {
  it("saves group, lane, position and undoes together while preserving unrelated settings", async () => {
    const before = await current();
    expect(await apply(move)).toEqual({ ok: true });
    expect(await current()).toEqual({ fields: [{ optionId: "done" }, { optionIds: ["a", "c"] }],
      config: { ...initial, itemOrder: ["card2", "card1"] } });
    expect(await apply(reverseBoardMove(move))).toEqual({ ok: true });
    expect(await current()).toEqual(before);
  });
  it("rejects stale edits, unrecognized targets and rows outside the database atomically", async () => {
    const before = await current();
    const first = move.fields[0];
    const second = move.fields[1];
    for (const change of [
      { ...move, fields: [first, { ...second, before: ["b"] }] },
      { ...move, fields: [first, { ...second, after: ["elsewhere"] }] },
      { ...move, order: { before: ["card1"], after: [] } },
      { ...move, order: { before: [], after: ["db"] } },
      { ...move, rowId: "db" },
    ]) expect(await apply(change)).toHaveProperty("error");
    expect(await apply(move, { ...auth, editRow: () => false })).toHaveProperty("error");
    expect(await apply(move, { ...auth, workspaceId: "other" })).toHaveProperty("error");
    expect(await current()).toEqual(before);
    expect(boardChange.safeParse({ ...move, fields: [first, first] }).success).toBe(false);
  });
  it("protects a later manual edit when undoing an older move", async () => {
    expect(await apply(move)).toEqual({ ok: true });
    await db.client.propertyValue.update({
      where: { propertyId_pageId: { pageId: "card1", propertyId: "tags" } }, data: { value: { optionIds: ["c"] } },
    });
    const latest = await current();
    expect(await apply(reverseBoardMove(move))).toHaveProperty("error");
    expect(await current()).toEqual(latest);
  });
});

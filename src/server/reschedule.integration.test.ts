import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { embeddedDatabase } from "./testing/embedded";
import { scheduleRequest, rescheduleRow } from "./reschedule";
import { undoSchedule, type DateEdit } from "@/lib/calendar-schedule";

let db: Awaited<ReturnType<typeof embeddedDatabase>>;
const auth = { actor: "editor", workspaceId: "test", databaseId: "db", editRow: () => true };
const original = { start: "2026-11-01", allDay: true, display: "iso" as const };
const changes: DateEdit[] = [
  { propertyId: "a", before: original, after: { ...original, start: "2026-12-01" } },
  { propertyId: "b", before: null, after: { start: "2026-12-08" } },
];
const send = (changes: DateEdit[], rowId = "row", editor = auth) => db.client.$transaction(tx =>
  rescheduleRow(tx, editor, rowId, scheduleRequest.parse({ rowId, changes }).changes),
  { isolationLevel: "Serializable" });
const current = async () => (await db.client.propertyValue.findMany({
  where: { pageId: "row" }, orderBy: { propertyId: "asc" },
})).map(cell => cell.value);
beforeAll(async () => {
  db = await embeddedDatabase();
  const { client } = db;
  await client.user.create({ data: { id: auth.actor, name: "Test", email: "test@example.invalid", passwordHash: "!" } });
  await client.workspace.create({ data: { id: "test", name: "Test", slug: "test", ownerId: auth.actor } });
  const creator = { workspaceId: auth.workspaceId, createdById: auth.actor };
  await client.page.createMany({ data: ["db", "other"].map(id => ({ id, type: "DATABASE" as const, ...creator })) });
  await client.page.createMany({ data: [
    { id: "row", parentId: "db", ...creator },
    { id: "locked", parentId: "db", locked: true, ...creator },
    { id: "removed", parentId: "db", deletedAt: new Date(), ...creator },
    { id: "outside", parentId: "other", ...creator },
  ] });
  await client.property.createMany({ data: [
    { id: "a", databasePageId: "db", name: "Start", type: "DATE" },
    { id: "b", databasePageId: "db", name: "End", type: "DATE" },
    { id: "c", databasePageId: "db", name: "Status", type: "STATUS" },
    { id: "d", databasePageId: "other", name: "End", type: "DATE" },
  ] });
  await client.propertyValue.create({ data: {
    pageId: "row", propertyId: "a", value: { ...original, reminder: "1d" },
  } });
}, 45_000);
afterAll(async () => db?.close(), 20_000);

describe("date edits through the embedded desktop database", () => {
  it("saves a pair, preserves reminders, refuses a stale second field and undoes atomically", async () => {
    const before = await current();
    expect(await send(changes)).toEqual({ ok: true });
    const saved = await current();
    expect(saved).toEqual([{ ...changes[0].after, reminder: "1d" }, { ...changes[1].after, allDay: true }]);
    const undo = undoSchedule(changes);
    expect(await send([undo[0], { ...undo[1], before: null }])).toHaveProperty("error");
    expect(await current()).toEqual(saved);
    expect(await send(undo)).toEqual({ ok: true });
    expect(await current()).toEqual(before);
  });
  it("scopes both dates and rejects non-editable rows", async () => {
    const before = await current();
    for (const propertyId of ["c", "d", "missing"]) {
      expect(await send([changes[0], { ...changes[1], propertyId }])).toHaveProperty("error");
    }
    for (const id of ["locked", "outside", "removed"]) expect(await send([changes[1]], id)).toHaveProperty("error");
    expect(await send(changes, "row", { ...auth, editRow: () => false })).toHaveProperty("error");
    expect(await current()).toEqual(before);
  });
  it("rejects invalid values and multiple changes to one field", () => {
    for (const input of [[], [changes[0], changes[0]], [...changes, changes[0]],
      [{ ...changes[0], after: { start: "2026-02-29" } }],
      [{ ...changes[0], after: { ...original, reminder: "new" } }],
      [{ ...changes[0], after: { ...original, end: "2026-01-01" } }],
    ]) expect(scheduleRequest.safeParse({ rowId: "row", changes: input }).success).toBe(false);
  });
});

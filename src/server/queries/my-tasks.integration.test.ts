import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { embeddedDatabase } from "../testing/embedded";
import { statusOptions } from "@/lib/property-catalog";
import { defaultTaskBinding, type TaskBinding } from "@/lib/my-tasks";
import {
  initialTaskCells,
  saveTaskBindings,
  taskSnapshot,
  TASK_BATCH,
} from "./my-tasks";

const ctx = vi.hoisted(() => ({ db: null as PrismaClient | null }));
vi.mock("@/lib/db", () => ({
  get prisma() {
    if (!ctx.db) throw Error("missing test database");
    return ctx.db;
  },
}));
const userId = "ctaskowner",
  workspaceId = "ctaskworkspace";
const actor = { userId, workspaceId };
let db: PrismaClient, instance: Awaited<ReturnType<typeof embeddedDatabase>>;
const submissions: TaskBinding = {
  id: "assignments",
  status: "phase",
  done: "done",
  owner: "person",
  due: "due",
  place: null,
};
const revision: TaskBinding = {
  id: "revision",
  status: "finished",
  done: null,
  owner: null,
  due: null,
  place: null,
};
beforeAll(async () => {
  instance = await embeddedDatabase();
  db = instance.client;
  ctx.db = db;
  await db.user.createMany({
    data: [userId, "other", "guest"].map((id) => ({
      id,
      email: id + "@example.invalid",
      name: id === userId ? "Lin" : "Sam",
      passwordHash: "!",
    })),
  });
  await db.workspace.create({
    data: {
      id: workspaceId,
      ownerId: userId,
      slug: "tasks-workspace",
      name: "Coursework",
      members: {
        create: [
          { userId, role: "OWNER" },
          { userId: "other", role: "MEMBER" },
          { userId: "guest", role: "GUEST" },
        ],
      },
    },
  });
  await db.workspace.create({
    data: {
      id: "otherws",
      ownerId: "other",
      slug: "other-workspace",
      name: "Elsewhere",
      members: { create: { userId: "other", role: "OWNER" } },
    },
  });
  await db.page.createMany({
    data: [
      {
        id: "assignments",
        workspaceId,
        title: "Weekly work",
        type: "DATABASE",
        createdById: userId,
      },
      {
        id: "revision",
        workspaceId,
        title: "Revision",
        type: "DATABASE",
        createdById: userId,
      },
      {
        id: "external",
        workspaceId: "otherws",
        title: "Hidden",
        type: "DATABASE",
        createdById: "other",
      },
    ],
  });
  await db.property.createMany({
    data: [
      {
        id: "phase",
        databasePageId: "assignments",
        name: "Phase",
        type: "STATUS",
        config: { options: statusOptions() },
      },
      {
        id: "person",
        databasePageId: "assignments",
        name: "Assignee",
        type: "PEOPLE",
      },
      { id: "due", databasePageId: "assignments", name: "Due", type: "DATE" },
      {
        id: "finished",
        databasePageId: "revision",
        name: "Done",
        type: "CHECKBOX",
      },
      {
        id: "foreign",
        databasePageId: "external",
        name: "Done",
        type: "CHECKBOX",
      },
    ],
  });
  await db.page.createMany({
    data: ["first", "second", "third", "archived"].map((id) => ({
      id,
      workspaceId,
      parentId: id === "third" ? "revision" : "assignments",
      title: "Same title",
      isArchived: id === "archived",
      createdById: userId,
    })),
  });
  await db.propertyValue.createMany({
    data: [
      { pageId: "first", propertyId: "phase", value: { optionId: "doing" } },
      { pageId: "first", propertyId: "person", value: { names: ["Lin"] } },
      {
        pageId: "first",
        propertyId: "due",
        value: { start: "2026-01-12", allDay: true },
      },
      { pageId: "second", propertyId: "person", value: { names: ["Sam"] } },
      { pageId: "third", propertyId: "finished", value: { checked: true } },
    ],
  });
}, 45000);
afterAll(async () => {
  ctx.db = null;
  await instance?.close();
}, 30000);

describe("Personal database task views", () => {
  it("discovers a canonical task schema without writing and reads only the selected columns", async () => {
    expect(await taskSnapshot({ ...actor, userId: "guest" })).toBeNull();
    expect(await taskSnapshot({ ...actor, userId: "missing" })).toBeNull();
    const view = (await taskSnapshot(actor))!;
    expect(view.bindings).toEqual([submissions]);
    expect(view.entries).toMatchObject([
      {
        id: "first",
        state: "doing",
        start: { start: "2026-01-12" },
        mine: true,
      },
      { id: "second", state: "todo", mine: false },
    ]);
    expect(view.databases.map((d) => defaultTaskBinding(d))).toEqual([
      submissions,
      revision,
    ]);
    expect(JSON.stringify(view)).not.toContain("Hidden");
    expect(await db.memberTasks.count()).toBe(0);
  });
  it("checks each binding, prevents duplicate rows and rejects concurrent stale writes", async () => {
    const bad = [
      { ...revision, due: "due" },
      { ...revision, status: "foreign" },
      { ...revision, id: "external", status: "foreign" },
      { ...submissions, owner: "phase" },
      { ...submissions, done: "nonexistent" },
    ];
    for (const item of bad)
      expect(await saveTaskBindings(actor, null, [item])).toBe(false);
    expect(await saveTaskBindings(actor, null, [revision, revision])).toBe(
      false,
    );
    expect(
      await saveTaskBindings({ ...actor, userId: "guest" }, null, [revision]),
    ).toBe(false);
    expect(await saveTaskBindings(actor, null, [submissions, revision])).toBe(
      true,
    );
    expect(await saveTaskBindings(actor, null, [])).toBe(false);
    const data = (await taskSnapshot(actor))!;
    expect(data.entries[2]).toMatchObject({
      id: "third",
      mine: true,
      state: "done",
    });
    expect(
      (await taskSnapshot({ ...actor, userId: "other" }))?.entries,
    ).toHaveLength(2);
    expect(
      await taskSnapshot(actor, { cursor: "second", revision: null }),
    ).toBeNull();
    expect(await saveTaskBindings(actor, "outdated", [submissions])).toBe(
      false,
    );
  });
  it("derives new-row values from this member and current fields in the insertion transaction", async () => {
    const view = (await taskSnapshot(actor))!;
    const seed = {
      revision: view.revision,
      day: "2028-02-29",
      state: "doing" as const,
    };
    const values = await db.$transaction((tx) =>
      initialTaskCells(tx, actor, "assignments", seed),
    );
    expect(Object.fromEntries(values!)).toEqual({
      phase: { optionId: "doing" },
      person: { names: ["Lin"] },
      due: { start: "2028-02-29", allDay: true },
    });
    expect(
      await initialTaskCells(db, actor, "assignments", {
        ...seed,
        day: "2027-02-29",
      }),
    ).toBeNull();
    expect(
      await initialTaskCells(db, actor, "assignments", {
        ...seed,
        revision: null,
      }),
    ).toBeNull();
    expect(await initialTaskCells(db, actor, "external", seed)).toBeNull();
    expect(await initialTaskCells(db, actor, "revision", seed)).toBeNull();
    await db.page.update({
      where: { id: "assignments" },
      data: { locked: true },
    });
    expect(await initialTaskCells(db, actor, "assignments", seed)).toBeNull();
    await db.page.update({
      where: { id: "assignments" },
      data: { locked: false },
    });
  });
  it("paginates identically named tasks once, notices schema drift and remembers an empty selection", async () => {
    await db.page.createMany({
      data: Array.from({ length: TASK_BATCH }, (_, i) => ({
        id: "row" + i,
        title: "Same title",
        workspaceId,
        createdById: userId,
        parentId: "revision",
      })),
    });
    const first = (await taskSnapshot(actor))!;
    const last = (await taskSnapshot(actor, {
      cursor: first.cursor!,
      revision: first.revision,
    }))!;
    expect(first.entries).toHaveLength(TASK_BATCH);
    expect(last.entries).toHaveLength(3);
    expect(last.cursor).toBeNull();
    expect(
      new Set(first.entries.concat(last.entries).map((t) => t.id)).size,
    ).toBe(TASK_BATCH + 3);
    await db.property.delete({ where: { id: "finished" } });
    expect((await taskSnapshot(actor))?.unavailable).toBe(1);
    expect(await saveTaskBindings(actor, first.revision, [])).toBe(true);
    expect((await taskSnapshot(actor))?.entries).toHaveLength(0);
  });
});

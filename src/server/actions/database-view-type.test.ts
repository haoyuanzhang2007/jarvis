import { beforeEach, describe, expect, it, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { serializeLayout } from "@/lib/column-layout";

/**
 * FORM view type plumbing (docs/specs/database-deep.md R89.29).
 *
 * The pure form engine and the respondent renderer already had coverage; this
 * gate covers the two writes that used to reject `FORM`: creating a view and
 * changing a view's type/config. It also proves a form config survives the
 * server action's normaliser, which is what previously erased `config.form`.
 */
const db = vi.hoisted(() => ({
  pageFindUnique: vi.fn(),
  viewFindFirst: vi.fn(),
  viewCreate: vi.fn(),
  viewFindUnique: vi.fn(),
  viewUpdate: vi.fn(),
  updateColumns: vi.fn(),
  viewList: vi.fn(),
  viewRemove: vi.fn(),
  properties: vi.fn(),
  matchPlace: vi.fn(),
  createProperty: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    page: { findUnique: db.pageFindUnique },
    $transaction: (run: (tx: object) => Promise<unknown>) => run({
      property: { findMany: db.properties, findFirst: db.matchPlace, create: db.createProperty },
      databaseView: { findFirst: db.viewFindFirst, create: db.viewCreate, findMany: db.viewList, deleteMany: db.viewRemove, update: db.viewUpdate },
    }),
    databaseView: {
      findFirst: db.viewFindFirst,
      create: db.viewCreate,
      findUnique: db.viewFindUnique,
      update: db.viewUpdate,
      updateMany: db.updateColumns,
    },
  },
}));
vi.mock("@/lib/auth", () => ({
  requireUser: vi.fn(async () => ({ id: "user-1" })),
}));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceAccess: vi.fn(async () => ({ role: "MEMBER" })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { changeViewTabsAction, createViewAction, updateViewAction } from "./database";

const FORM_CONFIG = {
  id: "form-1",
  databaseId: "db-1",
  title: "Requests",
  fields: [{ propertyId: "title", label: "Title", required: true }],
  accepting: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  db.pageFindUnique.mockResolvedValue({
    id: "db-1",
    workspaceId: "ws-1",
    type: "DATABASE",
    schemaLocked: false,
    permissions: [],
  });
  db.viewFindFirst.mockResolvedValue(null);
  db.viewCreate.mockResolvedValue({ id: "view-form" });
  db.viewFindUnique.mockResolvedValue({ databasePageId: "db-1" });
  db.viewUpdate.mockResolvedValue({ id: "view-form" });
});

describe("table column settings", () => {
  const columnLayout = serializeLayout({ order: ["title"], widths: { title: 216 }, hidden: {} });
  const updatedAt = new Date(1700000000000);
  const view = {
    databasePageId: "db-1", type: "TABLE", updatedAt,
    config: { filterMode: "or", visiblePropertyIds: ["old"], futureFlag: true },
  };
  beforeEach(() => {
    db.viewFindUnique.mockResolvedValue(view);
    db.updateColumns.mockResolvedValue({ count: 1 });
  });

  it("merges only the two layout fields without streaming the whole workspace", async () => {
    const columns = { columnLayout, filterMode: "and" };
    await expect(updateViewAction("v", { columns })).resolves.toEqual({ ok: true });
    expect(db.updateColumns).toHaveBeenCalledWith({
      where: { id: "v", databasePageId: "db-1", updatedAt },
      data: { config: { filterMode: "or", columnLayout, futureFlag: true } },
    });
    expect(view.config.visiblePropertyIds).toEqual(["old"]);
    expect(revalidatePath).not.toHaveBeenCalled();
  });
  it("preserves a primary-only layout and detects a concurrent change", async () => {
    const columns = { columnLayout, visiblePropertyIds: [] };
    db.updateColumns.mockResolvedValueOnce({ count: 0 });
    await expect(updateViewAction("v", { columns })).resolves.toHaveProperty("error");
    expect(db.updateColumns.mock.calls[0][0].data.config.visiblePropertyIds).toEqual([]);
    expect(db.viewUpdate).not.toHaveBeenCalled();
  });
  it("refuses a malformed settings payload or a view with a new layout", async () => {
    const columns = { columnLayout };
    await expect(updateViewAction("v", { columns: { columnLayout: "invalid" } })).resolves.toHaveProperty("error");
    await expect(updateViewAction("v", { config: {}, columns })).resolves.toHaveProperty("error");
    db.viewFindUnique.mockResolvedValueOnce({ ...view, type: "BOARD" });
    await expect(updateViewAction("v", { columns })).resolves.toHaveProperty("error");
    expect(db.updateColumns).not.toHaveBeenCalled();
  });
  it("honours schema locks", async () => {
    db.pageFindUnique.mockResolvedValueOnce({
      id: "db-1", workspaceId: "ws-1", type: "DATABASE", schemaLocked: true, permissions: [],
    });
    await expect(updateViewAction("v", { columns: { columnLayout } })).resolves.toHaveProperty("error");
    expect(db.updateColumns).not.toHaveBeenCalled();
  });
});

describe("FORM view type", () => {
  it("creates a FORM view through the normal view path", async () => {
    await expect(createViewAction("db-1", "FORM", "Responses")).resolves.toEqual({
      ok: true,
      id: "view-form",
    });
    expect(db.viewCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ type: "FORM", name: "Responses" }),
      }),
    );
  });

  it("updates a view to FORM and round-trips config.form", async () => {
    await expect(
      updateViewAction("view-form", {
        type: "FORM",
        config: { viewType: "FORM", form: FORM_CONFIG },
      }),
    ).resolves.toEqual({ ok: true });

    expect(db.viewUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: "FORM",
          config: expect.objectContaining({ form: FORM_CONFIG }),
        }),
      }),
    );
  });

  it("still rejects an unknown view type", async () => {
    await expect(updateViewAction("view-form", { type: "MYSTERY" })).resolves.toEqual({
      error: "Unknown view type.",
    });
    expect(db.viewUpdate).not.toHaveBeenCalled();
  });
});

describe("map view", () => {
  const place = { id: "p", name: "Place", type: "PLACE", position: 2000 };
  it("creates a missing Place column and map in the same database transaction", async () => {
    db.properties.mockResolvedValueOnce([{ id: "text", name: "Place", type: "TEXT", position: 1000 }]);
    db.createProperty.mockResolvedValueOnce(place);
    await expect(createViewAction("db-1", "MAP", "Stops")).resolves.toMatchObject({ ok: true });
    expect(db.createProperty).toHaveBeenCalledWith({ data: {
      type: "PLACE", name: "Place 2", position: 2000, databasePageId: "db-1",
    } });
    expect(db.viewCreate.mock.calls[0][0].data).toMatchObject({ type: "MAP", config: { placePropertyId: "p" } });
  });

  it("reuses a place and keeps filters on conversion, but never converts a published form", async () => {
    const existing = { type: "TABLE", databasePageId: "db-1", config: { filterMode: "or" } };
    db.viewFindUnique.mockResolvedValueOnce(existing)
      .mockResolvedValueOnce({ ...existing, type: "FORM", _count: { shareLinks: 1 } });
    db.properties.mockResolvedValueOnce([place]);
    await expect(updateViewAction("v", { type: "MAP" })).resolves.toEqual({ ok: true });
    expect(db.viewUpdate.mock.calls[0][0].data).toEqual({ type: "MAP", config: { placePropertyId: "p", filterMode: "or" } });
    expect(db.createProperty).not.toHaveBeenCalled();
    await expect(updateViewAction("v-form", { type: "MAP" })).resolves.toHaveProperty("error");
    expect(db.viewUpdate).toHaveBeenCalledOnce();
  });

  it("does not accept a foreign column or write through a schema lock", async () => {
    db.viewFindUnique.mockResolvedValueOnce({ type: "MAP", databasePageId: "db-1" });
    db.matchPlace.mockResolvedValueOnce(null);
    await expect(updateViewAction("v", { config: { placePropertyId: "foreign" } })).resolves.toHaveProperty("error");
    expect(db.matchPlace.mock.calls[0][0].where).toEqual({ databasePageId: "db-1", type: "PLACE", id: "foreign" });
    db.pageFindUnique.mockResolvedValueOnce({ type: "DATABASE", workspaceId: "ws-1", permissions: [], schemaLocked: true });
    await expect(createViewAction("db-1", "MAP", "Places")).resolves.toHaveProperty("error");
    expect(db.createProperty).not.toHaveBeenCalled();
    expect(db.viewUpdate).not.toHaveBeenCalled();
  });
});

describe("view tabs", () => {
  const a = { id: "a", position: 1000 };
  const b = { id: "b", position: 2000 };
  beforeEach(() => {
    db.viewList.mockResolvedValue([a, b]);
    db.viewRemove.mockResolvedValue({ count: 1 });
  });
  it("writes new positions only for this database and only for changed rows", async () => {
    db.viewList.mockResolvedValue([a, b, { id: "c", position: 3000 }]);
    expect(await changeViewTabsAction("db-1", {
      kind: "order", previous: ["a", "b", "c"], ids: ["b", "a", "c"],
    })).toEqual({ ok: true });
    expect(db.viewUpdate).toHaveBeenCalledTimes(2);
    expect(db.viewUpdate).toHaveBeenCalledWith({
      where: { id: "b", databasePageId: "db-1" }, data: { position: 1000 },
    });
  });

  it("rejects a duplicate, a foreign ID or an out-of-date order", async () => {
    for (const [ids, previous] of [
      [["a", "a"], ["a", "b"]], [["other", "b"], ["a", "b"]], [["a", "b"], ["b", "a"]],
    ]) expect(await changeViewTabsAction("db-1", { kind: "order", ids, previous })).toHaveProperty("error");
    expect(db.viewUpdate).not.toHaveBeenCalled();
  });

  it("keeps the last view and checks for published links atomically", async () => {
    db.viewList.mockResolvedValueOnce([a]);
    const remove = () => changeViewTabsAction("db-1", { kind: "remove", id: "a" });
    expect(await remove()).toHaveProperty("error");
    expect(db.viewRemove).not.toHaveBeenCalled();
    db.viewRemove.mockResolvedValueOnce({ count: 0 });
    expect(await remove()).toHaveProperty("error");
    expect(db.viewRemove).toHaveBeenCalledWith({
      where: { databasePageId: "db-1", id: "a", shareLinks: { none: {} } },
    });
    expect(await remove()).toEqual({ ok: true });
  });

  it("requires a database editor with schema access", async () => {
    db.pageFindUnique.mockResolvedValueOnce({
      type: "DATABASE", workspaceId: "ws-1", permissions: [], schemaLocked: true,
    });
    expect(await changeViewTabsAction("db-1", { kind: "remove", id: "b" })).toHaveProperty("error");
    expect(db.viewRemove).not.toHaveBeenCalled();
  });
});

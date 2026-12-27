import { beforeEach, describe, expect, it, vi } from "vitest";
import { sourceColumns } from "@/lib/database-sources";

const db = vi.hoisted(() => ({
  page: { findUnique: vi.fn() },
  databaseSource: { findMany: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
}));
const role = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "me" }) }));
vi.mock("@/lib/permissions", () => ({ getWorkspaceAccess: role, canEditContent: () => true }));
vi.mock("@/lib/guest-access", () => ({ guestReadablePageIds: async () => new Set(["host"]) }));
vi.mock("@/lib/webhooks", () => ({ dispatchWebhooks: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { linkDatabaseSourceAction } from "./database";
import { attachedSourceIds } from "../queries/database-display";

const host = { id: "host", workspaceId: "workspace", type: "DATABASE", permissions: [], schemaLocked: false };
beforeEach(() => {
  vi.resetAllMocks();
  role.mockResolvedValue({ role: "MEMBER" });
  db.page.findUnique.mockResolvedValue(host);
});

describe("scoped database sources", () => {
  it("looks up a live database in the same workspace before an idempotent attach", async () => {
    expect(await linkDatabaseSourceAction("host", "source", true)).toEqual({ ok: true });
    expect(db.page.findUnique).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { id: "source", workspaceId: "workspace", type: "DATABASE", isArchived: false, deletedAt: null },
    }));
    expect(db.databaseSource.upsert).toHaveBeenCalledWith({
      where: { hostId_sourceId: { hostId: "host", sourceId: "source" } },
      create: { hostId: "host", sourceId: "source" }, update: {},
    });
  });
  it("rejects loops and unattached or inaccessible pages", async () => {
    expect(await linkDatabaseSourceAction("host", "host", true)).toHaveProperty("error");
    expect(db.page.findUnique).not.toHaveBeenCalled();
    db.page.findUnique.mockResolvedValueOnce(host).mockResolvedValueOnce(null);
    expect(await linkDatabaseSourceAction("host", "cross", true)).toHaveProperty("error");
    expect(db.databaseSource.upsert).not.toHaveBeenCalled();
  });
  it.each([{ locked: true }, { schemaLocked: true }, { deletedAt: new Date() }, { isArchived: true }, { type: "PAGE" }])(
    "does not change an unavailable host %j", async override => {
      db.page.findUnique.mockResolvedValue({ ...host, ...override });
      expect(await linkDatabaseSourceAction("host", "source", false)).toHaveProperty("error");
      expect(db.databaseSource.deleteMany).not.toHaveBeenCalled();
    },
  );
  it("never expands a guest's read scope via links", async () => {
    role.mockResolvedValue({ role: "GUEST" });
    expect(await linkDatabaseSourceAction("host", "new", true)).toHaveProperty("error");
    expect(db.page.findUnique).toHaveBeenCalledOnce();
    db.databaseSource.findMany.mockResolvedValue([{ sourceId: "allowed" }]);
    expect(await attachedSourceIds("host","workspace",new Set(["allowed"]))).toEqual(["allowed"]);
    expect(db.databaseSource.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { hostId: "host", sourceId: { in: ["allowed"] }, source: {
        workspaceId: "workspace", type: "DATABASE", deletedAt: null, isArchived: false,
      } },
    }));
  });
  it("detaches only this host's reference, with no target page mutation", async () => {
    expect(await linkDatabaseSourceAction("host", "source", false)).toEqual({ ok: true });
    expect(db.databaseSource.deleteMany).toHaveBeenCalledWith({ where: { hostId: "host", sourceId: "source" } });
    expect(db.page.findUnique).toHaveBeenCalledOnce();
  });
  it("seeds the minimal fields required by the selected layout", () => {
    expect(sourceColumns("empty","TABLE",false)).toEqual([{ name: "Name", type: "TEXT" }]);
    expect(sourceColumns("tasks","BOARD",false).filter(f => f.type === "STATUS")).toHaveLength(1);
    expect(sourceColumns("empty","CALENDAR",true).map(f => f.name)).toEqual(["名称","日期"]);
    expect(sourceColumns("empty","MAP",true).map(f => f.type)).toEqual(["TEXT","PLACE"]);
  });
});

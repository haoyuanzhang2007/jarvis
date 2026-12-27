import { beforeEach, describe, expect, it, vi } from "vitest";
import { BUILT_IN_TABS, resolveSidebar } from "@/lib/sidebar-tabs";
const db = vi.hoisted(() => ({
  workspaceMember: { findUnique: vi.fn() },
  workspace: { findFirst: vi.fn(), findUnique: vi.fn() },
  memberSidebar: { updateMany: vi.fn(), create: vi.fn(), findUnique: vi.fn() },
  workspaceSidebar: {
    updateMany: vi.fn(),
    create: vi.fn(),
    findUnique: vi.fn(),
  },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: "signed-in" }),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
import { saveSidebarAction, loadSidebarAction } from "./sidebar";
const personal = {
  workspaceId: "test",
  revision: null,
  type: "personal" as const,
  layout: resolveSidebar(null, BUILT_IN_TABS),
};
const presets = {
  workspaceId: "test",
  revision: null,
  type: "presets" as const,
  presets: BUILT_IN_TABS,
};
beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((fn) => fn(db));
  db.workspaceMember.findUnique.mockResolvedValue({ role: "MEMBER" });
});
describe("sidebar access and versioning", () => {
  it.each(["GUEST", "UNKNOWN", null])(
    "withholds member preferences, including preset names, from %s",
    async (role) => {
      db.workspaceMember.findUnique.mockResolvedValue(role ? { role } : null);
      expect(await loadSidebarAction("test")).toHaveProperty("error");
      expect(await saveSidebarAction(personal)).toHaveProperty("error");
      expect(await saveSidebarAction(presets)).toHaveProperty("error");
      expect(db.workspaceSidebar.findUnique).not.toHaveBeenCalled();
      expect(db.memberSidebar.findUnique).not.toHaveBeenCalled();
      expect(db.$transaction).not.toHaveBeenCalled();
    },
  );
  it("scopes preferences to the signed-in actor and rejects member attempts to modify workspace defaults", async () => {
    expect(await saveSidebarAction(presets)).toHaveProperty("error");
    const forged = { ...personal, userId: "other" };
    const result = await saveSidebarAction(forged);
    expect(result).toHaveProperty("revision");
    expect(db.memberSidebar.create).toHaveBeenCalledWith({
      data: {
        workspaceId: "test",
        userId: "signed-in",
        layout: personal.layout,
        revision: expect.any(String),
      },
    });
    expect(db.workspaceSidebar.create).not.toHaveBeenCalled();
  });
  it.each(["OWNER", "ADMIN"])(
    "permits a %s to manage presets with a revision guard",
    async (role) => {
      db.workspaceMember.findUnique.mockResolvedValue({ role });
      db.workspaceSidebar.updateMany.mockResolvedValue({ count: 1 });
      expect(
        await saveSidebarAction({ ...presets, revision: "before" }),
      ).toHaveProperty("revision");
      expect(db.workspaceSidebar.updateMany).toHaveBeenCalledWith({
        where: { workspaceId: "test", revision: "before" },
        data: { presets: BUILT_IN_TABS, revision: expect.any(String) },
      });
      expect(db.memberSidebar.updateMany).not.toHaveBeenCalled();
    },
  );
  it("guards both local revisions and never takes a member id from the UI", async () => {
    vi.stubEnv("LATENT_LOCAL","1");
    try {
      db.workspaceMember.findUnique.mockResolvedValue({ role: "OWNER" });
      db.workspaceSidebar.updateMany.mockResolvedValue({count:1});
      db.memberSidebar.updateMany.mockResolvedValueOnce({count:1}).mockResolvedValueOnce({count:0});
      db.memberSidebar.findUnique.mockResolvedValue({layout:personal.layout,revision:"latest"});
      const request = {...presets,revision:"shared",personal:{userId:"other",layout:personal.layout,revision:"mine"}};
      const saved = await saveSidebarAction(request);
      expect(saved).toHaveProperty("personal.layout",personal.layout);
      expect(db.memberSidebar.updateMany).toHaveBeenCalledWith({
        where:{workspaceId:"test",userId:"signed-in",revision:"mine"},
        data:{layout:personal.layout,revision:expect.any(String)},
      });
      expect(await saveSidebarAction(request)).toHaveProperty("current.revision","latest");
      await expect(db.$transaction.mock.results.at(-1)?.value).rejects.toThrow("revision mismatch");
      db.workspaceSidebar.updateMany.mockResolvedValue({count:0});
      expect(await saveSidebarAction(request)).toHaveProperty("current.revision","latest");
      expect(db.memberSidebar.updateMany).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("checks membership again inside the write transaction", async () => {
    db.workspaceMember.findUnique
      .mockResolvedValueOnce({ role: "ADMIN" })
      .mockResolvedValueOnce({ role: "MEMBER" });
    expect(await saveSidebarAction(presets)).toHaveProperty("error");
    expect(db.workspaceSidebar.create).not.toHaveBeenCalled();
  });
  it("handles both stale updates and competing initial inserts without overwriting the winner", async () => {
    db.memberSidebar.findUnique.mockResolvedValue({
      layout: personal.layout,
      revision: "winner",
    });
    db.memberSidebar.updateMany.mockResolvedValue({ count: 0 });
    db.memberSidebar.create.mockRejectedValue({ code: "P2002" });
    for (const revision of [null, "before"]) {
      const result = await saveSidebarAction({ ...personal, revision });
      expect(result).toHaveProperty("current.revision", "winner");
    }
    expect(db.memberSidebar.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { workspaceId: "test", userId: "signed-in", revision: "before" },
      data: { layout: personal.layout, revision: expect.any(String) },
    });
  });
  it("validates the actual input and handles owner-only workspaces without manufacturing a membership", async () => {
    db.workspaceMember.findUnique.mockResolvedValue(null);
    db.workspace.findUnique.mockResolvedValue({ ownerId: "signed-in" });
    db.workspace.findFirst.mockResolvedValue({ id: "test" });
    expect(
      await saveSidebarAction({
        ...personal,
        layout: { tabs: [], dismissed: [] },
      }),
    ).toHaveProperty("error");
    expect(await saveSidebarAction({ ...presets, presets: [] })).toHaveProperty(
      "error",
    );
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(await saveSidebarAction(personal)).toEqual({ device: true });
    expect(db.memberSidebar.create).not.toHaveBeenCalled();
  });
});

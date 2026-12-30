import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * B127 — `createPageAction` must not write a project of another workspace.
 *
 * `Page.projectId` is a plain foreign key: the schema carries no composite
 * `(projectId, workspaceId)` constraint, so the *application* is the only
 * thing that keeps a page inside its own workspace. The action therefore
 * passes the project through the scope guard before it is stored — and the
 * page is not written at all when the project belongs to another tenant.
 */

const db = vi.hoisted(() => ({
  locale: "en",
  access: vi.fn(),
  local: vi.fn(),
  memberFindFirst: vi.fn(),
  workspaceFindUnique: vi.fn(),
  pageFindFirst: vi.fn(),
  pageCreate: vi.fn(),
  projectFindFirst: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    workspaceMember: { findFirst: db.memberFindFirst },
    workspace: { findUnique: db.workspaceFindUnique },
    page: { findFirst: db.pageFindFirst, create: db.pageCreate },
    project: { findFirst: db.projectFindFirst },
  },
}));

vi.mock("@/lib/auth", () => ({
  requireUser: async () => ({ id: "user-1", email: "member@example.test", locale: db.locale }),
}));

vi.mock("@/lib/permissions", () => ({
  getWorkspaceAccess: db.access,
  canEditContent: (role: string) => role !== "GUEST",
}));

vi.mock("@/lib/local-mode", () => ({ localMode: db.local }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn() }));
vi.mock("@/lib/webhooks", () => ({ dispatchWebhooks: vi.fn() }));

import { revalidatePath } from "next/cache";
import { createPageAction, prepareDesktopEditing } from "./pages";

/** The projects that exist in the fake database, across two workspaces. */
const PROJECTS = [
  { id: "project-own", workspaceId: "ws-1" },
  { id: "project-foreign", workspaceId: "ws-2" },
];

beforeEach(() => {
  vi.clearAllMocks();
  db.locale = "en";
  db.access.mockResolvedValue({ role: "MEMBER" });
  db.local.mockReturnValue(false);
  db.workspaceFindUnique.mockResolvedValue({ slug: "team" });
  db.pageFindFirst.mockResolvedValue(null);
  db.pageCreate.mockResolvedValue({ id: "page-1" });
  db.projectFindFirst.mockImplementation(
    async (args: { where: { id: string; workspaceId: string } }) => {
      const row = PROJECTS.find(
        (project) => project.id === args.where.id && project.workspaceId === args.where.workspaceId,
      );
      return row ? { id: row.id } : null;
    },
  );
});

describe("prepareDesktopEditing", () => {
  it("skips remote requests and malformed workspace IDs", async () => {
    expect(await prepareDesktopEditing("ws-1")).toBe(false);
    db.local.mockReturnValue(true);
    for (const id of ["", "a/b", "x".repeat(151)]) {
      expect(await prepareDesktopEditing(id)).toBe(false);
    }
    expect(db.access).not.toHaveBeenCalled();
  });

  it.each([["OWNER", true], ["GUEST", false], [null, false]] as const)(
    "checks current access (%s) without opening or creating a document",
    async (role, allowed) => {
      db.local.mockReturnValue(true);
      db.access.mockResolvedValue(role ? { role } : null);
      expect(await prepareDesktopEditing("ws-1")).toBe(allowed);
      expect(db.access).toHaveBeenCalledWith("user-1", "ws-1");
      expect(db.pageFindFirst).not.toHaveBeenCalled();
      expect(db.pageCreate).not.toHaveBeenCalled();
      expect(revalidatePath).not.toHaveBeenCalled();
    },
  );
});

describe("createPageAction", () => {
  it.each([
    ["zh", undefined, "无标题"],
    ["fr", undefined, "Sans titre"],
    ["zh", "Untitled", "Untitled"],
    ["zh", "第二章", "第二章"],
  ])("keeps the title, search and navigation in sync (%s, %s)", async (locale, title, expected) => {
    db.locale = locale;
    db.local.mockReturnValue(true);
    db.access.mockResolvedValue({ role: "OWNER" });
    const result = await createPageAction({ workspaceId: "ws-1", returnTreeEntry: true, title });
    expect(result).toMatchObject({ ok: true, entry: { title: expected } });
    expect(db.pageCreate.mock.calls[0][0].data).toMatchObject({
      title: expected, searchText: expect.stringContaining(expected),
    });
  });

  it("returns the confirmed local row without refreshing the outgoing route", async () => {
    db.local.mockReturnValue(true);
    db.access.mockResolvedValue({ role: "OWNER" });
    db.pageFindFirst.mockResolvedValue({ position: 2000 });
    const result = await createPageAction({ workspaceId: "ws-1", returnTreeEntry: true });
    expect(result).toMatchObject({
      ok: true, id: "page-1", slug: "team",
      entry: { id: "page-1", parentId: null, position: 3000, title: "Untitled", type: "PAGE" },
    });
    expect(db.pageCreate).toHaveBeenCalledOnce();
    expect(revalidatePath).not.toHaveBeenCalled();
  });
  it.each([[false, "OWNER", true], [true, "MEMBER", true], [true, "OWNER", false]] as const)(
    "refreshes other clients as before (local %s, role %s, supports updates %s)",
    async (local, role, returnTreeEntry) => {
      db.local.mockReturnValue(local);
      db.access.mockResolvedValue({ role });
      expect(await createPageAction({ workspaceId: "ws-1", returnTreeEntry })).toEqual({
        ok: true, id: "page-1", slug: "team",
      });
      expect(revalidatePath).toHaveBeenCalledWith("/w", "layout");
    },
  );

  it("writes a page into a project of the caller's workspace", async () => {
    const result = await createPageAction({
      workspaceId: "ws-1",
      title: "Notes",
      projectId: "project-own",
    });

    expect(result).toEqual({ ok: true, id: "page-1", slug: "team" });
    expect(db.pageCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ projectId: "project-own" }),
      }),
    );
  });

  it("refuses a project of another workspace and writes nothing", async () => {
    const result = await createPageAction({
      workspaceId: "ws-1",
      title: "Notes",
      projectId: "project-foreign",
    });

    expect("error" in result ? result.error : "").toBe(
      "That project does not exist in this workspace.",
    );
    expect(db.pageCreate).not.toHaveBeenCalled();
  });

  it("does not name the foreign project", async () => {
    const result = await createPageAction({
      workspaceId: "ws-1",
      projectId: "project-foreign",
    });

    expect("error" in result ? result.error : "").not.toContain("project-foreign");
  });

  it("creates a page without a project", async () => {
    const result = await createPageAction({ workspaceId: "ws-1", title: "Notes" });

    expect(result).toEqual({ ok: true, id: "page-1", slug: "team" });
    expect(db.pageCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({ projectId: expect.anything() }),
      }),
    );
  });
});

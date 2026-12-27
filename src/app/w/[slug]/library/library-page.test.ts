import { beforeEach, describe, expect, it, vi } from "vitest";

/** The page tree comes from the shell. Table fields have the narrower read
 * scope. A breadcrumb ancestor must not expose its activity or author.
 * Use the real scope resolution and only mock transport boundaries. */
const h = vi.hoisted(() => ({
  requireUser: vi.fn(),
  getWorkspaceAccess: vi.fn(),
  meetingIndex: vi.fn(),
  getWorkspaceBySlug: vi.fn(),
  pageFindMany: vi.fn(),
  pagePermissionFindMany: vi.fn(),
  teamspaceMemberFindMany: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    page: { findMany: h.pageFindMany },
    pagePermission: { findMany: h.pagePermissionFindMany },
    teamspaceMember: { findMany: h.teamspaceMemberFindMany },
  },
}));
vi.mock("@/lib/auth", () => ({ requireUser: h.requireUser }));
vi.mock("@/lib/permissions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/permissions")>();
  return { ...actual, getWorkspaceAccess: h.getWorkspaceAccess };
});
vi.mock("@/server/queries", () => ({
  getWorkspaceBySlug: h.getWorkspaceBySlug,
}));
vi.mock("@/components/library", () => ({ Library: () => null }));
vi.mock("@/server/queries/meeting-index", () => ({
  meetingIndex: h.meetingIndex,
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

import LibraryPage from "./page";

beforeEach(() => {
  vi.clearAllMocks();
  h.requireUser.mockResolvedValue({ id: "u1" });
  h.getWorkspaceAccess.mockResolvedValue({ role: "GUEST" });
  h.getWorkspaceBySlug.mockResolvedValue({
    id: "ws1",
    name: "Acme",
    slug: "acme",
  });
  h.meetingIndex.mockResolvedValue([]);
  // The guest scope resolves for real: one shared page plus its ancestor.
  h.pagePermissionFindMany.mockResolvedValue([{ pageId: "page-shared" }]);
  h.teamspaceMemberFindMany.mockResolvedValue([]);
  // `guestVisiblePageIds` asks twice: once for the pages the guest created
  // (none) and once for the whole tree. The mock has to answer both
  // differently, or the guest would appear to own every page.
  h.pageFindMany.mockImplementation(
    (args: {
      where?: { createdById?: string };
      select?: { favorites?: unknown };
    }) =>
      args?.select?.favorites
        ? [
            {
              id: "page-shared",
              createdAt: new Date(1000),
              updatedAt: new Date(2000),
              favorites: [],
            },
          ]
        : args?.where?.createdById
          ? []
          : [
              { id: "page-root", parentId: null, teamspaceId: null },
              { id: "page-shared", parentId: "page-root", teamspaceId: null },
              { id: "page-secret", parentId: "page-root", teamspaceId: null },
            ],
  );
});

function load(tab = "private") {
  return LibraryPage({
    params: Promise.resolve({ slug: "acme" }),
    searchParams: Promise.resolve({ tab }),
  });
}
function tableQuery() {
  return h.pageFindMany.mock.calls.find(
    ([args]) => args.select?.favorites,
  )?.[0];
}
describe("the library page", () => {
  it("only projects readable guest pages and never selects member names", async () => {
    const page = await load();
    expect(tableQuery().where).toEqual({
      workspaceId: "ws1",
      id: { in: ["page-shared"] },
      deletedAt: null,
      isArchived: false,
    });
    expect(tableQuery().select.createdBy).toBeUndefined();
    expect(page.props.metadata).toEqual([
      ["page-shared", 1000, 2000, "", false],
    ]);
  });
  it("does not load meetings with a direct link as a guest", async () => {
    await load("meetings");
    expect(h.meetingIndex).not.toHaveBeenCalled();
    expect(tableQuery().where.id.in).toEqual(["page-shared"]);
  });
  it("gives a member the whole active workspace with their own favorites", async () => {
    h.getWorkspaceAccess.mockResolvedValue({ role: "MEMBER" });
    await load();
    expect(tableQuery().where).toEqual({
      workspaceId: "ws1",
      deletedAt: null,
      isArchived: false,
    });
    expect(tableQuery().select.favorites.where).toEqual({ userId: "u1" });
    expect(tableQuery().select.createdBy.select).toEqual({ name: true });
  });
  it("skips the page table when a member requests meeting notes", async () => {
    h.getWorkspaceAccess.mockResolvedValue({ role: "OWNER" });
    await load("meetings");
    expect(tableQuery()).toBeUndefined();
    expect(h.meetingIndex).toHaveBeenCalledWith("ws1");
  });
});

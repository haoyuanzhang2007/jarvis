import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * B02 — the page-content action honours the guest scope.
 *
 * `GET /api/v1/pages/[pageId]` answers 404 for a page outside the guest's
 * scope, but the server action behind the client components (`getPageContent-
 * Action`) only asked "is a workspace member" — which is also true for a guest
 * — so the same document was readable one request away.
 *
 * The real scope resolution runs here (`pageScopeFor` → `guestVisiblePageIds`);
 * only the transport edges (prisma, auth, the workspace access) are mocked.
 */

const h = vi.hoisted(() => ({
  requireUser: vi.fn(),
  getWorkspaceAccess: vi.fn(),
  pageFindUnique: vi.fn(),
  pageFindFirst: vi.fn(),
  columnFindFirst: vi.fn(),
  pageFindMany: vi.fn(),
  pagePermissionFindMany: vi.fn(),
  teamspaceMemberFindMany: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    page: { findUnique: h.pageFindUnique, findFirst:h.pageFindFirst, findMany: h.pageFindMany },
    property:{findFirst:h.columnFindFirst},
    pagePermission: { findMany: h.pagePermissionFindMany },
    teamspaceMember: { findMany: h.teamspaceMemberFindMany },
  },
}));
vi.mock("@/lib/auth", () => ({ requireUser: h.requireUser }));
vi.mock("@/lib/permissions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/permissions")>();
  return { ...actual, getWorkspaceAccess: h.getWorkspaceAccess };
});
vi.mock("@/lib/webhooks", () => ({ dispatchWebhooks: vi.fn(async () => undefined) }));
vi.mock("@/lib/activity", () => ({ logActivity: vi.fn(async () => undefined) }));
vi.mock("@/server/actions/notifications", () => ({ notifyPageUpdated: vi.fn(async () => undefined) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { getPageContentAction,getPageRowPreviewAction,getPageDiscussionsAction,getPropertyCommentsAction,getRowCommentsAction } from "./pages";

const SECRET_CONTENT = {
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: "TOP SECRET PAYROLL" }] }],
};

/** The page row the action reads (authorize + content lookup share the id). */
function pageRow(id: string) {
  return {
    id,
    workspaceId: "ws1",
    parentId: "page-root",
    deletedAt: null,
    title: id === "page-secret" ? "Board strategy" : "Shared notes",
    icon: null,
    content: SECRET_CONTENT,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.requireUser.mockResolvedValue({ id: "u1" });
  h.getWorkspaceAccess.mockResolvedValue({ role: "GUEST" });
  h.pageFindUnique.mockImplementation(async ({ where }: { where: { id: string } }) =>
    pageRow(where.id),
  );
  // The guest scope resolves for real: one shared page plus its ancestor.
  h.pagePermissionFindMany.mockResolvedValue([{ pageId: "page-shared" }]);
  h.teamspaceMemberFindMany.mockResolvedValue([]);
  // `guestVisiblePageIds` asks twice: once for the pages the guest created
  // (none) and once for the whole tree. The mock has to answer both
  // differently, or the guest would appear to own every page.
  h.pageFindMany.mockImplementation((args: { where?: { createdById?: string } }) =>
    args?.where?.createdById
      ? []
      : [
          { id: "page-root", parentId: null, teamspaceId: null },
          { id: "page-shared", parentId: "page-root", teamspaceId: null },
          { id: "page-secret", parentId: "page-root", teamspaceId: null },
        ],
  );
});

describe("getPageRowPreviewAction", () => {
  it("requires a readable page in the current workspace", async () => {
    expect(await getPageRowPreviewAction("ws1", "page-secret")).toBeNull();
    expect(await getPageRowPreviewAction("ws2", "page-shared")).toBeNull();
    expect(await getPageRowPreviewAction("ws1", "page-shared")).toEqual([
      {kind: "text", text: "TOP SECRET PAYROLL"},
    ]);
  });

  it("rejects invalid IDs and trashed pages", async () => {
    expect(await getPageRowPreviewAction("ws1", "/bad")).toBeNull();
    expect(h.pageFindUnique).not.toHaveBeenCalled();
    h.pageFindUnique.mockResolvedValueOnce({ ...pageRow("page-shared"), deletedAt: new Date() });
    expect(await getPageRowPreviewAction("ws1", "page-shared")).toBeNull();
  });
});

describe("getPageContentAction", () => {
  it("refuses a page outside the guest scope", async () => {
    const result = await getPageContentAction("page-secret");

    expect(result).toEqual({ error: "Page not found." });
  });

  it("serves a page inside the guest scope", async () => {
    const result = await getPageContentAction("page-shared");

    expect(result).toMatchObject({ id: "page-shared", title: "Shared notes" });
  });

  it("gives a full member the whole workspace", async () => {
    h.getWorkspaceAccess.mockResolvedValue({ role: "MEMBER" });

    const result = await getPageContentAction("page-secret");

    expect(result).toMatchObject({ id: "page-secret", title: "Board strategy" });
  });

  it("allows the editor only for edit-capable, unlocked pages", async () => {
    h.getWorkspaceAccess.mockResolvedValue({ role: "OWNER" });
    await expect(getPageContentAction("page-shared")).resolves.toMatchObject({ editable: true });
    h.pageFindUnique.mockResolvedValue({ ...pageRow("page-shared"), locked: true });
    await expect(getPageContentAction("page-shared")).resolves.toMatchObject({ editable: false });
    h.pageFindUnique.mockResolvedValue({
      ...pageRow("page-shared"), locked: false, permissions: [{ level: "READ" }],
    });
    h.getWorkspaceAccess.mockResolvedValue({ role: "MEMBER" });
    await expect(getPageContentAction("page-shared")).resolves.toMatchObject({ editable: false });
  });

  it("reports a page the caller cannot reach at all", async () => {
    h.pageFindUnique.mockResolvedValue(null);

    const result = await getPageContentAction("page-missing");

    expect(result).toEqual({ error: "Page not found." });
  });

  it("refuses a trashed page, like the read API does", async () => {
    // A full member: the scope is the whole workspace, so only the trashed
    // check itself can refuse the page.
    h.getWorkspaceAccess.mockResolvedValue({ role: "MEMBER" });
    h.pageFindUnique.mockResolvedValue({ ...pageRow("page-trashed"), deletedAt: new Date() });

    const result = await getPageContentAction("page-trashed");

    expect(result).toEqual({ error: "Page not found." });
  });
});

describe("Discussion visibility across the document and record surfaces",()=>{
  const shared="page-shared", secret="page-secret";
  const row=(id:string)=>({...pageRow(id),parent:{type:"DATABASE"},permissions:[{level:"READ"}]});
  it("does not project hidden discussions to a guest or accept a foreign database id",async()=>{
    h.pageFindUnique.mockImplementation(async ({where})=>row(where.id));
    await expect(getPageDiscussionsAction(secret)).resolves.toBeNull();
    expect(await getRowCommentsAction(secret,"page-root")).toHaveProperty("error");
    expect(await getRowCommentsAction(shared,"different")).toHaveProperty("error");
    expect(await getPropertyCommentsAction(secret,"column")).toHaveProperty("error");
    expect(await getPropertyCommentsAction(shared,"")).toHaveProperty("error");
    expect(h.columnFindFirst).not.toHaveBeenCalled();
    expect(h.pageFindFirst).not.toHaveBeenCalled();
    expect(h.pageFindUnique).toHaveBeenCalledTimes(4);
  });
  it("rechecks guest access and sends neither page content nor write permission in the inline refresh",async()=>{
    h.pageFindUnique.mockResolvedValue(row(shared));
    h.pageFindFirst.mockResolvedValue({content:SECRET_CONTENT,comments:[]});
    expect(await getPageDiscussionsAction(shared)).toEqual({
      comments:[],commentAnchors:[],canComment:false,currentUserId:"u1",pageId:shared,
    });
    expect(h.pageFindFirst).toHaveBeenCalledWith(expect.objectContaining({where:{id:shared,workspaceId:"ws1",deletedAt:null}}));
    h.pageFindUnique.mockResolvedValue({...row(shared),deletedAt:new Date()});
    expect(await getPageDiscussionsAction(shared)).toBeNull();
    expect(h.pageFindFirst).toHaveBeenCalledTimes(1);
  });
  it("distinguishes the record from its title column and validates the live parent on retrieval",async()=>{
    h.pageFindUnique.mockResolvedValueOnce(row(shared)).mockResolvedValueOnce({title:"Entry",comments:[]});
    expect(await getRowCommentsAction(shared,"page-root")).toMatchObject({name:"Entry",comments:[],canComment:false});
    const request=h.pageFindUnique.mock.calls[1][0];
    expect(request.where).toMatchObject({id:shared,parentId:"page-root",workspaceId:"ws1",parent:{type:"DATABASE",deletedAt:null}});
    expect(request.select.comments.where).toEqual({parentId:null,blockId:null,propertyId:null});
    expect(request.select.content).toBeUndefined();
    h.pageFindUnique.mockResolvedValueOnce(row(shared)).mockResolvedValueOnce({title:"Entry",comments:[]});
    h.columnFindFirst.mockResolvedValue({name:"Date"});
    expect(await getPropertyCommentsAction(shared,"date")).toMatchObject({name:"Date",comments:[]});
    expect(h.pageFindUnique.mock.calls[3][0].select.comments.where).toEqual({parentId:null,propertyId:"date",blockId:null});
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { restoreTrashSelection, undoTrashRestore } from "./trash-restore";

const env = vi.hoisted(() => ({
  access: vi.fn(),
  invalidate: vi.fn(),
  transaction: vi.fn(),
  tx: {
    page: { findMany: vi.fn(), updateMany: vi.fn() },
    activity: { findFirst: vi.fn(), create: vi.fn() },
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: env.invalidate }));
vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ id: "lin" }) }));
vi.mock("@/lib/permissions", () => ({
  getWorkspaceAccess: env.access, canEditContent: (role: string) => role !== "GUEST",
}));
vi.mock("@/lib/db", () => ({ prisma: { $transaction: env.transaction } }));

const { page, activity } = env.tx;
const workspaceId = "field";
const denied = { error: expect.stringContaining("permission") };
const stale = { error: expect.stringContaining("Undo is no longer") };
const target = { id: "target", parentId: "root", deletedAt: new Date(2000), permissions: [] };
const root = { id: "root", parentId: null, deletedAt: new Date(3000), permissions: [] };
const groups = [
  { ids: ["target"], deletedAt: 2000 },
  { ids: ["root"], deletedAt: 3000 },
];
function restored(restoredAt = Date.now()) {
  const updatedAt = new Date(restoredAt);
  activity.findFirst.mockResolvedValue({ targetId: "target", meta: { restoredAt, groups } });
  const pages = [target,root].map(({id}) => ({id, updatedAt, permissions: []}));
  page.findMany.mockResolvedValue(pages);
  return pages;
}

beforeEach(() => {
  vi.resetAllMocks();
  env.transaction.mockImplementation((fn) => fn(env.tx));
  env.access.mockResolvedValue({role:"OWNER"});
  activity.create.mockResolvedValue({id:"receipt"});
  page.findMany.mockResolvedValue([root,target,{ ...target,id:"sibling" }]);
  page.updateMany.mockResolvedValue({count:1});
});

describe("restoring from the desktop trash", () => {
  it("stores a receipt with the original timestamps for just the selected path", async () => {
    page.updateMany.mockResolvedValue({count:2});
    expect(await restoreTrashSelection(workspaceId,"target")).toEqual({ok:true,activityId:"receipt"});
    const restoredAt = page.updateMany.mock.calls[0][0].data.updatedAt;
    expect(page.updateMany.mock.calls[0][0].where).toEqual({
      id:{in:["target","root"]},workspaceId,deletedAt:{not:null},
    });
    expect(activity.create.mock.calls[0][0].data).toMatchObject({
      actorId:"lin", workspaceId, action:"page.restored", targetId:"target",
      meta:{restoredAt:restoredAt.getTime(),groups},
    });
    expect(env.transaction.mock.calls[0][1]).toMatchObject({isolationLevel:"Serializable"});
  });
  it("rejects a guest and a read-only ancestor before updating anything", async () => {
    env.access.mockResolvedValueOnce({role:"GUEST"}).mockResolvedValueOnce({role:"MEMBER"});
    expect(await restoreTrashSelection(workspaceId,"target")).toEqual(denied);
    expect(env.transaction).not.toHaveBeenCalled();
    page.findMany.mockResolvedValue([{...root,permissions:[{level:"READ"}]},target]);
    expect(await restoreTrashSelection(workspaceId,"target")).toEqual(denied);
    expect(page.updateMany).not.toHaveBeenCalled();
  });
  it("does not create a receipt if a concurrent change reduced the write set", async () => {
    expect(await restoreTrashSelection(workspaceId,"target")).toMatchObject({error:expect.stringContaining("Refresh")});
    expect(activity.create).not.toHaveBeenCalled();
    expect(env.invalidate).not.toHaveBeenCalled();
  });
});

describe("undo a restoration", () => {
  it("looks up the receipt for this actor and workspace, never trusting client page IDs", async () => {
    activity.findFirst.mockResolvedValue(null);
    expect(await undoTrashRestore(workspaceId,"foreign")).toEqual(stale);
    expect(activity.findFirst.mock.calls[0][0].where).toEqual({
      actorId:"lin",id:"foreign",workspaceId,action:"page.restored",targetType:"page",
    });
    expect(page.findMany).not.toHaveBeenCalled();
  });
  it("puts unmodified records back into their original batches", async () => {
    const [first] = restored();
    expect(await undoTrashRestore(workspaceId,"receipt")).toEqual({ok:true});
    for (const [i,group] of groups.entries()) {
      expect(page.updateMany.mock.calls[i][0]).toEqual({
        where:{workspaceId,id:{in:group.ids},deletedAt:null,updatedAt:first.updatedAt},
        data:{isArchived:true,deletedAt:new Date(group.deletedAt)},
      });
    }
    expect(activity.create.mock.calls[0][0].data.action).toBe("page.archived");
  });
  it.each(["new child","missing","edit","permission change","expired","future"])("refuses to hide content after %s", async change => {
    const [first,other] = restored(Date.now() + (change==="expired" ? -62_000 : change==="future" ? 62_000 : 0));
    if (change==="new child") page.findMany.mockResolvedValue([first,other,{...first,id:"new"}]);
    if (change==="missing") page.findMany.mockResolvedValue([other]);
    if (change==="edit") page.findMany.mockResolvedValue([first,{...other,updatedAt:new Date(first.updatedAt.getTime()+1)}]);
    if (change==="permission change") {
      env.access.mockResolvedValue({role:"MEMBER"});
      page.findMany.mockResolvedValue([first,{...other,permissions:[{level:"COMMENT"}]}]);
    }
    expect(await undoTrashRestore(workspaceId,"receipt")).toEqual(stale);
    expect(page.updateMany).not.toHaveBeenCalled();
    expect(env.invalidate).not.toHaveBeenCalled();
  });
});

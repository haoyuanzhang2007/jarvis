import {beforeEach,describe,expect,it,vi} from "vitest";
import {changeInboxAction,loadInboxAction,undoInboxArchiveAction} from "./inbox";

const db = vi.hoisted(()=>({
  access: vi.fn(), count: vi.fn(), scope:vi.fn(),
  notification:{findMany:vi.fn(),updateMany:vi.fn()},
  page:{findMany:vi.fn()},comment:{findMany:vi.fn()},user:{findUnique:vi.fn()},
}));
vi.mock("@/lib/db",()=>({prisma:db}));
vi.mock("@/lib/auth",()=>({requireUser:async()=>({id:"lin"})}));
vi.mock("@/lib/permissions",()=>({getWorkspaceAccess:db.access}));
vi.mock("@/lib/guest-access",()=>({searchScopeFor:db.scope}));
vi.mock("@/server/queries/notifications",()=>({getUnreadNotificationCount:db.count}));

const scope={userId:"lin",payload:{path:["workspaceId"],equals:"field"}};
const sample={
  id:"one",type:"agent.reply",read:false,archivedAt:null,createdAt:new Date(),
  payload:{workspaceId:"field",agentName:"Tutor",pageId:"page",commentId:"reply"},
};
beforeEach(()=>{
  vi.resetAllMocks();
  db.access.mockResolvedValue({role:"OWNER"});
  db.count.mockResolvedValue(1);
  db.scope.mockResolvedValue(null);
  db.user.findUnique.mockResolvedValue(null);
  db.notification.findMany.mockResolvedValue([sample]);
  db.notification.updateMany.mockResolvedValue({count:1});
  db.page.findMany.mockResolvedValue([{id:"page",title:"Optics",permissions:[]}]);
  db.comment.findMany.mockResolvedValue([{id:"reply",pageId:"page",body:"**Wave** [notes](https://example.org)",blockId:"light"}]);
});

describe("inbox contents",()=>{
  it("previews plain text and targets the actual reply",async()=>{
    const res=await loadInboxAction("field","unread");
    expect(res?.rows[0]).toMatchObject({actor:"Tutor",title:"Optics",detail:"Wave notes",blockId:"light",commentId:"reply"});
    expect(db.notification.findMany.mock.calls[0][0].where).toEqual({...scope,read:false,archivedAt:null});
  });
  it("suppresses comments not belonging to the target page",async()=>{
    db.comment.findMany.mockResolvedValue([{id:"reply",pageId:"other",body:"not visible"}]);
    expect((await loadInboxAction("field","all"))?.rows).toEqual([]);
  });
  it("hides notifications outside the readable scope before reading comments",async()=>{
    db.access.mockResolvedValue({role:"GUEST"});
    db.scope.mockResolvedValue(new Set(["other"]));
    expect((await loadInboxAction("field","all"))?.rows).toEqual([]);
    expect(db.comment.findMany).not.toHaveBeenCalled();
  });
  it("continues through an empty first batch without restarting pagination",async()=>{
    db.page.findMany.mockResolvedValue([]);
    db.notification.findMany.mockResolvedValue(Array.from({length:51},(_,i)=>({...sample,id:"r"+i})));
    expect(await loadInboxAction("field","all","previous")).toMatchObject({rows:[],more:"r49"});
    expect(db.notification.findMany.mock.calls[0][0]).toMatchObject({cursor:{id:"previous"},skip:1});
  });
});

describe("archive and undo",()=>{
  it.each([undefined,"one"])("does not overwrite the read flags for %s",async id=>{
    const result=await changeInboxAction("field","archive",id);
    const timestamp=result!.archivedAt!;
    const archivedAt=new Date(timestamp);
    const where=id?{...scope,id}:scope;
    expect(db.notification.updateMany).toHaveBeenCalledWith({where:{...where,archivedAt:null},data:{archivedAt}});
    await undoInboxArchiveAction("field",timestamp,id);
    expect(db.notification.updateMany).toHaveBeenLastCalledWith({where:{...where,archivedAt},data:{archivedAt:null}});
  });
  it("rejects malformed IDs, missing access and expired undo", async()=>{
    expect(await changeInboxAction("field","archive","")).toBeNull();
    expect(await changeInboxAction("field","restore")).toBeNull();
    expect(await undoInboxArchiveAction("field",Date.now()-65_000)).toBeNull();
    db.access.mockResolvedValue(null);
    expect(await undoInboxArchiveAction("field",Date.now(),"one")).toBeNull();
    expect(db.notification.updateMany).not.toHaveBeenCalled();
  });
});

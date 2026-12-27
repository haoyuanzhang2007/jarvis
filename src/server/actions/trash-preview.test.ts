import {vi,it,expect,beforeEach} from "vitest";
const mock=vi.hoisted(()=>({access:vi.fn(),navigation:vi.fn(),readable:vi.fn(),index:vi.fn(),page:vi.fn()}));
vi.mock("@/lib/auth",()=>({requireUser:async()=>({id:"alice"})}));
vi.mock("@/lib/db",()=>({prisma:{page:{findFirst:mock.page}}}));
vi.mock("@/lib/permissions",()=>({getWorkspaceAccess:mock.access,canEditContent:(role:string)=>role!=="GUEST"}));
vi.mock("@/lib/guest-access",()=>({pageScopeFor:mock.navigation,searchScopeFor:mock.readable}));
vi.mock("@/server/queries/workspaces",()=>({getTrash:mock.index}));
import {trashExcerptAction,trashIndexAction} from "./trash-preview";

beforeEach(()=>{
 vi.clearAllMocks();
 mock.access.mockResolvedValue({role:"GUEST"});
 mock.navigation.mockResolvedValue(new Set(["shared","ancestor"]));
 mock.readable.mockResolvedValue(new Set(["shared"]));
 mock.index.mockResolvedValue([{id:"shared",deletedAt:new Date(1000)}]);
});
it("does not expose a trashed title or excerpt outside a workspace",async()=>{
 mock.access.mockResolvedValue(null);
 expect(await trashIndexAction("ws")).toBeNull();
 expect(await trashExcerptAction("ws","shared")).toBeNull();
 expect(mock.index).not.toHaveBeenCalled();
 expect(mock.page).not.toHaveBeenCalled();
});
it("uses the navigation scope for titles and the narrower read scope for content",async()=>{
 expect(await trashIndexAction("ws")).toEqual({editable:false,pages:[{id:"shared",deletedAt:1000}]});
 expect(mock.index).toHaveBeenCalledWith("ws",new Set(["shared","ancestor"]));
 expect(await trashExcerptAction("ws","ancestor")).toBeNull();
 expect(mock.page).not.toHaveBeenCalled();
 mock.page.mockResolvedValue({content:{type:"doc",content:[{type:"paragraph",content:[{type:"text",text:"b".repeat(5000)}]}]}});
 expect(await trashExcerptAction("ws","shared")).toEqual({text:"b".repeat(4000),truncated:true});
 expect(mock.page).toHaveBeenCalledWith({where:{id:"shared",workspaceId:"ws",deletedAt:{not:null}},select:{content:true}});
});
it("fails closed after a restore or a permanent delete",async()=>{
 mock.access.mockResolvedValue({role:"OWNER"});
 mock.readable.mockResolvedValue(null);
 mock.page.mockResolvedValue(null);
 expect(await trashExcerptAction("ws","gone")).toBeNull();
});

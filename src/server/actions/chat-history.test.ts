import {beforeEach,describe,expect,it,vi} from "vitest";
import {chatInsightsAction,chatExcerptAction,filteredChatsAction,markChatAction,searchChatHistoryAction} from "./chat-history";
const f=vi.hoisted(()=>({
 user:vi.fn(async()=>({id:"viewer"})),access:vi.fn(async()=>({role:"OWNER"})), refresh:vi.fn(),
 search:vi.fn(), index:vi.fn(), marker:vi.fn(), insights:vi.fn(), excerpt:vi.fn(),
}));
vi.mock("next/cache",()=>({revalidatePath:f.refresh}));
vi.mock("@/lib/auth",()=>({requireUser:f.user}));
vi.mock("@/lib/permissions",()=>({getWorkspaceAccess:f.access,canEditContent:(r:string)=>r==="OWNER"}));
vi.mock("@/server/queries/chat-history",()=>({
 searchHistory:f.search,chatIndex:f.index,setChatMarker:f.marker,historyInsights:f.insights,historyExcerpt:f.excerpt
}));
const actor={workspaceId:"ws",userId:"viewer"};
const day=86400000;
const days=Array.from({length:8},(_,i)=>Date.now()+(i-6)*day);
const unavailable={error:"This conversation is unavailable."};
beforeEach(()=>{vi.clearAllMocks();f.access.mockResolvedValue({role:"OWNER"})});
describe("private history operations",()=>{
 it("rejects inaccessible workspaces before reading conversation state",async()=>{
  f.access.mockResolvedValue({role:"GUEST"});
  expect(await searchChatHistoryAction("ws","",0,"agents")).toEqual(unavailable);
  expect(await filteredChatsAction("ws","archived")).toEqual(unavailable);
  expect(await markChatAction("ws","id","unread",false)).toEqual(unavailable);
  expect(await chatExcerptAction("ws","id","")).toEqual(unavailable);
  expect(await chatInsightsAction("ws",days,"all")).toEqual(unavailable);
  for(const spy of [f.search,f.index,f.marker,f.excerpt,f.insights,f.refresh])expect(spy).not.toHaveBeenCalled();
 });
 it("validates caller-provided scopes and cursors",async()=>{
  expect(await filteredChatsAction("ws","owner" as "agents")).toEqual(unavailable);
  expect(await searchChatHistoryAction("ws","",0,"else" as "agents")).toEqual(unavailable);
  expect(await searchChatHistoryAction("ws","%",-1)).toEqual(unavailable);
  expect(await chatExcerptAction("ws","x\0","")).toEqual(unavailable);
  expect(await markChatAction("ws","id","unread",1 as unknown as boolean)).toEqual(unavailable);
  expect(f.search).not.toHaveBeenCalled();
  await searchChatHistoryAction("ws","%",40,"agents");
  expect(f.search).toHaveBeenCalledWith(actor,"%",40,"agents");
  await filteredChatsAction("ws","agents");
  expect(f.index).toHaveBeenCalledWith(actor,false,100,true);
 });
 it("allows local calendar boundaries with DST but rejects arbitrary buckets",async()=>{
   const dst=days.map((n,i)=>i<=3?n:n-3600000);
   await chatInsightsAction("ws",dst,"personal");
   expect(f.insights).toHaveBeenCalledWith(actor,dst,"personal");
   for(const bad of [days.slice(1),days.slice().reverse(),days.map(n=>n-4000*day),Array(8).fill(Date.now())])
     expect(await chatInsightsAction("ws",bad,"agents")).toEqual(unavailable);
   expect(f.insights).toHaveBeenCalledTimes(1);
 });
 it("revalidates only a successful private mark",async()=>{
   f.marker.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
   expect(await markChatAction("ws","missing","archived",true)).toEqual(unavailable);
   expect(f.refresh).not.toHaveBeenCalled();
   expect(await markChatAction("ws","id","archived",true)).toEqual({ok:true});
   expect(f.refresh).toHaveBeenCalledWith("/w","layout");
 });
});

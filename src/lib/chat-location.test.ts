import {describe,expect,it} from "vitest";
import {assistantHref,assistantPage,assistantTabId,assistantTabs,assistantView,chatScope,type AssistantPage} from "./chat-location";
import {tabLocation} from "./workspace-tabs";
const base="/w/personal/";
describe("addressing assistant tabs",()=>{
 it.each<AssistantPage>([
   {kind:"new"},{kind:"chat",id:"a-b_4"},{kind:"agent",id:"a-b_4"}
 ])("preserves the identity of $kind",page=>{
    const view=assistantView(page);
    expect(assistantPage(view)).toEqual(page);
    const href=assistantHref(base,page);
    expect(href).toBe(base+"ai"+(view?"?v="+view:""));
    const node=assistantTabs(new Map(),[],[],page,"Assistant").get(assistantTabId(page));
    expect(node?.assistant).toEqual(page);
    expect(tabLocation(base,node!)).toBe(href);
 });
 it("drops malformed inputs and never inserts an agent into the real page list",()=>{
   for(const target of [null,"","agent-","chat-../shared","agent-a&chat=hidden","chat-a?b","chat-<b>","agent-"+"a".repeat(129)])expect(assistantPage(target)).toEqual({kind:"new"});
   const pages=new Map();
   const tabs=assistantTabs(pages,[{id:"abc",title:"Notes"}],[{id:"abc",name:"Tutor"}],null,"Assistant");
   expect(tabs.get("latent-ai-chat-abc")?.title).toBe("Notes");
   expect(tabs.get("latent-ai-agent-abc")?.title).toBe("Tutor");
   expect(pages.size).toBe(0);
 });
 it("validates named chat scopes",()=>{
   expect([null,true,"pinned","agents","archived","admin",{}].map(chatScope)).toEqual(["all","all","pinned","agents","archived","all","all"]);
 });
});

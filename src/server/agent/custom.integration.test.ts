import {afterAll,beforeAll,describe,expect,it,vi} from "vitest";
import type {PrismaClient} from "@prisma/client";
import {embeddedDatabase} from "../testing/embedded";
import {blankAgent,type AgentEdit} from "@/lib/custom-agent";
import {CODEX_DEFAULT_MODEL as model} from "@/lib/codex-model";
import {agentMention,agentPrompt,customAgentMention,readAnswer} from "@/lib/discussion-agent";
import {displayComment} from "@/lib/comment-draft";
import {ALL_SOURCES} from "@/lib/agent-sources";
import {saveCustomAgent,getCustomAgent,removeCustomAgent,agentCards} from "./custom";
import {fromMarkdown} from "./documents";
import {json} from "./common";
import {enqueueEvent} from "./trigger-events";
import {cancelExecution,claimExecution,finishExecution,isExecutionLive,queueScheduled,readyForWork,RUN_LIMIT} from "./execution-queue";
import {newTrigger,type TriggerKind} from "@/lib/agent-trigger";
import {prepareAgent} from "./runtime";
import {undoChanges} from "./journal";
import {finishReceipt} from "./response";
import * as provider from "@/lib/ai-provider";
import {routineLibrary,setRoutineEnabled} from "./routines";
import {performExecution} from "./trigger-runner";
import type {TriggerUpdate} from "@/lib/agent-trigger";
import {assignDiscussion} from "../discussions/assign";
import {claim,finish} from "../discussions/jobs";
import {chatIndex,setChatMarker,setPin,historyWindow,historyExcerpt,historyInsights,searchHistory} from "../queries/chat-history";

const ctx=vi.hoisted(()=>({db:null as PrismaClient|null}));
vi.mock("@/lib/db",()=>({get prisma(){
 if(!ctx.db)throw Error("missing test database");
 return ctx.db;
}}));
vi.mock("../codex/access",()=>({codexOwner:async(ws:string,id?:string)=>ws===workspaceId&&(!id||id===userId)?userId:null}));
const userId="clocalagentowner",workspaceId="ctestagentws";
const actor={userId,workspaceId};
const wrong={userId:"not-owner",workspaceId};
let db:PrismaClient,instance:Awaited<ReturnType<typeof embeddedDatabase>>;
let pageId:string;
const build=(name:string):AgentEdit=>({...blankAgent(),name,instructions:"Keep the original references and explain notation.",model:model+":low",pageIds:[pageId]});
beforeAll(async()=>{
 vi.stubEnv("LATENT_LOCAL","1");
 instance=await embeddedDatabase();
 db=instance.client;
 ctx.db=db;
 await db.user.create({data:{id:userId,email:"test-agents@example.invalid",name:"Local",passwordHash:"!"}});
 await db.workspace.create({data:{id:workspaceId,ownerId:userId,slug:"agents",name:"Course notes",
  aiProvider:{create:{provider:"codex",model,enabled:true}},members:{create:{userId,role:"OWNER"}}}});
 pageId=(await db.page.create({data:{createdById:userId,workspaceId,title:"Class notes",content:json(fromMarkdown("Work in sections."))}})).id;
},45000);
afterAll(async()=>{ctx.db=null;await instance?.close();vi.unstubAllEnvs()},30000);

describe("Private Codex agents and conversation navigation",()=>{
 it("checks the owner, source and skill scope, exact model and edit revision",async()=>{
  await expect(saveCustomAgent(wrong,build("Elsewhere"))).rejects.toThrow("Connect local");
  await expect(saveCustomAgent(actor,{...build("Bad"),pageIds:["other"]})).rejects.toThrow("pages");
  await expect(saveCustomAgent(actor,{...build("Bad"),skillIds:[pageId]})).rejects.toThrow("skills");
  await expect(saveCustomAgent(actor,{...build("Bad"),model:"bad:choice"})).rejects.toThrow("model");
  const card=await saveCustomAgent(actor,build("Tutor"));
  expect(card.model).toBe("gpt-6.3-astra:low");
  expect(await agentCards(actor)).toEqual([card]);
  expect(card).not.toHaveProperty("instructions");
  expect(await getCustomAgent(wrong,card.id)).toBeNull();
  expect(await getCustomAgent(actor,card.id,"unknown-thread")).toBeNull();
  const stored=await getCustomAgent(actor,card.id);
  expect(stored?.pageIds).toEqual([pageId]);
  const changed=await saveCustomAgent(actor,{...stored,model:"auto"});
  expect(changed.model).toBe("auto");
  expect(changed.version).not.toBe(card.version);
  await expect(saveCustomAgent(actor,stored)).rejects.toThrow("changed");
  await expect(removeCustomAgent(actor,{id:card.id,version:card.version})).rejects.toThrow("changed");
  await removeCustomAgent(actor,{id:changed.id,version:changed.version});
  expect(await agentCards(actor)).toEqual([]);
 });

 it("preserves live granted skills and reference pages while respecting source controls",async()=>{
  const page=await db.page.create({data:{workspaceId,title:"Worked example",createdById:userId,content:json(fromMarkdown("Cite the source number."))}});
  await db.agentSkill.create({data:{...actor,pageId:page.id,enabled:true,automatic:false,description:"Give an example."}});
  const card=await saveCustomAgent(actor,{...build("Editor"),model:null,skillIds:[page.id]});
  const thread=await db.chatThread.create({data:{title:"Report",agentId:card.id,workspaceId,createdById:userId}});
  const assigned=await getCustomAgent(actor,card.id,thread.id);
  const input={...actor,threadId:thread.id,assigned,question:"Read the original guide",history:0,model,sourcePageIds:[]};
  const result=await prepareAgent(input,()=>{});
  expect(result.run.assistantName).toBe("Editor");
  expect(result.context).toContain("Keep the original references");
  expect(result.context).toContain("agentReference");
  expect(result.context).toContain("Class notes");
  expect(result.context).toContain("Give an example");
  expect(result.run.skills?.get(page.id)?.explicit).toBe(true);
  const limited=await prepareAgent({...input,sources:{workspace:false,files:false,followPage:false},readOnly:true},()=>{});
  expect(limited.context).not.toContain("Give an example");
  expect(limited.context).not.toContain("Class notes");
  expect(limited.run.limit?.pages.size).toBe(0);
  await db.chatMessage.create({data:{threadId:thread.id,userId,body:"Keep my saved report."}});
  await removeCustomAgent(actor,{id:card.id,version:card.version});
  const retained=await historyWindow(actor,thread.id);
  expect(retained?.agentId).toBeNull();
  expect(retained?.messages[0]?.body).toBe("Keep my saved report.");
 });

 it("binds explicit mentions and follow-ups by immutable id, without borrowing another agent’s history",async()=>{
  const card=await saveCustomAgent(actor,build("Lecture coach"));
  const token=customAgentMention("Earlier name",card.id);
  const body=token+" Revise this article.";
  const mention=agentMention(body);
  expect(mention?.agentId).toBe(card.id);
  expect(agentPrompt(body,mention)).toBe("Revise this article.");
  expect(displayComment(body).value).toBe("@Earlier name Revise this article.");
  expect(agentMention("> "+body)).toBeNull();
  const request=async(body:string,parentId?:string)=>{
   const result=await assignDiscussion(actor,pageId,body,parentId??null);
   if("error" in result)throw Error(result.error);
   const comment=await db.comment.create({data:{pageId,parentId,authorId:userId,body,agent:json(result.assignment)}});
   return db.$transaction(tx=>claim(tx,actor,{id:result.assignment.id,commentId:comment.id,retry:false}));
  };
  const root=await request(body);
  expect(root.active.name).toBe("Lecture coach");
  expect(root.active.agentId).toBe(card.id);
  expect(root.question).toBe("Revise this article.");
  const assigned=await getCustomAgent(actor,card.id,root.threadId);
  expect(assigned?.id).toBe(card.id);
  const agent=await prepareAgent({...actor,...root,assigned,activePageId:pageId,history:0,sources:ALL_SOURCES,model},()=>{});
  const signal=new AbortController().signal;
  expect((await agent.tools.call("read_page",{pageId},signal)).success).toBe(true);
  const change=await agent.tools.call("edit_page",{pageId,action:"replace_text",find:"sections",text:"chapters"},signal);
  expect(change.success,change.text).toBe(true);
  expect(await finishReceipt(agent.run,"Read the whole page.",{steps:[],elapsedMs:10})).toBe(true);
  expect(await db.$transaction(tx=>finish(tx,root,true,false))).toBe(true);
  const parentId=root.discussion.rootId;
  const reply=await db.comment.findFirstOrThrow({where:{parentId}});
  expect(readAnswer(reply.agent)?.agentId).toBe(card.id);
  const saved=async()=>JSON.stringify((await db.page.findUniqueOrThrow({where:{id:pageId}})).content);
  expect(await saved()).toContain("chapters");
  await undoChanges(actor,root.threadId,root.messageId);
  expect(await saved()).toContain("sections");
  const follow=await request("What is missing?",parentId);
  expect(follow.active.agentId).toBe(card.id);
  expect(follow.threadId).toBe(root.threadId);
  await db.$transaction(tx=>finish(tx,follow,false,true));
  const primary=await request("@AI Finish the report.",parentId);
  expect(primary.active.agentId).toBeUndefined();
  expect(primary.threadId).not.toBe(root.threadId);
  await db.$transaction(tx=>finish(tx,primary,false,true));
 });

 it("scopes agent searches before pagination, including the oldest page of results",async()=>{
   const card=await saveCustomAgent(actor,build("Survey tutor"));
   const ids=Array.from({length:148},(_,i)=>"ctesthistory"+String(i).padStart(3,"0"));
   await db.chatThread.createMany({data:ids.map((id,i)=>({
     id,workspaceId,createdById:userId,agentId:i<43?card.id:null,title:"Sampling "+i,updatedAt:new Date(1000000+i)
   }))});
   const subset=await chatIndex(actor,false,100,true);
   expect(subset.map(t=>t.id)).toContain(ids[0]);
   const first=await searchHistory(actor,"Sampling ",0,"agents");
   expect(first.items).toHaveLength(40);
   expect(first.next).toBe(40);
   const last=await searchHistory(actor,"Sampling ",first.next!,"agents");
   expect(last.items.map(t=>t.id)).toEqual(ids.slice(0,3).reverse());
   expect(last.next).toBeNull();
   await setChatMarker(actor,ids[0],"archived",true);
   expect((await searchHistory(actor,"Sampling ",40,"agents")).items).toHaveLength(2);
   expect((await searchHistory(actor,"Sampling ",0,"archived")).items.map(r=>r.id)).toEqual([ids[0]]);
   await db.chatThread.deleteMany({where:{id:{in:ids}}});
 });
 it("keeps per-user markers and only fetches messages when a chat is selected",async()=>{
   const thread=await db.chatThread.create({data:{workspaceId,createdById:userId,title:"Field survey",
    messages:{create:[{userId,body:"Check lagoon data"},{role:"assistant",body:"Grey plover count: 42."}]}}});
   const id=thread.id;
   expect(await setChatMarker(wrong,id,"unread",true)).toBe(false);
   expect(await setChatMarker(actor,id,"unread",true)).toBe(true);
   expect(await setPin(actor,id,true)).toBe(true);
   const list=await chatIndex(actor);
   expect(list[0]).toMatchObject({id,unread:true,summaryOnly:true,messages:[]});
   expect(JSON.stringify(list)).not.toContain("plover");
   expect(await setChatMarker(actor,id,"archived",true)).toBe(true);
   expect((await chatIndex(actor)).some(t=>t.id===id)).toBe(false);
   expect((await chatIndex(actor,true))[0]).toMatchObject({id,unread:true});
   expect((await searchHistory(actor,"plover",0,"archived")).items.map(r=>r.id)).toEqual([id]);
   expect((await searchHistory(actor,"plover",0,"pinned")).items).toEqual([]);
   expect((await searchHistory(actor,"plover",0,"recent")).items).toEqual([]);
   expect((await searchHistory(wrong,"plover",0,"archived")).items).toEqual([]);
   await setChatMarker(actor,id,"archived",false);
   expect((await searchHistory(actor,"plover",0,"agents")).items).toEqual([]);
   expect((await searchHistory(actor,"plover",0,"recent")).items.map(item=>item.id)).toEqual([id]);
   expect((await searchHistory(wrong,"plover",0,"recent")).items).toEqual([]);
   expect((await searchHistory(actor,"plover",0,"pinned")).items.map(r=>r.id)).toEqual([id]);
   expect((await searchHistory(actor,"plover",0,"archived")).items).toEqual([]);
   expect((await chatIndex(actor))[0].pinnedAt).not.toBeNull();
   expect(await historyExcerpt(wrong,id,"plover")).toEqual([]);
   expect(await historyExcerpt(actor,id,"plover")).toEqual([{user:false,text:"Grey plover count: 42."}]);
   const now=Date.now();
   const stats=await historyInsights(actor,[now-86400000,now+86400000],"personal");
   expect(stats.rows.find(t=>t.id===id)).toMatchObject({messages:1,replies:1});
 });
});

const rule=(kind:TriggerKind,page:string|null=null)=>({...newTrigger(kind),pageId:page,instruction:"List the next actions.",enabled:true});
describe("local agent execution queue",()=>{
 it("shows only owner schedules, keeps unrelated rules intact and rejects a stale toggle",async()=>{
   const card=await saveCustomAgent(actor,{...build("Field work"),triggers:[
     rule("schedule"),rule("comment",pageId),{...rule("schedule"),enabled:false}
   ]});
   expect(await routineLibrary(wrong)).toEqual([]);
   const rows=await routineLibrary(actor);
   expect(rows).toHaveLength(2);
   expect(JSON.stringify(rows)).not.toContain("Keep the original references");
   const enabled=rows.find(row=>row.enabled)!;
   expect(enabled.next).toBeGreaterThan(Date.now());
   await expect(setRoutineEnabled(wrong,card.id,enabled.id,card.version,false)).rejects.toThrow("changed");
   await setRoutineEnabled(actor,card.id,enabled.id,card.version,false);
   await expect(setRoutineEnabled(actor,card.id,enabled.id,card.version,true)).rejects.toThrow("changed");
   const paused=await routineLibrary(actor);
   expect(paused.every(row=>!row.enabled&&row.next===null)).toBe(true);
   const updated=(await getCustomAgent(actor,card.id))!;
   expect(updated.triggers?.find(rule=>rule.kind==="comment")?.enabled).toBe(true);
   expect(updated.hasTriggers).toBe(true);
   await setRoutineEnabled(actor,card.id,enabled.id,updated.version,true);
   const resumed=(await routineLibrary(actor)).find(row=>row.id===enabled.id)!;
   expect(resumed.enabled).toBe(true);
   expect(resumed.next).toBeGreaterThan(Date.now());
   await removeCustomAgent(actor,{id:card.id,version:resumed.version});
 });
 it("stores schedules with the profile, takes an occurrence only once and avoids backlogs",async()=>{
   const card=await saveCustomAgent(actor,{...build("Scheduled notes"),triggers:[rule("schedule")]});
   expect(card.hasTriggers).toBe(true);
   const saved=await getCustomAgent(actor,card.id);
   const [draft]=saved!.triggers!;
   const before=await db.agentTrigger.findUniqueOrThrow({where:{id:draft.id}});
   expect(before.nextAt).not.toBeNull();
   const edited=await saveCustomAgent(actor,{...saved!,description:"A different description"});
   const after=await db.agentTrigger.findUniqueOrThrow({where:{id:draft.id}});
   expect(after.nextAt).toEqual(before.nextAt);
   expect(after.updatedAt).toEqual(before.updatedAt);
   await expect(saveCustomAgent(actor,{...build("Copied identifier"),triggers:[draft]})).rejects.toThrow("trigger changed");
   const due=after.nextAt!;
   expect(await queueScheduled(wrong,due)).toBe(0);
   expect(await queueScheduled(actor,new Date(+due-1))).toBe(0);
   const raced=await Promise.all([queueScheduled(actor,due),queueScheduled(actor,due)]);
   expect(raced[0]+raced[1]).toBe(1);
   const next=(await db.agentTrigger.findUniqueOrThrow({where:{id:draft.id}})).nextAt!;
   expect(next.getTime()).toBeGreaterThan(+due);
   expect(await queueScheduled(actor,new Date(+next+3600_001))).toBe(0);
   expect(await db.agentExecution.count({where:{agentId:card.id}})).toBe(1);
   await removeCustomAgent(actor,{id:card.id,version:edited.version});
   expect(await db.agentExecution.count({where:{agentId:card.id}})).toBe(0);
 });
 it("allows one local runner, handles stop and keeps interrupted edits from being replayed",async()=>{
   const card=await saveCustomAgent(actor,{...build("Comments"),triggers:[rule("comment",pageId)]});
   const first=await db.comment.create({data:{authorId:userId,pageId,body:"First post"}});
   const second=await db.comment.create({data:{authorId:userId,pageId,body:"Next post"}});
   const firstPost={kind:"comment" as const,pageId,commentId:first.id};
   expect(await enqueueEvent(wrong,firstPost)).toBe(0);
   expect(await enqueueEvent(actor,firstPost)).toBe(1);
   expect(await enqueueEvent(actor,firstPost)).toBe(0);
   expect(await enqueueEvent(actor,{...firstPost,commentId:second.id})).toBe(1);
   expect(await readyForWork(actor)).toBe(true);
   expect(await claimExecution(wrong)).toBeNull();
   const jobs=await Promise.all([claimExecution(actor),claimExecution(actor)]);
   expect(jobs.filter(Boolean)).toHaveLength(1);
   const one=jobs.find(j=>!!j)!;
   expect(one.event.kind).toBe("comment");
   expect(await isExecutionLive(actor,one)).toBe(true);
   expect(await readyForWork(actor)).toBe(false);
   expect(await cancelExecution(wrong,one.id)).toBe(false);
   expect(await cancelExecution(actor,one.id)).toBe(true);
   expect(await isExecutionLive(actor,one)).toBe(false);
   await finishExecution(actor,one,"completed");
   expect((await db.agentExecution.findUniqueOrThrow({where:{id:one.id}})).state).toBe("cancelled");
   const two=(await claimExecution(actor))!;
   expect(two.id).not.toBe(one.id);
   expect(two.threadId).not.toBe(one.threadId);
   await readyForWork(actor,new Date(Date.now()+RUN_LIMIT+62000));
   expect((await db.agentExecution.findUniqueOrThrow({where:{id:two.id}})).state).toBe("failed");
   expect(await claimExecution(actor)).toBeNull();
   await removeCustomAgent(actor,{id:card.id,version:card.version});
 });
 it("matches a specific database property and invalidates a queue after a settings change",async()=>{
   const table=await db.page.create({data:{workspaceId,title:"Survey",type:"DATABASE",createdById:userId}});
   const field=await db.property.create({data:{databasePageId:table.id,name:"Site",type:"TEXT",position:0}});
   const row=await db.page.create({data:{workspaceId,parentId:table.id,title:"Estuary",createdById:userId}});
   const onUpdate={...rule("property",table.id),propertyId:field.id};
   await expect(saveCustomAgent(actor,{...build("Bad source"),triggers:[rule("row-added",pageId)]})).rejects.toThrow("source");
   await expect(saveCustomAgent(actor,{...build("Bad property"),triggers:[{...onUpdate,propertyId:"unknown"}]})).rejects.toThrow("property");
   const card=await saveCustomAgent(actor,{...build("Survey notes"),triggers:[onUpdate]});
   const evt={kind:"property" as const,pageId:table.id,propertyId:field.id,rowIds:[row.id]};
   expect(await enqueueEvent(actor,{...evt,propertyId:"other"})).toBe(0);
   expect(await enqueueEvent(actor,evt)).toBe(1);
   const assigned=await getCustomAgent(actor,card.id);
   await saveCustomAgent(actor,{...assigned!,triggers:[]});
   expect(await claimExecution(actor)).toBeNull();
   expect((await db.agentExecution.findFirstOrThrow({where:{agentId:card.id}})).state).toBe("cancelled");
 });

 it("links a nested comment to its original discussion, edits a different page and retains Undo",async()=>{
   const source=await db.page.create({data:{workspaceId,title:"Feedback",createdById:userId}});
   const card=await saveCustomAgent(actor,{...build("Class editor"),triggers:[{
     ...rule("comment",source.id),instruction:"Apply this note to Class notes."
   }]});
   const parent=await db.comment.create({data:{authorId:userId,pageId:source.id,body:"Review the text.",quote:"First line"}});
   const reply=await db.comment.create({data:{authorId:userId,pageId:source.id,parentId:parent.id,body:"Use smaller chapters."}});
   expect(await enqueueEvent(actor,{kind:"comment",pageId:source.id,commentId:reply.id})).toBe(1);
   const job=(await claimExecution(actor))!;
   expect(job.event).toMatchObject({commentId:reply.id,discussionId:parent.id});
   const updates:TriggerUpdate[]=[];
   const tools:string[]=[];
   const stream=vi.spyOn(provider,"chatCompleteStream").mockImplementation(async function* (request,config,options){
     expect(config.model).toBe("gpt-6.3-astra");
     expect(config.decision?.effort).toBe("low");
     expect(request.context).toContain(reply.id);
     expect(request.context).toContain("Keep the original references");
     expect(request.user).toBe("Apply this note to Class notes.");
     options!.onAccepted!(config.decision!);
     const call=async(name:string,args:Record<string,unknown>)=>{
       const result=await options!.tools!.call(name,args,options!.signal!);
       expect(result.success,result.text).toBe(true);
       tools.push(name);
       return result.text;
     };
     const thread=await call("read_discussion",{});
     expect(thread).toContain("First line");
     expect(thread).toContain("Use smaller chapters.");
     expect(await call("read_page",{pageId})).toContain("Work in sections.");
     await call("edit_page",{pageId,action:"replace_text",find:"sections",text:"chapters"});
     yield "Applied the change.";
   });
   try{
     await performExecution(actor,job,frame=>updates.push(frame));
     expect(stream).toHaveBeenCalledTimes(1);
     expect(tools).toEqual(["read_discussion","read_page","edit_page"]);
     expect(updates).toMatchObject([{type:"started"},{type:"model",label:"GPT-6.3 Astra · Light"},
       {type:"finished",state:"completed",threadId:job.threadId,pages:[pageId]}]);
     const message=await db.chatMessage.findFirstOrThrow({where:{threadId:job.threadId,role:"assistant"}});
     expect(message.body).toBe("Applied the change.");
     const saved=async()=>JSON.stringify((await db.page.findUniqueOrThrow({where:{id:pageId}})).content);
     expect(await saved()).toContain("chapters");
     await undoChanges(actor,job.threadId,message.id);
     expect(await saved()).toContain("sections");
     expect(await readyForWork(actor)).toBe(false);
   }finally{
     stream.mockRestore();
     await removeCustomAgent(actor,{id:card.id,version:card.version});
   }
 });
 it("deduplicates a completed meeting, discards a superseded transcript and ignores a paused rule",async()=>{
   const blockId="cmeetingrecording";
   const content=(text:string)=>json({type:"doc",content:[{type:"meetingNotes",attrs:{id:blockId,
     transcript:text?[{at:0,speaker:"Speaker 1",text}]:[]}}]});
   const page=await db.page.create({data:{workspaceId,title:"Lecture",createdById:userId,content:content("")}});
   const card=await saveCustomAgent(actor,{...build("Meeting summary"),triggers:[rule("meeting")]});
   const event={kind:"meeting" as const,pageId:page.id,blockId};
   const update=(text:string)=>db.page.update({where:{id:page.id},data:{content:content(text)}});
   expect(await enqueueEvent(actor,event)).toBe(0);
   await update("First part.");
   expect(await enqueueEvent(wrong,event)).toBe(0);
   expect(await enqueueEvent(actor,event)).toBe(1);
   expect(await enqueueEvent(actor,event)).toBe(0);
   await update("First part. Resumed.");
   expect(await claimExecution(actor)).toBeNull();
   expect(await enqueueEvent(actor,event)).toBe(1);
   const fresh=(await claimExecution(actor))!;
   expect(fresh.event).toEqual(event);
   await finishExecution(actor,fresh,"completed");
   const saved=(await getCustomAgent(actor,card.id))!;
   const paused=await saveCustomAgent(actor,{...saved,triggers:saved.triggers!.map(t=>({...t,enabled:false}))});
   await update("Final part.");
   expect(await enqueueEvent(actor,event)).toBe(0);
   expect(await readyForWork(actor)).toBe(false);
   await removeCustomAgent(actor,{id:card.id,version:paused.version});
 });
});

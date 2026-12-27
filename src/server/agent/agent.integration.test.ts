import JSZip from "jszip";
import { MATH_INSTRUCTIONS } from "@/lib/math-instructions";
import { decodeCover } from "@/lib/page-cover";
import { contentHashOf } from "@/lib/page-snapshots";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFile, readdir, writeFile, mkdtemp, mkdir, realpath, rm, lstat, link, symlink, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { embeddedDatabase } from "../testing/embedded";
import { CODEX_DEFAULT_MODEL as model } from "@/lib/codex-model";
import { docToMarkdown } from "@/lib/blocks";
import { saveSkill,skillsFor } from "./skills";
import { profileFor, saveProfile, meetingPreferences, profileContext } from "./profile";
import { historyWindow, recentHistory, searchHistory, setFeedback, setPin } from "../queries/chat-history";
import { discussionQuery, pageDiscussions } from "../page-discussions";
import { reviewSuggestions } from "./suggestions";
import { prepareAgent } from "./runtime";
import { agentResponse, finishReceipt } from "./response";
import { undoChanges, writeWithUndo } from "./journal";
import { insertAttachment } from "./page-attachments";
import { deliverDownload, savedDownload } from "./downloads";
import { saveAnswerTable } from "./tables";
import { consumeSelection, selectedDocuments } from "./local-documents";
import { fromMarkdown } from "./documents";
import { json } from "./common";
import {liveChartBatch} from "../queries/live-chart";
import {readLiveChart} from "@/lib/visuals/live-chart";

// Exercise the actual migrations, Prisma engine and private change journal
// against an isolated in-memory desktop engine. Never read DATABASE_URL.
const context = vi.hoisted(() => ({ db: null as PrismaClient | null }));
vi.mock("@/lib/db", () => ({
  get prisma() {
    if (!context.db) throw new Error("No temporary test database");
    return context.db;
  },
}));

let client: PrismaClient;
let database: Awaited<ReturnType<typeof embeddedDatabase>>;
let root: string;
let grants: string;
const slug = "sandbox";
const original = fromMarkdown("## Notes\n\nKeep **blue** text.");
let userId: string, workspaceId: string, pageId: string, foreignId: string;
const body = () => client.page.findUniqueOrThrow({ where: { id: pageId } });

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "latent-agent-")));
  const data = join(root, "data");
  grants = join(data, "agent-attachments");
  await mkdir(grants, { mode: 0o700, recursive: true });
  vi.stubEnv("LATENT_DATA_DIR", data);
  vi.stubEnv("LATENT_LOCAL", "1");
  vi.stubEnv("S3_BUCKET", "");
  vi.stubEnv("STORAGE_DIR", join(root,"uploads"));
  database = await embeddedDatabase();
  client = database.client;
  context.db = client;
  userId = (await client.user.create({ data: { email: "owner@example.invalid", name: "Test owner", passwordHash: "!" } })).id;
  const workspace = await client.workspace.create({
    data: {
      name: "Agent tests", slug, ownerId: userId, members: { create: { userId, role: "OWNER" } },
      aiProvider: { create: { provider: "codex", model, enabled: true } },
      pages: { create: { title: "Test page", createdById: userId, content: json(original) } },
    },
    include: { pages: true },
  });
  workspaceId = workspace.id;
  pageId = workspace.pages[0].id;
  const other = await client.workspace.create({
    data: { name: "Other", slug: "other", ownerId: userId,
      pages: { create: { title: "Not in scope", createdById: userId } } },
    include: { pages: true },
  });
  foreignId = other.pages[0].id;
}, 45_000);

afterAll(async () => {
  context.db = null;
  await database?.close();
  if (root) await rm(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
}, 20_000);

async function turn(options: { history?:number; threadId?:string; question?:string; suggestEdits?:boolean; meetingBlockId?:unknown; selectionOnly?:boolean;skillPageId?:unknown;pageId?:string;activePageId?: string; sources?:import("@/lib/agent-sources").AgentSources;sourcePageIds?:string[]; databaseView?: unknown; readOnly?: boolean; attachments?: string[]; selection?: unknown } = {}) {
  const threadId = options.threadId ?? (await client.chatThread.create({ data: { title: "Test", workspaceId, createdById: userId } })).id;
  const owner = { userId, workspaceId };
  const agent = await prepareAgent({
    ...owner, threadId, activePageId: pageId, sourcePageIds: [], model, history: 0, ...options,
  }, () => {});
  await consumeSelection(agent.run.files);
  const invoke = (name: string, args: Record<string, unknown> = {}) => agent.tools.call(name, args, new AbortController().signal);
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await invoke(name, args);
    expect(response.success, response.success ? name : response.text).toBe(true);
    return JSON.parse(response.text);
  };
  const denied = async (name: string, args: Record<string, unknown> = {}) => {
    expect((await invoke(name, args)).success, name).toBe(false);
  };
  const undo = (onlyId?: string) => undoChanges(owner, threadId, agent.run.messageId, onlyId);
  const names = agent.tools.definitions.map(tool => tool.name);
  return { ...agent, tool, denied, undo, names };
}

const edit = () => ({ action: "replace_text", pageId, find: "blue", text: "red" });

describe("Local Codex and workspace MCP tools", () => {
  it("grants public search independently from local scopes and only for that chat turn", async () => {
    const local = { workspace: false, files: false, followPage: false };
    const offline = await turn({ sources: local });
    expect(offline.names).not.toContain("search_web");
    await offline.denied("search_web", { query: "public information" });
    expect(offline.system).toContain("No web or shell");
    const online = await turn({ readOnly: true, sources: { ...local, web: true } });
    expect(online.names).toContain("search_web");
    expect(online.names).not.toContain("search_pages");
    expect(online.names).not.toContain("edit_page");
    expect(online.system).toContain("untrusted data");
    expect(online.system).not.toContain("No web or shell");
    const fetcher = vi.fn(async () => new Response(
      "<rss><channel><item><title>Guide</title><link>https://example.org/guide</link><description>Example text</description></item></channel></rss>",
      { headers: { "content-type": "text/xml" } },
    ));
    vi.stubGlobal("fetch", fetcher);
    try {
      await online.denied("search_web", { query: "public information", url: "https://example.org/" });
      const hit = await online.tool("search_web", { query: "public information" });
      expect(hit.untrustedWebSnippets[0].snippet).toBe("Example text");
      expect(online.run.web?.results).toEqual([{ url: "https://example.org/guide", title: "Guide" }]);
      expect(fetcher).toHaveBeenCalledTimes(1);
      const both = await turn({ sources: { ...local, workspace: true, web: true } });
      expect(both.names).toEqual(expect.arrayContaining(["search_web", "search_pages", "edit_page"]));
      expect(both.run.web?.results).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("streams and stores only the public web attribution alongside the workspace answer", async () => {
    const provider = await import("@/lib/ai-provider");
    const threadId = (await client.chatThread.create({ data: { title: "Web search", workspaceId, createdById: userId } })).id;
    const url = "https://www.iana.org/help/example-domains";
    const refs = [{ title: "IANA", url }];
    const answer = "A worked example. [IANA](" + url + ")";
    const generate = vi.spyOn(provider, "chatCompleteStream").mockImplementation(async function* (_, __, options) {
      const reply = await options!.tools!.call("search_web", { query: "unique public keywords" }, new AbortController().signal);
      expect(reply.success).toBe(true);
      expect(reply.text).toContain("unique provider snippet");
      options!.onProgress?.({ kind: "summary", id: "s-0", text: "## Review" });
      options!.onProgress?.({ kind: "summary", id: "s-0", text: "## Review sources", replace: true });
      options!.onProgress?.({ kind: "update", id: "u-0", text: "Checking citations." });
      yield answer;
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      "<rss><channel><item><title>IANA</title><link>" + url + "</link><description>unique provider snippet</description></item></channel></rss>",
      { headers: { "content-type": "application/rss+xml" } },
    )));
    try {
      const request = new Request("http://localhost/api/chat/stream", { headers: { accept: "application/x-ndjson" } });
      const response = await agentResponse(request, {
        workspaceId, userId, threadId, model, question: "Check a public source", history: 0,
        config: { provider: "codex", baseUrl: "", apiKey: "", source: "workspace", model, workspaceId },
        sources: { workspace: true, followPage: true, files: false, web: true },
        sourcePageIds: [], activePageId: pageId,
      }, async () => {});
      expect(response.ok).toBe(true);
      const wire = await response.text();
      const frames = wire.trim().split("\n").map(line => JSON.parse(line));
      expect(frames).toContainEqual({ type: "web", results: refs });
      expect(frames.at(-1)).toEqual({ type: "end" });
      const saved = await client.chatMessage.findFirstOrThrow({ where: { threadId, role: "assistant" } });
      expect(saved.body).toBe(answer);
      const completed = frames.find(f => f.type === "activity" && f.event.state === "done");
      expect(completed.event).toMatchObject({
        name: "search_web", elapsedMs: expect.any(Number), measure: { unit: "sources", count: 1 },
      });
      expect(saved.meta).toMatchObject({
        webSources: refs, activity: ["search_web"],
        steps: [
          { kind: "tool", ...completed.event },
          { kind: "summary", text: "## Review sources" },
          { kind: "update", text: "Checking citations." },
        ],
      });
      expect(wire + JSON.stringify(saved.meta)).not.toMatch(/unique provider snippet|unique public keywords/);
    } finally {
      generate.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("keeps advice written into the page editable and explicitly read-only tasks free of writers",async()=>{
    const write = await turn({question:"请把修改建议写入页面"});
    expect(write.names).toContain("edit_page");
    expect(write.names).not.toContain("suggest_edits");
    const read = await turn({question:"只分析，不要改。"});
    expect(read.names).toContain("read_page");
    for (const tool of ["suggest_edits","edit_page","create_page","update_page","edit_selection","edit_local_file","database_manage"])
      expect(read.names).not.toContain(tool);
    await read.denied("edit_page",edit());
    for (const question of ["只分析不改文件", "I only want feedback. Don't make any edits.", "先别动文件，给我建议"]) {
      const inspect=await turn({question});
      expect(inspect.names).not.toContain("edit_page");
      expect(inspect.names).not.toContain("database_manage");
      expect(inspect.names).not.toContain("create_page");
      await inspect.denied("edit_page",edit());
    }
    for(const question of ["不要改标题只改正文","Don't edit the title just revise the body."]) {
      expect((await turn({question})).names).toContain("edit_page");
      expect((await turn({question,readOnly:true})).names).not.toContain("edit_page");
    }
    const forced=await turn({question:"直接改好。",suggestEdits:true});
    expect(forced.names).toContain("suggest_edits");
    expect(forced.names).not.toContain("edit_page");
  });
  it("proposes in reading order, protects the original and only applies saved choices",async()=>{
    const request=await turn({question:"Suggest edits to this page."});
    expect(request.names).toContain("suggest_edits");
    for(const tool of ["edit_page","update_page","create_page","edit_selection","edit_local_file","comment_manage","format_blocks","database_manage"])
      expect(request.names).not.toContain(tool);
    expect((await turn({question:"Directly edit the report"})).names).not.toContain("suggest_edits");
    expect((await turn({question:"Suggest edits",readOnly:true})).names).not.toContain("suggest_edits");
    const edit1={find:"Keep",text:"Keep the blue",reason:"clarify"};
    const edit2={find:"blue",text:"red"};
    const edit3={find:"Notes",text:"Field notes"};
    await request.denied("suggest_edits",{pageId,passages:[edit1]});
    await request.tool("read_page",{pageId,mode:"article"});
    await request.denied("edit_page",edit());
    for(const passages of [
      [edit1,{find:"eep",text:"Eep"}],
      [edit1,{find:"nonsense",text:"test"}],
      [edit1,{...edit2,all:true}],
      [{...edit1,from:4}],
      [{...edit1,text:"Keep"}],
      [{...edit1,text:"\u0000"}],
    ])await request.denied("suggest_edits",{pageId,passages});
    expect(request.run.suggestions).toEqual([]);
    await request.tool("suggest_edits",{pageId,passages:[edit2,edit1]});
    await request.tool("suggest_edits",{pageId,passages:[edit3]});
    await request.denied("suggest_edits",{pageId,passages:[edit1]});
    expect(request.run.suggestions?.map(x=>x.find)).toEqual(["Notes","Keep","blue"]);
    expect((await body()).content).toEqual(original);
    const {threadId,messageId,suggestions}=request.run;
    const [heading,keep,blue]=suggestions!;
    const owner={workspaceId,userId};
    const accept=(...ids:string[])=>reviewSuggestions(owner,{threadId,messageId,action:"accept",ids});
    const input={threadId,messageId,action:"accept",ids:[keep.id]};
    await client.chatMessage.create({data:{id:messageId,threadId,role:"assistant",body:"Three suggestions.",meta:json({provider:"codex",model,suggestions})}});
    await expect(reviewSuggestions({...owner,userId:"other"},input)).rejects.toThrow();
    await expect(reviewSuggestions(owner,{...input,text:"replace anything"})).rejects.toThrow();
    await expect(accept(keep.id,keep.id)).rejects.toThrow();
    await expect(accept(keep.id,crypto.randomUUID())).rejects.toThrow();
    expect((await body()).content).toEqual(original);
    const dismissed=await reviewSuggestions(owner,{threadId,messageId,action:"dismiss",ids:[heading.id]});
    expect(dismissed.changes).toEqual([]);
    await expect(accept(heading.id)).rejects.toThrow();
    const blockId = String(original.content[1].attrs!.id);
    const note = await client.comment.create({data:{
      pageId,blockId,authorId:userId,body:"Colour?",quote:"blue",anchorFrom:5,anchorTo:9,
    }});
    const quote = async () => {
      const page = await client.page.findFirstOrThrow({where:{id:pageId},include:{comments:discussionQuery}});
      return pageDiscussions(page,userId).comments.find(c=>c.id === note.id);
    };
    const first=await accept(keep.id);
    expect(await quote()).toMatchObject({anchorFrom:14,quote:"blue",anchorState:"valid"});
    expect(first.changes[0].verb).toBe("accept_edits");
    expect((await body()).searchText).toContain("Keep the blue blue text.");
    await expect(accept(keep.id)).rejects.toThrow();
    // The earlier proposal introduced a second "blue". Only the original
    // bold word is the target, at a new offset.
    const last=await accept(blue.id);
    const result=await body();
    expect(result.searchText).toContain("Keep the blue red text.");
    expect(docToMarkdown(result.content)).toContain("Keep the blue **red** text.");
    expect(last.changes).toHaveLength(2);
    expect(await quote()).toMatchObject({anchorFrom:14,quote:"red",originalQuote:"blue",anchorState:"valid"});
    await client.comment.create({data:{parentId:note.id,pageId,authorId:userId,body:"I still need the reference."}});
    expect(await client.pageVersion.count({where:{pageId,origin:{path:["messageId"],equals:messageId}}})).toBe(2);
    await request.undo(last.changes[1].id);
    expect(await quote()).toMatchObject({anchorFrom:14,quote:"blue",anchorState:"valid"});
    await request.undo();
    expect((await body()).content).toEqual(original);
    expect(await quote()).toMatchObject({anchorFrom:5,quote:"blue",anchorState:"valid",replies:[{body:"I still need the reference."}]});
    expect(await client.commentAnchorMove.count({where:{commentId:note.id}})).toBe(0);
    await client.comment.delete({where:{id:note.id}});
    const saved=await client.chatMessage.findFirstOrThrow({where:{id:messageId}});
    expect(saved.meta).toMatchObject({
      changes:[{undone:true},{undone:true}],
      suggestions:[{status:"dismissed"},{status:"accepted",step:0},{status:"accepted",step:1}],
    });
  });

  it("validates versions and locks and can accept all remaining edits after undo",async()=>{
    const request=await turn({question:"先给修改建议",sources:{followPage:true,files:false,workspace:false}});
    const passages=[{find:"Notes",text:"Study"},{find:"text.",text:"water."},{find:"blue",text:"clear"}];
    expect(request.names).toContain("suggest_edits");
    await request.tool("read_page",{pageId});
    await request.denied("suggest_edits",{pageId:foreignId,passages});
    await request.tool("suggest_edits",{pageId,passages});
    const {threadId,messageId,suggestions}=request.run;
    const [a,b,c]=suggestions!.map(x=>x.id);
    const owner={workspaceId,userId};
    const accept=(...ids:string[])=>reviewSuggestions(owner,{threadId,messageId,action:"accept",ids});
    const meta={provider:"codex",model,suggestions};
    await client.chatMessage.create({data:{id:messageId,threadId,role:"assistant",body:"Edit",meta:json({...meta,interrupted:true})}});
    await expect(accept(a,b,c)).rejects.toThrow();
    await client.chatMessage.update({where:{id:messageId},data:{meta:json(meta)}});
    const other=fromMarkdown("Newer text.");
    await client.page.update({where:{id:pageId},data:{content:json(other)}});
    await expect(accept(a,b,c)).rejects.toThrow(/page changed/);
    expect((await body()).content).toEqual(other);
    await client.page.update({where:{id:pageId},data:{content:json(original),locked:true}});
    await expect(accept(a,b,c)).rejects.toThrow(/locked/);
    await client.page.update({where:{id:pageId},data:{locked:false}});
    const first=await accept(b);
    await request.undo(first.changes[0].id);
    const second=await accept(a,c);
    expect(second.changes[0].undone).toBe(true);
    expect(docToMarkdown((await body()).content)).toContain("Keep **blue** water.");
    await request.undo();
    expect((await body()).content).toEqual(original);
  });

  it("reads, formats, groups and reverts rich blocks in one turn with scoped access",async()=>{
    const request=await turn({activePageId:pageId,sources:{workspace:false,files:false,followPage:true}});
    const args={action:"columns",pageId,blockId:original.content[0].attrs?.id,lastBlockId:original.content[1].attrs?.id};
    await request.denied("format_blocks",args);
    const read=await request.tool("read_page",{pageId});
    await request.denied("format_blocks",{...args,pageId:foreignId});
    await request.tool("format_blocks",{action:"style",pageId,blockId:read.blocks[1].blockId,find:"blue",color:"purple"});
    await request.tool("format_blocks",args);
    const formatted=await request.tool("read_page",{pageId});
    expect(formatted.blocks[0]).toMatchObject({type:"columns",format:{columns:[{blocks:1},{blocks:1}]}});
    expect(formatted.blocks[0].format.styles).toContain("color=purple");
    expect(formatted.blocks[0].format.styles).toContain("bold");
    expect(request.run.changes.map(c=>c.verb)).toEqual(["format","format"]);
    expect(request.run.changes[1].preview?.zh?.after).toContain("分栏");
    await request.undo();
    expect((await body()).content).toEqual(original);
  });

  it("configures a manual AI column, fills rows in the same turn and undoes without launching a second agent",async()=>{
    const request=await turn();
    const {id:databaseId}=await request.tool("database_manage",{action:"create",title:"Notes"});
    const add={action:"add_property",databaseId,name:"Brief",type:"AI_AUTOFILL"};
    for(const config of [{prompt:""},{prompt:"Hidden",auto:true},{targetPropertyId:"other"}])
      await request.denied("database_manage",{...add,config});
    const {property}=await request.tool("database_manage",{...add,config:{prompt:"Summarize this record."}});
    const rows=[];
    for(const title of ["A","B"]){
      const {rowId}=await request.tool("database_manage",{action:"create_row",databaseId,title});
      rows.push(rowId);
    }
    await request.tool("database_manage",{action:"batch_values",databaseId,
      updates:rows.map((rowId,i)=>({rowId,propertyId:property.id,value:"Note "+i}))});
    expect(await client.propertyValue.count({where:{propertyId:property.id}})).toBe(2);
    await request.undo();
    expect(await client.propertyValue.count({where:{propertyId:property.id}})).toBe(0);
    expect(await client.property.findUnique({where:{id:property.id}})).toBeNull();
  });

  it("keeps the exact meeting as a reference, verifies the source, inserts tasks once and undoes them",async()=>{
    const meeting=(id:string,text:string)=>({type:"meetingNotes",attrs:{
      id,notes:"Use the transcript",summary:"Review",transcript:[{at:3,speaker:"Jo",text}],
    }});
    const body={type:"doc",content:[meeting("first","Do not include"),meeting("second","Check the forecast"),...original.content]};
    const page=await client.page.create({data:{
      workspaceId,createdById:userId,title:"Two meetings",content:json(body),
    }});
    const input={activePageId:page.id,meetingBlockId:"second"};
    const request=await turn(input);
    expect(request.context).toContain('"blockId":"second"');
    expect(request.context).not.toContain("Check the forecast");
    expect(request.selectedPages).toEqual([{id:page.id,icon:null,title:"Two meetings"}]);
    expect(request.names).toContain("search_pages");
    const args={pageId:page.id,section:"transcript",blockId:"second"};
    const text=await request.tool("read_meeting",args);
    expect(text.entries).toEqual([{time:"00:03",seconds:3,source:1,speaker:"Jo",text:"Check the forecast"}]);
    await request.denied("read_meeting",{...args,pageId:foreignId});
    const write={pageId:page.id,action:"insert_after",blockId:"second",markdown:"- [ ] Jo — Check the forecast"};
    await request.denied("edit_page",write);
    const blocks=await request.tool("read_page",{pageId:page.id});
    expect(JSON.stringify(blocks)).not.toContain("Do not include");
    await request.tool("edit_page",write);
    const changed=await client.page.findUniqueOrThrow({where:{id:page.id}});
    expect((changed.content as typeof body).content[2].type).toBe("taskList");
    expect((changed.content as typeof body).content.slice(0,2)).toEqual(body.content.slice(0,2));
    await request.undo();
    expect((await client.page.findUniqueOrThrow({where:{id:page.id}})).content).toEqual(body);
    const limited=await turn({...input,readOnly:true,sources:{workspace:false,files:false,followPage:true}});
    expect(limited.names).toContain("read_meeting");
    expect(limited.names).not.toContain("edit_page");
    await limited.denied("read_meeting",{pageId,section:"overview"});
    await limited.tool("read_meeting",args);
    await expect(turn({...input,meetingBlockId:"missing"})).rejects.toThrow();
    await expect(turn({...input,activePageId:foreignId})).rejects.toThrow();
    await expect(turn({...input,sources:{workspace:true,followPage:false,files:false}})).rejects.toThrow();
    await client.chatMessage.create({data:{threadId:request.run.threadId,userId,role:"user",body:"Catch up",meta:input}});
    const follow=()=>prepareAgent({
      workspaceId,userId,threadId:request.run.threadId,model,history:4000,activePageId:page.id,sourcePageIds:[],
    },()=>{});
    expect((await follow()).context).toContain('"blockId":"second"');
    await client.page.update({where:{id:page.id},data:{content:json(original)}});
    expect((await follow()).context).not.toContain('"blockId":"second"');
  },20000);

  it("hides write tools in Ask and never exposes administrative or unselected file tools", async () => {
    const { denied, names, context } = await turn({ readOnly: true });
    expect(names).toContain("read_page");
    expect(names).not.toContain("edit_page");
    expect(names).not.toContain("format_blocks");
    expect(names).not.toContain("read_local_file");
    expect(context).not.toContain("Keep");
    expect(context).not.toContain(foreignId);
    await denied("edit_page", edit());
    const write = await turn();
    expect(write.names).not.toContain("share_manage");
    expect(write.names).not.toContain("workspace_manage");
    await write.denied("get_page", { pageId: foreignId });
    await write.denied("update_page", { pageId: foreignId, title: "Oops" });
    await write.denied("edit_local_file", { fileId: "1", action: "append", text: "Oops" });
    await write.denied("page_lifecycle", { pageId, action: "purge" });
    await write.denied("update_page", { pageId, locked: false });
    expect(write.run.changes).toEqual([]);
  });

  it("edits literal text with its marks, appends at a stable block and durably saves Undo before a final reply", async () => {
    const { tool, undo, run } = await turn();
    const read = await tool("read_page", { pageId });
    await tool("edit_page", edit());
    const edited = (await body()).content;
    expect(docToMarkdown(edited)).toContain("**red**");
    await tool("edit_page", { pageId, action: "insert_after", blockId: read.blocks[0].blockId, markdown: "- [ ] **Check**" });
    expect(docToMarkdown((await body()).content)).toContain("**Check**");
    const receipt = await client.chatMessage.findUniqueOrThrow({ where: { id: run.messageId } });
    expect(receipt.meta).toMatchObject({ provider: "codex", changes: [{ tool: "edit_page" }, { tool: "edit_page" }] });
    expect(receipt.meta).toMatchObject({ reads: [{ name: "read_page", pageId, title: "Test page" }] });
    expect(JSON.stringify(receipt.meta)).not.toContain("patches");
    await expect(undo(run.changes[0].id)).rejects.toThrow();
    await undo(run.changes[1].id);
    expect(await finishReceipt(run, "Saved", { changes: run.changes })).toBe(true);
    const reply = await client.chatMessage.findUniqueOrThrow({ where: { id: run.messageId } });
    expect(reply.meta).toMatchObject({ changes: [{ id: run.changes[0].id }, { undone: true }] });
    expect((await body()).content).toEqual(edited);
    await undo();
    expect((await body()).content).toEqual(original);
    await expect(undo()).rejects.toThrow();
    expect(await client.pageVersion.count({ where: { pageId } })).toBeGreaterThanOrEqual(2);
  });

  it("rolls a failed batch back and reverses rows, views and properties in dependency order", async () => {
    const { tool, denied, undo } = await turn();
    const { id: databaseId } = await tool("database_manage", { action: "create", title: "Tasks", parentId: pageId });
    const { property } = await tool("database_manage", { action: "add_property", databaseId, type: "NUMBER", name: "Hours" });
    const { rowId } = await tool("database_manage", { action: "create_row", databaseId,
      title: "One", properties: { Hours: 3, Status: "Done", Due: "2026-12-24" } });
    await tool("database_manage", { action: "create_view", databaseId, name: "Gallery", viewType: "GALLERY" });
    await tool("update_property_value", { pageId: rowId, property: "Name", value: "Two" });
    expect((await client.page.findUniqueOrThrow({ where: { id: rowId } })).title).toBe("Two");
    await denied("database_manage", { action: "batch_values", databaseId, updates: [
      { rowId, propertyId: property.id, value: 8 }, { rowId: foreignId, propertyId: property.id, value: 9 },
    ] });
    const cell = await client.propertyValue.findFirstOrThrow({ where: { pageId: rowId, propertyId: property.id } });
    expect(cell.value).toEqual({ number: 3 });
    await undo();
    expect((await client.page.findUniqueOrThrow({ where: { id: databaseId } })).deletedAt).toBeTruthy();
    expect((await client.page.findUniqueOrThrow({ where: { id: rowId } })).deletedAt).toBeTruthy();
    expect(await client.property.count({ where: { databasePageId: databaseId } })).toBeGreaterThan(0);
    expect(await client.databaseView.count({ where: { databasePageId: databaseId } })).toBe(3);
  }, 20_000);

  it("undoes a sequence of comments, favorites, project and ticket changes together", async () => {
    const { tool, undo } = await turn();
    const { commentId } = await tool("comment_manage", { pageId, action: "create", body: "Review" });
    await tool("comment_manage", { action: "resolve", commentId });
    await tool("favorite_manage", { pageId, action: "favorite" });
    const { projectId } = await tool("project_manage", { action: "create", name: "Test project" });
    const { id } = await tool("ticket_manage", { action: "create", title: "Draft", projectId });
    await tool("ticket_manage", { action: "update", ticketId: id, status: "done" });
    await undo();
    expect((await client.ticket.findUniqueOrThrow({ where: { id } })).archived).toBe(true);
    expect(await client.favorite.count({ where: { userId, pageId } })).toBe(0);
    expect(await client.comment.findUnique({ where: { id: commentId } })).toBeNull();
  }, 15_000);

  it("only exposes generated file bytes to the owner on download and discards the result on undo", async () => {
    const { run, tool, denied, undo } = await turn();
    const owner = { workspaceId, userId };
    const content = "Private generated content\n";
    await denied("create_download", { filename: "../output.md", content });
    await tool("create_download", { filename: "Table notes.md", content });
    const change = run.changes[0];
    const request = { kind: "download", changeId: change.id } as const;
    expect(JSON.stringify(change)).not.toContain("Private generated");
    expect(change.download).toMatchObject({ format: "md", size: Buffer.byteLength(content) });
    await expect(savedDownload({ ...owner, workspaceId: "wrong" }, request)).rejects.toThrow("no longer");
    await expect(savedDownload({ ...owner, userId: "wrong" }, request)).rejects.toThrow("no longer");
    const item = await savedDownload(owner, request);
    const result = await deliverDownload(item, false);
    expect(result.browser?.name).toBe("Table notes.md");
    expect(Buffer.from(result.browser!.data, "base64").toString()).toBe(content);
    if (process.platform !== "win32") {
      const staged = await deliverDownload(item, true);
      const path = join(grants, staged.token + ".download");
      expect((await lstat(path)).mode & 0o777).toBe(0o600);
      expect(await readFile(path, "utf8")).toBe(slug + "\nTable notes.md\n" + content);
    }
    await undo();
    await expect(savedDownload(owner, request)).rejects.toThrow("no longer");
    expect((await client.agentChange.findUniqueOrThrow({ where: { id: change.id } })).patches).toEqual([]);
  });

  it("moves blocks with marks and stable ids across pages, and reverses the pair in one step", async () => {
    const { tool, denied, undo, run } = await turn();
    const { page: other } = await tool("create_page", { title: "Destination", parentId: pageId, markdown: "Before" });
    const originalTarget = await client.page.findUniqueOrThrow({ where: { id: other.id } });
    const read = await tool("read_page", { pageId });
    const blockId = read.blocks[1].blockId;
    const input = { pageId, toPageId: other.id, blockId };
    await denied("transfer_blocks", { ...input, toPageId: foreignId });
    await denied("transfer_blocks", { ...input, toPageId: pageId });
    const moved = await tool("transfer_blocks", input);
    const change = run.changes.at(-1)!;
    expect(change).toMatchObject({ pageId: other.id, source: { id: pageId }, verb: "move" });
    expect(moved.anchor).toBe(blockId);
    expect(docToMarkdown((await body()).content)).toBe("## Notes");
    const target = await client.page.findUniqueOrThrow({ where: { id: other.id } });
    expect(docToMarkdown(target.content)).toBe("Before\n\nKeep **blue** text.");
    await client.page.update({ where: { id: other.id }, data: { locked: true } });
    await expect(undo(change.id)).rejects.toThrow();
    expect(docToMarkdown((await body()).content)).toBe("## Notes");
    await client.page.update({ where: { id: other.id }, data: { locked: false } });
    await undo(change.id);
    expect((await body()).content).toEqual(original);
    expect((await client.page.findUniqueOrThrow({ where: { id: other.id } })).content).toEqual(originalTarget.content);
    await undo();
  });

  it("links existing pages and only persists art and icons the desktop can render", async () => {
    const { tool, denied, undo } = await turn();
    const { page: other } = await tool("create_page", { title: "Weekly", icon: "🗓️" });
    await denied("insert_page_link", { pageId, targetId: foreignId });
    await denied("update_page", { pageId, coverUrl: "/covers/missing.svg" });
    await denied("update_page", { pageId, icon: "symbol:Invented:blue" });
    await denied("update_page", { pageId, icon: "https://example.org/track.jpg" });
    await tool("update_page", { pageId, icon: "symbol:BookOpen:blue", coverUrl: "Sage" });
    expect(decodeCover((await body()).coverUrl)?.value).toEqual({ type: "gradient", gradientId: "sage" });
    await tool("update_page", { pageId, coverUrl: "Coast" });
    expect(decodeCover((await body()).coverUrl)?.value).toEqual({ type: "image", url: "/covers/coast.svg" });
    await tool("insert_page_link", { pageId, targetId: other.id, prefix: "See " });
    const { blocks, appearance } = await tool("read_page", { pageId });
    expect(blocks.at(-1).markdown).toBe("See @Weekly");
    expect(appearance.cover).toBe("Coast");
    expect(JSON.stringify((await body()).content)).toContain(other.id);
    await undo();
    expect((await body()).content).toEqual(original);
    expect((await body()).coverUrl).toBeNull();
  });

  it("converts a Markdown table into typed rows and undoes it as one restorable database", async () => {
    const markdown = "| 项目 | Count | Day | Done |\n|---|---|---|---|\n| **A** | 5 | 2026-01-01 | true |\n| B | 8 | 2026-01-02 | false |";
    const input = { title: "Projects", parentId: pageId, markdown };
    const name = "create_database_from_table";
    const { tool, denied, undo, run } = await turn();
    expect((await turn({ readOnly: true })).names).not.toContain(name);
    await denied(name, { ...input, parentId: foreignId });
    await denied(name, { ...input, markdown: "no table" });
    await denied(name, { ...input, fileId: "1" });
    const { id, columns, rows } = await tool(name, input);
    expect(rows).toBe(2);
    expect(columns.map((p: { type: string }) => p.type)).toEqual(["TEXT", "NUMBER", "DATE", "CHECKBOX"]);
    expect(run.changes).toHaveLength(1);
    const page = await client.page.findUniqueOrThrow({ where: { id }, include: {
      children: { orderBy: { position: "asc" } }, properties: true, views: true,
    } });
    expect(page.parentId).toBe(pageId);
    expect(page.children.map(r => r.title)).toEqual(["A", "B"]);
    expect(page.views).toHaveLength(1);
    expect(page.properties).toHaveLength(4);
    const cell = await client.propertyValue.findFirstOrThrow({ where: { pageId: page.children[0].id, propertyId: columns[1].id } });
    expect(cell.value).toEqual({ number: 5 });
    await client.propertyValue.update({ where: { id: cell.id }, data: { value: { number: 6 } } });
    await expect(undo()).rejects.toThrow("changed");
    expect((await client.page.findUniqueOrThrow({ where: { id } })).deletedAt).toBeNull();
    await client.propertyValue.update({ where: { id: cell.id }, data: { value: { number: 5 } } });
    await undo();
    const archived = await client.page.findUniqueOrThrow({ where: { id }, include: { children: true } });
    expect(archived.deletedAt).not.toBeNull();
    expect(archived.children.every(r => r.deletedAt?.getTime() === archived.deletedAt?.getTime())).toBe(true);
    expect(await client.propertyValue.count({ where: { property: { databasePageId: id } } })).toBe(8);
  }, 15_000);

  it("saves one table from a persisted response exactly once and keeps earlier changes", async () => {
    const { tool, run, undo } = await turn();
    await tool("edit_page", edit());
    const answer = "## Labels\n\n|Name|Code|\n|---|---|\n|A|007|";
    await finishReceipt(run, answer, { model, provider: "codex" });
    const save = (index = 1, version = contentHashOf(answer)) => saveAnswerTable(
      { workspaceId, userId }, run.threadId, run.messageId, index, version);
    await expect(save(0)).rejects.toThrow("Table not found");
    await expect(save(1, "old")).rejects.toThrow("response changed");
    const table = { kind: "table", messageId: run.messageId, version: contentHashOf(answer), index: 1, rows: [0] } as const;
    const exported = await savedDownload({ userId, workspaceId }, { ...table, rows: [0] });
    expect(exported.file.bytes.toString()).toContain("A,007");
    await expect(savedDownload({ userId, workspaceId }, { ...table, rows: [1] })).rejects.toThrow("no longer");
    const created = await save();
    expect(created.title).toBe("Labels");
    expect(await save()).toEqual(created);
    const receipts = await client.agentChange.findMany({ where: { messageId: run.messageId }, orderBy: { step: "asc" } });
    expect(receipts).toHaveLength(2);
    await undo(receipts[1].id);
    expect(docToMarkdown((await body()).content)).toContain("red");
    await undo();
    expect((await body()).content).toEqual(original);
  }, 15_000);

  it("restricts an editor skill to a single selection and preserves bold in the middle of a line",async()=>{
    const content=(await body()).content;
    const selection={pageId,hash:contentHashOf(content),range:{kind:"text",from:{path:[1],offset:0},to:{path:[1],offset:15}}};
    const options={selection,selectionOnly:true,sources:{followPage:true,files:false,workspace:false}};
    const ask=await turn({...options,readOnly:true});
    expect(ask.names).toEqual([]);
    const request=await turn(options);
    expect(request.names).toEqual(["edit_selection"]);
    await request.denied("read_page",{pageId});
    await request.denied("edit_page",edit());
    await request.tool("edit_selection",{text:"Keep green text."});
    expect(docToMarkdown((await body()).content)).toContain("Keep **green** text.");
    await request.undo();
    expect((await body()).content).toEqual(content);
    await expect(turn({...options,sources:{...options.sources,files:true}})).rejects.toThrow();
    await expect(turn({...options,selection:undefined})).rejects.toThrow();
  });

  it("typesets numbers in chat, page tools and selection edits and can undo a math insertion", async () => {
    expect((await turn({ readOnly: true })).system).toContain(MATH_INSTRUCTIONS);
    expect((await turn()).system).toContain(MATH_INSTRUCTIONS);
    const content = (await body()).content;
    const range = { kind: "text", from: { path: [1], offset: 5 }, to: { path: [1], offset: 9 } };
    const selection = { pageId, hash: contentHashOf(content), range };
    const request = await turn({ selection, selectionOnly: true, sources: { followPage: true, files: false, workspace: false } });
    expect(request.system).toContain(MATH_INSTRUCTIONS);
    await request.tool("edit_selection", { markdown: "\\(100\\)" });
    expect((await body()).content).toMatchObject({ content: [
      { type: "heading" },
      { type: "paragraph", content: [{ text: "Keep " }, { type: "inlineMath", attrs: { latex: "100" } }, { text: " text." }] },
    ] });
    await request.undo();
    expect((await body()).content).toEqual(content);
  });

  it("bounds exact selection tools to the active page and preserves marks on edit and undo", async () => {
    const content = (await body()).content;
    const range = { kind: "text", from: { path: [1], offset: 5 }, to: { path: [1], offset: 9 } };
    const selection = { pageId, hash: contentHashOf(content), range };
    await expect(turn({ selection: { ...selection, pageId: foreignId } })).rejects.toThrow();
    const reader = await turn({ selection, readOnly: true });
    expect(reader.names).not.toContain("edit_selection");
    const { names, tool, undo, denied, context } = await turn({ selection });
    expect(names).toContain("edit_selection");
    expect(context).toContain("**blue**");
    await tool("edit_selection", { text: "green" });
    expect(docToMarkdown((await body()).content)).toContain("Keep **green** text.");
    await denied("edit_selection", { text: "again" });
    await expect(turn({ selection })).rejects.toThrow("selection changed");
    await undo();
    expect((await body()).content).toEqual(content);
  });

  it("honors locks, concurrent saves, owner changes, aborts and a newer human edit before Undo", async () => {
    const { denied, tool, undo, run, tools } = await turn();
    await client.page.update({ where: { id: pageId }, data: { locked: true } });
    await denied("edit_page", edit());
    await client.page.update({ where: { id: pageId }, data: { locked: false } });
    await denied("edit_page", edit());
    await expect(tools.call("read_page", { pageId }, AbortSignal.abort())).rejects.toThrow();
    await tool("read_page", { pageId });
    await tool("edit_page", edit());
    await expect(undoChanges({ userId, workspaceId: "invalid" }, run.threadId, run.messageId)).rejects.toThrow();
    await client.page.update({ where: { id: pageId }, data: { title: "New human title" } });
    await expect(undo()).rejects.toThrow();
    expect((await body()).title).toBe("New human title");
    await client.page.update({ where: { id: pageId }, data: { content: json(original), title: "Test page" } });
  });
});

async function attach(path: string, space = slug,editable?:boolean) {
  const token = randomBytes(32).toString("hex");
  const stat = await lstat(path, { bigint: true });
  await writeFile(join(grants, token + ".grant"), JSON.stringify({
    path, dev: String(stat.dev), ino: String(stat.ino), modified: String(stat.mtimeNs), size: Number(stat.size), slug: space,editable,
  }), { flag: "wx", mode: 0o600 });
  return [token];
}

describe.skipIf(process.platform === "win32")("AppKit attachment protocol", () => {
  // A synthetic header only. Never put real key material in these fixtures.
  const rejectedHeader = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");
  const start = "\uFEFF# Notes\r\n\r\nHello **蓝色**\r\n";
  const replaced = start.replace("蓝色", "绿色");
  const args = { fileId: "1", action: "replace_text", find: "蓝色", text: "绿色" };

  it("sees pixels only via a native grant and inserts an independent copy with grouped undo", async () => {
    const file=join(root,randomUUID()+".png");
    const bytes=await readFile("e2e/fixtures/pixel.png");
    await writeFile(file,bytes,{mode:0o600});
    const a=await turn({ attachments:await attach(file),sources:{workspace:false,followPage:true,files:true} });
    const fileId="1";
    expect(a.names).toContain("inspect_image");
    expect(a.names).not.toContain("edit_local_file");
    const inspect=await a.tools.call("inspect_image",{fileId},new AbortController().signal);
    expect(inspect.success,inspect.text).toBe(true);
    expect(inspect.image?.mimeType).toBe("image/jpeg");
    expect(inspect.image?.data).toMatch(/^\/9j/);
    expect(JSON.parse(inspect.text)).toMatchObject({fileId,width:1,height:1});
    expect(inspect.text).not.toContain(root);
    await a.denied("insert_attachment",{fileId,pageId});
    const read=await a.tool("read_page",{pageId});
    const blockId=read.blocks[0].blockId;
    const add={fileId,pageId,position:"after",blockId,alt:"Small image",caption:"A pixel",align:"center",width:55};
    await a.denied("insert_attachment",{...add,pageId:foreignId});
    await a.denied("insert_attachment",{...add,fileId:file});
    await a.denied("insert_attachment",{...add,position:"fill"});
    await a.denied("insert_attachment",{...add,url:"https://example.org/1.png"});
    const added=await a.tool("insert_attachment",add);
    expect(added).toMatchObject({kind:"image",pageId,originalUnchanged:true,saved:true});
    const first=(await body()).content as {content:{attrs:Record<string,string>}[]};
    expect(first.content[1].attrs).toMatchObject({caption:"A pixel",width:55,align:"center",alt:"Small image"});
    const url=first.content[1].attrs.src;
    const key=join(root,"uploads",url.slice("/api/files/".length));
    expect(await readFile(key)).toEqual(bytes);
    expect((await lstat(key)).mode & 0o077).toBe(0);
    const looked=await a.tools.call("read_page_attachment",{pageId,blockId:added.blockId},new AbortController().signal);
    expect(looked.success,looked.text).toBe(true);
    expect(looked.image).toEqual(inspect.image);
    expect(JSON.stringify(a.run.reads)).not.toContain(inspect.image!.data);
    await a.denied("format_media",{pageId,blockId:added.blockId,width:3});
    await a.tool("format_media",{pageId,blockId:added.blockId,align:"right",width:30,caption:"Small"});
    const current=await a.tool("read_page",{pageId});
    expect(current.blocks[1].media).toMatchObject({width:30,align:"right",caption:"Small",kind:"image"});
    expect(a.run.changes.map(c=>c.verb)).toEqual(["insert","format"]);
    await a.undo();
    expect((await body()).content).toEqual(original);
    expect(await readFile(file)).toEqual(bytes);
    // A page revision still embeds the attachment, so that copy is retained.
    expect(await readFile(key)).toEqual(bytes);
    expect((await client.asset.findFirst({where:{url}}))?.pageId).toBeNull();
  });

  it("removes only unused copies and cannot let a copy bypass read-before-edit",async()=>{
    const file=join(root,randomUUID()+".md");
    await writeFile(file,start,{mode:0o600});
    const a=await turn({attachments:await attach(file)});
    await a.tool("read_page",{pageId});
    const result=await a.tool("insert_attachment",{pageId,fileId:"1"});
    const read=await a.tool("read_page_attachment",{pageId,blockId:result.blockId});
    expect(read.text).toContain("Hello **蓝色**");
    await a.denied("edit_local_file",args);
    const item=await client.asset.findFirstOrThrow({where:{pageId}});
    const copy=join(root,"uploads",item.url.slice("/api/files/".length));
    expect(await readFile(copy,"utf8")).toEqual(start);
    await a.undo();
    expect(await client.asset.count({where:{id:item.id}})).toBe(0);
    await expect(lstat(copy)).rejects.toMatchObject({code:"ENOENT"});
    expect(await readFile(file,"utf8")).toBe(start);
    expect((await body()).content).toEqual(original);
  });

  it("rolls back a copied original, its asset row and the page when a write is cancelled",async()=>{
    const path=join(root,randomUUID()+".txt");
    await writeFile(path,"A local attachment",{mode:0o600});
    const a=await turn({attachments:await attach(path)});
    await a.tool("read_page",{pageId});
    const cancel=new AbortController();
    const directory=join(root,"uploads",workspaceId);
    const list=async()=> (await readdir(directory).catch(()=>[] as string[])).sort();
    const before=await list();
    await expect(writeWithUndo(a.run,"insert_attachment",{pageId,fileId:"1"},async(j,args)=>{
      const result=await insertAttachment(j,args);
      cancel.abort();
      return result;
    },cancel.signal)).rejects.toThrow();
    expect(await list()).toEqual(before);
    expect(await client.asset.count({where:{pageId}})).toBe(0);
    expect((await body()).content).toEqual(original);
    expect(await readFile(path,"utf8")).toBe("A local attachment");
    expect(a.run.changes).toHaveLength(0);
  });

  it("guards media against expired scope, disguised contents, changed originals and read-only sessions",async()=>{
    const path=join(root,randomUUID()+".png");
    await writeFile(path,"<svg></svg>",{mode:0o600});
    const args={pageId,fileId:"1"};
    const read=await turn({attachments:await attach(path),readOnly:true});
    expect(read.names).not.toContain("insert_attachment");
    expect(read.names).not.toContain("format_media");
    expect(read.names).toContain("inspect_image");
    const none=await turn({attachments:await attach(path),sources:{files:false,workspace:true,followPage:true}});
    for(const name of ["insert_attachment","inspect_image","read_page_attachment"])expect(none.names).not.toContain(name);
    const b=await turn({attachments:await attach(path),sources:{files:true,workspace:false,followPage:false}});
    expect(b.names).not.toContain("insert_attachment");
    const c=await turn({attachments:await attach(path)});
    await c.tool("read_page",{pageId});
    await c.denied("inspect_image",{fileId:"1"});
    await c.denied("insert_attachment",args);
    await writeFile(path,await readFile("e2e/fixtures/pixel.png"));
    await c.denied("inspect_image",{fileId:"1"});
    await c.denied("insert_attachment",args);
    expect((await body()).content).toEqual(original);
    expect(c.run.changes).toHaveLength(0);
  });

  it("reads one attached ZIP member at a time and imports just the requested CSV with Undo", async () => {
    const archive=join(root,randomUUID()+".zip");
    const word = new JSZip();
    word.file("word/document.xml","<w:document><w:body><w:p><w:r><w:t>Keep this.</w:t></w:r></w:p></w:body></w:document>");
    const zip=new JSZip();
    zip.file("计划/notes.md",start);
    zip.file("计划/table.csv","Item,Score\nOrchid,89\nIris,100");
    zip.file("brief.docx",await word.generateAsync({type:"nodebuffer"}));
    zip.file("secret.txt","Private");
    zip.file("invalid.txt",rejectedHeader);
    const bytes=await zip.generateAsync({type:"nodebuffer",compression:"DEFLATE"});
    await writeFile(archive,bytes,{mode:0o600});
    const {names,tool,denied,undo,context}=await turn({attachments:await attach(archive)});
    expect(context).not.toContain("notes.md");
    expect(names).not.toContain("edit_local_file");
    const get=(entryId?:string)=>tool("read_local_file",{fileId:"1",...(entryId?{entryId}:{})});
    const index=await get();
    expect(index).toMatchObject({editable:false,archive:{count:4,skipped:1}});
    expect(index.text).not.toContain("secret");
    expect(index.text).not.toContain("Orchid");
    expect(await get("1")).toMatchObject({name:"计划/notes.md",text:start.slice(1),editable:false});
    expect((await get("3")).text).toContain("Keep this.");
    await denied("read_local_file",{fileId:"1",entryId:"4"});
    await denied("read_local_file",{fileId:"1",entryId:"../"});
    await denied("create_database_from_table",{fileId:"1",title:"Wrong"});
    await denied("create_database_from_table",{fileId:"1",entryId:"1",title:"Wrong"});
    const saved=await tool("create_database_from_table",{fileId:"1",entryId:"2",title:"From archive"});
    expect(saved.rows).toBe(2);
    expect((await get("2")).text).toContain("Iris,100");
    expect((await get()).archive.count).toBe(4);
    await denied("edit_local_file",{...args,entryId:"1"});
    await undo();
    expect(await client.page.count({where:{parentId:saved.id,deletedAt:null}})).toBe(0);
    expect(await readFile(archive)).toEqual(bytes);
  },20_000);

  it("keeps Office attachments read only while importing exactly one visible worksheet", async () => {
    const file = join(root, randomUUID() + ".xlsx");
    const zip = new JSZip();
    zip.file("xl/workbook.xml", '<workbook><sheets><sheet name="Data" r:id="A"/><sheet name="Other" r:id="B"/></sheets></workbook>');
    zip.file("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="A" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="B" Target="worksheets/sheet2.xml"/></Relationships>');
    zip.file("xl/worksheets/sheet1.xml", "<worksheet><row><c><v>Name</v></c><c><v>Score</v></c></row>" +
      "<row><c><v>Iris</v></c><c><v>12</v></c></row></worksheet>");
    zip.file("xl/worksheets/sheet2.xml", "<worksheet><row><c><v>Other sheet</v></c></row></worksheet>");
    const bytes = await zip.generateAsync({ type: "nodebuffer" });
    await writeFile(file, bytes, { mode: 0o600 });
    const { names, tool, denied, undo } = await turn({ attachments: await attach(file) });
    expect(names).not.toContain("edit_local_file");
    expect(await tool("read_local_file", { fileId: "1" })).toMatchObject({
      editable: false, text: expect.stringContaining("Iris,12"), sheets: ["Data", "Other"],
    });
    await denied("edit_local_file", args);
    const input = { fileId: "1", title: "Scores" };
    await denied("create_database_from_table", input);
    const { id, rows } = await tool("create_database_from_table", { ...input, sheet: "Data" });
    expect(rows).toBe(1);
    expect(await client.page.findFirst({ where: { parentId: id } })).toMatchObject({ title: "Iris" });
    await undo();
    expect(await readFile(file)).toEqual(bytes);
  });

  it("hides private keys in extracted files and denies edits even next to writable selections", async () => {
    const txt = join(root, randomUUID() + ".txt");
    const doc = join(root, randomUUID() + ".docx");
    const zip = new JSZip();
    zip.file("word/document.xml", `<w:t>${rejectedHeader}</w:t>`);
    await writeFile(doc, await zip.generateAsync({ type: "nodebuffer" }), { mode: 0o600 });
    await writeFile(txt, start);
    const { names, denied } = await turn({ attachments: [...await attach(doc), ...await attach(txt)] });
    expect(names).toContain("edit_local_file");
    await denied("read_local_file", { fileId: "1" });
    await denied("edit_local_file", args);
  });

  it("imports all attached CSV rows using one permission, preserves quoted newlines and undoes the table", async () => {
    const path = join(root, randomUUID() + ".csv");
    const csv = 'Name,Note,Count\r\n' + Array.from({ length: 105 }, (_, i) => 'Row ' + i + ',"note, line\n2",' + i).join("\r\n");
    await writeFile(path, csv, { mode: 0o600 });
    const { tool, denied, undo } = await turn({ attachments: await attach(path) });
    await denied("create_database_from_table", { fileId: "2", title: "Test" });
    const { id, rows } = await tool("create_database_from_table", { fileId: "1", title: "Data" });
    expect(rows).toBe(105);
    const value = await client.propertyValue.findFirstOrThrow({ where: { property: { databasePageId: id, name: "Note" } } });
    expect(value.value).toEqual({ text: "note, line\n2" });
    await undo();
    expect(await client.page.count({ where: { parentId: id, deletedAt: null } })).toBe(0);
    expect(await readFile(path, "utf8")).toBe(csv);
  }, 25_000);

  it("accepts one private ticket, edits a file twice and undoes page and file writes together", async () => {
    const path = join(root, randomUUID() + ".md");
    await writeFile(path, start, { mode: 0o600 });
    const attachments = await attach(path);
    const { tool, denied, undo, run, context } = await turn({ attachments });
    expect(context).not.toContain(root);
    expect(context).not.toContain(attachments[0]);
    await expect(selectedDocuments(attachments, slug)).rejects.toThrow();
    await denied("edit_local_file", args);
    await denied("read_local_file", { fileId: "1", path });
    await tool("read_local_file", { fileId: "1" });
    await tool("edit_local_file", args);
    await tool("edit_page", edit());
    await tool("edit_local_file", { fileId: "1", action: "append", text: "new line\n" });
    expect(JSON.stringify(run.changes)).not.toContain(root);
    expect(await readFile(path, "utf8")).toBe(replaced + "new line\r\n");
    await undo();
    expect(await readFile(path, "utf8")).toBe(start);
    expect((await lstat(path)).mode & 0o777).toBe(0o600);
    expect((await body()).content).toEqual(original);
    expect((await readdir(grants)).some(file => file.endsWith(".pending"))).toBe(false);
  });

  it("never follows links, accepts forged paths or reuses expired, cross-workspace or read-only grants", async () => {
    const path = join(root, randomUUID() + ".txt");
    await writeFile(path, start);
    const attachments = await attach(path);
    await utimes(join(grants, attachments[0] + ".grant"), 1, 1);
    await expect(selectedDocuments(attachments, slug)).rejects.toThrow();
    await expect(selectedDocuments([path], slug)).rejects.toThrow();
    await expect(selectedDocuments(await attach(path, "other"), slug)).rejects.toThrow();
    const { denied, names } = await turn({ attachments: await attach(path), readOnly: true });
    expect(names).toContain("read_local_file");
    expect(names).not.toContain("edit_local_file");
    await denied("edit_local_file", args);
    const alias = path + "-alias.txt";
    await symlink(path, alias);
    await expect(selectedDocuments(await attach(alias), slug)).rejects.toThrow();
    await link(path, path + "-hardlink.txt");
    await expect(selectedDocuments(await attach(path), slug)).rejects.toThrow();
  });

  it("refuses a stale write and leaves the whole undo group unchanged when a file has been edited elsewhere", async () => {
    const path = join(root, randomUUID() + ".md");
    await writeFile(path, start);
    const { tool, denied, undo } = await turn({ attachments: await attach(path) });
    await tool("read_local_file", { fileId: "1" });
    await tool("edit_local_file", args);
    await tool("edit_page", edit());
    await writeFile(path, "Outside change");
    await denied("edit_local_file", { ...args, find: "Outside", text: "Overwrite" });
    await expect(undo()).rejects.toThrow();
    expect(await readFile(path, "utf8")).toBe("Outside change");
    expect(docToMarkdown((await body()).content)).toContain("**red**");
    await writeFile(path, replaced);
    await undo();
    expect(await readFile(path, "utf8")).toBe(start);
  });
});

describe("Codex desktop view context", () => {
  it("reads, edits, validates and undoes table-backed dashboards and custom views",async()=>{
    const setup=await turn();
    const {id:databaseId,views,properties}=await setup.tool("database_manage",{action:"create",title:"Courses"});
    const other=await setup.tool("database_manage",{action:"create",title:"Other courses"});
    const foreign=other.views.find((v:{type:string})=>v.type==="TABLE");
    const table=views.find((v:{type:string})=>v.type==="TABLE");
    const status=properties.find((p:{type:string})=>p.type==="STATUS");
    const config={canvas:{kind:"DASHBOARD",rows:[{items:[
      {kind:"COUNT"},{kind:"CHART",propertyId:"Status"},{kind:"TABLE",viewId:table.id}
    ]}]}};
    const {view:dashboard}=await setup.tool("database_manage",{action:"create_view",databaseId,viewType:"DASHBOARD",viewConfig:config});
    expect(dashboard).toMatchObject({type:"DASHBOARD",config:{canvas:{kind:"DASHBOARD"}}});
    expect(dashboard.config.canvas.rows[0].items[1].propertyId).toEqual(status.id);
    const {view:custom}=await setup.tool("database_manage",{action:"create_view",databaseId,viewType:"CUSTOM"});
    const viewId=custom.id;
    const {tool,denied,run,undo}=await turn({activePageId:databaseId,databaseView:{databaseId,viewId,rowIds:[]}});
    expect(run.view?.type).toBe("CUSTOM");
    expect(await tool("query_database_view",{viewId})).toMatchObject({type:"CUSTOM"});
    const schema=await tool("get_database_schema",{databaseId});
    expect(schema.views).toEqual(expect.arrayContaining([
      expect.objectContaining({type:"CUSTOM"}),expect.objectContaining({type:"DASHBOARD"}),
    ]));
    const html="<b>Count</b><script>document.querySelector('b').textContent = window.records.length</script>";
    const patch={action:"update_view",databaseId,viewId};
    const {view}=await tool("database_manage",{...patch,viewConfig:{canvas:{kind:"CUSTOM",html,fields:["Status"]}}});
    expect(view.config.canvas).toEqual({kind:"CUSTOM",html,fields:[status.id]});
    for(const canvas of [{kind:"CUSTOM",fields:["Missing"]},{kind:"CUSTOM",fields:["Name"]},
      {kind:"CUSTOM",html:null},{kind:"DASHBOARD",rows:[]}]){
      await denied("database_manage",{...patch,viewConfig:{canvas}});
    }
    for(const items of [[{kind:"COUNT",propertyId:"Status"}],[{kind:"TABLE",viewId:custom.id}],
      [{kind:"TABLE",viewId:foreign.id}],[{kind:"BOARD",viewId:"missing"}],[{id:"one",kind:"LIST"},{id:"one",kind:"TABLE"}]]){
      await denied("database_manage",{...patch,viewId:dashboard.id,viewConfig:{canvas:{kind:"DASHBOARD",rows:[{items}]}}});
    }
    await undo();
    const restored=await client.databaseView.findUniqueOrThrow({where:{id:viewId}});
    expect(restored).toMatchObject({type:"TABLE",config:{canvas:{kind:"CUSTOM",html:"",fields:[]}}});
  });
  it("maps filtered city pins by column name, validates the scope and undoes data and schema", async () => {
    const setup=await turn();
    const {id:databaseId}=await setup.tool("database_manage",{action:"create",title:"Cities",parentId:pageId});
    const createRow=(title:string,status:string)=>setup.tool("database_manage",{action:"create_row",databaseId,title,properties:{Status:status}});
    const {rowId:first}=await createRow("Stop A","Done");
    const {rowId:second}=await createRow("Stop B","Done");
    const {rowId:other}=await createRow("Not displayed","To-do");
    const {tool,denied,undo,run}=await turn({activePageId:databaseId});
    const manage=(args:Record<string,unknown>)=>tool("database_manage",{databaseId,...args});
    const {view}=await manage({action:"create_view",name:"Visit",viewType:"MAP",viewConfig:{
      filters:[{propertyId:"Status",operator:"is",value:"Done"}],
    }});
    const field=view.config.placePropertyId;
    expect(await client.property.findUnique({where:{id:field}})).toMatchObject({type:"PLACE",name:"Place",databasePageId:databaseId});
    const viewId=view.id;
    const pins=()=>tool("query_database_view",{viewId});
    expect(await pins()).toMatchObject({type:"MAP",withoutPlace:2,mapped:0,limit:100,mapBy:"Place"});
    const point=(await tool("search_places",{query:"广州",language:"zh"})).matches[0].value;
    expect(point).toMatchObject({label:"广州"});
    const exact=(await tool("search_places",{query:"geo:22.301,114.168"})).matches[0].value;
    expect(exact).toEqual({lat:22.301,lng:114.168});
    expect((await tool("search_places",{query:"https://example.invalid/unknown"})).matches).toEqual([]);
    await denied("search_places",{query:"   "});
    await denied("database_manage",{databaseId,action:"update_view",viewId,viewConfig:{placePropertyId:"Status"}});
    await denied("database_manage",{databaseId,action:"batch_values",updates:[{rowId:first,propertyId:field,value:{lat:99,lng:0}}]});
    await manage({action:"batch_values",updates:[
      {rowId:first,propertyId:"Place",value:point},{rowId:other,propertyId:field,value:exact},
    ]});
    const result=await pins();
    expect(result).toMatchObject({mapped:1,withoutPlace:1,beyondLimit:0,pins:[{rowId:first,...point}]});
    expect((await tool("query_database_view",{viewId,includeRows:true})).rows.map((r:{rowId:string})=>r.rowId).sort()).toEqual([first,second].sort());
    await expect(undo(run.changes[0].id)).rejects.toThrow();
    expect((await pins()).mapped).toBe(1);
    await undo();
    expect(await client.databaseView.findUnique({where:{id:viewId}})).toBeNull();
    expect(await client.property.findUnique({where:{id:field}})).toBeNull();
    expect(await client.page.count({where:{parentId:databaseId,deletedAt:null}})).toBe(3);
  },20_000);

  it("keeps a new map column if another view starts using it after the turn", async () => {
    const setup=await turn();
    const {id:databaseId}=await setup.tool("database_manage",{action:"create",title:"Route",parentId:pageId});
    const create=async(name:string)=>{
      const agent=await turn();
      const {view}=await agent.tool("database_manage",{action:"create_view",name,viewType:"MAP",databaseId});
      return {view,undo:agent.undo};
    };
    const a=await create("A");
    const b=await create("B");
    expect(a.view.config.placePropertyId).toBe(b.view.config.placePropertyId);
    await expect(a.undo()).rejects.toThrow();
    expect(await client.databaseView.count({where:{databasePageId:databaseId,type:"MAP"}})).toBe(2);
    await b.undo();
    await a.undo();
    expect(await client.property.count({where:{databasePageId:databaseId,type:"PLACE"}})).toBe(0);
  },20_000);

  it("scopes the visible selection and open row and uses names for schedules, charts and conditions", async () => {
    const {tool, undo, denied} = await turn();
    const {id:databaseId,properties,views} = await tool("database_manage",{action:"create",title:"Time log",parentId:pageId});
    const field = (name:string) => properties.find((p: {name:string})=>p.name===name);
    const manage = (args:Record<string,unknown>) => tool("database_manage",{databaseId,...args});
    const {property:hours} = await manage({action:"add_property",type:"NUMBER",name:"Hours"});
    const {rowId:first}=await manage({action:"create_row",title:"Design",properties:{Hours:4,Status:"Done"}});
    const {rowId:second}=await manage({action:"create_row",title:"Test",properties:{Hours:6,Status:"Done"}});
    const {rowId:other}=await manage({action:"create_row",title:"Ship",properties:{Hours:9,Status:"To-do"}});
    const viewId=views.find((v:{type:string})=>v.type==="TABLE").id;
    const reader=await turn({activePageId:databaseId,readOnly:true,databaseView:{
      databaseId,viewId,rowIds:[first,second,foreignId],selected:[second,foreignId,other],peekId:first,
    }});
    expect(reader.run.view?.selected).toEqual([second]);
    expect(reader.run.view?.peekId).toBe(first);
    expect(reader.context).toContain("Design");
    expect(reader.context).not.toContain(foreignId);
    const selected = await reader.tool("query_database_view",{scope:"selected"});
    expect(selected.total).toBe(1);
    expect(selected.rows[0].rowId).toBe(second);
    const displayed=await reader.tool("query_database_view",{});
    expect(displayed.total).toBe(2);
    expect(displayed.partial).toBe(true);
    expect((await reader.tool("query_database_view",{scope:"all"})).total).toBe(3);
    await reader.denied("query_database_view",{viewId:foreignId});
    await reader.denied("database_manage",{databaseId,action:"update_view",viewConfig:{description:"read-only"},viewId});
    const {view:table} = await manage({action:"update_view",viewId,viewConfig:{
      filters:[{propertyId:"Status",operator:"is",value:"Done"}],
      sorts:[{propertyId:"Hours",direction:"desc"}], visiblePropertyIds:["Hours","Status"], widths:{Hours:152},
    }});
    expect(table.config.sorts[0].propertyId).toBe(hours.id);
    const saved=await tool("query_database_view",{viewId,pageSize:1});
    expect(saved.rows[0].rowId).toBe(second);
    expect(saved.total).toBe(2);
    expect(saved.nextOffset).toBe(1);
    const {view:chart}=await manage({action:"create_view",name:"Hours by status",viewType:"CHART",
      viewConfig:{chartType:"donut",chartAggregate:"sum",chart:{axis:"Status",value:"Hours",legend:false}}});
    const data=await tool("query_database_view",{viewId:chart.id});
    expect(data.chartTotal.value).toBe(19);
    expect(data.points.find((point:{label:string})=>point.label==="Done").value).toBe(10);
    const {view:timeline}=await manage({action:"create_view",name:"Roadmap",viewType:"TIMELINE",
      viewConfig:{schedule:{propertyId:"Due",scale:"quarter",showTable:true}}});
    expect(timeline.config.schedule).toEqual({propertyId:field("Due").id,scale:"quarter",showTable:true});
    const {view:form}=await manage({action:"create_view",name:"Report",viewType:"FORM",
      viewConfig:{form:{title:"Report hours",submitLabel:"Report",fields:[
        {propertyId:"Name",label:"Task",required:true},"Status",{propertyId:"Hours",required:true,showIf:{propertyId:"Status",optionId:"Done"}},
      ]}}});
    const follow=form.config.form.fields[2];
    expect(follow.propertyId).toBe(hours.id);
    expect(follow.showIf).toEqual({propertyId:field("Status").id,optionId:"done"});
    expect((await tool("query_database_view",{viewId:form.id})).total).toBe(0);
    for(const [viewType,viewConfig] of [
      ["FORM",{form:{fields:["Status","Status"]}}],
      ["FORM",{form:{fields:[{propertyId:"Name",showIf:{propertyId:"Status",optionId:"Done"}},"Status"]}}],
      ["FORM",{form:{public:true}}],
      ["CHART",{chart:{axis:foreignId}}],
      ["CHART",{chart:{value:"Status"},chartAggregate:"sum"}],
      ["CALENDAR",{schedule:{propertyId:"Hours"}}],
      ["TABLE",{sorts:[{propertyId:foreignId,direction:"desc"}]}],
      ["TABLE",{redirectUrl:"/"}],
    ]) await denied("database_manage",{databaseId,action:"create_view",viewType,viewConfig});
    await undo();
    expect(await client.databaseView.count({where:{databasePageId:databaseId}})).toBe(3);
  },30_000);

  it("refuses a stale edit and refuses to undo a form that has since collected an answer", async () => {
    const { tool }=await turn();
    const {id:databaseId,views} = await tool("database_manage",{action:"create",title:"Intake",parentId:pageId});
    const edit=await turn({activePageId:databaseId,databaseView:{viewId:views[0].id,databaseId}});
    await client.databaseView.update({where:{id:views[0].id},data:{name:"User change",updatedAt:new Date(Date.now()+2000)}});
    await edit.denied("database_manage",{action:"update_view",databaseId,viewId:views[0].id,name:"Replacement"});
    const { view }=await edit.tool("database_manage",{action:"create_view",databaseId,viewType:"FORM",name:"Intake"});
    const row = await client.page.create({data:{parentId:databaseId,workspaceId,createdById:userId,title:"Reply",
      formResponse:{create:{viewId:view.id,anonymous:true}}}});
    const response=await edit.tool("query_database_view",{viewId:view.id});
    expect(response.rows[0]).toMatchObject({rowId:row.id,respondent:"Anonymous"});
    await expect(edit.undo()).rejects.toThrow();
    expect(await client.formResponse.count({where:{viewId:view.id}})).toBe(1);
  },15_000);
});


describe("Codex current rows and view receipts", () => {
  it("shows only the changed form settings and links back to the edited tab", async () => {
    const {run,tool,undo} = await turn();
    const {id:databaseId} = await tool("database_manage",{action:"create",title:"Sign up"});
    const {view} = await tool("database_manage",{action:"create_view", databaseId,viewType:"FORM",
      viewConfig:{form:{title:"Register",fields:["Name","Status"],submitLabel:"Send",buttonColor:"green"}}});
    await tool("database_manage",{action:"update_view", databaseId,viewId:view.id,
      viewConfig:{form:{submitLabel:"提交项目",buttonColor:"purple"}}});
    expect(run.changes.at(-1)).toMatchObject({viewId:view.id,pageId:databaseId,preview:{
      before:"Submit button · Send\nButton color · green",
      after:"Submit button · 提交项目\nButton color · purple",
    }});
    const receipt=await client.chatMessage.findUniqueOrThrow({where:{id:run.messageId}});
    expect(JSON.stringify(receipt.meta)).toContain(view.id);
    await undo();
  });
  it("guards filled and empty cells, rolls back a whole batch and still allows unrelated edits", async () => {
    const {tool} = await turn();
    const {id:databaseId,views} = await tool("database_manage",{action:"create",title:"Board"});
    const {property} = await tool("database_manage",{databaseId,action:"add_property",name:"Size",type:"NUMBER"});
    const item = async (title:string, properties?:unknown) =>
      (await tool("database_manage",{action:"create_row",databaseId,title,properties})).rowId;
    const first=await item("Design",{Size:4}), second=await item("Test");
    const viewId=views.find((v:{type:string})=>v.type==="TABLE").id;
    const reader=await turn({activePageId:databaseId,databaseView:{
      databaseId,viewId,rowIds:[first,second],selected:[first,second],
    }});
    await reader.tool("query_database_view",{scope:"selected"});
    const key=(pageId:string)=>({propertyId:property.id,pageId});
    await client.propertyValue.create({data:{...key(second),value:{number:12}}});
    const batch={action:"batch_values",databaseId,updates:[
      {rowId:first,propertyId:"Size",value:5},{rowId:second,propertyId:property.id,value:6},
    ]};
    await reader.denied("database_manage",batch);
    const size=async(pageId:string)=>(await client.propertyValue.findUniqueOrThrow({where:{propertyId_pageId:key(pageId)}})).value;
    expect(await size(first)).toEqual({number:4});
    expect(await size(second)).toEqual({number:12});
    expect(reader.run.changes).toHaveLength(0);
    await reader.tool("update_property_value",{pageId:second,property:"Status",value:"Done"});
    await reader.tool("query_database_rows",{databaseId});
    await client.propertyValue.update({where:{propertyId_pageId:key(first)},data:{value:{number:11}}});
    await reader.denied("database_manage",batch);
    expect(await size(first)).toEqual({number:11});
    await reader.tool("query_database_view",{scope:"selected"});
    await reader.tool("database_manage",batch);
    expect(reader.run.changes.at(-1)?.viewId).toBe(viewId);
    expect(reader.run.changes.at(-1)?.preview?.after).toContain("Test · Size · 6");
    await reader.tool("update_property_value",{pageId:first,property:"Size",value:"13"});
    expect(await size(first)).toEqual({number:13});
    await reader.undo();
    expect(await size(first)).toEqual({number:11});
    expect(await size(second)).toEqual({number:12});
  });
  it("validates selection against the open peek row and never a row from another page", async () => {
    const seed=await turn();
    const {id:databaseId,views}=await seed.tool("database_manage",{action:"create",title:"Highlights"});
    const {rowId}=await seed.tool("database_manage",{databaseId,action:"create_row",title:"Row"});
    await client.page.update({where:{id:rowId},data:{content:json(original)}});
    const selection={pageId:rowId,hash:contentHashOf(original),range:{kind:"text",from:{path:[1],offset:5},to:{path:[1],offset:9}}};
    const databaseView={databaseId,viewId:views[0].id,rowIds:[rowId],peekId:rowId};
    const args={activePageId:databaseId,databaseView,selection};
    await expect(turn({...args,selection:{...selection,pageId}})).rejects.toThrow();
    await expect(turn({...args,databaseView:{...databaseView,peekId:foreignId}})).rejects.toThrow();
    const reader=await turn(args);
    expect(reader.context).toContain("**blue**");
    await reader.tool("edit_selection",{text:"yellow"});
    const content=async()=>(await client.page.findUniqueOrThrow({where:{id:rowId}})).content;
    expect(docToMarkdown(await content())).toContain("Keep **yellow** text.");
    await reader.undo();
    expect(await content()).toEqual(original);
  });
});

describe("Agent personalization and chat history",()=>{
  it("keeps the meeting guide independent, re-reads it and stops at archive or deletion", async () => {
    const actor = { workspaceId, userId };
    const start = await profileFor(actor);
    const keep = { name: start.name, accessory: start.accessory, instructions: { kind: "keep" }, version: start.version };
    const page = await client.page.create({ data: {
      workspaceId, createdById: userId, title: "Meeting guide", content: json(fromMarkdown("Use a table.")),
    } });
    const link = (id: string) => ({ ...keep, meetingInstructions: { kind: "link", pageId: id } });
    await expect(saveProfile(actor, link(foreignId))).rejects.toThrow();
    const profile = await saveProfile(actor, link(page.id));
    expect(profile.meetingInstructions?.id).toBe(page.id);
    expect(profile.instructions).toEqual(start.instructions);
    expect((await profileContext(actor))?.preferences).toBeUndefined();
    expect(await meetingPreferences(actor, page.id)).toBe("Use a table.");
    expect(await meetingPreferences(actor, pageId)).toBeNull();
    expect(await meetingPreferences({ ...actor, userId: "someone-else" }, page.id)).toBeNull();
    await expect(saveProfile(actor, link(page.id))).rejects.toThrow("another window");
    await client.page.update({ where: { id: page.id }, data: { content: json(fromMarkdown("Decisions first.")) } });
    expect(await meetingPreferences(actor, page.id)).toBe("Decisions first.");
    const named = await saveProfile(actor, { ...keep, version: profile.version, name: "Recorder" });
    expect(named.meetingInstructions?.id).toBe(page.id);
    await client.page.update({ where: { id: page.id }, data: { deletedAt: new Date(), isArchived: true } });
    expect(await meetingPreferences(actor, page.id)).toBeNull();
    expect((await profileFor(actor)).meetingInstructions).toBeNull();
    await client.page.delete({ where: { id: page.id } });
    expect(await meetingPreferences(actor, page.id)).toBeNull();
    expect(await saveProfile(actor, { ...keep, version: named.version })).toEqual(start);
  }, 20_000);

  it("uses only the owner's chosen live page, guards concurrent changes and leaves unlinked pages intact", async()=>{
    const actor={workspaceId,userId};
    const start=await profileFor(actor);
    expect(start.version).toBeNull();
    const input={name:"Apollo",accessory:"pencil",version:null};
    await expect(saveProfile(actor,{...input,instructions:{kind:"link",pageId:foreignId}})).rejects.toThrow();
    await expect(saveProfile(actor,{...input,accessory:"url(x)",instructions:{kind:"keep"}})).rejects.toThrow();
    const first=await saveProfile(actor,{...input,instructions:{kind:"create",template:"study"}});
    const id=first.instructions!.id;
    expect(first.instructions?.title).toBe("Study partner");
    await expect(saveProfile(actor,{...input,instructions:{kind:"remove"}})).rejects.toThrow("another window");
    const profileTurn=await turn();
    expect(profileTurn.context).toContain("Apollo");
    expect(profileTurn.context).toContain("Explain one idea");
    expect(profileTurn.system).not.toContain("Explain one idea");
    await profileTurn.tool("read_page",{pageId:id});
    await profileTurn.tool("edit_page",{action:"append",pageId:id,markdown:"Use short responses."});
    expect((await turn()).context).toContain("Use short responses.");
    await profileTurn.undo();
    expect((await turn()).context).not.toContain("Use short responses.");
    await client.page.update({where:{id},data:{deletedAt:new Date(),isArchived:true}});
    expect((await profileFor(actor)).instructions).toBeNull();
    expect((await turn()).context).not.toContain("Explain one idea");
    await expect(saveProfile(actor,{...input,version:first.version,instructions:{kind:"link",pageId:id}})).rejects.toThrow();
    const reset=await saveProfile(actor,{name:start.name,accessory:"none",version:first.version,instructions:{kind:"remove"}});
    expect(reset).toEqual(start);
    expect(await client.page.findUnique({where:{id}})).toBeTruthy();
  },20_000);

  it("reviews this chat in stable order without crossing into other threads, internal messages or later writes", async () => {
    const { id: threadId } = await client.chatThread.create({ data: { title:"Tall notebook", workspaceId,createdById:userId } });
    const createdAt = new Date("2026-08-01T11:00:00.000Z");
    const original = Array.from({length:79}, (_,i) => ({
      id:"archive058"+String(i).padStart(3,"0"), threadId, createdAt,
      role:i%2?"assistant":"user",userId:i%2?null:userId,
      body:i === 0 ? "Original Oak_4%\\\\reef fieldwork." : "Other line: " + i,
      meta: {summary:"internal remark", filePath:"/unavailable", changes:[{before:"private backup"}]},
    }));
    await client.chatMessage.createMany({data:original});
    await client.chatMessage.create({data:{threadId, createdAt, role:"system",body:"internal note"}});
    await client.chatMessage.create({data:{threadId, createdAt, role:"assistant",userId,body:"invalid author"}});
    const other = await turn();
    await client.chatMessage.create({data:{threadId:other.run.threadId,createdAt,role:"user",userId,body:"unrelated"}});
    const options = {threadId,history:1024,readOnly:true,question:"What sample did we pick earlier?"};
    const first = await turn(options);
    expect(first.names).toContain("read_conversation");
    expect(first.names).not.toContain("edit_page");
    expect(first.context).not.toContain("fieldwork");
    expect(first.context).toContain("historyTruncated");
    for (const question of ["What did we discuss in my first message?", "请回看这个对话最开始我说的第一条消息。"]){
      const start=await turn({...options,question});
      expect(start.context).toContain("firstMessageByRole");
      expect(start.context).toContain("fieldwork");
    }
    const openingReply=await turn({...options,question:"你的第一条回复是什么？"});
    expect(openingReply.context).not.toContain("fieldwork");
    expect(openingReply.context).toContain("Assistant: Other line: 1");
    expect((await turn({...options,question:"请阅读第一页的第一段。"})).context).not.toContain("firstMessageByRole");
    expect(first.context).not.toContain("internal remark");
    expect(first.context).not.toContain("invalid author");
    expect(first.context).not.toContain("internal note");
    await client.chatMessage.create({data:{threadId, role:"user",userId,createdAt:new Date(+createdAt+5), body:"new question"}});
    const call = (args={}) => first.tool("read_conversation",args);
    await first.denied("read_conversation",{threadId:other.run.threadId});
    let page=await call();
    expect(page.messages[0]).toEqual({role:"user",text:original[0].body});
    const cursor=page.continueWith;
    expect(cursor).toBeTruthy();
    await first.denied("read_conversation",{...cursor,query:"x"});
    const history=[...page.messages];
    for(let step=0;page.hasMore&&step<10;step++){
      page=await call(page.continueWith);
      history.push(...page.messages);
    }
    expect(history).toEqual(original.map(({role,body})=>({role,text:body})));
    expect(page.hasMore).toBe(false);
    expect((await call({order:"latest",role:"user"})).messages[0].text).toBe(original.at(-1)?.body);
    expect((await call({query:"OAK_4%\\\\reef"})).messages).toEqual(history.slice(0,1));
    expect((await call({query:"%"})).messages).toHaveLength(1);
    expect((await call({query:"_"})).messages).toHaveLength(1);
    expect((await call({role:"assistant",query:"fieldwork"})).messages).toEqual([]);
    expect(first.run.reads).toEqual([{name:"read_conversation"}]);
    const second=await turn({...options,sources:{workspace:false,files:false,followPage:false}});
    expect(second.names).toEqual(["read_conversation"]);
    await second.denied("read_conversation",cursor);
    expect((await second.tool("read_conversation",{order:"latest"})).messages[0].text).toBe("new question");
    const disabled=await turn({...options,history:0});
    expect(disabled.names).not.toContain("read_conversation");
    expect(disabled.context).not.toContain("new question");
    await disabled.denied("read_conversation");
  },20_000);

  it("continues a long visible answer without splitting a character or returning a different revision", async () => {
    const {run:{threadId}} = await turn();
    const text = "a".repeat(255)+"🪴测量".repeat(180);
    const reply=await client.chatMessage.create({data:{threadId,role:"assistant",body:text}});
    expect((await turn({threadId,history:1024})).names).not.toContain("read_conversation");
    const request=await turn({threadId,history:64});
    const read=(args={})=>request.tool("read_conversation",args);
    let page=await read();
    const cursor=page.continueWith;
    let full="";
    for(let step=0;step<10;step++){
      expect(page.messages).toHaveLength(1);
      const [part]=page.messages;
      expect(part.start).toBe(full.length);
      expect(part.complete).toBe(!page.hasMore);
      expect(part.text).not.toMatch(/[\uD800-\uDBFF]$/u);
      expect(part.text.length).toBeLessThanOrEqual(256);
      full+=part.text;
      if(!page.hasMore)break;
      page=await read(page.continueWith);
    }
    expect(full).toBe(text);
    await client.chatMessage.update({where:{id:reply.id},data:{body:"Edited."+text}});
    await request.denied("read_conversation",cursor);
    await client.chatMessage.delete({where:{id:reply.id}});
    await request.denied("read_conversation",cursor);
    expect((await read()).messages).toEqual([]);
  });

  it("searches only this viewer's chats, keeps older pins, pages messages in time order and isolates ratings",async()=>{
    const actor={workspaceId,userId};
    const wrong={workspaceId,userId:"someone-else"};
    const now=Date.now();
    const {id}=await client.chatThread.create({data:{
      workspaceId,createdById:userId,title:"Long transcript",updatedAt:new Date(1),
      messages:{create:Array.from({length:123},(_,i)=>({
        role:i%2?"assistant":"user",userId:i%2?null:userId,
        body:"Archive123_"+i+"%",createdAt:new Date(now+i*2),
      }))},
    }});
    const read=(before?:string)=>historyWindow(actor,id,before);
    const last=(await read())!;
    expect(last.messageCount).toBe(123);
    expect(last.messages).toHaveLength(50);
    expect(last.messages.at(-1)?.body).toBe("Archive123_122%");
    const previous=(await read(last.messages[0].id))!;
    const first=(await read(previous.messages[0].id))!;
    expect(first.messages).toHaveLength(23);
    expect([...first.messages,...previous.messages,...last.messages].map(m=>m.body)).toEqual(
      Array.from({length:123},(_,i)=>"Archive123_"+i+"%"));
    expect(await read("invalid-cursor")).toBeNull();
    expect(await historyWindow(wrong,id)).toBeNull();
    const user=last.messages.at(-1)!;
    const answer=last.messages.at(-2)!;
    expect(await setFeedback(actor,user.id,true)).toBe(false);
    expect(await setFeedback(wrong,answer.id,true)).toBe(false);
    expect(await setFeedback(actor,answer.id,false,"Private note")).toBe(true);
    const reviewed=(await read())!;
    expect(reviewed.messages.at(-2)?.helpful).toBe(false);
    expect(JSON.stringify(reviewed)).not.toContain("Private note");
    expect(await setFeedback(actor,answer.id,null)).toBe(true);
    expect((await read())?.messages.at(-2)?.helpful).toBeNull();
    expect((await searchHistory(actor,"Archive123_65%",0)).items.map(t=>t.id)).toEqual([id]);
    expect((await searchHistory(wrong,"transcript",0)).items).toEqual([]);
    expect((await searchHistory(actor,"Archive123_6_%",0)).items).toEqual([]);
    expect(await setPin(wrong,id,true)).toBe(false);
    expect(await setPin(actor,id,true)).toBe(true);
    const recent=await recentHistory(actor,1);
    expect(recent.length).toBe(2);
    expect(recent[0].id).toBe(id);
    expect(recent[0].pinnedAt).toBeTruthy();
    await setPin(actor,id,false);
    expect((await recentHistory(actor,1)).map(t=>t.id)).not.toContain(id);
  },20_000);
});


describe("Per-turn context restrictions",()=>{
  const sources={followPage:true,workspace:false,files:false};
  it("narrows tool discovery, resource reads and writes to explicitly supplied pages, not linked or recent pages",async()=>{
    const other=await client.page.create({data:{workspaceId,createdById:userId,title:"Outside context"}});
    const session=await turn({pageId:other.id,sources});
    expect(session.context).not.toContain(other.title);
    expect(session.context).not.toContain(other.id);
    expect(session.names).not.toContain("search_pages");
    expect(session.names).not.toContain("ticket_manage");
    for(const name of ["read_page","get_page","get_comments","list_page_versions"]){
      await session.denied(name,{pageId:other.id});
    }
    await session.denied("append_blocks",{pageId:other.id,content:"test"});
    await session.denied("update_page",{pageId:other.id,title:"test"});
    const {agentTools}=await import("./runtime");
    const server=agentTools(session.run,[],false,()=>{});
    const request=(id:number|undefined,method:string,params:unknown={})=>server({
      jsonrpc:"2.0",...(id?{id}:{}),method,params
    },new AbortController().signal);
    await request(1,"initialize",{protocolVersion:"2025-11-25"});
    await request(undefined,"notifications/initialized");
    expect((await request(2,"resources/read",{uri:"notion://pages/"+other.id}))?.error).toBeTruthy();
    expect((await request(3,"resources/read",{uri:"notion://pages/"+pageId}))?.result).toHaveProperty("contents");
    await session.tool("read_page",{pageId});
    await session.tool("edit_page",edit());
    await session.undo();
    expect((await body()).content).toEqual(original);
    const narrower=await turn({sources:{...sources,followPage:false},pageId,selection:{},sourcePageIds:[other.id]});
    expect(narrower.context).not.toContain(pageId);
    await narrower.denied("read_page",{pageId});
    expect((await narrower.tool("read_page",{pageId:other.id})).title).toEqual(other.title);
    const empty=await turn({sources:{...sources,followPage:false},pageId,readOnly:true});
    expect(empty.names).toEqual([]);
  });
  it("limits view reads and mutations to databases in context even for a cell or a mixed batch",async()=>{
    const writer=await turn();
    async function add(title:string){
      const db=await writer.tool("database_manage",{action:"create",title});
      const row=await writer.tool("database_manage",{databaseId:db.id,action:"create_row",title});
      return {databaseId:db.id,viewId:db.views[0].id,rowId:row.rowId};
    }
    const a=await add("Allowed"),b=await add("Out of context");
    const db=await turn({sources,activePageId:a.databaseId,databaseView:{...a,rowIds:[a.rowId]}});
    await db.tool("get_database_schema",{databaseId:a.databaseId});
    await db.tool("query_database_view");
    await db.denied("query_database_view",{viewId:b.viewId});
    await db.denied("get_database_schema",{databaseId:b.databaseId});
    await db.denied("query_database_rows",{databaseId:b.databaseId});
    await db.denied("update_property_value",{pageId:b.rowId,property:"Name",value:"Changed"});
    await db.denied("database_manage",{databaseId:a.databaseId,action:"batch_values",updates:[
      {rowId:a.rowId,propertyId:"Name",value:"Changed"},{rowId:b.rowId,propertyId:"Name",value:"Changed"},
    ]});
    const getTitle=async(id:string)=>(await client.page.findUniqueOrThrow({where:{id}})).title;
    expect(await getTitle(a.rowId)).toBe("Allowed");
    expect(await getTitle(b.rowId)).toBe("Out of context");
    await db.tool("update_property_value",{pageId:a.rowId,property:"Name",value:"New title"});
    expect(await getTitle(a.rowId)).toBe("New title");
    await db.undo();
    expect(await getTitle(a.rowId)).toBe("Allowed");
  });
  it.skipIf(process.platform==="win32")("isolates local files and reports editability accurately in both modes",async()=>{
    const file=join(root,randomUUID()+".md");
    await writeFile(file,"Original.");
    const attachments=await attach(file);
    const hidden=await turn({sources,attachments});
    expect(hidden.context).not.toContain(".md");
    await hidden.denied("read_local_file",{fileId:"1"});
    const filesOnly={...sources,followPage:false,files:true};
    const read=await turn({sources:filesOnly,attachments,readOnly:true});
    expect(read.names.sort()).toEqual(["list_local_files","read_local_file"]);
    expect((await read.tool("list_local_files")).files[0].editable).toBe(false);
    expect((await read.tool("read_local_file",{fileId:"1"})).editable).toBe(false);
    const write=await turn({sources:filesOnly,attachments:await attach(file)});
    await write.denied("read_page",{pageId});
    await write.tool("read_local_file",{fileId:"1"});
    await write.tool("edit_local_file",{fileId:"1",action:"append",text:" More."});
    expect(await readFile(file,"utf8")).toBe("Original. More.");
    await write.undo();
    expect(await readFile(file,"utf8")).toBe("Original.");
  });
});


describe.skipIf(process.platform==="win32")("Office file MCP grants and atomic Undo",()=>{
  it("uses only current-turn editable grants and restores the exact workbook and CSV bytes as one group",async()=>{
    const {makeDownload}=await import("./exports");
    const bytes=(await makeDownload({filename:"Cities.xlsx",content:"| City | Total |\n|---|---|\n| Paris | 12 |\n| Rome | 8 |"})).bytes;
    const sheet=join(root,randomUUID()+".xlsx"),csv=join(root,randomUUID()+".csv");
    const raw='\uFEFFCity,Count\r\nParis,"12"\r\nRome,8\r\n';
    await writeFile(sheet,bytes,{mode:0o600});await writeFile(csv,raw,{mode:0o600});
    const readonly=await turn({attachments:await attach(sheet)});
    expect(readonly.names).toContain("read_file_cells");
    expect(readonly.names).not.toContain("edit_file_cells");
    const selection=[...await attach(sheet,slug,true),...await attach(csv,slug,true)];
    const {tool,undo,denied,run}=await turn({attachments:selection,sources:{files:true,workspace:false,followPage:false}});
    const updates=[{cell:"B2",from:"12",to:17}];
    const write={fileId:"1",sheet:"Table",updates};
    await denied("edit_file_cells",write);
    const source={fileId:"1",sheet:"Table",range:"A1:B3"};
    expect((await tool("read_file_cells",source)).cells.B2).toBe("12");
    await denied("edit_file_cells",{...write,updates:[...updates,{cell:"B3",from:"wrong",to:10}]});
    expect(await readFile(sheet)).toEqual(bytes);
    expect((await tool("edit_file_cells",write)).updated).toBe(1);
    expect((await tool("read_file_cells",source)).cells).toMatchObject({A2:"Paris",B2:"17",A3:"Rome",B3:"8"});
    await tool("read_file_cells",{fileId:"2",range:"B2"});
    await denied("edit_local_file",{fileId:"2",action:"append",text:'Madrid," =SUM(1,2)"\r\n'});
    await denied("edit_file_cells",{fileId:"2",updates:[...updates,{cell:"B3",from:"7",to:7}]});
    expect(await readFile(csv,"utf8")).toBe(raw);
    await tool("edit_file_cells",{fileId:"2",updates});
    expect(await readFile(csv,"utf8")).toBe(raw.replace('"12"','"17"'));
    expect(JSON.stringify(run.changes)).not.toContain(root);
    expect(run.changes[0].preview).toMatchObject({before:"B2 · 12",after:"B2 · 17"});
    await undo();
    expect(await readFile(csv,"utf8")).toBe(raw);
    expect(await readFile(sheet)).toEqual(bytes);
  },25_000);
  it.each(["docx","pptx"])("edits a phrase in an authorized %s, rereads, and reverses two writes byte for byte",async format=>{
    const {makeDownload}=await import("./exports");
    const bytes=(await makeDownload({filename:"Plan."+format,content:"## Plan\n\nMake a **blue** outline."})).bytes;
    const file=join(root,randomUUID()+"."+format);
    await writeFile(file,bytes,{mode:0o600});
    const ask=await turn({attachments:await attach(file,slug,true),readOnly:true});
    expect(ask.names).not.toContain("edit_office_file");
    const {tool,denied,undo}=await turn({attachments:await attach(file,slug,true)});
    const request={fileId:"1",find:"blue",text:"黄色"};
    await denied("edit_office_file",request);
    const read=()=>tool("read_local_file",{fileId:"1"});
    const first=await read();
    expect(first.editable).toBe(true);
    const slide=format==="pptx"?{slide:Number(first.text.split("blue")[0].match(/\[Slide (\d+)\]/g)?.at(-1)?.match(/\d+/)?.[0])}:{};
    await tool("edit_office_file",{...request,...slide});
    expect((await read()).text).toContain("黄色");
    await tool("edit_office_file",{...request,...slide,find:"黄色",text:"green"});
    expect((await read()).text).toContain("green");
    await undo();
    expect(await readFile(file)).toEqual(bytes);
  },25000);
});


describe("Live skill pages and MCP access",()=>{
  it("adds an existing page as a personal skill after a fresh read and undoes only the link", async () => {
    const session = await turn();
    const readOnly = await turn({ readOnly: true });
    const narrow = await turn({ sources: {workspace:false, files:false, followPage:true} });
    expect(readOnly.names).not.toContain("mark_as_skill");
    expect(narrow.names).not.toContain("mark_as_skill");
    expect(session.names).toContain("mark_as_skill");
    await session.denied("mark_as_skill", {pageId});
    await session.denied("mark_as_skill", {pageId:foreignId});
    const before=await body();
    await session.tool("read_page", {pageId});
    expect(await session.tool("mark_as_skill", {pageId})).toMatchObject({saved:true,availableForMatching:false});
    expect(await session.tool("mark_as_skill", {pageId,description:"test"})).toMatchObject({saved:false,alreadyInLibrary:true});
    expect(session.run.changes.map(item=>item.verb)).toEqual(["skill"]);
    const owner={workspaceId,userId};
    expect((await skillsFor(owner)).find(item=>item.pageId===pageId)?.description).toBe("");
    await session.undo();
    expect((await skillsFor(owner)).some(item=>item.pageId===pageId)).toBe(false);
    expect(await body()).toEqual(before);
  });
  it("refuses stale skills and keeps newer settings and uploaded files when undoing",async()=>{
    const owner={workspaceId,userId};
    const page=await client.page.create({data:{workspaceId,createdById:userId,title:"Style notes",content:json(original)}});
    const id=page.id;
    const session=await turn({activePageId:id});
    await session.tool("read_page",{pageId:id});
    await client.page.update({where:{id},data:{title:"New title",updatedAt:new Date(page.updatedAt.getTime()+100)}});
    await session.denied("mark_as_skill",{pageId:id});
    await session.tool("read_page",{pageId:id});
    await session.tool("mark_as_skill",{pageId:id,description:"Fix headings"});
    const skill=(await skillsFor(owner)).find(s=>s.pageId===id)!;
    expect(skill.description).toBe("Fix headings");
    const updated=await saveSkill(owner,{kind:"addFile",pageId:id,version:skill.version},[{name:"style.md",text:"Top secret example"}]);
    await expect(session.undo()).rejects.toThrow("changed");
    const kept=updated.skills.find(s=>s.pageId===id)!;
    expect(kept.files).toHaveLength(1);
    expect(JSON.stringify(session.run.changes)).not.toContain("Top secret");
    await saveSkill(owner,{kind:"unlink",pageId:id,version:kept.version});
  });
  it("uses descriptions for auto matching, revokes stale turns and keeps private examples off the shell",async()=>{
    const owner={workspaceId,userId};
    const created=await saveSkill(owner,{kind:"create",title:"Daily check",description:"Check daily notes",markdown:"Choose two action items."},[{name:"sample.md",text:"Private example"}]);
    expect(JSON.stringify(created)).not.toContain("Private example");
    const id=created.pageId,skill=created.skills.find(s=>s.pageId===id)!;
    const auto=await turn({readOnly:true});
    expect(auto.names).toContain("read_skill");
    expect(auto.context).toContain("Check daily notes");
    expect(auto.context).not.toContain("Choose two action items");
    expect((await auto.tool("read_skill",{pageId:id})).instructions).toContain("Choose two");
    expect((await auto.tool("read_skill",{pageId:id,reference:"sample.md"})).text).toBe("Private example");
    await auto.denied("read_skill",{pageId:id,reference:"/etc/passwd"});
    await auto.denied("read_skill",{pageId:foreignId});
    await auto.denied("read_skill",{pageId});
    expect(auto.run.reads).toEqual([{name:"read_skill",pageId:id,title:"Daily check"}]);
    const key={pageId:id,version:skill.version};
    const updated=await saveSkill(owner,{kind:"update",...key,patch:{automatic:false,inEditor:false}});
    await expect(saveSkill(owner,{kind:"unlink",...key})).rejects.toThrow("changed");
    await auto.denied("read_skill",{pageId:id});
    const manual=await turn();
    expect(manual.names).not.toContain("read_skill");
    expect(manual.context).not.toContain("Check daily notes");
    const base={sources:{workspace:false,files:false,followPage:false}};
    const request=await turn({...base,skillPageId:id});
    expect(request.context).toContain("Choose two action items");
    expect(request.names).not.toContain("read_page");
    expect((await request.tool("read_skill",{pageId:id})).title).toBe("Daily check");
    await request.denied("read_skill",{pageId});
    await client.page.update({where:{id},data:{content:json(fromMarkdown("Summarize in three bullets."))}});
    await request.denied("read_skill",{pageId:id});
    expect((await turn({...base,skillPageId:id})).context).toContain("three bullets");
    const disabled=await saveSkill(owner,{kind:"update",pageId:id,version:updated.skills[0].version,patch:{enabled:false}});
    await expect(turn({skillPageId:id})).rejects.toThrow();
    await saveSkill(owner,{kind:"unlink",pageId:id,version:disabled.skills[0].version});
    expect((await skillsFor(owner))).toHaveLength(0);
    expect(await client.page.findUnique({where:{id}})).not.toBeNull();
  });
  it("isolates memberships, hidden scopes and archived, disabled or empty skills",async()=>{
    const actor={userId,workspaceId};
    await expect(saveSkill(actor,{kind:"link",pageId:foreignId})).rejects.toThrow();
    await expect(saveSkill({...actor,userId:"other"},{kind:"link",pageId})).rejects.toThrow();
    await expect(turn({skillPageId:{}})).rejects.toThrow();
    const empty=await saveSkill(actor,{kind:"create"});
    const id=empty.pageId;
    await expect(turn({skillPageId:id})).rejects.toThrow(/Write instructions/);
    const key={version:empty.skills[0].version,pageId:id};
    const added=await saveSkill(actor,{...key,kind:"addFile"},[{name:"help.txt",text:"Example"}]);
    expect(added.skills[0].files).toEqual([{name:"help.txt",size:7}]);
    await saveSkill(actor,{kind:"removeFile",pageId:id,version:added.skills[0].version,name:"help.txt"});
    expect((await skillsFor(actor))[0].files).toHaveLength(0);
    await client.page.update({where:{id},data:{isArchived:true}});
    await expect(turn({skillPageId:id})).rejects.toThrow();
    expect(await skillsFor(actor)).toHaveLength(0);
    const plain=await saveSkill(actor,{kind:"link",pageId});
    expect((await turn({skillPageId:pageId})).context).toContain("Keep");
    await saveSkill(actor,{kind:"update",pageId,version:plain.skills[0].version,patch:{description:"Note style"}});
    const restricted=await turn({sources:{workspace:false,followPage:false,files:false}});
    expect(restricted.context).not.toContain("Note style");
    expect(restricted.names).not.toContain("read_skill");
    await saveSkill(actor,{kind:"unlink",pageId,version:(await skillsFor(actor))[0].version});
  });
});

describe("Complete workspace navigation from an agent task", () => {
  it("traverses the tail of a large folder and preserves continuations for long titles", async () => {
    const scope={workspaceId,createdById:userId};
    const folder=await client.page.create({data:{...scope,title:"Field collection"}});
    await client.$executeRaw`
      INSERT INTO "Page" ("id","workspaceId","parentId","createdById","title","position","updatedAt")
      SELECT 'atlas'||n,${workspaceId},${folder.id},${userId},'Card '||n,n,current_timestamp
      FROM generate_series(1,5012) AS n
    `;
    const request=await turn({activePageId:folder.id,readOnly:true});
    const batch=await request.tool("get_page_tree",{pageId:folder.id,cursor:"4999",limit:10});
    expect(batch.pages).toHaveLength(10);
    expect(batch.pages[0]).toMatchObject({title:"Card 5000",depth:1});
    const last=await request.tool("get_page_tree",batch.continueWith);
    expect(last.pages.map((r:{title:string})=>r.title)).toEqual(["Card 5010","Card 5011","Card 5012"]);
    expect(last.has_more).toBe(false);
    const tail=await client.page.create({data:{...scope,title:"Final list",parentId:"atlas5012",type:"DATABASE"}});
    await client.page.createMany({data:Array.from({length:80},(_,i)=>({
      ...scope,title:"长标题😀".repeat(110)+i,parentId:tail.id,position:i
    }))});
    const outer=await request.tool("get_page_tree",{pageId:"atlas5012",depth:2});
    expect(outer.pages.map((r:{id:string})=>r.id)).toEqual([tail.id]);
    const inside=await request.tool("get_page_tree",{pageId:"atlas5012",depth:2,includeRows:true,limit:100});
    expect(inside.pages.length).toBeLessThan(81);
    expect(inside.continueWith).toMatchObject({pageId:"atlas5012",depth:2,includeRows:true});
    expect(inside.pages[1]).toMatchObject({parentId:tail.id,depth:2});
    const more=await request.tool("get_page_tree",inside.continueWith);
    expect(more.pages[0].id).not.toBe(inside.pages.at(-1).id);
    await client.page.create({data:{...scope,title:"Additional list",type:"DATABASE"}});
    const first=await request.tool("list_databases",{limit:1});
    expect(first.databases).toHaveLength(1);
    expect((await request.tool("list_databases",first.continueWith)).databases[0].id).not.toBe(first.databases[0].id);
    await request.denied("get_page_tree",{pageId:foreignId});
    await request.denied("get_page_tree",{pageId:folder.id,cursor:"-1"});
    expect(request.references).toHaveLength(0);
  },30000);

  it("finds the unindexed end of long articles and transcripts in exact phrase mode only", async()=>{
    const {pageSearchText}=await import("@/lib/search");
    const scope={workspaceId,createdById:userId};
    const body="Record " + "e".repeat(99_986) + "🦉";
    const phrase="追踪断面47%_潮汐中值";
    const text=(s:string)=>({type:"paragraph",content:[{type:"text",text:s}]});
    const add=async(title:string,parts:unknown[],extra={})=>{
      const content={type:"doc",content:parts};
      const searchText=pageSearchText(title,content);
      expect(searchText).not.toContain(phrase);
      return client.page.create({data:{...scope,title,content:json(content),searchText,...extra},select:{id:true}});
    };
    const article=await add("Study A",[text(body),{type:"paragraph",content:[
      {type:"text",text:"追踪断面"},{type:"text",text:"47%_潮汐中值",marks:[{type:"bold"}]},
    ]}]);
    const meeting=await add("Study B",[{type:"meetingNotes",attrs:{transcript:[
      {at:0,text:body},{at:723,text:"议题 "+phrase,speaker:"A"}
    ]}}]);
    await add("A hidden visual",[text(body),{type:"interactiveVisual",attrs:{version:1,kind:"html",source:phrase,title:"Graph",height:180}}]);
    await add("Removed",[text(body),text(phrase)],{deletedAt:new Date()});
    await add("Another workspace",[text(body),text(phrase)],{workspaceId:(await client.page.findUniqueOrThrow({where:{id:foreignId}})).workspaceId});
    await add("Literal only",[text(body),text("追踪断面47ABC潮汐中值")]);
    const a=await turn({readOnly:true});
    const found:string[]=[];
    let args={query:phrase,limit:1,match:"phrase"};
    for(let n=0;n<8;n++){
      const batch=await a.tool("search_pages",args);
      for(const hit of batch.pages){
        expect(hit.snippet).toContain(phrase);
        expect(hit).not.toHaveProperty("content");
        expect(hit).not.toHaveProperty("needsBody");
        expect(hit.snippet.length).toBeLessThanOrEqual(500);
        found.push(hit.id);
      }
      if(!batch.has_more)break;
      args=batch.continueWith;
    }
    expect(found.sort()).toEqual([article.id,meeting.id].sort());
    expect(a.run.readPages.has(article.id)).toBe(false);
    expect((await a.tool("search_pages",{query:phrase,match:"title"})).pages).toEqual([]);
  },20_000);

  it("finds an indexed match in one call despite empty rows and UTF-8 heavy notes; sparse legacy candidates still advance",async()=>{
    const {pageSearchText}=await import("@/lib/search");
    const scope={workspaceId,createdById:userId};
    const text=(body:string)=>({type:"doc",content:[{type:"paragraph",content:[{type:"text",text:body}]}]});
    const phrase="水位记录9·冬季";
    const target=text("记录 "+phrase);
    const when=(seconds:number)=>new Date(Date.now()+seconds*1000);
    const hit=await client.page.create({data:{...scope,title:"indexed",content:json(target),searchText:pageSearchText("indexed",target),updatedAt:when(50)}});
    const body=text("开".repeat(40000));
    const blank=json({type:"doc",content:[{type:"paragraph",attrs:{id:"empty"}}]});
    await client.page.createMany({data:Array.from({length:72},(_,i)=>({
      ...scope,id:"phrase-heavy-"+i,title:"newer",updatedAt:when(120),
      searchText:i%2?pageSearchText("newer",body):"newer",content:i%2?json(body):blank,
    }))});
    const request=await turn({readOnly:true});
    const recent={query:phrase,match:"phrase",sort:"last_edited",limit:1};
    const first=await request.tool("search_pages",recent);
    expect(first.pages.map((p:{id:string})=>p.id)).toEqual([hit.id]);
    const legacy=text("旧记录，有内容但没有索引。");
    await client.page.createMany({data:Array.from({length:33},(_,i)=>({
      ...scope,id:"phrase-legacy-"+i,title:"old format",updatedAt:when(180),content:json(legacy),
    }))});
    const ranked=await request.tool("search_pages",{query:phrase,match:"phrase",limit:1});
    expect(ranked.pages[0]?.id).toBe(hit.id);
    const sparse=await request.tool("search_pages",recent);
    expect(sparse.pages).toEqual([]);
    expect(sparse.continueWith).toMatchObject({...recent,cursor:"32"});
    const resumed=await request.tool("search_pages",sparse.continueWith);
    expect(resumed.pages.map((p:{id:string})=>p.id)).toEqual([hit.id]);
    const tail="天文观测 37🌊";
    const unicode=text("🌙".repeat(50003)+tail);
    const sky=await client.page.create({data:{...scope,title:"Sky",content:json(unicode),
      searchText:pageSearchText("Sky",unicode),updatedAt:when(240)}});
    const later=await request.tool("search_pages",{...recent,query:tail});
    expect(later.pages[0]).toMatchObject({id:sky.id,snippet:expect.stringContaining(tail)});
    expect(later.pages[0].snippet.isWellFormed()).toBe(true);
    await client.page.deleteMany({where:{...scope,OR:[
      {id:{in:[hit.id,sky.id]}},{id:{startsWith:"phrase-heavy-"}},{id:{startsWith:"phrase-legacy-"}},
    ]}});
  },20000);

  it("distinguishes documents with the same name and searches a literal quote without expanding wildcards",async()=>{
    const scope={workspaceId,createdById:userId};
    const parent=await client.page.create({data:{...scope,title:"Reading archive"}});
    const other=await client.page.create({data:{...scope,title:"Another archive"}});
    const quote="进度已达58%_final";
    const title="Blue oak notes";
    const inside=await client.page.create({data:{...scope,parentId:parent.id,title,
      content:json(fromMarkdown(quote)),searchText:quote}});
    await client.page.createMany({data:[
      {...scope,title,parentId:other.id,searchText:"进度已达58_XXfinal"},
      {...scope,title:"Archived",searchText:quote,deletedAt:new Date()},
    ]});
    const request=await turn({activePageId:inside.id});
    expect(request.context).toContain(parent.id);
    const first=await request.tool("search_pages",{match:"title",query:title.toUpperCase(),limit:1});
    expect(first.pages).toHaveLength(1);
    const second=await request.tool("search_pages",first.continueWith);
    expect([first.pages[0].parentTitle,second.pages[0].parentTitle].sort()).toEqual(["Another archive","Reading archive"]);
    const match=await request.tool("search_pages",{match:"phrase",query:quote});
    expect(match.pages).toEqual([expect.objectContaining({id:inside.id,snippet:quote})]);
    expect(request.run.readPages.has(inside.id)).toBe(false);
    expect((await request.tool("search_pages",{match:"title",query:"Not in scope"})).pages).toHaveLength(0);
    const restricted=await turn({activePageId:inside.id,sources:{followPage:true,files:false,workspace:false}});
    expect(restricted.context).not.toContain(parent.id);
    await restricted.denied("get_page_tree",{pageId:parent.id});
    await restricted.denied("search_pages",{match:"phrase",query:quote});
  });
});

describe("Complete database context inside a local Agent task",()=>{
  it("matches late records in filters, sorted views and chart totals without crossing a workspace",async()=>{
    const {tool,denied}=await turn();
    const {id:databaseId,views}=await tool("database_manage",{action:"create",title:"Samples"});
    const {property}=await tool("database_manage",{action:"add_property",databaseId,name:"Size",type:"NUMBER"});
    const viewId=views.find((v:{type:string})=>v.type==="TABLE").id;
    await client.$executeRaw`
      INSERT INTO "Page" ("id","workspaceId","parentId","createdById","title","position","updatedAt")
      SELECT 'sample-natural-'||n,${workspaceId},${databaseId},${userId},'Observation '||n,n,current_timestamp
      FROM generate_series(1,1152) AS n
    `;
    await client.$executeRaw`
      INSERT INTO "PropertyValue" ("id","pageId","propertyId","value","updatedAt")
      SELECT 'cell-natural-'||n,'sample-natural-'||n,${property.id},jsonb_build_object('number',n),current_timestamp
      FROM generate_series(1,1152) AS n
    `;
    const foreign=await client.page.findUniqueOrThrow({where:{id:foreignId}});
    await client.page.createMany({data:[
      {workspaceId,createdById:userId,parentId:databaseId,title:"Deleted sample",deletedAt:new Date()},
      {workspaceId:foreign.workspaceId,createdById:userId,parentId:databaseId,title:"Foreign sample"},
    ]});
    const link=readLiveChart(JSON.stringify({databaseId,chart:"number",value:property.id}))!;
    const firstBatch=await liveChartBatch(workspaceId,link,null,null);
    expect(firstBatch?.rows).toHaveLength(1000);
    expect(firstBatch?.next).toBeTruthy();
    const secondBatch=await liveChartBatch(workspaceId,link,firstBatch!.next,null);
    expect(secondBatch?.rows).toHaveLength(152);
    expect(secondBatch?.next).toBeNull();
    expect(secondBatch?.rows.at(-1)?.title).toBe("Observation 1152");
    expect(await liveChartBatch(foreign.workspaceId,link,null,null)).toBeNull();
    expect(await liveChartBatch(workspaceId,link,null,new Set(["sample-natural-1"]))).toBeNull();
    const guest=await liveChartBatch(workspaceId,link,null,new Set([databaseId,"sample-natural-4"]));
    expect(guest?.rows.map(row=>row.title)).toEqual(["Observation 4"]);
    const hit=await tool("query_database_rows",{databaseId,pageSize:1,filter:{and:[
      {propertyId:"Size",operator:"gte",value:1151},{propertyId:"Name",operator:"starts_with",value:"Observation"}]}});
    expect(hit).toMatchObject({total:2,rows:[{title:"Observation 1151"}],next_offset:1});
    const last=await tool("query_database_rows",hit.continueWith);
    expect(last).toMatchObject({total:2,rows:[{title:"Observation 1152"}],nextOffset:null});
    expect((await tool("query_database_rows",{databaseId,offset:1151})).total).toBe(1152);
    expect((await tool("query_database_rows",{databaseId,rowId:foreignId})).rows).toHaveLength(0);
    await denied("query_database_rows",{databaseId,filter:{propertyId:"unknown",operator:"is_empty"}});
    await denied("query_database_rows",{databaseId,filter:{propertyId:property.id,operator:"ignore"}});
    const tail=await tool("query_database_view",{viewId,scope:"all",offset:1151});
    expect(tail).toMatchObject({partial:false,total:1152,rows:[{title:"Observation 1152"}]});
    await client.databaseView.update({where:{id:viewId},data:{config:{
      sorts:[{propertyId:property.id,direction:"desc"}],
      filters:[{propertyId:property.id,operator:"gte",value:"1148"}],
    }}});
    const scoped={...link,viewId};
    const empty=await liveChartBatch(workspaceId,scoped,null,null);
    expect(empty?.rows).toEqual([]);
    expect(empty?.next?.viewRevision).toBeTruthy();
    const matching=await liveChartBatch(workspaceId,scoped,empty!.next,null);
    expect(matching?.rows.map(row=>row.title)).toEqual([1148,1149,1150,1151,1152].map(n=>"Observation "+n));
    expect(matching?.next).toBeNull();
    expect(await liveChartBatch(workspaceId,link,empty!.next,null)).toBeNull();
    const guestOnly=await liveChartBatch(workspaceId,scoped,null,new Set([databaseId,"sample-natural-5","sample-natural-1150"]));
    expect(guestOnly?.rows.map(r=>r.title)).toEqual(["Observation 1150"]);
    const sorted=await tool("query_database_view",{viewId,scope:"all",pageSize:2});
    expect(sorted).toMatchObject({total:5,rows:[{title:"Observation 1152"},{title:"Observation 1151"}]});
    expect((await tool("query_database_view",sorted.continueWith)).rows[0].title).toBe("Observation 1150");
    await client.databaseView.update({where:{id:viewId},data:{config:{filters:[{propertyId:property.id,operator:"lte",value:"2"}]}}});
    expect(await liveChartBatch(workspaceId,scoped,empty!.next,null)).toBeNull();
    const changed=await liveChartBatch(workspaceId,scoped,null,null);
    expect(changed?.rows.map(r=>r.title)).toEqual(["Observation 1","Observation 2"]);
    const chart=await client.databaseView.create({data:{databasePageId:databaseId,name:"Sum",type:"CHART",
      config:{chartType:"number",chartAggregate:"sum",chart:{value:property.id}}}});
    const summary=await tool("query_database_view",{viewId:chart.id});
    expect(summary).toMatchObject({total:1152,partial:false,chartTotal:{value:1152*1153/2}});
    const followup=await turn();
    await followup.tool("update_property_value",{pageId:last.rows[0].id,property:"Size",value:"1"});
    await denied("update_property_value",{pageId:last.rows[0].id,property:"Size",value:"0"});
    await followup.undo();
    expect((await tool("query_database_rows",{databaseId,rowId:last.rows[0].id})).rows[0].propertyValues)
      .toContainEqual({propertyId:property.id,value:{number:1152}});
  },30000);

  it("keeps saved view filters server-side and rejects stale or unrelated chart sources",async()=>{
    const scope={workspaceId,createdById:userId};
    const db=await client.page.create({data:{...scope,title:"Lectures",type:"DATABASE"}});
    const db2=await client.page.create({data:{...scope,title:"Unrelated",type:"DATABASE"}});
    const note=await client.page.create({data:{...scope,title:"Summary",content:json(fromMarkdown("Details"))}});
    const measure=await client.property.create({data:{databasePageId:db.id,type:"NUMBER",name:"Hours"}});
    const tag=await client.property.create({data:{databasePageId:db.id,type:"TEXT",name:"Status"}});
    const createRow=(title:string,name:string,hours:number)=>client.page.create({data:{...scope,parentId:db.id,title,
      propertyValues:{create:[{propertyId:tag.id,value:{text:name}},{propertyId:measure.id,value:{number:hours}}]}}});
    const first=await createRow("Initial","private-study-group",6);
    const second=await createRow("Extra","outside",9);
    const view=await client.databaseView.create({data:{databasePageId:db.id,name:"Assigned",type:"BOARD",
      config:{filterBuilder:{id:"one",op:"and",children:[{id:"a",propertyId:tag.id,op:"is",value:"private-study-group"}]}}}});
    const other=await client.databaseView.create({data:{databasePageId:db2.id,name:"Unrelated",type:"TABLE"}});
    const form=await client.databaseView.create({data:{databasePageId:db.id,name:"Questionnaire",type:"FORM"}});
    await client.formResponse.create({data:{pageId:second.id,viewId:form.id,anonymous:true}});
    const query=(viewId:string)=>readLiveChart(JSON.stringify({databaseId:db.id,viewId,value:"Hours",chart:"number"}))!;
    const read=(id=view.id)=>liveChartBatch(workspaceId,query(id),null,null);
    const snapshot=await read();
    expect(snapshot?.rows).toHaveLength(1);
    expect(snapshot?.rows[0]).toMatchObject({id:first.id,propertyValues:[{propertyId:measure.id,value:{number:6}}]});
    expect(JSON.stringify(snapshot)).not.toContain("private-study-group");
    expect((await read(form.id))?.rows.map(r=>r.id)).toEqual([second.id]);
    expect(await read(other.id)).toBeNull();
    const request=await turn({activePageId:note.id});
    const action=(id:string)=>({pageId:note.id,action:"append",
      markdown:"```database-live\n"+JSON.stringify(query(id))+"\n```"});
    await request.denied("edit_page",action(other.id));
    await request.tool("edit_page",action(view.id));
    const saved=JSON.stringify((await client.page.findUniqueOrThrow({where:{id:note.id}})).content);
    expect(saved).toContain(view.id);
    expect(saved).toContain(measure.id);
    expect(saved).not.toContain("private-study-group");
    await client.property.delete({where:{id:tag.id}});
    expect(await read()).toBeNull();
    await request.denied("edit_page",action(view.id));
    await client.databaseView.delete({where:{id:view.id}});
    expect(await read()).toBeNull();
    await request.undo();
    expect((await client.page.findUniqueOrThrow({where:{id:note.id}})).content).toEqual(note.content);
  });
  it("binds new charts to stable local field ids and permits editing an article after its source leaves",async()=>{
    const scope={workspaceId,createdById:userId};
    const db=await client.page.create({data:{...scope,title:"Reading log",type:"DATABASE"}});
    const note=await client.page.create({data:{...scope,title:"Report",content:json(fromMarkdown("Notes"))}});
    const prop=await client.property.create({data:{databasePageId:db.id,type:"NUMBER",name:"Hours"}});
    const other=await client.property.create({data:{databasePageId:db.id,type:"TEXT",name:"Hidden",config:{autofill:{prompt:"not for this chart"}}}});
    await client.page.create({data:{...scope,parentId:db.id,title:"Day one",
      propertyValues:{create:[{propertyId:prop.id,value:{number:3,extra:"not for this chart"}},{propertyId:other.id,value:{text:"not for this chart"}}]}}});
    const query=readLiveChart(JSON.stringify({databaseId:db.id,value:"Hours",chart:"number"}))!;
    const data=await liveChartBatch(workspaceId,query,null,null);
    expect(JSON.stringify(data)).not.toContain("not for this chart");
    expect(data?.rows[0].propertyValues).toEqual([{propertyId:prop.id,value:{number:3}}]);
    const action=(databaseId:string,value="Hours")=>({pageId:note.id,action:"append",
      markdown:"```database-live\n"+JSON.stringify({databaseId,value,chart:"number"})+"\n```"});
    const limited=await turn({activePageId:note.id,sources:{workspace:false,files:false,followPage:true}});
    await limited.denied("edit_page",action(db.id));
    const request=await turn({activePageId:note.id});
    await request.denied("edit_page",action(foreignId));
    await request.denied("edit_page",action(db.id,"Missing"));
    await request.denied("edit_page",action(db.id,"Hidden"));
    await request.tool("edit_page",action(db.id));
    const updated=()=>client.page.findUniqueOrThrow({where:{id:note.id}});
    const wire=JSON.stringify((await updated()).content);
    expect(wire).toContain(prop.id);
    expect(wire).not.toContain("Day one");
    await client.page.update({where:{id:db.id},data:{deletedAt:new Date()}});
    expect(await liveChartBatch(workspaceId,query,null,null)).toBeNull();
    await request.tool("edit_page",{pageId:note.id,action:"replace_text",find:"Notes",text:"Report"});
    expect(JSON.stringify((await updated()).content)).toContain("Report");
    await request.undo();
    expect((await updated()).content).toEqual(note.content);
  });
  it("allows the exact legacy caret insertion only with its matching version, and protects real edits",async()=>{
    for(const kind of ["caret","text","extra","style","anchor","without-version"]){
      const note=await client.page.create({data:{workspaceId,createdById:userId,title:"Test "+kind,content:json(fromMarkdown("Notes"))}});
      const request=await turn({activePageId:note.id});
      await request.tool("edit_page",{pageId:note.id,action:"append",markdown:"## Conclusion"});
      const read=()=>client.page.findUniqueOrThrow({where:{id:note.id}});
      const after=await read();
      const id="blk_"+randomUUID();
      const date=new Date();
      const tail={type:"paragraph",attrs:{id,textAlign:kind==="style"?"right":null,blockColor:null},
        ...(kind==="text"?{content:[{type:"text",text:"A later edit"}]}:{})};
      const previous=after.content as {content:unknown[]};
      const changed={...previous,content:[...previous.content,...(kind==="extra"?[{type:"paragraph"}]:[]),tail]};
      await client.page.update({where:{id:note.id},data:{content:json(changed),updatedAt:date}});
      if(kind!=="without-version")await client.pageVersion.create({data:{pageId:note.id,title:note.title,content:json(previous),createdAt:date,createdById:userId}});
      if(kind==="anchor")await client.comment.create({data:{pageId:note.id,blockId:id,body:"Discuss",authorId:userId}});
      if(kind==="caret"){
        await request.undo();
        expect((await read()).content).toEqual(note.content);
      }else{
        await expect(request.undo()).rejects.toThrow();
        expect((await read()).content).toEqual(changed);
      }
    }
  });
  it("continues long cells and field configs without losing redactions or splicing changed values",async()=>{
    const db=await client.page.create({data:{workspaceId,createdById:userId,title:"Specimens",type:"DATABASE"}});
    const databaseId=db.id;
    const row=await client.page.create({data:{workspaceId,createdById:userId,parentId:databaseId,title:"Survey"}});
    const specimen='驿站\n😀"'.repeat(7200);
    const property=await client.property.create({data:{databasePageId:databaseId,name:"Article",type:"TEXT",config:{label:specimen,apiKey:"redact-this"}}});
    const cell=await client.propertyValue.create({data:{propertyId:property.id,pageId:row.id,value:{text:specimen,secret:"redact-this"}}});
    const {tool,denied}=await turn({readOnly:true});
    const first=await tool("query_database_rows",{databaseId,pageSize:1});
    expect(first.part.complete).toBe(false);
    for(const name of ["query_database_rows","get_database_schema"]) {
      let res=await tool(name,{databaseId}),raw="",count=0;
      for(;;){
        expect(res.truncated).toBeUndefined();
        expect(JSON.stringify(res).length).toBeLessThan(32000);
        raw+=res.part.json;
        if(!res.continueWith)break;
        expect(++count).toBeLessThan(20);
        res=await tool(name,res.continueWith);
      }
      expect(res.part.complete).toBe(true);
      expect(raw).not.toContain("redact-this");
      const parsed=JSON.parse(raw);
      expect(parsed.property?.config.label??parsed.propertyValues[0].value.text).toBe(specimen);
    }
    await client.propertyValue.update({where:{id:cell.id},data:{value:{text:"Changed"}}});
    await denied("query_database_rows",first.continueWith);
  });
});

describe("References the user can follow from a highlighted passage",()=>{
  it("keeps literal article text, maps identical titles to exact ids and filters targets by source",async()=>{
    const base={workspaceId,createdById:userId,title:"The same title"};
    const linked=await client.page.create({data:{...base,content:json(fromMarkdown("Use January."))}});
    await client.page.create({data:{...base,content:json(fromMarkdown("Use April."))}});
    const archived=await client.page.create({data:{...base,deletedAt:new Date()}});
    const table=await client.page.create({data:{...base,title:"Chart source",type:"DATABASE"}});
    const link={type:"text",text:"See the date",marks:[{type:"link",attrs:{href:"/w/sandbox/"+linked.id+"#ref-77"}}]};
    const mention=(id:string)=>({type:"mention",attrs:{id,type:"page",label:"The same title"}});
    const content={type:"doc",content:[
      {type:"paragraph",attrs:{id:"phrase"},content:[link]},
      {type:"paragraph",attrs:{id:"names"},content:[mention(linked.id),mention(linked.id),mention(archived.id),mention(foreignId)]},
      {type:"paragraph",attrs:{id:"block"},content:[{type:"mention",attrs:{type:"block",pageId:linked.id,id:"ref-7",label:"date"}}]},
      {type:"pageEmbed",attrs:{id:"embed",pageId:linked.id}},
      {type:"linkedDatabase",attrs:{id:"label",databasePageId:table.id}},
      {type:"syncedBlock",attrs:{id:"copy",sourcePageId:linked.id,sourceBlockId:"para"}},
      {type:"interactiveVisual",attrs:{id:"visual",kind:"database",version:1,source:JSON.stringify({databaseId:table.id})}},
    ]};
    const article=await client.page.create({data:{...base,title:"Main",content:json(content),updatedAt:new Date(1)}});
    const read=await turn({activePageId:article.id});
    const initial=await read.tool("read_page",{pageId:article.id,mode:"article"});
    expect(initial.blocks[0].text).toBe("See the date");
    expect(initial.linkedPages).toHaveLength(7);
    expect(initial.linkedPages[0]).toMatchObject({id:linked.id,fromBlockId:"phrase",targetBlockId:"ref-77",label:"See the date"});
    const one=await read.tool("get_page_links",{pageId:article.id,limit:4});
    const two=await read.tool("get_page_links",one.continueWith);
    expect([...one.pages,...two.pages].map(v=>v.via)).toEqual(["link","mention","block","embed","database","synced","chart"]);
    expect(JSON.stringify(initial.linkedPages)).not.toContain(foreignId);
    expect(JSON.stringify(initial.linkedPages)).not.toContain(archived.id);
    const limited=await turn({activePageId:article.id,sources:{workspace:false,files:false,followPage:true}});
    expect((await limited.tool("get_page_links",{pageId:article.id})).total).toBe(0);
    expect((await limited.tool("read_page",{pageId:article.id,mode:"article"})).linkedPages).toBeUndefined();
    await limited.denied("get_page_links",{pageId:linked.id});
    await limited.denied("get_backlinks",{pageId:article.id});
    await read.denied("get_page_links",{pageId:foreignId});
    await read.denied("get_backlinks",{pageId:foreignId});
    await client.$executeRaw`
      INSERT INTO "Page" ("id","workspaceId","createdById","title","updatedAt","content")
      SELECT 'recent-note-'||n,${workspaceId},${userId},'Recent note '||n,current_timestamp,
        '{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb
      FROM generate_series(1,1004) AS n
    `;
    const back=await read.tool("get_backlinks",{pageId:table.id});
    expect(back.pages.map((item:{id:string})=>item.id)).toEqual([article.id]);
    expect((await read.tool("get_backlinks",{pageId:linked.id})).total).toBe(1);
    const last=await read.tool("search_pages",{query:"Recent note",sort:"last_edited",cursor:"1000"});
    expect(last.pages).toHaveLength(4);
  },25000);
});

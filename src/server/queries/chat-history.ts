import { prisma } from "@/lib/db";
import { localMode } from "@/lib/local-mode";
import type { Prisma } from "@prisma/client";

export type HistoryViewer = { workspaceId: string; userId: string };
export const threadScope = ({ workspaceId, userId }: HistoryViewer) => ({
  workspaceId,
  ...(localMode() ? { createdById: userId } : {}),
});

const order = [{ createdAt: "asc" }, { id: "asc" }] as const;
function selectThread(userId: string, before?: string) {
  return {
    id: true,
    title: true,
    pageId: true,
    agentId:true,
    markers:{where:{userId},select:{unread:true,archivedAt:true},take:1},
    updatedAt: true,
    page: { select: { id: true, title: true, icon: true } },
    pins: { where: { userId }, select: { createdAt: true }, take: 1 },
    _count: { select: { messages: true } },
    messages: {
      orderBy: [...order],
      take: -50,
      ...(before ? { cursor: { id: before }, skip: 1 } : {}),
      select: {
        id: true,
        body: true,
        role: true,
        meta: true,
        createdAt: true,
        feedback: { where: { userId }, select: { helpful: true }, take: 1 },
        user: { select: { name: true, email: true } },
      },
    },
  } satisfies Prisma.ChatThreadSelect;
}
type HistoryRow = Prisma.ChatThreadGetPayload<{
  select: ReturnType<typeof selectThread>;
}>;
function savedId(meta: Prisma.JsonValue) {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return;
  return typeof meta.savedPageId === "string" ? meta.savedPageId : undefined;
}

/** A page can be renamed or trashed independently of the conversation.
 * Look up all references together, only for windows containing a saved note. */
async function savedNotes(viewer: HistoryViewer, threads: HistoryRow[]) {
  const ids = new Set<string>();
  for (const thread of threads) for (const message of thread.messages) {
    const id = savedId(message.meta);
    if (id) ids.add(id);
  }
  if (!ids.size) return new Map<string, string>();
  const pages = await prisma.page.findMany({
    where: { workspaceId: viewer.workspaceId, deletedAt: null, id: { in: [...ids] } },
    select: { id: true, title: true },
  });
  return new Map(pages.map(page => [page.id, page.title]));
}

function currentMeta(meta: Prisma.JsonValue, notes: Map<string, string>): Prisma.JsonValue {
  if (!meta || typeof meta !== "object" || Array.isArray(meta) || !("savedPageId" in meta)) return meta;
  const current = { ...meta };
  const id = savedId(meta);
  if (id && notes.has(id)) current.savedPageTitle = notes.get(id);
  else {
    delete current.savedPageId;
    delete current.savedPageTitle;
  }
  return current;
}

function present({ pins, markers, _count, messages, ...thread }: HistoryRow, notes: Map<string, string>) {
  return {
    ...thread,
    unread:markers?.[0]?.unread===true,archivedAt:markers?.[0]?.archivedAt??null,
    pinnedAt: pins?.[0]?.createdAt ?? null,
    messageCount: _count?.messages ?? messages.length,
    messages: messages.map(({ feedback, ...message }) => ({
      ...message,
      meta: currentMeta(message.meta, notes),
      helpful: feedback?.[0]?.helpful ?? null,
    })),
  };
}

/** Load recent conversations and the viewer's own pins independently. Pinning
 * an old conversation cannot evict the active conversation from the panel. */
export async function recentHistory(viewer: HistoryViewer, take: number) {
  const where = threadScope(viewer);
  const common = {
    select: selectThread(viewer.userId),
    orderBy: [{ updatedAt: "desc" as const }, { id: "desc" as const }],
  };
  const [recent, pinned] = await Promise.all([
    prisma.chatThread.findMany({ ...common, where, take }),
    viewer.userId
      ? prisma.chatThread.findMany({
          ...common,
          where: { ...where, pins: { some: { userId: viewer.userId } } },
          take: 30,
        })
      : [],
  ]);
  const rows = [...new Map([...pinned, ...recent].map(row => [row.id, row])).values()];
  const notes = await savedNotes(viewer, rows);
  return rows.map(row => present(row, notes))
    .sort((a, b) => (b.pinnedAt?.getTime() ?? 0) - (a.pinnedAt?.getTime() ?? 0));
}

/** The history chooser searches titles and message bodies on the server.
 * It never includes the bodies, feedback notes or private undo snapshots. */
export async function searchHistory(
  viewer: HistoryViewer,
  query: string,
  offset: number,
  scope:import("@/lib/chat-location").ChatScope="all",
) {
  const term = query.trim().replace(/[\\%_]/g, "\\$&");
  const contains = { contains: term, mode: "insensitive" as const };
  const matches = await prisma.chatThread.findMany({
    where: {
      ...threadScope(viewer),
      ...(scope==="archived"?{markers:{some:{userId:viewer.userId,archivedAt:{not:null}}}}:
         scope==="all"?{}:{
           markers:{none:{userId:viewer.userId,archivedAt:{not:null}}},
           ...(scope==="pinned"?{pins:{some:{userId:viewer.userId}}}:scope==="agents"?{agentId:{not:null}}:{})
         }),
      ...(term
        ? {
            OR: [
              { title: contains },
              { messages: { some: { body: contains } } },
            ],
          }
        : {}),
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    skip: offset,
    take: 41,
    select: {
      id: true,
      title: true,
      agentId: true,
      updatedAt: true,
      markers:{where:{userId:viewer.userId},select:{unread:true,archivedAt:true},take:1},
      pins: {
        where: { userId: viewer.userId },
        select: { createdAt: true },
        take: 1,
      },
    },
  });
  return {
    items: matches
      .slice(0, 40)
      .map(({ pins, markers, ...item }) => ({
        unread:markers?.[0]?.unread===true, archived:!!markers?.[0]?.archivedAt,
        ...item,
        pinnedAt: pins[0]?.createdAt ?? null,
      })),
    next: matches.length > 40 ? offset + 40 : null,
  };
}

export async function historyWindow(
  viewer: HistoryViewer,
  id: string,
  before?: string,
) {
  const where = { ...threadScope(viewer), id };
  if (
    before &&
    !(await prisma.chatMessage.findFirst({
      where: { id: before, thread: where },
      select: { id: true },
    }))
  )
    return null;
  const thread = await prisma.chatThread.findFirst({
    where,
    select: selectThread(viewer.userId, before),
  });
  return thread ? present(thread, await savedNotes(viewer, [thread])) : null;
}

export async function setPin(
  viewer: HistoryViewer,
  threadId: string,
  pinned: boolean,
) {
  const { userId } = viewer;
  const thread = await prisma.chatThread.findFirst({
    where: { id: threadId, ...threadScope(viewer) },
    select: { id: true },
  });
  if (!thread) return false;
  const key = { threadId, userId };
  if (pinned)
    await prisma.chatPin.upsert({
      where: { threadId_userId: key },
      create: key,
      update: {},
    });
  else await prisma.chatPin.deleteMany({ where: key });
  return true;
}
export async function setFeedback(
  viewer: HistoryViewer,
  messageId: string,
  helpful: boolean | null,
  note?: string,
) {
  const message = await prisma.chatMessage.findFirst({
    where: {
      id: messageId,
      thread: threadScope(viewer),
      role: "assistant",
      userId: null,
    },
    select: { id: true },
  });
  if (!message) return false;
  const key = { messageId, userId: viewer.userId };
  if (helpful === null) await prisma.chatFeedback.deleteMany({ where: key });
  else {
    const data = {
      helpful,
      note: !helpful && note?.trim() ? note.trim() : null,
    };
    await prisma.chatFeedback.upsert({
      where: { messageId_userId: key },
      create: { ...key, ...data },
      update: data,
    });
  }
  return true;
}

/** Navigation must stay independent of transcript length. No bodies, tool
 * receipts, private attachments or feedback are fetched with the shell. */
export async function chatIndex(viewer:HistoryViewer,archived=false,take=100,agentsOnly=false){
  const actor = {...threadScope(viewer),...(agentsOnly?{agentId:{not:null}}:{})};
  const marker={userId:viewer.userId,archivedAt:{not:null}};
  const where={...actor,markers:archived?{some:marker}:{none:marker}};
  const query={
    select:{
      id:true,title:true,pageId:true,updatedAt:true,agentId:true,
      pins:{where:{userId:viewer.userId},select:{createdAt:true},take:1},
      markers:{where:{userId:viewer.userId},select:{unread:true,archivedAt:true},take:1}
    },orderBy:[{updatedAt:"desc"},{id:"desc"}],take:take+1
  } satisfies Prisma.ChatThreadFindManyArgs;
  const [recent,pinned]=await Promise.all([
    prisma.chatThread.findMany({...query,where}),
    !archived&&viewer.userId?prisma.chatThread.findMany({
      ...query,where:{...where,pins:{some:{userId:viewer.userId}}},
    }):[],
  ]);
  return Array.from(new Map([...recent,...pinned].map(({pins,markers,id,title,pageId,agentId,updatedAt})=>[
    id,{id,title,pageId,updatedAt,agentId,pinnedAt:pins?.[0]?.createdAt??null,
      unread:markers?.[0]?.unread===true,archivedAt:markers?.[0]?.archivedAt??null,
      page:null,messages:[] as never[],summaryOnly:true as const}
  ] as const)).values()).sort((a,b)=>(b.pinnedAt?.getTime()??0)-(a.pinnedAt?.getTime()??0)
    ||(b.updatedAt?.getTime()??0)-(a.updatedAt?.getTime()??0));
}

export async function setChatMarker(viewer:HistoryViewer,threadId:string,kind:"unread"|"archived",value:boolean){
  const thread=await prisma.chatThread.findFirst({where:{...threadScope(viewer),id:threadId},select:{id:true}});
  if(!thread)return false;
  const key={threadId,userId:viewer.userId};
  const change=kind==="unread"?{unread:value}:{archivedAt:value?new Date():null};
  // A mark is private. Never reorder, rewrite or unpin the conversation.
  await prisma.chatMarker.upsert({where:{threadId_userId:key},create:{...key,...change},update:change});
  return true;
}

export async function historyInsights(viewer:HistoryViewer,starts:number[],kind:"all"|"agents"|"personal"){
 const messages=await prisma.chatMessage.findMany({
  where:{thread:{...threadScope(viewer),createdById:viewer.userId,
    ...(kind==="agents"?{agentId:{not:null}}:kind==="personal"?{agentId:null}:{})},
    OR:[{role:"user",userId:viewer.userId},{role:"assistant",userId:null}],
    createdAt:{gte:new Date(starts[0]),lt:new Date(starts[starts.length-1])}},
  orderBy:{createdAt:"asc"},select:{createdAt:true,threadId:true,role:true},
 });
 const days=starts.slice(0,-1).map(start=>({start,messages:0,replies:0,chats:0}));
 const distinct=days.map(()=>new Set<string>());
 const counts=new Map<string,{messages:number;replies:number}>();
 let i=0,sent=0;
 for(const row of messages){
   while(i<days.length-1&&+row.createdAt>=starts[i+1])i++;
   const key=row.role==="user"?"messages":"replies";
   if(key==="messages")sent++;
   days[i][key]++;
   distinct[i].add(row.threadId);
   days[i].chats=distinct[i].size;
   const prev=counts.get(row.threadId)??{messages:0,replies:0};
   prev[key]++;
   counts.set(row.threadId,prev);
 }
 const headers=counts.size?await prisma.chatThread.findMany({
   where:{...threadScope(viewer),createdById:viewer.userId,
     id:{in:[...counts.keys()].reverse().slice(0,1000)}},
   orderBy:{updatedAt:"desc"},select:{id:true,title:true,createdAt:true,updatedAt:true,agentId:true},
 }):[];
 return {days,sent,replies:messages.length-sent,total:counts.size,rows:headers.map(h=>({
    ...h,...counts.get(h.id)!,
 }))};
}

export async function historyExcerpt(viewer:HistoryViewer,id:string,query:string){
 const thread={...threadScope(viewer),id};
 const select={role:true,body:true};
 const term=query.trim().replace(/[\\%_]/g, "\\$&");
 const find=(match:boolean)=>prisma.chatMessage.findMany({where:{thread,
  ...(match?{body:{contains:term,mode:"insensitive"}}:{})},orderBy:[...order],take:6,select});
 const hits=term?await find(true):[];
 const rows=hits.length?hits:await find(false);
 return rows.map(({role,body})=>{
   const offset=Math.max(0,body.toLocaleLowerCase().indexOf(query.toLocaleLowerCase())-180);
   return {user:role==="user",text:(offset?"…":"")+body.slice(offset,offset+1600)+(body.length>offset+1600?"…":"")};
 });
}

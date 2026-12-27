"use client";

import { JarvisMark } from "@/components/brand/jarvis-mark";
import { SidebarGroup,ViewAll,useSectionDisplay } from "./sidebar/group-header";
import { useSidebar } from "./sidebar/sidebar-context";
import { ChatThreadRow } from "./chat-thread-row";
import {useRecentVisits} from "./workspace-pages";
import {desktopLabel} from "@/lib/desktop-locale";
import {openChatTab,findChats} from "@/lib/chat-location";
import {filteredChatsAction} from "@/server/actions/chat-history";
import {Tooltip} from "@/components/ui/tooltip";

import { useEffect, useState } from "react";
import { ChevronRight, MessageSquarePlus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { safeAction } from "@/lib/actions-client";

import { t } from "@/lib/i18n";

/**
 * Event that opens a conversation in the docked panel. `{ threadId }` targets an
 * existing one; omitting it opens a fresh conversation.
 */
import { OPEN_CHAT_EVENT } from "@/components/topbar/chat-bridge";
export { OPEN_CHAT_EVENT };

export type ChatThreadSummary = {
  summaryOnly?: boolean;
  updatedAt?: Date|string;
  unread?: boolean;
  archivedAt?: Date|string|null;
  agentId?: string|null;
  pinnedAt?: string|Date|null;
  id: string;
  title: string;
  pageId: string | null;
  page: { id: string; title: string; icon: string | null } | null;
  messages: { id: string; body: string; role?: string; createdAt: string | Date }[];
};

/* -------------------------------------------------------------------------- *
 * Pure mappings
 * -------------------------------------------------------------------------- */

/** The hover actions a thread row exposes. */
export type ThreadRowActionId = "rename" | "delete";

export type ThreadRowAction = {
  id: ThreadRowActionId;
  /** Destructive actions are confirmed and painted with `--danger`. */
  danger: boolean;
};

/** Rename is safe inline; delete always goes through a danger confirm. */
export const THREAD_ROW_ACTIONS: readonly ThreadRowAction[] = [
  { id: "rename", danger: false },
  { id: "delete", danger: true },
] as const;

export function threadRowAction(id: ThreadRowActionId): ThreadRowAction {
  return THREAD_ROW_ACTIONS.find((action) => action.id === id) ?? THREAD_ROW_ACTIONS[0];
}

/** Localised label for a row action. */
export function threadRowActionLabel(id: ThreadRowActionId, locale: string): string {
  return id === "rename" ? t(locale, "rename") : t(locale, "delete");
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/**
 * Compact relative time for a thread row ("now", "5m", "3h", "2d", "6w", then a
 * date). Pure — the caller passes `now` so the node tests are deterministic.
 */
export function relativeTime(value: string | Date | null | undefined, now: Date = new Date()): string {
  if (value === null || value === undefined || value === "") return "";
  const date = value instanceof Date ? value : new Date(value);
  const ms = date.getTime();
  if (!Number.isFinite(ms)) return "";
  const diff = now.getTime() - ms;
  if (diff < MINUTE) return "now";
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h`;
  if (diff < WEEK) return `${Math.floor(diff / DAY)}d`;
  if (diff < 5 * WEEK) return `${Math.floor(diff / WEEK)}w`;
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** The timestamp a row dates itself by: the newest message, if there is one. */
export function threadLastAt(thread: ChatThreadSummary): string | Date | null {
  const last = thread.messages[thread.messages.length - 1];
  return last?.createdAt ?? thread.updatedAt ?? null;
}

/* -------------------------------------------------------------------------- *
 * Loading / empty
 * -------------------------------------------------------------------------- */

/** A skeleton matching the thread-row layout, so nothing shifts on load. */
export function ChatThreadSkeleton({ rows = 5 }: { rows?: number }) {
  const count = Math.max(1, Math.min(10, Math.trunc(rows) || 5));
  return (
    <ul
      data-testid="chat-thread-skeleton"
      aria-hidden
      className="min-h-0 flex-1 space-y-1 overflow-hidden"
    >
      {Array.from({ length: count }).map((_, index) => (
        <li key={index} className="flex items-center gap-2 px-2 py-1.5">
          <Skeleton variant="circle" width={20} height={20} />
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton variant="block" className="h-3" width="70%" />
            <Skeleton variant="block" className="h-2.5" width="38%" />
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * The empty state for the thread list: icon + title + hint + primary action.
 *
 * `onNew` is optional: a viewer who may not start a discussion (a guest — the
 * server refuses the action) gets the same empty state without the door.
 */
export function ChatThreadsEmpty({ locale, onNew }: { locale: string; onNew?: () => void }) {
  return (
    <div data-testid="chat-threads-empty" className="min-h-0 flex-1">
      <EmptyState
        variant="compact"
        icon={<JarvisMark small className="size-5" />}
        title={t(locale, "chatEmptyThreads")}
        description={t(locale, "askAboutNotes")}
        primaryAction={
          onNew ? (
            <Button
              size="sm"
              variant="secondary"
              leftIcon={<MessageSquarePlus className="h-4 w-4" />}
              onClick={onNew}
            >
              {t(locale, "newDiscussion")}
            </Button>
          ) : undefined
        }
      />
    </div>
  );
}

/** A left click opens the chat as a page. Option-click keeps the current
 * document in place, and Command-click opens a separate workspace tab. */
export function SidebarChat({workspaceId,threads,locale,role,loading=false,pinned=false,separatePins=false}:{
 workspaceId?:string;threads:ChatThreadSummary[];locale:string;role?:string;loading?:boolean;
 pinned?:boolean;separatePins?:boolean
}){
 const sidebar=useSidebar();
 const make=()=>openChatTab(undefined,true);
 if(role==="GUEST"||!sidebar||!workspaceId){
   return <ChatThreadsEmpty locale={locale} onNew={role==="GUEST"?undefined:make}/>;
 }
 return <HistorySection {...{threads,workspaceId,locale,loading,pinned,separatePins}} slug={sidebar.workspace.slug}/>;
}

type SectionProps={workspaceId:string;threads:ChatThreadSummary[];locale:string;slug:string;
  loading:boolean;pinned:boolean;separatePins:boolean};
function HistorySection({workspaceId,threads,locale,slug,loading,pinned,separatePins}:SectionProps){
 const t=(key:string)=>desktopLabel(locale,key);
 const {contentPath,viewId}=useRecentVisits();
 const options=useSectionDisplay(pinned?"pinnedChats":"chats");
 const archived=options.chatFilter==="archived";
 const scope=options.chatFilter;
 const filter=scope==="archived"||scope==="agents"?scope:undefined;
 const [result,setResult]=useState<{scope:typeof filter;items:ChatThreadSummary[]}>();
 const filtered=result?.scope===filter?result?.items:undefined;
 const [failed,error]=useState("");
 const [reload,retry]=useState(0);
 useEffect(()=>{
  if(!filter)return;
  let current=true;
  error("");
  void safeAction(()=>filteredChatsAction(workspaceId,filter),{locale,retries:0}).then(r=>{
   if(!current)return;
   if(!r.ok)error(r.error);
   else if("error" in r.value)error(r.value.error);
   else setResult({scope:filter,items:r.value.items});
  });
  return ()=>{current=false};
 },[filter,locale,threads,workspaceId,reload]);
 const list=filter?filtered??[]:threads;
 const pins=(!archived?list:[]).filter(row=>row.pinnedAt);
 const rest=archived?list:list.filter(row=>!row.pinnedAt);
 const fresh=()=>openChatTab(undefined,true);
 const search=<Tooltip label={t("Search chats")}><button type="button" className="side-row-option focus-ring"
   aria-label={t("Search chats")} onClick={()=>findChats(scope)}><Search/></button></Tooltip>;
 const render=(rows:ChatThreadSummary[],limit:number,pinsOnly=false)=><>
   {rows.slice(0,limit).map(thread=><ChatThreadRow key={thread.id} {...{thread,locale,workspaceId,slug}}
     active={contentPath==="/w/"+slug+"/ai"&&viewId==="chat-"+thread.id}/>)}
   {rows.length>limit&&<ViewAll onClick={()=>findChats(pinsOnly?"pinned":scope)}/>}
 </>;
 const pinList=<SidebarGroup id="pinnedChats" title={t("Pinned")}>{render(pins,pinned?options.limit:10,true)}</SidebarGroup>;
 if(pinned)return pinList;
 return <>
   {!separatePins&&pins.length>0&&<div className="automatic-pins">
    <AutoPins title={t("Pinned")}>{render(pins,options.limit,true)}</AutoPins></div>}
   <SidebarGroup id="chats" title={t(archived?"Archived chats":options.chatFilter==="agents"?"Agent chats":"Chats")}
     before={search} add={fresh} action={t("New chat")}>
     {loading||filter&&!filtered&&!failed?<ChatThreadSkeleton/>:
       failed&&filter?<button className="sidebar-action focus-ring" onClick={()=>retry(n=>n+1)}>{t("Try again")}</button>:
       !rest.length?<p className="side-no-chats">{t(archived?"No archived chats":"No chats yet")}</p>:render(rest,options.limit)}
   </SidebarGroup>

 </>;
}

function AutoPins({title,children}:{title:string;children:React.ReactNode}){
 const [open,toggle]=useState(true);
 return <section className="side-list-group" aria-label={title}>
   <div className="side-section-head"><button type="button" data-sidebar-section className="focus-ring"
     aria-expanded={open} onClick={()=>toggle(!open)}>{title}<ChevronRight/></button></div>
   <div className="sidebar-favorites" data-expanded={open} inert={!open}>
    <div className="min-h-0 overflow-hidden">{children}</div>
   </div>
 </section>;
}

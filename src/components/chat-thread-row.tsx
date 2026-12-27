"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Archive, ArchiveRestore, ArrowUpRight, Link2, Mail, MailOpen, MessageCircle,
  MoreHorizontal, Pencil, Pin, PinOff, Trash2, PanelRight,
} from "lucide-react";
import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { desktopLabel } from "@/lib/desktop-locale";
import { safeAction } from "@/lib/actions-client";
import { chatLink, openChatTab } from "@/lib/chat-location";
import { deleteChatThreadAction, renameChatThreadAction } from "@/server/actions/chat";
import { markChatAction, pinChatAction } from "@/server/actions/chat-history";
import { useCustomAgents } from "./custom-agents-context";
import { OPEN_CHAT_EVENT } from "./topbar/chat-bridge";
import { Tooltip } from "./ui/tooltip";
import { Input } from "./ui/input";
import { ConfirmDialog } from "./ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger, DropdownMenuItem, DropdownMenuSeparator } from "./ui/dropdown-menu";

export type ChatLink = {
  id: string;
  title: string;
  agentId?: string | null;
  pinnedAt?: Date | string | null;
  archivedAt?: Date | string | null;
  archived?: boolean;
  unread?: boolean;
  updatedAt?: Date | string;
};

export function pinLabel(locale: string, pinned: boolean) {
  return locale.startsWith("zh")
    ? pinned
      ? "取消置顶"
      : "置顶"
    : pinned
      ? "Unpin"
      : "Pin";
}

export function useChatPin(workspaceId: string | undefined, locale: string) {
  const [pending, run] = useTransition();
  return {
    pending,
    toggle: (thread: ChatLink) => {
      if (pending || !workspaceId) return;
      run(async () => {
        const result = await safeAction(
          () => pinChatAction(workspaceId, thread.id, !thread.pinnedAt),
          { locale, retries: 0 },
        );
        if (!result.ok) toast.error(result.error);
        else if ("error" in result.value) toast.error(result.value.error);
      });
    },
  };
}


type Picker = {
  id: string;
  stamp: string;
  selected: boolean;
  point: () => void;
  select: () => void;
  close: () => void;
  disabled?: boolean;
};

/** A single set of thread actions for both the sidebar and docked history. */
export function ChatThreadRow({thread,locale,workspaceId,slug,active,picker}:{
  thread: ChatLink; locale: string; workspaceId: string; slug: string;
  active: boolean; picker?: Picker;
}){
 const label=(s:string)=>desktopLabel(locale,s);
 const {agents}=useCustomAgents();
 const assigned=thread.agentId?agents.find(a=>a.id===thread.agentId):undefined;
 const [pending,start]=useTransition();
 const [menu,setMenu]=useState(false);
 const [confirm,setConfirm]=useState(false);
 const [rename,setName]=useState<string|null>(null);
 const pin=useChatPin(workspaceId,locale);
 const router=useRouter();
 const title=thread.title||label("New chat");
 const trigger=label("Delete, rename, and more");
 const stamp=thread.updatedAt;
 const updated=stamp?new Date(stamp):null;
 const pinned=!!thread.pinnedAt;
 const status=pinLabel(locale,pinned);
 const more=trigger+" · "+title;
 const archived=!!thread.archivedAt||!!thread.archived;
 const sidebar=()=>window.dispatchEvent(new CustomEvent(OPEN_CHAT_EVENT,{detail:{threadId:thread.id}}));
 function execute(task:()=>Promise<{error:string}|{ok:boolean}>,finish?:()=>void){
   if(pending)return;
   start(async()=>{
     const result=await safeAction(task,{locale,retries:0});
     if(!result.ok)toast.error(result.error);
     else if("error" in result.value)toast.error(result.value.error);
     else finish?.();
   });
 }
 function marker(kind:"unread"|"archived",value:boolean){
   execute(()=>markChatAction(workspaceId,thread.id,kind,value),()=>{
    if(kind==="archived")toast.success(label(value?"Chat archived":"Chat restored"),{action:{
     label:label("Undo"),onClick:()=>execute(()=>markChatAction(workspaceId,thread.id,kind,!value))
    }});
   });
 }
 function save(){
   const value=rename?.trim();
   setName(null);
   if(value&&value!==thread.title)execute(()=>renameChatThreadAction(thread.id,value));
 }
 async function copy(){
   try{await navigator.clipboard.writeText(chatLink(slug,thread.id));toast.success(label("Link copied"))}
   catch{toast.error(label("Could not copy link"))}
 }
 const date=updated&&Number.isFinite(+updated)?updated.toLocaleDateString(locale,{month:"short",day:"numeric"}):"";
 return <div className={picker?"agent-history-entry":"side-chat"} data-active={active||undefined} data-open={menu||undefined}
   onContextMenu={e=>{
     if(picker?.disabled||rename!==null||!(e.target instanceof Element)||!e.currentTarget.contains(e.target))return;
     e.preventDefault();e.stopPropagation();setMenu(true);
   }}>
   {rename!==null?<Input value={rename} aria-label={label("Rename")} maxLength={120} autoFocus
      onChange={e=>setName(e.target.value)} onFocus={e=>e.target.select()} onBlur={save}
      onKeyDown={e=>{
       if(e.nativeEvent.isComposing)return;
       if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur()}
       if(e.key==="Escape"){e.preventDefault();e.stopPropagation();setName(null)}
      }}/>:
   <>
    <button className={picker?"agent-history-option focus-ring":"sidebar-action focus-ring"}
     role={picker?"option":undefined} id={picker?.id} aria-selected={picker?.selected} tabIndex={picker?-1:undefined}
     onMouseMove={picker?.point} onMouseDown={e=>{if(picker)e.preventDefault()}} type="button" title={assigned?assigned.name+" · "+title:title} aria-current={active?"page":undefined}
     disabled={pending || picker?.disabled} onClick={e=>{
        if (picker) {
          if(e.ctrlKey||e.metaKey||e.shiftKey){picker.close();openChatTab(thread.id,true)}
          else picker.select();
        } else if(e.altKey)sidebar();
        else openChatTab(thread.id,e.ctrlKey||e.metaKey);
      }}
     onAuxClick={e=>{if(e.button===1)openChatTab(thread.id,true)}}>
      {assigned?<span className="side-thread-agent" aria-label={assigned.name}>{assigned.icon}</span>:<MessageCircle/>}<span className="truncate">{title}</span>
      {thread.unread ? <i className="side-unread" aria-label={label("Unread")}/> :
       picker && <span className="agent-history-date">{picker.stamp}</span>}
    </button>
    <div className="side-row-actions">
     <DropdownMenu open={menu} onOpenChange={setMenu}>
       <Tooltip label={trigger}><DropdownMenuTrigger asChild>
        <button type="button" className="side-row-option focus-ring" aria-label={more} disabled={pending||picker?.disabled} tabIndex={picker?-1:undefined}>
         <MoreHorizontal/>
        </button>
       </DropdownMenuTrigger></Tooltip>
       <DropdownMenuContent aria-label={more} align="end" alignOffset={picker?0:-25} sideOffset={3} className="side-options side-chat-options">
         <DropdownMenuItem onSelect={()=>void copy()}><Link2/>{label("Copy link")}</DropdownMenuItem>
         {picker&&<DropdownMenuItem disabled={pin.pending} onSelect={()=>pin.toggle(thread)}>
           {pinned?<PinOff/>:<Pin/>}{status}
         </DropdownMenuItem>}
         <DropdownMenuItem onSelect={()=>marker("unread",!thread.unread)}>
           {thread.unread?<MailOpen/>:<Mail/>}{label(thread.unread?"Mark as read":"Mark as unread")}
         </DropdownMenuItem>
         <DropdownMenuItem onSelect={()=>requestAnimationFrame(()=>setName(thread.title))}>
           <Pencil/>{t(locale,"rename")}
         </DropdownMenuItem>
         <DropdownMenuItem onSelect={()=>marker("archived",!archived)}>
           {archived?<ArchiveRestore/>:<Archive/>}{label(archived?"Unarchive":"Archive")}
         </DropdownMenuItem>
         <DropdownMenuItem onSelect={()=>setConfirm(true)}><Trash2/>{t(locale,"delete")}</DropdownMenuItem>
         <DropdownMenuSeparator/>
         {!picker&&<DropdownMenuItem onSelect={sidebar}><PanelRight/>{label("Open in sidebar")}</DropdownMenuItem>}
         <DropdownMenuItem onSelect={()=>{picker?.close();openChatTab(thread.id,true)}}><ArrowUpRight/>{label("Open in new tab")}</DropdownMenuItem>
         {date&&<><DropdownMenuSeparator/><div className="side-chat-updated">{label("Last updated")} {date}</div></>}
       </DropdownMenuContent>
     </DropdownMenu>
     {!picker&&<Tooltip label={status}><button type="button" className="side-row-option focus-ring"
        aria-label={status+" · "+title} onClick={()=>pin.toggle(thread)} disabled={pending||pin.pending}>
       {pinned?<PinOff/>:<Pin/>}
     </button></Tooltip>}
    </div>
   </>}
   {confirm&&<ConfirmDialog open={confirm} onOpenChange={setConfirm} tone="danger" pending={pending}
    title={label("Delete this chat?")} description={title+" · "+label("The conversation and its messages will be permanently deleted.")}
    confirmLabel={t(locale,"delete")} cancelLabel={t(locale,"cancel")} onConfirm={()=>execute(()=>deleteChatThreadAction(thread.id),()=>{
      setConfirm(false);
      window.dispatchEvent(new CustomEvent("latent:chat-deleted",{detail:thread.id}));router.refresh()
    })}/>}
 </div>;
}

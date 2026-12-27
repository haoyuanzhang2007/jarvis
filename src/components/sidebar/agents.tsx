"use client";

import {useState} from "react";
import Link from "next/link";
import {Copy,Ellipsis,MessageCirclePlus,Palmtree,Settings2} from "lucide-react";
import {openAgentTab} from "@/lib/chat-location";
import {desktopLabel} from "@/lib/desktop-locale";
import {useCustomAgents} from "../custom-agents-context";
import {useRecentVisits} from "../workspace-pages";
import {useSidebarEditor} from "./sidebar-context";
import {SidebarGroup,useSectionDisplay,ViewAll} from "./group-header";
import {DropdownMenu,DropdownMenuTrigger,DropdownMenuContent,DropdownMenuItem} from "../ui/dropdown-menu";

export function SidebarAgents(){
 const {agents,edit}=useCustomAgents();
 const {workspace,locale}=useSidebarEditor();
 const t=(key:string)=>desktopLabel(locale,key);
 const {contentPath,viewId}=useRecentVisits();
 const {limit}=useSectionDisplay("agents");
 const [all,showAll]=useState(false);
 if(workspace.role!=="OWNER")return null;
 const label=t("New agent");
 const open=()=>edit?.();
 return <SidebarGroup id="agents" title={t("Agents")} add={edit?open:undefined} action={label}>
   {agents.slice(0,all?agents.length:limit).map(agent=><div className="side-chat side-agent" key={agent.id}>
     <button className="sidebar-action focus-ring" type="button" title={agent.description||agent.name}
      aria-current={contentPath==="/w/"+workspace.slug+"/ai"&&viewId==="agent-"+agent.id?"page":undefined}
      onClick={e=>openAgentTab(agent.id,e.metaKey||e.ctrlKey)}>
       <span aria-hidden>{agent.icon}</span><span className="truncate">{agent.name}</span>
     </button>
     <div className="side-row-actions">
       <DropdownMenu>
         <DropdownMenuTrigger asChild><button className="side-row-option focus-ring" aria-label={t("More actions")+" · "+agent.name}><Ellipsis/></button></DropdownMenuTrigger>
         <DropdownMenuContent className="side-options" align="end">
           <DropdownMenuItem onSelect={()=>openAgentTab(agent.id,true)}><MessageCirclePlus/>{t("New chat")}</DropdownMenuItem>
           <DropdownMenuItem onSelect={()=>requestAnimationFrame(()=>edit?.(agent.id))}><Settings2/>{t("Agent settings")}</DropdownMenuItem>
           <DropdownMenuItem onSelect={()=>requestAnimationFrame(()=>edit?.(agent.id,true))}><Copy/>{t("Duplicate")}</DropdownMenuItem>
         </DropdownMenuContent>
       </DropdownMenu>
     </div>
   </div>)}
   {agents.length>limit&&<ViewAll onClick={()=>showAll(!all)} label={all?t("Show less"):t("View all")}/>}
   {edit?<button type="button" className="sidebar-action new-agent focus-ring" onClick={open}>
      <span aria-hidden><Palmtree/><b>+</b></span>{label}
   </button>:<Link className="sidebar-action focus-ring" href={"/w/"+workspace.slug+"/settings?section=ai"}><Settings2/>{t("Connect Codex")}</Link>}
 </SidebarGroup>
}

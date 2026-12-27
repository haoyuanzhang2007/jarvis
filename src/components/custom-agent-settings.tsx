"use client";

import {useEffect,useRef,useState,useTransition} from "react";
import dynamic from "next/dynamic";
import {useParams} from "next/navigation";
import {Switch} from "./ui/switch";
import {Title} from "@radix-ui/react-dialog";
import {Brain,BookOpen,Check,Clock3,Ellipsis,FileText,Files,MessageCircle,Plus,Search,Settings2,Sparkles,Trash2,X,Zap} from "lucide-react";
import {toast} from "sonner";
import {desktopLabel} from "@/lib/desktop-locale";
import {AGENT_ICONS,blankAgent,MAX_AGENT_INSTRUCTIONS,MAX_AGENT_PAGES,MAX_AGENT_SKILLS,startupAgents,type AgentEdit} from "@/lib/custom-agent";
import {AgentTriggers} from "./agent-triggers";
import {copyTriggers,MAX_TRIGGERS,newTrigger,triggerKinds,triggerNames,TRIGGER_CHANGED,TRIGGER_WAKE,validTrigger} from "@/lib/agent-trigger";
import {agentChoice} from "@/lib/custom-agent";
import {encodeChoice} from "@/lib/codex-routing";
import type {AgentSkill} from "@/lib/agent-skills";
import {openAgentTab,openChatTab} from "@/lib/chat-location";
import {safeAction} from "@/lib/actions-client";
import {deleteCustomAgentAction,readCustomAgentAction,saveCustomAgentAction,agentChatsAction} from "@/server/actions/custom-agents";
import {CodexChoice,useCodexStatus} from "./codex-choice";
import {Dialog,DialogContent} from "./ui/dialog";
import {Popover,PopoverContent,PopoverTrigger} from "./ui/popover";
import {DropdownMenu,DropdownMenuTrigger,DropdownMenuContent,DropdownMenuItem} from "./ui/dropdown-menu";
import {ConfirmDialog} from "./ui/confirm-dialog";
import {PageGlyph} from "./page-glyph";
import {useWorkspacePages} from "./workspace-pages";

const MemoryDialog=dynamic(()=>import("./agent-memory-settings").then(m=>m.MemoryDialog));

type Props={workspaceId:string;locale:string;skills:AgentSkill[];id?:string;duplicate?:boolean;schedule?:string;preset?:number;close:()=>void};
function SourceList({locale,skills,selected,onChange}:{
 locale:string;skills?:AgentSkill[];selected:string[];onChange:(next:string[])=>void
}){
 const pages=useWorkspacePages();
 const t=(key:string)=>desktopLabel(locale,key);
 const ref=useRef<HTMLInputElement>(null);
 const [term,search]=useState("");
 const [open,set]=useState(false);
 const max=skills?MAX_AGENT_SKILLS:MAX_AGENT_PAGES;
 const title=t(skills?"Skills":"Reference pages");
 const add=t(skills?"Add skills":"Add pages");
 const needle=term.toLocaleLowerCase().trim();
 const items=skills?skills.filter(s=>s.enabled).map(s=>({id:s.pageId,title:s.title,icon:s.icon,type:"PAGE" as const})):[...pages.values()];
 const rows=items.filter(p=>!needle||(p.title||t("Untitled")).toLocaleLowerCase().includes(needle)).slice(0,80);
 const toggle=(id:string)=>{
  if(selected.includes(id))onChange(selected.filter(key=>key!==id));
  else if(selected.length<max)onChange([...selected,id]);
 };
 const glyph=(item:typeof items[number])=>skills&&!item.icon?<Zap/>:<PageGlyph icon={item.icon} type={item.type}/>;
 return <div className="agent-pref-group">
   <div className="agent-pref-label">
    <span>{skills?<Zap/>:<BookOpen/>}{title}</span>
    <Popover open={open} onOpenChange={v=>{set(v);search("")}}>
     <PopoverTrigger asChild><button className="agent-pref-add focus-ring"><Plus/>{add}</button></PopoverTrigger>
     <PopoverContent className="side-picker agent-pref-picker" align="end" aria-label={add}
       onOpenAutoFocus={e=>{e.preventDefault();ref.current?.focus()}}>
       <div className="agent-pref-search"><Search/><input ref={ref} value={term} onChange={e=>search(e.target.value)} aria-label={t("Search")} placeholder={t("Search by name…")}
         onKeyDown={e=>{if(e.nativeEvent.isComposing)return;
           if(e.key==="Enter"&&rows[0]){e.preventDefault();toggle(rows[0].id);search("")}
         }}/></div>
       <div className="side-picker-list scrollbar-thin">{rows.map(item=>{
         const included=selected.includes(item.id);
         return <button type="button" key={item.id} aria-pressed={included} data-active={included||undefined}
            disabled={!included&&selected.length>=max} onClick={()=>toggle(item.id)}>
          {glyph(item)}<span className="truncate">{item.title||t("Untitled")}</span>{included&&<Check className="ms-auto"/>}
         </button>
       })}{!rows.length&&<p>{t(skills&&!items.length?"No enabled skills":"No results")}</p>}</div>
     </PopoverContent>
    </Popover>
   </div>
   <p>{t(skills?"Prefer these skills when relevant.":"Use these pages as starting points. Workspace access stays available.")}</p>
   {selected.length>0&&<div className="agent-pref-tags">{selected.map(id=>{
    const row=items.find(r=>r.id===id);
    const name=row?.title||t(row?"Untitled":"Unavailable");
    return <button key={id} className="focus-ring" aria-label={t("Remove")+" · "+name} onClick={()=>toggle(id)}>
      {row&&glyph(row)}<span className="truncate">{name}</span><X/>
    </button>
   })}</div>}
 </div>;
}
function Activity({workspaceId,id,locale,close}:Required<Pick<Props,"workspaceId"|"id"|"locale">> & {close:(threadId:string)=>void}){
 const [items,set]=useState<Awaited<ReturnType<typeof agentChatsAction>>>();
 const t=(key:string)=>desktopLabel(locale,key);
 useEffect(()=>{
  let live=true;
  let seq=0;
  const reload=()=>{
    const n=++seq;
    void safeAction(()=>agentChatsAction(workspaceId,id),{locale,retries:0}).then(r=>{if(live&&n===seq)set(r.ok?r.value:{error:r.error})});
  };
  reload();
  window.addEventListener(TRIGGER_CHANGED,reload);
  const timer=setInterval(reload,12000);
  return ()=>{live=false;clearInterval(timer);window.removeEventListener(TRIGGER_CHANGED,reload)};
 },[id,locale,workspaceId]);
 const stop=async(executionId:string)=>{
   try{
     const {taskRequest}=await import("./agent-work");
     const res=await taskRequest(workspaceId,"stop",executionId);
     if(!res.ok)throw Error();
     window.dispatchEvent(new Event(TRIGGER_CHANGED));
   }catch{toast.error(t("Could not stop this task."))}
 };
 const states:Record<string,string>={running:"Running",stopping:"Stopping…",waiting:"Queued",completed:"Completed",failed:"Failed",cancelled:"Stopped",skipped:"Skipped"};
 return <div className="agent-pref-activity">
   {!items?<p>{t("Loading…")}</p>:"error" in items?<p role="alert">{t(items.error)}</p>:<>
    {items.runs.length>0&&<>
      <h2>{t("Trigger history")}</h2>
      {items.runs.map(row=>{
        const kind=triggerKinds.find(k=>k===row.kind);
        const name=kind?triggerNames[kind][locale.startsWith("zh")?1:0]:t("Triggers");
        const ongoing=["running","waiting","stopping"].includes(row.state);
        const title=row.title||name;
        return <div key={row.id} className="agent-run-row" data-state={row.state}>
          <button className="focus-ring" disabled={!row.threadId||ongoing} onClick={()=>row.threadId&&close(row.threadId)}>
            <Zap/><span className="truncate">{title}</span>
            <small title={row.failure?t(row.failure==="timeout"?"Time limit reached":row.failure==="interrupted"?"Open the chat to review any saved edits.":"The source or trigger changed.") : name}>
             {t(states[row.state]||row.state)}
            </small>
            <time>{new Date(row.createdAt).toLocaleString(locale,{month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"})}</time>
          </button>
          {ongoing&&<button className="focus-ring" disabled={row.state==="stopping"} onClick={()=>void stop(row.id)}>{t("Stop")}</button>}
        </div>
      })}
    </>}
    <h2>{t("Recent chats")}</h2>
    {items.chats.map(row=><button className="focus-ring" key={row.id} onClick={()=>close(row.id)}>
      <MessageCircle/><span className="truncate">{row.title||t("New chat")}</span>
      <time className="ms-auto">{new Date(row.updatedAt).toLocaleDateString(locale,{month:"short",day:"numeric"})}</time>
    </button>)}
    {!items.chats.length&&<p>{t("No chats yet")}</p>}
   </>}
 </div>;
}
export function CustomAgentSettings({workspaceId,locale,id,skills,duplicate,schedule,preset,close}:Props){
 const zh=locale.startsWith("zh");
 const t=(key:string)=>desktopLabel(locale,key);
 const [form,setForm]=useState<AgentEdit>(()=>{
  const example=!id&&preset!==undefined?startupAgents[preset]:undefined;
  const i=zh?1:0;
  if(example)return {...blankAgent(),icon:example.icon,name:example.name[i],
   description:example.description[i],instructions:example.instructions[i]};
  return schedule==="new"&&!id?{
   ...blankAgent(),icon:"🗓️",triggers:[newTrigger("schedule")],
   instructions:t("Follow the saved task. Check the source pages first and summarize what you did."),
 }:blankAgent();
 });
 const [loading,load]=useState(!!id);
 const [failure,error]=useState("");
 const [activity,show]=useState(false);
 const [memories,inspect]=useState(false);
 const params=useParams<{slug:string}>();
 const [confirm,ask]=useState(false);
 const [pending,start]=useTransition();
 const [icons,openIcons]=useState(false);
 const [dirty,changed]=useState(false);
 const [discard,setDiscard]=useState(false);
 const destination=useRef<string | null>(null);
 const [reload,retry]=useState(0);
 const title=useRef<HTMLInputElement>(null);
 const instructions=useRef<HTMLTextAreaElement>(null);
 const {status,loading:checking,refresh,error:statusError}=useCodexStatus(workspaceId,zh);
 useEffect(()=>{
  if(!id)return;
  let live=true;
  load(true);error("");
  void safeAction(()=>readCustomAgentAction(workspaceId,id),{locale,retries:0}).then(r=>{
   if(!live)return;
   load(false);
   if(!r.ok)error(r.error);
   else if("error" in r.value)error(r.value.error);
   else {
    const value=r.value.settings;
    if(schedule==="new"){
      const items=value.triggers??[];
      if(items.length>=MAX_TRIGGERS){error("This agent already has the maximum number of triggers.");return}
      setForm({...value,triggers:[...items,newTrigger("schedule")]});
      return;
    }
    setForm(duplicate?{...value,id:undefined,version:undefined,useMemories:false,triggers:copyTriggers(value.triggers),name:(value.name+desktopLabel(locale," (copy)")).slice(0,60)}:value);
   }
  });
  return ()=>{live=false};
 },[id,duplicate,schedule,workspaceId,locale,reload]);
 function patch(change:Partial<AgentEdit>){
   setForm(old=>({...old,...change}));changed(true);error("");
 }
 function leave(){
   const thread=destination.current;
   destination.current=null;
   close();
   if(thread)openChatTab(thread,true);
 }
 function dismiss(thread?:string){
   if(pending)return;
   destination.current=thread??null;
   if(dirty)setDiscard(true);else leave();
 }
 const valid=(!schedule||!!form.id||form.triggers?.some(t=>t.kind==="schedule"))&&form.name.trim()&&form.instructions.trim()&&!loading&&!pending&&(!form.triggers||form.triggers.every(validTrigger));
 function save(){
   if(!valid)return;
   start(async()=>{
     const result=await safeAction(()=>saveCustomAgentAction(workspaceId,form),{locale,retries:0});
     if(!result.ok)error(result.error);
     else if("error" in result.value)error(result.value.error);
     else {
       close();
       if(!form.id&&!schedule)openAgentTab(result.value.agent.id,true);
       window.dispatchEvent(new Event(TRIGGER_WAKE));
       toast.success(t(form.id?"Agent updated":"Agent created"));
     }
   });
 }
 function remove(){
   const {id,version}=form;if(!id||!version)return;
   start(async()=>{
     const result=await safeAction(()=>deleteCustomAgentAction(workspaceId,id,version),{locale,retries:0});
     ask(false);
     if(!result.ok)error(result.error);
     else if("error" in result.value)error(result.value.error);
     else {
      close();
      window.dispatchEvent(new CustomEvent("latent:agent-deleted",{detail:id}));
      toast.success(t("Agent deleted"));
     }
   });
 }
 const action=t(form.id?"Save":schedule?"Create routine":"Create agent");
 return <Dialog open onOpenChange={next=>{if(!next)dismiss()}}>
  <DialogContent className="agent-pref" data-schedule={!!schedule||undefined} onOpenAutoFocus={e=>{if(!id){e.preventDefault();title.current?.focus()}}}
    onKeyDown={e=>{if(e.nativeEvent.isComposing||e.defaultPrevented||confirm||discard||activity)return;
      if((e.metaKey||e.ctrlKey)&&e.key==="Enter"){e.preventDefault();save()}
    }}>
    <header>
      <Title><span>{form.icon}</span>{t(schedule==="new"?"New routine":form.id?"Agent settings":"New agent")}</Title>
      {form.id&&<nav>
        <button className="focus-ring" aria-pressed={!activity} onClick={()=>show(false)}><Settings2/>{t("Settings")}</button>
        <button className="focus-ring" aria-pressed={activity} onClick={()=>show(true)} disabled={pending}><Clock3/>{t("Activity")}</button>
      </nav>}
      <div className="ms-auto flex items-center gap-1">
        {form.id&&<DropdownMenu>
          <DropdownMenuTrigger asChild><button className="shell-icon focus-ring" aria-label={t("More actions")}><Ellipsis/></button></DropdownMenuTrigger>
          <DropdownMenuContent className="side-options" align="end">
           <DropdownMenuItem onSelect={()=>{patch({id:undefined,version:undefined,triggers:copyTriggers(form.triggers),name:(form.name+t(" (copy)")).slice(0,60)});show(false)}}>
            <Files/>{t("Duplicate")}
           </DropdownMenuItem>
           <DropdownMenuItem onSelect={()=>ask(true)}><Trash2/>{t("Delete agent")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>}
        <button className="shell-icon focus-ring" aria-label={t("Close")} onClick={()=>dismiss()}><X/></button>
      </div>
    </header>
    <div className="agent-pref-scroll scrollbar-thin">
      {loading?<p role="status">{t("Loading…")}</p>:id&&!form.id&&!dirty&&failure?<button className="focus-ring" onClick={()=>retry(n=>n+1)}>{t("Try again")}</button>:
       activity&&form.id?<Activity workspaceId={workspaceId} locale={locale} id={form.id} close={dismiss}/>:<>
        <div className="agent-pref-name">
         <Popover open={icons} onOpenChange={openIcons}>
          <PopoverTrigger asChild><button className="focus-ring" aria-label={t("Change icon")}>{form.icon}</button></PopoverTrigger>
          <PopoverContent className="agent-pref-icons" align="start">
           {AGENT_ICONS.map(icon=><button key={icon} className="focus-ring" aria-pressed={form.icon===icon} onClick={()=>{patch({icon});openIcons(false)}}>{icon}</button>)}
          </PopoverContent>
         </Popover>
         <input ref={title} maxLength={60} aria-label={t("Agent name")} placeholder={t("Agent name")} value={form.name} onChange={e=>patch({name:e.target.value})}/>
        </div>
        <input className="agent-pref-description" aria-label={t("Description")} placeholder={t("Add a description…")} maxLength={240}
         value={form.description} onChange={e=>patch({description:e.target.value})}/>
        {!form.id&&!form.instructions&&<div className="agent-pref-samples">
          {startupAgents.map(item=><button key={item.icon} className="focus-ring" onClick={()=>{
            const i=zh?1:0;
            patch({icon:item.icon,name:form.name||item.name[i],description:form.description||item.description[i],instructions:item.instructions[i]});
            requestAnimationFrame(()=>instructions.current?.focus());
          }}>{item.icon} {item.name[zh?1:0]}</button>)}
        </div>}
        <div className="agent-pref-group">
         <label htmlFor="agent-instructions" className="agent-pref-label"><span><FileText/>{t("Instructions")}</span></label>
         <textarea className="scrollbar-thin" id="agent-instructions" ref={instructions} value={form.instructions} maxLength={MAX_AGENT_INSTRUCTIONS}
          placeholder={t("Describe this agent’s job, how it should work, and the result you want.")}
          onChange={e=>patch({instructions:e.target.value})}/>
        </div>
        <div className="agent-pref-group">
          <div className="agent-pref-label">
            <span><Sparkles/>{t("Model")}</span>
            <CodexChoice zh={zh} value={agentChoice(form.model)} models={status?.models??[]} label={t("Agent model")}
             inherit={t("Workspace default")} onChange={model=>patch({model:model?encodeChoice(model):null})}/>
          </div>
          <p>{statusError?<button onClick={refresh} className="focus-ring">{t("Refresh models")}</button>:
           checking?t("Loading Codex models…"):t("Use local Codex. A choice in chat overrides this setting for one reply.")}</p>
        </div>
        <div className="agent-pref-group">
          <div className="agent-pref-label">
            <span><Brain/>{t("Use memories")}</span>
            <Switch size="sm" aria-label={t("Use memories")} checked={!!form.useMemories}
             disabled={pending} onCheckedChange={checked=>patch({useMemories:checked})}/>
          </div>
          <p>{zh?"单独保存这个智能体的偏好。受工作区的记忆设置控制。":"This agent’s preferences stay separate. Workspace memory settings apply."}
            {form.id&&<> <button type="button" className="focus-ring" onClick={()=>inspect(true)}>{t("Saved memories")}</button></>}
          </p>
          {memories&&form.id&&<MemoryDialog locale={locale} workspaceId={workspaceId} agentId={form.id} restrict
            slug={params.slug} mode="items" close={()=>inspect(false)}/>}
        </div>
        <AgentTriggers focus={schedule} locale={locale} workspaceId={workspaceId} value={form.triggers??[]} onChange={triggers=>patch({triggers})}/>
        <SourceList locale={locale} selected={form.pageIds} onChange={pageIds=>patch({pageIds})}/>
        <SourceList locale={locale} skills={skills} selected={form.skillIds} onChange={skillIds=>patch({skillIds})}/>
       </>}
    </div>
    <footer>
     {failure&&<span className="flex-1 text-sm text-danger" role="alert">{t(failure)}</span>}
     {form.id&&activity?<button className="agent-pref-save focus-ring" disabled={pending||dirty} onClick={()=>{close();openAgentTab(form.id!,true)}}>{t("New chat")}</button>:<>
      <button className="focus-ring" onClick={()=>dismiss()} disabled={pending}>{t("Cancel")}</button>
      <button className="agent-pref-save focus-ring" onClick={save} disabled={!valid}>{action}</button>
     </>}
    </footer>
    <ConfirmDialog open={confirm} onOpenChange={ask} title={t("Delete agent")} tone="danger" pending={pending}
     description={t("Existing conversations will be kept and will use your default assistant.")}
     confirmLabel={t("Delete")} cancelLabel={t("Cancel")} onConfirm={remove}/>
    <ConfirmDialog open={discard} onOpenChange={setDiscard} title={t("Discard changes?")} tone="danger"
     description={t("Unsaved changes to these settings will be lost.")} confirmLabel={t("Discard")} cancelLabel={t("Cancel")} onConfirm={leave}/>
  </DialogContent>
 </Dialog>
}

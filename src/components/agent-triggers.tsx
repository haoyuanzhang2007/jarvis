"use client";

import {useEffect,useMemo,useRef,useState} from "react";
import {AudioLines,CalendarClock,Check,ChevronDown,ChevronRight,FileMinus,FilePlus2,ListFilter,MessageCircle,Plus,Search,Trash2,Zap} from "lucide-react";
import {
  isDatabaseEvent,MAX_TRIGGER_INSTRUCTION,MAX_TRIGGERS,nextAgentTime,newTrigger,periodNames,periods,requiredSource,
  triggerKinds,triggerNames,validTrigger,type AgentSchedule,type TriggerDraft,type TriggerKind,
} from "@/lib/agent-trigger";
import {desktopLabel} from "@/lib/desktop-locale";
import {agentPropertiesAction} from "@/server/actions/custom-agents";
import {safeAction} from "@/lib/actions-client";
import {PageGlyph} from "./page-glyph";
import {useWorkspacePages} from "./workspace-pages";
import {Popover,PopoverContent,PopoverTrigger} from "./ui/popover";
import {DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuTrigger} from "./ui/dropdown-menu";
import {Switch} from "./ui/switch";

const icons={schedule:CalendarClock,comment:MessageCircle,"row-added":FilePlus2,property:ListFilter,"row-removed":FileMinus,meeting:AudioLines};
const dayNames=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];
const zhDays=["周日","周一","周二","周三","周四","周五","周六"];
type Field={id:string;label:string;icon?:string|null;type?:"PAGE"|"DATABASE"};
type SelectorProps={label:string;value:string;rows:Field[];onSelect:(id:string)=>void;locale:string;searchable?:boolean};
function Select({label,value,rows,onSelect,locale,searchable}:SelectorProps){
 const [open,set]=useState(false);
 const [search,filter]=useState("");
 const input=useRef<HTMLInputElement>(null);
 const selected=rows.find(r=>r.id===value);
 const t=(s:string)=>desktopLabel(locale,s);
 const visible=rows.filter(row=>!search||row.label.toLowerCase().includes(search.trim().toLowerCase())).slice(0,100);
 const apply=(row:Field)=>{onSelect(row.id);set(false);filter("")};
 return <Popover open={open} onOpenChange={v=>{set(v);filter("")}}>
  <PopoverTrigger asChild><button type="button" className="agent-rule-input focus-ring" aria-label={label} title={selected?.label||label}>
    {selected?.type&&<PageGlyph type={selected.type} icon={selected.icon??null}/>}
    <span className="truncate">{selected?.label||(value?t("Unavailable"):label)}</span><ChevronDown/>
  </button></PopoverTrigger>
  <PopoverContent className="side-picker agent-pref-picker" align="start" aria-label={label}
    onOpenAutoFocus={e=>{if(searchable){e.preventDefault();input.current?.focus()}}}>
     {searchable&&<div className="agent-pref-search"><Search/><input ref={input} value={search} onChange={e=>filter(e.target.value)}
       aria-label={t("Search")} placeholder={t("Search by name…")}
       onKeyDown={e=>{
         if(e.nativeEvent.isComposing)return;
         if(e.key==="Enter"&&visible[0]){e.preventDefault();apply(visible[0])}
         if(e.key==="ArrowDown"){e.preventDefault();e.currentTarget.parentElement?.nextElementSibling?.querySelector("button")?.focus()}
       }}/></div>}
     <div className="side-picker-list scrollbar-thin">
       {visible.map(row=><button key={row.id} data-active={row.id===value||undefined} aria-pressed={row.id===value} onClick={()=>apply(row)}
         onKeyDown={e=>{
          if(!["ArrowUp","ArrowDown"].includes(e.key))return;
          e.preventDefault();
          const next=e.key==="ArrowUp"?e.currentTarget.previousElementSibling:e.currentTarget.nextElementSibling;
          if(next instanceof HTMLElement)next.focus();
          else if(e.key==="ArrowUp")input.current?.focus();
         }}>
         {row.type&&<PageGlyph type={row.type} icon={row.icon??null}/>}<span className="truncate">{row.label}</span>
         {row.id===value&&<Check className="ms-auto"/>}
       </button>)}
       {!visible.length&&<p>{t("No results")}</p>}
     </div>
  </PopoverContent>
 </Popover>;
}
function zones(){
 const known=["UTC","Asia/Shanghai","Asia/Hong_Kong","America/New_York","Europe/London","Asia/Tokyo"];
 return [...new Set([...known,...(Intl.supportedValuesOf?.("timeZone")??[]),Intl.DateTimeFormat().resolvedOptions().timeZone])].map(id=>({id,label:id.replaceAll("_"," ")}));
}
function Schedule({value,change,locale,enabled}:{enabled:boolean;value:AgentSchedule;change:(next:AgentSchedule)=>void;locale:string}){
 const zh=locale.startsWith("zh");
 const choices=useMemo(zones,[]);
 const next=useMemo(()=>nextAgentTime(value,Date.now()),[value]);
 const patch=(v:Partial<AgentSchedule>)=>change({...value,...v});
 const days=(zh?zhDays:dayNames).map((label,i)=>({id:String(i),label}));
 const t=(text:string)=>desktopLabel(locale,text);
 const range=(size:number,month=false)=>Array.from({length:size},(_,i)=>({id:String(i+1),label:month?new Date(2026,i,1).toLocaleString(locale,{month:"short"}):String(i+1)}));
 return <>
  <div className="agent-rule-line">
    <Select locale={locale} label={t("Frequency")} value={value.frequency} rows={periods.map(id=>({id,label:periodNames[id][zh?1:0]}))} onSelect={v=>patch({frequency:v as AgentSchedule["frequency"]})}/>
    {value.frequency==="weekly"&&<Select locale={locale} label={t("Day of week")} value={String(value.weekday)} rows={days} onSelect={v=>patch({weekday:Number(v)})}/>}
    {value.frequency==="yearly"&&<Select locale={locale} label={t("Month")} value={String(value.month)} rows={range(12,true)} onSelect={v=>patch({month:Number(v)})}/>}
    {(value.frequency==="yearly"||value.frequency==="monthly")&&<Select locale={locale} label={t("Day")} value={String(value.day)} rows={range(31)} onSelect={v=>patch({day:Number(v)})}/>}
    <input type="time" step={60} className="agent-rule-input focus-ring" value={value.time} aria-label={t("Time")} onChange={e=>patch({time:e.target.value})}/>
    <Select locale={locale} searchable label={t("Time zone")} value={value.zone} rows={choices} onSelect={zone=>patch({zone})}/>
  </div>
  {next&&<p>{t(enabled?"Next run":"Next run if enabled")} · {next.toLocaleString(locale,{timeZone:value.zone,dateStyle:"medium",timeStyle:"short"})} · {value.zone}</p>}
 </>;
}
type ItemProps={draft:TriggerDraft;locale:string;workspaceId:string;change:(next:TriggerDraft)=>void};
function Edit({draft,change,locale,workspaceId}:ItemProps){
 const pages=useWorkspacePages();
 const t=(key:string)=>desktopLabel(locale,key);
 const [fields,load]=useState<{page:string;rows:Field[];failed?:boolean}>();
 const propertySource=draft.kind==="property"?draft.pageId:null;
 useEffect(()=>{
   if(!propertySource)return;
   let active=true;
   void safeAction(()=>agentPropertiesAction(workspaceId,propertySource),{locale,retries:0}).then(r=>{
     if(!active)return;
     if(r.ok&&"rows" in r.value)load({page:propertySource,rows:r.value.rows.map(x=>({id:x.id,label:x.name}))});
     else load({page:propertySource,rows:[],failed:true});
   });
   return ()=>{active=false};
 },[workspaceId,propertySource,locale]);
 const onlyDb=isDatabaseEvent(draft.kind);
 const sources:Field[]=Array.from(pages.values()).filter(p=>!onlyDb||p.type==="DATABASE")
   .map(p=>({id:p.id,label:p.title||t("Untitled"),type:p.type==="DATABASE"?"DATABASE":"PAGE",icon:p.icon}));
 if(!requiredSource(draft.kind))sources.unshift({id:"",label:t(draft.kind==="meeting"?"Any meeting":"No specific page")});
 const patch=(p:Partial<TriggerDraft>)=>change({...draft,...p});
 return <div className="agent-rule-body">
  {draft.schedule&&<Schedule enabled={draft.enabled} value={draft.schedule} change={schedule=>patch({schedule})} locale={locale}/>}
  <div className="agent-rule-line">
    <Select locale={locale} label={t(onlyDb?"Choose database":"Choose page")} searchable rows={sources} value={draft.pageId||""} onSelect={id=>patch({pageId:id||null,propertyId:null})}/>
    {propertySource&&(fields?.page!==propertySource?<p>{t("Loading…")}</p>:fields.failed?<p role="alert">{t("Couldn’t load properties")}</p>:
       <Select locale={locale} searchable label={t("Choose property")} rows={[{id:"",label:t("Any property")},...fields.rows]} value={draft.propertyId||""}
        onSelect={id=>patch({propertyId:id||null})}/>)}
  </div>
  <textarea aria-label={t("Task instructions")} maxLength={MAX_TRIGGER_INSTRUCTION} placeholder={t("What should this agent do when triggered?")} value={draft.instruction} onChange={e=>patch({instruction:e.target.value})}/>
 </div>;
}

export function AgentTriggers({locale,workspaceId,value,onChange,focus}:{focus?:string;locale:string;workspaceId:string;value:TriggerDraft[];onChange:(v:TriggerDraft[])=>void}){
 const zh=locale.startsWith("zh");
 const t=(key:string)=>desktopLabel(locale,key);
 const [index,expand]=useState<number|null>(()=>focus==="new"?value.length-1:
   focus?value.findIndex(item=>item.id===focus):null);
 useEffect(()=>{
   if(!focus || (focus==="new"&&value.length===1))return;
   const frame=requestAnimationFrame(()=>root.current?.querySelector(".agent-rule[data-open]")?.scrollIntoView({block:"nearest"}));
   return ()=>cancelAnimationFrame(frame);
 },[focus,value.length]);
 const root=useRef<HTMLDivElement>(null);
 const pages=useWorkspacePages();
 function add(kind:TriggerKind){
   if(value.length>=MAX_TRIGGERS)return;
   onChange([...value,newTrigger(kind)]);
   expand(value.length);
   requestAnimationFrame(()=>root.current?.querySelector(".agent-rule[data-open]")?.scrollIntoView({block:"nearest"}));
 }
 return <div ref={root} className="agent-pref-group agent-triggers">
   <div className="agent-pref-label">
     <span><Zap/>{t("Triggers")}</span>
     <DropdownMenu>
       <DropdownMenuTrigger asChild><button disabled={value.length>=MAX_TRIGGERS} className="agent-pref-add focus-ring"><Plus/>{t("Add trigger")}</button></DropdownMenuTrigger>
       <DropdownMenuContent className="side-options agent-event-menu" align="end">
         {triggerKinds.map(kind=>{const Icon=icons[kind];return <DropdownMenuItem key={kind} onSelect={()=>add(kind)}><Icon/>{triggerNames[kind][zh?1:0]}</DropdownMenuItem>})}
       </DropdownMenuContent>
     </DropdownMenu>
   </div>
   <p>{value.length?t("Enabled triggers use your Codex allowance while this workspace is open. Missed tasks expire after one hour."):t("This agent runs when you message or mention it.")}</p>
   {value.map((item,i)=>{
     const Icon=icons[item.kind];
     const schedule=item.schedule;
     const label=triggerNames[item.kind][zh?1:0];
     const desc=schedule?periodNames[schedule.frequency][zh?1:0]+" · "+schedule.time:
       item.pageId?pages.get(item.pageId)?.title||t("Unavailable"):item.kind==="meeting"?t("Any meeting"):"";
     const change=(next:TriggerDraft)=>onChange(value.map((v,j)=>j===i?next:v));
     return <div className="agent-rule" key={item.id||i} data-open={index===i||undefined}>
       <div className="agent-rule-head">
         <button type="button" className="agent-rule-title focus-ring" aria-expanded={index===i} onClick={()=>expand(index===i?null:i)}>
           <ChevronRight/><Icon/><span className="truncate">{label}</span>
           <small className="truncate">{validTrigger(item)?desc:t("Finish setup")}</small>
         </button>
         <Switch size="sm" checked={item.enabled} aria-label={t("Enable trigger")+" · "+label} onCheckedChange={enabled=>change({...item,enabled})}/>
         <button type="button" className="shell-icon focus-ring" aria-label={t("Remove trigger")+" · "+label}
           onClick={()=>{onChange(value.filter((_,j)=>i!==j));expand(null)}}><Trash2/></button>
       </div>
       {index===i&&<Edit {...{draft:item,change,locale,workspaceId}}/>}
     </div>;
   })}
 </div>;
}

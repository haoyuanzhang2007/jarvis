"use client";
import {useEffect,useState,useId} from "react";
import {ChevronLeft, ChevronRight,ChevronDown,ChartNoAxesCombined,Table2,ListFilter,Check} from "lucide-react";
import Link from "next/link";
import {safeAction} from "@/lib/actions-client";
import {desktopLabel} from "@/lib/desktop-locale";
import {chatInsightsAction} from "@/server/actions/chat-history";
import {DropdownMenu,DropdownMenuTrigger,DropdownMenuContent,DropdownMenuItem} from "@/components/ui/dropdown-menu";
import {openChatTab} from "@/lib/chat-location";

function menu<T extends string|number>(name:string,trigger:React.ReactNode,choices:ReadonlyArray<[T,string]>,value:T,choose:(v:T)=>void){
 return <DropdownMenu>
  <DropdownMenuTrigger asChild><button className="insight-control focus-ring" aria-label={name}>{trigger}</button></DropdownMenuTrigger>
  <DropdownMenuContent align="end" className="side-options">{choices.map(([item,title])=>
    <DropdownMenuItem key={item} onSelect={()=>choose(item)}>{title}{value===item&&<Check className="ms-auto"/>}</DropdownMenuItem>)}
  </DropdownMenuContent>
 </DropdownMenu>
}
export function ChatInsights({workspaceId,locale,slug}:{workspaceId:string;locale:string;slug:string}){
 const [data,setData]=useState<Awaited<ReturnType<typeof chatInsightsAction>>>();
 const [period,change]=useState(30);
 const [offset,shift]=useState(0);
 const [kind,setKind]=useState<"all"|"agents"|"personal">("all");
 const [charts,show]=useState(false);
 const [again,retry]=useState(0);
 const [cap,more]=useState(50);
 const t=(key:string)=>desktopLabel(locale,key);
 useEffect(()=>{
   let live=true;
   const today=new Date();
   const starts=Array.from({length:period+1},(_,i)=>new Date(today.getFullYear(),today.getMonth(),today.getDate()+1-(offset+1)*period+i).getTime());
   setData(undefined);
   more(50);
   void safeAction(()=>chatInsightsAction(workspaceId,starts,kind),{locale,retries:0})
    .then(r=>{if(live)setData(r.ok?r.value:{error:r.error})});
   return ()=>{live=false};
 },[workspaceId,locale,period,offset,kind,again]);
 const date=(value:number|Date)=>new Date(value).toLocaleDateString(locale,{month:"short",day:"numeric"});
 const result=data&&"days" in data?data:null;
 const days=result?.days??[];
 const span=days.length?date(days[0].start)+" – "+date(days[days.length-1].start):"";
 const name=t(kind==="personal"?"Personal chats":kind==="agents"?"Agent chats":"All chats");
 const id=useId();
 const [order,setOrder]=useState<"title"|"createdAt"|"updatedAt"|"messages"|"replies">("updatedAt");
 const [desc,descending]=useState(true);
 const rows=(result?.rows??[]).slice().sort((a,b)=>(desc?-1:1)*(order==="title"?a.title.localeCompare(b.title,locale,{numeric:true}):Number(a[order])-Number(b[order])));
 const fields=[["title","Title"],["createdAt","Created"],["updatedAt","Last updated"],["messages","Messages sent"],["replies","Replies"]] as const;
 return <>
  <header className="workspace-page-bar insight-crumb">
   <Link className="route-crumb focus-ring" href={"/w/"+slug+"/ai"}>{t("Back to Jarvis")}</Link>
   <span className="text-muted">/</span><span>{t("Insights")}</span>
  </header>
  <section className="side-insights" aria-labelledby={id}>
   <h1 id={id}>{t("Insights")}</h1>
   <div className="insight-tabs">
    <button className="focus-ring" aria-pressed={!charts} onClick={()=>show(false)}><Table2/>{name}</button>
    <button className="focus-ring" aria-pressed={charts} onClick={()=>show(true)}><ChartNoAxesCombined/>{t("Charts")}</button>
    <div className="ms-auto flex items-center">
     {menu(t("Filter"),<ListFilter/>,[["all",t("All chats")],["personal",t("Personal chats")],["agents",t("Agent chats")]] as const,kind,setKind)}
     <button className="insight-control focus-ring" onClick={()=>shift(n=>n+1)} disabled={(offset+2)*period>3650} aria-label={t("Previous period")}><ChevronLeft/></button>
     {menu(t("Date range"),<>{offset?span||t("Loading…"):t("Last "+period+" days")}<ChevronDown/></>,
       [7,30,90].map(n=>[n,t("Last "+n+" days")] as [number,string]),period,n=>{change(n);shift(0)})}
     <button className="insight-control focus-ring" onClick={()=>shift(n=>n-1)} disabled={offset===0} aria-label={t("Next period")}><ChevronRight/></button>
    </div>
   </div>
   {!data?<p role="status">{t("Loading…")}</p>:"error" in data?<p role="alert">{data.error} <button className="focus-ring underline" onClick={()=>retry(n=>n+1)}>{t("Try again")}</button></p>:<>
    <dl>{[[t("Chats"),data.total],[t("Messages sent"),data.sent],[t("Replies"),data.replies],[t("Active days"),days.filter(d=>d.messages+d.replies>0).length]].map(([title,n])=>
     <div key={title}><dt>{title}</dt><dd>{Number(n).toLocaleString(locale)}<small>{span}</small></dd></div>)}</dl>
    {charts?<div className="insight-plots">{(["chats","messages","replies"] as const).map((metric,index)=>{
      const max=Math.max(1,...days.map(d=>d[metric]));
      return <div key={metric}><h2>{t(["Chats","Messages sent","Replies"][index])}</h2>
      <div className="insight-graph">
       <div className="side-insights-plot" style={{gap:period<=30?3:1}}>
        {days.map(day=>{
         const label=date(day.start)+" · "+day[metric];
         return <span tabIndex={day[metric]?0:undefined} aria-label={label} key={day.start} style={{height:(100*day[metric]/max)+"%"}} data-label={label}/>
        })}
       </div>
       <div className="flex justify-between text-xs text-muted"><time>{date(days[0].start)}</time><time>{date(days[days.length-1].start)}</time></div>
      </div></div>
    })}</div>:<>
    <h2>{name}</h2>
    <div className="insight-grid">
     <div>{fields.map(([key,label])=><button key={key} type="button" className="focus-ring" onClick={()=>{setOrder(key);descending(key===order?!desc:key!=="title")}}>
      {t(label)}{key===order&&(desc?" ↓":" ↑")}</button>)}</div>
     {rows.slice(0,cap).map(row=><button className="focus-ring" key={row.id} onClick={e=>openChatTab(row.id,e.metaKey||e.ctrlKey)}>
       <span className="truncate">{row.title||t("New chat")}</span><span>{date(row.createdAt)}</span><span>{date(row.updatedAt)}</span>
       <span>{row.messages}</span><span>{row.replies}</span>
     </button>)}
     {!rows.length&&<p>{t("No matching chats in this date range.")}</p>}
     {rows.length>cap&&<button type="button" className="focus-ring" onClick={()=>more(n=>n+100)}>{t("Show more")}</button>}
    </div>
    </>}
    <p>{data.total>rows.length?t("Showing the 1,000 most recent chats. "):""}{t("Only conversations stored in this workspace are counted.")}</p>
   </>}
  </section>
 </>;
}

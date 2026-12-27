"use client";

import Link from "next/link";
import { useCallback,useEffect,useId,useMemo,useRef,useState } from "react";
import { AlarmClock, Archive, ArchiveRestore, AtSign, Check, ChevronsLeft, Clock, Inbox, ListFilter, MessageSquare, MoreHorizontal, Pin, PinOff, Sparkles, SquareCheck, SquareDot, Zap } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuLabel,DropdownMenuSeparator,DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { groupRelatedChanges,inboxAfter,inboxCategories,inboxCategory,inboxDay,inboxLabel,inboxStates,inboxTarget,type InboxBatch,type InboxCategory,type InboxOperation,type InboxRow,type InboxState } from "@/lib/inbox-panel";
import { loadInboxAction,changeInboxAction,undoInboxArchiveAction } from "@/server/actions/inbox";
import { inboxChanged,watchInbox } from "@/lib/inbox-events";
import { t } from "@/lib/i18n";

const stateIcons=[Inbox,SquareDot,Archive,Clock];
const categoryIcons=[MessageSquare,AtSign,Zap,Sparkles];
function InboxFilters({zh,state,select,types,filter}:{
  zh:boolean;state:InboxState;select:(state:InboxState)=>void;types:InboxCategory[];filter:(types:InboxCategory[])=>void;
}){
  const label=zh?"筛选收件箱":"Filter inbox";
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild>
      <button type="button" className="shell-icon focus-ring" aria-label={label} title={label} data-filtered={state!=="all"||types.length!==inboxCategories.length||undefined}><ListFilter/></button>
    </DropdownMenuTrigger>
    <DropdownMenuContent className="desktop-inbox-menu" align="start" sideOffset={4} data-inbox-menu="">
      <DropdownMenuLabel>{zh?"状态":"Status"}</DropdownMenuLabel>
      {inboxStates.map((status,i)=>{
        const Icon=stateIcons[i];
        return <DropdownMenuItem key={status} onSelect={e=>{e.preventDefault();select(status);}} role="menuitemradio" aria-checked={status===state}>
          <span className="inbox-radio"/><Icon/>{(zh?["未读和已读","未读","已归档","全部工作区动态"]:["Unread & read","Unread","Archived","All workspace updates"])[i]}
        </DropdownMenuItem>;
      })}
      <DropdownMenuSeparator/>
      <DropdownMenuLabel>{zh?"类型":"Type"}</DropdownMenuLabel>
      {inboxCategories.map((category,i)=>{
        const active=types.includes(category);
        const Icon=categoryIcons[i];
        return <DropdownMenuItem key={category} onSelect={e=>{
          e.preventDefault();filter(active?types.filter(x=>x!==category):[...types,category]);
        }} role="menuitemcheckbox" aria-checked={active}>
          <span className="inbox-check">{active&&<Check/>}</span><Icon/>
          {(zh?["讨论","提及","自动化和任务","更新"]:["Discussions","Mentions","Automations & runs","Updates"])[i]}
        </DropdownMenuItem>;
      })}
    </DropdownMenuContent>
  </DropdownMenu>;
}

function Notice({row,locale,slug,activity,change,pending,leave}:{
  row:InboxRow;locale:string;slug:string;activity:boolean;pending:boolean;
  change:(operation:InboxOperation,id:string)=>void;leave:()=>void;
}){
  const zh=locale.startsWith("zh");
  const href=inboxTarget(slug,row);
  const date=new Date(row.createdAt);
  const day=inboxDay(row.createdAt,new Date());
  const when=date.toLocaleString(locale,day==="today"?{hour:"numeric",minute:"2-digit"}:{month:"short",day:"numeric"});
  const Icon=row.type==="page.reminder"?AlarmClock:row.type==="agent.reply"?Sparkles:
    row.type==="page.mention"?AtSign:row.type.startsWith("comment.")?MessageSquare:Check;
  const readLabel=row.read?(zh?"标为未读":"Mark as unread"):(zh?"标为已读":"Mark as read");
  const archiveLabel=row.archived?(zh?"取消归档":"Unarchive"):(zh?"归档":"Archive");
  const body=<>
    <span className="inbox-kind"><Icon size={17}/></span>
    <span className="inbox-summary">
      <strong>{inboxLabel(row,zh)}</strong>
      {row.detail&&<span>{row.detail}</span>}
    </span>
    <time suppressHydrationWarning dateTime={row.createdAt} title={date.toLocaleString(locale)}>{when}</time>
  </>;
  return <li data-read={row.read} data-notice={row.type} data-actions={!activity || undefined}>
    {href?<Link className="inbox-open focus-ring" href={href} prefetch={false} onClick={e=>{
      if(e.metaKey||e.ctrlKey||e.altKey||e.shiftKey)return;
      if(!row.read&&!activity)change("read",row.id);
      leave();
    }}>{body}</Link>:<div className="inbox-open">{body}</div>}
    {!activity&&<div className="inbox-actions">
      {!row.archived&&<button className="shell-icon focus-ring" disabled={pending} type="button" aria-label={readLabel} title={readLabel}
        onClick={()=>change(row.read?"unread":"read",row.id)}>{row.read?<SquareDot/>:<SquareCheck/>}</button>}
      <button className="shell-icon focus-ring" disabled={pending} type="button" aria-label={archiveLabel} title={archiveLabel}
        onClick={()=>change(row.archived?"restore":"archive",row.id)}>{row.archived?<ArchiveRestore/>:<Archive/>}</button>
    </div>}
  </li>;
}

type PanelProps = {
  workspaceId:string; slug:string; locale:string; pinned:boolean;
  show:(mode:"closed"|"floating"|"pinned")=>void; unread:number;
};
type PageProps = Pick<PanelProps,"workspaceId"|"slug"|"locale"> & {
  initialState:InboxState; initial:InboxBatch;
};

export function InboxPanel(props:PanelProps) {
  return <InboxContent {...props}/>;
}
const noop = () => {};
export function InboxPagePanel(props:PageProps) {
  return <InboxContent {...props} unread={props.initial.count} pinned={false} show={noop}/>;
}

function InboxContent({workspaceId,slug,locale,pinned,show,unread,initialState="all",initial}:
    PanelProps & Partial<Pick<PageProps,"initialState"|"initial">>){
  const standalone = !!initial;
  const zh=locale.startsWith("zh");
  const origin=useId();
  const panel=useRef<HTMLElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const sentinel=useRef<HTMLButtonElement>(null);
  const [chosen,setChosen]=useState<InboxState|null>(null);
  const state=chosen??initialState;
  const seeded=standalone && chosen===null;
  const [types,filter]=useState<InboxCategory[]>([...inboxCategories]);
  const [rows,setRows]=useState<InboxRow[]>(initial?.rows??[]);
  const [cursor,setCursor]=useState<string|null>(initial?.more??null);
  const [count,setCount]=useState(unread);
  const [loading,setLoading]=useState(!standalone);
  function select(next:InboxState) {
    if(state===next)return;
    setLoading(true);
    setChosen(next);
  }
  const [pending,setPending]=useState(false);
  const [failed,setFailed]=useState(false);
  const sequence=useRef({value:0});
  const busy=useRef(false);
  const load=useCallback(async(after?:string)=>{
    const id=++sequence.current.value;
    setLoading(true);
    setFailed(false);
    try{
      const result=await loadInboxAction(workspaceId,state,after);
      if(sequence.current.value!==id)return;
      if(!result)throw new Error();
      setRows(old=>{
        if(!after)return result.rows;
        const seen=new Set(old.map(row=>row.id));
        return [...old,...result.rows.filter(row=>!seen.has(row.id))];
      });
      setCursor(result.more);
      setCount(result.count);
      // Changing the native URL supersedes queued router work. Publish the
      // filter only once its winning request has produced rows. This also
      // keeps a quick sequence of filter clicks out of the history stack.
      if(!after && standalone && location.pathname==="/w/"+slug+"/inbox") {
        const url=new URL(location.href);
        if(state==="all")url.searchParams.delete("filter");
        else url.searchParams.set("filter",state);
        if(url.href!==location.href)history.replaceState(null,"",url);
      }
    }catch{if(sequence.current.value===id)setFailed(true);}
    finally{if(sequence.current.value===id)setLoading(false);}
  },[workspaceId,state,standalone,slug]);
  useEffect(()=>{
    let mounted=true;
    if(!seeded) {
      list.current?.scrollTo(0,0);
      if(standalone)panel.current?.closest(".workspace-main")?.scrollTo(0,0);
      setRows([]);setCursor(null);
      // Avoid a duplicate POST if the panel is immediately unmounted.
      queueMicrotask(()=>{if(mounted)void load();});
    }
    const current=sequence.current;
    const stop=watchInbox(workspaceId,event=>{
      if(event.count!==undefined)setCount(event.count);
      if(event.origin!==origin)void load();
    });
    return ()=>{mounted=false;current.value++;stop();};
  },[load,origin,workspaceId,seeded,standalone]);

  const groups=useMemo(()=>{
    const grouped=new Map<ReturnType<typeof inboxDay>,InboxRow[]>();
    const now=new Date();
    for(const row of (state==="activity"?groupRelatedChanges(rows):rows)){
      if(!types.includes(inboxCategory(row.type)))continue;
      if(state==="unread"&&row.read)continue;
      if((state==="archived")!==row.archived)continue;
      const key=inboxDay(row.createdAt,now);
      const entries=grouped.get(key)??[];
      entries.push(row);grouped.set(key,entries);
    }
    return Array.from(grouped);
  },[rows,types,state]);

  useEffect(()=>{
    if(!cursor || loading || failed || !sentinel.current || !types.length)return;
    const observer=new IntersectionObserver(([entry])=>{
      if(entry.isIntersecting)void load(cursor);
    },{root:list.current,rootMargin:"140px"});
    observer.observe(sentinel.current);
    return ()=>observer.disconnect();
  },[cursor,load,loading,failed,types.length]);

  const close=useCallback(()=>show("closed"),[show]);
  useEffect(()=>{
    if(standalone)return;
    const outside=(event:PointerEvent)=>{
      if(!pinned && event.target instanceof Element && !panel.current?.contains(event.target)
          && !event.target.closest("[data-inbox-trigger],[data-inbox-menu],[data-radix-popper-content-wrapper]"))close();
    };
    const escape=(event:KeyboardEvent)=>{
      if(event.defaultPrevented || event.key!=="Escape" || event.isComposing ||
          (pinned&&!panel.current?.contains(event.target as Node)) ||
          document.querySelector('[role="menu"],[role="dialog"]'))return;
      event.preventDefault();close();
      document.querySelector<HTMLElement>("[data-inbox-trigger]")?.focus({preventScroll:true});
    };
    document.addEventListener("pointerdown",outside,true);window.addEventListener("keydown",escape);
    return ()=>{document.removeEventListener("pointerdown",outside,true);window.removeEventListener("keydown",escape);};
  },[standalone,pinned,close]);

  const change=async(operation:InboxOperation,id?:string)=>{
    if(busy.current)return;
    busy.current=true;
    setPending(true);
    const last=rows;
    const revision=sequence.current.value;
    setRows(old=>old.map(row=>id&&row.id!==id?row:inboxAfter(row,operation)));
    try{
      const result=await changeInboxAction(workspaceId,operation,id);
      if(!result)throw new Error();
      if(revision===sequence.current.value&&result.changed)inboxChanged(workspaceId,result.count,origin);
      const stamp=result.archivedAt;
      if(stamp!==undefined&&result.changed)toast(zh?"已归档":"Archived",{
        action:{label:zh?"撤销":"Undo",onClick:()=>{
          void undoInboxArchiveAction(workspaceId,stamp,id).then(next=>{
            if(!next||!next.changed)throw new Error();
            inboxChanged(workspaceId,next.count);
          }).catch(()=>toast.error(zh?"未能恢复通知":"Unable to restore notification"));
        }},
      });
      if(revision!==sequence.current.value||!result.changed)inboxChanged(workspaceId,result.count);
    }catch{
      if(revision===sequence.current.value)setRows(last);
      toast.error(zh?"未能更新收件箱":"Could not update the Inbox");
    }finally{busy.current=false;setPending(false);}
  };

  const pinLabel=pinned?(zh?"取消固定":"Unpin"):(zh?"固定":"Pin");
  const title=t(locale,"inbox");
  const Container=standalone?"section":"aside";
  const tabs=zh?["全部","未读","已归档","工作区动态"]:["All","Unread","Archived","Activity"];
  return <Container ref={panel} className={standalone?"desktop-inbox inbox-page":"desktop-inbox"}
    data-state-filter={state} data-pinned={standalone?undefined:pinned} aria-label={title}>
    <header>
      {standalone ? <h1 tabIndex={-1}>{title}</h1> : <>
      <h2>{title}</h2>
      <button className="shell-icon focus-ring" aria-pressed={pinned} aria-label={pinLabel} title={pinLabel} onClick={()=>show(pinned?"floating":"pinned")}>
        {pinned?<PinOff/>:<Pin/>}
      </button>
      <button className="shell-icon focus-ring" aria-label={t(locale,"close")} title={t(locale,"close")} onClick={close}><ChevronsLeft/></button>
      </>}
      <InboxFilters zh={zh} state={state} select={select} types={types} filter={filter}/>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild><button className="shell-icon focus-ring" aria-label={zh?"更多操作":"More actions"} title={zh?"更多操作":"More actions"}><MoreHorizontal/></button></DropdownMenuTrigger>
        <DropdownMenuContent className="desktop-inbox-menu" align="start" data-inbox-menu="">
          <DropdownMenuItem disabled={pending||!(standalone?count:unread)||state==="activity"||state==="archived"} onSelect={()=>void change("read")}><Check/>{zh?"全部标为已读":"Mark all as read"}</DropdownMenuItem>
          <DropdownMenuItem disabled={pending||!rows.some(row=>!row.archived)||state==="activity"||state==="archived"} onSelect={()=>void change("archive")}><Archive/>{zh?"全部归档":"Archive all"}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
    {standalone && <nav className="inbox-states" aria-label={zh?"收件箱状态":"Inbox status"}>
      {inboxStates.map((status,i)=><button key={status} type="button" className="focus-ring"
        aria-pressed={state===status} onClick={()=>select(status)}>{tabs[i]}
        {status==="unread"&&count>0&&<span>{count}</span>}
      </button>)}
    </nav>}
    <div ref={list} className="inbox-notices scrollbar-thin" aria-busy={loading}>
      {groups.map(([day,group])=><section key={day}>
        <h3>{(zh?{today:"今天",yesterday:"昨天",week:"过去 7 天",older:"更早"}:{today:"Today",yesterday:"Yesterday",week:"Past 7 days",older:"Older"})[day]}</h3>
        <ul>{group.map(row=><Notice key={row.id} row={row} locale={locale} slug={slug} activity={state==="activity"}
          change={change} pending={pending} leave={()=>{if(!pinned)close();}}/>)}</ul>
      </section>)}
      {!loading&&!failed&&!groups.length&&(!cursor||!types.length)&&<div className="inbox-caught-up">
        <Inbox size={38} strokeWidth={1.25}/>
        <strong>{state==="archived"?(zh?"还没有归档消息":"No archived notifications"):state==="all"&&types.length===inboxCategories.length?
          (zh?"你已查看所有消息":"You're all caught up."):(zh?"没有符合筛选条件的消息":"No matching notifications")}</strong>
        {state!=="all"||types.length!==inboxCategories.length?
          <button onClick={()=>{select("all");filter([...inboxCategories]);}}>{zh?"清除筛选":"Clear filters"}</button>:
          <span>{zh?"提醒、提及和 AI 回复会显示在这里。":"Reminders, mentions and agent replies will appear here."}</span>}
      </div>}
      {loading&&!rows.length&&<div className="inbox-loading" aria-label={t(locale,"loading")} role="status">
        <div className="notion-skeleton"/><div className="notion-skeleton"/>
      </div>}
      {(failed||cursor&&types.length>0)&&<button className="inbox-more" ref={sentinel} disabled={loading}
        onClick={()=>void load(cursor??undefined)}>{failed?(zh?"重新加载":"Try again"):(zh?"加载更多":"Load more")}</button>}
    </div>
  </Container>;
}

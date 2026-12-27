"use client";
import Link from "next/link";
import {type Ref,useEffect,useImperativeHandle,useMemo,useRef,useState,useTransition} from "react";
import {useRouter} from "next/navigation";
import {ArrowUpRight,ChevronLeft,FileX2,Loader2,Trash2,Undo2,X} from "lucide-react";
import {toast} from "sonner";
import {safeAction} from "@/lib/actions-client";
import {desktopLabel} from "@/lib/desktop-locale";
import {t} from "@/lib/i18n";
import {TRASH_RETENTION_DAYS} from "@/lib/soft-delete";
import {filterTrashRows,trashPaths,type TrashFilter} from "@/lib/sidebar-trash";
import type {PageTreeNode} from "@/server/queries";
import {trashIndexAction,trashExcerptAction} from "@/server/actions/trash-preview";
import {restoreTrashSelection,undoTrashRestore} from "@/server/actions/trash-restore";
import {deletePageAction} from "@/server/actions/pages";
import {PageGlyph} from "../page-glyph";
import {TrashFilters} from "../trash-filters";

type Props={workspaceId:string;locale:string;base:string;tree:PageTreeNode[];close:()=>void;
 initialTerm?:string;onBack?:()=>void;onChanged?:()=>void;escapeRef?:Ref<()=>boolean>};
type Loaded=NonNullable<Awaited<ReturnType<typeof trashIndexAction>>>;
const empty:TrashFilter={term:"",kind:"",parent:"",days:0};
const pageSize=80;

export function SidebarTrash({workspaceId,base,tree,locale,close,initialTerm="",onBack,onChanged,escapeRef}:Props){
 const label=(key:string)=>desktopLabel(locale,key);
 const router=useRouter();
 const zh=locale.startsWith("zh");
 const [filter,set]=useState<TrashFilter>(()=>({...empty,term:initialTerm}));
 const [limit,more]=useState(pageSize);
 const [data,receive]=useState<Loaded>();
 const [failed,fail]=useState(false);
 const [revision,reload]=useState(0);
 const [pending,start]=useTransition();
 const [detail,open]=useState("");
 const [confirm,ask]=useState("");
 const [now]=useState(Date.now);
 const [preview,show]=useState<{id:string;text:string}>();
 const list=useRef<HTMLDivElement>(null);
 const input=useRef<HTMLInputElement>(null);
 const back=useRef<HTMLButtonElement>(null);
 const title=t(locale,"untitled");
 const {rows,parents}=useMemo(()=>trashPaths(tree,data?.pages??[],title),[tree,data,title]);
 const visible=useMemo(()=>filterTrashRows(rows,filter,now),[rows,filter,now]);
 const item=rows.find(row=>row.id===(confirm||detail));
 const update=(change:Partial<TrashFilter>)=>{
   set(previous=>({...previous,...change}));more(pageSize);
   if(list.current)list.current.scrollTop=0;
 };
 useEffect(()=>{
   let live=true;
   void safeAction(()=>trashIndexAction(workspaceId),{locale,retries:0}).then(result=>{
     if(!live)return;
     if(result.ok&&result.value){receive(result.value);fail(false)}
     else fail(true);
   });
   return ()=>{live=false};
 },[workspaceId,revision,locale]);
 useEffect(()=>{
   if(!detail||confirm)return;
   let live=true;
   void safeAction(()=>trashExcerptAction(workspaceId,detail),{locale,retries:0}).then(result=>{
     if(!live)return;
     const text=result.ok&&result.value?result.value.text+(result.value.truncated?"…":""):"";
     show({id:detail,text});
   });
   return ()=>{live=false};
 },[detail,confirm,locale,workspaceId]);
 useEffect(()=>{(item?back:input).current?.focus({preventScroll:true})},[item]);
 function reset(){
   if(confirm)ask("");else open("");
 }
 // An enclosing dialog can unwind a confirmation or preview before
 // returning to its own search. A pending restore keeps its focus.
 useImperativeHandle(escapeRef,()=>()=>{
   if(pending)return true;
   if(!confirm&&!detail)return false;
   reset();
   return true;
 });
 const refresh=()=>{
   open("");ask("");reload(i=>i+1);onChanged?.();router.refresh();
 };
 function run(id:string,purge=false){
   if(pending||!data?.editable||purge&&confirm!==id)return;
   start(async()=>{
     if(purge){
       const deleted=await safeAction(()=>deletePageAction(id,workspaceId),{locale,retries:0});
       if(!deleted.ok){toast.error(deleted.error);return}
       if("error" in deleted.value){toast.error(label(deleted.value.error));refresh();return}
       toast.success(label("Permanently deleted"));refresh();return;
     }
     const result=await safeAction(()=>restoreTrashSelection(workspaceId,id),{locale,retries:0});
     if(!result.ok){toast.error(result.error);return}
     if("error" in result.value){toast.error(label(result.value.error));refresh();return}
     refresh();
     const {activityId}=result.value;
     toast.success(label("Page restored"),{action:{label:label("Undo"),onClick:()=>{
       void safeAction(()=>undoTrashRestore(workspaceId,activityId),{locale,retries:0}).then(undo=>{
         if(!undo.ok)toast.error(undo.error);
         else if("error" in undo.value)toast.error(label(undo.value.error));
         else refresh();
       });
     }}});
   });
 }
 const restore=label("Restore");
 const remove=label("Delete permanently");
 return <div className="trash-compact" aria-busy={pending}>
   {item?<section className="trash-detail">
     <button className="focus-ring" ref={back} disabled={pending} onClick={reset}><ChevronLeft/>{confirm?label("Cancel"):t(locale,"trash")}</button>
     <h3><PageGlyph icon={item.icon} type={item.type}/>{item.label}</h3>
     <small>{item.fullPath||label("Workspace")} · {new Date(item.deletedAt).toLocaleDateString(locale)}</small>
     {confirm?<div role="alert">
       <h4>{label("Delete permanently?")}</h4>
       <p>{label("This will permanently delete the page and all its subpages. You can’t undo this.")}</p>
       <button className="trash-purge focus-ring" disabled={pending} onClick={()=>run(item.id,true)}>{remove}</button>
     </div>:<>
      <p className="scrollbar-thin">{preview?.id===item.id?preview.text||label("No preview available"):label("Loading…")}</p>
      {data?.editable&&<button className="focus-ring" disabled={pending} onClick={()=>run(item.id)}><Undo2/>{restore}</button>}
     </>}
   </section>:<>
    <div className="trash-input">
       <input ref={input} placeholder={label("Search pages in Trash")} aria-label={label("Search pages in Trash")} value={filter.term} onChange={e=>update({term:e.target.value})}/>
       {filter.term&&<button className="shell-icon focus-ring" aria-label={label("Clear search")} onClick={()=>{update({term:""});input.current?.focus()}}><X/></button>}
    </div>
    <TrashFilters filter={filter} parents={parents} locale={locale} update={update}/>
    <div ref={list} className="trash-results scrollbar-thin" onScroll={e=>{
      const el=e.currentTarget;
      if(limit<visible.length&&el.scrollTop+el.clientHeight>=el.scrollHeight-160)more(n=>n+pageSize);
    }}>
       {failed?<button className="focus-ring" onClick={()=>{fail(false);reload(n=>n+1)}}>{label("Try again")}</button>:
        !data?<p className="trash-loading" role="status"><Loader2 className="animate-spin" aria-hidden/><span className="sr-only">{label("Loading…")}</span></p>:
        !visible.length?<div className="trash-empty" role="status">
          {filter.term.trim()?<><FileX2/><strong>{label("No matches")}</strong><span>{label("Try checking for typos")}</span></>:
            <><Trash2/><strong>{label(rows.length?"No results":"Trash is empty")}</strong></>}
        </div>:
        visible.slice(0,limit).map(row=><div className="trash-entry" key={row.id}>
           <button className="focus-ring" onClick={()=>open(row.id)} title={row.label+(row.path?" · "+row.fullPath:"")}>
            <PageGlyph icon={row.icon} type={row.type}/>
            <span><b className="truncate">{row.label}</b>{row.path&&<small className="truncate">{row.path}</small>}</span>
           </button>
           {data.editable&&<>
            <button className="shell-icon focus-ring" aria-label={restore+" · "+row.label} title={restore} disabled={pending} onClick={()=>run(row.id)}><Undo2/></button>
            <button className="shell-icon focus-ring" aria-label={remove+" · "+row.label} title={remove} disabled={pending} onClick={()=>ask(row.id)}><Trash2/></button>
           </>}
        </div>)}
       {visible.length>limit&&<button className="focus-ring" onClick={()=>more(n=>n+pageSize)}>{label("Show more")}</button>}
    </div>
   </>}
   <footer>
     {onBack&&<button type="button" className="shell-icon focus-ring" aria-label={label("Back to search")} title={label("Back to search")} onClick={onBack}><ChevronLeft/></button>}
     <span>{zh?"回收站中的页面可保留 "+TRASH_RETENTION_DAYS+" 天。":"Pages in Trash have a "+TRASH_RETENTION_DAYS+"-day recovery window."}</span>
     <Link className="shell-icon focus-ring" href={base+"/trash"+(filter.term.trim()?"?q="+encodeURIComponent(filter.term.trim()):"")} title={label("Open Trash")} aria-label={label("Open Trash")} onClick={close}><ArrowUpRight/></Link>
   </footer>
 </div>;
}

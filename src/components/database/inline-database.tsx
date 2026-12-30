"use client";

import { useContext,useEffect,useRef,useState } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronDown, Database, Expand, Loader2, Plus, RefreshCw, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { preloadDocumentBlock } from "../document-preload";
import { ActiveDocument } from "../split-pane";
import { PageGlyph } from "../page-glyph";
import { useWorkspacePages } from "../workspace-pages";
import { Popover,PopoverTrigger,PopoverContent,PopoverAnchor } from "../ui/popover";
import { SourcePicker } from "./source-picker";
import { DatabaseSurface,preloadDatabase } from "./database-surface";
import { ViewIcon,viewName,VIEW_TYPES, type ViewTypeName } from "./view-kinds";
import { guarded, safeAction } from "@/lib/actions-client";
import { getInlineSourceAction as loadSource } from "@/server/actions/linked-database";
import { updatePageAction } from "@/server/actions/pages";
import { createViewAction } from "@/server/actions/database";
import { chartKind, chartKinds } from "@/lib/chart-options";
import { layoutOf } from "@/lib/dashboard";
import { t } from "@/lib/i18n";

type Props={
  databaseId?:string; parentId:string; initialView?:string; blockId:string;
  locale:string;workspaceId:string;workspaceSlug:string;editable:boolean;
  initialChart?:string; sourceViewId?:string;
  bind:(id:string,name:string,viewId?:string)=>void;
};
const getInlineSourceAction = guarded(loadSource);
type Loaded=Awaited<ReturnType<typeof getInlineSourceAction>>;

function SourcePreview({layout,zh}: {layout:ViewTypeName;zh:boolean}){
  return <div className="db-inline-preview" aria-hidden>
    <div className="db-inline-fake-tools">
      <ViewIcon type={layout}/>{viewName(layout,zh?"zh":"en")}
      <div className="ms-auto"/><Expand/><SlidersHorizontal/>
      <span>{zh?"新建":"New"}<ChevronDown/></span>
    </div>
    {layout==="BOARD"?<div className="db-inline-empty-board">
      {(zh?["未开始","进行中","已完成"]:["Not started","In progress","Done"]).map(name=>
        <div key={name}><span>{name}</span><div><Plus/>{zh?"新页面":"New page"}</div></div>)}
    </div>:<>
      <div className="db-inline-columns"><span>Aa</span>{zh?"名称":"Name"}<Plus/>{zh?"添加属性":"Add property"}</div>
      <div className="db-inline-empty"><Plus/>{zh?"新页面":"New page"}</div>
    </>}
  </div>;
}

/** A real editable source lives in a non-editable host block. Only the id and
 * the selected layout are document data. Cell edits belong to the source. */
export function InlineDatabase({databaseId,parentId,initialView,initialChart,sourceViewId,blockId,workspaceId,workspaceSlug,locale,editable,bind}:Props){
  const zh=locale.startsWith("zh");
  const pages=useWorkspacePages();
  const [selected,activate]=useState(false);
  const paneActive=useContext(ActiveDocument);
  const layout=VIEW_TYPES.find(item=>item.type===initialView)?.type??"TABLE";
  const chart=layout==="CHART"?chartKinds.find(kind=>kind===initialChart):undefined;
  const root=useRef<HTMLDivElement>(null);
  const [open,toggle]=useState(!databaseId && editable);
  const [snapshot,setSnapshot]=useState<Loaded>();
  const [again,retry]=useState(0);
  const previous=useRef<string|undefined>(undefined);
  const data=snapshot && "data" in snapshot && snapshot.data.databasePageId===databaseId?snapshot.data:undefined;
  const name=snapshot && "title" in snapshot && data?snapshot.title:"";
  const title=t(locale,"newDatabase");
  useEffect(()=>{
    const el=root.current;
    if(!el || !databaseId)return;
    let alive=true;
    const read=async()=>{
      preloadDatabase();
      try {
        const result=await getInlineSourceAction(workspaceId,databaseId);
        if(!alive)return;
        previous.current=databaseId;
        setSnapshot(result);
      } catch {
        if(alive)setSnapshot({error:"Database not found."});
      }
    };
    // Coalesce the route refresh and the workspace index echo. Do not
    // delay a refresh on an already mounted table behind speculative work.
    if(previous.current===databaseId){
      const timer=window.setTimeout(()=>void read(),110);
      return ()=>{alive=false;window.clearTimeout(timer);};
    }
    const cancel=preloadDocumentBlock(el,read,"500px");
    return ()=>{alive=false;cancel();};
  },[workspaceId,databaseId,again,pages]);
  useEffect(()=>{
    if(!selected)return;
    const leave=(e:Event)=>{
      const el=e.target;
      if(!(el instanceof Element) || root.current?.contains(el) ||
        el.closest("[role=dialog],[role=menu],[role=listbox],[data-testid=peek-drawer],.row-peek-split,.assistant-panel"))return;
      if(el.closest(".document-root, .db-inline, .document-peek, .db-inline-wrapper"))activate(false);
    };
    document.addEventListener("pointerdown",leave,true);
    return ()=>document.removeEventListener("pointerdown",leave,true);
  },[selected]);
  async function rename(input:HTMLInputElement) {
    const next=input.value.trim() || title;
    if(next===name || !editable || !databaseId || !data?.editable)return;
    try{
      const outcome = await safeAction(
        () => updatePageAction(databaseId, { title: next, ifTitleMatches: name }),
        { retries: 0, locale },
      );
      const result = outcome.ok ? outcome.value : outcome;
      if("error" in result){input.value=name===title?"":name;toast.error(result.error);return;}
      if(input.isConnected)bind(databaseId,next);
      retry(n=>n+1);
    }catch{
      input.value=name===title?"":name;
      toast.error(zh?"保存失败":"Could not save the name");
    }
  }
  return <div className="db-inline" ref={root} data-source={databaseId} data-active={selected||undefined}
    onPointerDownCapture={()=>activate(true)} onFocusCapture={()=>activate(true)}>
    {!databaseId?<Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <button type="button" className="db-inline-title db-inline-choose focus-ring" disabled={!editable}>
          {title}<ChevronDown/>
        </button>
      </PopoverTrigger>
      <PopoverAnchor asChild><span className="db-inline-anchor" aria-hidden/></PopoverAnchor>
      <SourcePreview layout={layout} zh={zh}/>
      {editable && <PopoverContent className="db-source-menu scrollbar-thin" side="left" align="start" sideOffset={-178} sticky="always"
        aria-label={title} collisionPadding={14} onCloseAutoFocus={e=>e.preventDefault()}>
        <SourcePicker locale={locale} workspaceId={workspaceId} parentId={parentId} exclude={parentId}
          initialView={layout} initialChart={chart} close={()=>toggle(false)}
          onSelect={async item=>{
            let viewId:string|undefined;
            if(!item.createdWithLayout && initialView) {
              const source=await getInlineSourceAction(workspaceId,item.id);
              if ("error" in source) return source;
              const match=source.data.views.find(candidate=>{
                if(layoutOf(candidate)!==layout)return false;
                if(!chart)return true;
                const config=candidate.config;
                const kind=config && typeof config==="object" && "chartType" in config ? config.chartType : null;
                return chartKind(kind)===chart;
              });
              viewId=match?.id;
              if(!viewId && source.data.editable && !source.data.schemaLocked) {
                const outcome = await safeAction(
                  () => createViewAction(item.id, layout, viewName(layout, locale), undefined, chart),
                  { retries: 0, locale },
                );
                if (!outcome.ok) return { error: outcome.error };
                const created = outcome.value;
                if("error" in created)return created;
                viewId=created.id;
              }
              if(!viewId) return {error:zh?"数据源中没有这个视图，且无法添加。":"This source does not allow adding the requested view."};
            }
            toggle(false);bind(item.id,item.title,viewId);
          }}/>
      </PopoverContent>}
    </Popover>:snapshot && "error" in snapshot?
      <button type="button" className="db-inline-retry focus-ring" onClick={()=>retry(n=>n+1)}>
        <Database/>{zh?"无法打开数据源 · 重试":"Source unavailable · Retry"}<RefreshCw/>
      </button>:!data?
        <div className="db-inline-loading" aria-busy="true"><Loader2 className="animate-spin"/>
          {pages.get(databaseId)?.title||title}</div>:
        <>
          <div className="db-inline-heading">
            {pages.get(databaseId)?.icon && <PageGlyph icon={pages.get(databaseId)!.icon}/>}
            <input className="db-inline-title" aria-label={zh?"数据库标题":"Database title"}
              key={name} readOnly={!editable || !data.editable} placeholder={title}
              defaultValue={name===title?"":name} maxLength={500}
              onFocus={e=>{e.currentTarget.dataset.original=e.currentTarget.value;}}
              onBlur={e=>{
                if(e.currentTarget.dataset.original!==e.currentTarget.value)void rename(e.currentTarget);
              }}
              onKeyDown={e=>{
                if(e.nativeEvent.isComposing || e.keyCode===229)return;
                if(e.key==="Enter" || e.key==="Escape"){
                  e.stopPropagation();e.preventDefault();
                  if(e.key==="Escape")e.currentTarget.value=e.currentTarget.dataset.original??"";
                  e.currentTarget.blur();
                }
              }}/>
            <span data-description-toggle=""/>
            <Link href={"/w/"+workspaceSlug+"/"+databaseId} className="db-tool focus-ring" prefetch={false}
              aria-label={zh?"打开为页面":"Open as page"} title={zh?"打开为页面":"Open as page"}><ArrowUpRight/></Link>
          </div>
          <ActiveDocument.Provider value={paneActive && selected}>
            <DatabaseSurface {...data} workspaceSlug={workspaceSlug} locale={locale} editable={editable && data.editable}
              inlineKey={parentId+"."+blockId} initialViewId={sourceViewId}/>
          </ActiveDocument.Provider>
        </>}
  </div>;
}

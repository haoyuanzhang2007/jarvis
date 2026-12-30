"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft, ArrowUp, ArrowUpRight, BookOpen, CalendarDays, CheckCircle2, Database, Download,
  Ellipsis, FileText, Folder, GraduationCap, Loader2, Plus, Sparkles, X,
} from "lucide-react";
import { PageGlyph } from "../page-glyph";
import { sendChatPrompt } from "../topbar/chat-bridge";
import { sourceNames,type SourcePreset } from "@/lib/database-sources";
import { t } from "@/lib/i18n";
import type { ChartKind } from "@/lib/chart-options";
import type { DesktopViewType } from "@/lib/dashboard";
import { listDatabasesAction } from "@/server/actions/linked-database";
import { createPageAction } from "@/server/actions/pages";

const icons = {tasks:CheckCircle2,projects:Folder,documents:FileText,meetings:CalendarDays,courses:GraduationCap,reading:BookOpen};
type Source = {id:string;title:string;icon?:string|null;createdWithLayout?:boolean};
export type SourcePickerProps={
  locale:string;
  workspaceId:string;
  parentId:string|null;
  initialView?:DesktopViewType;
  initialChart?:ChartKind;
  exclude?:string;
  onSelect:(source:Source)=>void | Promise<void | {error:string}>;
  close:()=>void;
  start?: (preset:SourcePreset)=>Promise<Source|{error:string}>;
  openLinks?:boolean;
};

/** Both the inline preview and a full database can attach an existing source.
 * Titles are fetched in the viewer's scope. No rows are copied on linking. */
export function SourcePicker({workspaceId,parentId,locale,initialView="TABLE",initialChart,exclude,onSelect,close,start,openLinks}:SourcePickerProps){
  const zh=locale.startsWith("zh");
  const [links,showLinks]=useState(!!openLinks);
  const [sources,receive]=useState<Source[]>();
  const [busy,setBusy]=useState(false);
  const [more,showMore]=useState(false);
  const [query,search]=useState("");
  const [description,describe]=useState("");
  const [error,report]=useState("");
  const input=useRef<HTMLInputElement>(null);
  const text=useRef<HTMLTextAreaElement>(null);
  const working=useRef(false);
  const heading=links?(zh?"关联已有数据源":"Link to existing data source"):(zh?"新建数据库":"New database");
  const retry=zh?"暂时无法加载，请重试。":"Could not load the source. Try again.";
  useEffect(()=>{
    const frame=requestAnimationFrame(()=>text.current?.focus({preventScroll:true}));
    return ()=>cancelAnimationFrame(frame);
  },[links]);
  useEffect(()=>{
    if(!links)return;
    let live=true;
    listDatabasesAction(workspaceId).then(items=>{
      if(live)receive(items.filter(item=>item.id!==exclude));
    }).catch(()=>{if(live)report(retry);});
    return ()=>{live=false;};
  },[links,workspaceId,exclude,retry]);
  const perform=async(create:()=>Promise<Source|{error:string}>,prompt?:string)=>{
    if(working.current)return;
    working.current=true; setBusy(true);report("");
    try{
      const result=await create();
      if("error" in result){report(result.error);return;}
      const linked=await onSelect(result);
      if(linked){report(linked.error); return;}
      if(prompt)sendChatPrompt((zh?"请按以下要求配置数据库":"Set up the database according to these instructions")+
        " “"+result.title+"” (ID "+result.id+")\n"+prompt);
    }catch{report(retry);}
    finally{working.current=false;setBusy(false);}
  };
  const choose=(preset:SourcePreset,prompt?:string)=>perform(async()=>{
    if(start)return start(preset);
    const title=preset==="empty"?t(locale,"newDatabase"):sourceNames[preset][zh?1:0];
    const result=await createPageAction({workspaceId,parentId,type:"DATABASE",title,
      initialView,initialChart,emptyDatabase:true,sourcePreset:preset});
    return "error" in result?result:{id:result.id,title,createdWithLayout:true};
  },prompt);
  const csv=(file:File)=>perform(async()=>{
    const [{csvToMatrix,matrixToCsv},{buildCreatePlan,suggestPropertyMapping,detectDuplicateHeaders},{importCsvDatabaseAction}]=await Promise.all([
      import("@/lib/serialize"),import("@/lib/csv-mapping"),import("@/server/actions/import"),
    ]);
    if (file.size>10*1024*1024) return {error:zh?"请选择小于 10 MB 的 CSV。":"Choose a CSV smaller than 10 MB."};
    const [header,...rows]=csvToMatrix((await file.text()).replace(/^\uFEFF/,""),",",true);
    if(!header?.length || !rows.length) return {error:zh?"CSV 需要包含表头和数据。":"Include a header and at least one record."};
    const properties=buildCreatePlan(suggestPropertyMapping(header,rows.slice(0,100),[]));
    const names=properties.map(field=>field.name);
    if(detectDuplicateHeaders(names).length)return {error:zh?"请先区分重复的列名称。":"Use unique column names."};
    const title=file.name.replace(/\.csv$/i,"")||sourceNames.empty[zh?1:0];
    const result=await importCsvDatabaseAction({workspaceId,parentId,title,properties,csv:matrixToCsv(names,rows)});
    return "error" in result?result:{id:result.id,title};
  });
  const matches=sources?.filter(item=>item.title.toLowerCase().includes(query.trim().toLowerCase()));
  const submit=()=>{if(description.trim())void choose("empty",description.trim());};
  const suggestions=(Object.keys(icons) as (keyof typeof icons)[]).slice(0,more?undefined:4);
  return <div className="db-source-picker" aria-busy={busy} onKeyDown={e=>{
    if(e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey)return;
    if(!["ArrowDown","ArrowUp"].includes(e.key))return;
    if(e.target===text.current && description)return;
    const choices=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(".db-source-option:not(:disabled)"));
    if(!choices.length)return;
    const index=choices.indexOf(document.activeElement as HTMLButtonElement);
    e.preventDefault();e.stopPropagation();
    choices[index===-1?(e.key==="ArrowUp"?choices.length-1:0):(index+(e.key==="ArrowDown"?1:-1)+choices.length)%choices.length].focus();
  }}>
    <div className="db-settings-head">
      {links && <button className="db-tool focus-ring" type="button" aria-label={zh?"返回":"Back"} onClick={()=>{showLinks(false);report("");}}><ArrowLeft/></button>}
      <strong>{heading}</strong>
      {busy?<Loader2 className="ms-auto animate-spin"/>:
        <button type="button" className="db-tool db-panel-close focus-ring ms-auto" aria-label={zh?"关闭":"Close"} onClick={close}><X/></button>}
    </div>
    {error && <p role="alert">{error}</p>}
    <fieldset disabled={busy}>
      {links?<>
        <input className="db-rule-input" type="search" value={query} autoFocus
          placeholder={zh?"搜索数据源…":"Search data sources…"} aria-label={zh?"搜索数据源":"Search data sources"}
          onChange={e=>search(e.target.value)} onKeyDown={e=>{
            if(e.key==="Enter" && !e.nativeEvent.isComposing && matches?.length){e.preventDefault();void perform(async()=>matches[0]);}
          }}/>
        <div className="db-source-results scrollbar-thin">
          {matches?matches.map(item=><button type="button" className="db-source-option focus-ring" key={item.id}
            onClick={()=>void perform(async()=>item)}>{item.icon?<PageGlyph icon={item.icon}/>:<Database/>}
            <span className="truncate">{item.title||sourceNames.empty[zh?1:0]}</span>
          </button>):!error&&<Loader2 className="mx-auto my-4 animate-spin"/>}
          {matches && !matches.length && <p className="db-rule-help">{zh?"没有找到数据源":"No data sources found"}</p>}
        </div>
      </>:<>
        <div className="db-source-ask">
          <textarea ref={text} aria-label={zh?"描述数据库":"Describe the database"} rows={2}
            value={description} placeholder={zh?"描述你想要创建的内容":"Describe what you want to build"}
            onChange={e=>describe(e.target.value)}
            onKeyDown={e=>{if(e.key==="Enter" && !e.shiftKey && !e.nativeEvent.isComposing){e.preventDefault();submit();}}}/>
          <div><Sparkles/><button type="button" className="focus-ring" disabled={!description.trim()} onClick={submit}
            aria-label={zh?"在 AI 对话中继续":"Continue in AI chat"}><ArrowUp/></button></div>
        </div>
        <button type="button" className="db-source-option focus-ring" onClick={()=>void choose("empty")}>
          <i><Plus/></i>{zh?"新建空数据源":"New empty data source"}</button>
        <input hidden type="file" ref={input} accept=".csv,text/csv" onChange={e=>{
          const file=e.target.files?.[0];e.target.value="";if(file)void csv(file);
        }}/>
        <button type="button" className="db-source-option focus-ring" onClick={()=>input.current?.click()}>
          <Download/>{zh?"导入 CSV":"Import CSV"}</button>
        <p className="db-section-label">{zh?"推荐":"Suggested"}</p>
        {suggestions.map(preset=>{
          const Icon=icons[preset];
          return <button key={preset} className="db-source-option focus-ring" type="button" onClick={()=>void choose(preset)}>
            <i data-preset={preset}><Icon/></i>{sourceNames[preset][zh?1:0]}
          </button>;
        })}
        {!more && <button type="button" className="db-source-option focus-ring db-source-more" onClick={()=>showMore(true)}>
          <Ellipsis/>{zh?"更多模板":"More templates"}</button>}
        <hr/>
        <button type="button" className="db-source-option focus-ring" onClick={()=>{showLinks(true);report("");}}>
          <ArrowUpRight/>{zh?"关联已有数据源":"Link to existing data source"}</button>
      </>}
    </fieldset>
  </div>;
}

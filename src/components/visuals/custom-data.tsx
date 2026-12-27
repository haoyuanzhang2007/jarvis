"use client";

import {useEffect,useMemo,useState,type ReactNode} from "react";
import {Check,ChevronLeft,Database,RefreshCw,Unplug} from "lucide-react";
import {Popover,PopoverContent,PopoverTrigger} from "@/components/ui/popover";
import {useRecentVisits} from "@/components/workspace-pages";
import {customDataAction} from "@/server/actions/linked-database";
import {customDocument} from "@/lib/custom-database-view";
import {MAX_SOURCE} from "@/lib/visuals/spec";
import {dataKey} from "@/lib/visuals/live-chart";
import {waitForRowWrites, watchRowChanges} from "@/lib/row-sync";
import {Picker} from "./database-view";
import {VisualBlock,type VisualProps} from "./visual-block";

type Source = {databaseId:string;fields:string[]};
type Data = Awaited<ReturnType<typeof customDataAction>>;
type RecordSet={key:string;data:Data};
function readSource(input:unknown):Source|null {
  if(!input || typeof input!=="object" || !("databaseId" in input) || !dataKey(input.databaseId))return null;
  const ids="fields" in input && Array.isArray(input.fields) ? input.fields.filter(dataKey):[];
  return {databaseId:input.databaseId,fields:[...new Set(ids)].slice(0,24)};
}

/** Bind at display time. The source editor, copy, undo and export all receive
 * the original program. No database rows go in the ProseMirror document. */
export function CustomData({binding,bind,...props}:VisualProps&{binding:unknown;bind?:(value:Source|null)=>void}){
  const {workspaceId}=useRecentVisits();
  const [open,show]=useState(false);
  const [searching,search]=useState(false);
  const [revision,refresh]=useState(0);
  const selected=readSource(binding);
  const databaseId=selected?.databaseId;
  const fields=selected?.fields.join(",")??"";
  const key=[workspaceId,databaseId,fields].join("/");
  const [loaded,receive]=useState<RecordSet>();
  const data=loaded?.key===key?loaded.data:undefined;
  const zh=props.locale.startsWith("zh");
  const t=(en:string,cn:string)=>zh?cn:en;
  useEffect(()=>{
    if(!workspaceId||!databaseId)return;
    let current=true;
    let seq=0;
    let timer:ReturnType<typeof setTimeout>;
    const read=async()=>{
      const generation=++seq;
      try{
        await waitForRowWrites();
        if(!current||generation!==seq)return;
        const data=await customDataAction(workspaceId,databaseId,fields?fields.split(","):[]);
        if(current && seq===generation)receive({key,data});
      }catch{if(current&&seq===generation)receive({key,data:null});}
    };
    const queue=()=>{
      clearTimeout(timer);
      if(!document.hidden)timer=setTimeout(read,150);
    };
    const off=watchRowChanges((changed,_remote,source)=>{
      if(!source||source===databaseId||changed.includes(databaseId))queue();
    });
    queueMicrotask(()=>{if(current)void read();});
    document.addEventListener("visibilitychange",queue);
    window.addEventListener("focus",queue);
    return ()=>{current=false;clearTimeout(timer);off();window.removeEventListener("focus",queue);document.removeEventListener("visibilitychange",queue);};
  },[workspaceId,databaseId,key,fields,revision]);
  const projection=useMemo(()=>customDocument(props.spec.source,data?.columns??[],data?.records??[]),[data,props.spec.source]);
  const truncated=data&&(data.partial||projection.shown<data.records.length);
  const mode=selected?t("Data source","数据源"):t("Connect data","连接数据源");
  const tools=bind ? <Popover open={open} onOpenChange={value=>{show(value);search(false);}}>
    <PopoverTrigger asChild>
      <button className="visual-tool custom-data-button focus-ring" aria-label={mode} title={mode} type="button">
        <Database/>{data?.title??mode}{data&&" · "+projection.shown+(truncated?"+":"")}
      </button>
    </PopoverTrigger>
    <PopoverContent className="custom-data-menu scrollbar-thin" align="end" sideOffset={4} collisionPadding={12}
      aria-label={mode} onKeyDown={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}
      onCloseAutoFocus={e=>e.preventDefault()}>
      {searching||!selected? <Picker t={t} bind={id=>{bind({databaseId:id,fields:[]});search(false);}}
          cancel={()=>{if(selected)search(false);else show(false);}}/>:
        <>
          <div className="custom-data-head">
            <button type="button" className="focus-ring" onClick={()=>search(true)} title={t("Change source","切换数据源")}>
              <ChevronLeft/><strong>{data?.title??mode}</strong>
            </button>
            <button className="visual-tool focus-ring" type="button" aria-label={t("Refresh","刷新")} onClick={()=>refresh(n=>n+1)}><RefreshCw/></button>
          </div>
          <p>{t("Read-only titles and selected fields are available in window.records and window.columns.","只读标题和勾选字段可通过 window.records 和 window.columns 读取。")}</p>
          {data?.fields.map(field=>{
            const checked=selected.fields.includes(field.id);
            return <button type="button" className="focus-ring" role="checkbox" aria-checked={checked} key={field.id}
              disabled={!checked&&selected.fields.length>=24} onClick={()=>{
                bind({...selected,fields:checked?selected.fields.filter(id=>id!==field.id):[...selected.fields,field.id]});
              }}>
              {field.name}{checked&&<Check/>}
            </button>;
          })}
          {truncated&&<p>{t("Showing the first ","当前显示前 ")+projection.shown+t(" records within the display limit."," 条记录，已达到显示容量。")}</p>}
          <button type="button" className="custom-disconnect focus-ring" onClick={()=>{bind(null);show(false);}}><Unplug/>{t("Disconnect","断开连接")}</button>
        </>}
    </PopoverContent>
  </Popover> : null;
  let status:ReactNode=null;
  if(databaseId && (!workspaceId||data===null))status=t("Data source unavailable","数据源不可用");
  else if(databaseId && data===undefined)status=t("Loading data…","正在读取数据…");
  else if(databaseId && projection.source.length>MAX_SOURCE)status=t("Shorten the source or select fewer fields.","请缩短源码或减少字段数量。");
  return <VisualBlock {...props} localData={{tools,status,source:projection.source.length<=MAX_SOURCE?projection.source:props.spec.source}}/>;
}

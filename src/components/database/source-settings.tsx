"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { ChevronRight, Copy, Eye, EyeOff, ListPlus, Plus, Repeat2, Settings2, Trash2, WandSparkles } from "lucide-react";
import { primaryColumn } from "@/lib/database-primary";
import { canConfigureAutofill, hasAutofill } from "@/lib/property-autofill";
import { type ColumnLayout, reorderColumns, toggleColumnVisibility } from "@/lib/column-layout";
import { isTemplateRecurrence, cadenceLabel } from "@/lib/template-schedule";
import type { EditableTemplate } from "@/lib/template-draft";
import { FieldPicker, OrderedRules } from "./view-rule-controls";
import { PropertyGlyph } from "./view-parts";
import type { DBProperty } from "./database-types";

const BasicAutofill=dynamic(()=>import("./basic-autofill").then(m=>m.BasicAutofill),{ssr:false});
const Scheduler=dynamic(()=>import("./template-schedule-dialog").then(m=>m.TemplateScheduleDialog),{ssr:false});
export type BaseSection="properties"|"fields"|"autofill"|"automations";
export type SourceActions={
  add:(anchor:HTMLButtonElement)=>void;
  configure:(property:DBProperty)=>void;
  duplicate:(property:DBProperty)=>void;
  remove:(property:DBProperty)=>void;
  rename:(id:string,name:string)=>void;
  archive:()=>void;
  templates:EditableTemplate[];
  nest:boolean;
  toggleNest:()=>void;
  locked?:readonly string[];
};

type Props={
  properties: DBProperty[]; section:BaseSection; locale:string;
  layout?:ColumnLayout; onLayoutChange?:(next:ColumnLayout)=>void;
  databasePageId?:string;
  source?: SourceActions;
};
function Visibility({properties,layout,onLayoutChange,locale}:Props) {
  const [query,search]=useState("");
  if(!layout || !onLayoutChange)return null;
  const zh=locale.startsWith("zh");
  const byId=new Map(properties.map(field=>[field.id,field]));
  const title=primaryColumn(properties)?.id;
  const matches=layout.order.filter(id=>byId.get(id)?.name.toLowerCase().includes(query.trim().toLowerCase()));
  const label=zh?"搜索属性…":"Search for a property…";
  return <>
    <input type="search" className="db-rule-input" placeholder={label} aria-label={label}
      value={query} onChange={e=>search(e.currentTarget.value)} autoFocus/>
    {matches.length===0 && <p className="db-section-label">{zh?"没有匹配的属性":"No matching properties"}</p>}
    {[false,true].map(hidden=>{
      const ids=matches.filter(id=>!!layout.hidden[id]===hidden);
      if(!ids.length)return null;
      const toggle=hidden?(zh?"显示":"Show"):(zh?"隐藏":"Hide");
      return <div className="db-visibility" key={String(hidden)}>
        <div className="db-section-label">{hidden?(zh?"已隐藏":"Hidden"):(zh?"视图中显示":"Shown in view")}
          <button type="button" className="focus-ring" disabled={!ids.some(id=>id!==title)} onClick={()=>{
            const next={...layout.hidden};
            for(const id of ids)if(id!==title){
              if(hidden)delete next[id];
              else next[id]=true;
            }
            onLayoutChange({...layout,hidden:next});
          }}>{hidden?(zh?"全部显示":"Show all"):(zh?"全部隐藏":"Hide all")}</button>
        </div>
        <OrderedRules ids={ids} zh={zh} move={(from,to)=>onLayoutChange(reorderColumns(layout,ids[from],ids[to]))}
          label={i=>byId.get(ids[i])!.name}>
          {i=>{
            const property=byId.get(ids[i])!;
            const primary=property.id===title;
            return <button type="button" className="db-property-toggle focus-ring" disabled={primary}
              aria-label={toggle+" "+property.name} aria-pressed={!hidden}
              onClick={()=>onLayoutChange(toggleColumnVisibility(layout,property.id))}>
              <PropertyGlyph type={property.type}/><span className="truncate">{property.name}</span>
              {hidden?<EyeOff className="ms-auto"/>:<Eye className="ms-auto"/>}
            </button>;
          }}
        </OrderedRules>
      </div>;
    })}
  </>;
}

export function SourceSettings(props:Props){
  const {source,locale,databasePageId,section,properties}=props;
  const [selected,select]=useState("");
  const [autofill,fill]=useState("");
  const [schedule,editSchedule]=useState("");
  const zh=locale.startsWith("zh");
  const supplying=section==="autofill" || section==="automations";
  const editable=properties.filter(p=>!source?.locked?.includes(p.id));
  const fields=editable.filter(p=>canConfigureAutofill(p) || p.type==="AI_AUTOFILL");
  const field=editable.find(p=>p.id===selected);
  const primary=field?.id===primaryColumn(properties)?.id;
  const target=fields.find(p=>p.id===autofill);
  const template=source?.templates.find(item=>item.id===schedule);
  if(section==="properties") return <Visibility {...props}/>;
  if(!source)return null;
  const pick=(p:DBProperty)=>{
    if(!supplying)select(p.id);
    else if(p.type==="AI_AUTOFILL")source.configure(p);
    else fill(p.id);
  };
  const add=<button type="button" className="db-settings-link db-rule-add focus-ring" onClick={e=>source.add(e.currentTarget)}>
    <Plus/>{zh?"新建属性":"New property"}</button>;
  return <>
    {section==="automations" && <>
      <p className="db-section-label">{zh?"重复创建页面":"Repeating templates"}</p>
      {source.templates.map(t=><button type="button" className="db-settings-link focus-ring" key={t.id}
        onClick={()=>editSchedule(t.id)}>
        <Repeat2/><span className="db-field-name truncate">{t.name}</span>
        <span className="ms-auto shrink-0">{isTemplateRecurrence(t.recurrence)?
          t.paused?(zh?"已暂停":"Paused"):cadenceLabel(t.recurrence,locale):(zh?"关闭":"Off")}</span><ChevronRight/>
      </button>)}
      {!source.templates.length && <p className="db-rule-help">{zh?"在「新建」下拉菜单中创建模板，即可设置重复周期。":"Create a template from the New menu to choose a schedule."}</p>}
      <hr/>
      <p className="db-section-label">{zh?"页面创建或更新时":"When a page is created or edited"}</p>
      {fields.filter(p=>canConfigureAutofill(p)).map(p=><button type="button" key={p.id}
        className="db-settings-link focus-ring" onClick={()=>pick(p)}>
        <WandSparkles/><span className="db-field-name truncate">{p.name}</span>
        <span className="ms-auto">{hasAutofill(p)?(zh?"编辑":"Edit"):(zh?"设置":"Set up")}</span><ChevronRight/>
      </button>)}
      {add}
    </>}
    {(section==="autofill" || section==="fields") && !field && <>
      {supplying && <p className="db-rule-help">{zh?"选择要自动填充的文本、单选或多选属性。":"Choose a text, select, or multi-select property to fill with AI."}</p>}
      <FieldPicker properties={supplying?fields:editable} pick={pick} label={zh?"搜索属性…":"Search for a property…"} zh={zh}
        extra={<><hr/>{add}</>}/>
    </>}
    {field && <>
      <input key={field.id} className="db-rule-input" aria-label={zh?"属性名称":"Property name"}
        defaultValue={field.name} maxLength={100} autoFocus
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return;
          if(e.key==="Escape"){
            e.preventDefault();e.stopPropagation();e.currentTarget.value=field.name;select("");
          }
          if(e.key==="Enter")e.currentTarget.blur();
        }}
        onBlur={e=>{
          const name=e.currentTarget.value.trim();
          if(name && name!==field.name)source.rename(field.id,name);
          else e.currentTarget.value=field.name;
        }}/>
      <button type="button" className="db-settings-link focus-ring" onClick={()=>select("")}>
        <ListPlus/>{zh?"所有属性":"All properties"}<ChevronRight className="ms-auto"/>
      </button>
      {!primary && <>
        <button type="button" className="db-settings-link focus-ring" onClick={()=>source.configure(field)}>
          <Settings2/>{zh?"编辑属性":"Edit property"}<ChevronRight className="ms-auto"/>
        </button>
        {canConfigureAutofill(field)&&<button type="button" className="db-settings-link focus-ring" onClick={()=>fill(field.id)}>
          <WandSparkles/>{zh?"AI 自动填充":"AI Autofill"}<ChevronRight className="ms-auto"/>
        </button>}
        <hr/>
        <button type="button" className="db-settings-link focus-ring" onClick={()=>{source.duplicate(field);select("");}}>
          <Copy/>{zh?"创建副本":"Duplicate"}
        </button>
        <button type="button" className="db-settings-link focus-ring db-destructive" onClick={()=>source.remove(field)}>
          <Trash2/>{zh?"删除属性":"Delete property"}
        </button>
      </>}
    </>}
    {target && <BasicAutofill databaseId={databasePageId} property={target} locale={locale} onClose={()=>fill("")}
      onOptions={()=>{fill("");source.configure(target);}}/>}
    {template && <Scheduler locale={locale} template={template} open onOpenChange={open=>{if(!open)editSchedule("");}}/>}
  </>;
}

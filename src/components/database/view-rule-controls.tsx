"use client";

import { Check, ChevronDown, GripVertical, Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { operatorsFor, type FilterOperator } from "@/lib/database-query";
import { needsFilterValue, operatorNames } from "@/lib/view-rules";
import { useSlotMove } from "./use-pointer-move";
import type { DBProperty } from "./database-types";
import { PropertyGlyph } from "./view-parts";

export function FieldPicker({properties, label, pick, extra, leading, current, zh}:{
  properties:DBProperty[];
  label:string;
  pick:(property:DBProperty)=>void;
  extra?: ReactNode;
  leading?: ReactNode;
  current?:string|null;
  zh:boolean;
}) {
  const [query,search]=useState("");
  const list=useRef<HTMLDivElement>(null);
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    const frame=requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
    return ()=>cancelAnimationFrame(frame);
  },[]);
  const hits=properties.filter(p=>p.name.toLowerCase().includes(query.trim().toLowerCase()));
  return <div ref={list} className="db-rule-picker" onKeyDown={e=>{
    if(e.nativeEvent.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const items=Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")??[]);
    if(!items.length)return;
    const index=items.indexOf(document.activeElement as HTMLButtonElement);
    if(e.key==="Enter" && index<0){
      e.preventDefault();
      (list.current?.querySelector<HTMLButtonElement>("[data-field-id]")??items[0]).click();
    } else if(e.key==="ArrowDown" || e.key==="ArrowUp"){
      e.preventDefault();
      const next=index<0 ? (e.key==="ArrowUp"?items.length-1:0) : (index+(e.key==="ArrowUp"?-1:1)+items.length)%items.length;
      items[next].focus();
    } else if(e.key==="Escape" && query){
      e.preventDefault();
      e.stopPropagation();
      search("");input.current?.focus();
    }
  }}>
    <input className="db-rule-input" ref={input} placeholder={label} aria-label={label}
      value={query} onChange={e=>search(e.target.value)} />
    {!query && leading}
    {hits.map(p=><button type="button" key={p.id} data-field-id={p.id}
       className="db-settings-link focus-ring" onClick={()=>pick(p)}>
       <PropertyGlyph type={p.type}/><span className="db-field-name truncate">{p.name}</span>
       {p.id===current && <Check className="ms-auto"/>}
    </button>)}
    {hits.length===0 && <p className="db-section-label">{zh?"没有匹配的属性":"No matching properties"}</p>}
    {!query && extra}
  </div>;
}

type RuleOption={id:string; name:string; icon?:ReactNode};
export function RuleSelect({label, options, value, change, testId}:{
  label:string; options:RuleOption[]; value:string; change:(value:string)=>void; testId?:string;
}) {
  const chosen=options.find(item=>item.id===value);
  return <DropdownMenu modal={false}>
    <DropdownMenuTrigger asChild>
      <button type="button" className="db-rule-select focus-ring" aria-label={label} data-testid={testId}>
        {chosen?.icon}<span className="truncate">{chosen?.name || value || label}</span><ChevronDown/>
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="db-rule-options scrollbar-thin" onCloseAutoFocus={e=>e.preventDefault()}>
      {options.map(item=><DropdownMenuItem key={item.id} onSelect={()=>change(item.id)}>
        {item.icon}<span className="truncate">{item.name}</span>
        {item.id===value && <Check className="ms-auto"/>}
      </DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function fieldOptions(fields:DBProperty[]){
  return fields.map(p=>({id:p.id,name:p.name,icon:<PropertyGlyph type={p.type}/>}));
}

/** The same pointer and keyboard reorder semantics as the view tabs.
 * Only the handle starts a drag. Inputs inside a rule stay selectable. */
export function OrderedRules({ids, move, label, remove, children, zh}:{
  ids:string[];
  move:(from:number,to:number)=>void;
  label:(index:number)=>string;
  remove?:(index:number)=>void;
  children:(index:number)=>ReactNode;
  zh:boolean;
}) {
  const container=useRef<HTMLDivElement>(null);
  const group=useId();
  const drag=useSlotMove(container,'[data-rule-row="'+group+'"]',ids,(from,to)=>move(ids.indexOf(from),ids.indexOf(to)));
  return <div ref={container} className="db-rule-order">
    {ids.map((id,i)=><div className="db-rule-row" key={id} data-rule-row={group} data-flip-id={id}
      data-over={drag.over===id?(i<ids.indexOf(drag.drag)?"before":"after"):undefined}>
      <button type="button" className="db-rule-grip focus-ring" aria-label={(zh?"移动 ":"Move ")+label(i)}
        disabled={ids.length<2}
        onPointerDown={e=>drag.grab(e,id)}
        onKeyDown={e=>{
          if(e.key!=="ArrowDown" && e.key!=="ArrowUp")return;
          e.preventDefault();
          const target=i+(e.key==="ArrowUp"?-1:1);
          if(target>=0 && target<ids.length)move(i,target);
        }}><GripVertical/></button>
      <div className="db-rule-content">{children(i)}</div>
      {remove && <button type="button" className="db-tool focus-ring db-rule-remove"
        aria-label={(zh?"删除 ":"Remove ")+label(i)} onClick={()=>remove(i)}><X/></button>}
    </div>)}
  </div>;
}

export function RuleAdd({label, click}:{label:string;click:()=>void}){
  return <button type="button" className="db-settings-link db-rule-add focus-ring" onClick={click}><Plus/>{label}</button>;
}

export function conditionOptions(field:DBProperty,zh:boolean){
  return operatorsFor(field.type).map(item=>({id:item.value,name:zh?operatorNames[item.value]:item.label}));
}

export function ConditionValue({field, operator, value, change, zh}:{
  field:DBProperty; operator:FilterOperator; value?:string; change:(next:string)=>void; zh:boolean;
}) {
  if(!needsFilterValue(operator))return null;
  if(field.config?.options?.length && ["contains","does_not_contain","is","is_not"].includes(operator)) {
    const options=Array.from(new Set(field.config.options.map(x=>x.name)));
    return <RuleSelect label={zh?"选择选项":"Select an option"} value={value??""}
      options={options.map(name=>({id:name,name}))} change={change} testId="filter-value"/>;
  }
  return <RuleInput value={value??""} zh={zh} change={change}
    type={field.type==="DATE"?"date":field.type==="NUMBER" && ["lt","gt","lte","gte"].includes(operator)?"number":"text"}/>;
}

/** Persist after a typing pause or on blur/Enter, not on every keystroke. */
function RuleInput({value,change,type,zh}:{value:string;change:(value:string)=>void;type:string;zh:boolean}){
  const timer=useRef(0);
  const input=useRef<HTMLInputElement>(null);
  const [draft,set]=useState(value);
  useEffect(()=>{
    if(document.activeElement!==input.current) set(value);
  },[value]);
  useEffect(()=>()=>window.clearTimeout(timer.current),[]);
  const commit=(next:string)=>{
    window.clearTimeout(timer.current);
    if (next!==value) change(next);
  };
  return <input type={type} className="db-rule-input" ref={input} value={draft} data-testid="filter-value"
    placeholder={zh?"输入值…":"Type a value…"} aria-label={zh?"筛选值":"Filter value"}
    onBlur={e=>commit(e.currentTarget.value)}
    onChange={e=>{
      const next=e.currentTarget.value;
      set(next);
      window.clearTimeout(timer.current);
      if(!(e.nativeEvent as InputEvent).isComposing)timer.current=window.setTimeout(()=>commit(next),350);
    }}
    onCompositionEnd={e=>commit(e.currentTarget.value)}
    onKeyDown={e=>{
      if(e.nativeEvent.isComposing)return;
      if(e.key==="Enter"){e.preventDefault();e.currentTarget.blur();}
      if(e.key==="Escape" && draft!==value){
        e.preventDefault();e.stopPropagation();window.clearTimeout(timer.current);set(value);
      }
    }} />;
}

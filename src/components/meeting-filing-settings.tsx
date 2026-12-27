"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { filingSources, RULE_LIMIT, type FilingRule, type MeetingFiling } from "@/lib/meeting-filing";
import { getMeetingCreationOptions } from "./meeting-preferences";
import { useWorkspacePages } from "./workspace-pages";
import { SettingsPageChoice } from "./settings-page-choice";
import { Switch } from "./ui/switch";

type Props={
  locale:string;workspaceId:string;rules:FilingRule[];
  save:(patch:Partial<MeetingFiling>)=>boolean;
};

export function MeetingFilingRules({locale,workspaceId,rules,save}:Props){
  const zh=locale.startsWith("zh");
  const pages=useWorkspacePages();
  const [draft,edit]=useState<FilingRule>();
  const sources:Record<FilingRule["source"],string>={
    any:zh?"所有会议":"Any meeting",
    new:zh?"直接新建":"New meeting",
    event:zh?"日历活动":"Calendar event",
    import:zh?"导入的会议":"Imported meeting",
  };
  const addRule=(
    <button className="filing-add" disabled={rules.length>=RULE_LIMIT} type="button" onClick={()=>edit({
      id:crypto.randomUUID(),source:"any",contains:"",enabled:true,databaseId:""
    })}>
      <Plus size={15}/>{zh?"添加规则":"Add rule"}
    </button>
  );
  const swap=(i:number,to:number)=>{
    const next=[...rules];
    [next[i],next[to]]=[next[to],next[i]];
    save({rules:next});
  };
  const remove=(rule:FilingRule,i:number)=>{
    if(!save({rules:rules.filter(item=>item.id!==rule.id)}))return;
    toast(zh?"已删除归档规则":"Filing rule deleted",{
      action:{label:zh?"撤销":"Undo",onClick:()=>{
        const next=getMeetingCreationOptions(workspaceId).filing?.rules??[];
        if(next.some(item=>item.id===rule.id))return;
        next.splice(Math.min(i,next.length),0,rule);
        save({rules:next});
      }}
    });
  };
  const name=zh?"目标数据库":"Destination database";
  return <section className="settings-section filing-rules" data-setting="rules">
    <header>
      <div>
        <h2>{zh?"你的归档规则":"Your filing rules"}</h2>
        <p>{rules.length?
          (zh?"按顺序应用第一条匹配的规则。更改仅影响新会议。":"The first matching rule applies to new meetings only."):
          (zh?"将特定会议保存到其他数据库。":"Send specific meetings to a database other than your default.")}</p>
      </div>
      {!!rules.length&&!draft&&addRule}
    </header>
    {draft?<form className="filing-form" onSubmit={e=>{
      e.preventDefault();
      if(!pages.has(draft.databaseId))return;
      const next=rules.some(item=>item.id===draft.id)?
        rules.map(item=>item.id===draft.id?draft:item):[...rules,draft];
      if(save({rules:next}))edit(undefined);
    }} onKeyDown={e=>{
      if(e.key==="Escape"&&!e.defaultPrevented&&!e.nativeEvent.isComposing){
        e.preventDefault();e.stopPropagation();edit(undefined);
      }
    }}>
      <label className="settings-choice">
        {zh?"会议来源":"Meeting source"}
        <select value={draft.source} onChange={e=>{
          const source=filingSources.find(v=>v===e.target.value);
          if(source)edit({...draft,source});
        }}>{filingSources.map(value=><option key={value} value={value}>{sources[value]}</option>)}</select>
      </label>
      <label className="settings-choice">
        {zh?"标题包含":"Title contains"}
        <input placeholder={zh?"任意标题":"Any title"} maxLength={96}
          value={draft.contains} onChange={e=>edit({...draft,contains:e.target.value})}/>
      </label>
      <div className="settings-choice">{name}
        <SettingsPageChoice label={name} locale={locale} databasesOnly
          placeholder={zh?"选择数据库":"Select a database"}
          value={draft.databaseId||null} onSelect={databaseId=>edit({...draft,databaseId:databaseId??""})}/>
      </div>
      <footer>
        <button type="button" onClick={()=>edit(undefined)} className="ai-pref-action">{zh?"取消":"Cancel"}</button>
        <button className="filing-add" type="submit" disabled={!pages.has(draft.databaseId)}>{zh?"保存规则":"Save rule"}</button>
      </footer>
    </form>:rules.length?<ol>{rules.map((item,i)=>{
      const page=pages.get(item.databaseId);
      const title=sources[item.source]+(item.contains?' · “'+item.contains+'”':'');
      const action=(name:string,icon:React.ReactNode,run:()=>void,disabled=false)=>
        <button type="button" className="shell-icon" onClick={run} title={name} aria-label={name} disabled={disabled}>{icon}</button>;
      return <li className="settings-choice" key={item.id}>
        <button className="filing-target" type="button" onClick={()=>edit(item)} title={zh?"编辑规则":"Edit rule"}>
          <span className="truncate">{title}</span>
          <span className="truncate" data-missing={!page||undefined}>
            {page?page.title||(zh?"无标题":"Untitled"):(zh?"目标数据库不可用，请重新选择":"Database unavailable. Choose a destination.")}
          </span>
        </button>
        <div className="filing-actions">
          {action(zh?"上移":"Move up",<ArrowUp/>,()=>swap(i,i-1),i===0)}
          {action(zh?"下移":"Move down",<ArrowDown/>,()=>swap(i,i+1),i===rules.length-1)}
          {action(zh?"删除规则":"Delete rule",<Trash2/>,()=>remove(item,i))}
          <Switch size="sm" checked={item.enabled} aria-label={title} onCheckedChange={enabled=>save({
            rules:rules.map(r=>r.id===item.id?{...r,enabled}:r)
          })}/>
        </div>
      </li>;
    })}</ol>:<div className="filing-empty">
      <div className="filing-illustration" aria-hidden="true">
        {["#bc7ef0","#ed9748","#639ef8"].map(color=>
          <div key={color} style={{color}}><i/><i/></div>)}
      </div>
      <strong>{zh?"自动归档会议记录":"File your notes automatically"}</strong>
      <p>{zh?"按会议来源或标题匹配，自动保存到指定的数据库。":"Match meetings by source or title and save them to the right database."}</p>
      {addRule}
    </div>}
  </section>;
}

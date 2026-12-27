"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { CODE_LANGUAGES, findCodeLanguage } from "@/lib/code-languages";
import { t } from "@/lib/i18n";

const sorted=CODE_LANGUAGES.slice().sort((a,b)=>a.value==="plaintext"?-1:b.value==="plaintext"?1:a.label.localeCompare(b.label,"en"));

/** Shared by the in-block trigger and the Language submenu. */
export function CodeLanguageMenu({language,locale,onChange}:{
  language:string; locale:string; onChange:(value:string)=>void;
}){
  const [filter,setFilter]=useState("");
  const items=useRef<HTMLDivElement>(null);
  const search=useRef<HTMLInputElement>(null);
  const zh=locale.startsWith("zh");
  const current=findCodeLanguage(language)?.value??"plaintext";
  const q=filter.trim().toLowerCase();
  const list=q?sorted.filter(item=>[item.label,item.value,...(item.aliases??[]),...(item.value==="plaintext"?["纯文本"]:[])].some(key=>key.toLowerCase().includes(q))):sorted;
  useLayoutEffect(()=>{
    const frame=requestAnimationFrame(()=>{
      search.current?.focus({preventScroll:true});
      const root=items.current;
      const selected=root?.querySelector<HTMLElement>("[data-current]");
      if(root)root.scrollTop=!q&&selected?Math.max(0,selected.offsetTop-(root.clientHeight-selected.clientHeight)/2):0;
    });
    return ()=>cancelAnimationFrame(frame);
  },[q]);
  return <>
    <div className="code-menu-search">
      <input ref={search} placeholder={zh?"搜索语言…":"Search for a language…"} aria-label={t(locale,"codeFilterLanguages")}
        value={filter} onChange={e=>setFilter(e.target.value)}
        onKeyDown={event=>{
          if(event.key==="Escape"&&!event.nativeEvent.isComposing)return;
          event.stopPropagation();
          if(event.nativeEvent.isComposing||event.keyCode===229||!["ArrowDown","ArrowUp","Enter"].includes(event.key))return;
          event.preventDefault();
          const choices=items.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
          if(!choices?.length)return;
          if(event.key==="Enter"){
            (!q?items.current?.querySelector<HTMLElement>("[data-current]")??choices[0]:choices[0]).click();
          }else{
            const first=event.key==="ArrowUp"?choices.length-1:0;
            (!q?items.current?.querySelector<HTMLElement>("[data-current]")??choices[first]:choices[first]).focus();
          }
        }}/>
    </div>
    <div ref={items} className="code-menu-items scrollbar-thin">
      {list.map(option=><DropdownMenuItem key={option.value} data-current={option.value===current?"":undefined}
        onSelect={()=>onChange(option.value)}>
        {zh&&option.value==="plaintext"?"纯文本":option.label}
        {option.value===current&&<Check size={16}/>}
      </DropdownMenuItem>)}
      {!list.length&&<p role="status">{t(locale,"codeNoMatches")}</p>}
    </div>
  </>;
}

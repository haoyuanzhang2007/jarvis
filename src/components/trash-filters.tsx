"use client";

import {useRef,useState} from "react";
import {Calendar,Check,ChevronDown,File,Folder} from "lucide-react";
import {desktopLabel} from "@/lib/desktop-locale";
import {trashKey,type TrashFilter} from "@/lib/sidebar-trash";
import {Popover,PopoverTrigger,PopoverContent} from "./ui/popover";
import {DropdownMenu,DropdownMenuTrigger,DropdownMenuItem,DropdownMenuContent} from "./ui/dropdown-menu";

const pageSize=80;
function LocationFilter({parents,locale,value,change}:{
 parents:[string,string][];locale:string;value:string;change:(value:string)=>void
}){
 const [term,search]=useState("");
 const [open,toggle]=useState(false);
 const [count,more]=useState(pageSize);
 const input=useRef<HTMLInputElement>(null);
 const t=(s:string)=>desktopLabel(locale,s);
 const title=parents.find(([id])=>id===value)?.[1];
 const needle=trashKey(term);
 const matching=needle?parents.filter(([,name])=>trashKey(name).includes(needle)):parents;
 const choose=(id:string)=>{change(id);toggle(false)};
 return <Popover open={open} onOpenChange={next=>{toggle(next);if(next){search("");more(pageSize)}}}>
    <PopoverTrigger asChild><button className="focus-ring" data-active={!!title||undefined} aria-label={t("In")}>
      <Folder/><span className="truncate">{title||t("In")}</span><ChevronDown/>
    </button></PopoverTrigger>
    <PopoverContent className="side-picker trash-location" align="start" aria-label={t("In")}
      onOpenAutoFocus={event=>{event.preventDefault();input.current?.focus()}}>
       <input ref={input} aria-label={t("Search pages")} placeholder={t("Search pages")} value={term}
         onChange={e=>{search(e.currentTarget.value);more(pageSize)}} onKeyDown={e=>{
           if(e.nativeEvent.isComposing)return;
           if(e.key==="Enter"&&matching.length&&needle){e.preventDefault();choose(matching[0][0])}
           if(e.key==="ArrowDown"){e.preventDefault();e.currentTarget.parentElement?.querySelector("button")?.focus()}
         }}/>
       <div className="side-picker-list scrollbar-thin">
        {!needle&&<button className="focus-ring" onClick={()=>choose("")}><Folder/>{t("All locations")}{!value&&<Check className="ms-auto"/>}</button>}
        {matching.slice(0,count).map(([id,name])=><button key={id} className="focus-ring" onClick={()=>choose(id)}>
          <File/><span className="truncate">{name}</span>{value===id&&<Check className="ms-auto"/>}
        </button>)}
        {matching.length>count&&<button className="focus-ring" onClick={()=>more(n=>n+pageSize)}>{t("Show more")}</button>}
        {!matching.length&&needle&&<p>{t("No results")}</p>}
       </div>
     </PopoverContent>
 </Popover>;
}

export function TrashFilters({filter,parents,locale,update}:{
  filter:TrashFilter; parents:[string,string][]; locale:string; update:(change:Partial<TrashFilter>)=>void
}) {
 const label=(key:string)=>desktopLabel(locale,key);
 const filters=[
   {key:"days",icon:Calendar,title:label("Date deleted"),choices:[["0",label("Any time")],["1",label("Past 24 hours")],["7",label("Past week")],["30",label("Past month")]]},
   {key:"parent",icon:Folder,title:label("In"),choices:[]},
   {key:"kind",icon:File,title:label("Type"),choices:[["",label("All types")],["PAGE",label("Pages")],["DATABASE",label("Databases")]]},
 ] as const;
 return (
    <div className="trash-filters">
      {filters.map(({key,title,icon:Icon,choices})=>{
        if(key==="parent")return <LocationFilter key={key} parents={parents} locale={locale} value={filter.parent} change={parent=>update({parent})}/>;
        const active=String(filter[key]);
        const value=filter[key]&&choices.find(([id])=>id===active)?.[1];
        return <DropdownMenu key={key} modal={false}>
          <DropdownMenuTrigger asChild><button className="focus-ring" data-active={!!value||undefined} aria-label={title}><Icon/><span className="truncate">{value||title}</span><ChevronDown/></button></DropdownMenuTrigger>
          <DropdownMenuContent className="side-options trash-options" align="start">
            {choices.map(([id,name])=><DropdownMenuItem key={id} onSelect={()=>update({[key]:key==="days"?Number(id):id})}>
              <span className="truncate">{name}</span>{id===active&&<Check className="ms-auto"/>}
            </DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>;
      })}
    </div>
 );
}

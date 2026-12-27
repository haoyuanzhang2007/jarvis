"use client";

import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import type { Editor } from "@tiptap/react";
import {Carrot, CheckCircle2, Clock3, Flag, Grid2X2, Leaf, Lightbulb, Plane, Plus, PlusCircle, Smile, Trash2, Volleyball} from "lucide-react";
import {toast} from "sonner";
import {useEmojiFrecency} from "@/components/ui/emoji-picker";
import {emojiCandidates} from "@/lib/emoji";
import {choices,recentEmoji,type Entry} from "@/lib/emoji-catalogue";
import {emojiTones,withEmojiTone} from "@/lib/emoji-tone";
import {type CustomEmoji} from "@/lib/custom-emoji";
import {EmojiUpload} from "../emoji-upload";
import {type listEmojiAction,storeEmojiAction,removeEmojiAction} from "@/server/actions/workspace-emoji";

const columns=12;
const rowHeight=32;
const icons=[Smile,Leaf,Carrot,Volleyball,Plane,Lightbulb,CheckCircle2,Flag,Grid2X2];
const categories=[["People","人物"],["Nature","自然"],["Food","食物"],["Activity","活动"],["Travel","旅行"],["Objects","物品"],["Symbols","符号"],["Flags","旗帜"],["Custom","自定义"]];
const groups=[[0,1],[2],[3],[5],[4],[6],[7],[8]].map(indices=>indices.flatMap(i=>choices[i]?.items??[]));
const all=groups.flat();
type Option = Entry & {custom?:CustomEmoji};
type Row={label?:string;start:number;category:number;items:Option[]};

export function EmojiSuggestions({source,editor,workspaceId,locale,query,insert,close}:{
  source:ReturnType<typeof listEmojiAction>;editor:Editor;workspaceId:string;locale:string;query:string;insert:(item:string|CustomEmoji)=>void;close:()=>void;
}){
  const zh=locale.startsWith("zh");
  const {recent,record}=useEmojiFrecency({storageKey:"latent:inline-emoji:"+workspaceId,limit:columns});
  const [custom,setCustom]=useState<CustomEmoji[]>([]);
  const [editable,setEditable]=useState(false);
  const [upload,showUpload]=useState(false);
  const [menu,setMenu]=useState<{item:CustomEmoji;x:number;y:number}|null>(null);
  const [active,setActive]=useState(0);
  const [top,setTop]=useState(0);
  const grid=useRef<HTMLDivElement>(null);
  const [skin]=useState(()=>{
    try{return emojiTones.find(t=>t===localStorage.getItem("latent:emoji-tone:"+workspaceId))??"";}
    catch{return "";}
  });
  useEffect(()=>{
    let current=true;
    void source.then(result=>{
      if(current){setCustom(result.items);setEditable(result.edit);}
    },()=>{if(current)setEditable(false);});
    return ()=>{current=false;};
  },[source]);
  useLayoutEffect(()=>{
    if(!menu)return;
    const dismiss=(event:Event)=>{
      if(!(event.target instanceof Element&&event.target.closest(".inline-emoji-menu")))setMenu(null);
    };
    document.addEventListener("pointerdown",dismiss,true);
    window.addEventListener("resize",dismiss);
    return ()=>{
      document.removeEventListener("pointerdown",dismiss,true);
      window.removeEventListener("resize",dismiss);
    };
  },[menu]);
  const {rows,options}=useMemo(()=>{
    const rows:Row[]=[];
    const options:Option[]=[];
    const group=(items:Option[],category:number,label?:string)=>{
      if(items.length&&label)rows.push({start:options.length,label,category,items:[]});
      for(let i=0;i<items.length;i+=columns){
        const part=items.slice(i,i+columns);
        rows.push({items:part,start:options.length,category});
        options.push(...part);
      }
    };
    const local=custom.map(item=>({custom:item,label:item.name,value:item.src,terms:item.name}));
    if(query){
      const term=query.toLowerCase();
      const matches:Option[]=local.filter(item=>item.terms.includes(term));
      const direct=emojiCandidates(term,80).flatMap(({emoji})=>recentEmoji(emoji)??[]);
      const hits=all.filter(item=>item.terms.includes(term.replaceAll("_"," "))||item.terms.includes(term));
      const seen=new Set<string>();
      for(const item of [...direct,...hits]){
        if(!seen.has(item.value))matches.push(item);
        seen.add(item.value);
      }
      group(matches,-1);
    }else{
      group(recent.flatMap(value=>recentEmoji(value)??[]),-1,zh?"最近使用":"Recent");
      groups.forEach((items,i)=>group(items,i,categories[i][zh?1:0]));
      group(local,8,categories[8][zh?1:0]);
    }
    return {rows,options};
  },[query,zh,recent,custom]);
  const reset=useCallback(()=>{
    if(grid.current)grid.current.scrollTop=0;
    setTop(0);setActive(0);setMenu(null);
  },[]);
  useLayoutEffect(reset,[query,reset]);
  const choose=useCallback((item:Option)=>{
    if(item.custom)return insert(item.custom);
    const value=withEmojiTone(item.value,skin,item.supportsTone);
    record(value);insert(value);
  },[insert,skin,record]);
  const ensure=(index:number)=>{
    const scroller=grid.current;
    if(!scroller)return;
    const offset=rows.findIndex(row=>index>=row.start&&index<row.start+row.items.length)*rowHeight;
    if(offset<scroller.scrollTop)scroller.scrollTop=offset;
    else if(offset+rowHeight>scroller.scrollTop+scroller.clientHeight)scroller.scrollTop=offset+rowHeight-scroller.clientHeight;
    setActive(index);
  };
  useLayoutEffect(()=>{
    const onKey=(event:KeyboardEvent)=>{
      if(upload||event.defaultPrevented||event.isComposing||event.keyCode===229||editor.isDestroyed||editor.view.composing||event.metaKey||event.ctrlKey||event.altKey||!(event.target instanceof Node)||!editor.view.dom.contains(event.target))return;
      if(menu){
        setMenu(null);
        if(["Escape","Enter","Tab"].includes(event.key)){
          event.preventDefault();event.stopImmediatePropagation();
          if(event.key==="Enter")void remove(menu.item);
          return;
        }
      }
      const move:Record<string,number>={ArrowRight:1,ArrowLeft:-1,ArrowDown:columns,ArrowUp:-columns};
      const select=event.key==="Enter"||event.key==="Tab";
      if(!select && !(event.key in move)&&event.key!=="Escape")return;
      if(!options.length&&event.key!=="Escape"){close();return;}
      event.preventDefault();event.stopImmediatePropagation();
      if(event.key==="Escape")return close();
      if(select)return choose(options[Math.min(active,options.length-1)]);
      const pos=rows.findIndex(row=>active>=row.start&&active<row.start+row.items.length);
      if(pos>=0&&Math.abs(move[event.key])===columns){
        const step=move[event.key]>0?1:-1;
        let next=pos+step;
        while(rows[next]?.label)next+=step;
        if(rows[next])ensure(rows[next].start+Math.min(active-rows[pos].start,rows[next].items.length-1));
      }else ensure(Math.min(options.length-1,Math.max(0,active+move[event.key])));
    };
    window.addEventListener("keydown",onKey,true);
    return ()=>window.removeEventListener("keydown",onKey,true);
  });
  const go=(category:number)=>{
    const row=rows.findIndex(r=>r.category===category);
    if(row===-1||!grid.current)return;
    grid.current.scrollTop=row*rowHeight;
    setActive(rows[row].start);
  };
  const remove=async(item:CustomEmoji)=>{
    try{
      if(!await removeEmojiAction(workspaceId,item))throw new Error();
      setCustom(items=>items.filter(row=>row.name!==item.name));
      setActive(0);
      toast(zh?"已从表情库移除":"Removed from emoji picker",{action:{
        label:zh?"撤销":"Undo",onClick:()=>void storeEmojiAction(workspaceId,item).then(result=>{
          if(result.item)setCustom(prev=>[item,...prev]);else toast.error(zh?"恢复失败":"Unable to restore emoji");
        }).catch(()=>toast.error(zh?"恢复失败":"Unable to restore emoji")),
      }});
    }catch{toast.error(zh?"无法移除此表情":"Unable to remove emoji");}
  };
  const here=rows[Math.floor(top/rowHeight)]?.category;
  const first=Math.max(0,Math.floor(top/rowHeight)-2);
  const rendered=rows.slice(first,first+15);
  const extraRow=query&&editable&&rows.at(-1)?.items.length===columns;
  const height=Math.max(rowHeight,(rows.length+(extraRow?1:0))*rowHeight);
  const add=<button type="button" className="emoji-add focus-ring" aria-label={zh?"添加自定义表情":"Add custom emoji"} title={zh?"添加自定义表情":"Add custom emoji"}
    onClick={()=>showUpload(true)}>{query?<Plus size={16}/>:<PlusCircle size={19}/>}</button>;
  return <>
    <div className="article-emoji-grid scrollbar-thin" role="listbox" ref={grid} aria-label={zh?"表情":"Emoji"}
      style={{height:query?height:300}}
      onScroll={event=>{setTop(event.currentTarget.scrollTop);setMenu(null);}}>
      <div style={{height,paddingTop:first*rowHeight}}>
        {rendered.map((row,i)=>row.label?<h3 key={row.category}>{row.label}</h3>:
          <div className="article-emoji-row" key={"r"+(first+i)}>
            {row.items.map((item,index)=>{
              const emoji=withEmojiTone(item.value,skin,item.supportsTone);
              const name=item.custom?":"+item.label+":" :emoji;
              return <button key={item.custom?.name??item.value} type="button" role="option" aria-label={name}
                aria-selected={active===index+row.start} title={item.custom&&editable?name+(zh?" · 右键移除":" · Right-click to remove"):item.label}
                onPointerMove={()=>setActive(row.start+index)} onClick={()=>choose(item)}
                onContextMenu={e=>{
                  if(!item.custom||!editable)return;
                  e.preventDefault();e.stopPropagation();setMenu({item:item.custom,x:Math.max(8,Math.min(innerWidth-209,e.clientX)),y:Math.max(8,Math.min(innerHeight-48,e.clientY))});
                }}>
                {item.custom?<span data-inline-emoji={item.label} style={{backgroundImage:"url("+item.value+")"}}/>:emoji}
              </button>;
            })}
            {query&&editable&&row===rows.at(-1)&&row.items.length<columns&&add}
          </div>)}
        {extraRow&&rendered.at(-1)===rows.at(-1)&&<div className="article-emoji-row">{add}</div>}
        {!rows.length&&<div className="emoji-empty">{zh?"找不到表情":"No matches"}{editable&&add}</div>}
      </div>
    </div>
    {!query&&<div className="article-emoji-bar">
      {recent.length>0&&<button type="button" title={zh?"最近使用":"Recent"} aria-label={zh?"最近使用":"Recent"} aria-pressed={here===-1} onClick={()=>go(-1)}><Clock3/></button>}
      {icons.map((Icon,i)=>{
        const title=categories[i][zh?1:0];
        return <button key={title} type="button" title={title} aria-label={title} aria-pressed={here===i}
          disabled={i===8&&!custom.length&&!editable} onClick={()=>i===8&&!custom.length?showUpload(true):go(i)}><Icon/></button>;
      })}
      {editable&&add}
    </div>}
    {menu&&<div className="inline-emoji-menu surface-raised" role="menu" style={{left:menu.x,top:menu.y}}>
      <button role="menuitem" type="button" onClick={()=>{setMenu(null);void remove(menu.item);}}>
        <Trash2 size={16}/>{zh?"从表情库中移除":"Remove from picker"}
      </button>
    </div>}
    {upload&&<EmojiUpload workspaceId={workspaceId} zh={zh} taken={custom.map(item=>item.name)}
      close={()=>{showUpload(false);if(!editor.isDestroyed)editor.view.focus();}}
      add={item=>{showUpload(false);insert(item);}}/>}
  </>;
}

"use client";

import { isCompositionKey, keepOpenDuringComposition } from "./use-composed-input";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointer } from "react";
import type { Editor } from "@tiptap/react";
import { createPortal } from "react-dom";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import {
  ArrowDown,ArrowLeft,ArrowRight,ArrowUp,CircleX,Columns2,Copy,GripHorizontal,
  GripVertical,PaintRoller,Plus,Rows2,Trash2,
} from "lucide-react";
import { useFloatingHost } from "@/components/ui/floating-layer";
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuSub,DropdownMenuSubContent,DropdownMenuSubTrigger,DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Z } from "@/lib/design-tokens";
import { t } from "@/lib/i18n";
import { useIsMac } from "@/lib/use-is-mac";
import { hueInk } from "@/lib/palette";
import { desktopLabel } from "@/lib/desktop-locale";
import { followGrip } from "./grip-motion";
import { BlockColorMenu } from "./block-color-menu";
import { BLOCK_COLOR_CATALOGUE } from "./extensions/block-colors";
import {
  band, bandSelection, canReorder, currentCell, editTable, isHeader, liveTable,
  type Axis,type AxisTarget,type CellBox,type TableEdit,type TableTarget,
} from "./simple-table";

type Point={x:number;y:number};
type Bounds=Point&{width:number;height:number};
type Frame=TableTarget&{bounds:Bounds;active:(Bounds&{clipPath:string})|null;selectedAxis:Axis|null;row:Point;column:Point;top:number;left:number;addRow:boolean;addColumn:boolean;clip:Bounds};
type Open=AxisTarget&Point;
type Drag={source:Open;add:boolean;pointer:Point;steps:number;destination:number|null;line:Bounds|null};

function dimension(editor:Editor,target:TableTarget,box:CellBox):Bounds|null{
  const map=TableMap.get(target.node);
  const cell=(r:number,c:number)=>{
    const at=map.map[r*map.width+c];
    if(at===undefined)return null;
    const el=editor.view.nodeDOM(target.pos+1+at);
    return el instanceof Element?el.getBoundingClientRect():null;
  };
  const a=cell(box.top,box.left),b=cell(box.bottom-1,box.right-1);
  if(!a||!b)return null;
  return {x:a.left,y:a.top,width:b.right-a.left,height:b.bottom-a.top};
}

function hitTable(editor:Editor,cell:HTMLElement){
  if(!cell.isConnected||!editor.view.dom.contains(cell))return null;
  const state=editor.state;
  try{
    const at=state.doc.resolve(editor.view.posAtDOM(cell,0));
    for(let i=at.depth;i>0;i--){
      if(at.node(i).type.spec.tableRole!=="table")continue;
      if(i+2>at.depth)return null;
      const pos=at.before(i);
      const rect=liveTable(state.doc,pos);
      if(!rect)return null;
      return {pos,node:rect.table,box:rect.map.findCell(at.before(i+2)-rect.tableStart)};
    }
  }catch{/* A node view can be detached between pointermove and the next frame. */}
  return null;
}

function handleSelection(editor:Editor,source:AxisTarget) {
  const rect=liveTable(editor.state.doc,source.pos,source.node);
  if(!rect)return false;
  const selection=bandSelection(editor.state.doc,rect,source.axis,source.index);
  editor.view.dispatch(editor.state.tr.setSelection(selection).setMeta("addToHistory",false));
  return true;
}

function measure(editor:Editor,target:TableTarget,cell:CellBox,selection:CellBox|null,point:Point|null){
  const root=editor.view.nodeDOM(target.pos);
  if(!(root instanceof HTMLElement))return null;
  const container=root.closest("main,[data-row-id][role=complementary],.db-peek,[role=dialog]")?.getBoundingClientRect();
  const table=root.matches("table")?root:root.querySelector("table");
  if(!table||!table.isConnected)return null;
  const box=table.getBoundingClientRect();
  const viewport=root.getBoundingClientRect();
  const top=Math.max(0,container?.top??0),bottom=Math.min(innerHeight,container?.bottom??innerHeight);
  const left=Math.max(0,container?.left??0,viewport.left-13),right=Math.min(innerWidth,container?.right??innerWidth,viewport.right+30);
  if(!box.width||!box.height||right<=left||box.top>=bottom||box.bottom<=top)return null;
  const current=dimension(editor,target,cell);
  if(!current)return null;
  const active=selection?dimension(editor,target,selection):null;
  const marker=active?{
    ...active,clipPath:"inset(0 "+Math.max(0,active.x+active.width-viewport.right)+"px 0 "+Math.max(0,viewport.left-active.x)+"px)",
  }:null;
  const bounds={x:box.left,y:box.top,width:box.width,height:box.height};
  const addColumn=!!point&&point.x>=box.right-13&&point.x<box.right+32&&point.y>=box.top&&point.y<=box.bottom;
  const addRow=!!point&&point.y>=box.bottom-10&&point.y<box.bottom+32&&point.x>=box.left&&point.x<=box.right;
  const cells = editor.state.selection;
  let selectedAxis: Axis | null = null;
  if (!point && selection && cells instanceof CellSelection && cells.$anchorCell.pos !== cells.$headCell.pos) {
    if (cells.isRowSelection() && cell.top === selection.top && cell.top + 1 === selection.bottom) selectedAxis = "row";
    else if (cells.isColSelection() && cell.left === selection.left && cell.left + 1 === selection.right) selectedAxis = "column";
  }
  return {pos:target.pos,node:target.node,bounds,active:marker,selectedAxis,top:cell.top,left:cell.left,addColumn,addRow,
    row:{x:Math.max(viewport.left,box.left)+.5,y:current.y+current.height/2},
    column:{x:current.x+current.width/2,y:box.top+.5},
    clip:{x:left,y:top,width:right-left,height:bottom-top}} satisfies Frame;
}

function AxisMenu({target,locale,act,close}:{
  target:Open;locale:string;act:(op:TableEdit)=>void;close:(focus:boolean)=>void;
}){
  const [query,setQuery]=useState("");
  const input=useRef<HTMLInputElement>(null);
  const queryText=query.trim().toLowerCase();
  const isMac=useIsMac();
  const zh=locale.startsWith("zh");
  const row=target.axis==="row";
  const outside=useRef(false);
  const search=desktopLabel(locale,"Search actions…");
  const choose=(op:TableEdit)=>{act(op);};
  const Header=row?Rows2:Columns2;
  const title=row?(zh?"标题行":"Header row"):(zh?"标题列":"Header column");
  const names=[
    {icon:row?ArrowUp:ArrowLeft,label:row?(zh?"在上方插入":"Insert above"):(zh?"在左侧插入":"Insert left"),op:{action:"insert",before:true}},
    {icon:row?ArrowDown:ArrowRight,label:row?(zh?"在下方插入":"Insert below"):(zh?"在右侧插入":"Insert right"),op:{action:"insert",before:false}},
    {icon:Copy,label:t(locale,"duplicate"),op:{action:"duplicate"}},
    {icon:CircleX,label:zh?"清空内容":"Clear contents",op:{action:"clear"}},
    {icon:Trash2,label:t(locale,"delete"),op:{action:"delete"}},
  ] as const;
  const matched=(name:string)=>name.toLowerCase().includes(queryText);
  const entries=names.filter(item=>matched(item.label));
  const header=target.index===0&&matched(title);
  const colors=matched(t(locale,"colorLabel"));
  useLayoutEffect(()=>{
    const id=requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
    return ()=>cancelAnimationFrame(id);
  },[]);
  return <DropdownMenu open onOpenChange={next=>{if(!next)close(!outside.current);}}>
    <DropdownMenuTrigger asChild><span aria-hidden className="fixed h-0 w-0" style={{left:target.x,top:target.y}}/></DropdownMenuTrigger>
    <DropdownMenuContent className="block-action-menu table-axis-menu" side={row?"right":"bottom"} align="start"
      onEscapeKeyDown={keepOpenDuringComposition}
      sideOffset={9} alignOffset={-9} collisionPadding={12} sticky="always"
      onCloseAutoFocus={event=>event.preventDefault()} onPointerDownOutside={()=>{outside.current=true;}}
      onKeyDownCapture={event=>{
        if (isCompositionKey(event.nativeEvent)) return;
        if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==="d"&&canReorder(target.node)){
          event.preventDefault();event.stopPropagation();choose({action:"duplicate"});
        }
      }}>
      <div className="block-action-search">
        <label><input ref={input} placeholder={search} aria-label={search}
          value={query} onChange={e=>setQuery(e.target.value)}
          onKeyDown={event=>{
            if(event.key==="Escape"&&!event.nativeEvent.isComposing)return;
            event.stopPropagation();
            if(event.nativeEvent.isComposing||event.keyCode===229||!["Enter","ArrowDown","ArrowUp"].includes(event.key))return;
            event.preventDefault();
            const options=event.currentTarget.closest('[role=menu]')?.querySelectorAll<HTMLElement>('[role=menuitem]:not([data-disabled])');
            const item=options?.[event.key==="ArrowUp"?options.length-1:0];
            if(event.key==="Enter")item?.click();else item?.focus();
          }}/>
        </label>
      </div>
      {header&&<DropdownMenuItem onSelect={()=>choose({action:"header"})}>
        <Header/>{title}<span aria-hidden className="code-action-switch" data-on={isHeader(target.node,target.axis)}/>
      </DropdownMenuItem>}
      {colors&&<DropdownMenuSub>
        <DropdownMenuSubTrigger><PaintRoller/>{t(locale,"colorLabel")}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="block-color-menu scrollbar-thin" sideOffset={-2} collisionPadding={10}>
          <BlockColorMenu locale={locale} isMac={isMac}
            onPickBackground={value=>choose({action:"color",value})}
            onPickText={color=>choose({action:"ink",value:BLOCK_COLOR_CATALOGUE.find(item=>item.hue&&hueInk(item.hue)===color)?.hue??null})}
            onClearHighlight={()=>choose({action:"color",value:null})}/>
        </DropdownMenuSubContent>
      </DropdownMenuSub>}
      {entries.map(({label,icon:Glyph,op})=><DropdownMenuItem key={label}
        disabled={op.action==="duplicate"&&!canReorder(target.node)} onSelect={()=>choose(op)}
        data-command={op.action}><Glyph/>{label}
        {op.action==="duplicate"&&<kbd>{isMac?"⌘D":"Ctrl+D"}</kbd>}
      </DropdownMenuItem>)}
      {!header&&!colors&&!entries.length&&<div className="block-action-empty">{t(locale,"noResultsDot")}</div>}
    </DropdownMenuContent>
  </DropdownMenu>;
}

function styles(box:Bounds):CSSProperties{
  return {left:box.x,top:box.y,width:box.width,height:box.height};
}

export function TableControls({editor,locale}:{editor:Editor;locale:string}){
  const host=useFloatingHost();
  const zh=locale.startsWith("zh");
  const [frame,setFrame]=useState<Frame|null>(null);
  const [leaving,setLeaving]=useState(false);
  const tools=useRef<HTMLDivElement>(null);
  const previous=useRef<Frame|null>(null);
  const [menu,setMenu]=useState<Open|null>(null);
  const [drag,setDrag]=useState<Drag|null>(null);
  const motion=useRef<Drag|null>(null);
  const hover=useRef<{cell:HTMLElement;point:Point}|null>(null);
  const queue=useRef<()=>void>(()=>{});
  const active=useRef<Open|null>(null);
  const close=useCallback((focus:boolean)=>{
    setMenu(null);
    active.current=null;
    if(focus&&!editor.isDestroyed)editor.view.focus();
    queue.current();
  },[editor]);
  const apply=useCallback((target:AxisTarget,op:TableEdit)=>{
    if(editor.isDestroyed||!editor.isEditable)return;
    if(op.action==="insert"&&target.axis==="column"&&canReorder(target.node)){
      const root=editor.view.nodeDOM(target.pos);
      if(root instanceof HTMLElement){
        const cells=root.querySelector("tr")?.cells;
        if(cells){
          const widths=Array.from(cells,cell=>Math.max(48,Math.round(cell.getBoundingClientRect().width)));
          op={...op,widths};
        }
      }
    }
    const tr=editTable(editor.state,target,op);
    if(tr)editor.view.dispatch(tr.scrollIntoView());
    hover.current=null;
    close(true);
  },[editor,close]);

  useLayoutEffect(()=>{
    const from=previous.current;
    previous.current=drag||menu||leaving?null:frame;
    if(!from||!frame||!previous.current||frame.pos!==from.pos||frame.node!==from.node)return;
    // Scrolling moves the whole table. Animate changes of cell only.
    const move=(axis:Axis)=>{
      const mark=tools.current?.querySelector("[data-table-grip="+axis+"] .table-grip-mark");
      if(mark)followGrip(mark,from[axis],frame[axis]);
    };
    if(frame.top!==from.top)move("row");
    if(frame.left!==from.left)move("column");
  },[frame,drag,menu,leaving]);

  useEffect(()=>{
    const root=editor.view.dom;
    let exit=0;
    let tick=0,observed:Element|null=null;
    const refresh=()=>{
      tick=0;
      if(editor.isDestroyed||!editor.isEditable)return;
      const selected=currentCell(editor.state);
      const here=hover.current;
      const under=here&&hitTable(editor,here.cell);
      const menu=active.current;
      const drag=motion.current;
      const locked=menu??drag?.source;
      if(locked&&!liveTable(editor.state.doc,locked.pos,locked.node)){
        motion.current=null;active.current=null;setDrag(null);setMenu(null);
        setFrame(null);return;
      }
      const target=locked??under??(editor.isFocused?selected:null);
      if(!target){
        if(!observed)return;
        observer.unobserve(observed);observed=null;
        if(matchMedia("(prefers-reduced-motion: reduce)").matches){
          setFrame(null);return;
        }
        setLeaving(true);
        exit=window.setTimeout(()=>{exit=0;setFrame(null);setLeaving(false);},100);
        return;
      }
      if(exit){clearTimeout(exit);exit=0;setLeaving(false);}
      const cell=locked?band(TableMap.get(locked.node),locked.axis,locked.index):
        under?.box??selected?.head;
      const selection=selected?.pos===target.pos&&(editor.isFocused||locked)?selected?.box:null;
      if(!cell){setFrame(null);return;}
      const next=measure(editor,target,cell,selection,here?.point??null);
      if(next&&locked){
        const pt=locked.axis==="row"?next.row:next.column;
        // A row selection spans all columns. The active grip stays on its
        // outside edge while the secondary control is hidden.
        pt.x=locked.x;pt.y=locked.y;
      }
      const el=editor.view.nodeDOM(target.pos);
      if(el instanceof Element&&el!==observed){
        if(observed)observer.unobserve(observed);
        observer.observe(el);observed=el;
      }
      setFrame(next);
    };
    const queueRefresh=()=>{if(!tick)tick=requestAnimationFrame(refresh);};
    const observer=new ResizeObserver(queueRefresh);
    observer.observe(root);
    queue.current=queueRefresh;
    const move=(event:PointerEvent)=>{
      if(motion.current||active.current)return;
      if(!(event.target instanceof Element))return;
      if(event.target.closest("[data-simple-table-tools]"))return;
      const cell=root.contains(event.target)?event.target.closest<HTMLElement>("td,th"):null;
      if(cell&&cell.closest("table")?.parentElement?.classList.contains("tableWrapper")){
        const prev=hover.current;
        hover.current={cell,point:{x:event.clientX,y:event.clientY}};
        if(prev?.cell===cell){
          const rect=cell.getBoundingClientRect();
          const near=(p:Point)=>p.x>=rect.right-13||p.y>=rect.bottom-10;
          if(near(hover.current.point)===near(prev.point)&&!near(prev.point))return;
        }
        queueRefresh();
      }else if(hover.current){
        const table=hover.current.cell.closest("table")?.getBoundingClientRect();
        if(table&&event.clientX>=table.left-10&&event.clientX<=table.right+34&&
          event.clientY>=table.top-10&&event.clientY<=table.bottom+34){
          hover.current.point={x:event.clientX,y:event.clientY};
        }else hover.current=null;
        queueRefresh();
      }
    };
    const keyboard=()=>{
      if(hover.current){hover.current=null;queueRefresh();}
    };
    const onScroll=(event:Event)=>{
      if(event.target instanceof Element&&event.target.closest(".table-axis-menu,.block-color-menu"))return;
      if(!observed&&!active.current&&!hover.current)return;
      if(active.current)close(false);
      queueRefresh();
    };
    const changed=({transaction}:{transaction:TransactionForTools})=>{
      if(transaction.selectionSet||transaction.docChanged)queueRefresh();
    };
    const selectionFocus=()=>queueRefresh();
    document.addEventListener("pointermove",move,{passive:true});
    document.addEventListener("scroll",onScroll,true);
    window.addEventListener("resize",queueRefresh);
    root.addEventListener("keydown",keyboard);
    editor.on("transaction",changed);
    editor.on("focus",selectionFocus);editor.on("blur",selectionFocus);
    queueRefresh();
    return ()=>{
      clearTimeout(exit);
      observer.disconnect();
      document.removeEventListener("pointermove",move);
      document.removeEventListener("scroll",onScroll,true);
      window.removeEventListener("resize",queueRefresh);
      root.removeEventListener("keydown",keyboard);
      editor.off("transaction",changed);
      editor.off("focus",selectionFocus);editor.off("blur",selectionFocus);
      cancelAnimationFrame(tick);
      queue.current=()=>{};
    };
  },[editor,close]);

  if(!frame)return null;
  const bounds=frame.bounds;
  const map=TableMap.get(frame.node);
  const target=(axis:Axis,add=false):Open=>({
    ...frame[axis],pos:frame.pos,node:frame.node,axis,
    index:axis==="row"?(add?map.height-1:frame.top):(add?map.width-1:frame.left),
  });
  const begin=(event:ReactPointer<HTMLButtonElement>,source:Open,add:boolean)=>{
    if(event.button!==0||!event.isPrimary||editor.isDestroyed)return;
    event.preventDefault();event.stopPropagation();
    if(!add&&!handleSelection(editor,source))return;
    event.currentTarget.setPointerCapture(event.pointerId);
    motion.current={source,add,pointer:{x:event.clientX,y:event.clientY},steps:0,destination:null,line:null};
    queue.current();
  };
  const move=(event:ReactPointer<HTMLButtonElement>)=>{
    const initial=motion.current;
    if(!initial||!event.currentTarget.hasPointerCapture(event.pointerId))return;
    const row=initial.source.axis==="row";
    const distance=row?event.clientY-initial.pointer.y:event.clientX-initial.pointer.x;
    if(Math.abs(distance)<4&&initial.steps===0)return;
    const next={...initial,steps:Math.max(1,Math.min(50,1+Math.floor(distance/(row?35:122))))};
    if(next.add){
      next.line=row?{x:bounds.x,y:bounds.y+bounds.height,width:bounds.width,height:35*next.steps}:
        {x:bounds.x+bounds.width,y:bounds.y,width:122*next.steps,height:bounds.height};
    }else if(canReorder(frame.node)){
      const source=initial.source;
      const length=row?map.height:map.width;
      const start=row?bounds.y:bounds.x;
      const end=start+(row?bounds.height:bounds.width);
      const here=row?event.clientY:event.clientX;
      let insert=length;
      let edge=end;
      for(let i=0;i<length;i++){
        const box=dimension(editor,frame,band(map,source.axis,i));
        if(!box)continue;
        const leading=row?box.y:box.x;
        if(here<=leading+(row?box.height:box.width)/2){
          insert=i;edge=leading;break;
        }
      }
      next.destination=insert>source.index?insert-1:insert;
      next.line=row?{x:bounds.x,y:edge-1,width:bounds.width,height:2}:
        {x:edge-1,y:bounds.y,width:2,height:bounds.height};
    }
    motion.current=next;setDrag(next);
  };
  const end=(event:ReactPointer<HTMLButtonElement>,cancel=false)=>{
    const state=motion.current;
    if(!state)return;
    event.preventDefault();event.stopPropagation();
    motion.current=null;setDrag(null);
    if(cancel||editor.isDestroyed||!editor.isEditable){queue.current();return;}
    const {source,steps,add,destination}=state;
    if(add)apply(source,{action:"insert",before:false,count:Math.max(1,steps)});
    else if(steps>0&&destination!==null)apply(source,{action:"move",to:destination});
    else {active.current=source;setMenu(source);queue.current();}
  };
  const events=(axis:Axis,add=false)=>({
    onPointerDown:(event:ReactPointer<HTMLButtonElement>)=>begin(event,target(axis,add),add),
    onPointerMove:move,
    onPointerUp:(event:ReactPointer<HTMLButtonElement>)=>end(event),
    onPointerCancel:(event:ReactPointer<HTMLButtonElement>)=>end(event,true),
    onLostPointerCapture:(event:ReactPointer<HTMLButtonElement>)=>end(event,true),
    onClick:(event:React.MouseEvent)=>{
      if(event.detail!==0)return;
      const source=target(axis,add);
      if(add)apply(source,{action:"insert",before:false});
      else if(handleSelection(editor,source)){active.current=source;setMenu(source);}
    },
  });
  const grip=(axis:Axis)=>{
    if((menu&&menu.axis!==axis)||drag?.add||(!menu&&!drag&&frame.selectedAxis&&frame.selectedAxis!==axis))return null;
    const point=frame[axis],row=axis==="row";
    const Grip=row?GripVertical:GripHorizontal;
    const label=row?(zh?"行操作":"Row actions"):(zh?"列操作":"Column actions");
    return <button type="button" data-table-grip={axis} aria-haspopup="menu" title={label} aria-label={label}
      aria-expanded={menu?.axis===axis} data-dragging={drag?.source.axis===axis||undefined}
      data-selected={frame.selectedAxis===axis||undefined}
      style={{left:point.x,top:point.y}} {...events(axis)}><span className="table-grip-mark"><Grip/></span></button>;
  };
  const clip=frame.clip;
  const mask="inset("+clip.y+"px "+Math.max(0,innerWidth-clip.x-clip.width)+"px "+Math.max(0,innerHeight-clip.y-clip.height)+"px "+clip.x+"px)";
  return createPortal(<>
    <div ref={tools} data-simple-table-tools="" inert={leaving} style={{clipPath:mask,zIndex:Z.sticky}}>
      {frame.active&&<span className="table-cursor" style={{...styles(frame.active),clipPath:frame.active.clipPath}}/>}
      {grip("row")}{grip("column")}
      {(!menu&&(frame.addRow||drag?.add&&drag.source.axis==="row"))&&
        <button data-table-add="row" type="button" aria-label={zh?"添加行":"Add row"} {...events("row",true)}
          style={{left:bounds.x,top:bounds.y+bounds.height+7,width:bounds.width,height:17}}><Plus/></button>}
      {(!menu&&(frame.addColumn||drag?.add&&drag.source.axis==="column"))&&
        <button data-table-add="column" type="button" aria-label={zh?"添加列":"Add column"} {...events("column",true)}
          style={{left:bounds.x+bounds.width+7,top:bounds.y,width:17,height:bounds.height}}><Plus/></button>}
      {drag?.line&&<span className="table-guide" data-grow={drag.add||undefined} style={styles(drag.line)}/>}
    </div>
    {menu&&<AxisMenu target={menu} locale={locale} close={close} act={op=>apply(menu,op)}/>}
  </>,host??document.body);
}

type TransactionForTools={docChanged:boolean;selectionSet:boolean};

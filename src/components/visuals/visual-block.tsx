"use client";

import {Component, startTransition, useCallback, useDeferredValue, useEffect, useLayoutEffect, useRef, useState, type ReactNode} from "react";
import dynamic from "next/dynamic";
import {Title} from "@radix-ui/react-dialog";
import {ChartNoAxesCombined,Check,ChevronDown,CodeXml,Copy,FileInput,Expand,FileUp,PanelsTopLeft,RotateCcw,X} from "lucide-react";
import {toast} from "sonner";
import {Dialog,DialogClose,DialogContent} from "@/components/ui/dialog";
import {MAX_SOURCE,cleanState,kinds,makeVisual,visualMarkdown,visualNode,visualTitle,type VisualKind,type VisualSpec,type VisualState} from "@/lib/visuals/spec";
import {forgetVisual, stageVisual} from "@/lib/visuals/pending";
import {recallState,rememberState} from "@/lib/visuals/session";
import {chartExample,visualExample} from "@/lib/visuals/examples";

function Loading(){return <div className="visual-skeleton" aria-busy="true"><span/><span/><span/></div>}
// A visible teaching block can load in parallel with the editor. The big
// renderer remains split out of plain notes and is shared by all charts.
let OpenUI: typeof import("./openui-view").default | undefined;
let Frame: typeof import("./html-view").default | undefined;
async function loadRenderer(kind:VisualKind) {
  if(kind==="openui")OpenUI ??= (await import("./openui-view")).default;
  if(kind==="html"||kind==="svg")Frame ??= (await import("./html-view")).default;
}

export function preparePageVisuals(doc:unknown){
  const body=(doc as {content?:{type?:string;attrs?:{kind?:VisualKind;source?:unknown}}[]}|null)?.content;
  if(!Array.isArray(body))return;
  const types=new Set<VisualKind>();
  for(const block of body.slice(0,6)){
    if(block?.type==="interactiveVisual"&&block.attrs?.source&&block.attrs.kind)types.add(block.attrs.kind);
  }
  for(const kind of types)void loadRenderer(kind).catch(()=>undefined);
}
const Mermaid=dynamic(()=>import("@/components/diagrams/mermaid-diagram").then(module=>module.MermaidDiagram),{ssr:false,loading:Loading});
const DatabaseChart=dynamic(()=>import("./database-view"),{ssr:false,loading:Loading});
const modes={openui:"OpenUI",html:"HTML",svg:"SVG",mermaid:"Mermaid",database:"Database"};

class Boundary extends Component<{children:ReactNode;zh:boolean},{failed:boolean}>{
  state={failed:false};
  static getDerivedStateFromError(){return {failed:true}}
  render(){
    if(this.state.failed)return <div className="visual-empty" role="alert">{this.props.zh?"无法显示，请检查源码或重新加载。":"Couldn’t show this visual. Check the source or reload."}</div>;
    return this.props.children;
  }
}

function Tool({label,children,action,primary=false,disabled=false}:{label:string;children:ReactNode;action:()=>void;primary?:boolean;disabled?:boolean}){
  return <button type="button" className="visual-tool focus-ring" data-accent={primary||undefined} title={label} aria-label={label} disabled={disabled} onClick={action}>{children}</button>;
}

type RenderProps={resume?:boolean;spec:VisualSpec;locale:string;zh:boolean;streaming:boolean;bind?:(id:string)=>void;change:(state:VisualState|null)=>void};
function Display({spec,locale,zh,streaming,change,bind,resume}:RenderProps){
  const ref=useRef<HTMLDivElement>(null);
  // A streamed chart that just became a saved reply already has its
  // renderer. Keep it visible during that first frame. Other charts
  // still wait until they are near the viewport.
  const [phase, setPhase] = useState<"waiting" | "loading" | "ready" | "error">(
    () => resume && spec.kind === "openui" && OpenUI ? "ready" : "waiting",
  );
  const deferred=useDeferredValue(spec.source);
  const kind=spec.kind;
  useLayoutEffect(()=>{
    const node=ref.current;
    if(!node)return;
    const root=node.closest(".ProseMirror")?.closest("[data-row-id][role=complementary], main")??null;
    // IntersectionObserver fires after layout. On a return visit that left
    // one or two frames of a short placeholder in front of an already
    // loaded chart, pushing the following paragraphs down when it appeared.
    if (kind === "openui" && OpenUI && root) {
      const rect = node.getBoundingClientRect();
      const viewport = root.getBoundingClientRect();
      if (rect.width > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom &&
          rect.right > viewport.left && rect.left < viewport.right) {
        setPhase("ready");
        return;
      }
    }
    let disposed=false;
    const load = () => {
      // Waiting placeholders reserve space without running animations for
      // every offscreen chart. Animate only an actual module load.
      const ready = kind === "openui" ? OpenUI : kind === "html" || kind === "svg" ? Frame : true;
      const mount = () => {
        if (!disposed) startTransition(() => setPhase("ready"));
      };
      if (ready) return mount();
      setPhase("loading");
      void loadRenderer(kind).then(mount, () => {
        if (!disposed) setPhase("error");
      });
    };
    // Offscreen blocks never start a chart engine or a sandbox.
    if(!window.IntersectionObserver){load();return ()=>{disposed=true}}
    // The page scrolls inside main. A viewport margin alone would still
    // clip at the inner scroller and load the sandbox only after it appeared.
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){load();observer.disconnect()}
    },{root,rootMargin:"500px 0px"});
    observer.observe(node);
    return ()=>{disposed=true;observer.disconnect()};
  },[kind]);
  const source=streaming?deferred:spec.source;
  const props={source,initial:spec.state,streaming,zh,change};
  return <div ref={ref} className="visual-output" data-kind={spec.kind}>
    {phase === "waiting" ? <div className="visual-skeleton" aria-hidden="true"/> :
     phase === "loading" ? <Loading/> :
     phase === "error" ? <div className="visual-empty" role="status">{zh?"无法加载图示，请重试。":"Couldn’t load this visual. Try again."}</div> :
    <Boundary zh={zh}>
      {kind==="database"?(streaming?<Loading/>:<DatabaseChart key={source} {...props} locale={locale} bind={bind}/>):kind==="openui"?(OpenUI?<OpenUI {...props}/>:<Loading/>):kind==="mermaid"?
        streaming?<Loading/>:<Mermaid source={source}/>:Frame?<Frame {...props} svg={kind==="svg"} title={visualTitle(spec,zh)}/>:<Loading/>}
    </Boundary>}
  </div>;
}

export type VisualProps={
  spec:VisualSpec;locale:string;streaming?:boolean;resume?:boolean;session?:string;pageId?:string|null;
  localData?:{tools:ReactNode;source:string;status:ReactNode};
  startHTML?:(paste:()=>void,apply:(value:VisualSpec)=>void)=>ReactNode;
  owner?:object;origin:"page"|"chat"|"reader";update?:(value:VisualSpec,stateOnly?:boolean)=>void;
};
export function VisualBlock(props:VisualProps){
  // Static exports and public previews do not resolve workspace data or
  // offer a source/copy menu for a private chart.
  if(props.spec.kind==="database" && props.origin==="reader")return <div className="visual-empty">
    <ChartNoAxesCombined className="inline size-4"/> {props.locale.startsWith("zh")?"在原工作区查看数据库图表":"Open the original workspace to view this chart"}
  </div>;
  return <InteractiveBlock {...props}/>;
}
function InteractiveBlock({spec,locale,origin,owner,startHTML,localData,streaming=false,resume,session,pageId,update}:VisualProps){
  const zh=locale.startsWith("zh");
  const title=visualTitle(spec,zh);
  const heading=!spec.title&&(spec.kind==="openui"&&/\bTitle\s*\(/.test(spec.source)||spec.kind==="html"&&/<h[1-4]\b/i.test(spec.source))
    ?(spec.kind==="html"?(zh?"交互动画":"Interactive HTML"):(zh?"交互图示":"Interactive visual")):title;
  const t=(en:string,cn:string)=>zh?cn:en;
  const current=useRef(recallState(session)??spec.state);
  const [generation,reload]=useState(0);
  const [large,setLarge]=useState(false);
  const panel=useRef<HTMLDivElement>(null);
  const [placeholder,setPlaceholder]=useState<number>();
  const [draft,setDraft]=useState<VisualSpec|null>(null);
  const [saving,setSaving]=useState(false);
  const [copied,setCopied]=useState(false);
  const pending=useRef(false);
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const last=useRef({spec,update});
  const stateKey=JSON.stringify(spec.state);
  const committed=useRef(stateKey);
  const input=useRef<HTMLInputElement>(null);
  useEffect(()=>{last.current={spec,update}},[spec,update]);
  const commit=useCallback(()=>{
    if(owner)forgetVisual(owner,commit);
    clearTimeout(timer.current);
    if(!pending.current||!last.current.update)return;
    pending.current=false;
    const state=current.current;
    const serialized=JSON.stringify(state);
    if(serialized===committed.current)return;
    committed.current=serialized;
    last.current.update({...last.current.spec,state},true);
  },[owner]);
  useEffect(()=>{
    // An external undo, remote edit or page refresh may restore other inputs.
    if(stateKey!==committed.current){
      if(owner)forgetVisual(owner,commit);
      pending.current=false; committed.current=stateKey;
      current.current=spec.state;reload(n=>n+1);
    }
  },[stateKey,spec.state,commit,owner]);
  useEffect(()=>{
    window.addEventListener("pagehide",commit);
    return ()=>{
      if(owner)forgetVisual(owner,commit);
      window.removeEventListener("pagehide",commit);
      clearTimeout(timer.current);
    };
  },[commit,owner]);
  useEffect(()=>{
    if(!copied)return;
    const timeout=setTimeout(()=>setCopied(false),1500);
    return ()=>clearTimeout(timeout);
  },[copied]);
  const change=useCallback((raw:VisualState|null)=>{
    const value=cleanState(raw);
    current.current=value;
    rememberState(session,value);
    if(!last.current.update)return;
    pending.current=true;
    if(owner)stageVisual(owner,commit);
    clearTimeout(timer.current);
    timer.current=setTimeout(commit,180);
  },[commit,session,owner]);
  function reset(){
    change(null);commit();reload(n=>n+1);
  }
  async function copy(markdown:boolean){
    try{
      await navigator.clipboard.writeText(markdown?visualMarkdown({...spec,state:current.current}):spec.source);
      setCopied(true);
    }catch{toast.error(t("Couldn’t copy. Open the source to select it.","复制失败，请打开源码手动选择。"))}
  }
  const focusOnClose=useRef<(()=>void)|undefined>(undefined);
  async function insert(){
    if(!pageId||saving)return;
    setSaving(true);
    try{
      const {insertIntoPage,insertionMessage,focusInsertion}=await import("@/lib/visuals/insert");
      const status=await insertIntoPage(pageId,[visualNode({...spec,state:current.current})]);
      if(status==="saved"||status==="draft"){
        if(large){focusOnClose.current=()=>focusInsertion(pageId);setLarge(false)}
        else focusInsertion(pageId);
      }
      toast.message(insertionMessage(status,zh));
    }finally{setSaving(false)}
  }
  async function loadFile(file:File|undefined){
    if(!file)return;
    if(file.size>MAX_SOURCE*4){toast.error(t("File too large","文件过大"));return}
    const source=await file.text();
    if(source.length>MAX_SOURCE||source.includes("\0")){toast.error(t("Use up to 160,000 text characters.","请使用不超过 16 万个字符的文本。"));return}
    const ext=file.name.split(".").at(-1)?.toLowerCase();
    setDraft(makeVisual(ext==="svg"?"svg":ext==="mmd"?"mermaid":ext==="openui"?"openui":"html",source,file.name.replace(/\.[^.]+$/,"")));
  }
  const openSource=()=>{commit();setDraft({...spec,state:current.current})};
  function apply(value:VisualSpec){
    const next={...value,title:makeVisual(value.kind,"",value.title).title};
    if(spec.source!==value.source||value.kind!==spec.kind)next.state=null;
    pending.current=false;
    committed.current=JSON.stringify(next.state);current.current=next.state;
    update?.(next);setDraft(null);reload(n=>n+1);
  }
  const editing=draft&&!!update;
  const size=useRef<HTMLDivElement>(null);
  if(startHTML&&update&&!draft&&spec.kind==="html"&&!spec.source.trim())
    return <div className="latent-visual" draggable={false} contentEditable={false} data-visual-kind="html">
      {startHTML(openSource,apply)}
    </div>;
  const main=(
    <div ref={panel} className="visual-panel" data-placement={origin} data-expanded={large||undefined} data-blank={!spec.source.trim()||undefined}
      onBlur={commit} onPointerUp={commit}
      onKeyDown={e=>{if(e.key==="Escape"&&draft){e.preventDefault();setDraft(null)}if(e.key!=="Escape")e.stopPropagation()}}>
    <input type="file" accept=".htm,.html,.svg,.mmd,.openui" ref={input} hidden onChange={event=>{void loadFile(event.target.files?.[0]);event.target.value=""}}/>
    <div className="visual-bar">
      <span className="visual-label">{streaming?<i className="visual-breath"/>:<PanelsTopLeft/>}{heading}</span>
      <div className="visual-tools">
        {!draft && localData?.tools}
        {draft?<>
          <Tool label={t("Copy source","复制源码")} action={()=>void copy(false)}>{copied?<Check/>:<Copy/>}</Tool>
          <Tool label={t("Close source","关闭源码")} action={()=>setDraft(null)}><X/></Tool></>:
          spec.source.trim()?<>
          <Tool label={t("Reset visual","重置图示")} action={reset}><RotateCcw/></Tool>
          <Tool label={update?t("Edit source","编辑源码"):t("View source","查看源码")} action={openSource} disabled={streaming}><CodeXml/></Tool>
          <Tool label={t("Copy as Markdown","复制为 Markdown")} action={()=>void copy(true)} disabled={streaming}>{copied?<Check/>:<Copy/>}</Tool>
          {!large&&<Tool label={t("Expand visual","放大图示")} action={()=>{commit();setPlaceholder(panel.current?.getBoundingClientRect().height);setLarge(true)}}><Expand/></Tool>}
          {origin==="chat"&&pageId&&<Tool label={t("Insert into page","插入当前页面")} primary action={()=>void insert()} disabled={saving||streaming}><FileInput/></Tool>}
        </>:null}
        {large&&<DialogClose aria-label={t("Close","关闭")} className="visual-tool focus-ring"><X/></DialogClose>}
      </div>
    </div>
    {draft?<div className="visual-source">
      {editing&&<div className="visual-fields">
        <label className="visual-select"><select value={draft.kind} aria-label={t("Format","格式")}
          onChange={e=>setDraft({...draft,kind:e.target.value as VisualKind})}>{kinds.map(k=><option key={k} value={k}>{modes[k]}</option>)}</select><ChevronDown/></label>
        <input aria-label={t("Caption","标题")} placeholder={t("Add a caption…","添加标题…")} maxLength={180} value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/>
        <Tool label={t("Open file","打开文件")} action={()=>input.current?.click()}><FileUp/></Tool>
      </div>}
      <textarea aria-label={t("Visual source","图示源码")} value={draft.source} placeholder={t("Paste source code here…","在此粘贴源码…")}
       readOnly={!editing} autoCapitalize="off" spellCheck={false} maxLength={MAX_SOURCE}
       onChange={e=>setDraft({...draft,source:e.target.value})}
       onKeyDown={e=>{if(editing&&e.key==="Enter"&&(e.metaKey||e.ctrlKey)&&draft.source.trim()){e.preventDefault();apply(draft)}}}/>
      {editing&&<div className="visual-buttons">
        <span>{draft.kind==="html"?t("Local HTML · No external scripts or requests","本地 HTML · 禁用外部脚本和网络请求"):modes[draft.kind]}</span>
        <button type="button" onClick={()=>setDraft(null)}>{t("Cancel","取消")}</button>
        <button type="button" data-primary disabled={!draft.source.trim()} onClick={()=>apply(draft)}>{t("Apply","应用")}</button>
      </div>}
    </div>:!spec.source.trim()&&spec.kind!=="database"?update?<div className="visual-start">
      <button type="button" onClick={openSource}><CodeXml/>{t("Paste ","粘贴 ")+modes[spec.kind]}</button>
      <button type="button" onClick={()=>input.current?.click()}><FileUp/>{t("Open file","打开文件")}</button>
      <button type="button" onClick={()=>apply(makeVisual("database"))}><ChartNoAxesCombined/>{t("Database chart","数据库图表")}</button>
      <div>{t("Try an example","试用示例")}
        {(["openui","chart","html","svg","mermaid"] as const).map((k,i)=><button type="button" key={k}
         onClick={()=>apply(k==="chart"?chartExample(zh):visualExample(k,zh))}>
         {(zh?["函数","图表","波形动画","轨道","流程图"]:["Function","Chart","Wave","Orbit","Flow"])[i]}</button>)}
      </div>
    </div>:null:<>
    <div className="visual-viewport" ref={size} style={!large&&spec.height?{height:spec.height}:undefined}>
      {localData?.status ? <div className="visual-empty" role="status">{localData.status}</div> :
      <Display key={generation} resume={resume} spec={{...spec,source:localData?.source??spec.source,state:current.current}} locale={locale} streaming={streaming} zh={zh} change={change}
        bind={update?id=>apply({...spec,source:JSON.stringify({databaseId:id}),state:null}):undefined}/>}
    </div>
    {!!update&&!!spec.source.trim()&&!large&&<button type="button" className="visual-resize" aria-label={t("Resize visual","调整图示高度")} title={t("Drag to resize · Double-click to fit","拖动调整高度 · 双击自适应")}
      onDoubleClick={()=>update({...spec,state:current.current,height:null})}
      onKeyDown={e=>{
        if(e.key==="Enter"){update({...spec,state:current.current,height:null});return}
        if(e.key!=="ArrowUp"&&e.key!=="ArrowDown")return;
        e.preventDefault();update({...spec,state:current.current,height:Math.min(1200,Math.max(100,(size.current?.clientHeight??220)+(e.key==="ArrowUp"?-20:20)))})
      }}
      onPointerDown={e=>{
        e.preventDefault();
        const node=size.current;if(!node)return;
        const originY=e.clientY,h=node.clientHeight,button=e.currentTarget;
        button.setPointerCapture(e.pointerId);
        button.onpointermove=ev=>{node.style.height=Math.max(100,Math.min(1200,h+ev.clientY-originY))+"px"};
        button.onlostpointercapture=()=>{
          button.onpointermove=null;button.onlostpointercapture=null;
          if(node.clientHeight!==h)update({...spec,state:current.current,height:node.clientHeight});
        };
      }}/>}
    </>}
    </div>
  );
  return <div className="latent-visual" draggable={false} contentEditable={false} data-visual-kind={spec.kind} style={large?{minHeight:placeholder}:undefined}>
    {large?<Dialog open onOpenChange={setLarge}><DialogContent className="visual-dialog" aria-describedby={undefined} onCloseAutoFocus={event=>{
      if(focusOnClose.current){event.preventDefault();focusOnClose.current();focusOnClose.current=undefined}
    }}>
      <Title className="sr-only">{title}</Title>{main}
    </DialogContent></Dialog>:main}
  </div>
}

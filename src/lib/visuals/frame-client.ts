// Entry point for a dedicated, opaque-origin document. Never imported by
// the workspace UI. Only the parent can transfer this private port. Neither
// window messages nor DOM text are workspace commands or calls to Codex.
import { captureControls, prepareMarkup, restoreControls } from "./frame";
import { runLocalHTML } from "./runtime";
import { MAX_SOURCE, cleanState, type VisualState } from "./spec";

function connect(event:MessageEvent) {
  if (event.source !== window.parent || window.parent === window ||
      event.origin !== new URL(document.URL).origin || event.data !== "latent:visual:1" || event.ports.length !== 1) return;
  window.removeEventListener("message", connect);
  const port=event.ports[0],body=document.body;
  let saved:VisualState|null=null;
  let active=true,disposed=false,revision=0,previousHeight=0,measuring=0;
  let engine:Awaited<ReturnType<typeof runLocalHTML>>;
  function send(kind:string,value?:unknown){
    if(!disposed)port.postMessage({kind,value});
  }
  function measure(){
    if(measuring)return;
    measuring=requestAnimationFrame(()=>{
      measuring=0;
      const h=Math.max(36,Math.min(1200,Math.ceil(body.getBoundingClientRect().height||body.scrollHeight)+1));
      if(Math.abs(previousHeight-h)>1){previousHeight=h;send("height",h)}
    });
  }
  function remember(){
    const next=captureControls(body);
    if(JSON.stringify(next)===JSON.stringify(saved))return;
    saved=next;send("state",next);
  }
  function show(visible:boolean) {
    active=visible;
    engine?.visible(active);
    const animate=active&&!matchMedia("(prefers-reduced-motion: reduce)").matches;
    for(const svg of body.querySelectorAll("svg")){
      if(animate)svg.unpauseAnimations?.();else svg.pauseAnimations?.();
    }
  }
  const size=new ResizeObserver(measure);
  size.observe(body);
  body.addEventListener("input",remember,true);
  body.addEventListener("change",remember,true);
  body.addEventListener("toggle",remember,true);
  body.addEventListener("submit",e=>e.preventDefault(),true);
  body.addEventListener("dragstart",e=>e.preventDefault(),true);
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&!e.isComposing)send("escape");
  });

  async function render(message:Record<string,unknown>){
    const {source,streaming,svg}=message;
    if(typeof source!=="string"||source.length>MAX_SOURCE||typeof streaming!=="boolean"||typeof svg!=="boolean")return;
    const id=++revision;
    const cancelled=()=>disposed||revision!==id;
    engine?.dispose();engine=undefined;
    const fail=(error:unknown)=>{
      if(!cancelled()&&!streaming)send("error",error instanceof Error?error.message.slice(0,125):"");
    };
    try {
      const {fragment,programs,listeners,external}=prepareMarkup(document,source,!streaming,svg);
      if(cancelled())return;
      body.replaceChildren(fragment);
      saved=cleanState(message.state);
      restoreControls(body,saved);
      send("external",external&&!streaming);
      show(active);
      measure();
      if(streaming||(!programs.length&&!listeners.length))return;
      const local=await runLocalHTML({doc:document,programs,listeners,fail,remember,cancelled});
      if(cancelled()){local?.dispose();return}
      engine=local;
      show(active);measure();
    }catch(error){fail(error)}
  }
  function stop() {
    disposed=true;
    size.disconnect();cancelAnimationFrame(measuring);
    engine?.dispose();port.close();
  }
  window.addEventListener("pagehide",stop,{once:true});
  port.onmessage=({data})=>{
    if(disposed||!data||typeof data!=="object")return;
    if(data.kind==="render")void render(data);
    if(data.kind==="visible")show(!!data.value);
    if(data.kind==="theme")document.documentElement.style.colorScheme=data.value==="dark"?"dark":"light";
    if(data.kind==="stop")stop();
  };
  send("ready");
}
window.addEventListener("message",connect);

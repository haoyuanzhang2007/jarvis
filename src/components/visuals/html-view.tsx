"use client";
import {useEffect,useLayoutEffect,useRef,useState} from "react";
import {useTheme} from "next-themes";
import {cleanState,type VisualState} from "@/lib/visuals/spec";

type Props={source:string;svg:boolean;initial:VisualState|null;streaming:boolean;zh:boolean;change:(value:VisualState|null)=>void;title:string};

/** Paint the newest complete prefix at most once per 60 ms, even when
 * tokens arrive continuously. The final source bypasses the throttle. */
function usePreview(source:string,streaming:boolean){
  const [prefix,setPrefix]=useState(source);
  const latest=useRef(source);
  const waiting=streaming&&prefix!==source;
  useLayoutEffect(()=>{ latest.current=source },[source]);
  useEffect(()=>{
    if(!waiting)return;
    const timer=window.setTimeout(()=>setPrefix(latest.current),60);
    return ()=>clearTimeout(timer);
  },[waiting,prefix]);
  return streaming?prefix:source;
}

export default function HTMLView({source:raw,svg,initial,streaming,zh,change,title}:Props){
  const source=usePreview(raw,streaming);
  const frame=useRef<HTMLIFrameElement>(null);
  const channel=useRef<MessagePort|null>(null);
  const [port,connect]=useState<MessagePort|null>(null);
  const [notice,report]=useState<"external"|"offline"|{error:string}|null>(null);
  const {resolvedTheme}=useTheme();
  const saved=useRef(initial);
  const received=useRef(change);
  useLayoutEffect(()=>{received.current=change},[change]);
  function close(){
    const current=channel.current;
    channel.current=null;
    current?.postMessage({kind:"stop"});
    current?.close();
  }
  useEffect(()=>close,[]);
  useEffect(()=>{
    if(port)return;
    const timer=setTimeout(()=>report("offline"),12000);
    return ()=>clearTimeout(timer);
  },[port]);
  const loaded=()=>{
    const target=frame.current;
    if(!target?.contentWindow)return;
    close();
    connect(null);
    const {port1,port2}=new MessageChannel();
    channel.current=port1;
    port1.onmessage=event=>{
      if(channel.current!==port1||!event.data||typeof event.data!=="object")return;
      const {kind,value}=event.data;
      switch(kind){
        case "ready":report(null);connect(port1);break;
        case "height":if(Number.isFinite(value))target.style.height=Math.min(1200,Math.max(36,value))+"px";break;
        case "external":report(value?"external":null);break;
        case "error":report({error:typeof value==="string"?value.slice(0,125):""});break;
        case "state":{
          const state=cleanState(value);
          if(value!==null&&!state)return;
          saved.current=state;
          received.current(state);
          break;
        }
        case "escape":if(document.activeElement===target)target.blur();break;
      }
    };
    // The sandbox has an opaque origin. The bootstrap contains no content.
    // The trusted static viewer verifies its parent and then owns one port.
    target.contentWindow.postMessage("latent:visual:1","*",[port2]);
  };
  useEffect(()=>{
    port?.postMessage({kind:"theme",value:resolvedTheme});
  },[port,resolvedTheme]);
  useEffect(()=>{
    if(!port||!frame.current||!window.IntersectionObserver)return;
    const observer=new IntersectionObserver(([entry])=>{
      port.postMessage({kind:"visible",value:entry.isIntersecting});
    });
    observer.observe(frame.current);
    return ()=>observer.disconnect();
  },[port]);
  useEffect(()=>{
    port?.postMessage({kind:"render",source,svg,streaming,state:saved.current});
  },[port,source,svg,streaming]);
  const error=notice==="offline"?(zh?"无法载入独立预览，请刷新重试。":"Preview unavailable. Reload to try again."):
    notice==="external"?(zh?"已阻止外部资源，请改用自包含的 HTML。":"External resources are disabled. Use self-contained HTML."):
    notice?(zh?"部分交互不可用":"Some interactions are unavailable")+(notice.error?" · "+notice.error:""):"";
  return <>
    <div className="visual-document" aria-busy={port===null}>
      <iframe ref={frame} title={title} sandbox="allow-scripts" src="/api/visual-frame" referrerPolicy="no-referrer" onLoad={loaded}/>
    </div>
    {error&&<div className="visual-warning" role="status">{error}</div>}
  </>;
}

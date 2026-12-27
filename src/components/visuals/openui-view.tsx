"use client";

// Adapted from Thesys Open Intelligent UI's library.ts. The provider,
// timeline and storage belong to Jarvis. Only local interactions are wired.
import {useCallback,useMemo,useState} from "react";
import {useTheme} from "next-themes";
import { library, Renderer, ThemeProvider } from "@/components/visuals/openui-library";
import {cleanState,inspectOpenUI,openUIProgram,streamingSource,type VisualState} from "@/lib/visuals/spec";

const localLibrary=library.extend({
  components:{remove:["Image","YouTube","Link","HtmlView","Markdown"]},
});

export default function OpenUIVisual({source,initial,streaming,zh,change}:{
  source:string;initial:VisualState|null;streaming:boolean;zh:boolean;change:(state:VisualState|null)=>void;
}){
  const {resolvedTheme}=useTheme();
  const [snapshot]=useState(()=>initial??undefined);
  const [problem,setProblem]=useState("");
  const code=useMemo(()=>openUIProgram(streamingSource(source,streaming)),[source,streaming]);
  const reason=useMemo(()=>inspectOpenUI(code),[code]);
  const update=useCallback((state:VisualState)=>change(cleanState(state)),[change]);
  const onError=useCallback((errors:{message:string;severity?:string}[])=>{
    setProblem(errors.find(e=>e.severity!=="warning")?.message.slice(0,180)??"")
  },[]);
  if(reason)return <div className="visual-empty" role="status">
    {reason==="complex"?(zh?"图示过于复杂，请将它拆成多个图。":"This visual is too complex. Try splitting it into smaller parts."):
      (zh?"此图示使用了不支持的组件或外部资源。":"This visual uses an unsupported component or external resource.")}
  </div>;
  return <div className="latent-openui">
    <ThemeProvider mode={resolvedTheme==="dark"?"dark":"light"}>
      <Renderer library={localLibrary} response={code} isStreaming={streaming}
        publishObservability={false} toolProvider={null} initialState={snapshot}
        onStateUpdate={update} onError={onError}/>
    </ThemeProvider>
    {problem&&!streaming&&<div className="visual-warning" role="status">{zh?"图示未完全呈现":"Incomplete visual"} · {problem}</div>}
  </div>;
}


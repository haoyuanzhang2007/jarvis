import {newQuickJSWASMModuleFromVariant,type QuickJSWASMModule} from "quickjs-emscripten-core";
import variant from "@jitl/quickjs-singlefile-browser-release-sync";
import {createBridge} from "./bridge";
import type {InlineListener} from "./frame";
import {GUEST} from "./guest";

let ready:Promise<QuickJSWASMModule>|undefined;
function engine(){
  ready??=newQuickJSWASMModuleFromVariant(variant).catch(error=>{ready=undefined;throw error});
  return ready;
}

type Options={
  doc:Document;programs:string[];listeners:InlineListener[];
  fail:(reason:unknown)=>void;remember:()=>void;cancelled:()=>boolean;
};

/** A fresh heap for every instance. There is no JS eval in the WebView or
 * iframe. Local programs can only exchange JSON with a bounded DOM adapter. */
export async function runLocalHTML({doc,programs,listeners,fail,remember,cancelled}:Options){
  const wasm=await engine();
  if(cancelled())return;
  const vm=wasm.newContext();
  vm.runtime.setMemoryLimit(24*1024*1024);
  vm.runtime.setMaxStackSize(512*1024);
  const motion=doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)");
  let visible=true,disposed=false,busy=false,frame=0,delay=0;
  let remaining=0,deadline=0,lastDelay=-1;
  const detach=new Map<string,()=>void>();
  const charge=(n:number)=>{
    remaining-=n;
    if(remaining<0||performance.now()>deadline)throw new RangeError("Drawing budget reached.");
  };
  vm.runtime.setInterruptHandler(()=>remaining<0||performance.now()>deadline||cancelled());
  const bridge=createBridge({doc,charge,bind:(node,id,type,identify)=>{
    const key=id+":"+type;
    if(detach.has(key)||type==="DOMContentLoaded"||type==="load"||type==="resize")return;
    if(detach.size>300)throw new RangeError("Too many listeners.");
    const target=node??doc.body;
    const callback=(event:Event)=>{
      if(disposed||busy)return;
      const m=event as PointerEvent,k=event as KeyboardEvent,w=event as WheelEvent;
      const touch=(event as TouchEvent).touches?.item?.(0);
      const point=touch??m;
      const target=identify(event.target as Node|null);
      const details={
        target,clientX:point.clientX,clientY:point.clientY,offsetX:m.offsetX,offsetY:m.offsetY,
        button:m.button,buttons:m.buttons,pointerId:m.pointerId,key:k.key,code:k.code,
        shiftKey:k.shiftKey,ctrlKey:k.ctrlKey,altKey:k.altKey,metaKey:k.metaKey,
        deltaY:w.deltaY,touches:!touch?[]:[{clientX:point.clientX,clientY:point.clientY}],
      };
      run("event",[id,type,details]);
      if(!disposed&&/^(click|input|change|keyup|pointerup|toggle)$/.test(type))remember();
    };
    target.addEventListener(type,callback);
    detach.set(key,()=>target.removeEventListener(type,callback));
  }});
  let violation:Error|undefined;
  const send=vm.newFunction("__send",request=>{
    try{
      if(!request||vm.typeof(request)!=="string")return vm.newString("null");
      const raw=vm.getString(request);
      if(raw.length>96_000)throw new RangeError("Drawing too large.");
      charge(1+raw.length/192);
      const result=JSON.stringify(bridge.handle(JSON.parse(raw)))??"null";
      if(result.length>180_000)throw new RangeError("Result too large.");
      charge(result.length/128);
      return vm.newString(result);
    }catch(error){
      if(error instanceof RangeError){remaining=-1;violation=error}
      return vm.newString("null");
    }
  });
  vm.setProp(vm.global,"__send",send);
  send.dispose();

  function stop(){
    cancelAnimationFrame(frame);clearTimeout(delay);frame=0;delay=0;
  }
  function dispose(){
    if(disposed)return;
    disposed=true;stop();
    for(const off of detach.values())off();
    detach.clear();
    vm.dispose();
  }
  function schedule(){
    stop();
    if(disposed||!visible||document.hidden||lastDelay<0)return;
    const next=()=>{frame=requestAnimationFrame(()=>run("tick",[]))};
    if(lastDelay>24)delay=window.setTimeout(next,Math.floor(lastDelay)-10);
    else next();
  }
  function evaluate(source:string,filename:string){
    const result=vm.evalCode(source,filename,{type:"global"});
    if(result.error){
      let message="Script stopped.";
      if(!violation&&performance.now()<deadline){
        const info=vm.getProp(result.error,"message");
        if(vm.typeof(info)==="string")message=vm.getString(info).slice(0,150);
        info.dispose();
      }
      result.error.dispose();
      throw violation??new Error(message);
    }
    const value=vm.typeof(result.value)==="number"?vm.getNumber(result.value):-1;
    result.value.dispose();
    if(violation)throw violation;
    return value;
  }
  function dispatch(command:string,args:unknown[]){
    lastDelay=evaluate("__latent("+[command,...args].map(value=>JSON.stringify(value)).join(",")+")","event.js");
  }
  function run(command:string,args:unknown[]){
    if(disposed||cancelled()||busy)return;
    busy=true;
    const setup=command==="ready";
    deadline=performance.now()+(setup?150:command==="tick"?32:64);
    remaining=setup?48_000:16_000;
    try{
      if(setup){
        evaluate(GUEST,"bridge.js");
        if(motion?.matches)dispatch("motion",[true]);
        const elements=doc.body.querySelectorAll("*");
        for(const listener of listeners){
          const el=elements[listener.index];
          if(el)dispatch("listen",[bridge.identify(el),listener.name,listener.code]);
        }
        programs.forEach((source,i)=>evaluate(source,"visual-"+i+".js"));
      }
      dispatch(command,args);
      schedule();
    }catch(error){
      dispose();
      fail(error);
    }finally{busy=false}
  }
  const resize=()=>run("event",[0,"resize",{}]);
  const visibility=()=>schedule();
  const changeMotion=()=>run("motion",[!!motion?.matches]);
  motion?.addEventListener("change",changeMotion);
  window.addEventListener("resize",resize);
  document.addEventListener("visibilitychange",visibility);
  detach.set("window",()=>{
    motion?.removeEventListener("change",changeMotion);
    window.removeEventListener("resize",resize);
    document.removeEventListener("visibilitychange",visibility);
  });
  run("ready",[]);
  return {dispose,visible:(active:boolean)=>{visible=active;schedule()}};
}

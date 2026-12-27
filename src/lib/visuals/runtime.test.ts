import {describe,expect,it,vi,afterEach} from "vitest";
import {runLocalHTML} from "./runtime";
import {visualExample} from "./examples";

function drawing(reduced=false){
  const frames=new Map<number,FrameRequestCallback>();
  let index=0;
  vi.stubGlobal("requestAnimationFrame",(callback:FrameRequestCallback)=>{frames.set(++index,callback);return index});
  vi.stubGlobal("cancelAnimationFrame",(n:number)=>frames.delete(n));
  const tick=()=>{for(const [id,fn] of [...frames]){frames.delete(id);fn(0)}};
  const ctx={clearRect:vi.fn(),stroke:vi.fn(),beginPath:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),fillRect:vi.fn()};
  const motion=Object.assign(new EventTarget(),{matches:reduced});
  const doc=Object.assign(new EventTarget(),{hidden:false,defaultView:{matchMedia:()=>motion}});
  const el=(localName:string)=>Object.assign(new EventTarget(),{nodeType:1,localName,ownerDocument:doc,value:"2",textContent:""});
  const wave=Object.assign(el("canvas"),{getContext:()=>ctx});
  const body=Object.assign(el("body"),{querySelectorAll:()=>[],contains:()=>true});
  const elements={wave,rate:el("input"),hz:el("output"),pause:el("button")};
  const owner=Object.assign(doc,{body,getElementById:(key:keyof typeof elements)=>elements[key]}) as unknown as Document;
  vi.stubGlobal("document",doc);
  vi.stubGlobal("window",new EventTarget());
  const fail=vi.fn();
  const start=(source:string)=>runLocalHTML({doc:owner,programs:[source],listeners:[],fail,cancelled:()=>false,remember:vi.fn()});
  return {ctx,elements,frames,tick,start,fail,motion};
}
afterEach(()=>{vi.unstubAllGlobals()});
describe("local HTML programs",()=>{
  it("draws a complete wave, reacts to events and stops scheduling out of view",async()=>{
    const {ctx,elements,frames,tick,start,fail}=drawing();
    const runtime=await start(visualExample("html",false).source.split("<script>")[1].split("</script>")[0]);
    expect(fail).not.toHaveBeenCalled();
    try{
      expect(frames.size).toBe(1);
      tick();
      expect(fail).not.toHaveBeenCalled();
      expect(elements.hz.textContent).toBe("2 Hz");
      expect(ctx.stroke).toHaveBeenCalledTimes(2);
      expect(ctx.lineTo.mock.calls.length).toBeGreaterThan(240);
      elements.rate.value="3.5";
      elements.pause.dispatchEvent(new Event("click"));
      tick();
      expect(elements.pause.textContent).toBe("Play");
      expect(elements.hz.textContent).toBe("3.5 Hz");
      expect(frames.size).toBe(0);
      elements.rate.value="4.5";
      elements.rate.dispatchEvent(new Event("input"));
      expect(elements.hz.textContent).toBe("4.5 Hz");
      expect(frames.size).toBe(0);
      elements.pause.dispatchEvent(new Event("click"));
      expect(frames.size).toBe(1);
      runtime?.visible(false);expect(frames.size).toBe(0);
      runtime?.visible(true);expect(frames.size).toBe(1);
    }finally{runtime?.dispose()}
    expect(frames.size).toBe(0);
  });
  it("honors reduced motion on first load and when the system changes it",async()=>{
    const {ctx,elements,frames,start,fail,motion}=drawing(true);
    const runtime=await start(visualExample("html",true).source.split("<script>")[1].split("</script>")[0]);
    try{
      expect(fail).not.toHaveBeenCalled();
      expect(elements.pause.textContent).toBe("播放");
      expect(ctx.stroke).toHaveBeenCalledTimes(2);
      expect(frames.size).toBe(0);
      elements.pause.dispatchEvent(new Event("click"));
      expect(frames.size).toBe(1);
      motion.matches=false;motion.dispatchEvent(new Event("change"));
      expect(frames.size).toBe(1);
      motion.matches=true;motion.dispatchEvent(new Event("change"));
      expect(frames.size).toBe(0);
      expect(elements.pause.textContent).toBe("播放");
    }finally{runtime?.dispose()}
    expect(fail).not.toHaveBeenCalled();
  });
  it("exposes neither the host window nor any network, storage or file API",async()=>{
    const {elements,start,fail}=drawing();
    const runtime=await start('document.getElementById("hz").textContent=[typeof fetch,typeof window.parent,typeof __send,typeof __TAURI__,typeof process,typeof require,typeof localStorage,typeof XMLHttpRequest,typeof WebSocket].join(" ")');
    expect(fail).not.toHaveBeenCalled();
    expect(elements.hz.textContent).toBe(Array(9).fill("undefined").join(" "));
    runtime?.dispose();
  });
  it("interrupts runaway code with an isolated heap",async()=>{
    const {start,fail,frames}=drawing();
    const runtime=await start("while(true){}");
    expect(fail).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);runtime?.dispose();
  });
});

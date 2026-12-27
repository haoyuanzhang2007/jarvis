/**
 * Code for an isolated QuickJS context, never evaluated by the browser.
 * The only bridge accepts serialized, bounded operations on the preview.
 * This facade is a convenience. Authorization happens in the host, even
 * when a program bypasses every helper here.
 */
export const GUEST=String.raw`
const __latent = (send=>{
  "use strict";
  const rpc=(...args)=>JSON.parse(send(JSON.stringify(args)));
  const objects=new Map(), queues=new Map(), handlers=new Map();
  const methods="moveTo lineTo closePath beginPath fill stroke arc ellipse rect roundRect arcTo bezierCurveTo quadraticCurveTo clearRect fillRect strokeRect save restore setLineDash fillText strokeText rotate scale translate transform setTransform resetTransform clip".split(" ");
  const props="fillStyle strokeStyle lineWidth lineCap lineJoin lineDashOffset globalAlpha globalCompositeOperation font textAlign textBaseline shadowOffsetX shadowOffsetY shadowBlur shadowColor miterLimit imageSmoothingEnabled".split(" ");
  const flush=()=>{for(const [id,q] of queues){if(q.length)rpc("draw",id,q.splice(0))}};
  function canvas(el){
    const q=[],styles={fillStyle:"#000",strokeStyle:"#000",lineWidth:1,globalAlpha:1,font:"10px sans-serif"};
    queues.set(el.__id,q);
    const add=(...args)=>{q.push(args);if(q.length>=160)flush()};
    const ctx={canvas:el,measureText(text){flush();return {width:rpc("measure",el.__id,String(text))||0}}};
    for(const key of methods)ctx[key]=(...args)=>add(key,...args);
    for(const key of props)Object.defineProperty(ctx,key,{get:()=>styles[key],set:v=>{styles[key]=v;add(key,v)}});
    let nextGradient=0;
    for(const key of ["createLinearGradient","createRadialGradient"]){
      ctx[key]=(...args)=>{
        const id=(++nextGradient)%32;
        add(key,id,...args);
        return {__gradient:id,addColorStop:(pos,color)=>add("addColorStop",id,pos,color)};
      };
    }
    return ctx;
  }
  const entries=new Map();
  function listen(kind,fn,options){
    if(typeof fn!=="function"||entries.size>=1024)return;
    const key=this.__id+":"+kind;
    const list=entries.get(key)||[];
    if(!list.some(item=>item.fn===fn)&&list.length<50)list.push({fn,once:!!options?.once});
    entries.set(key,list);
    rpc("listen",this.__id,kind);
  }
  function remove(kind,fn){
    const list=entries.get(this.__id+":"+kind);
    if(!list)return;
    const i=list.findIndex(item=>item.fn===fn);
    if(i>=0)list.splice(i,1);
  }
  function obj(id){
    if(id==null||id<0)return null;
    if(objects.has(id))return objects.get(id);
    let drawing;
    const el={
      __id:id,addEventListener:listen,removeEventListener:remove,
      getContext(type){return type==="2d"?(drawing??=canvas(this)):null},
      getBoundingClientRect(){return rpc("rect",id)},
      getAttribute(key){return rpc("getA",id,String(key))},
      hasAttribute(key){return this.getAttribute(key)!=null},
      setAttribute(key,value){rpc("setA",id,String(key),String(value))},
      setAttributeNS(ns,key,value){this.setAttribute(key,value)},
      removeAttribute(key){rpc("unset",id,String(key))},
      querySelector(s){return obj(rpc("query",id,String(s)))},
      querySelectorAll(s){return (rpc("all",id,String(s))||[]).map(obj)},
      getElementsByTagName(s){return this.querySelectorAll(s)},
      getElementsByClassName(s){return this.querySelectorAll("."+s)},
      closest(s){return obj(rpc("closest",id,String(s)))},
      appendChild(child){rpc("append",id,child?.__id);return child},
      append(...children){for(const child of children)this.appendChild(typeof child==="object"?child:document.createTextNode(String(child)))},
      replaceChildren(...children){this.textContent="";this.append(...children)},
      remove(){rpc("remove",id)},
      removeChild(child){rpc("remove",child?.__id);return child},
      insertAdjacentHTML(position,html){if(position==="beforeend")rpc("addHTML",id,String(html))},
      get children(){return (rpc("children",id)||[]).map(obj)},
      get firstChild(){return this.children[0]||null},
      get firstElementChild(){return this.firstChild},
      get lastElementChild(){return this.children.at(-1)||null},
      get parentElement(){return obj(rpc("parent",id))},
      get parentNode(){return this.parentElement},
      classList:{
        add(...cs){rpc("class",id,"add",cs)},remove(...cs){rpc("class",id,"remove",cs)},
        toggle(c,f){return rpc("class",id,"toggle",c,typeof f==="boolean"?f:null)},
        contains(c){return !!rpc("class",id,"contains",c)}
      },
      style:new Proxy({
        setProperty(k,v){rpc("css",id,k,String(v))},removeProperty(k){rpc("css",id,k,"")},
        getPropertyValue(k){return rpc("css",id,k)||""}
      },{get:(t,k)=>k in t?t[k]:rpc("css",id,k)||"",set:(t,k,v)=>{rpc("css",id,k,String(v));return true}}),
      dataset:new Proxy({},{get:(t,k)=>rpc("getA",id,"data-"+String(k).replace(/[A-Z]/g,x=>"-"+x.toLowerCase())),
        set:(t,k,v)=>{el.setAttribute("data-"+String(k).replace(/[A-Z]/g,x=>"-"+x.toLowerCase()),String(v));return true}})
    };
    for(const key of "value valueAsNumber textContent innerText innerHTML className id checked disabled min max step selectedIndex selected hidden open type width height tagName clientWidth clientHeight offsetWidth offsetHeight scrollHeight".split(" ")){
      Object.defineProperty(el,key,{get:()=>rpc("get",id,key),set:v=>{if(key==="height"||key==="width")flush();rpc("set",id,key,v)}});
    }
    for(const kind of "click input change pointerdown pointermove pointerup pointerleave mousemove mousedown mouseup keyup keydown load resize submit".split(" ")){
      let val;
      Object.defineProperty(el,"on"+kind,{get:()=>val,set:v=>{if(val)el.removeEventListener(kind,val);val=v;el.addEventListener(kind,v)}});
    }
    objects.set(id,el);
    return el;
  }
  const doc=obj(0);
  doc.body=obj(1);
  doc.documentElement=doc.body;
  doc.getElementById=id=>obj(rpc("find",0,String(id)));
  doc.createElement=tag=>obj(rpc("create",0,String(tag)));
  doc.createElementNS=(ns,tag)=>obj(rpc("create",0,String(tag),ns==="http://www.w3.org/2000/svg"));
  doc.createTextNode=text=>obj(rpc("text",0,String(text)));
  doc.readyState="complete";
  const get=(id,key)=>rpc("get",id,key);
  let taskID=0,clock=rpc("now");
  const timers=new Map();
  function arm(fn,ms,interval,args,animation){
    if(typeof fn!=="function"||timers.size>128)return 0;
    const id=++taskID;
    const delay=animation?0:Math.max(12,Number(ms)||0);
    timers.set(id,{fn,args,at:clock+delay,interval:interval?delay:0,animation});
    return id;
  }
  const cancel=id=>timers.delete(id);
  let reduced=false;
  const motionQueries=new Map();
  function mediaQuery(q){
    const media=String(q);
    const preference=/^\s*\(\s*prefers-reduced-motion\s*:\s*(reduce|no-preference)\s*\)\s*$/i.exec(media)?.[1].toLowerCase();
    const query={
      media,get matches(){return preference ? reduced===(preference==="reduce") : false},
      addEventListener(type,fn){
        if(type!=="change"||!preference||typeof fn!=="function")return;
        if(!motionQueries.has(this))motionQueries.set(this,new Set());
        motionQueries.get(this).add(fn);
      },
      removeEventListener(type,fn){
        if(type!=="change")return;
        const listeners=motionQueries.get(this);
        listeners?.delete(fn);
        if(!listeners?.size)motionQueries.delete(this);
      }
    };
    return query;
  }
  Object.assign(globalThis,{
    window:globalThis,self:globalThis,document:doc,devicePixelRatio:1,
    addEventListener:listen.bind(doc),removeEventListener:remove.bind(doc),
    requestAnimationFrame:fn=>arm(fn,0,false,[],true),cancelAnimationFrame:cancel,
    setTimeout:(fn,ms,...args)=>arm(fn,ms,false,args,false),setInterval:(fn,ms,...args)=>arm(fn,ms,true,args,false),clearTimeout:cancel,clearInterval:cancel,
    performance:{now:()=>rpc("now")},console:{log(){},warn(){},error(){},info(){},debug(){},table(){}},
    getComputedStyle:el=>el.style,matchMedia:mediaQuery,
    Event:class{constructor(type,options){this.type=type;Object.assign(this,options)}}
  });
  Object.defineProperties(globalThis,{innerWidth:{get:()=>get(1,"clientWidth")},innerHeight:{get:()=>get(1,"clientHeight")}});
  function event(id,type,data){
    const el=obj(id);
    const e={...data,type,target:obj(data.target??id),currentTarget:el,preventDefault(){this.defaultPrevented=true},stopPropagation(){}};
    for(const item of (entries.get(id+":"+type)||[]).slice()){
      if(item.once)el.removeEventListener(type,item.fn);
      item.fn.call(el,e);
    }
    if(id===0&&typeof globalThis["on"+type]==="function")globalThis["on"+type](e);
  }
  return function dispatch(cmd,a,b,c){
    clock=rpc("now");
    if(cmd==="motion"&&reduced!==a){
      reduced=a;
      for(const [mq,listeners] of Array.from(motionQueries)){
        const e={type:"change",target:mq,currentTarget:mq,matches:mq.matches,media:mq.media};
        for(const fn of Array.from(listeners))fn.call(mq,e);
      }
    }
    if(cmd==="tick"){
      for(const [id,task] of Array.from(timers)){
        if(!timers.has(id)||task.at>clock)continue;
        if(task.interval)task.at=clock+task.interval;else timers.delete(id);
        if(task.animation)task.fn(clock);else task.fn(...task.args);
      }
    }
    if(cmd==="event")event(a,b,c||{});
    if(cmd==="listen")obj(a)?.addEventListener(b,new Function("event",c));
    if(cmd==="ready"){event(0,"DOMContentLoaded",{});event(0,"load",{})}
    flush();
    let delay=60000;
    for(const task of timers.values())delay=Math.min(delay,task.at-clock);
    return timers.size?Math.max(0,delay):-1;
  };
})(globalThis.__send);
delete globalThis.__send;
`;

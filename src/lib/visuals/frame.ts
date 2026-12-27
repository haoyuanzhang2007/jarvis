import purify from "dompurify";
import {cleanState,type VisualState} from "./spec";

const CONTROL='input[type="range"],input[type="checkbox"],input[type="radio"],select,details';
const disallowed="script,iframe,object,embed,link,base,meta,frame,frameset,noscript,template,portal,audio,video,source,track,foreignobject,foreignObject,applet,use,feImage,image,set,animateColor,mpath,discard";
const activeAttr=/^(on|src(?:set|doc)?$|poster$|action$|formaction$|form$|target$|ping$|download$|autofocus$|contenteditable$|is$|nonce$|popover|accesskey|background$)/i;
const unsafeStyle=/@import|@font-face|(?:image(?:-set)?|paint|element|cross-fade|expression)\s*\(|(?:url\s*\(\s*['"]?(?!#))|(?:https?|javascript|file|data|blob):|\\[0-9a-f]+/i;
const safeMotion=/^(?:x|x1|x2|y|y1|y2|r|d|rx|ry|cx|cy|width|height|opacity|fill|stroke|stroke-width|stroke-dashoffset|transform|offset|stop-color|stop-opacity)$/i;
const handler=/^on(click|change|input|pointer(?:down|up|move)|mousemove|mouse(?:down|up)|keydown|keyup)$/i;
const motion="animateMotion,animateTransform,animate";
const safeDataImage=/^data:image\/(?:png|gif|jpe?g|webp);base64,[a-z0-9+/=]+$/i;
const valueKey=(el:Element,index:number)=>"control:"+(el.id||index);
export const validStyle=(style:string)=>style.length<32_000&&!unsafeStyle.test(style);
export const permittedEvent=/^(?:click|dblclick|input|change|pointerdown|pointerup|pointermove|pointerleave|pointerenter|mouseenter|mouseleave|mousedown|mouseup|mousemove|keydown|keyup|focus|blur|touchstart|touchend|touchmove|wheel|reset|submit|toggle|resize|load|DOMContentLoaded)$/;
export type InlineListener={index:number;name:string;code:string};

export function canSetAttribute(name:string,value:string){
  if(!/^[a-z_][\w.:_-]{0,80}$/i.test(name)||activeAttr.test(name)||/^(?:href|xlink:href|attributename|name|idref|xmlns|styleSheet|encoding)$/i.test(name))return false;
  if(name.toLowerCase()==="type"&&/^(?:file|password|submit|image)$/i.test(value))return false;
  return validStyle(value)&&!/^(__proto__|constructor|prototype)$/i.test(value);
}

export function constrainCanvas(element:Element){
  if(element.localName!=="canvas")return;
  for(const name of ["width","height"]){
    const raw=element.getAttribute(name);
    if(raw!==null)element.setAttribute(name,String(Math.max(1,Math.min(2048,Math.floor(Number(raw)||1)))));
  }
}

export function prepareMarkup(frame:Document,source:string,allowCode:boolean,svgOnly=false){
  // A template's content is inert while links, loaders and handler attributes
  // are stripped. DOMPurify runs in place without parsing the string again.
  if(!purify.isSupported)throw new Error("HTML preview unavailable.");
  const template=document.createElement("template");
  template.innerHTML=source;
  const inert=template.content.ownerDocument;
  const root=inert.createElement("div");
  root.append(template.content);
  const programs:string[]=[];
  const listeners:InlineListener[]=[];
  const events=new WeakMap<Element,Array<{name:string;code:string}>>();
  let external=false;
  if(root.querySelectorAll("*").length>2400||root.querySelectorAll("canvas").length>8)throw new RangeError("Too many drawing elements.");
  for(const script of root.querySelectorAll("script")){
    if(script.hasAttribute("src")||script.getAttribute("type")==="module")external=true;
    else if(allowCode&&!svgOnly&&/^(?:application\/javascript|text\/javascript)?$/i.test(script.getAttribute("type")||"")){
      const text=script.textContent?.trim();
      if(text)programs.push(text);
    }
  }
  root.querySelectorAll(disallowed).forEach(el=>el.remove());
  if(svgOnly){
    const svg=root.querySelector("svg");
    root.replaceChildren(...svg?[svg]:[]);
  }
  for(const el of root.querySelectorAll("*")){
    const name=el.localName.toLowerCase();
    if(name==="style"&&!validStyle(el.textContent||"")){el.remove();external=true;continue}
    if(name==="input"&&/^(file|password|image)$/i.test(el.getAttribute("type")||"")){el.remove();continue}
    if(name==="animate"&&!safeMotion.test(el.getAttribute("attributeName")||"")||name==="animatetransform"&&el.getAttribute("attributeName")!=="transform"){el.remove();continue}
    for(const attr of [...el.attributes]){
      const key=attr.name.toLowerCase(),v=attr.value;
      if(key==="src"&&name==="img"&&safeDataImage.test(v))continue;
      if(key==="src"||key==="srcset")external=true;
      if(allowCode&&!svgOnly&&handler.test(key)&&v.length<2048){
        const list=events.get(el)??[];
        list.push({name:key.slice(2),code:v});events.set(el,list);
      }
      if(activeAttr.test(key)||/^(?:href|xlink:href|action|formaction)$/i.test(key)||
        key!=="xmlns"&&!validStyle(v)||key==="id"&&/^(?:__proto__|constructor|prototype)$/.test(v))el.removeAttribute(attr.name);
    }
    constrainCanvas(el);
  }
  purify.sanitize(root,{IN_PLACE:true,USE_PROFILES:{html:true,svg:true,svgFilters:false},
    FORBID_TAGS:disallowed.split(","),
    ADD_TAGS:["style",...motion.split(",").map(tag=>tag.toLowerCase())],
    ADD_ATTR:["path","values","keytimes","keypoints","keysplines","repeatcount","repeatdur","dur","begin","end","attributename","calcmode","from","to","by","additive","accumulate","rotate"]});
  root.querySelectorAll("*").forEach((el,index)=>{
    for(const entry of events.get(el)??[])listeners.push({...entry,index});
    if(el.localName==="input")el.setAttribute("autocomplete","off");
  });
  const fragment=frame.createDocumentFragment();
  for(const node of root.querySelectorAll("canvas")){
    const w=node.width||300,h=node.height||150;
    if(!node.style.aspectRatio)node.style.aspectRatio=w+"/"+h;
    if(!node.style.height)node.style.height="auto";
    if(!node.style.width&&!node.hasAttribute("width"))node.style.width="300px";
    if(!node.style.display)node.style.display="inline-block";
  }
  fragment.append(...root.childNodes);
  return {fragment,programs,listeners,external};
}

export function restoreControls(body:HTMLElement,state:VisualState|null){
  if(!state)return;
  body.querySelectorAll<HTMLInputElement>(CONTROL).forEach((el,i)=>{
    const current=state[valueKey(el,i)];
    if(el.localName==="details"){if(typeof current==="boolean")el.toggleAttribute("open",current)}
    else if(typeof current==="boolean"&&["radio","checkbox"].includes(el.type))el.checked=current;
    else if(typeof current==="string")el.value=current;
  });
}

export function captureControls(body:HTMLElement):VisualState|null{
  const state:VisualState={};
  body.querySelectorAll<HTMLInputElement>(CONTROL).forEach((el,i)=>{
    state[valueKey(el,i)]=el.localName==="details"?el.hasAttribute("open"):["checkbox","radio"].includes(el.type)?el.checked:el.value;
  });
  return cleanState(state);
}

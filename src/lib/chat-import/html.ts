import {webLink as href} from "./references";
import {parse,type DefaultTreeAdapterTypes as Types} from "parse5";
import {displayRows,findThreads,fromEmbeddedScripts} from "./share-stream";
import {conversationFromText,ImportProblem,line,titleOf,type Conversation,type Turn} from "./transcript";

type Node=Types.Node;
type Element=Types.Element;
const isElement=(n:Node):n is Element=>"tagName" in n;
const children=(n:Node):Node[]=>"childNodes" in n?n.childNodes:[];
const attr=(e:Element,key:string)=>e.attrs.find(a=>a.name===key)?.value??"";
const has=(e:Element,key:string)=>e.attrs.some(a=>a.name===key);
const authorOf=(e:Element)=>attr(e,"data-message-author-role")||attr(e,"data-message-role")||attr(e,"data-turn")||attr(e,"data-author");
function matches(n:Node,check:(e:Element)=>boolean,skip?:(e:Element)=>boolean,depth=0):Element[]{
  if(depth>120)return [];
  if(isElement(n)){
    if(skip?.(n))return [];
    if(check(n))return [n];
  }
  return children(n).flatMap(el=>matches(el,check,skip,depth+1));
}
function rawText(n:Node,depth=0):string{
  if(depth>120)return "";
  if("value" in n)return n.value;
  return children(n).map(node=>rawText(node,depth+1)).join("");
}

const omit=new Set("script style link meta button iframe nav svg img canvas audio video textarea input select noscript template dialog form details-drawer".split(" "));
const chrome=new Set(["data-message-attribution","data-message-actions","data-message-intervention",
  "data-conversation-recovery","data-conversation-ads-supplement","data-conversation-content-end",
  "data-user-file-attachments","data-assistant-thinking","data-assistant-reasoning",
  "data-assistant-reasoning-summary","data-cot","data-cot-summary"]);
function hidden(el:Element){
  const channel=attr(el,"data-message-channel");
  const author=authorOf(el);
  return /^(?:tool|developer|system|analysis|reasoning)$/i.test(author)||
    el.attrs.some(a=>chrome.has(a.name))||
    /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important\s*)?(?:;|$)/i.test(attr(el,"style"))||
    omit.has(el.tagName)||attr(el,"aria-hidden")==="true"||el.attrs.some(a=>a.name==="hidden")||
    !!channel&&channel!=="final"||/(?:^|\s)(?:sr-only|hidden|katex-html)(?:$|\s)/.test(attr(el,"class"))||
    /^(?:button|toolbar|menu|navigation)$/.test(attr(el,"role"))||
    /(?:thinking|thought|reasoning|copy-turn|response-actions|feedback)/.test(attr(el,"data-testid"));
}
const marker=(tag:string,attrs:Element)=>{
  const value=authorOf(attrs);
  if(value==="user"||value==="assistant")return value;
  if(tag==="article"||attr(attrs,"data-testid").startsWith("conversation-turn-")){
    const header=matches(attrs,e=>/^h[1-6]$/.test(e.tagName))[0];
    const label=header?line(rawText(header)):"";
    if(/^(?:you said|you|你说|你說)[:：]?$/i.test(label))return "user";
    if(/^(?:ChatGPT(?:\s*(?:said|说|說))?|assistant)[:：]?$/i.test(label))return "assistant";
  }
  return null;
};
function visibleText(n:Node,depth=0):string{
  if(depth>120)return "";
  if("value" in n)return n.value;
  if(isElement(n)){
    if(hidden(n))return "";
    if(n.tagName==="br")return "\n";
  }
  return children(n).map(child=>visibleText(child,depth+1)).join("");
}
const normalize=(s:string)=>s.replace(/[ \t]+\n/g,"\n").replace(/\n{3,}/g,"\n\n").trim();

function raised(text:string,upper:boolean){
  const normal="0123456789+-=()";
  const script=upper?"⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾":"₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎";
  const chars=Array.from(text);
  if(chars.every(c=>normal.includes(c)))return chars.map(c=>script[normal.indexOf(c)]).join("");
  // Preserve non-numeric indices and powers even if Unicode lacks the glyph.
  if(/^[a-zA-Z0-9]+$/.test(text))return "\\({}"+(upper?"^":"_")+"{"+text+"}\\)";
  return (upper?"^":"_")+"("+text+")";
}

function markdown(n:Node,level=0):string{
  if(level>96)return "";
  if("value" in n)return n.value.replace(/\u00a0/g," ").replace(/[\n\r\t ]+/g," ");
  const content=()=>children(n).map(child=>markdown(child,level+1)).join("");
  if(!isElement(n))return content();
  if(n.tagName==="img"){
    const alt=attr(n,"alt").trim(),src=href(attr(n,"src"));
    return src?"["+(alt||"Image")+"]("+src+")":alt;
  }
  if(hidden(n))return "";
  const tag=n.tagName,cls=attr(n,"class");
  if(tag==="sup"||tag==="sub")return raised(content(),tag==="sup");
  const source=attr(n,"data-math")||attr(n,"data-latex")||attr(n,"data-tex");
  if(source&&source.length<=8192&&!/[\n\r]/.test(source)){
    return attr(n,"data-display")==="block"||tag==="div"?"\n\n\\["+source+"\\]\n\n":"\\("+source+"\\)";
  }
  if(tag==="math"||/(?:^|\s)katex(?:-display)?(?:$|\s)/.test(cls)){
    const annotation=matches(n,e=>e.tagName==="annotation"&&attr(e,"encoding").includes("tex"))[0];
    if(annotation){
      const value=rawText(annotation).trim();
      return /\bkatex-display\b/.test(cls)||attr(n,"display")==="block"?"\n\n\\["+value+"\\]\n\n":"\\("+value+"\\)";
    }
  }
  if(tag==="pre"){
    const code=matches(n,e=>e.tagName==="code",hidden)[0]??n;
    const text=visibleText(code).replace(/\n$/,"");
    const lang=/(?:language-|lang-)([\w#.+-]+)/.exec(attr(code,"class")+" "+cls)?.[1]??attr(n,"data-language").replace(/[^\w#.+-]/g,"");
    let width=3;for(const part of text.matchAll(/`+/g))width=Math.max(width,part[0].length+1);
    const fence="`".repeat(width);
    return "\n\n"+fence+lang+"\n"+text+"\n"+fence+"\n\n";
  }
  if(tag==="code"){
    const value=visibleText(n);
    return value.includes("`")?"``"+value+"``":"`"+value+"`";
  }
  if(tag==="table"){
    const rows=matches(n,e=>e.tagName==="tr",hidden).map(row=>
      matches(row,e=>e.tagName==="th"||e.tagName==="td",hidden)
        .map(e=>normalize(markdown(e,level+1)).replace(/\n/g," ").replaceAll("|","\\|")));
    const size=rows.reduce((width,row)=>Math.max(width,row.length),0);
    if(!size)return "";
    if(size*rows.length>20_000)throw new ImportProblem("large");
    const lines=rows.map(row=>"| "+Array.from({length:size},(_,i)=>row[i]??"").join(" | ")+" |");
    lines.splice(1,0,"|"+" --- |".repeat(size));
    return "\n\n"+lines.join("\n")+"\n\n";
  }
  if(tag==="ol"||tag==="ul"){
    const items=children(n).filter((e):e is Element=>isElement(e)&&e.tagName==="li"&&!hidden(e));
    return "\n\n"+items.map((item,i)=>(tag==="ol"?(i+(Number(attr(n,"start"))||1))+". ":"- ")+normalize(markdown(item,level+1)).replace(/\n+/g,"\n  ")).join("\n")+"\n\n";
  }
  if(tag==="br")return "\n";
  if(tag==="hr")return "\n\n---\n\n";
  const text=content();
  if(!text.trim())return text;
  if(tag==="strong"||tag==="b")return "**"+text+"**";
  if(tag==="em"||tag==="i")return "*"+text+"*";
  if(tag==="s"||tag==="del")return "~~"+text+"~~";
  if(tag==="a"){
    const dest=href(attr(n,"href"));
    return dest?"["+text.trim()+"]("+dest+")":text;
  }
  if(tag==="blockquote")return "\n\n"+text.trim().split("\n").map(s=>"> "+s).join("\n")+"\n\n";
  if(/^h[1-6]$/.test(tag))return "\n\n"+"#".repeat(Number(tag[1]))+" "+text.trim()+"\n\n";
  if(tag==="p")return "\n\n"+text.trim()+"\n\n";
  if(["div","section","article","figure","figcaption"].includes(tag))return "\n"+text.trim()+"\n";
  return text;
}

function answerBody(node:Element){
  if(/\bwhitespace-pre-wrap\b/.test(attr(node,"class")))return visibleText(node).trim();
  // Current public pages use a list of data-message-role items. Select the
  // actual message body, skipping attribution, controls and recovery slots.
  const copies=matches(node,e=>has(e,"data-user-message-copy"),hidden);
  if(copies.length)return copies.map(e=>visibleText(e).trim()).filter(Boolean).join("\n\n");
  const content=matches(node,e=>has(e,"data-assistant-markdown-root")||/(?:^|\s)markdown(?:\s|$)/.test(attr(e,"class")),hidden);
  const source=content.length?content:[node];
  const text=source.map(e=>markdown(e)).join("\n\n").trim();
  // Preserve all spacing in fenced code, normalize gaps between blocks.
  const chunks:string[]=[];
  let open="",part="";
  for(const row of text.split("\n")){
    if(!open){
      open=/^`{3,}/.exec(row)?.[0]??"";
      if(open){chunks.push(normalize(part));part=""}
    }else if(row.trim()===open){
      chunks.push(part+row);part="";open="";continue;
    }
    part+=row+"\n";
  }
  chunks.push(open?part:normalize(part));
  return chunks.filter(Boolean).join("\n\n").replace(/^(?:#+ )?(?:You said|ChatGPT said|你说|你說|ChatGPT 说|ChatGPT 說)[:：]\s*/i,"");
}

/** parse5 is inert. No DOM construction, resource requests or script execution. */
export function conversationsFromHTML(html:string,clipboard=false,onAttachment?:Parameters<typeof displayRows>[2]):Conversation[]{
  if(html.length>18_000_000)throw new ImportProblem("large");
  const tree=parse(html);
  const title=matches(tree,e=>e.tagName==="title")[0];
  const name=title?line(rawText(title)).replace(/^ChatGPT\s*[-–—|]\s*/i,""):"";
  const heading=/^(ChatGPT|Check out this chat)$/i.test(name)?"":name;
  if(!clipboard){
    const scripts=matches(tree,e=>e.tagName==="script");
    const transcript=scripts.find(e=>attr(e,"id")==="octane-conversation-transcript"&&attr(e,"type")==="application/json");
    if(transcript){
      let data:unknown;
      try{data=JSON.parse(rawText(transcript))}catch{throw new ImportProblem("incomplete")}
      return [displayRows(data,heading,onAttachment)];
    }
    for(const script of scripts.filter(e=>attr(e,"id")==="__NEXT_DATA__"||attr(e,"type")==="application/json")){
      try{
        const found=findThreads(JSON.parse(rawText(script)));
        if(found.length)return found;
      }catch{/* rendered messages can still be available */}
    }
    const embedded=fromEmbeddedScripts(scripts.map(e=>rawText(e)));
    if(embedded.length)return embedded;
  }
  const transcript=matches(tree,e=>has(e,"data-conversation-transcript"),hidden)[0];
  if(matches(transcript??tree,e=>has(e,"data-transcript-spacer")).length)throw new ImportProblem("incomplete");
  const nodes=matches(transcript??tree,e=>!!marker(e.tagName,e),hidden);
  const turns:Turn[]=[];
  let missing=0;
  for(const n of nodes){
    const role=marker(n.tagName,n);
    if(!role)continue;
    const messages=matches(n,e=>attr(e,"data-message-author-role")===role,hidden);
    const body=(messages.length?messages:[n]).map(answerBody).filter(Boolean).join("\n\n");
    const before=missing;
    for(const files of matches(n,e=>has(e,"data-user-file-attachments"))){
      missing+=Math.max(1,matches(files,e=>attr(e,"role")==="listitem").length);
    }
    missing+=matches(n,e=>["canvas","iframe","video","audio"].includes(e.tagName)).length;
    if(body)turns.push({role,body});
    else if(missing>before)turns.push({role,body:"",unavailable:Array(missing-before).fill("file")});
  }
  if(!turns.length){
    if(clipboard&&!transcript&&!nodes.length){
      const root=matches(tree,e=>e.tagName==="body")[0];
      const text=root&&answerBody(root);
      if(text)return [conversationFromText(text)];
    }
    return [];
  }
  return [{title:titleOf(heading,turns),turns,missing}];
}

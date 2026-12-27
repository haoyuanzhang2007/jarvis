"use client";

import {useLayoutEffect,useRef,type ReactNode} from "react";
import {ChevronRight,FileText,Check,Image as Picture,Play,ArrowUpRight, File,Paperclip} from "lucide-react";
import {Z} from "@/lib/design-tokens";

const labels:Record<string,[string,string]> = {
  "Text":["Just start writing with plain text","开始书写纯文本"],
  "Heading 1":["Big section heading","大号章节标题"],
  "Heading 2":["Medium section heading","中号章节标题"],
  "Heading 3":["Small section heading","小号章节标题"],
  "Heading 4":["Smaller section heading","更小的章节标题"],
  "Bulleted list":["Create a simple bulleted list","创建简单的项目列表"],
  "Numbered list":["Create a numbered list","创建编号列表"],
  "To-do list":["Track tasks with a to-do list","用待办列表跟踪任务"],
  "Toggle":["Hide and show content inside a toggle","展开或收起列表中的内容"],
  "Page":["Embed a sub-page inside this page","在本页中添加子页面"],
  "Callout":["Make writing stand out","突出显示重要内容"],
  "Quote":["Capture a quote","添加一段引文"],
  "Table":["Add simple tabular content to your page","在页面中添加简单表格"],
  "Divider":["Visually divide blocks","在内容块之间添加分隔线"],
  "Link to page":["Link to an existing page","链接到已有页面"],
  "Code":["Capture a code snippet","添加代码片段"],
  "Bookmark":["Save a link as a visual bookmark","将链接保存为可预览的书签"],
  "HTML":["Upload or link an HTML file","上传或链接 HTML 文件"],
  "Tabs":["Organize content into tabs","用标签页组织内容"],
  "Custom block":["Build custom UI that sits inline on this page","在本页中构建交互式区块"],
  "Custom page":["Build a full-page custom interface","构建全屏自定义页面"],
  "Equation":["Display a standalone math equation","单独显示数学公式"],
  "Mention an agent":["Work with an agent on this page","让 AI 助手处理本页内容"],
};

/** Small, local examples. No embeds, database requests or preview iframes are
 * created when a user navigates the command list. */
function Example({name,zh}:{name:string;zh:boolean}){
  const rows=zh?["研究计划","参考资料","实验记录"]:["Research plan","Reading list","Lab notes"];
  const steps=zh?["观察潮汐","记录水位","比较结果"]:["Observe the tide","Record the depth","Compare readings"];
  const heading=/^(Toggle h|H)eading ([1-6])/.exec(name);
  if(heading)return <div className="slash-demo-heading" style={{fontSize:[0,23,19,16,13,12,11][+heading[2]]}}>
    {name.startsWith("Toggle")&&<ChevronRight/>}{zh?"海岸生态":"Coastlines"}</div>;
  if(name.startsWith("Columns"))return <div className="slash-demo-columns">
    {Array.from({length:Number(name.at(-1))},(_,i)=><span key={i}><Picture/>{rows[i%3]}</span>)}
  </div>;
  if (name==="Table"||name==="Table view"||name==="List view"||name==="Feed view"||name==="Database"||name==="Database - Inline"||name==="Linked database") {
    return <div className="slash-demo-table">
      <div>{zh?"名称":"Name"}<span>{zh?"状态":"Status"}</span></div>
      {rows.concat(zh?"草稿":"Field log").map((row,i)=><div key={row}>
        <FileText/>{row}<span data-index={i}>{i%2?zh?"完成":"Done":zh?"进行中":"In progress"}</span></div>)}
    </div>;
  }
  if(name==="Calendar view"||name==="Timeline view")return <div className="slash-demo-calendar">
    {Array.from({length:35},(_,i)=><span key={i}>{i<31?i+1:""}</span>)}
  </div>;
  if(name==="Board view"||name==="Gallery view")return <div className="slash-demo-board" data-pictures={name==="Gallery view"}>
    {rows.slice(0,2).map((row,i)=><div key={row}><strong>{row}</strong>
      {[steps[i],steps[i+1]].map(step=><span key={step}>{step}</span>)}</div>)}
  </div>;
  if(name.toLowerCase().includes("chart")||name==="Dashboard view"){
    if(name==="Donut chart")return <div className="slash-demo-donut"/>;
    if(name==="Number chart")return <strong style={{fontSize:27,fontWeight:570}}>2,468</strong>;
    return <svg viewBox="0 0 125 82" width="122">
      <path d="M5 5V74H120" fill="none" stroke="#ddd"/>
      {name==="Line chart"?<path d="M5 70 27 48 50 54 73 25 94 37 119 8" stroke="#5999e6" strokeWidth="3" fill="none"/>:
      [35,54,20,59,49].map((n,i)=><rect key={n} rx="2" {...(name==="Horizontal bar chart"?{x:6,y:8+i*13,width:n*1.85,height:9}:{x:13+i*21,y:74-n,width:14,height:n})} fill={i===3?"#549af0":"#88b7f1"}/>)}
    </svg>;
  }
  if(name.startsWith("Custom")||name==="Map view")return <div className="slash-demo-map">
    <svg viewBox="0 0 138 86" width="138">
      <path d="M-4 67 15 41 60 44 92 -2M113 90 71 25 27 0M-5 18 146 76" fill="none" stroke="#f7f6df" strokeWidth="6"/>
      <path d="M40 91 Q70 52 99 60 T154 10" stroke="#c6e6fc" strokeWidth="12" fill="none"/>
      {[[35,31],[85,51],[113,18]].map(([x,y])=><circle key={x} cx={x} cy={y} r="5" stroke="white" strokeWidth="2" fill="#3288d9"/>)}
    </svg></div>;
  const links=(items: string[], icon:(i:number)=>ReactNode)=><div className="slash-demo-lines">
    {items.map((item,i)=><div key={item}>{icon(i)}{item}</div>)}</div>;
  switch(name){
    case "Text":return <div className="slash-demo-prose">{zh?<>在日出时，海水<b>退去</b>，岩石上的<em>潮池</em>露出了水面。</>:<>At low tide, <em>shallow pools</em> sheltered by the rocks reveal the <b>life along the shore</b>.</>}</div>;
    case "Bulleted list":return links(steps,()=> <b>•</b>);
    case "Numbered list":return links(steps,i=><span>{i+1}.</span>);
    case "To-do list":return links(steps.slice(0,2),i=><span className="slash-demo-check">{i===0&&<Check/>}</span>);
    case "Toggle":return links(rows,i=>i===0?<ChevronRight style={{transform:"rotate(90deg)"}}/>:<span style={{marginInlineStart:19}}>•</span>);
    case "Page":return links(rows,()=> <FileText/>);
    case "Link to page":case "Mention a page or data source":return links([rows[2]],()=> <ArrowUpRight/>);
    case "Table of contents":return links(rows,i=><span style={{marginInlineStart:i*11}}>↳</span>);
    case "Callout":return <span className="slash-demo-callout">💡 {zh?"潮位在一天内不断变化。":"Tide levels change throughout the day."}</span>;
    case "Quote":return <span className="slash-demo-quote">{zh?"每一次观测都是新的起点。":"Start with what you can observe."}</span>;
    case "Divider":return <span style={{width:"86%",borderTop:"1px solid #ddd"}}/>;
    case "Code":return <code>npm install</code>;
    case "Equation":case "Inline equation":return <i style={{fontSize:21,fontFamily:"Georgia"}}>∫ x² dx</i>;
    case "Tabs":return <div className="slash-demo-tabs"><b>{rows[0]}</b> {rows[1]}<hr/>{steps[0]}</div>;
    case "Image":case "Video":case "Bookmark":return <div className="slash-demo-scene">{name==="Video"&&<Play/>}</div>;
    case "File":return links(["Notes.pdf"],()=> <Paperclip/>);
    case "Audio":return <div style={{display:"flex",alignItems:"center",gap:8}}><Play size={12}/> ━━━━━━ 2:15</div>;
    case "Button":return <span className="slash-demo-callout" style={{padding:5}}>＋ {zh?"新建任务":"New task"}</span>;
    case "Breadcrumb":return <div style={{display:"flex",alignItems:"center",gap:2}}><File size={12}/>{rows[0]}<ChevronRight size={12}/>{rows[1]}</div>;
    default:return null;
  }
}

export function SlashPreview({anchor,label,hint,locale}:{anchor:HTMLButtonElement;label:string;hint:string;locale:string}){
  const node=useRef<HTMLDivElement>(null);
  const zh=locale.startsWith("zh");
  useLayoutEffect(()=>{
    const tip=node.current;
    if(!tip)return;
    const list=anchor.closest<HTMLElement>('[role="listbox"]');
    const place=()=>{
      const row=anchor.getBoundingClientRect();
      const area=list?.getBoundingClientRect();
      const rect=tip.getBoundingClientRect();
      const left=(area?.left??row.left)-rect.width-2, right=(area?.right??row.right)+2;
      if(!anchor.isConnected || (area && (row.bottom<=area.top || row.top>=area.bottom)) ||
          (right+rect.width>window.innerWidth-6 && left<6)){
        tip.style.visibility="hidden";return;
      }
      tip.style.visibility="visible";
      tip.style.left=Math.round(right+rect.width<=window.innerWidth-6?right:left)+"px";
      tip.style.top=Math.round(Math.max(8,Math.min(window.innerHeight-rect.height-8,row.y+(row.height-rect.height)/2)))+"px";
    };
    place();
    window.addEventListener("resize",place);
    list?.addEventListener("scroll",place,{passive:true});
    return ()=>{
      window.removeEventListener("resize",place);
      list?.removeEventListener("scroll",place);
    };
  },[anchor,label]);
  const example=Example({name:label,zh});
  return <div className="slash-preview" aria-hidden="true" ref={node} style={{zIndex:Z.popover+1}}>
    {example && <div className="slash-example">{example}</div>}
    {labels[label]?.[zh?1:0]??hint}
  </div>;
}

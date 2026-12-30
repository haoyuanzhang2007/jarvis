"use client";
import { shortcutText, useIsMac } from "@/lib/use-is-mac";
import {useState} from "react";
import Link from "next/link";
import {Title} from "@radix-ui/react-dialog";
import {ArrowUpRight,BookOpen,Bot,ChartNoAxesCombined,ChevronLeft,Mic,PackageOpen,Repeat2,X} from "lucide-react";
import {Dialog,DialogContent} from "@/components/ui/dialog";
import {desktopLabel} from "@/lib/desktop-locale";

type Topic="guide"|"updates"|"blocks"|"meetings"|"agents"|"routines";
const topics=[
 {id:"guide",icon:BookOpen,title:"Getting started",href:"",action:"Open Home",
  en:["Use ⌘ K to find a page, ⌘ T to open a tab and ⌘ ⇧ T to reopen a closed one.",
      "On a page, type / to insert a block. Hover over a paragraph and drag its six-dot handle to move it. Select a phrase and press ⌘ ⇧ M to leave a comment.",
      "The Home, Chats and Meetings tabs each have their own shortcuts. Choose Customize sidebar to arrange them."],
  zh:["用 ⌘ K 查找页面，⌘ T 打开标签页，⌘ ⇧ T 重新打开刚关闭的标签页。",
      "在页面中输入 / 插入区块。将指针悬停在段落上，拖动六点手柄来移动段落。选中文字后按 ⌘ ⇧ M 添加批注。",
      "主页、对话、会议都有独立的入口。打开「自定义侧边栏」即可调整顺序和常用内容。"]},
 {id:"blocks",icon:ChartNoAxesCombined,title:"Custom blocks",href:"/library",action:"Open Library",
  en:["Type /custom block on a page. Start with a template or add HTML, CSS and JavaScript in the editor.",
      "In chat, ask for an interactive chart or a worked example. Insert it into a page to keep the controls and source together.",
      "Use the handle beside the block to move it. Drag inside a chart to interact with it."],
  zh:["在页面里输入 /custom block，从模板开始，或在编辑器中添加 HTML、CSS 和 JavaScript。",
      "在对话中让 AI 制作交互图表或例题演示，再插入页面。控件和源代码会一起保存。",
      "拖动区块旁的手柄可以移动它。要操作图表，请在图表内部拖动。"]},
 {id:"meetings",icon:Mic,title:"Meeting notes",href:"/meetings",action:"Open meetings",
  en:["Type /meeting to add meeting notes. Choose the language and audio source before you start recording.",
      "Review the transcript alongside your notes. Ask Codex for a summary when the text is ready, or add follow-up tasks to the page."],
  zh:["输入 /meeting 添加会议记录。开始录音前选择语言和音频来源。",
      "对照自己的笔记检查转录文本，再让 Codex 整理成摘要或把后续任务写进页面。"]},
 {id:"agents",icon:Bot,title:"Custom agents",href:"/ai",action:"Open AI chat",
  en:["Open Chats and use the plus beside Agents to save a role, instructions and a model. Add reference pages and skills for tasks you repeat.",
      "Mention the agent in a comment or start a chat. When you ask it to edit a document, open the work log to review or undo the changes."],
  zh:["打开「对话」，点击「智能体」旁的加号，保存角色、指令和模型。给常做的任务添加参考页面和技能。",
      "在评论里 @ 智能体，或直接开始对话。让它修改文档后，可以在工作记录里查看和撤销改动。"]},
 {id:"routines",icon:Repeat2,title:"Routines",href:"/library?tab=routines",action:"Open routines",
  en:["In Library, choose Routines and set a time zone and a task. A new schedule starts paused.",
      "Enabled schedules use local Codex while this workspace is open. In the agent’s Activity tab you can stop a run and open its chat."],
  zh:["在资料库的「定时任务」中选择时区并填写任务。新建的计划默认暂停。",
      "启用后，工作区打开时会使用本机 Codex 运行。在智能体的「活动」中可以停止任务并查看对话。"]},
] as const;

export function WorkspaceGuide({initial,base,locale,close,member,canSchedule}:{
 initial:Topic;base:string;locale:string;close:()=>void;member:boolean;canSchedule:boolean
}){
 const [topic,show]=useState<Topic>(initial);
  const appleKeys = useIsMac();
 const zh=locale.startsWith("zh");
 const t=(s:string)=>desktopLabel(locale,s);
 const item=topics.find(a=>a.id===topic);
 const Icon=item?.icon??PackageOpen;
 const releases=topics.filter(a=>a.id!=="guide"&&(a.id!=="routines"||canSchedule));
 const canOpen=item?.id==="guide"||item?.id==="blocks"||member;
 return <Dialog open onOpenChange={next=>{if(!next)close()}}>
  <DialogContent className="workspace-guide">
   <header>
    <button className="shell-icon focus-ring" aria-label={t("Close")} onClick={close}><X/></button>
    {item&&<button className="guide-back focus-ring" onClick={()=>show("updates")}><ChevronLeft/>{t("What’s new?")}</button>}
   </header>
   <Icon/>
   <Title>{t(item?.title??"What’s new?")}</Title>
   {item?<article>
     {item[zh?"zh":"en"].map(text=><p key={text}>{shortcutText(text,appleKeys)}</p>)}
     {canOpen&&<Link className="focus-ring" onClick={close} href={base+item.href}>{t(item.action)}<ArrowUpRight/></Link>}
    </article>:releases.map(entry=><button className="guide-topic focus-ring" key={entry.id} onClick={()=>show(entry.id)}>
      <entry.icon/><span><b>{t(entry.title)}</b><small>{entry[zh?"zh":"en"][0]}</small></span>
    </button>)}
  </DialogContent>
 </Dialog>;
}

"use client";
import {useEffect,useRef,useState,type ClipboardEvent} from "react";
import {Title,Description} from "@radix-ui/react-dialog";
import {ArrowLeft,ArrowRight,Check,FileInput,FilePlus,FileUp,Link2,LoaderCircle,MessageSquare,Search,X} from "lucide-react";
import {useRouter} from "next/navigation";
import {toast} from "sonner";
import {Dialog,DialogContent} from "@/components/ui/dialog";
import {conversationChoices} from "@/lib/visuals/session";
import {conversationDoc} from "@/lib/chat-import/document";
import type {ImportReply,Summary} from "@/lib/chat-import/archive";
import {ImportProblem,shareURL,validConversation,type Conversation,type ImportIssue} from "@/lib/chat-import/transcript";
import {Markdown} from "@/components/markdown";
import {focusInsertion,insertionMessage,insertIntoPage,canInsertIntoPage} from "@/lib/visuals/insert";
import {privateChatLink} from "@/lib/chat-import/share-link";
import {issues,makeReader,readPasted,requestChat} from "./reader";

type Props={
  initialFile?:File;
  workspaceId:string;locale:string;pageId?:string|null;pageName?:string;threadId?:string;at?:number;close:()=>void;
};
export default function ChatImportDialog({workspaceId,locale,pageId,pageName,at,threadId,initialFile,close}:Props){
  const zh=locale.startsWith("zh");
  const t=(en:string,cn:string)=>zh?cn:en;
  const router=useRouter();
  const [mode,setMode]=useState<"paste"|"file">(initialFile?"file":"paste");
  const [value,setValue]=useState("");
  const html=useRef("");
  const focusAfter=useRef<string|null>(null);
  const [conversation,setChat]=useState<Conversation>();
  const [list,setList]=useState<Summary[]>([]);
  const [title,setTitle]=useState("");
  const [issue,setIssue]=useState<ImportIssue>();
  const [search,setSearch]=useState("");
  const [count,setCount]=useState(60);
  const [progress,setProgress]=useState(0);
  const [loading,setLoading]=useState(!!threadId);
  const [saving,setSaving]=useState(false);
  const [render,setRender]=useState(!!threadId);
  const [name,setName]=useState("");
  const [peek,setPeek]=useState(4);
  const file=useRef<HTMLInputElement>(null);
  const pasteField=useRef<HTMLTextAreaElement>(null);
  const returnToPaste=useRef(false);
  const reader=useRef<ReturnType<typeof makeReader>|undefined>(undefined);
  const request=useRef<AbortController|undefined>(undefined);
  const [insert,setInsert]=useState(()=>!!pageId&&canInsertIntoPage(pageId));
  const current=pageId&&canInsertIntoPage(pageId);
  const intoPage=current&&insert;
  const choose=(chat:Conversation)=>{
    setChat(chat);setTitle(chat.title);setIssue(undefined);
    setLoading(false);setPeek(4);
  };
  useEffect(()=>{
    const controller=new AbortController();
    if(threadId)void requestChat<{conversation:Conversation}>({action:"thread",workspaceId,threadId},controller.signal)
      .then(data=>{if(!controller.signal.aborted)choose(validConversation(data.conversation))})
      .catch(e=>{if(!controller.signal.aborted){setIssue(e instanceof ImportProblem?e.issue:"network");setLoading(false)}});
    return ()=>{controller.abort();reader.current?.dispose();request.current?.abort()};
  },[workspaceId,threadId]);

  const processed=(reply:ImportReply)=>{
    if(reply.type==="progress"){setProgress(reply.done);return}
    setLoading(false);setProgress(0);
    if(reply.type==="error")setIssue(reply.issue);
    if(reply.type==="result")choose(reply.conversation);
    if(reply.type==="list")setList(reply.entries.slice().sort((a,b)=>(b.time??0)-(a.time??0)));
  };
  function openFile(f?:File){
    if(!f||saving||loading)return;
    setIssue(undefined);setLoading(true);setName(f.name);setList([]);setSearch("");setCount(60);setProgress(0);
    reader.current?.dispose();reader.current=makeReader(processed);
    reader.current.send({type:"read",file:f});
  }
  const loadInitial = useRef(openFile);
  useEffect(()=>{
    if (!initialFile || threadId) return;
    const timer = window.setTimeout(()=>loadInitial.current(initialFile), 0);
    return ()=>window.clearTimeout(timer);
  },[initialFile,threadId]);
  useEffect(()=>{
    const field=pasteField.current;
    if(!returnToPaste.current||!field||conversation||loading)return;
    returnToPaste.current=false;
    field.focus({preventScroll:true});
    if(shareURL(field.value)||privateChatLink(field.value))field.select();
  },[conversation,loading,issue]);
  function paste(e:ClipboardEvent<HTMLTextAreaElement>){
    const markup=e.clipboardData.getData("text/html");
    const plain=e.clipboardData.getData("text/plain");
    if(!markup||e.currentTarget.value&&e.currentTarget.selectionEnd-e.currentTarget.selectionStart!==e.currentTarget.value.length)return;
    e.preventDefault();
    html.current=markup;
    setValue(plain||t("Pasted conversation","已粘贴的对话"));setIssue(undefined);
  }
  async function preview(){
    if(!value.trim()||loading)return;
    const controller=new AbortController();
    request.current=controller;
    setIssue(undefined);setLoading(true);
    try{
      const result=await readPasted(workspaceId,value,html.current,controller.signal);
      if(!controller.signal.aborted)choose(result);
    }catch(e){
      if(!controller.signal.aborted&&!(e instanceof DOMException&&e.name==="AbortError")){
        returnToPaste.current=true;
        setIssue(e instanceof ImportProblem?e.issue:"network");
      }
    }
    finally{if(!controller.signal.aborted)setLoading(false)}
  }
  function back(){
    setIssue(undefined);
    if(conversation){
      returnToPaste.current=mode==="paste"&&!list.length;
      setChat(undefined);return
    }
    if(list.length){setList([]);setName("");reader.current?.dispose();return}
    close();
  }
  async function save(){
    if(!conversation||!title.trim()||saving)return;
    setSaving(true);setIssue(undefined);
    const content={...conversation,title:title.trim()};
    try{
      if(intoPage&&pageId){
        const doc=conversationDoc(content,{zh,includeTitle:true,renderExamples:render,localWorkspace:threadId?workspaceId:undefined});
        const status=await insertIntoPage(pageId,doc.content,at);
        if(status==="large")throw new ImportProblem("large");
        if(status==="saved"||status==="draft"){focusAfter.current=pageId;close();toast.message(insertionMessage(status,zh))}
        else toast.error(insertionMessage(status,zh));
      }else{
        const data=await requestChat<{slug:string;id:string}>({action:"save",workspaceId,conversation:content,zh,local:!!threadId,renderExamples:render,
          choices:threadId?conversationChoices(workspaceId,content.turns.map(t=>t.id)):undefined});
        close();router.push("/w/"+data.slug+"/"+data.id);router.refresh();
        toast.success(t("Saved as a new page","已保存为新页面"));
      }
    }catch(e){setIssue(e instanceof ImportProblem?e.issue:"network")}
    finally{setSaving(false)}
  }
  const items=search.trim()?list.filter(item=>item.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())):list;
  const canBack=!threadId&&(!!conversation||!!list.length);
  const example=conversation?.turns.some(turn=>/^`{3,}(?:html|svg|mermaid)\s*$/im.test(turn.body));
  const action=intoPage?t("Insert into page","插入当前页面"):t("Create page","创建页面");
  const label=threadId?t("Save conversation","保存完整对话"):t("Import from ChatGPT","从 ChatGPT 导入");
  return <Dialog open onOpenChange={open=>{if(!open&&!saving)close()}}>
    <DialogContent className="transcript-dialog" onCloseAutoFocus={event=>{
      if(focusAfter.current){event.preventDefault();focusInsertion(focusAfter.current)}
    }} onOpenAutoFocus={e=>{if(threadId)e.preventDefault()}}>
      <header>
        {canBack&&<button type="button" className="shell-icon focus-ring" aria-label={t("Back","返回")} disabled={loading||saving} onClick={back}><ArrowLeft/></button>}
        <Title>{label}</Title>
        <button type="button" className="shell-icon focus-ring" aria-label={t("Close","关闭")} disabled={saving} onClick={close}><X/></button>
      </header>
      <Description className="sr-only">{t("Review the visible messages and choose where to save them.","预览对话内容并选择保存位置。")}</Description>
      <div className="transcript-body">
        {loading?<div className="transcript-reading" role="status"><LoaderCircle className="animate-spin"/>{progress?t("Read ","已读取 ")+progress+t(" chats"," 个对话"):t("Reading conversation…","正在读取对话…")}</div>:
        conversation?<div>
          <input className="transcript-title" aria-label={t("Page title","页面标题")} value={title} maxLength={190} onChange={e=>setTitle(e.target.value)}/>
          <div className="transcript-count"><MessageSquare/>{conversation.turns.length}{t(conversation.turns.length===1?" message":" messages"," 条消息")}{conversation.source&&<><Link2/>ChatGPT</>}</div>
          <div className="transcript-preview">
            {conversation.turns.slice(0,peek).map((turn,i)=><div key={i}>
              <strong>{turn.role==="user"?t("You","你"):turn.role==="text"?t("Text","正文"):threadId?"Jarvis":"ChatGPT"}</strong>
              <Markdown text={turn.body.length>1600?turn.body.slice(0,1600)+"…":turn.body} locale={locale} compact loadImages={false}/>
            </div>)}
            {conversation.turns.length>peek&&<button type="button" className="transcript-link" onClick={()=>setPeek(n=>n+25)}>
              {t("Show more messages","显示更多消息")} · {conversation.turns.length-peek}</button>}
          </div>
          {conversation.missing>0&&<p className="transcript-note">{t(
            `${conversation.missing} ${conversation.missing===1?"item":"items"} cannot be previewed here. Unavailable attachments keep their place in the conversation.`,
            `有 ${conversation.missing} 项内容无法在此预览。暂时无法显示的附件会保留在对话原位。`
          )}</p>}
          {example&&<label className="transcript-check"><input type="checkbox" checked={render} onChange={e=>setRender(e.target.checked)}/>
           {t("Render HTML, SVG and Mermaid examples as visuals","将 HTML、SVG 和 Mermaid 代码示例渲染为交互图示")}</label>}
          <div className="transcript-target">
            {current&&<button type="button" aria-pressed={!!intoPage} onClick={()=>setInsert(true)}><FileInput/><span>{pageName||t("Current page","当前页面")}</span>{intoPage&&<Check/>}</button>}
            <button type="button" aria-pressed={!intoPage} onClick={()=>setInsert(false)}><FilePlus/><span>{t("New page","新页面")}</span>{!intoPage&&<Check/>}</button>
          </div>
        </div>:list.length?<div>
          <label className="transcript-search"><Search/><input aria-label={t("Find a conversation","搜索对话")} placeholder={t("Find a conversation…","搜索对话…")} value={search} onChange={e=>{setCount(60);setSearch(e.target.value)}}/></label>
          <div className="transcript-count">{items.length} {t(items.length===1?"chat in ":"chats in ","个对话 · ")}{name}</div>
          <div className="transcript-index">
            {items.slice(0,count).map(item=><button type="button" key={item.id} disabled={item.large} onClick={()=>{
              setLoading(true);setIssue(undefined);reader.current?.send({type:"pick",id:item.id})}}>
              <MessageSquare/><span>{item.title}</span><small>{item.large?t("Over page limit","超出页面限制"):item.count+t(item.count===1?" message":" messages"," 条消息")}</small><ArrowRight/></button>)}
            {count<items.length&&<button type="button" onClick={()=>setCount(n=>n+100)}>{t("Show more","显示更多")}</button>}
          </div>
        </div>:!threadId?<>
          <div className="transcript-tabs">
            <button type="button" aria-pressed={mode==="paste"} onClick={()=>{setMode("paste");setIssue(undefined)}}>{t("Paste or share link","粘贴或分享链接")}</button>
            <button type="button" aria-pressed={mode==="file"} onClick={()=>{setMode("file");setIssue(undefined)}}>{t("Open export","打开导出文件")}</button>
          </div>
          {mode==="paste"?<>
            <textarea ref={pasteField} aria-label={t("Conversation or share link","对话或分享链接")} className="transcript-input" value={value}
              placeholder={t("Paste a ChatGPT link or transcript…","粘贴 ChatGPT 对话链接或正文…")}
              onPaste={paste} onChange={e=>{setValue(e.target.value);html.current="";setIssue(undefined)}}/>
            <p className="transcript-note">{privateChatLink(value)?t("For the full card with images, paste the link on a blank line in the Jarvis desktop app. This preview imports text only.","在 Jarvis 桌面版 的空白段落粘贴链接，可导入含图片的对话卡片。此处预览只导入正文。"):shareURL(value)?t("Preview requests this public link without any login cookies.","预览时只读取这个公开链接，不携带登录信息。"):
              t("Include the speaker labels when copying. Private conversations can be pasted directly.","复制时保留发言人标记。私人对话可以直接粘贴。")}</p>
          </>:<>
            <input type="file" ref={file} hidden accept=".zip,.json,.html,.htm,.md,.txt" onChange={e=>{openFile(e.target.files?.[0]);e.target.value=""}}/>
            <button type="button" className="transcript-file" onClick={()=>file.current?.click()} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();openFile(e.dataTransfer.files[0])}}>
              <FileUp/><strong>{t("Choose a file or drop it here","选择文件或拖放到这里")}</strong>
              <small>ZIP · conversations.json · HTML · Markdown · TXT</small>
            </button>
            <p className="transcript-note">{t("Files are read on this device. Only the selected conversation is saved.","导出文件仅在本机解析，只会保存选中的对话。")}</p>
          </>}
        </>:null}
        {issue&&<p className="transcript-error" role="alert">{issues[issue]?.[zh?1:0]??issues.format[zh?1:0]}</p>}
      </div>
      <footer>
        <button type="button" disabled={saving} onClick={close}>{t("Cancel","取消")}</button>
        {conversation?<button type="button" data-primary disabled={!title.trim()||saving} onClick={save}>{saving?<LoaderCircle className="animate-spin"/>:null}{action}</button>
        :!threadId&&mode==="paste"&&!list.length&&<button type="button" data-primary disabled={!value.trim()||loading} onClick={preview}>{t("Preview","预览")}</button>}
      </footer>
    </DialogContent>
  </Dialog>
}

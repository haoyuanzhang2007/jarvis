import type {ImportRequest,ImportReply} from "@/lib/chat-import/archive";
import {isTauri} from "@tauri-apps/api/core";
import {privateChatLink} from "@/lib/chat-import/share-link";
import {invokeShell} from "@/lib/runtime-mode";
import {conversationFromText,ImportProblem,MAX_CHAT_TRANSFER_BYTES,shareURL,validConversation,type Conversation,type ImportIssue} from "@/lib/chat-import/transcript";

export function makeReader(update:(reply:ImportReply)=>void){
  let worker:Worker|undefined,closed=false;
  let sendLocal:((input:ImportRequest)=>Promise<void>)|undefined;
  const relay=(reply:ImportReply)=>{if(!closed)update(reply)};
  async function local(input:ImportRequest){
    const {createImportSession}=await import("@/lib/chat-import/archive");
    sendLocal??=createImportSession(relay);
    if(!closed)await sendLocal(input);
  }
  function send(input:ImportRequest){
    if(closed)return;
    if(sendLocal){void local(input);return}
    if(!worker){
      try{
        worker=new Worker(new URL("../../lib/chat-import/import.worker.ts",import.meta.url),{type:"module",name:"Jarvis chat import"});
        worker.onmessage=(e:MessageEvent<ImportReply>)=>relay(e.data);
        worker.onerror=()=>{
          worker?.terminate();worker=undefined;
          if(!closed&&input.type==="read"&&input.file.size<=8*1024*1024)void local(input);
          else relay({type:"error",issue:"unsupported"});
        };
      }catch{void local(input);return}
    }
    worker.postMessage(input);
  }
  return {send,dispose(){closed=true;worker?.terminate()}};
}

export async function requestChat<T>(payload:Record<string,unknown>,signal?:AbortSignal):Promise<T>{
  const body=JSON.stringify(payload);
  if(new TextEncoder().encode(body).length>MAX_CHAT_TRANSFER_BYTES)throw new ImportProblem("large");
  const response=await fetch("/api/chat/import",{method:"POST",cache:"no-store",headers:{"content-type":"application/json","x-latent-import":"chat"},body,signal});
  if(!response.ok){
    const data=await response.json().catch(()=>({})) as {issue?:ImportIssue};
    throw new ImportProblem(data.issue??(response.status===413?"large":"network"));
  }
  return response.json();
}

// Keep parsing off the editor thread. The response is inert file data and
// never becomes a document, a URL to open, or content in an iframe.
function readPublicPage(html: string, source: string, signal?: AbortSignal) {
  const file = new File([html], "chat.html", { type: "text/html" });
  if (file.size > 12 * 1024 * 1024) throw new ImportProblem("large");
  return new Promise<Conversation>((resolve, reject) => {
    const dispose = () => {
      reader.dispose();
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      dispose();
      reject(signal?.reason);
    };
    const reader = makeReader(reply => {
      if (reply.type === "progress") return;
      dispose();
      if (reply.type === "result") {
        resolve({ ...reply.conversation, source });
        return;
      }
      const issue = reply.type === "error" ? reply.issue : reply.entries[0]?.large ? "large" : "format";
      reject(new ImportProblem(issue === "empty" || issue === "format" ? "unavailable" : issue));
    });
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    reader.send({type:"read",file});
  });
}

export const hasPrivateReader=()=>typeof window!=="undefined" && isTauri() && /^(Mac|Win)/i.test(navigator.platform);

export async function readPrivate(workspaceId:string,raw:string,withMedia:boolean,signal?:AbortSignal){
  const url=privateChatLink(raw);
  if(!url||!workspaceId||!hasPrivateReader())throw new ImportProblem("private");
  const access=await requestChat<{authorized:boolean}>({workspaceId,action:"private"},signal);
  if(access.authorized!==true)throw new ImportProblem("denied");
  signal?.throwIfAborted();
  const request=crypto.randomUUID();
  const cancel=()=>{void invokeShell("read_chat_conversation",{url,request,cancel:true})};
  signal?.addEventListener("abort",cancel,{once:true});
  try{
    const result=await invokeShell("read_chat_conversation",{url,request,cancel:false});
    signal?.throwIfAborted();
    if(result==null)throw new ImportProblem("private");
    if(typeof result!=="string"){
      const issue=typeof result==="object"&&"issue" in result?result.issue:"unavailable";
      if(issue==="cancelled")throw new DOMException("Cancelled","AbortError");
      throw new ImportProblem(issue==="large"||issue==="incomplete"?issue:"unavailable");
    }
    const {capturedChat}=await import("@/lib/chat-import/captured");
    signal?.throwIfAborted();
    return capturedChat(JSON.parse(result),url,withMedia);
  }finally{signal?.removeEventListener("abort",cancel)}
}

export async function readPasted(workspaceId:string,value:string,html:string,signal?:AbortSignal){
  if(privateChatLink(value))return (await readPrivate(workspaceId,value,false,signal)).chat;
  const url=shareURL(value);
  if(url){
    if(typeof window!=="undefined" && isTauri() && /Mac/.test(navigator.platform)){
      const {id}=await requestChat<{id:string}>({workspaceId,action:"share",reader:"mac",url},signal);
      signal?.throwIfAborted();
      if(id!==url.slice(-36))throw new ImportProblem("denied");
      const result=await invokeShell("read_chat_share",{id});
      signal?.throwIfAborted();
      if(typeof result==="string")return readPublicPage(result,url,signal);
      if(result!=null)throw new ImportProblem(typeof result==="object"&&"issue" in result&&result.issue==="large"?"large":"unavailable");
    }
    const {conversation}=await requestChat<{conversation:Conversation}>({workspaceId,action:"share",url},signal);
    return validConversation(conversation);
  }
  const raw=value.trim();
  if(raw.startsWith("[")||raw.startsWith("{")){
    let data:unknown;
    try{data=JSON.parse(raw)}catch{/* pasted prose */}
    if(data){
      const {findThreads,isChatExport}=await import("@/lib/chat-import/share-stream");
      const items=findThreads(data);
      if(items.length===1)return validConversation(items[0]);
      if(items.length>1)throw new ImportProblem("archive");
      if(isChatExport(data))throw new ImportProblem("empty");
    }
  }
  // Only use embedded transcript JSON when the user explicitly pasted
  // the page source. Rich clipboard fragments supply visible text only.
  const pageSource=/^<(?:!doctype html|html)[\s>]/i.test(raw)&&raw.includes("octane-conversation-transcript");
  const markup=pageSource?raw:html||(/^<(?:!doctype html|html|article|div|ol|li|main|section)[\s>]/i.test(raw)&&/data-message-(?:author-)?role|data-turn=/.test(raw)?raw:"");
  if(markup){
    const {conversationsFromHTML}=await import("@/lib/chat-import/html");
    const rich=conversationsFromHTML(markup,!pageSource)[0];
    if(pageSource&&!rich)throw new ImportProblem("incomplete");
    if(rich){
      if(!raw||rich.turns[0].role!=="text")return validConversation(rich);
      const text=conversationFromText(raw);
      return text.turns[0].role!=="text"?text:validConversation(rich);
    }
  }
  return conversationFromText(raw);
}

export const issues:Record<ImportIssue,[string,string]>={
  empty:["No messages found. Paste the conversation or choose a conversations JSON file.","未找到对话正文。请粘贴对话，或选择 conversations JSON 文件。"],
  large:["This exceeds an import limit. Use a smaller export or select an excerpt for a page (2 MB).","内容超过导入限制，请选更小的导出文件或分段导入（单页上限 2 MB）。"],
  format:["Couldn’t read this conversation. Check the file format or paste the text.","无法读取对话，请检查文件格式或粘贴正文。"],
  archive:["Choose the original ChatGPT ZIP or a single conversations JSON file.","请选择原始 ChatGPT ZIP 或单个 conversations JSON 文件。"],
  unsupported:["Use a ZIP, JSON, HTML, Markdown or plain text file.","请选择 ZIP、JSON、HTML、Markdown 或纯文本文件。"],
  private:["Private chat links need Jarvis for Mac or Windows. Paste the conversation or use a public /share/ link here.","私人对话链接需使用 Mac 或 Windows 版 Jarvis。在这里可以粘贴正文或公开分享链接。"],
  unavailable:["Couldn’t read the full conversation. Paste the text or open an export file instead.","未能取得完整对话，请直接粘贴正文或打开导出文件。"],
  incomplete:["This page contains only part of the conversation. Try the public link or import the original ChatGPT export.","网页只包含部分对话。请使用公开分享链接或导入 ChatGPT 导出的原始文件。"],
  denied:["You need edit access to this workspace.","当前工作区需要编辑权限。"],
  network:["Couldn’t reach Jarvis. Check the connection and try again.","暂时无法连接 Jarvis，请检查连接后重试。"],
};

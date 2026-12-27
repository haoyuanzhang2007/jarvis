"use client";

import { useEffect,useMemo,useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { nextNotice,noticeChannel,noticePreferences, type NoticeKind, type NoticePrefs } from "@/lib/desktop-notices";
import { invokeShell } from "@/lib/runtime-mode";
import { readPreference,useDevicePreference,writePreference } from "./device-preferences";
import type { MeetingEventView } from "./sidebar-meetings";

const changed="latent:notice";
const key=(id:string)=>"latent:notification-prefs:"+id;
export function useNoticePrefs(workspaceId:string){
  const storage=key(workspaceId);
  const raw=useDevicePreference(storage);
  const prefs=useMemo(()=>noticePreferences(raw),[raw]);
  const update=(patch:Partial<NoticePrefs>)=>writePreference(storage,JSON.stringify({...noticePreferences(readPreference(storage)),...patch}));
  return [prefs,update] as const;
}

type Notice={workspaceId:string;kind:NoticeKind;pageId?:string;label?:string;view?:()=>void};
export function announceNotice(notice:Notice){
  return !window.dispatchEvent(new CustomEvent(changed,{detail:notice,cancelable:true}));
}

export async function nativeNotice(action:NoticeKind|"test"|"enable"|"status"|"badge",zh:boolean,audible:boolean,count?:number){
  const pending=invokeShell("desktop_notice",{action,zh,audible,count});
  return pending?(await pending)??"error":"preview";
}

function message(kind:NoticeKind,zh:boolean){
  switch(kind){
    case "calendar":return zh?"日历中的会议即将开始。":"A calendar meeting is starting.";
    case "agent":return zh?"智能体任务有新进展。":"An agent task has an update.";
    case "reply":return zh?"你收到了一条新回复。":"You have a new reply.";
    case "reminder":return zh?"有一项页面提醒到期了。":"You have a page reminder.";
  }
}

// Event identities only. Do not write calendar subjects or recipients to storage.
const claims=new Set<string>();
async function once(workspaceId:string,token:string,active:()=>boolean,run:()=>void){
  const storage="latent:alert-seen:"+workspaceId;
  const claim=()=>{
    if(!active()||claims.has(storage+token))return;
    const old=(readPreference(storage)??"").split("\n").filter(Boolean);
    if(old.includes(token))return;
    if(claims.size>128)claims.clear();
    claims.add(storage+token);
    try{localStorage.setItem(storage,[...old.slice(-63),token].join("\n"))}catch{/* Single window fallback */}
    run();
  };
  if(navigator.locks?.request){
    try{await navigator.locks.request(storage,claim);return}catch{/* Use same-window duplicate suppression. */}
  }
  claim();
}

export function LocalNotices({workspaceId,slug,locale,unread,events,prefs}:{
  workspaceId:string;slug:string;locale:string;unread:number;events:MeetingEventView[];prefs:NoticePrefs;
}){
  const zh=locale.startsWith("zh");
  const router=useRouter();
  const dockWasSet=useRef(false);
  useEffect(()=>{
    if(prefs.dock||dockWasSet.current){
      const count=prefs.dock?Math.min(9999,Math.max(0,unread)):0;
      void nativeNotice("badge",zh,false,count);
      dockWasSet.current=prefs.dock;
    }
  },[prefs.dock,unread,zh,workspaceId]);

  useEffect(()=>{
    const show=(event:Event)=>{
      const note=(event as CustomEvent<Notice>).detail;
      if(note?.workspaceId!==workspaceId)return;
      event.preventDefault();
      if(note.pageId&&readPreference("latent:page-notify:"+note.pageId)==="none")return;
      const options=noticePreferences(readPreference(key(workspaceId)));
      const channel=noticeChannel(options,note.kind,new Date(),document.hasFocus()&&!document.hidden);
      if(channel==="none")return;
      const present=()=>{
        toast.message(note.label||message(note.kind,zh),{
          id:changed+":"+workspaceId+":"+note.kind,duration:6500,
          action:{label:zh?"查看":"View",onClick:note.view??(()=>router.push("/w/"+slug+(note.kind==="calendar"?"/meetings":"/inbox")))}
        });
      };
      if(channel==="app"){present();return}
      void nativeNotice(note.kind,zh,options.audible).then(result=>{
        if(options.inApp&&result!=="sent"&&result!=="recent")present();
      });
    };
    window.addEventListener(changed,show);
    return ()=>window.removeEventListener(changed,show);
  },[workspaceId,router,slug,zh]);

  useEffect(()=>{
    if(!prefs.calendar||(!prefs.inApp&&!prefs.system)||!events.length)return;
    let active=true;
    let timer=0;
    const schedule=()=>{
      window.clearTimeout(timer);
      const now=Date.now();
      const {ready,next}=nextNotice(events,now);
      for(const {id,at} of ready)void once(workspaceId,id+"-"+at,()=>active,()=>{
        if(active)announceNotice({workspaceId,kind:"calendar"});
      });
      if(next!==null)timer=window.setTimeout(schedule,Math.max(20,Math.min(86400000,next-now)));
    };
    schedule();
    window.addEventListener("focus",schedule);
    window.addEventListener("pageshow",schedule);
    document.addEventListener("visibilitychange",schedule);
    return ()=>{
      active=false;
      window.clearTimeout(timer);
      window.removeEventListener("focus",schedule);
      window.removeEventListener("pageshow",schedule);
      document.removeEventListener("visibilitychange",schedule);
    };
  },[events,prefs.calendar,prefs.inApp,prefs.system,workspaceId]);
  return null;
}

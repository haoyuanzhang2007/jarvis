"use client";
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { watchInboxBadge } from "@/lib/inbox-events";

type Mode="closed"|"floating"|"pinned";
export function useInboxToggle(workspaceId:string,userId:string|undefined,path:string,initial:number){
  const storage="latent:inbox-pin:"+workspaceId+":"+(userId||"");
  const [mode,setMode]=useState<Mode>("closed");
  const [badge,setBadge]=useState(initial);
  useLayoutEffect(()=>{
    setBadge(initial);
    return watchInboxBadge(workspaceId,setBadge);
  },[initial,workspaceId,userId]);
  useLayoutEffect(()=>{
    try{setMode(localStorage.getItem(storage)==="1"?"pinned":"closed");}catch{setMode("closed");}
  },[storage]);
  const show=useCallback((value:Mode)=>{
    setMode(value);
    try{
      if(value==="pinned")localStorage.setItem(storage,"1");
      else localStorage.removeItem(storage);
    }catch{ /* Use memory only */ }
  },[storage]);
  useEffect(()=>{
    setMode(mode=>mode==="floating"?"closed":mode);
  },[path]);
  return {mode,show,badge};
}

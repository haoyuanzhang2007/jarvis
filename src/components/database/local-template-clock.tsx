"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { announceNotice } from "../desktop-notices";
import { inboxChanged } from "@/lib/inbox-events";
import { runLocalTemplates } from "@/server/actions/local-templates";

const eventName = "latent:template-schedule";
export function scheduleChanged() {
  window.dispatchEvent(new Event(eventName));
  try { localStorage.setItem(eventName, String(Date.now())); } catch { /* Private window */ }
}

/** No periodic polling in an empty workspace. Re-arm on a schedule edit,
 * resumed window, or when the server's next due instant arrives. */
export function LocalTemplateClock({workspaceId, initialDue}:{
  workspaceId: string;
  /** null means idle, undefined means the initial date couldn't be read. */
  initialDue?: number | null;
}) {
  const router=useRouter();
  useEffect(()=>{
    let active=true;
    let suspended=false;
    let pending=false;
    let queued=false;
    let timer=0;
    let due = initialDue === undefined ? Date.now() : initialDue;
    const arm=(delay:number)=>{
      window.clearTimeout(timer);
      if (!suspended) timer=window.setTimeout(check,delay);
    };
    async function check() {
      if (!active || suspended) return;
      if (pending) { queued=true; return; }
      pending=true;
      try {
        const result=await runLocalTemplates(workspaceId,true);
        if (!active) return;
        if ("inbox" in result && result.inbox) {
          inboxChanged(workspaceId);
          announceNotice({workspaceId,kind:"reminder"});
        }
        else if (result.changed) router.refresh();
        due=result.next;
      } catch {
        due=Date.now()+60_000;
      } finally {
        pending=false;
        if (active && queued) { queued=false; arm(300); }
        else if(active && due!==null) arm(Math.max(1000,Math.min(due-Date.now(),86_400_000)));
      }
    }
    const pause=()=>{
      suspended=true;
      window.clearTimeout(timer);
    };
    const resume=()=>{
      if (!document.hidden && !suspended && due!==null && Date.now()>=due) arm(120);
    };
    const restore=()=>{
      if (!suspended) return;
      suspended=false;
      if (due!==null) arm(Math.max(120,Math.min(due-Date.now(),86_400_000)));
    };
    const edited=()=>{ due=Date.now(); arm(350); };
    const sync=(e:StorageEvent)=>{ if(e.key===eventName) edited(); };
    if (due!==null) arm(Math.max(1650,Math.min(due-Date.now(),86_400_000)));
    window.addEventListener(eventName,edited);
    window.addEventListener("storage",sync);
    window.addEventListener("focus",resume);
    window.addEventListener("pagehide",pause);
    window.addEventListener("pageshow",restore);
    document.addEventListener("visibilitychange",resume);
    return ()=>{
      active=false;
      window.clearTimeout(timer);
      window.removeEventListener(eventName,edited);
      window.removeEventListener("storage",sync);
      window.removeEventListener("focus",resume);
      window.removeEventListener("pagehide",pause);
      window.removeEventListener("pageshow",restore);
      document.removeEventListener("visibilitychange",resume);
    };
  },[workspaceId,router,initialDue]);
  return null;
}

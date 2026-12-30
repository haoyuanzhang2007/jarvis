"use client";

import { discussionReader } from "./discussion-updates";

const eventName="latent:inbox";
type Update={workspaceId:string;count?:number;origin?:string};

export function inboxChanged(workspaceId:string,count?:number,origin?:string) {
  const detail:Update={workspaceId,count,origin};
  window.dispatchEvent(new CustomEvent(eventName,{detail}));
  try {
    // Only a count and workspace key cross windows. Never store a message or title here.
    localStorage.setItem(eventName,JSON.stringify({workspaceId,count,at:Date.now()}));
  } catch { /* Private window */ }
}

export function watchInbox(workspaceId:string,update:(event:Update)=>void) {
  function notify(detail:Update){
    if(detail?.workspaceId===workspaceId&&(detail.count===undefined||validCount(detail.count)))update(detail);
  }
  const receive=(event:Event)=>notify((event as CustomEvent<Update>).detail);
  const storage=(event:StorageEvent)=>{
    if(event.key===eventName&&event.newValue) {
      try{notify(JSON.parse(event.newValue));}catch{ /* Discard stale formats. */ }
    }
  };
  window.addEventListener(eventName,receive);
  window.addEventListener("storage",storage);
  return ()=>{
    window.removeEventListener(eventName,receive);
    window.removeEventListener("storage",storage);
  };
}

function validCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Keep the last known count on a failed read. Don't disturb the editor,
 * replay any writes, or replace a newer explicit count with a stale reply. */
export function watchInboxBadge(workspaceId: string, setBadge: (count: number) => void) {
  const controller = new AbortController();
  const reader = discussionReader(
    async () => {
      const response = await fetch("/api/inbox/count", {
        headers: { "x-latent-workspace": workspaceId },
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok) return;
      const data: unknown = await response.json();
      if (data && typeof data === "object" && "count" in data && validCount(data.count)) {
        return data.count;
      }
    },
    count => { if (count !== undefined) setBadge(count); },
    () => { /* Leave the badge alone until the next update. */ },
  );
  const off = watchInbox(workspaceId, ({ count }) => {
    if (count === undefined) reader.request();
    else {
      reader.supersede();
      setBadge(count);
    }
  });
  return () => {
    off();
    reader.close();
    controller.abort();
  };
}

"use client";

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
    if(detail?.workspaceId===workspaceId&&(detail.count===undefined||Number.isSafeInteger(detail.count)))update(detail);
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

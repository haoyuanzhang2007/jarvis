import type {VisualState} from "./spec";

export type ChatVisualContext={workspaceId:string;messageId?:string;pageId?:string|null;streaming?:boolean;resume?:boolean};

// A streamed answer is replaced by its persisted message. Keep the most recent
// local choices during that handover, without global storage or a server write.
const recent=new Map<string,VisualState>();
export const sessionKey=(chat:ChatVisualContext,index:number)=>chat.messageId?chat.workspaceId+"/"+chat.messageId+"/"+index:undefined;
export const recallState=(key?:string)=>key?recent.get(key):undefined;
export function rememberState(key:string|undefined,value:VisualState|null){
  if(!key)return;
  recent.delete(key);
  if(value)recent.set(key,value);
  if(recent.size>96)recent.delete(recent.keys().next().value!);
}

/** Send only the inputs visible in the selected local conversation. Using
 * an ordinal among visuals keeps e.g. a preceding display equation from
 * changing the key when Markdown is converted to editable blocks. */
export function conversationChoices(workspaceId:string,ids:readonly (string|undefined)[]){
  const messages=new Set(ids.filter((id):id is string=>!!id));
  const choices:Record<string,VisualState>={};
  for(const [key,state] of recent){
    const [workspace,message,index]=key.split("/");
    if(workspace===workspaceId&&messages.has(message)&&/^\d+$/.test(index))
      choices[message+"/"+index]=state;
  }
  return choices;
}


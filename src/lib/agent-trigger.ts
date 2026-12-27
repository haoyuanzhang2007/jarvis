/** User-authored local Agent settings, shared by the editor and dispatcher. */
export const triggerKinds=["schedule","comment","row-added","property","row-removed","meeting"] as const;
export type TriggerKind=(typeof triggerKinds)[number];
export const triggerNames:Record<TriggerKind,[string,string]>={
 schedule:["Recurring","定期运行"],comment:["Comment added","添加了评论"],
 "row-added":["Page added to database","数据库新增页面"],
 property:["Property updated","数据库属性更新"],
 "row-removed":["Page removed from database","数据库移除页面"],
 meeting:["Meeting finished","会议结束"],
};
export const periods=["daily","weekdays","weekends","weekly","monthly","yearly"] as const;
export const periodNames:Record<(typeof periods)[number],[string,string]>={
 daily:["Every day","每天"],weekdays:["Weekdays","工作日"],weekends:["Weekends","周末"],
 weekly:["Weekly","每周"],monthly:["Monthly","每月"],yearly:["Yearly","每年"]
};
export type AgentSchedule={
 frequency:(typeof periods)[number];
 time:string;
 zone:string;
 weekday:number;
 day:number;
 month:number;
};
export type TriggerDraft={
 id?:string;
 kind:TriggerKind;
 enabled:boolean;
 pageId:string|null;
 propertyId:string|null;
 schedule:AgentSchedule|null;
 instruction:string;
};
export const MAX_TRIGGERS=12;
export const MAX_TRIGGER_INSTRUCTION=1800;
export const isDatabaseEvent=(kind:TriggerKind)=>kind==="row-added"||kind==="row-removed"||kind==="property";
export const requiredSource=(kind:TriggerKind)=>isDatabaseEvent(kind)||kind==="comment";
export function newTrigger(kind:TriggerKind,now=new Date()):TriggerDraft{
 return {kind,enabled:false,pageId:null,propertyId:null,instruction:"",
   schedule:kind==="schedule"?{
     frequency:"daily",time:"09:00",zone:Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
     weekday:now.getDay(),month:now.getMonth()+1,day:now.getDate()
   }:null};
}
export function validZone(zone:string){
 if(typeof zone!=="string"||zone.length>80||!/^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)*$/.test(zone))return false;
 try{new Intl.DateTimeFormat("en-US",{timeZone:zone});return true}catch{return false}
}
export function validTrigger(draft:TriggerDraft){
 const d=draft.schedule;
 return !!draft.instruction.trim() && draft.instruction.length<=MAX_TRIGGER_INSTRUCTION
   && (!requiredSource(draft.kind)||!!draft.pageId)
   && (draft.kind==="property"||!draft.propertyId)
   && (draft.kind==="schedule"?!!d && validZone(d.zone) && /^([01]\d|2[0-3]):[0-5]\d$/.test(d.time):!d);
}
const dayMs=86400000;
const hourMs=3600000;
function belongs(day:Date,rule:AgentSchedule){
 switch(rule.frequency){
   case "daily":return true;
   case "weekdays":return day.getUTCDay()>=1&&day.getUTCDay()<=5;
   case "weekends":return [0,6].includes(day.getUTCDay());
   case "weekly":return day.getUTCDay()===rule.weekday;
   case "monthly":
   case "yearly":{
     if(rule.frequency==="yearly"&&rule.month!==day.getUTCMonth()+1)return false;
     // A rule for the 31st also runs on the last day of shorter months.
     const last=new Date(Date.UTC(day.getUTCFullYear(),day.getUTCMonth()+1,0)).getUTCDate();
     return day.getUTCDate()===Math.min(last,rule.day);
   }
 }
 return false;
}

/** Return the first occurrence strictly after the supplied instant.
 * Work in calendar days, then resolve the chosen wall time against possible
 * zone offsets. Skip nonexistent times. Use the first instant of a repeated
 * wall time, so a fall-back cannot cause two runs on one local date. */
export function nextAgentTime(rule:AgentSchedule,after:number):Date|null{
 if(!Number.isFinite(after)||!validZone(rule.zone)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(rule.time))return null;
 const parts=new Intl.DateTimeFormat("en-CA",{timeZone:rule.zone,calendar:"gregory",numberingSystem:"latn",year:"numeric",month:"numeric",day:"numeric",hour:"numeric",minute:"numeric",hourCycle:"h23"});
 function localMinute(utc:number){
   const fields: Record<string,number>={};
   for(const p of parts.formatToParts(utc))if(p.type!=="literal")fields[p.type]=Number(p.value);
   return Date.UTC(fields.year,fields.month-1,fields.day,fields.hour,fields.minute);
 }
 const [hour,minute]=rule.time.split(":").map(Number);
 const start=Math.floor(localMinute(after)/dayMs)*dayMs;
 for(let i=0;i<740;i++){
   const day=start+i*dayMs;
   if(!belongs(new Date(day),rule))continue;
   const wanted=day+hour*hourMs+minute*60000;
   const possible=new Set<number>();
   for(const shift of [-36,0,36]){
     const instant=wanted+shift*hourMs;
     possible.add(wanted-(localMinute(instant)-instant));
   }
   const first=Math.min(...Array.from(possible).filter(value=>localMinute(value)===wanted));
   if(Number.isFinite(first)&&first>after)return new Date(first);
 }
 return null;
}
export function copyTriggers(triggers:readonly TriggerDraft[] | undefined){
 return (triggers??[]).map(item=>({...item,id:undefined,enabled:false}));
}

export type TriggerUpdate=
 |{type:"started";id:string;threadId:string;agentId:string}
 |{type:"model";label:string}
 |{type:"finished";threadId:string;agentId:string;state:"completed"|"failed"|"cancelled";pages:string[]};
export const TRIGGER_WAKE="latent:agent-work";
export const TRIGGER_CHANGED="latent:agent-activity";

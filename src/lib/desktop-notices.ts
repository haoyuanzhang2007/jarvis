export const noticeDefaults={
  system:false,reply:true,calendar:true,reminder:true,agent:true,
  audible:true,dock:false,inApp:true,badge:true,quiet:false,from:"22:00",until:"07:00"
};
export type NoticePrefs=typeof noticeDefaults;
export type NoticeKind="calendar"|"agent"|"reply"|"reminder";
export function minutes(time:string){
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))return null;
  return Number(time.slice(0,2))*60+Number(time.slice(3));
}
export function noticePreferences(raw:string|null):NoticePrefs{
  const prefs={...noticeDefaults};
  if(!raw)return prefs;
  try{
    const data=JSON.parse(raw);
    if(!data||typeof data!=="object"||Array.isArray(data))return prefs;
    for(const key of Object.keys(prefs) as (keyof NoticePrefs)[]){
      if(key==="from"||key==="until"){
        if(typeof data[key]==="string"&&minutes(data[key])!==null)prefs[key]=data[key];
      }else if(typeof data[key]==="boolean")prefs[key]=data[key];
    }
  }catch{/* Device settings are optional. Never opt in from an invalid value. */}
  return prefs;
}
export function isQuiet(prefs:NoticePrefs,date:Date){
  if(!prefs.quiet)return false;
  const start=minutes(prefs.from),end=minutes(prefs.until);
  if(start===null||end===null||start===end)return true;
  const now=date.getHours()*60+date.getMinutes();
  return start<end?now>=start&&now<end:now>=start||now<end;
}
export function noticeChannel(prefs:NoticePrefs,kind:NoticeKind,now:Date,focused:boolean){
  if(!prefs[kind]||isQuiet(prefs,now))return "none";
  if(!focused&&prefs.system)return "system";
  return prefs.inApp?"app":"none";
}

type EventTime={id:string;start:string|Date;allDay:boolean};
export const eventGrace=90_000;
export function nextNotice(events:readonly EventTime[],now:number){
  const ready:{id:string;at:number}[]=[];
  let next=Infinity;
  for(const event of events){
    if(event.allDay)continue;
    const at=new Date(event.start).getTime();
    if(!Number.isFinite(at)||now-at>eventGrace)continue;
    if(at<=now)ready.push({id:event.id,at});
    else next=Math.min(next,at);
  }
  return {ready,next:Number.isFinite(next)?next:null};
}

import { describe,it,expect } from "vitest";
import { noticePreferences,noticeDefaults,minutes,noticeChannel,isQuiet,nextNotice } from "./desktop-notices";

const time=(hour:number,minute=0)=>new Date(2026,11,14,hour,minute);
describe("desktop notification delivery",()=>{
  it("does not grant system alerts or a Dock badge from corrupt data",()=>{
    expect(noticePreferences(null)).toEqual(noticeDefaults);
    expect(noticePreferences("broken")).toEqual(noticeDefaults);
    expect(noticePreferences('{"system":"true","dock":1,"from":"24:00"}')).toEqual(noticeDefaults);
    expect(minutes("24:01")).toBeNull();
    expect(minutes("09:60")).toBeNull();
  });
  it("suppresses alerts for a local overnight window including its start only",()=>{
    const prefs={...noticeDefaults,quiet:true};
    for(const date of [time(22),time(23,59),time(0),time(6,59)])expect(isQuiet(prefs,date)).toBe(true);
    expect(isQuiet(prefs,time(7))).toBe(false);
    expect(isQuiet(prefs,time(21,59))).toBe(false);
    const day={...prefs,from:"10:00",until:"15:30"};
    expect(isQuiet(day,time(10))).toBe(true);
    expect(isQuiet(day,time(15,30))).toBe(false);
    expect(isQuiet(day,time(23))).toBe(false);
  });
  it("applies event, foreground and quiet hours choices before delivering",()=>{
    const prefs={...noticeDefaults,system:true};
    expect(noticeChannel(prefs,"agent",time(10),false)).toBe("system");
    expect(noticeChannel(prefs,"agent",time(10),true)).toBe("app");
    expect(noticeChannel({...prefs,agent:false},"agent",time(10),false)).toBe("none");
    expect(noticeChannel({...prefs,inApp:false},"agent",time(10),true)).toBe("none");
    expect(noticeChannel({...prefs,quiet:true},"calendar",time(23),false)).toBe("none");
  });
  it("arms the next timed event and does not replay all-day or stale meetings on wake",()=>{
    const now=time(10).getTime();
    const events=[-300,-65,0,15,20].map(seconds=>({id:String(seconds),start:new Date(now+seconds*1000),allDay:false}));
    const result=nextNotice([...events,{id:"all",allDay:true,start:time(10)},{id:"bad",allDay:false,start:"none"}],now);
    expect(result.ready.map(x=>x.id)).toEqual(["-65","0"]);
    expect(result.next).toBe(now+15000);
    expect(nextNotice(events,now+300000)).toEqual({ready:[],next:null});
  });
});

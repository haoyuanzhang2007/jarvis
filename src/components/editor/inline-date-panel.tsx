"use client";

import { isCompositionKey, keepOpenDuringComposition } from "./use-composed-input";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { NodeViewProps } from "@tiptap/react";
import { AlarmClock, Check, ChevronRight, CircleHelp } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CalendarGrid, clampDayOfMonth, shiftMonth } from "@/components/ui/calendar-grid";
import { Switch } from "@/components/ui/switch";
import { useWeekStart } from "@/components/ui/week-start";
import { datePartsIn, makeDateDraft, selectDay, storeDate, validDay } from "@/lib/date-draft";
import { allDayOffsets, clockFormats, clockText, dateFormats, dateText, inlineDateLabel, parseCalendarInput, parseClock, readInlineDate, reminderInstant, timedOffsets, type InlineDateValue, type InlineDateFormat, type InlineClockFormat } from "@/lib/inline-date";
import { t } from "@/lib/i18n";
import { defaultBlockIdFactory } from "./extensions/block-ids";

function zoneOffset(zone:string, day:string) {
  try {
    return new Intl.DateTimeFormat("en",{timeZone:zone,timeZoneName:"shortOffset"})
      .formatToParts(new Date(day+"T12:00:00Z")).find(part=>part.type==="timeZoneName")?.value ?? zone;
  } catch { return zone; }
}

type Menu="date"|"time"|"zone"|"remind"|"help";
type Choice={key:string;label:string};
const clockChoices=["Hidden","12 hour","24 hour"];
const formatChoices=["Full date","Short date","Month/Day/Year","Day/Month/Year","Year/Month/Day","Relative"];

function offsetLabel(offset:number, timed:boolean,zh:boolean) {
  if(offset === 0) return timed ? (zh?"事件发生时":"At time of event") : (zh?"当天（上午 9 点）":"On day of event (9:00 AM)");
  if(offset<60) return zh?"提前 "+offset+" 分钟":offset+" minutes before";
  if(offset<1440) return zh?"提前 "+offset/60+" 小时":offset/60+(offset===60?" hour":" hours")+" before";
  const days=offset/1440;
  const label=days===7?(zh?"1 周":"1 week"):(zh?days+" 天":days+(days===1?" day":" days"));
  return zh?"提前 "+label+"（上午 9 点）":label+" before (9:00 AM)";
}

function inlineChoices(menu:Menu, zh:boolean, timed:boolean, zone:string):Choice[]{
  if(menu==="date")return dateFormats.map((key,i)=>({key,label:zh?["完整日期","简短日期","月/日/年","日/月/年","年/月/日","相对日期"][i]:formatChoices[i]}));
  if(menu==="time")return clockFormats.map((key,i)=>({key,label:zh?["隐藏","12 小时制","24 小时制"][i]:clockChoices[i]}));
  if(menu==="remind")return [{key:"none",label:zh?"无":"None"},...(timed?timedOffsets:allDayOffsets).map(offset=>({key:String(offset),label:offsetLabel(offset,timed,zh)}))];
  if(menu==="zone"){
    const known=Intl.supportedValuesOf?.("timeZone") ?? ["America/New_York","Asia/Shanghai","Asia/Tokyo","Europe/London"];
    return Array.from(new Set(["UTC",zone,...known])).map(key=>({key,label:key.split("/").at(-1)!.replaceAll("_"," ")}));
  }
  return [];
}

function DateChoices({menu,zh,timed,zone,day,value,choose}:{
  menu:Menu;zh:boolean;timed:boolean;zone:string;day:string;value:string;choose:(key:string)=>void;
}){
  const [search,setSearch]=useState("");
  const [limit,setLimit]=useState(32);
  const options=useMemo(()=>inlineChoices(menu,zh,timed,zone).filter(({key,label})=>
    (key+" "+label).toLowerCase().includes(search.toLowerCase().trim())),[menu,zh,timed,zone,search]);
  const offsets=useMemo(()=>menu==="zone"?options.slice(0,limit).map(item=>zoneOffset(item.key,day)):[],[day,menu,limit,options]);
  const more=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!more.current||options.length<=limit)return;
    const target=more.current;
    const observer=new IntersectionObserver(([entry])=>{
      if(entry.isIntersecting)setLimit(n=>n+40);
    },{root:target.parentElement,rootMargin:"100px"});
    observer.observe(target);
    return ()=>observer.disconnect();
  },[options,limit]);
  if(menu==="help")return <p>{zh?"输入 @提醒我 明天 9am 或选择日期并设置提醒。到点后可在收件箱中查看。关闭 Jarvis 期间错过的提醒会在下次打开时送达。":"Type @remind me tomorrow 9am or choose a date and set an alert. Reminders appear in your Inbox while Jarvis is open or the next time you open it."}</p>;
  return <>
    {menu==="zone" && <div role="search"><input aria-label={zh?"搜索时区":"Search timezones"} placeholder={zh?"搜索时区…":"Search timezones…"} value={search}
      onChange={event=>{setSearch(event.target.value);setLimit(32);}}
      onKeyDown={event=>{if(event.key==="Enter"&&!isCompositionKey(event.nativeEvent)&&options[0]){event.preventDefault();event.stopPropagation();choose(options[0].key);}}}/></div>}
    {options.slice(0,limit).map(({key,label},i)=><button key={key} type="button" className="inline-date-row"
      role="menuitemradio" aria-checked={value===key} title={menu==="zone"?key:undefined}
      onClick={()=>choose(key)}>
      <span>{label}{menu==="zone"&&<small>{offsets[i]}</small>}</span>
      {key===value&&<Check size={15}/>}
    </button>)}
    {!options.length&&<p>{zh?"无结果":"No results"}</p>}
    {options.length>limit&&<div ref={more} aria-hidden style={{height:1}}/>}
  </>;
}

function moveChoice(event:KeyboardEvent<HTMLElement>){
  if(isCompositionKey(event.nativeEvent))return;
  if(event.key!=="ArrowDown"&&event.key!=="ArrowUp")return;
  const choices=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]'));
  if(!choices.length)return;
  event.preventDefault();
  event.stopPropagation();
  const index=choices.indexOf(event.target as HTMLElement);
  choices[(index+(event.key==="ArrowDown"?1:-1)+choices.length)%choices.length].focus({preventScroll:true});
  document.activeElement?.scrollIntoView({block:"nearest"});
}

function DatePanel({initial,locale,change,close,clear}:{
  initial:InlineDateValue;locale:string;change:(v:InlineDateValue|null)=>void;close:()=>void;clear:()=>void;
}) {
  const zh=locale.startsWith("zh");
  const [draft,setDraft]=useState(()=>makeDateDraft(initial,{},new Date(),initial.timeZone));
  const [format,setFormat]=useState(initial.format);
  const [clock,setClock]=useState(initial.clock);
  const [reminder,setReminder]=useState(initial.reminder);
  const [menu,setMenu]=useState<Menu|null>(null);
  const [bound,setBound]=useState<"start"|"end">("start");
  const [focus,setFocus]=useState(draft.start);
  const [hover,setHover]=useState<string|null>(null);
  const [editing,setEditing]=useState<{key:string;text:string;valid:boolean}|null>(null);
  const monday=useWeekStart(1);
  const [year,month,day]=focus.split("-").map(Number);
  const today=useMemo(()=>datePartsIn(new Date(),draft.zone).slice(0,10),[draft.zone]);
  const value=useMemo(()=>storeDate(draft,{timeZone:draft.zone,allDay:true}),[draft]);
  const invalid=!value || editing?.valid===false;
  const flyTimer=useRef(0);
  const keyboard=useRef(false);
  const openMenu=(key:Menu|null,delay=0)=>{
    clearTimeout(flyTimer.current);
    if(delay)flyTimer.current=window.setTimeout(()=>{keyboard.current=false;setMenu(key);},delay);
    else setMenu(key);
  };
  useEffect(()=>()=>clearTimeout(flyTimer.current),[]);
  useLayoutEffect(()=>{
    change(!value || invalid?null:{...value,timeZone:draft.zone,format,clock,...(reminder!==undefined?{reminder}:{})});
  },[change,value,draft.zone,format,clock,reminder,invalid]);

  const pick=(next:string)=>{
    if(!validDay(next))return;
    setDraft(selectDay(draft,bound,next));
    setEditing(null);
    setFocus(next);
    setHover(null);
    if(draft.range)setBound(bound==="start"?"end":"start");
  };
  const shift=(by:number)=>{
    const target=shiftMonth(year,month-1,by);
    if(target.year<100||target.year>9999)return;
    setFocus(new Date(Date.UTC(target.year,target.month,clampDayOfMonth(target.year,target.month,day))).toISOString().slice(0,10));
  };
  const field=(which:"start"|"end",time:boolean)=>{
    const key=time?(which==="start"?"fromTime":"toTime"):which;
    const display=time?clockText(draft[key],clock==="hidden"?"24":clock):dateText(draft[key],format==="relative"?"ymd":format,locale);
    const current=editing?.key===key ? editing:null;
    const name=which==="start" ? (time?(zh?"开始时间":"Start time"):(zh?"开始日期":"Start date")) : (time?(zh?"结束时间":"End time"):(zh?"结束日期":"End date"));
    return <input type="text" aria-label={name} autoComplete="off" spellCheck={false}
      value={current?.text??display} aria-invalid={current?.valid===false}
      onFocus={event=>{setBound(which);setFocus(draft[which]);event.target.select();}}
      onChange={event=>{
        const text=event.target.value;
        const parsed=time?parseClock(text):parseCalendarInput(text,format,today);
        setEditing({key,text,valid:!!parsed});
        if(parsed){
          setDraft(time?{...draft,[key]:parsed}:selectDay(draft,which,parsed));
          if(!time)setFocus(parsed);
        }
      }} onBlur={()=>setEditing(null)}
      onKeyDown={event=>{
        if(isCompositionKey(event.nativeEvent))return;
        if(event.key==="Enter"){event.preventDefault();if(!invalid)close();}
      }}/>;
  };
  const choose=(type:Menu,key:string)=>{
    if(type==="zone")setDraft({...draft,zone:key});
    if(type==="time")setClock(key as InlineClockFormat);
    if(type==="date")setFormat(key as InlineDateFormat);
    if(type==="remind")setReminder(key==="none"?undefined:Number(key));
    openMenu(null);
  };
  const row=(type:Menu,label:string,key:string)=>{
    const help=type==="help";
    const text=type==="zone"?zoneOffset(key,draft.start):inlineChoices(type,zh,draft.timed,draft.zone).find(entry=>entry.key===key)?.label;
    return <Popover open={menu===type} onOpenChange={open=>{if(!open)openMenu(null);else openMenu(type);}}>
      <PopoverTrigger asChild>
        <button className="inline-date-row" type="button" data-help={help||undefined}
          onPointerEnter={e=>{if(e.pointerType==="mouse"&&!help)openMenu(type,110);}}
          onPointerLeave={()=>{if(menu===type)openMenu(null,280);else clearTimeout(flyTimer.current);}}
          onKeyDown={event=>{
            if(["ArrowRight","Enter"," "].includes(event.key)){
              event.preventDefault();keyboard.current=true;openMenu(type);
            }
          }}
          onClick={event=>{
            if(menu===type&&!help) {
              event.preventDefault();
              if(type==="zone")document.querySelector<HTMLInputElement>(".inline-date-flyout input")?.focus();
            }
          }}>
          {help&&<CircleHelp size={15}/>}{label}{!help&&<><small>{text}</small><ChevronRight size={14}/></>}
        </button>
      </PopoverTrigger>
      <PopoverContent side="right" sideOffset={0} align="start" alignOffset={-4}
        onEscapeKeyDown={keepOpenDuringComposition}
        className="inline-date-flyout scrollbar-thin" aria-label={label} role={help?"note":"menu"}
        onOpenAutoFocus={event=>{
          event.preventDefault();
          const dom=event.target as HTMLElement;
          if(keyboard.current)dom.querySelector<HTMLElement>('input,[aria-checked="true"]')?.focus();
        }}
        onCloseAutoFocus={e=>{if(!keyboard.current)e.preventDefault();}}
        onKeyDown={event=>{if(event.key==="ArrowLeft"&&!(event.target instanceof HTMLInputElement)){event.preventDefault();openMenu(null);}else moveChoice(event);}}
        onPointerEnter={()=>clearTimeout(flyTimer.current)}
        onPointerLeave={event=>{if(!help&&event.pointerType==="mouse")openMenu(null,260);}}>
        <DateChoices menu={type} zh={zh} timed={draft.timed} zone={draft.zone} day={draft.start} value={key} choose={key=>choose(type,key)}/>
      </PopoverContent>
    </Popover>;
  };
  return <>
    <div className="inline-date-fields">
      <div className="inline-date-input">{field("start",false)}{draft.timed&&field("start",true)}</div>
      {draft.range && <div className="inline-date-input">{field("end",false)}{draft.timed&&field("end",true)}</div>}
    </div>
    {invalid &&<div className="date-error" role="alert">{t(locale,"checkDateInput")}</div>}
    <div onMouseLeave={()=>setHover(null)}>
      <CalendarGrid year={year} month={month-1} locale={locale} weekStartsOn={monday} today={today}
        className="date-month" compactTodayLabel={draft.timed?(zh?"现在":"Now"):t(locale,"today")}
        value={{start:draft.start,end:draft.range?(hover||draft.end):draft.start}}
        focusKey={focus} onFocusKeyChange={day=>{if(validDay(day))setFocus(day);}}
        onSelectDay={pick} onShiftMonth={shift}
        onHoverDay={draft.range&&bound==="end"?setHover:undefined}
        onToday={()=>{
          if(!draft.timed)return pick(today);
          const current=datePartsIn(new Date(),draft.zone);
          setFocus(today);setDraft({...selectDay(draft,bound,today),[bound==="start"?"fromTime":"toTime"]:current.slice(11)});
        }}/>
    </div>
    <hr/>
    <div className="date-options">
      <Switch size="sm" label={t(locale,"endDate")} checked={draft.range}
        onCheckedChange={range=>{
          setDraft({...draft,range,end:draft.start,toTime:draft.fromTime});setHover(null);
          setBound(range?"end":"start");setFocus(draft.start);
        }}/>
      {row("date",zh?"日期格式":"Date format",format)}
      <Switch size="sm" label={t(locale,"includeTime")} checked={draft.timed}
        onCheckedChange={timed=>{
          setDraft({...draft,timed});
          if(!timed&&reminder!==undefined&&reminder<1440)setReminder(0);
        }}/>
      {draft.timed&&row("time",zh?"时间格式":"Time format",clock)}
      {draft.timed&&row("zone",zh?"时区":"Timezone",draft.zone)}
      {row("remind",zh?"提醒":"Remind",String(reminder??"none"))}
    </div>
    <hr/>
    <button className="inline-date-row" type="button" onClick={clear}>{zh?"清除":"Clear"}</button>
    <hr/>
    {row("help",zh?"了解提醒":"Learn about reminders","")}
  </>;
}

export function InlineDate({node,editor,getPos}:NodeViewProps){
  const {label,id,mentionKey,dateValue}=node.attrs;
  const locale=document.documentElement.lang || "en";
  const initial=useMemo(()=>readInlineDate(dateValue),[dateValue]);
  const [open,setOpen]=useState(false);
  const [width,setWidth]=useState(0);
  const [now,setNow]=useState(()=>new Date());
  const button=useRef<HTMLButtonElement>(null);
  const original=useRef(node);
  const draft=useRef<InlineDateValue|null>(null);
  const change=useCallback((v:InlineDateValue|null)=>{draft.current=v;},[]);
  const due=useMemo(()=>initial?reminderInstant(initial):null,[initial]);
  useEffect(()=>{
    if(initial?.format!=="relative"&&(due===null||due<=now.getTime()))return;
    const delay=due!==null&&due>now.getTime()?due-now.getTime()+20:Infinity;
    const timer=setTimeout(()=>setNow(new Date()), Math.min(delay,initial?.format==="relative"?60_000:86_400_000));
    return ()=>clearTimeout(timer);
  },[initial,due,now]);
  const text=initial?inlineDateLabel(initial,locale,initial.format==="relative"?datePartsIn(now,initial.timeZone).slice(0,10):undefined):label;
  const content=<>@{text}{due!==null&&<AlarmClock size="1em" aria-hidden/>}</>;
  if(!editor.isEditable)return <span>{content}</span>;
  const finish=(clear:boolean)=>{
    setOpen(false);
    const pos=getPos();
    if(editor.isDestroyed||!editor.isEditable||typeof pos!=="number")return;
    const {state,view}=editor;
    const current=state.doc.nodeAt(pos);
    if(!current || !current.eq(original.current))return;
    if(clear){
      const end=pos+current.nodeSize;
      const space=state.doc.resolve(end).nodeAfter?.text?.startsWith(" ");
      view.dispatch(state.tr.delete(pos,end+(space?1:0)));
      editor.commands.focus(pos);
      return;
    }
    const value=draft.current;
    if(!value || JSON.stringify(value)===JSON.stringify(initial))return;
    const next={...current.attrs, id:value.start.slice(0,10),dateValue:value,
      label:inlineDateLabel(value,locale),mentionKey:mentionKey||defaultBlockIdFactory()};
    const updated=state.tr.setNodeMarkup(pos,undefined,next);
    if(!updated.doc.eq(state.doc))view.dispatch(updated);
  };
  return <Popover open={open} onOpenChange={next=>{
    if(!next)return finish(false);
    original.current=node;
    draft.current=null;
    setWidth(button.current?.getBoundingClientRect().width??0);
    setOpen(true);
  }}>
    <PopoverTrigger asChild>
      <button type="button" ref={button} aria-label={text} title={due===null?id:new Date(due).toLocaleString(locale)}
        className="focus-ring" data-alarm={due===null?undefined:due<=now.getTime()?"due":"scheduled"}
        onMouseDown={e=>e.preventDefault()}>{content}</button>
    </PopoverTrigger>
    <PopoverContent aria-label={t(locale,"selectDate")} className="inline-date-panel scrollbar-thin"
      onEscapeKeyDown={keepOpenDuringComposition}
      side="right" align="start" sideOffset={-width} collisionPadding={11} sticky="always"
      onOpenAutoFocus={event=>{
        event.preventDefault();
        const el=(event.target as HTMLElement).querySelector<HTMLInputElement>("input");
        el?.focus({preventScroll:true});el?.select();
      }}
      onCloseAutoFocus={event=>event.preventDefault()}>
      <DatePanel initial={initial??{start:id,allDay:true,format:"full",clock:"12",timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone}}
        locale={locale} change={change} close={()=>finish(false)} clear={()=>finish(true)}/>
    </PopoverContent>
  </Popover>;
}

"use client";
import { useEffect,useState,type ReactNode } from "react";
import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { minutes,type NoticePrefs } from "@/lib/desktop-notices";
import { nativeNotice,useNoticePrefs } from "./desktop-notices";
import { Switch } from "./ui/switch";

type Toggle=Exclude<keyof NoticePrefs,"from"|"until">;

export function LocalNotificationSettings({workspaceId,locale}:{workspaceId:string;locale:string}){
  const zh=locale.startsWith("zh");
  const [prefs,save]=useNoticePrefs(workspaceId);
  const [status,setStatus]=useState<unknown>();
  const [pending,setPending]=useState(false);
  const [problem,fail]=useState("");
  const label=(en:string,cn:string)=>zh?cn:en;
  const update=(patch:Partial<NoticePrefs>)=>{
    if(!save(patch))toast.error(t(locale,"saveFailed"));
    else fail("");
  };
  useEffect(()=>{
    let active=true;
    const refresh=()=>void nativeNotice("status",zh,false).then(value=>{if(active)setStatus(value)});
    refresh();
    window.addEventListener("focus",refresh);
    return ()=>{active=false;window.removeEventListener("focus",refresh)};
  },[zh]);
  const preview=status==="preview";
  const unavailable=status==="error";
  const denied=status==="denied";
  const description=unavailable?
    label("Couldn’t check notification access. Reopen the app and try again.","无法检查通知权限。请重新打开应用后重试。"):
    denied?
    label("Allow Jarvis in System Settings › Notifications, then return here.","在「系统设置 › 通知」中允许 Jarvis 发送通知，然后返回这里。"):
    preview?label("System banners require the installed desktop app. In-app alerts are available here.","系统横幅需要桌面版应用，此处可使用应用内提醒。"):
    label("Show a banner when Jarvis is in the background. Page content stays private.","在 Jarvis 位于后台时显示横幅。页面内容不会出现在横幅中。");
  async function engage(){
    if(pending||preview)return;
    setPending(true);
    try{
      const result=await nativeNotice("enable",zh,false);
      setStatus(result);
      if(result==="authorized")update({system:true});
      else if(result!=="denied"&&result!=="preview")fail(label("Couldn’t enable notifications. Try again.","无法开启通知，请重试。"));
    }finally{setPending(false)}
  }
  const example=label("This is a test notification.","这是一条测试通知。");
  async function test(){
    if(pending)return;
    if(!prefs.system||status!=="authorized"){
      toast.message("Jarvis",{id:"notice-preview",description:example+" "+label("In-app preview","应用内预览")});
      return;
    }
    setPending(true);
    try{
      const result=await nativeNotice("test",zh,prefs.audible);
      if(result==="sent")fail("");
      else if(result==="recent")toast.message(label("Please wait a moment before testing again.","请稍后再测试。"));
      else{
        if(result==="denied")setStatus(result);
        fail(label("Couldn’t send a test notification. Check System Settings.","未能发送测试通知。请检查系统设置。"));
      }
    }finally{setPending(false)}
  }
  function row(key:Toggle,title:string,body:string,control?:ReactNode){
    return <div key={key} className="settings-choice" data-setting={"notice-"+key}>
      <div><div className="settings-choice-title">{title}</div><p>{body}</p></div>
      {control??<Switch aria-label={title} size="sm" checked={prefs[key]} onCheckedChange={checked=>update({[key]:checked})}/>}
    </div>
  }
  const system=label("Desktop notifications","桌面通知");
  const sound=label("Notification sound","通知声音");
  const send=label("Send test notification","发送测试通知");
  const quietHours=(name:"from"|"until",heading:string)=><label>{heading}
    <input type="time" value={prefs[name]} onChange={e=>{
      const value=e.target.value;
      if(minutes(value)===null||value===prefs[name==="from"?"until":"from"]){
        fail(label("Choose different start and end times.","开始和结束时间不能相同。"));return;
      }
      update({[name]:value});
    }}/>
  </label>;
  return <div className="settings-page local-notices">
    <header className="settings-intro">
      <h1>{t(locale,"notifications")}</h1>
      <p>{label("Decide when and how you want to be notified","选择何时以及如何接收通知")}</p>
    </header>
    <section className="settings-section">
      <h2>{label("Push notifications","推送通知")}</h2>
      {row("system",system,description,<Switch size="sm" aria-label={system} disabled={preview||unavailable||!status}
        checked={prefs.system&&status==="authorized"} pending={pending}
        onCheckedChange={value=>value?void engage():update({system:false})}/>)}
      {row("reply",label("Comments and mentions","批注与提及"),label("Get notified when an agent replies in a discussion you started.","智能体在你发起的讨论中回复时提醒你。"))}
      {row("reminder",label("Page reminders","页面提醒"),label("Get notified when a reminder you set on a page is due.","页面中设置的提醒到期时通知你。"))}
      {row("calendar",label("Calendar events","日历活动"),label("Get notified when an upcoming meeting starts while the workspace is open.","工作区打开期间，在日历会议开始时提醒你。"))}
      {row("agent",label("Agent tasks","智能体任务"),label("Let me know when an agent finishes a background task.","智能体完成后台任务时通知我。"))}
      {row("audible",sound,label("Choose whether your computer plays a sound for desktop notifications.","选择桌面通知是否播放提示音。"),
        <select value={prefs.audible?"default":"none"} aria-label={sound} onChange={e=>update({audible:e.target.value==="default"})}>
          <option value="default">{label("Default","默认")}</option>
          <option value="none">{label("None","无")}</option>
        </select>)}
      {row("dock",label("Badge icon","程序坞角标"),label("Show the number of unread inbox items on the Jarvis icon in your Dock.","在程序坞的 Jarvis 图标上显示收件箱未读数。"))}
      <div className="settings-choice" data-setting="notice-test">
        <div><div className="settings-choice-title">{send}</div>
          <p>{prefs.system&&status==="authorized"?label("Send yourself a test notification to make sure everything’s working.","发送一条测试通知，检查系统通知是否正常。"):label("Preview an alert in this window.","在当前窗口预览提醒。")}</p>
        </div>
        <button type="button" className="ai-pref-action" disabled={pending} onClick={()=>void test()}>{send}</button>
      </div>
    </section>
    <section className="settings-section">
      <h2>{label("In-app notifications","应用内通知")}</h2>
      {row("inApp",label("Show banners in Jarvis","在 Jarvis 内显示横幅"),label("Display alerts in the workspace while you’re using it.","使用工作区时在应用内显示提醒。"))}
      {row("badge",label("Unread count","未读计数"),label("Show a badge beside Inbox in the sidebar.","在侧边栏的收件箱旁显示未读数。"))}
    </section>
    <section className="settings-section">
      <h2>{label("Do not disturb","免打扰")}</h2>
      {row("quiet",label("Quiet hours","免打扰时段"),label("Pause banners and sounds during these hours. Inbox items will still be saved.","在指定时段暂停横幅和声音。收件箱仍会保留记录。"))}
      {prefs.quiet&&<div className="notice-hours">
        {quietHours("from",label("From","从"))}
        {quietHours("until",label("Until","至"))}
      </div>}
    </section>
    {problem&&<p className="notice-problem" role="alert">{problem}</p>}
  </div>;
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Description,Title } from "@radix-ui/react-dialog";
import { AudioLines,FileAudio,FileText,Square,X } from "lucide-react";
import { useRouter } from "next/navigation";
import { desktopLabel } from "@/lib/desktop-locale";
import { languageNames, SPEECH_LANGUAGES, type Language } from "@/lib/meeting-options";
import { isCaptionFile } from "@/lib/meeting-import";
import { clockTime,meetingData,parseTranscript,transcriptText,type Segment } from "@/lib/meeting-notes";
import { resolveMeetingDatabase } from "@/lib/meeting-filing";
import { Dialog, DialogClose,DialogContent } from "./ui/dialog";
import { Switch } from "./ui/switch";
import { useMeetingCapture } from "./editor/use-meeting-capture";
import { requestImportedSummary } from "./imported-meeting";
import { getMeetingCreationOptions,useAutoSummary,useMeetingDefaults,useMeetingFiling,useTranscriptionEnabled } from "./meeting-preferences";
import { useWorkspacePages } from "./workspace-pages";

type Props={
  locale:string;workspace:{id:string;slug:string};initialFile?:File;close:()=>void;
};

async function readCaptions(file:File){
  if(!isCaptionFile(file.name)||file.size>1024*1024)throw new Error("size");
  const text=await file.text();
  if(!parseTranscript(text)?.length)throw new Error("transcript");
  return text;
}

export function AudioImportDialog({locale,workspace,initialFile,close}:Props){
  const zh=locale.startsWith("zh");
  const t=(s:string)=>desktopLabel(locale,s);
  const router=useRouter();
  const pages=useWorkspacePages();
  const [defaults]=useMeetingDefaults(workspace.id,locale);
  const [auto]=useAutoSummary(workspace.id,locale);
  const [enabled]=useTranscriptionEnabled(workspace.id,locale);
  const [filing]=useMeetingFiling(workspace.id,locale);
  const [language,selectLanguage]=useState<Language>(defaults.language);
  const [file,select]=useState(initialFile&&isCaptionFile(initialFile.name)?initialFile:undefined);
  const [title,rename]=useState(initialFile?.name.replace(/\.[^.]+$/,"").slice(0,200)??"");
  const [text,edit]=useState("");
  const [captured,receive]=useState<{transcript:Segment[];duration:number}>();
  const [summarize,toggle]=useState(false);
  const [reading,read]=useState(!!file);
  const [saving,save]=useState(false);
  const [error,fail]=useState("");
  const picker=useRef<HTMLInputElement>(null);
  const speech=useMeetingCapture(locale,(transcript,duration,final,autoSummary)=>{
    receive({transcript,duration});
    if(final)toggle(autoSummary);
  },fail);
  const locked=reading||saving||speech.active;
  const lines=useMemo(()=>captured?.transcript??parseTranscript(text),[captured,text]);
  const invalid=zh?"转写文字为空或超出限制。请检查内容后重试。":"The transcript is empty or too long. Review it before saving.";
  const finalTitle=title.trim()||t("Meeting notes");
  const database=resolveMeetingDatabase(filing,"import",finalTitle);
  const unavailable=!!database&&!pages.has(database);
  const destination=database?pages.get(database)?.title||t(unavailable?"Page unavailable":"Untitled"):t("My meetings");
  useEffect(()=>{
    if(!file)return;
    let active=true;
    read(true);
    fail("");
    readCaptions(file).then(next=>{
      if(!active)return;
      receive(undefined);
      edit(next);
      rename(file.name.replace(/\.[^.]+$/,"").slice(0,200));
      toggle(false);
    }).catch(reason=>{
      if(active)fail(reason.message==="transcript"?invalid:desktopLabel(locale,"Choose a text, Markdown, SRT or VTT file up to 1 MB."));
    }).finally(()=>{if(active)read(false)});
    return ()=>{active=false};
  },[file,invalid,locale]);

  async function persist(){
    if(locked||!lines?.length||unavailable)return;
    fail("");
    save(true);
    try{
      const response=await fetch("/api/import/meetings",{
        method:"POST",headers:{"content-type":"application/json","x-latent-import":"meeting"},
        body:JSON.stringify({
          workspaceId:workspace.id,title:finalTitle,transcript:lines,duration:captured?.duration??0,
          options:{...getMeetingCreationOptions(workspace.id),filing,language}
        })
      });
      const result=await response.json();
      if(!response.ok||!result.id||!result.blockId){
        fail(t(result.error||"Could not import this file."));
        return;
      }
      if(summarize)requestImportedSummary(result.id,result.blockId);
      close();
      router.push("/w/"+workspace.slug+"/"+result.id);
      router.refresh();
    }catch{fail(t("Could not import this file."))}
    finally{save(false)}
  }
  const textValue=captured?transcriptText(captured.transcript):text;
  const hasText=!!textValue.trim();
  const info=zh?"在本机转写音频，或导入已有的转写文字。":"Transcribe audio on this computer or import an existing transcript.";
  return <Dialog open onOpenChange={open=>{if(!open&&!saving&&!speech.active)close()}}>
    <DialogContent className="import-audio-dialog" overlayClassName="import-overlay" onOpenAutoFocus={e=>e.preventDefault()}>
      <DialogClose disabled={saving||speech.active} className="focus-ring import-dismiss" aria-label={t("Close")}><X/></DialogClose>
      <AudioLines className="import-badge" aria-hidden/>
      <Title>{zh?"导入会议记录":"Import meeting notes"}</Title>
      <Description>{info}</Description>
      <input ref={picker} type="file" hidden accept=".vtt,.srt,.txt,.md" onChange={e=>{
        const next=e.target.files?.[0];
        e.target.value="";
        if(next&&!locked)select(next);
      }}/>
      {!hasText&&!speech.active&&<div className="audio-import-files">
        <button type="button" disabled={locked||!enabled||!speech.native} onClick={()=>{
          fail("");receive(undefined);toggle(false);
          speech.start(meetingData({...defaults,language}),true,auto);
        }}>
          <FileAudio/>
          <strong>{zh?"选择音频文件":"Choose audio file"}</strong>
          <span>{!enabled?(zh?"本机转写已关闭":"On-device transcription is off"):
            !speech.native?(zh?"请在桌面版中打开":"Open in the desktop app"):
            initialFile&&!isCaptionFile(initialFile.name)?(zh?"请在本机重新选择此文件":"Select this file again on this computer"):
            (zh?"系统语音识别 · 最长 4 小时":"On-device speech · Up to 4 hours")}</span>
        </button>
        <button type="button" disabled={locked} onClick={()=>picker.current?.click()}>
          <FileText/>
          <strong>{zh?"选择转写文件":"Choose transcript"}</strong>
          <span>VTT, SRT, TXT, MD · 1 MB</span>
        </button>
      </div>}
      {speech.native&&enabled&&!hasText&&!speech.active&&<label className="settings-choice">
        {t("Transcription language")}
        <select disabled={locked} value={language} onChange={e=>selectLanguage(e.target.value as Language)}>
          {SPEECH_LANGUAGES.map(key=><option key={key} value={key}>{t(languageNames[key])}</option>)}
        </select>
      </label>}
      {speech.active&&<div className="audio-import-running">
        <span role="status">{speech.phase==="confirm"?t("Awaiting consent"):
          speech.phase==="preparing"?t("Preparing"):speech.phase==="finishing"?t("Finishing"):clockTime(speech.seconds)}</span>
        <button className="ai-pref-action" type="button" disabled={speech.phase==="finishing"} onClick={()=>speech.command("stop")}><Square/>{t("Stop transcription")}</button>
      </div>}
      <input className="audio-import-title" aria-label={zh?"会议标题":"Meeting title"} placeholder={t("Meeting notes")} disabled={saving} maxLength={200} value={title} onChange={e=>rename(e.target.value)}/>
      <textarea aria-label={t("Transcript")} value={speech.active?[textValue,speech.partial].filter(Boolean).join("\n"):textValue}
        placeholder={zh?"粘贴转写文字…":"Paste a transcript…"} readOnly={locked}
        data-filled={hasText||undefined}
        onChange={e=>{receive(undefined);edit(e.target.value);fail("")}}/>
      {hasText&&!speech.active&&<>
        <div className="audio-import-meta">
          <span>{lines?.length??0}{zh?" 段":" segments"}</span>
          <button className="ai-pref-action" disabled={locked} type="button" onClick={()=>{select(undefined);receive(undefined);edit("");toggle(false);fail("")}}>{t("Clear")}</button>
        </div>
        <div className="settings-choice">
          <div>
            <div className="settings-choice-title">{zh?"保存后使用 Codex 整理":"Summarize with Codex after saving"}</div>
            <p>{zh?"开启后会将转写文字发送给 Codex。":"This sends the transcript to Codex."}</p>
          </div>
          <Switch size="sm" checked={summarize} disabled={locked} aria-label={zh?"使用 Codex 整理":"Summarize with Codex"} onCheckedChange={toggle}/>
        </div>
      </>}
      {(error||unavailable||(hasText&&!lines?.length))&&<div role="alert">{error||(unavailable?t("Choose an editable meetings database in this workspace."):invalid)}</div>}
      <footer>
        <div className="truncate">{zh?"导入到":"Import into"} · {destination}</div>
        <button type="button" onClick={()=>void persist()} disabled={locked||!lines?.length||unavailable}>{saving?t("Importing…"):t("Create page")}</button>
      </footer>
    </DialogContent>
  </Dialog>;
}

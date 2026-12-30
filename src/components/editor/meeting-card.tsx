"use client";

import {useRef,useState,useEffect,useMemo,type ChangeEvent,type ReactNode} from "react";
import type {NodeViewProps} from "@tiptap/react";
import {closeHistory} from "@tiptap/pm/history";
import { AudioLines,Check,ChevronDown,ChevronRight,Clipboard,Copy,CornerDownLeft,FileAudio,FileUp,LoaderCircle,Maximize2,Mic,Minimize2,Pause,Pencil,Play,RefreshCw,SlidersHorizontal,Sparkles,Square,X } from "lucide-react";
import {toast} from "sonner";
import {Popover,PopoverContent,PopoverTrigger} from "@/components/ui/popover";
import {Title as DialogTitle} from "@radix-ui/react-dialog";
import {Dialog,DialogContent} from "@/components/ui/dialog";
import {useCustomAgents} from "../custom-agents-context";
import {MeetingActions} from "./meeting-actions";
import {readResult} from "@/lib/ai-client";
import {markdownToTipTap} from "@/lib/markdown";
import {desktopLabel} from "@/lib/desktop-locale";
import {useAgentIdentity} from "@/components/agent-profile-context";
import {DecisionBadge} from "@/components/codex-choice";
import type {CodexDecision} from "@/lib/codex-routing";
import { NOTE_LIMIT,SUMMARY_LIMIT,TRANSCRIPT_LIMIT,SEGMENT_LIMIT,SPEECH_LANGUAGES,SUMMARY_STYLES,meetingData,clockTime,parseTranscript,transcriptText,citations,summarySource,type MeetingData,type Segment,type Language } from "@/lib/meeting-notes";
import "./meeting.css";
import {useMeetingCapture} from "./use-meeting-capture";

type Pane="Summary"|"Notes"|"Transcript";
type MeetingProps=NodeViewProps&{workspaceId:string;locale:string;pageId:string};
import { formats,languageNames } from "@/lib/meeting-options";
import { takeImportedSummary } from "@/components/imported-meeting";
import { useAutoSummary, useTranscriptionEnabled } from "@/components/meeting-preferences";

export function MeetingCard({node,editor,getPos,workspaceId,pageId,locale,selected}:MeetingProps){
  const t=(s:string)=>desktopLabel(locale,s);
  const {profile,personalize}=useAgentIdentity();
  const {meetingInstructions}=profile;
  const [bypass,setBypass]=useState<string>();
  const usePage=!!meetingInstructions&&bypass!==meetingInstructions.id;
  const data=useMemo(()=>meetingData(node.attrs),[node.attrs]);
  const [pane,choosePane]=useState<Pane>(()=>data.summary?"Summary":data.transcript.length?"Transcript":"Notes");
  const [expanded,setExpanded]=useState(false),[collapsed,setCollapsed]=useState(false);
  const [settings,setSettings]=useState(false),[preferences,setPreferences]=useState(false);
  const [instructions,setInstructions]=useState(""),[query,setQuery]=useState(""),[error,fail]=useState("");
  const [text,setText]=useState<string>(),[editingSpeaker,setSpeaker]=useState<number>(),[newName,setName]=useState("");
  const [enabled]=useTranscriptionEnabled(workspaceId,locale);
  const [auto,setAuto]=useAutoSummary(workspaceId,locale);
  const [liveModel,setLiveModel]=useState<CodexDecision>();
  const [generating,loading]=useState(false),[draft,preview]=useState(""),[focusIndex,setFocus]=useState<number>();
  const summaryModel=generating?liveModel:data.summaryDecision;
  const ongoing=useRef<AbortController|null>(null),fileInput=useRef<HTMLInputElement>(null),body=useRef<HTMLDivElement>(null);
  const editable=editor.isEditable;
  const content=!!data.notes.trim()||data.transcript.length>0;

  function current(){
    if(editor.isDestroyed||!editor.isEditable)return null;
    let pos;
    try{pos=getPos()}catch{return null}
    if(typeof pos!=="number")return null;
    const live=editor.state.doc.nodeAt(pos);
    if(!live||live.type.name!=="meetingNotes"||live.attrs.id!==node.attrs.id)return null;
    return {live,pos,value:meetingData(live.attrs)};
  }
  function change(patch:Partial<MeetingData>,standalone=true){
    const target=current();
    if(!target)return false;
    const {pos,live}=target;
    const tr=editor.state.tr;
    if(standalone)closeHistory(tr);
    tr.setNodeMarkup(pos,undefined,{...live.attrs,...patch,...(patch.summary===""?{summaryDecision:null}:{})},live.marks);
    editor.view.dispatch(tr);
    return true;
  }
  useEffect(()=>()=>ongoing.current?.abort(),[]);
  async function summarize(input:MeetingData){
    if(ongoing.current||!editable||(!input.notes.trim()&&!input.transcript.length))return;
    const controller=new AbortController();
    ongoing.current=controller;
    setLiveModel(undefined);loading(true);preview("");choosePane("Summary");fail("");
    setSettings(false);setPreferences(false);
    try{
      const result=await readResult(await fetch("/api/ai/meeting",{
        method:"POST",headers:{"content-type":"application/json",accept:"application/x-ndjson"},signal:controller.signal,
        body:JSON.stringify({pageId,workspaceId,notes:input.notes,transcript:input.transcript,style:input.style,instructions:instructions.trim(),meetingInstructionId:usePage?meetingInstructions.id:undefined}),
      }),locale,preview,decision=>{if(!controller.signal.aborted)setLiveModel(decision)});
      if(controller.signal.aborted)return;
      const output=result.text?.trim();
      if(result.error||!output){fail(result.error||t("No summary returned. Try again."));return}
      if(output.length>SUMMARY_LIMIT){fail(t("Summary too long. Request a shorter version."));return}
      const target=current();
      if(!target)return;
      if(target.value.summary!==input.summary||target.value.style!==input.style||summarySource(target.value)!==summarySource(input)){
        fail(t("Meeting notes changed during generation. Retry to include the edits."));return;
      }
      change({summary:output,summaryDecision:result.decision??null});
    }catch{
      if(!controller.signal.aborted)fail(t("Couldn’t generate a summary. Try again."));
    }finally{
      if(ongoing.current===controller){ongoing.current=null;loading(false);preview("")}
    }
  }
  const startImported=useRef<()=>void>(()=>{});
  useEffect(()=>{
    startImported.current=()=>{
      const target=current();
      if(!target||!target.value.transcript.length||target.value.summary)return;
      if(takeImportedSummary(pageId,node.attrs.id))void summarize(target.value);
    };
  });
  useEffect(()=>{
    if(!editable||!node.attrs.id)return;
    const frame=requestAnimationFrame(()=>startImported.current());
    return ()=>cancelAnimationFrame(frame);
  },[editable,pageId,node.attrs.id]);
  const {agents}=useCustomAgents();
  const speech=useMeetingCapture(locale,(transcript,duration,final,auto,completed)=>{
    const target=current();
    if(!target)return;
    const update={transcript,duration,summary:""};
    if(!change(update,false))return;
    if(final&&completed&&node.attrs.id&&agents.some(agent=>agent.hasTriggers)){
      const blockId=String(node.attrs.id);
      void (async()=>{
        const {flushLivePages}=await import("@/lib/live-pages");
        if(!await flushLivePages([pageId]))return;
        const {agentMeetingFinishedAction}=await import("@/server/actions/custom-agents");
        const result=await agentMeetingFinishedAction(workspaceId,pageId,blockId);
        if("queued" in result&&result.queued){
          const {TRIGGER_WAKE}=await import("@/lib/agent-trigger");
          window.dispatchEvent(new Event(TRIGGER_WAKE));
        }
      })().catch(()=>toast.error(t("Could not notify agents.")));
    }
    if(final&&auto)void summarize({...target.value,...update});
  },fail);
  useEffect(()=>{
    if(focusIndex===undefined||pane!=="Transcript")return;
    body.current?.querySelector('[data-segment="'+focusIndex+'"]')?.scrollIntoView({block:"center",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
  },[focusIndex,pane]);
  useEffect(()=>{
    if(!speech.active||pane!=="Transcript"||!body.current||query)return;
    body.current.scrollTop=body.current.scrollHeight;
  },[speech.active,speech.partial,pane,data.transcript.length,query]);
  function start(file:boolean) {
    if(!current()||generating||speech.active)return;
    if(data.transcript.length>=SEGMENT_LIMIT||data.transcript.reduce((s,x)=>s+x.text.length,0)>=TRANSCRIPT_LIMIT){
      fail(t("This block is full. Continue in a new meeting block."));return;
    }
    fail("");setSettings(false);setPreferences(false);setText(undefined);setFocus(undefined);setQuery("");choosePane("Transcript");
    speech.start(data,file,auto);
  }
  function show(next:Pane){choosePane(next);setFocus(undefined);fail("");setSpeaker(undefined)}
  async function copy(value:string){
    try{await navigator.clipboard.writeText(value);toast.success(t("Copied"))}
    catch{toast.error(t("Copy failed"))}
  }
  function insertSummary(){
    const target=current();
    if(!target||!data.summary)return;
    const blocks=markdownToTipTap(data.summary);
    if(blocks.length&&editor.chain().focus().insertContentAt(target.pos+target.live.nodeSize,blocks).run())setExpanded(false);
  }
  function openTranscript(value:string){
    if(!editable||speech.active||generating)return;
    setQuery("");setFocus(undefined);fail("");setSettings(false);setText(value);choosePane("Transcript");
  }
  async function importTranscript(e:ChangeEvent<HTMLInputElement>){
    const file=e.target.files?.[0];e.target.value="";
    if(!file)return;
    if(!/\.(txt|md|vtt|srt)$/i.test(file.name)||file.size>1024*1024){
      fail(t("Choose a text, Markdown, SRT or VTT file up to 1 MB."));return;
    }
    try{const value=await file.text();if(!current())return;
      if(value.includes("\0")||!parseTranscript(value)){fail(t("Transcript too long or invalid. Split the file and try again."));return}
      openTranscript(value);
    }catch{fail(t("Couldn’t read the transcript."))}
  }
  function updateTranscript(){
    if(text===undefined)return;
    const parsed=parseTranscript(text);
    if(!parsed||!parsed.length){fail(t("Use a non-empty transcript with up to 2,500 turns and 160,000 characters."));return}
    const changed=transcriptText(parsed)!==transcriptText(data.transcript);
    if(changed)change({transcript:parsed,duration:Math.max(...parsed.map(s=>s.at)),summary:""});
    setText(undefined);fail("");
  }
  function rename(speaker:string){
    if(!newName.trim()||speaker===newName.trim()){setSpeaker(undefined);return}
    change({transcript:data.transcript.map(s=>s.speaker===speaker?{...s,speaker:newName.trim()}:s)});
    setSpeaker(undefined);
  }

  const transcript=data.transcript;
  const panes:Pane[]=["Summary","Notes","Transcript"];
  const microphone=speech.native&&editable&&(enabled||speech.active);
  const ready=editable&&!speech.active&&!generating&&text===undefined;
  const meetingActionProps={pageId,blockId:node.attrs.id,locale,live:speech.active,close:()=>setExpanded(false)};
  const displayTime=speech.active?Math.floor(speech.seconds):data.duration;
  const iconButton=(label:string,icon:ReactNode,run:()=>void,disabled=false)=>
    <button type="button" className="shell-icon focus-ring" aria-label={t(label)} title={t(label)} disabled={disabled} onClick={run}>{icon}</button>;
  const action=(label:string,icon:ReactNode,run:()=>void,disabled=false)=>
    <button className="meet-action focus-ring" type="button" disabled={disabled} onClick={run}>{icon}{t(label)}</button>;
  function segment(entry:Segment,i:number){
    if(query&&!(entry.text+" "+entry.speaker).toLowerCase().includes(query.toLowerCase()))return null;
    return <div key={i} data-segment={i} className="meet-segment" data-ref={i===focusIndex||undefined}>
      <div className="meet-speaker">
        {editingSpeaker===i?<form onSubmit={e=>{e.preventDefault();rename(entry.speaker)}}>
          <input autoFocus aria-label={t("Speaker name")} value={newName} maxLength={60}
            onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();e.preventDefault();setSpeaker(undefined)}}}/>
          {iconButton("Save",<Check/>,()=>rename(entry.speaker),!newName.trim())}
          {iconButton("Cancel",<X/>,()=>setSpeaker(undefined))}
        </form>:<button type="button" className="focus-ring truncate" disabled={!ready} title={t("Rename speaker")}
          onClick={()=>{setName(entry.speaker);setSpeaker(i)}}>{entry.speaker||t("Speaker")}</button>}
        <time>{clockTime(entry.at)}</time>
      </div>
      <div>{entry.text}</div>
    </div>
  }
  function renderSummary(value:string) {
    return value.split("\n").map((line,i)=>{
      const heading=/^#{1,6}\s+/.test(line);
      const bullet=/^\s*[-*]\s+/.test(line);
      const clean=line.replace(/^#{1,6}\s+|^\s*[-*]\s+|\*\*/g,"");
      return clean.trim()?<div data-heading={heading||undefined} data-bullet={bullet||undefined} key={i}>
        {citations(clean,transcript.length).map(({source,text},j)=>{
          if(source===null)return text;
          const part=transcript[source];
          return <button type="button" key={j} className="meet-source focus-ring" aria-label={t("Show source")+" "+(source+1)}
            title={clockTime(part.at)+" · "+part.text.slice(0,300)} onClick={()=>{setQuery("");show("Transcript");setFocus(source)}}>{source+1}</button>;
        })}
      </div>:null;
    });
  }
  const settingsMenu=<Popover open={settings} onOpenChange={setSettings}>
    <PopoverTrigger asChild>
      <button type="button" className="shell-icon focus-ring" aria-label={t("Meeting settings")} title={t("Meeting settings")}><SlidersHorizontal/></button>
    </PopoverTrigger>
    <PopoverContent className="meeting-menu w-72 p-1.5" align="end" aria-label={t("Meeting settings")} onOpenAutoFocus={e=>e.preventDefault()}>
      {microphone&&<>
        <label>{t("Transcription language")}
          <select disabled={!ready} value={data.language} onChange={e=>change({language:e.target.value as Language})}>
            {SPEECH_LANGUAGES.map(k=><option key={k} value={k}>{t(languageNames[k])}</option>)}
          </select>
        </label>
        <label>{t("Summarize when finished")}<input type="checkbox" role="switch" disabled={!ready} checked={auto} onChange={e=>{
          setAuto(e.target.checked);
        }}/></label>
        <p className="px-2 pb-1 text-xs text-muted">{t(auto?"After a minute of live audio or any audio import, send the text to Codex.":"Only transcribe on this computer. Summarize manually later.")}</p>
        {action("Upload audio",<FileAudio/>,()=>start(true),!ready)}
      </>}
      {editable&&<>
        {action("Import transcript",<FileUp/>,()=>{setSettings(false);fileInput.current?.click()},!ready)}
        {action(transcript.length?"Edit transcript":"Paste transcript",<Pencil/>,()=>openTranscript(transcriptText(transcript)),!ready)}
      </>}
      {action("Copy transcript",<Copy/>,()=>{setSettings(false);void copy(transcriptText(transcript))},!transcript.length)}
      {action("Copy consent message",<Clipboard/>,()=>{setSettings(false);void copy(t("May I transcribe this meeting and use AI to summarize our discussion and action items?"))})}
    </PopoverContent>
  </Popover>;

  const finish=generating?null:
    <div className="meet-operations">
      {speech.active?<>
        <span className="meet-time" data-live={speech.phase==="transcribing"||undefined}>
          {["confirm","preparing","finishing"].includes(speech.phase)?<LoaderCircle className="animate-spin"/>:<AudioLines/>}
          {speech.phase==="confirm"?t("Awaiting consent"):speech.phase==="preparing"?t("Preparing"):speech.phase==="finishing"?t("Finishing"):clockTime(displayTime)}
        </span>
        {!speech.file&&speech.phase==="transcribing"&&iconButton("Pause transcription",<Pause/>,()=>speech.command("pause"))}
        {speech.phase==="paused"&&iconButton("Resume transcription",<Play/>,()=>speech.command("resume"))}
        {iconButton("Stop transcription",<Square/>,()=>speech.command("stop"),speech.phase==="finishing")}
      </>:microphone?
        action(transcript.length?"Resume transcription":"Start transcribing",<Mic/>,()=>start(false),!ready):
        !transcript.length&&editable? action("Paste transcript",<Clipboard/>,()=>openTranscript(""),!ready):null}
    </div>;
  const section=<section className="meeting-card" data-open={expanded||undefined} data-selected={selected||undefined}
      aria-label={t("Meeting notes")} contentEditable={false}
      onKeyDown={e=>{if(e.key!=="Escape"||e.defaultPrevented)e.stopPropagation()}}
      onPaste={e=>e.stopPropagation()} onCut={e=>e.stopPropagation()} onCopy={e=>e.stopPropagation()}>
    <input type="file" className="hidden" accept=".txt,.md,.srt,.vtt" ref={fileInput} onChange={e=>void importTranscript(e)}/>
    <div className="meet-header">
      {!expanded&&iconButton(collapsed?"Expand":"Collapse",collapsed?<ChevronRight/>:<ChevronDown/>,()=>setCollapsed(v=>!v))}
      {collapsed&&!expanded?<strong className="truncate">{t("Meeting notes")}</strong>:
        <div className="meet-tabs" role="tablist" aria-label={t("Meeting notes")}
          onKeyDown={e=>{
            if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;
            e.preventDefault();
            const p=e.key==="Home"?0:e.key==="End"?2:(panes.indexOf(pane)+(e.key==="ArrowLeft"?2:1))%3;
            show(panes[p]);e.currentTarget.querySelectorAll("button")[p]?.focus();
          }}>
          {panes.map(name=><button type="button" className="focus-ring" key={name} role="tab" tabIndex={name===pane?0:-1} aria-selected={name===pane}
            onClick={()=>show(name)}>{name==="Summary"&&generating&&<LoaderCircle className="animate-spin"/>}{t(name)}</button>)}
        </div>}
      <div className="ms-auto flex shrink-0 items-center gap-0.5">
        {speech.active&&(collapsed&&!expanded)&&finish}
        {displayTime>0&&!speech.active&&<time className="meet-duration">{clockTime(displayTime)}</time>}
        {settingsMenu}
        {iconButton(expanded?"Exit full page":"Open as page",expanded?<Minimize2/>:<Maximize2/>,()=>setExpanded(!expanded))}
      </div>
    </div>
    {(!collapsed||expanded)&&<>
      <div ref={body} className="meet-body scrollbar-thin" role="tabpanel" aria-label={t(pane)}>
        {pane==="Notes"?<textarea value={data.notes} placeholder={t("Write notes or an agenda for this meeting…")} aria-label={t("Meeting notes")}
          maxLength={NOTE_LIMIT} readOnly={!editable} onChange={e=>change({notes:e.target.value},false)}
          rows={Math.max(4,Math.min(32,data.notes.split("\n").length+1))}/>:
        pane==="Summary"?<div>
          {summaryModel&&<div className="mb-2"><DecisionBadge decision={summaryModel} zh={locale.startsWith("zh")}/></div>}
          {draft||(!generating&&data.summary)?<div className="meet-summary">{renderSummary(draft||data.summary)}</div>:
            <div className="meet-empty">
              {generating?<LoaderCircle className="animate-spin"/>:<Sparkles/>}
              <span>{t(generating?"Summarizing meeting…":content?"Create a summary using your notes and transcript.":"Add notes or a transcript to summarize this meeting.")}</span>
            </div>}
          {data.summary&&!generating&&<div className="mt-4 flex flex-wrap gap-1">
            {action("Copy summary",<Copy/>,()=>void copy(data.summary))}
            {editable&&action("Insert below",<CornerDownLeft/>,insertSummary)}
            {ready&&content&&<MeetingActions {...meetingActionProps} tasksOnly/>}
          </div>}
        </div>:text!==undefined?<div>
          <textarea aria-label={t("Transcript text")} placeholder={t("Paste the transcript here, with optional timestamps and speaker names…")}
            rows={7} autoFocus maxLength={TRANSCRIPT_LIMIT*2} value={text} onChange={e=>setText(e.target.value)}/>
          {!!data.summary&&<p className="meet-hint">{t("Editing the transcript clears the previous summary. You can undo this change.")}</p>}
          <div className="flex justify-end gap-1">
            {action("Cancel",<X/>,()=>{setText(undefined);fail("")})}
            {action("Save transcript",<Check/>,updateTranscript,!text.trim())}
          </div>
        </div>:transcript.length||speech.active?
          <div>
            {!speech.active&&<div className="meet-search">
              <input value={query} placeholder={t("Search transcript")} aria-label={t("Search transcript")} onChange={e=>setQuery(e.target.value)}/>
              {editable&&iconButton("Edit transcript",<Pencil/>,()=>openTranscript(transcriptText(transcript)),!ready)}
            </div>}
            {transcript.map(segment)}
            {query&&!transcript.some(s=>(s.text+" "+s.speaker).toLowerCase().includes(query.toLowerCase()))&&<div className="meet-hint">{t("No matches")}</div>}
            {speech.active&&<div className="meet-hint" aria-live="polite">{speech.partial||t(speech.phase==="paused"?"Paused":speech.phase==="transcribing"?"Listening…":"Preparing…")}</div>}
          </div>:<div className="meet-empty"><AudioLines/><span>{t("Bring in a transcript or write your notes.")}</span>
            {editable&&action("Import transcript",<FileUp/>,()=>fileInput.current?.click(),!ready)}
          </div>}
      </div>
      {error&&<div role="alert" className="flex items-center gap-2 px-4 py-1.5 text-xs text-danger"><span className="flex-1">{error}</span>{iconButton("Close",<X/>,()=>fail(""))}</div>}
      {editable&&<div className="meet-footer">
        <Popover open={preferences} onOpenChange={setPreferences}>
          <PopoverTrigger asChild><button type="button" className="meet-action focus-ring" disabled={generating} aria-label={t("Instructions")}>
            <Sparkles/><span className="max-w-44 truncate">{data.style==="standard"&&!instructions?(usePage?meetingInstructions.title||t("Untitled"):t("Instructions")):t(formats[data.style])}</span><ChevronDown/>
          </button></PopoverTrigger>
          <PopoverContent className="meeting-menu w-72 p-2.5" align="start" aria-label={t("Summary instructions")} onOpenAutoFocus={e=>e.preventDefault()}>
            <p className="px-2 py-1 text-xs font-medium text-muted">{t("Summary instructions")}</p>
            {meetingInstructions&&<div className="mb-1 border-b border-border pb-1">
              <button type="button" className="meet-action focus-ring" aria-pressed={usePage}
                onClick={()=>setBypass(usePage?meetingInstructions.id:undefined)}>
                <AudioLines/><span className="truncate">{meetingInstructions.title||t("Untitled")}</span>{usePage&&<Check className="ms-auto"/>}
              </button>
              {personalize&&<button type="button" className="meet-action focus-ring text-muted" onClick={()=>{setPreferences(false);personalize()}}>
                {t("Manage meeting instructions")}
              </button>}
            </div>}
            {SUMMARY_STYLES.map(key=><button type="button" className="meet-action focus-ring" key={key} aria-pressed={key===data.style} onClick={()=>change({style:key})}>
              {t(formats[key])}{key===data.style&&<Check className="ms-auto"/>}
            </button>)}
            <textarea rows={3} maxLength={2000} value={instructions} onChange={e=>setInstructions(e.target.value)}
              aria-label={t("Additional instructions")} placeholder={t("Additional instructions for this session…")}/>
            <p className="px-2 pt-1 text-xs text-muted">{t("Only your notes and transcript go to Codex for this summary.")}</p>
          </PopoverContent>
        </Popover>
        {!generating&&content&&text===undefined&&<MeetingActions {...meetingActionProps}/>}
        <div className="ms-auto flex flex-wrap items-center justify-end gap-1">
          {generating? action("Stop",<Square/>,()=>ongoing.current?.abort()):
            !speech.active&&text===undefined&&(content||pane==="Summary")?action(data.summary?"Retry summary":"Summarize",
              data.summary?<RefreshCw/>:<Sparkles/>,()=>void summarize(data),!content):null}
          {!generating&&text===undefined&&finish}
        </div>
      </div>}
      {microphone&&speech.active&&<div className="meet-disclosure">{t("On-device transcription. Closing this page stops recording.")}</div>}
    </>}
  </section>;
  if(!expanded)return section;
  return <><button type="button" className="meet-action" onClick={()=>setExpanded(false)}><AudioLines/>{t("Meeting notes")}</button>
    <Dialog open onOpenChange={setExpanded}>
      <DialogContent className="meeting-window" aria-label={t("Meeting notes")} aria-describedby={undefined}>
        <DialogTitle>{t("Meeting notes")}</DialogTitle>{section}
      </DialogContent>
    </Dialog></>;
}


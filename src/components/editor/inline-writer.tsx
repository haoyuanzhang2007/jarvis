"use client";

import { isCompositionKey, keepOpenDuringComposition } from "./use-composed-input";

import { JarvisMark } from "@/components/brand/jarvis-mark";
import { desktopLabel } from "@/lib/desktop-locale";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { Editor } from "@tiptap/react";
import { ArrowUp, ArrowDownToLine, Check, ChevronLeft, ChevronRight, Copy, CornerDownLeft,
  Languages, Lightbulb, List, PenLine, RefreshCw, Settings2, Sparkles,
  Square, WandSparkles, X, type LucideIcon } from "lucide-react";
import { lazyClient } from "@/components/ui/lazy-client";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import {DecisionBadge} from "@/components/codex-choice";
import type {CodexDecision} from "@/lib/codex-routing";
import { runAiSkill, runAiText } from "@/lib/ai-client";
import { aiSkillMenuEntries } from "@/lib/ai-skill-menu";
import type { AiSkillId } from "@/lib/ai-skills";
import { t } from "@/lib/i18n";
import { useSkills } from "../skill-context";
import { useEditorSkills } from "./skill-commands";
import { liveEditors } from "@/lib/live-pages";
import { acceptWriting, type WritingSession } from "./writing-session";

type Choice = { label: string; icon: LucideIcon; prompt?: string; skill?: AiSkillId; targetLocale?: string };
const starters: Choice[] = [
  { label: "Brainstorm ideas", prompt: "Brainstorm ideas for ", icon: Lightbulb },
  { label: "Write a draft", prompt: "Write a draft about ", icon: PenLine },
  { label: "Create an outline", prompt: "Create a detailed outline for ", icon: List },
];
const entries = aiSkillMenuEntries();
const presets: Choice[] = entries.map(item => ({
  label: item.label, skill: item.id,
  icon: item.id === "translate" ? Languages : item.id === "continue" ? PenLine : WandSparkles,
}));
const translate = entries.find(item => item.kind === "translate");
const languages: Choice[] = (translate?.locales ?? []).map(item => ({
  label: item.label, skill: "translate", icon: Languages, targetLocale: item.code,
}));

const Markdown = lazyClient(() => import("@/components/markdown").then(module => module.Markdown));

export function InlineWriter({ editor, session, workspaceId, slug, locale, onDismiss }: {
  editor: Editor;
  session: WritingSession;
  workspaceId: string;
  slug: string;
  locale: string;
  onDismiss: () => void;
}) {
  const {available,submit}=useSkills();
  const {apply}=useEditorSkills(editor,locale);
  const zh=locale.startsWith("zh");
  const [agentMode,setAgentMode]=useState(true);
  const sendToAgent=!!(available&&submit&&agentMode);
  const [open, setOpen] = useState(true);
  const [prompt, setPrompt] = useState("");
  const [versions, setVersions] = useState<{ text: string; stopped: boolean;decision?:CodexDecision }[]>([]);
  const accepted=useRef<CodexDecision|undefined>(undefined);
  const [liveModel,setLiveModel]=useState<CodexDecision>();
  const [version, setVersion] = useState(0);
  const [preview, setPreview] = useState("");
  const [problem, setProblem] = useState("");
  const [configure, setConfigure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [language, setLanguage] = useState(false);
  const [active, setActive] = useState(-1);
  const [copied, setCopied] = useState(false);
  const [last, setLast] = useState<Choice | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const running = useRef<AbortController | null>(null);
  const restoreFocus = useRef(true);
  const previewFrame = useRef(0);
  const previewText = useRef("");
  const resultBox = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const stopButton = useRef<HTMLButtonElement>(null);
  const actions = useRef<HTMLDivElement>(null);
  const reply = busy ? preview : versions[version]?.text ?? "";
  const currentModel=busy?liveModel:versions[version]?.decision;
  const stopped = !busy && versions[version]?.stopped;
  const choices = language ? languages : session.context.length ? presets : starters;
  const hasChoices = !busy && !reply && !prompt && !problem;
  const anchor = useMemo(() => ({
    current: {
      contextElement: editor.view.dom,
      getBoundingClientRect() {
        if (editor.isDestroyed) return new DOMRect();
        const end = Math.min(session.to, editor.state.doc.content.size);
        const caret = editor.view.coordsAtPos(end);
        const box = editor.view.dom.getBoundingClientRect();
        return new DOMRect(box.left, caret.top, box.width, Math.max(20, caret.bottom - caret.top));
      },
    },
  }), [editor, session.to]);
  useEffect(() => () => {
    running.current?.abort();
    cancelAnimationFrame(previewFrame.current);
  }, []);
  useEffect(() => {
    const el = resultBox.current;
    if (el && follow.current && busy) el.scrollTop = el.scrollHeight;
  }, [reply, busy]);
  useEffect(() => {
    if (busy) stopButton.current?.focus({ preventScroll: true });
    else if (versions.length) actions.current?.querySelector("button")?.focus({ preventScroll: true });
    else input.current?.focus({ preventScroll: true });
  }, [busy, versions]);
  useEffect(() => {
    if (!input.current) return;
    input.current.style.height = "auto";
    input.current.style.height = Math.min(136, input.current.scrollHeight) + "px";
  }, [prompt, busy, versions]);
  useEffect(() => { selected.current?.scrollIntoView({ block: "nearest" }); }, [active]);
  const finish = (text: string, interrupted: boolean) => {
    running.current = null;
    cancelAnimationFrame(previewFrame.current);
    previewFrame.current = 0;
    previewText.current = "";
    setPreview("");
    setBusy(false);
    if (!text.trim()) return;
    const drafts = [...versions, { text, stopped: interrupted,decision:accepted.current }].slice(-10);
    setVersions(drafts);
    setVersion(drafts.length - 1);
    setLanguage(false);
    setActive(-1);
  };
  const stop = () => {
    running.current?.abort();
    finish(previewText.current, true);
  };
  const close = () => {
    running.current?.abort();
    running.current = null;
    cancelAnimationFrame(previewFrame.current);
    setOpen(false);
  };
  const run = async (choice: Choice | null) => {
    if (running.current || !open) return;
    const promptText = prompt.trim();
    if (!choice?.skill && !promptText) return;
    if(!choice&&sendToAgent&&submit){
      const entry=[...liveEditors].find(([,value])=>value.editor===editor);
      if(!entry||editor.isDestroyed||!session.doc.eq(editor.state.doc)){
        setProblem(zh?"页面内容已变化，请重新选择。":"The document changed. Select the text again.");
        return;
      }
      const skill={id:"workspace",label:zh?"智能体":"Agent",prompt:promptText,aliases:"",hint:"",icon:Sparkles};
      if(session.selected)apply(skill,{from:session.from,to:session.to});
      else submit({skill,pageId:entry[0],withoutSelection:true,anchor:()=>undefined,release:()=>{}});
      restoreFocus.current=false;
      close();
      return;
    }
    const request = new AbortController();
    running.current = request;
    follow.current = true;
    accepted.current=undefined;setLiveModel(undefined);
    const onModel=(choice:CodexDecision)=>{
      if(request.signal.aborted||request!==running.current)return;
      accepted.current=choice;setLiveModel(choice);
    };
    const onPreview = (text: string) => {
      if (request.signal.aborted || request !== running.current) return;
      previewText.current = text;
      if (previewFrame.current) return;
      previewFrame.current = requestAnimationFrame(() => {
        previewFrame.current = 0;
        if (request === running.current) setPreview(previewText.current);
      });
    };
    setLast(choice);
    setProblem("");
    setConfigure(false);
    // Keep the prompt ready for the first keystroke. Fetch the answer
    // renderer in parallel with the first model response, not at page open.
    void Markdown.preload();
    setBusy(true);
    setCopied(false);
    const result = choice?.skill
      ? await runAiSkill(choice.skill, session.context, workspaceId,
        { targetLocale: choice.targetLocale }, locale, request.signal, onPreview,onModel)
      : await runAiText(promptText, locale, {
        workspaceId, context: session.context.slice(0, 8000), signal: request.signal, onPreview,onModel,
      });
    if (request.signal.aborted || request !== running.current) return;
    if (!("text" in result) || !result.text?.trim()) {
      finish(previewText.current, true);
      setProblem(("error" in result && result.error) || t(locale, "aiRequestFailed"));
      setConfigure("notConfigured" in result && Boolean(result.notConfigured));
      return;
    }
    finish(result.text, false);
  };
  const choose = (item: Choice) => {
    if (item.prompt) {
      setPrompt(desktopLabel(locale, item.prompt));
      setActive(-1);
      input.current?.focus();
    } else if (item.skill === "translate" && !item.targetLocale) {
      setActive(-1);
      setLanguage(true);
      input.current?.focus();
    } else void run(item);
  };
  const insert = (replace: boolean) => {
    if (!acceptWriting(editor, session, reply, replace)) {
      setProblem(desktopLabel(locale, "The document changed. Copy the draft or start again from a new selection."));
      return;
    }
    close();
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reply);
      setCopied(true);
    } catch {
      setProblem(desktopLabel(locale, "Select the draft and copy it with your keyboard."));
    }
  };
  const reset = () => {
    setProblem("");
    setConfigure(false);
    setVersions([]);
    setVersion(0);
    setLanguage(false);
    setLast(null);
    setActive(-1);
    requestAnimationFrame(() => input.current?.focus());
  };

  return (
    <Popover open={open} onOpenChange={next => { if (!next) close(); }}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent aria-label={desktopLabel(locale, "Write with AI")} className="inline-writer" align="start"
        collisionPadding={12} sideOffset={7}
        onOpenAutoFocus={event => {
          event.preventDefault();
          requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          onDismiss();
          if (restoreFocus.current && !editor.isDestroyed) editor.commands.focus();
        }}
        onInteractOutside={event => {
          if (busy || reply) event.preventDefault();
          else restoreFocus.current = false;
        }}
        onKeyDown={event => {
          if (isCompositionKey(event.nativeEvent)) return;
          if (!busy && reply && (event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            insert(session.selected && !event.shiftKey);
          }
        }}
        onEscapeKeyDown={event => {
          if (keepOpenDuringComposition(event)) return;
          if (busy || language) {
            event.preventDefault();
            if (busy) stop();
            else { setLanguage(false); setActive(-1); }
          }
        }}>
        <div className="writer-input">
          <JarvisMark small motion={busy ? (reply ? "replying" : "thinking") : reply && !stopped ? "done" : "idle"} />
          {busy ? (
            <div className="writer-busy" role="status">{desktopLabel(locale, last?.label ?? "Writing")}…{currentModel&&<DecisionBadge zh={locale.startsWith("zh")} decision={currentModel}/>}</div>
          ) : reply ? (
            <div className="writer-result-label">
              <span role="status">{stopped ? desktopLabel(locale, "Writing stopped") : "Jarvis"}</span>
              {currentModel&&<DecisionBadge zh={locale.startsWith("zh")} decision={currentModel}/>}
              {versions.length > 1 && (
                <span className="writer-versions">
                  <button type="button" className="shell-icon focus-ring" aria-label={desktopLabel(locale, "Previous draft")}
                    disabled={!version} onClick={() => { setVersion(version - 1); setCopied(false); setProblem(""); }}>
                    <ChevronLeft />
                  </button>
                  <span aria-live="polite">{version + 1} / {versions.length}</span>
                  <button type="button" className="shell-icon focus-ring" aria-label={desktopLabel(locale, "Next draft")}
                    disabled={version === versions.length - 1}
                    onClick={() => { setVersion(version + 1); setCopied(false); setProblem(""); }}>
                    <ChevronRight />
                  </button>
                </span>
              )}
            </div>
          ) : (
            <textarea ref={input} rows={1} value={prompt} maxLength={4000} aria-label={desktopLabel(locale, "AI writing prompt")}
              placeholder={sendToAgent?(zh?"让 AI 搜索、修改或解释…":"Ask AI to search, edit or explain…"):desktopLabel(locale, session.selected ? "Ask AI to edit this selection…" : "Ask AI to write anything…")}
              onChange={event => {
                setPrompt(event.target.value);
                setLanguage(false);
                setActive(-1);
                setProblem("");
                setConfigure(false);
              }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (hasChoices && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                  event.preventDefault();
                  setActive(previous => event.key === "ArrowDown" ? (previous + 1) % choices.length
                    : previous <= 0 ? choices.length - 1 : previous - 1);
                }
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  if (hasChoices && choices[active]) choose(choices[active]);
                  else void run(null);
                }
              }} />
          )}
          {busy ? <button ref={stopButton} className="writer-send focus-ring" type="button" aria-label={desktopLabel(locale, "Stop writing")} title={desktopLabel(locale, "Stop writing (Esc)")} onClick={stop}><Square /></button>
            : reply ? <button type="button" className="shell-icon focus-ring" aria-label={desktopLabel(locale, "Copy draft")} onClick={copy}>{copied ? <Check /> : <Copy />}</button>
            : <><button hidden={!available||!submit} type="button" className="writer-agent-mode focus-ring" aria-pressed={sendToAgent}
              title={sendToAgent?(zh?"可搜索和修改工作区。切换为草稿预览":"Search and edit the workspace. Switch to draft preview"):(zh?"预览后自行插入。切换为智能体":"Preview before inserting. Switch to Agent")}
              onClick={()=>{setAgentMode(v=>!v);input.current?.focus()}}>
              {sendToAgent?(zh?"智能体":"Agent"):(zh?"草稿":"Draft")}
            </button><button className="writer-send focus-ring" type="button" aria-label={sendToAgent?(zh?"发送给智能体":"Send to Agent"):desktopLabel(locale, "Generate draft")} disabled={!prompt.trim()} onClick={() => run(null)}><ArrowUp /></button></>}
          <button type="button" aria-label={desktopLabel(locale, "Dismiss AI")} className="shell-icon focus-ring" onClick={close}><X /></button>
        </div>
        {reply && (
          <div ref={resultBox} className="writer-result scrollbar-thin" key={busy ? "preview" : version}
            aria-busy={busy} onScroll={event => {
              const box = event.currentTarget;
              follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 28;
            }}>
            {busy ? <span className="writer-preview">{reply}</span> :
              <Markdown text={reply} slug={slug} locale={locale} compact />}
          </div>
        )}
        {problem && <div role="alert" className="writer-problem">
          <span>{configure ? desktopLabel(locale, "Connect a model to use AI writing.") : problem}</span>
          {configure ? <Link className="focus-ring" href={"/w/" + slug + "/settings?section=ai"}
            onClick={() => { restoreFocus.current = false; close(); }}><Settings2 /> {desktopLabel(locale, "AI settings")}</Link>
          : reply ? null : <>
              <button type="button" className="focus-ring" onClick={reset}>{desktopLabel(locale, "Back")}</button>
              <button type="button" className="focus-ring" onClick={() => run(last)}>{desktopLabel(locale, "Try again")}</button>
            </>}
        </div>}
        {reply && !busy && <div ref={actions} className="writer-actions">
          {session.selected && <button type="button" className="focus-ring" onClick={() => insert(true)}><Check /> {desktopLabel(locale, "Replace selection")}</button>}
          <button type="button" className="focus-ring" onClick={() => insert(false)}>
            {session.selected ? <ArrowDownToLine /> : <Check />}{desktopLabel(locale, session.selected ? "Insert below" : "Insert")}
          </button>
          <button type="button" className="focus-ring" onClick={() => run(last)}><RefreshCw /> {desktopLabel(locale, "Try again")}</button>
          <button type="button" className="focus-ring" onClick={reset}>{desktopLabel(locale, "Edit prompt")}</button>
          <button type="button" className="focus-ring" onClick={close}>{desktopLabel(locale, "Discard")}</button>
        </div>}
        {hasChoices && <div className="writer-options scrollbar-thin">
          {language ? <button type="button" className="focus-ring" onClick={() => { setLanguage(false); setActive(-1); }}>
            <ChevronLeft /> {desktopLabel(locale, "Translate to")}
          </button> : <div className="writer-caption">
            {desktopLabel(locale, session.selected ? "Edit selection" : session.context ? "Use this page" : "Draft with AI")}
          </div>}
          {choices.map((item, index) => <button key={item.label} type="button"
            ref={active === index ? selected : null} className="focus-ring" data-active={active === index || undefined}
            onMouseMove={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => choose(item)}>
            <item.icon /> {desktopLabel(locale, item.label)}
            {item.skill === "translate" && !item.targetLocale ? <ChevronRight className="ms-auto" /> :
              active === index ? <CornerDownLeft className="ms-auto" /> : null}
          </button>)}
        </div>}
      </PopoverContent>
    </Popover>
  );
}

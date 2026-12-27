"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type ReactElement,
} from "react";
import {
  Archive,
  ArrowLeft,
  ChevronDown,
  Loader2,
  Pin,
  Search,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { t } from "@/lib/i18n";
import { chatDate } from "@/lib/chat-dates";
import { renameChatThreadAction } from "@/server/actions/chat";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  rateChatAnswerAction,
  searchChatHistoryAction,
} from "@/server/actions/chat-history";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Button } from "./ui/button";

import { ChatThreadRow, pinLabel, useChatPin, type ChatLink } from "./chat-thread-row";
export { pinLabel, useChatPin, type ChatLink };
type Matches = {
  key: string;
  items: ChatLink[];
  next: number | null;
  error?: string;
};

export function ChatPin({
  workspaceId,
  thread,
  locale,
}: {
  workspaceId: string;
  thread: ChatLink;
  locale: string;
}) {
  const pin = useChatPin(workspaceId, locale);
  const label = pinLabel(locale, !!thread.pinnedAt);
  return (
    <button
      type="button"
      aria-pressed={!!thread.pinnedAt}
      title={label}
      aria-label={label}
      disabled={pin.pending}
      className="shell-icon focus-ring"
      onClick={() => pin.toggle(thread)}
    >
      {thread.pinnedAt ? <Pin fill="currentColor" /> : <Pin />}
    </button>
  );
}

/** Immediately show the workspace's recent titles, then page through only
 * titles and private markers. Message contents are searched on the server. */
export function ChatHistoryPicker({
  workspaceId, slug = "", threads, locale, active, draftName, onSelect,
  trigger, disabled, editing, onEditingChange, onRenamed,
}: {
  workspaceId: string;
  slug?: string;
  threads: ChatLink[];
  locale: string;
  active?: ChatLink | null;
  draftName?:string;
  onSelect: (id: string) => void;
  trigger?: ReactElement;
  disabled?: boolean;
  editing?: boolean;
  onEditingChange?: (open:boolean)=>void;
  onRenamed?: () => void;
}) {
  const zh = locale.startsWith("zh");
  const l=(label:string)=>desktopLabel(locale,label);
  const [open, setOpen] = useState(false);
  const [archive, setArchive] = useState(false);
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Matches>();
  const [offset, setOffset] = useState(0);
  const [hover, setHover] = useState(-1);
  const [now, setNow] = useState(()=>new Date());
  const [loading, setLoading] = useState(false);
  const listId = useId();
  const box = useRef<HTMLInputElement>(null);
  const picked = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  const term = query.trim();
  const label = t(locale, "chatHistory");
  const placeholder = zh ? "搜索对话…" : "Type to search";
  const name = active ? active.title || l("New AI chat") : draftName || l("New AI chat");
  const hasTitle=!!active && !!onEditingChange && !trigger;
  const scope = archive ? "archived" : "recent";
  const key = JSON.stringify([workspaceId, scope, term]);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      const res = await safeAction(
        () => searchChatHistoryAction(workspaceId, term, offset,scope),
        { locale, retries: 0 },
      );
      if (!current) return;
      setLoading(false);
      if (!res.ok || "error" in res.value) {
        const error = !res.ok ? res.error : "error" in res.value ? res.value.error : "";
        setMatches(prev=>({key, items:prev?.key===key?prev.items:[],next:null,error}));
        return;
      }
      const page=res.value;
      setMatches(prev=>({
        key, items:[...(offset && prev?.key===key ? prev.items : []), ...page.items],
        next:page.next,
      }));
    },term && !offset ? 150 : 0);
    return ()=>{current=false;window.clearTimeout(timer)};
  },[workspaceId, locale, key, term, offset, open, scope, threads]);
  const results=matches?.key===key?matches:undefined;
  const rows = useMemo(() => {
    // Keep pins from outside the first window without adding archived rows.
    const seed = term || archive ? [] : threads.filter((row,i)=>
      !row.archivedAt&&!row.archived && (row.pinnedAt || (!results && i<40)));
    const merged=new Map([...seed,...(results?.items??[])].map(row=>[row.id,row]));
    return [...merged.values()].sort((a,b)=>
      +(!!b.pinnedAt)-+(!!a.pinnedAt) ||
      +(new Date(b.updatedAt??0)) - +(new Date(a.updatedAt??0))
    ).map(row=>{
      const {group,time}=chatDate(row.updatedAt,now,locale);
      return {row,time,heading:!archive&&row.pinnedAt?"Pinned":term?"Search results":group};
    });
  }, [archive, term, results, threads, now, locale]);
  const index = Math.min(hover, rows.length - 1);
  function reset(text=""){
    setQuery(text);
    setOffset(0);
    setHover(-1);
    setMatches(undefined);
    list.current?.parentElement?.scrollTo(0,0);
  }
  function changeQuery(text:string) {
    if(text.trim()!==term)reset(text);else setQuery(text);
  }
  function toggle(value:boolean){
    if(value){
      picked.current=false;
      setNow(new Date());
      setArchive(false);
      setSearch(false);
      reset();
    }
    setOpen(value);
  }
  function select(id:string){
    if(disabled)return;
    picked.current=true;
    setOpen(false);
    onSelect(id);
  }
  function focusSearch(start=""){
    setSearch(true);
    changeQuery(start);
    requestAnimationFrame(()=>box.current?.focus({preventScroll:true}));
  }
  function stopSearch(){
    reset();
    setSearch(false);
    requestAnimationFrame(()=>list.current?.focus({preventScroll:true}));
  }
  function handleKey(e: React.KeyboardEvent){
    if(e.nativeEvent.isComposing || e.target!==box.current && e.target!==list.current)return;
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="f"){
      e.preventDefault();focusSearch(query);return;
    }
    if(e.metaKey||e.ctrlKey||e.altKey)return;
    if(!search && e.key.length===1 && e.key!==" "){
      e.preventDefault();focusSearch(e.key);return;
    }
    if(!rows.length)return;
    if(e.key==="Enter"){
      e.preventDefault();
      select(rows[Math.max(0,index)].row.id);
    }else if(e.key==="ArrowDown"||e.key==="ArrowUp"){
      e.preventDefault();
      const dir=e.key==="ArrowDown"?1:-1;
      const next=index<0?(dir>0?0:rows.length-1):(index+dir+rows.length)%rows.length;
      setHover(next);
      document.getElementById(listId+"-"+next)?.scrollIntoView({block:"nearest"});
    }else if(e.shiftKey&&e.key==="F10"&&index>=0){
      e.preventDefault();
      document.getElementById(listId+"-"+index)?.parentElement?.querySelector<HTMLButtonElement>(".side-row-option")?.click();
    }
  }

  return <>
    {active&&hasTitle&&<ChatTitle key={active.id} active={active} locale={locale}
      editing={!!editing} disabled={disabled} onChange={onEditingChange!} onRenamed={onRenamed}/>}
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        {trigger || (
          <button type="button" className={hasTitle?"assistant-history-trigger focus-ring":"assistant-name focus-ring"}
            aria-label={label} title={label}>
            {!hasTitle&&<span className="truncate">{name}</span>}
            <ChevronDown className="size-3.5 shrink-0 text-muted" aria-hidden />
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent
        className="agent-history" aria-label={label}
        align={trigger ? "end" : "start"}
        alignOffset={trigger ? 0 : -13}
        sideOffset={2} collisionPadding={14}
        onOpenAutoFocus={e=>{e.preventDefault();list.current?.focus({preventScroll:true})}}
        onCloseAutoFocus={e=>{if(picked.current)e.preventDefault()}}
        onKeyDown={handleKey}
        onEscapeKeyDown={e=>{
          if(search){e.preventDefault();stopSearch()}
          else if(archive){e.preventDefault();reset();setArchive(false)}
        }}>
        {search?<div className="agent-history-search">
          <Search/>
          <input ref={box} type="text" value={query} placeholder={placeholder}
            aria-label={placeholder} maxLength={240} role="combobox" aria-autocomplete="list"
            autoComplete="off" aria-expanded aria-controls={listId}
            aria-activedescendant={index>=0?listId+"-"+index:undefined}
            onChange={e=>changeQuery(e.target.value)}/>
          {loading?<Loader2 className="animate-spin"/>:query&&<button type="button" aria-label={l("Clear search")}
            onClick={()=>{reset();box.current?.focus()}}><X/></button>}
        </div>:<button type="button" className="agent-history-find focus-ring" aria-label={l("Search chats")}
          onClick={()=>focusSearch()}><Search/></button>}
        <div className="agent-history-results scrollbar-thin" data-search={search||undefined}>
          <div ref={list} role="listbox" aria-label={label} id={listId} aria-busy={loading}
            tabIndex={search?-1:0} aria-activedescendant={index>=0?listId+"-"+index:undefined}>
            {rows.map(({row,time,heading},i)=><div key={row.id} role="presentation">
              {(!i?!search:heading!==rows[i-1].heading)&&
                <div className="agent-history-heading">{l(heading)}</div>}
              <ChatThreadRow thread={row} active={row.id===active?.id} locale={locale} slug={slug} workspaceId={workspaceId}
                picker={{id:listId+"-"+i,stamp:time,selected:index===i,disabled,
                  point:()=>{if(index!==i)setHover(i)},select:()=>select(row.id),close:()=>setOpen(false)}}/>
            </div>)}
          </div>
          {results?.error&&<p role="alert">{results.error}</p>}
          {!rows.length&&!results?.error&&<p role="status">
            {loading?t(locale,"searching"):term?(zh?"找不到对话":"No chats found"):
              archive?l("No archived chats"):t(locale,"chatEmptyThreads")}
          </p>}
          {results?.next!=null&&<button type="button" className="agent-history-more focus-ring" disabled={loading}
            onClick={()=>setOffset(results.next!)}>{l("Show more")}</button>}
        </div>
        <button type="button" className="agent-history-archive focus-ring" onClick={()=>{
          setArchive(!archive);stopSearch();
        }}>
          {archive?<ArrowLeft/>:<Archive/>}{l(archive?"Recent chats":"Archived chats")}
        </button>
      </PopoverContent>
    </Popover>
  </>;
}

function ChatTitle({active, locale, editing, disabled, onChange, onRenamed}:{
  active:ChatLink;locale:string;editing:boolean;disabled?:boolean;
  onChange:(open:boolean)=>void;onRenamed?:()=>void;
}){
  const box=useRef<HTMLInputElement>(null);
  const [pending,run]=useTransition();
  const cancel=useRef(false);
  const label=t(locale,"rename");
  function toggle(open:boolean){
    if(open)cancel.current=false;
    const value=box.current?.value.trim();
    onChange(open);
    if(open||cancel.current||pending||!value||value===active.title)return;
    run(async()=>{
      const outcome=await safeAction(()=>renameChatThreadAction(active.id,value),{locale,retries:0});
      if(!outcome.ok)toast.error(outcome.error);
      else if("error" in outcome.value)toast.error(outcome.value.error);
      else onRenamed?.();
    });
  }
  return <Popover open={editing} onOpenChange={toggle}>
    <PopoverTrigger asChild>
      <button type="button" className="assistant-title focus-ring" disabled={pending||disabled}
        title={label}><span className="truncate">{active.title||desktopLabel(locale,"New AI chat")}</span></button>
    </PopoverTrigger>
    <PopoverContent className="assistant-rename" aria-label={label} sideOffset={2} alignOffset={-7}
      onOpenAutoFocus={e=>{e.preventDefault();cancel.current=false;box.current?.focus();box.current?.select()}}
      onEscapeKeyDown={()=>{cancel.current=true}}>
      <input ref={box} aria-label={label} maxLength={120} defaultValue={active.title}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return;
          if(e.key==="Enter"){e.preventDefault();toggle(false)}
        }}/>
    </PopoverContent>
  </Popover>
}

export function AnswerFeedback({
  workspaceId,
  id,
  helpful,
  locale,
  onSaved,
}: {
  workspaceId: string;
  id: string;
  helpful?: boolean | null;
  onSaved?:(value:boolean|null)=>void;
  locale: string;
}) {
  const zh = locale.startsWith("zh");
  const [rating, setRating] = useState(helpful ?? null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [pending, run] = useTransition();
  const save = (value: boolean | null, comment?: string) => {
    if (pending) return;
    const previous = rating;
    setRating(value);
    run(async () => {
      const res = await safeAction(
        () => rateChatAnswerAction(workspaceId, id, value, comment),
        { locale, retries: 0 },
      );
      if (!res.ok || "error" in res.value) {
        setRating(previous);
        toast.error(
          !res.ok ? res.error : "error" in res.value ? res.value.error : "",
        );
        return;
      }
      onSaved?.(value);
      if (comment) {
        setOpen(false);
        setNote("");
        toast.success(zh ? "已保存反馈" : "Feedback saved");
      }
    });
  };
  const up = zh ? "有帮助" : "Good response";
  const down = zh ? "没有帮助" : "Bad response";
  return (
    <span className="agent-rating">
      <button
        type="button"
        className="focus-ring"
        disabled={pending}
        title={up}
        aria-label={up}
        aria-pressed={rating === true}
        onClick={() => {
          setOpen(false);
          save(rating === true ? null : true);
        }}
      >
        <ThumbsUp />
      </button>
      <Popover
        open={open}
        onOpenChange={(value) => {
          if (!value) {
            setOpen(false);
            return;
          }
          if (rating === false) {
            save(null);
            return;
          }
          setOpen(true);
          setNote("");
          save(false);
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            className="focus-ring"
            disabled={pending}
            title={down}
            aria-label={down}
            aria-pressed={rating === false}
          >
            <ThumbsDown />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="agent-rating-note"
          aria-label={down}
        >
          <label>
            <b>{zh ? "这条回复有什么问题？" : "What could be better?"}</b>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={1000}
              placeholder={
                zh ? "补充说明（可选）" : "Share more details (optional)"
              }
            />
          </label>
          <div className="flex items-center justify-between gap-2">
            <span className="text-2xs text-muted">
              {zh ? "仅保存在此工作区" : "Saved only in this workspace"}
            </span>
            <Button
              size="sm"
              disabled={pending || !note.trim()}
              onClick={() => save(false, note.trim())}
            >
              {zh ? "保存" : "Save"}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </span>
  );
}

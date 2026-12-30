"use client";

import { shortcutText, useIsMac } from "@/lib/use-is-mac";
import { emojiTones, withEmojiTone, type EmojiTone } from "@/lib/emoji-tone";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { desktopLabel } from "@/lib/desktop-locale";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Apple, Car, Cat, Check, CircleDot, Clock3, Flag, Hand, Lamp, Search, Shuffle, Smile, Trophy } from "lucide-react";
import { choices, recentEmoji, type Entry } from "@/lib/emoji-catalogue";
import { useEmojiFrecency } from "@/components/ui/emoji-picker";
import { PageSymbol } from "@/components/page-symbol";
import { listEmojiAction } from "@/server/actions/workspace-emoji";
import { Grid2X2 } from "lucide-react";
import { isImageIcon } from "@/lib/page-icon";
import { coverCss, GRADIENTS, validateCover } from "@/lib/page-cover";
import { COVER_ART, decodeSymbol, encodeSymbol, SYMBOLS, SYMBOL_TONES, symbolLabel, type SymbolTone } from "@/lib/page-visuals";
import { isImage, uploadFile } from "@/lib/upload-client";
import { t } from "@/lib/i18n";

const CATEGORY_ICONS = [Smile, Hand, Cat, Apple, Car, Trophy, Lamp, CircleDot, Flag];
const COLUMNS = 12;
const ROW = 32;

export function DecorationGrid({ callout,mode, workspaceId, value, select, inline, reactionUser, locale = "en" }: {
  locale?: string;
  inline?: boolean;
  reactionUser?: string;
  callout?: boolean;
  mode: "emoji" | "icons";
  workspaceId: string;
  value: string | null;
  select: (value: string) => void;
}) {
  const symbols = mode === "icons";
  const zh = locale.startsWith("zh");
  const [skin, setSkin] = useState<EmojiTone>("");
  const [tonesOpen, showTones] = useState(false);
  const toneKey = "latent:emoji-tone:" + workspaceId;
  useEffect(() => {
    try {
      const saved = localStorage.getItem(toneKey);
      setSkin(emojiTones.find(value => value === saved) ?? "");
    } catch { /* The choice still works without storage. */ }
  }, [toneKey]);
  const toneNames = zh ? ["默认","浅肤色","中浅肤色","中等肤色","中深肤色","深肤色"] :
    ["Default","Light","Medium light","Medium","Medium dark","Dark"];
  const [tone, setTone] = useState<SymbolTone>(() => decodeSymbol(value ?? "")?.tone ?? "default");
  const { recent, record } = useEmojiFrecency({ storageKey: reactionUser ? "latent:emoji-frecency:reactions" : (inline ? "latent:inline-emoji:" : "latent:page-icons:") + workspaceId,
    userId: reactionUser, limit: COLUMNS });
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState(-1);
  const [active, setActive] = useState(-1);
  const [offset, setOffset] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const id = useId();
  const term = query.toLowerCase().trim().replace(/^:|:$/g, "");
  const [library, setLibrary] = useState<{ workspaceId: string; entries: Entry[] }>();
  const custom = library?.workspaceId === workspaceId ? library.entries : undefined;
  useEffect(() => {
    if (symbols || reactionUser || inline || !workspaceId) return;
    let current = true;
    const timer = setTimeout(() => {
      void listEmojiAction(workspaceId).then(({items}) => {
        if (current) setLibrary({workspaceId, entries:items.map(item => ({
          value:item.src, label:item.name, terms:item.name,
        }))});
      }, () => {});
    }, 0);
    return () => { current = false; clearTimeout(timer) };
  }, [symbols, reactionUser, inline, workspaceId]);
  const catalog = useMemo(() => {
    if (symbols) return SYMBOLS.map(name => ({
      label: symbolLabel(name), terms: (symbolLabel(name) + " " + name).toLowerCase(),
      value: encodeSymbol(name, tone),
    }));
    if (category === -3 && !term) return custom ?? [];
    if (category >= 0 && !term) return choices[category].items;
    if (category === -2 && !term) return recent.flatMap(value => recentEmoji(value) ?? []);
    const standard = choices.flatMap(group => group.items);
    return term && custom?.length ? [...custom, ...standard] : standard;
  }, [symbols, tone, category, recent, term, custom]);
  const visible = useMemo(() => {
    if (!term) return catalog;
    const words = term.split(/[ _-]+/u);
    return catalog.filter(item => words.every(word => item.terms.includes(word)))
      .sort((a, b) => Number(b.label.startsWith(term)) - Number(a.label.startsWith(term)));
  }, [catalog, term]);

  const choose = (item?: Entry) => {
    if (!item) return;
    const value = withEmojiTone(item.value, skin, item.supportsTone);
    if (!symbols && !value.startsWith("/")) record(value);
    select(value);
  };
  const reset = () => {
    if (grid.current) grid.current.scrollTop = 0;
    setOffset(0); setActive(-1);
    input.current?.focus({ preventScroll: true });
  };
  const quick=callout&&!term&&!symbols&&category===-1;
  const quickHeight=quick?3*ROW+28:0;
  const activate = (index: number) => {
    if (!visible.length || !grid.current) return;
    const next = Math.max(0, Math.min(index, visible.length - 1));
    const top = quickHeight+Math.floor(next / COLUMNS) * ROW;
    if (grid.current.scrollTop > top) grid.current.scrollTop = top;
    if (top + ROW > grid.current.scrollTop + grid.current.clientHeight) {
      grid.current.scrollTop = top + ROW - grid.current.clientHeight;
    }
    setOffset(grid.current.scrollTop);
    setActive(next);
  };
  // Keep a small overscan around the visible rows. Rendering all Unicode
  // buttons each time the popup opens would block its first animation frames.
  const first = Math.max(0, Math.floor((offset-quickHeight) / ROW) - 2) * COLUMNS;
  const slice = visible.slice(first, first + COLUMNS * 13).map((item:Entry) =>
    skin && item.supportsTone ? {...item,value:withEmojiTone(item.value,skin,true)} : item);
  const showRecent = !symbols && category === -1 && !term && recent.length > 0;
  const categoryName = symbols ? "Icons" : category === -3 ? "Custom emoji" : category === -2 ? "Recently used" : choices[category]?.title ?? "All emoji";
  return <div className="decoration-library">
    <div className="decoration-filter">
      <label>
        <Search aria-hidden className="size-4 shrink-0 text-muted" />
        <input autoFocus ref={input} value={query} placeholder={desktopLabel(locale, "Filter…")} aria-label={desktopLabel(locale, symbols ? "Filter icons" : "Filter emoji")}
          role="combobox" aria-expanded aria-controls={id}
          aria-activedescendant={active >= first && active < first + slice.length ? id + "-" + active : undefined}
          onChange={event => { setQuery(event.target.value); reset(); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
            const { key } = event;
            if (key === "ArrowDown") activate(active < 0 ? 0 : active + COLUMNS);
            else if (key === "ArrowUp") activate(active < 0 ? visible.length - 1 : active - COLUMNS);
            else if (key === "ArrowRight" && (!query || active >= 0)) activate(active + 1);
            else if (key === "ArrowLeft" && (!query || active >= 0)) activate(active - 1);
            else if (key === "Enter") choose(visible[Math.max(0, active)]);
            else return;
            event.preventDefault();
          }} />
      </label>
      <button type="button" title={desktopLabel(locale, "Random")} aria-label={desktopLabel(locale, "Random")} disabled={!visible.length}
        onClick={() => choose(visible[Math.floor(Math.random() * visible.length)])}>
        <Shuffle className="size-4" />
      </button>
      {!symbols && <Popover open={tonesOpen} onOpenChange={showTones}>
        <PopoverTrigger asChild><button type="button" className="decoration-hand" aria-label={zh ? "肤色" : "Skin tone"}>👋{skin}</button></PopoverTrigger>
        <PopoverContent className="decoration-skin" align="end" onCloseAutoFocus={e=>{ e.preventDefault(); input.current?.focus(); }}>
          {emojiTones.map((value,index) => (
            <button type="button" key={value} className="focus-ring" aria-pressed={skin===value}
              title={toneNames[index]} aria-label={toneNames[index]} onClick={()=>{
                setSkin(value); showTones(false);
                try { localStorage.setItem(toneKey,value); } catch { /* Preference is optional. */ }
              }}>👋{value}</button>
          ))}
        </PopoverContent>
      </Popover>}
    </div>
    {symbols ? <div className="decoration-tones" role="group" aria-label={desktopLabel(locale, "Icon color")}>
      {(Object.keys(SYMBOL_TONES) as SymbolTone[]).map(key => (
        <button key={key} type="button" aria-label={key} title={key} aria-pressed={tone === key} onClick={() => {
          setTone(key); input.current?.focus();
        }}><span style={{ backgroundColor: SYMBOL_TONES[key] }}>{tone === key && <Check className="size-3" />}</span></button>))}
    </div> : <div className="decoration-categories" role="group" aria-label={desktopLabel(locale, "Emoji categories")}>
      {recent.length > 0 && <button type="button" title={desktopLabel(locale, "Recently used")} aria-label={desktopLabel(locale, "Recently used")} aria-pressed={category === -2}
        onClick={() => { setCategory(current => current === -2 ? -1 : -2); setQuery(""); reset(); }}><Clock3 /></button>}
      {choices.map((group, index) => {
        const Icon = CATEGORY_ICONS[index] ?? Smile;
        return <button type="button" key={group.title} title={desktopLabel(locale, group.title)} aria-label={desktopLabel(locale, group.title)} aria-pressed={category === index}
          onClick={() => { setCategory(current => current === index ? -1 : index); setQuery(""); reset(); }}><Icon /></button>;
      })}
      {!!custom?.length && <button type="button" title={desktopLabel(locale,"Custom emoji")}
        aria-label={desktopLabel(locale,"Custom emoji")} aria-pressed={category === -3}
        onClick={() => { setCategory(current => current === -3 ? -1 : -3); setQuery(""); reset(); }}><Grid2X2 /></button>}
    </div>}
    {showRecent && <>
      <h3>{desktopLabel(locale, "Recently used")}</h3>
      <div className="decoration-recent">
        {recent.map(item => <button type="button" key={item} aria-label={desktopLabel(locale, "Recent") + " " + item} onClick={() => choose(recentEmoji(item))}>{item}</button>)}
      </div>
    </>}
    <h3>{quick?(zh?"提示框":"Callout"):desktopLabel(locale, term ? "Search results" : categoryName)}</h3>
    <div id={id} ref={grid} role="listbox" aria-label={desktopLabel(locale, categoryName)} className="decoration-list scrollbar-thin"
      onScroll={event => setOffset(event.currentTarget.scrollTop)}>
      {quick&&<>
        <div className="decoration-cells">
          {"💡 👉 ☝️ 👌 🔑 🚧 ⚠️ 🔥 📌 ✂️ ❓ 🚫 ⛔ ⏰ ☎️ 🚨 ♻️ ✅ 🔒 📎 📖 🗣️ ➡️ 📢 🛠️ ⚙️".split(" ").map(glyph=>{
            const entry:Entry=recentEmoji(glyph)??{value:glyph,terms:glyph,label:glyph};
            return <button type="button" key={glyph} title={entry.label} aria-label={entry.label}
              onClick={()=>choose(entry)}>{withEmojiTone(glyph,skin,entry.supportsTone)}</button>;
          })}
        </div>
        <h3 className="decoration-people">{zh?"人物":"People"}</h3>
      </>}
      {visible.length ? <div style={{ height: Math.ceil(visible.length / COLUMNS) * ROW, paddingTop: first / COLUMNS * ROW }}>
        <div className="decoration-cells">
          {slice.map((item, i) =>
            <button key={item.value} id={id + "-" + (first + i)} type="button" tabIndex={-1} role="option"
              aria-setsize={visible.length} aria-posinset={first + i + 1} aria-selected={value === item.value}
              title={item.label} aria-label={reactionUser ? (locale.startsWith("zh") ? "回应 " : "React with ") + item.value : inline ? desktopLabel(locale, "Insert") + " " + item.value : desktopLabel(locale, "Set icon") + " " + (symbols || item.value.startsWith("/") ? item.label : item.value)}
              data-active={first + i === active || undefined} onMouseDown={e => e.preventDefault()} onMouseMove={() => setActive(-1)}
              onClick={() => choose(item)}>{symbols ? <PageSymbol value={item.value} /> :
                item.value.startsWith("/") ? <span className="workspace-emoji-image" style={{backgroundImage:"url("+item.value+")"}}/> : item.value}</button>)}
        </div>
      </div> : <p className="py-8 text-center text-sm text-muted">{desktopLabel(locale, "No results")}</p>}
    </div>
  </div>;
}

const galleries = [
  { name: "Color & Gradient", entries: Object.entries(GRADIENTS).slice(0, 11) },
  { name: "Illustrations", entries: COVER_ART.map(item => [item.name, coverCss({ type: "image", url: item.url })]) },
  { name: "Gradients", entries: Object.entries(GRADIENTS).slice(11) },
];

function Gallery({ value, select, locale }: { locale: string; value: string | null; select: (value: string) => void }) {
  return <div className="decoration-gallery scrollbar-thin">
    {galleries.map(section => <div key={section.name}>
      <h3>{desktopLabel(locale, section.name)}</h3>
      <div className="grid grid-cols-4 gap-2">
        {section.entries.map(([name, css]) =>
          <button key={name} type="button" aria-label={desktopLabel(locale, "Set cover") + " " + name} title={name}
            aria-pressed={value === css} style={{ backgroundImage: css }} onClick={() => select(css)} />)}
      </div>
    </div>)}
  </div>;
}

function CustomPicture({ workspaceId, icon, locale, tab, select, localOnly }: {
  localOnly?: boolean;
  workspaceId: string;
  icon: boolean;
  locale: string;
  tab: string;
  select: (value: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [drop, setDrop] = useState(false);
  const [error, setError] = useState("");
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const apply = (src: string) => {
    const url = src.trim();
    if (!isImageIcon(url) || !validateCover({ type: "image", url }).valid ||
      (url.startsWith("/") && !url.startsWith("/api/files/" + workspaceId + "/"))) {
      setError(t(locale, "coverInvalidUrl"));
      return;
    }
    select(icon ? url : coverCss({ type: "image", url }));
  };
  const upload = async (file?: File) => {
    if (!file || busy) return;
    setDrop(false);
    if (!isImage(file)) return setError(t(locale, "coverInvalidUrl"));
    setBusy(true); setError("");
    try {
      const asset = await uploadFile(file, workspaceId);
      if (alive.current) apply(asset.url);
    } catch {
      if (alive.current) setError(t(locale, "coverUploadFailed"));
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  const appleKeys = useIsMac();
  const zh=locale.startsWith("zh");
  const paste = useRef(upload);
  useEffect(() => { paste.current = upload; });
  useEffect(() => {
    const receive=(event: ClipboardEvent)=>{
      const file = event.clipboardData?.files[0];
      if(!file || !isImage(file))return;
      event.preventDefault();
      event.stopPropagation();
      void paste.current(file);
    };
    window.addEventListener("paste",receive,true);
    return ()=>window.removeEventListener("paste",receive,true);
  }, []);
  return <div className="decoration-custom">
    {tab !== "Link" && <div className="decoration-upload" data-drop={drop || undefined}
      onDragOver={event => { event.preventDefault(); setDrop(true); }}
      onDragLeave={() => setDrop(false)}
      onDrop={event => { event.preventDefault(); event.stopPropagation(); void upload(event.dataTransfer.files[0]); }}>
      <input type="file" className="hidden" tabIndex={-1} accept="image/*" ref={input} onChange={event => {
        void upload(event.target.files?.[0]); event.target.value = "";
      }} />
      <button type="button" className="decoration-primary" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? t(locale, "uploading") : icon ? desktopLabel(locale, "Upload an image") : (zh ? "上传文件" : "Upload file")}
      </button>
      <p>{shortcutText(zh ? "或按 ⌘+V 粘贴图片" : "or ⌘+V to paste an image",appleKeys)}</p>
      {!icon && <p>{zh ? "宽度超过 1500 像素的图片效果更好" : "Images wider than 1500 pixels work best."}</p>}
    </div>}
    {!localOnly && (icon || tab !== "Upload") && <form onSubmit={event => { event.preventDefault(); apply(draft); }}>
      <input autoFocus={tab === "Link"} aria-label={desktopLabel(locale, "Paste an image URL")} type="text" inputMode="url" value={draft} className="share-field"
        onChange={event => { setError(""); setDraft(event.target.value); }} placeholder={zh ? "粘贴图片链接…" : "Paste an image link…"} />
      <button type="submit" disabled={busy || !draft.trim()} className="decoration-primary">
        {icon ? (zh ? "保存" : "Save") : desktopLabel(locale, "Submit")}
      </button>
      {!icon && <p className="text-xs text-muted">{zh ? "支持网络图片链接" : "Works with any image on the web."}</p>}
    </form>}
    {error && <div className="mt-2 text-sm text-danger" role="alert">{error}</div>}
  </div>;
}

export function PageDecorationPicker({ callout, kind, value, onSelect, workspaceId, locale, localOnly }: {
  localOnly?: boolean;
  callout?:boolean;
  kind: "icon" | "cover";
  value: string | null;
  onSelect: (value: string | null) => void;
  workspaceId: string;
  locale: string;
}) {
  const icon = kind === "icon";
  const labels = icon ? ["Emoji", "Icons", "Upload"] : ["Gallery", "Upload", "Link"];
  const [index, setIndex] = useState(() => {
    if (!icon || !value) return 0;
    if (decodeSymbol(value)) return 1;
    return isImageIcon(value) ? 2 : 0;
  });
  const id = useId();
  const tab = labels[index];
  return <>
    <div className="share-tabs">
      <div role="tablist" aria-label={desktopLabel(locale, icon ? "Page icon" : "Page cover")} className="flex flex-1 gap-4">
        {labels.map((label, i) =>
          <button key={label} id={id + i} type="button" role="tab" aria-selected={i === index} tabIndex={i === index ? 0 : -1}
            aria-controls={id} onClick={() => setIndex(i)} onKeyDown={event => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              const next = event.key === "Home" ? 0 : event.key === "End" ? labels.length - 1 :
                (i + (event.key === "ArrowLeft" ? -1 : 1) + labels.length) % labels.length;
              event.preventDefault();
              setIndex(next); document.getElementById(id + next)?.focus();
            }}>{desktopLabel(locale, label)}</button>)}
      </div>
      {!!value && <button type="button" className="share-plain text-muted" onClick={() => onSelect(null)}>{desktopLabel(locale, "Remove")}</button>}
    </div>
    <div id={id} role="tabpanel" key={tab} aria-labelledby={id + index} className="decoration-panel">
      {tab === "Gallery" ? <Gallery locale={locale} select={onSelect} value={value} /> :
        tab === "Icons" || tab === "Emoji" ?
          <DecorationGrid callout={callout} locale={locale} mode={tab === "Icons" ? "icons" : "emoji"} select={onSelect} workspaceId={workspaceId} value={value} /> :
          <CustomPicture localOnly={localOnly} select={onSelect} workspaceId={workspaceId} locale={locale} icon={icon} tab={tab} />}
    </div>
  </>;
}

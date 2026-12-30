"use client";

import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {useCustomAgents} from "../custom-agents-context";
import {AgentAvailable} from "../agent-available";
import {AgentAvatar} from "../agent-avatar";
import {useAgentIdentity} from "../agent-profile-context";
import {useSkills} from "../skill-context";
import { defaultBlockIdFactory } from "./extensions/block-ids";
import {discussMention, editorAgents, type MentionAgent} from "./agent-mention";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import { separateInsertion } from "./edit-history";
import { dismissTrigger, triggerDismissed } from "./dismissed-trigger";
import { AlarmClock, ArrowUpRight, Clock9, ChevronLeft, Link2, Plus, Search, UserRound } from "lucide-react";
import { PageGlyph } from "@/components/page-glyph";
import { useFloatingHost } from "@/components/ui/floating-layer";
import { useWorkspacePages } from "@/components/workspace-pages";
import { dateOptions, inlineDateLabel, type DateOption } from "@/lib/inline-date";
import { Z } from "@/lib/design-tokens";
import { filterCandidates, highlightRanges, rankCandidates } from "@/lib/mention-candidates";
import { mentionTrigger, previewMentionQuery, type MentionTrigger, type NewMentionPage } from "@/lib/mention-trigger";
import { useIsMac } from "@/lib/use-is-mac";
import { nextSlashItem } from "@/lib/slash-trigger";
import { t } from "@/lib/i18n";
import { mentionSearchAction, type MentionSuggestion } from "@/server/actions/mentions";
import { useCaretListbox, useCaretMenu } from "./use-caret-menu";

type MentionItem = MentionAgent | DateOption | {
  id: string;
  label: string;
  hint?: string;
  type: "page" | "user" | "block" | "child" | "location" | "destination";
};
type MentionRange = MentionTrigger & { from: number; to: number };
type Section = { title: string; items: MentionItem[] };

const BLOCK_LABEL_LIMIT = 80;

function readTrigger(editor: Editor): MentionRange | null {
  if (editor.isDestroyed || !editor.isEditable) return null;
  const { empty, $from, from } = editor.state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code ||
      editor.isActive("code") || editor.isActive("link")) return null;
  const text = $from.parent.textBetween(Math.max(0, $from.parentOffset - 105), $from.parentOffset,
    "\n", node => node.type.name === "hardBreak" ? "\n" : "\ufffc");
  const match = mentionTrigger(text);
  if (!match) return null;
  return { ...match, from: from - match.length, to: from };
}

/**
 * Split a label into plain/matched runs using the pure `highlightRanges`
 * helper, so the row renderer can paint the query matches without slicing
 * the original title itself.
 */
function labelSegments(text: string, query: string): Array<{ text: string; match: boolean }> {
  const ranges = highlightRanges(text, query);
  if (ranges.length === 0) return [{ text, match: false }];
  const segments: Array<{ text: string; match: boolean }> = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) segments.push({ text: text.slice(cursor, range.start), match: false });
    segments.push({ text: text.slice(range.start, range.end), match: true });
    cursor = range.end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });
  return segments;
}

/** A mention row label with the matching query runs highlighted. */
function MentionLabel({ text, query }: { text: string; query: string }) {
  return (
    <span className="truncate">
      {labelSegments(text, query).map((segment, index) =>
        segment.match ? (
          <mark key={index} className="rounded-xs bg-highlight px-0.5 font-semibold text-highlight-fg">
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </span>
  );
}

/**
 * Ids the picker must not offer: every target the document already links to (a
 * `mention` atom's `id`) plus the page itself when the host supplies its id.
 * Reads the live document, so the caller passes the current editor. Purely a
 * read — the document and the candidate rows are never mutated.
 */
function excludedIds(editor: Editor, pageId?: string): Set<string> {
  const ids = new Set<string>();
  if (pageId) ids.add(pageId);
  editor.state.doc.descendants((node) => {
    if (node.type.name !== "mention") return true;
    const id: unknown = node.attrs.id;
    if (typeof id === "string" && id.length > 0) ids.add(id);
    return true;
  });
  return ids;
}

/**
 * Top-level blocks the current document can reference. `BlockIds` stamps a
 * stable `id` on every top-level block (`block-ids.ts`), so each id-labelled
 * block with visible text becomes a `block` reference candidate; its label is
 * the block's plain text, whitespace-collapsed and truncated. A read-only walk
 * — the document is never mutated.
 */
function referencedBlocks(editor: Editor): Array<{ id: string; label: string }> {
  const blocks: Array<{ id: string; label: string }> = [];
  const current = editor.state.selection.$from.index(0);
  editor.state.doc.forEach((node, _offset, index) => {
    if (index === current) return;
    const id: unknown = node.attrs?.id;
    if (typeof id !== "string" || id.trim() === "") return;
    const text = node.textContent.replace(/\s+/g, " ").trim();
    if (!text) return;
    blocks.push({
      id,
      label: text.length > BLOCK_LABEL_LIMIT ? `${text.slice(0, BLOCK_LABEL_LIMIT - 1)}…` : text,
    });
  });
  return blocks;
}

export function MentionMenu({ editor, workspaceId, pageId, locale = "en", onCreate }: {
  editor: Editor;
  workspaceId: string;
  pageId: string;
  locale?: string;
  onCreate: (input: NewMentionPage) => void;
}) {
  const pages = useWorkspacePages();
  const {profile}=useAgentIdentity();
  const {agents:custom}=useCustomAgents();
  const {skills,available}=useSkills();
  const canAsk=useContext(AgentAvailable)&&available;
  const host = useFloatingHost();
  const apple = useIsMac();
  const listId = useId() + "-mentions";
  const [range, setRange] = useState<MentionRange | null>(null);
  const currentRange = useRef<MentionRange | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [editingLocation, setEditingLocation] = useState(false);
  const [search, setSearch] = useState<string | null>(null);
  const [found, setFound] = useState<{ query: string; rows: MentionSuggestion[] } | null>(null);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const dateTrigger = useRef<number | null>(null);
  const [keyboard,setKeyboard]=useState(false);
  const activeRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    if (!currentRange.current) return;
    currentRange.current = null;
    dateTrigger.current = null;
    setPreview(null);
    setEditingLocation(false);
    setRange(null);
    setSearch(null);
    setFound(null);
    setActive(0);
  }, []);

  const locating = search !== null;
  const composing = preview !== null || editingLocation;
  const query = search ?? preview ?? range?.query ?? "";
  const kind = locating ? "page" : range?.kind;
  const { panel, placement } = useCaretMenu(editor, range, close, 330, kind === "date" ? 109 : 300, range?.marker === "@" ? "mention" : false);
  const lookingUp = range !== null && kind !== "date" && !composing;
  const loading = lookingUp && found?.query !== query;

  useEffect(() => {
    const dom = editor.view.dom;
    let marking = false;
    let frame = 0;
    const update = (event?: {transaction: Transaction}) => {
      if (editor.isDestroyed || editor.view.composing || marking) return;
      if (event && isHistoryTransaction(event.transaction)) return close();
      setPreview(null);
      if (!editor.isFocused) return;
      const next = readTrigger(editor);
      if (!next || triggerDismissed(editor.state, next.from)) return close();
      if(event?.transaction.getMeta("latent:date-mention") && next.marker==="@") dateTrigger.current=next.from;
      if(next.marker==="@" && next.from===dateTrigger.current) next.kind="date";
      else dateTrigger.current=null;
      currentRange.current = next;
      setKeyboard(true);
      setRange(next);
      setActive(0);
      setSearch(null);
    };
    const selection = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      const current = currentRange.current;
      if (current && !transaction.docChanged && !marking && !editor.view.composing &&
          (!editor.state.selection.empty || editor.state.selection.from !== current.to)) close();
    };
    const blur = ({ event }: { event: FocusEvent }) => {
      // Taking focus away from the window does not move the caret. An
      // outside pointerdown is already handled in useCaretMenu.
      if (event.relatedTarget instanceof Node && !panel.current?.contains(event.relatedTarget)) close();
    };
    const start = () => {
      marking = true;
      const current = currentRange.current;
      if (current) {
        setPreview(current.query);
        setActive(0);
      }
    };
    const marked = (event: CompositionEvent) => {
      const current = currentRange.current;
      if (marking && current) setPreview(previewMentionQuery(current.query, event.data ?? ""));
    };
    const end = () => {
      marking = false;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => update());
    };
    editor.on("update", update);
    editor.on("selectionUpdate", selection);
    editor.on("blur", blur);
    dom.addEventListener("compositionstart", start);
    dom.addEventListener("compositionupdate", marked);
    dom.addEventListener("compositionend", end);
    if (editor.isFocused) update();
    return () => {
      cancelAnimationFrame(frame);
      editor.off("update", update);
      editor.off("selectionUpdate", selection);
      editor.off("blur", blur);
      dom.removeEventListener("compositionstart", start);
      dom.removeEventListener("compositionupdate", marked);
      dom.removeEventListener("compositionend", end);
    };
  }, [editor, close, panel]);

  useEffect(() => {
    if (!lookingUp) return;
    let current = true;
    const timer = setTimeout(() => {
      mentionSearchAction(workspaceId, query).then(
        rows => { if (current) setFound({ query, rows }); },
        () => { if (current) setFound({ query, rows: [] }); },
      );
    }, query ? 105 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [lookingUp, query, workspaceId]);

  const sections = useMemo<Section[]>(() => {
    if (!range) return [];
    const sections:Section[]=[];
    if(kind==="any"||kind==="date") {
      const dates = dateOptions(query,new Date(),Intl.DateTimeFormat().resolvedOptions().timeZone,locale);
      if(dates.length)sections.push({title:locale==="en"?"Date":t(locale,"mentionDates"),items:dates});
    }
    if(kind==="date")return sections;
    const excluded = locating ? new Set<string>() : excludedIds(editor, pageId);
    const candidates = (found && (composing || (!loading && found.query === query)) ? found.rows : [])
      .map(row => ({ id: row.id, title: row.label, kind: row.type }));
    const matches = filterCandidates(rankCandidates(candidates, query), query, {
      excludeIds: excluded, kinds: kind === "user" || kind === "page" ? [kind] : undefined, limit: 12,
    });
    const results: MentionItem[] = matches.map(row => ({
      id: row.id, type: locating ? "destination" : row.kind, label: row.title,
    }));
    if (locating) {
      if (!query) results.unshift({ id: "", type: "destination", label: t(locale, "privatePages") });
      return [{ title: t(locale, "addPageIn"), items: results }];
    }
    if(canAsk && range.marker==="@" && kind==="any"){
      const zh=locale.startsWith("zh");
      const agents=editorAgents(profile.name,skills,zh,query,custom).slice(0,5);
      sections.push({title:zh?"AI 助手":"Agents",items:agents});
    }
    if (kind === "user") sections.push({ title: t(locale, "members"), items: results });
    sections.push({ title: t(locale, "mentionPage"), items: results.filter(row => row.type === "page") });
    if (kind === "any" && query) {
      const blocks = referencedBlocks(editor)
        .filter(row => !excluded.has(row.id))
        .map(row => ({ id: row.id, title: row.label, kind: "page" as const }));
      const hits = filterCandidates(rankCandidates(blocks, query), query, { limit: 5 });
      sections.push({
        title: t(locale, "linkedReferences"),
        items: hits.map(row => ({ id: row.id, label: row.title, type: "block" })),
      });
    }
    if (range.marker === "+" || (range.marker === "[[" && !loading)) {
      const create: Section = { title: t(locale, "newPage"), items: [
        { type: "child", id: "child", label: t(locale, "mentionNewChild"), hint: range.query },
        { type: "location", id: "location", label: t(locale, "addPageIn"), hint: range.query },
      ] };
      if (range.marker === "+") sections.unshift(create);
      else sections.push(create);
    }
    return sections.filter(section => section.items.length > 0);
  }, [editor, pageId, found, loading, range, query, kind, composing, locating, locale, canAsk, profile.name, skills, custom]);
  const items = useMemo(() => sections.flatMap(section => section.items), [sections]);
  const chosen = Math.min(active, Math.max(0, items.length - 1));
  const selected = items[chosen];
  const optionId = selected && !composing ? listId + "-" + chosen : undefined;
  useCaretListbox(!locating && range && placement && !editor.isDestroyed ? editor.view.dom : undefined, listId, optionId);
  const choose = useCallback((item: MentionItem) => {
    if (composing || editor.isDestroyed || editor.view.composing) return;
    const live = readTrigger(editor);
    if (!range || !live || live.from !== range.from || live.to !== range.to ||
        live.marker !== range.marker || live.query !== range.query) return close();
    if (item.type === "location") {
      setSearch("");
      setActive(0);
      return;
    }
    close();
    if (item.type === "child" || item.type === "destination") {
      const parentId = item.type === "child" ? pageId : item.id || null;
      editor.view.focus();
      onCreate({
        parentId, title: range.query || t(locale, "untitled"), from: range.from, to: range.to,
        database: parentId !== null && pages.get(parentId)?.type === "DATABASE",
      });
      return;
    }
    editor.chain().focus().command(separateInsertion).insertContentAt({ from: range.from, to: range.to }, [
      { type: "mention", attrs: {
        id: item.id, label: item.type === "date" ? inlineDateLabel(item.value,locale) : item.label, type: item.type,
        ...(item.type === "date" ? {dateValue:item.value,mentionKey:defaultBlockIdFactory()} : {}),
        ...(item.type === "agent" ? { mentionKey: defaultBlockIdFactory() } : {}),
      } },
      { type: "text", text: " " },
    ]).run();
    if(item.type==="agent"&&canAsk){
      // Let Tiptap finish focus and block-id assignment before focusing the reply.
      requestAnimationFrame(()=>discussMention(editor,pageId,range.from,item));
    }
  }, [editor, close, pageId, pages, range, locale, onCreate,canAsk,composing]);

  const back = useCallback(() => {
    setEditingLocation(false);
    setSearch(null);
    setActive(0);
    editor.view.focus();
  }, [editor]);

  useLayoutEffect(() => {
    if (!range || !placement || composing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || editor.isDestroyed ||
          editor.view.composing || event.altKey || event.metaKey || event.ctrlKey ||
          !(event.target instanceof Node) || !(locating ? input.current : editor.view.dom)?.contains(event.target)) return;
      const select = event.key === "Enter" || event.key === "Tab";
      const move = nextSlashItem(event.key, chosen, items.length);
      if (locating && (event.key === "Home" || event.key === "End")) return;
      if (move === null && event.key !== "Escape" && !select) return;
      if (select && !items.length && !loading) { close(); return; }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        if (locating) return back();
        dismissTrigger(editor.view, range.from);
        return close();
      }
      if (move !== null) { setKeyboard(true); return setActive(move); }
      // Typing fast must never create a page while an existing link is loading.
      if (loading && range.marker !== "+" && items[chosen]?.type !== "date" && items[chosen]?.type !== "agent") return;
      if (items[chosen]) choose(items[chosen]);
    };
    // Handle the innermost editor popup before a surrounding Radix dialog
    // sees Escape in its document-capture listener.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [range, placement, editor, chosen, items, choose, close, back, loading, locating, composing]);

  useLayoutEffect(() => {
    if (locating && placement && document.activeElement !== input.current) {
      input.current?.focus({ preventScroll: true });
    }
  }, [locating, placement]);
  useLayoutEffect(() => {
    const row = activeRef.current;
    const container = row?.closest<HTMLElement>('[role="listbox"]');
    if (!row || !container) return;
    if (!chosen) { container.scrollTop = 0; return; }
    const box = container.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    if (item.bottom > box.bottom - 4) container.scrollTop += item.bottom - box.bottom + 4;
    if (item.top < box.top + 4) container.scrollTop -= box.top + 4 - item.top;
  }, [chosen, items]);

  if (!range || !placement) return null;
  const title = locating ? t(locale, "addPageIn") : t(locale, "mentionHeading");
  const completion=selected?.type==="date" && selected.value.reminder===undefined &&
    selected.label.toLowerCase().startsWith(query.toLowerCase()) ? selected.label.slice(query.length)
    : (!query && kind==="any" ? (locale.startsWith("zh")?"提及助手、页面或日期…":"Mention an agent, page, or date…") : "");
  return createPortal(
    <>
    {!locating && !composing && placement.input && <span className="slash-typing" aria-hidden
      style={{...placement.input,zIndex:Z.sticky-1}}>{!placement.hideHint && completion}</span>}
    <div ref={panel} data-keyboard={keyboard||undefined} role="dialog" aria-label={title} data-above={placement.above}
      className="slash-palette mention-palette surface-raised animate-rise fixed flex flex-col overflow-hidden"
      style={{ zIndex: Z.popover, ...placement.style }}
      onMouseDown={event => { if (event.target !== input.current) event.preventDefault(); }}>
      {locating && (
        <div className="mention-location">
          <button type="button" aria-label={t(locale, "goBack")} onClick={back}><ChevronLeft /></button>
          <Search />
          <input ref={input} aria-label={t(locale, "search")} value={query}
            aria-autocomplete="list" aria-controls={listId} aria-activedescendant={optionId}
            onCompositionStart={() => setEditingLocation(true)}
            onCompositionEnd={() => setEditingLocation(false)}
            placeholder={t(locale, "search")} onChange={event => { setSearch(event.target.value); setActive(0); setKeyboard(true); }} />
        </div>
      )}
      <div id={listId} role="listbox" aria-label={title} aria-activedescendant={optionId} aria-busy={loading} className="scrollbar-thin min-h-0 overflow-y-auto">
        {sections.map(section => (
          <div key={section.title} role="group" aria-label={section.title}>
            <div data-slash-group="" className="text-muted">{section.title}</div>
            {section.items.map(item => {
              const index = items.indexOf(item);
              const page = pages.get(item.id);
              const creating = item.type === "child" || item.type === "location";
              return (
                <button type="button" role="option" id={listId + "-" + index} aria-disabled={composing || undefined}
                  key={item.type + item.id+(item.type==="date" && item.value.reminder!==undefined?"-remind":"")} aria-selected={!composing && chosen === index}
                  ref={index === chosen ? activeRef : undefined} tabIndex={-1}
                  onMouseMove={() => {if (!composing) {setKeyboard(false);setActive(index);}}} onClick={() => choose(item)}
                  className="slash-option mention-option" data-entry={item.type} title={item.type==="agent"?item.label:undefined}>
                  {item.type === "child" ? <Plus /> : item.type === "location" ? <ArrowUpRight /> :
                    item.type === "agent" ? item.icon ? <span className="agent-avatar" aria-hidden>{item.icon}</span> : <AgentAvatar accessory={profile.accessory} compact/> :
                    item.type === "user" ? <UserRound /> : item.type === "block" ? <Link2 /> :
                    item.type === "date" ? item.value.reminder===undefined?<Clock9 />:<AlarmClock /> : <PageGlyph type={page?.type} icon={page?.icon} />}
                  <MentionLabel query={creating || item.type==="date" ? "" : query} text={item.label} />
                  {item.hint && <small>{item.hint}</small>}

                </button>
              );
            })}
          </div>
        ))}
        {!items.length && <p className="mention-empty">{t(locale, loading ? "loading" : "noResults")}</p>}
      </div>
      {apple && keyboard && selected && !composing && (
        <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {[selected.label, selected.hint].filter(Boolean).join(" ")} · {chosen + 1} / {items.length}
        </span>
      )}
    </div>
    </>,
    host ?? document.body,
  );
}

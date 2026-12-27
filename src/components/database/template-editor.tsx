"use client";

import { useCallback, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { scheduleChanged as notifySchedule } from "./local-template-clock";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Database, Maximize2, Minimize2, Smile, X } from "lucide-react";
import { Title } from "@radix-ui/react-dialog";
import { toast } from "sonner";
import { Dialog, DialogContent } from "../ui/dialog";
import { EmojiPicker } from "../ui/emoji-picker";
import { PageGlyph } from "../page-glyph";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { t } from "@/lib/i18n";
import { allowsTemplateDefault, type EditableTemplate, type TemplateDefault, type TemplateDraft } from "@/lib/template-draft";
import { cadenceLabel, isTemplateRecurrence, TEMPLATE_RECURRENCES } from "@/lib/template-schedule";
import { saveTemplateDraftAction } from "@/server/actions/database";
import { scheduleTimeValue } from "./template-schedule-dialog";
import { PeekProperties } from "./database-peek";
import type { DBProperty } from "./database-types";

const Body = dynamic(() => import("../editor/page-editor").then(m => m.PageEditor), {
  ssr: false, loading: () => <div aria-busy="true" className="db-body-loading"/>,
});
const EMPTY = { type: "doc", content: [{ type: "paragraph" }] };
export type TemplateEditorOptions = {
  databasePageId: string;
  databaseName: string;
  primaryId: string | null;
  properties: DBProperty[];
  workspaceId: string;
  workspaceSlug: string;
  locale: string;
};

export function TemplateEditor({
  databasePageId, databaseName, workspaceId, workspaceSlug, locale, primaryId, properties, template, close,
}: TemplateEditorOptions & {
  template: EditableTemplate | null;
  close: () => void;
}) {
  const zh = locale.startsWith("zh");
  const router = useRouter();
  const [expanded, expand] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [name, rename] = useState(template?.name ?? "");
  const [icon, changeIcon] = useState(template?.icon ?? null);
  const [period, setPeriod] = useState(isTemplateRecurrence(template?.recurrence) ? template.recurrence : null);
  const [time, setTime] = useState(scheduleTimeValue(template?.nextRunAt));
  const [scheduleOpen, showSchedule] = useState(false);
  const scheduleChanged = useRef(false);
  const fields = properties.filter(p => p.id !== primaryId && allowsTemplateDefault(p.type));
  const [values, setValues] = useState(() => new Map(
    (template?.config?.values ?? []).filter(cell => fields.some(p => p.id === cell.propertyId))
      .map(({propertyId,value}) => [propertyId, value]),
  ));
  const valuesRef = useRef(values);
  const title = useRef<HTMLInputElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const body = useRef(JSON.stringify(template?.content ?? EMPTY));
  const dirty = useRef(false);
  const saving = useRef(false);
  const onBody = useCallback((payload: string) => {
    if (payload === body.current) return;
    body.current = payload;
    dirty.current = true;
  }, []);
  const cadence = period ? cadenceLabel(period, locale) : zh ? "设置重复…" : "Duplicate every…";
  const label = zh ? "模板名称" : "Template name";
  async function commit() {
    if (saving.current) return;
    saving.current = true;
    // Dismissing while a text property has focus must commit its blur edit first.
    if (document.activeElement instanceof HTMLElement && surface.current?.contains(document.activeElement)) {
      document.activeElement.blur();
      await Promise.resolve();
    }
    if (!dirty.current) return close();
    const [hour, minute] = time.split(":").map(Number);
    const cells: TemplateDefault[] = [];
    valuesRef.current.forEach((value, propertyId) => {
      if (value != null) cells.push({ propertyId, value });
    });
    const input: TemplateDraft = {
      id:template?.id, revision:template?.config?.revision, name:name.trim() || t(locale, "untitled"),
      icon, body: body.current, values: cells,
      schedule: scheduleChanged.current ? { recurrence: period, hour, minute } : undefined,
    };
    setBusy(true);
    setError("");
    try {
      const result = await saveTemplateDraftAction(databasePageId, input);
      if ("error" in result) { setError(result.error); return; }
      toast.success(t(locale, "savedAsTemplate"));
      close();
      if (input.schedule) notifySchedule();
      router.refresh();
    } catch { setError(t(locale, "saveFailed")); }
    finally { saving.current = false; setBusy(false); }
  }
  return (
    <Dialog open onOpenChange={open => { if (!open) void commit(); }}>
      <DialogContent className="db-center-window db-template-editor" data-expanded={expanded}
        overlayClassName="db-center-overlay" aria-describedby={undefined}
        onOpenAutoFocus={e => { e.preventDefault(); title.current?.focus(); }}
        onEscapeKeyDown={e => {
          if (e.isComposing || scheduleOpen || document.querySelector('[role=listbox], [role=menu], [data-slash-menu]')) e.preventDefault();
        }}
        onKeyDown={e => {
          if ((e.metaKey || e.ctrlKey) && (e.key === "s" || e.key === "Enter") && !e.nativeEvent.isComposing) {
            e.preventDefault(); e.stopPropagation(); void commit();
          }
        }}>
        <Title className="sr-only">{zh ? "编辑模板" : "Edit template"}</Title>
        <div ref={surface} className="db-peek surface-raised scrollbar-thin" inert={busy} aria-busy={busy}>
          <header className="db-peek-head">
            <button type="button" className="focus-ring" aria-label={expanded ? (zh ? "还原大小" : "Restore size") : (zh ? "展开" : "Expand")}
              onClick={() => expand(!expanded)}>{expanded ? <Minimize2/> : <Maximize2/>}</button>
            <span className="ms-auto"/>
            {error && <span role="alert" className="text-danger text-sm">{error}</span>}
            <button type="button" className="db-template-done focus-ring" onClick={() => void commit()}>
              {t(locale, "done")}
            </button>
            <button type="button" className="focus-ring" aria-label={t(locale,"close")} onClick={() => void commit()}><X/></button>
          </header>
          <div className="db-template-notice">
            {zh ? "正在编辑模板" : "You're editing a template in"}
            <Database aria-hidden/><span className="truncate">{databaseName}</span>
            <Popover open={scheduleOpen} onOpenChange={showSchedule}>
              <PopoverTrigger asChild>
                <button type="button" className="focus-ring">{cadence}<ChevronDown/></button>
              </PopoverTrigger>
              <PopoverContent className="db-cadence" aria-label={t(locale,"templateSchedule")}>
                {[null, ...TEMPLATE_RECURRENCES].map(option => (
                  <button type="button" key={option ?? "off"} className="db-settings-link focus-ring"
                    aria-pressed={option === period} onClick={() => {
                      setPeriod(option);
                      scheduleChanged.current = true; dirty.current = true;
                      if (!option) showSchedule(false);
                    }}>
                    {option ? cadenceLabel(option,locale) : t(locale,"offWord")}
                    {option === period && <Check className="ms-auto"/>}
                  </button>
                ))}
                {period && <div className="db-template-hour">
                  <input className="focus-ring" type="time" value={time} aria-label={t(locale,"templateScheduleTime")}
                    onChange={e => { setTime(e.target.value); scheduleChanged.current = true; dirty.current = true; }}/>
                  <button type="button" onClick={() => showSchedule(false)} className="focus-ring">{t(locale,"done")}</button>
                </div>}
              </PopoverContent>
            </Popover>
          </div>
          <div className="db-template-heading">
            <EmojiPicker locale={locale} triggerLabel={t(locale,"addIcon")} onSelect={value => {
              changeIcon(value); dirty.current = true;
            }} trigger={({open,toggle,controls,label}) => (
              <button type="button" className="focus-ring db-template-icon" aria-expanded={open}
                onClick={toggle} aria-controls={controls} aria-label={label}>
                {icon ? <PageGlyph icon={icon}/> : <><Smile/>{label}</>}
              </button>
            )}/>
            {icon && <button className="focus-ring" type="button" onClick={() => {
              changeIcon(null); dirty.current = true;
            }}>{zh ? "移除图标" : "Remove icon"}</button>}
            <input ref={title} className="db-template-title" aria-label={label} value={name}
              maxLength={80} placeholder={t(locale,"newPage")} onChange={e => { rename(e.target.value); dirty.current = true; }}
              onKeyDown={e => {
                if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
                e.preventDefault();
                surface.current?.querySelector<HTMLElement>(".ProseMirror")?.focus();
              }}/>
          </div>
          <PeekProperties locale={locale} workspaceId={workspaceId} properties={fields} primaryId={primaryId}
            valueFor={id => values.get(id)} computedFor={() => undefined} editable
            relationOptionsFor={() => []} peopleOptions={[]} onChange={(key,value) => {
              const next = new Map(valuesRef.current);
              if (value == null) next.delete(key); else next.set(key, value);
              valuesRef.current = next;
              dirty.current = true;
              setValues(next);
            }}/>
          <section className="db-peek-content">
            <Body pageId={"template-" + (template?.id ?? databasePageId)} workspaceId={workspaceId} inPeek
              initialContent={template?.content ?? EMPTY} workspaceSlug={workspaceSlug} locale={locale}
              onTemplateUpdate={onBody}/>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

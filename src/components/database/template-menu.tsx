"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { ChevronDown, Copy, Ellipsis, File, Flag, GripVertical, Plus, Repeat2, SquarePen, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { cadenceLabel, formatTemplateNextRun, isTemplateRecurrence } from "@/lib/template-schedule";
import type { EditableTemplate } from "@/lib/template-draft";
import { deleteTemplateAction, duplicateDatabaseTemplateAction, reorderTemplatesAction, setDefaultTemplateAction } from "@/server/actions/database";
import { PageGlyph } from "../page-glyph";
import { useWorkspacePages } from "../workspace-pages";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { useSlotMove } from "./use-pointer-move";
import type { TemplateEditorOptions } from "./template-editor";

const TemplateEditor = dynamic(() => import("./template-editor").then(m => m.TemplateEditor), { ssr: false });
const Scheduler = dynamic(() => import("./template-schedule-dialog").then(m => m.TemplateScheduleDialog), { ssr: false });

export type TemplateSettings = Omit<TemplateEditorOptions,"databaseName" | "locale" | "databasePageId">;
export function TemplateMenu({
  options, databasePageId, locale, blank, create, templates, editable,
}: {
  options: TemplateSettings;
  databasePageId: string;
  locale: string;
  blank: () => void;
  create: (template: EditableTemplate) => void;
  templates: EditableTemplate[];
  editable: boolean;
}) {
  const [open, show] = useState(false);
  const [edit, setEdit] = useState<EditableTemplate | null>();
  const [schedule, setSchedule] = useState<string>();
  const [pending, start] = useTransition();
  const router = useRouter();
  const zh = locale.startsWith("zh");
  const list = useRef<HTMLDivElement>(null);
  const name = useWorkspacePages().get(databasePageId)?.title || (zh ? "数据库" : "Database");
  const title = zh ? name + " 的模板" : "Templates for " + name;
  const current = templates.find(item => item.isDefault);
  const ids = templates.map(item => item.id);
  const mutate = (work: () => Promise<{error: string} | {ok: true}>) => {
    start(async () => {
      try {
        const result = await work();
        if ("error" in result) toast.error(result.error);
        else router.refresh();
      } catch { toast.error(t(locale,"saveFailed")); }
    });
  };
  const move = (from: string, to: string) => {
    if (!ids.includes(from) || !ids.includes(to) || from === to || pending) return;
    const order = ids.filter(id => id !== from);
    order.splice(ids.indexOf(to), 0, from);
    mutate(() => reorderTemplatesAction(databasePageId, order));
  };
  const drag = useSlotMove(list, "[data-template-row]", ids, move);
  const newLabel = zh ? "新建模板" : "New template";
  const empty = zh ? "空白" : "Empty";
  const def = zh ? "默认" : "Default";
  const setDefault = zh ? "设为默认" : "Set as default";
  const each = zh ? "重复创建…" : "Duplicate every…";
  const scheduled = templates.find(item => item.id === schedule);
  return <>
    <Popover open={open} onOpenChange={show}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={t(locale,"chooseTemplate")} className="db-new-menu focus-ring u-colors"
          title={t(locale,"chooseTemplate")}><ChevronDown className="size-3.5"/></button>
      </PopoverTrigger>
      <PopoverContent align="end" className="db-templates scrollbar-thin" aria-label={title} sideOffset={3}
        onCloseAutoFocus={e => { if (edit !== undefined || schedule) e.preventDefault(); }}
        onKeyDown={e => {
          if (!["ArrowUp","ArrowDown"].includes(e.key) || !(e.target instanceof HTMLElement) ||
              !e.currentTarget.contains(e.target) || e.altKey) return;
          const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(".db-template-apply"));
          if (!items.length) return;
          e.preventDefault(); e.stopPropagation();
          const index = items.indexOf(e.target);
          items[(index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
        }}>
        <p className="db-section-label truncate" title={title}>{title}</p>
        {!templates.length && <p className="db-template-hint">{zh ? "为这个数据库创建可重复使用的页面模板。" : "Create a reusable page template for this database."}</p>}
        <div ref={list} aria-busy={pending}>
          {templates.map((item,index) => (
            <div className="db-template-row" data-template-row="" data-flip-id={item.id} key={item.id}
              data-over={drag.over === item.id ? (index < ids.indexOf(drag.drag) ? "before" : "after") : undefined}>
              {editable && <button type="button" className="db-template-grip focus-ring" title={zh ? "拖动或按 ⌥↑↓ 排序" : "Drag or press ⌥↑↓ to reorder"}
                aria-label={(zh ? "移动 " : "Move ") + item.name} onPointerDown={e => drag.grab(e, item.id)}
                onKeyDown={e => {
                  if (!e.altKey || !["ArrowUp","ArrowDown"].includes(e.key)) return;
                  e.preventDefault();
                  move(item.id, ids[index + (e.key === "ArrowUp" ? -1 : 1)]);
                }}><GripVertical/></button>}
              <button type="button" className="db-template-apply focus-ring" aria-label={item.name}
                onClick={() => { show(false); create(item); }}>
                {item.icon ? <PageGlyph icon={item.icon}/> : <File/>}
                <span className="truncate">{item.name}</span>
                {item.isDefault && <small>{def}</small>}
                {isTemplateRecurrence(item.recurrence) && <span className="db-template-schedule"
                  data-testid={"template-schedule-status-" + item.id}
                  title={item.paused ? t(locale,"templatePaused") : formatTemplateNextRun(item.nextRunAt, locale) ?? ""}>
                  <Repeat2/>{item.paused ? t(locale,"templatePaused") : cadenceLabel(item.recurrence, locale)}
                </span>}
              </button>
              {editable && <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild><button type="button" aria-label={t(locale,"moreActions") + " · " + item.name}
                  className="db-template-options focus-ring"><Ellipsis/></button></DropdownMenuTrigger>
                <DropdownMenuContent className="db-template-more" side="left" align="start"
                  onCloseAutoFocus={e => { if (edit !== undefined || schedule) e.preventDefault(); }}>
                  <DropdownMenuItem data-testid={"template-schedule-open-" + item.id}
                    onSelect={() => { show(false); setSchedule(item.id); }}>
                    <Repeat2/>{each}
                    <span className="ms-auto text-muted">{isTemplateRecurrence(item.recurrence) ? cadenceLabel(item.recurrence,locale) : t(locale,"offWord")}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={pending} onSelect={() => mutate(() => setDefaultTemplateAction(item.id, !item.isDefault))}>
                    <Flag/>{item.isDefault ? (zh ? "取消默认" : "Remove default") : setDefault}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => { show(false); setEdit(item); }}>
                    <SquarePen/>{zh ? "编辑" : "Edit"}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={pending} onSelect={() => mutate(() => duplicateDatabaseTemplateAction(databasePageId, item.id))}>
                    <Copy/>{t(locale,"duplicate")}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={pending} className="text-danger" onSelect={() => mutate(() => deleteTemplateAction(item.id))}>
                    <Trash2/>{t(locale,"deleteTemplate")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>}
            </div>
          ))}
        </div>
        {templates.length > 0 && <div className="db-template-row db-empty-template">
          <button type="button" className="db-template-apply focus-ring" onClick={() => { show(false); blank(); }}>
            <File/>{empty}{!current && <small>{def}</small>}
          </button>
          {editable && current && <button type="button" className="db-template-options focus-ring"
            aria-label={setDefault + " · " + empty} title={setDefault} disabled={pending}
            onClick={() => mutate(() => setDefaultTemplateAction(current.id,false))}><Flag/></button>}
        </div>}
        {editable && <>
          <hr/>
          <button type="button" className="db-template-apply db-new-template focus-ring" onClick={() => { show(false); setEdit(null); }}>
            <Plus/>{newLabel}
          </button>
        </>}
        {!editable && !templates.length && <button type="button" className="db-template-apply focus-ring" onClick={() => {
          show(false); blank();
        }}><File/>{empty}</button>}
      </PopoverContent>
    </Popover>
    {edit !== undefined && <TemplateEditor {...options} locale={locale} template={edit}
      databaseName={name} databasePageId={databasePageId} close={() => setEdit(undefined)}/>}
    {scheduled && <Scheduler locale={locale} template={scheduled} open
      onOpenChange={next => { if (!next) setSchedule(undefined); }}/>}
  </>;
}

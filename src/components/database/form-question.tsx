"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Copy, Ellipsis, GitBranch, ListPlus, Plus, Search, Trash2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { QUESTION_TYPES, type QuestionEdit } from "@/lib/form-questions";
import { isChoiceQuestion, type FormField } from "@/lib/form-view";
import { filterPropertyTypes, newPropertyName, propertyTypeLabel } from "@/lib/property-catalog";
import { PropertyGlyph } from "./view-parts";
import type { DBProperty } from "./database-types";

export function FormText({ label, value, placeholder, className, save, focus, max = 200, multiline }: {
  label: string; value?: string; placeholder: string; className?: string;
  save: (text: string) => void; focus?: boolean; max?: number; multiline?: boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const fit = (input: HTMLTextAreaElement) => {
    input.style.height = "auto";
    input.style.height = input.scrollHeight + "px";
  };
  useLayoutEffect(() => {
    const input = field.current;
    if (!input) return;
    if (document.activeElement !== input) input.value = value || "";
    fit(input);
    const observer = new ResizeObserver(() => {
      if (input.clientWidth && Math.abs(input.scrollHeight - input.clientHeight) > 1) fit(input);
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [value]);
  useLayoutEffect(() => {
    if (focus && field.current) {
      field.current.focus();
      field.current.select();
    }
  }, [focus]);
  return <textarea rows={1} ref={field} maxLength={max} aria-label={label} className={className}
    defaultValue={value} placeholder={placeholder} onInput={event => fit(event.currentTarget)}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        event.currentTarget.value = value || "";
        event.currentTarget.blur();
      } else if (event.key === "Enter" && (!multiline || event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        event.currentTarget.blur();
      }
    }}
    onBlur={event => {
      const input = event.currentTarget;
      const text = input.value.trim();
      input.value = (!multiline && !text ? value : text) || "";
      fit(input);
      if (input.value !== (value || "")) save(input.value);
    }} />;
}

export function AddQuestion({ hidden, properties, locale, add, show, disabled }: {
  hidden: FormField[]; properties: DBProperty[]; locale: string; disabled: boolean;
  add: (action: QuestionEdit) => void; show: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const zh = locale.startsWith("zh");
  const label = zh ? "添加问题" : "Add question";
  const matched = hidden.filter(f => f.label.toLowerCase().includes(query.toLowerCase().trim()));
  const filtered = filterPropertyTypes(query);
  const types = QUESTION_TYPES.filter(type => filtered.includes(type));
  return <Popover open={open} onOpenChange={value => { setOpen(value); if (value) setQuery(""); }}>
    <PopoverTrigger asChild>
      <button type="button" className="form-add focus-ring" aria-label={label} title={label} disabled={disabled}><Plus /></button>
    </PopoverTrigger>
    <PopoverContent className="form-panel" side="bottom" align="center" aria-label={label}
      onCloseAutoFocus={e => e.preventDefault()}>
      <div className="form-search"><Search />
        <input type="search" autoFocus placeholder={zh ? "搜索或输入问题" : "Search or name a question"}
          aria-label={zh ? "问题名称" : "Question name"} value={query} onChange={e => setQuery(e.target.value)} maxLength={80} />
      </div>
      {!!matched.length && <p>{zh ? "现有属性" : "Existing properties"}</p>}
      {matched.map(f => {
        const p = properties.find(p => p.id === f.propertyId);
        return p && <button key={p.id} type="button" className="db-settings-link"
          onClick={() => { setOpen(false); show(p.id); }}><PropertyGlyph type={p.type} />{f.label}</button>;
      })}
      <p>{zh ? "新建问题" : "New question"}</p>
      {(types.length ? types : QUESTION_TYPES).map(type =>
        <button key={type} type="button" className="db-settings-link" onClick={() => {
          setOpen(false);
          add({kind: "add", type, name: newPropertyName(query, type, properties.map(p => p.name), locale)});
        }}><PropertyGlyph type={type} />{propertyTypeLabel(type, locale)}</button>)}
    </PopoverContent>
  </Popover>;
}

export function QuestionSettings({
  property, field, previous, locale, patch, edit, remove, move, first, last, primary, setHelp, hasHelp, options, disabled,
}: {
  property: DBProperty; field: FormField; previous: FormField[]; locale: string;
  patch: (patch: Partial<FormField>) => void; edit: (action: QuestionEdit) => void;
  remove: () => void; move: (delta: number) => void; first: boolean; last: boolean;
  primary: boolean; setHelp: (value: boolean) => void; hasHelp: boolean; options: () => void; disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"main" | "logic" | "type">("main");
  const zh = locale.startsWith("zh");
  const label = (zh ? "问题设置 " : "Question settings for ") + field.label;
  const type = property.type;
  const types = zh ? "问题类型" : "Question type";
  const logic = zh ? "条件逻辑" : "Conditional logic";
  const triggers = previous.filter(f => isChoiceQuestion(f.type) && Array.isArray(f.config?.options) && f.config.options.length);
  const multiple = type === "MULTI_SELECT" || type === "PEOPLE";
  const synced = field.syncName ?? property.name === field.label;
  const action = (icon: ReactNode, title: string, run: () => void, blocked = false) =>
    <button className="db-settings-link" type="button" disabled={blocked} onClick={() => { setOpen(false); run(); }}>{icon}{title}</button>;
  return <Popover open={open} onOpenChange={v => { setOpen(v); if (v) setStep("main"); }}>
    <PopoverTrigger asChild>
      <button type="button" aria-label={label} className="db-tool form-more focus-ring" disabled={disabled}><Ellipsis /></button>
    </PopoverTrigger>
    <PopoverContent className="form-panel" align="end" aria-label={label} onCloseAutoFocus={e => e.preventDefault()}>
      {step !== "main" && <header><button className="db-tool" type="button"
        aria-label={zh ? "返回" : "Back"} onClick={() => setStep("main")}><ChevronLeft /></button>{step === "type" ? types : logic}</header>}
      {step === "type" ? <div className="form-in">
        {QUESTION_TYPES.map(next => <button className="db-settings-link" type="button" aria-pressed={type === next} key={next}
          onClick={() => { setOpen(false); if (type !== next) edit({kind:"retype", propertyId: property.id, type: next}); }}>
          <PropertyGlyph type={next}/>{propertyTypeLabel(next, locale)}
        </button>)}
      </div> : step === "logic" ? <div className="form-in">
        <button type="button" className="db-settings-link" aria-pressed={!field.showIf}
          onClick={() => { setOpen(false); patch({showIf: undefined}); }}>{zh ? "始终显示" : "Always show"}</button>
        {triggers.map(trigger => <div key={trigger.propertyId}>
          <p>{zh ? "当选择" : "Show when"} · {trigger.label}</p>
          {(trigger.config?.options as {id:string;name:string}[]).map(option =>
            <button type="button" className="db-settings-link" key={option.id}
              aria-pressed={field.showIf?.propertyId === trigger.propertyId && field.showIf.optionId === option.id}
              onClick={() => { setOpen(false); patch({ showIf: { propertyId: trigger.propertyId, optionId: option.id } }); }}>
              <GitBranch />{option.name}
            </button>)}
        </div>)}
      </div> : <div className="form-in">
        <Switch size="sm" label={zh ? "必填" : "Required"} checked={!!field.required} onCheckedChange={required => patch({required})} />
        <Switch size="sm" label={zh ? "说明" : "Description"} checked={hasHelp} onCheckedChange={show => { setOpen(false); setHelp(show); }} />
        {type === "TEXT" && <Switch size="sm" label={zh ? "长回答" : "Long answer"}
          checked={!!field.longAnswer} onCheckedChange={longAnswer => patch({longAnswer})} />}
        <hr />
        <button type="button" className="db-settings-link" disabled={primary} onClick={() => setStep("type")}>
          <PropertyGlyph type={type} />{types}<span className="ms-auto text-muted">{propertyTypeLabel(type, locale)}</span>
          {!primary && <ChevronRight />}
        </button>
        {isChoiceQuestion(type) && <>
          {action(<ListPlus />, zh ? "编辑选项" : "Edit options", options)}
          <label className="form-select">{zh ? "显示方式" : "Show options as"}
            <select value={field.dropdown ? "dropdown" : "list"} onChange={e => patch({dropdown: e.target.value === "dropdown"})}>
              <option value="list">{zh ? "列表" : "List"}</option><option value="dropdown">{zh ? "下拉菜单" : "Dropdown"}</option>
            </select>
          </label>
        </>}
        {multiple && <label className="form-select">{zh ? "最多选择" : "Max selections"}
          <input type="number" min={1} max={1000} defaultValue={field.maxSelections} placeholder={zh ? "不限" : "All"}
            onBlur={e => {
              const maxSelections = Math.min(1000, Math.max(1, Math.floor(e.target.valueAsNumber))) || undefined;
              e.target.value = String(maxSelections || "");
              patch({maxSelections});
            }} />
        </label>}
        <Switch size="sm" label={zh ? "与属性名同步" : "Sync with property name"} checked={synced}
          onCheckedChange={syncName => patch({syncName, ...(syncName ? {label: property.name} : {})})} />
        {(!!triggers.length || field.showIf) &&
          <button type="button" className="db-settings-link" onClick={() => setStep("logic")}>
            <GitBranch />{logic}<ChevronRight className="ms-auto" />
          </button>}
        <hr />
        {action(<ArrowUp />, zh ? "上移" : "Move up", () => move(-1), first)}
        {action(<ArrowDown />, zh ? "下移" : "Move down", () => move(1), last)}
        {action(<Copy />, zh ? "复制问题" : "Duplicate question", () => edit({kind:"duplicate", propertyId: property.id}))}
        {action(<Trash2 />, zh ? "删除问题" : "Delete question", remove)}
      </div>}
    </PopoverContent>
  </Popover>;
}


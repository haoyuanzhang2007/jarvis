"use client";

import { useId, useRef, useState } from "react";
import { AlignLeft, ChevronRight, Languages, Loader2, Search, Smile } from "lucide-react";
import type { PropertyType } from "@prisma/client";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { filterPropertyTypes, newPropertyName, propertyTypeLabel } from "@/lib/property-catalog";
import { useAction } from "@/lib/actions-client";
import { t } from "@/lib/i18n";
import { createPropertyAction } from "@/server/actions/database";
import { PropertyGlyph } from "./view-parts";

export type PropertyPlacement = { relativeTo: string; side: "left" | "right"; autofill?: boolean };
type Preset = "summary" | "zh" | "en";

export function NewPropertyPopover({ databasePageId, locale, names, open, anchor, placement, onClose, onCreated }: {
  databasePageId: string;
  locale: string;
  names: string[];
  open: boolean;
  placement?: PropertyPlacement;
  anchor: React.RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const zh = locale.startsWith("zh");
  const [name, setName] = useState("");
  const [query, setQuery] = useState("");
  const [translating, translate] = useState(false);
  const [active, setActive] = useState(0);
  const { pending, run, error, clearError } = useAction(locale);
  const nameField = useRef<HTMLInputElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const returnFocus = useRef(false);
  const listId = useId();
  const choices = filterPropertyTypes(query);

  const create = (type?: PropertyType, preset?: Preset) => {
    if (pending || !type) return;
    const suggested = preset === "summary" ? (zh ? "摘要" : "Summary") :
      preset === "en" ? (zh ? "英文翻译" : "English translation") :
      preset === "zh" ? (zh ? "中文翻译" : "Chinese translation") : "";
    const label = newPropertyName(name || suggested, type, names, locale);
    run(() => createPropertyAction(databasePageId, label, type, preset), {
      silentError: true,
      onSuccess: result => {
        if ("error" in result) return;
        onCreated(result.id);
        onClose();
      },
    });
  };
  const keys = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || pending) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (placement?.autofill && event.target === nameField.current) create("AI_AUTOFILL", "summary");
      else create(choices[active]);
    } else if (["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"].includes(event.key) &&
        (["ArrowDown", "ArrowUp"].includes(event.key) ||
         (event.target === searchField.current && !query))) {
      event.preventDefault();
      if (!choices.length) return;
      const step = event.key === "ArrowDown" ? 2 : event.key === "ArrowUp" ? -2 : event.key === "ArrowRight" ? 1 : -1;
      const next = (active + choices.length * 2 + step) % choices.length;
      setActive(next);
      document.getElementById(listId + next)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "/" && event.target === nameField.current && !name) {
      event.preventDefault();
      searchField.current?.focus();
    }
  };
  return (
    <Popover open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent className="db-new-property" align="start" alignOffset={placement?.side === "left" ? -180 : -5} sideOffset={-34} sticky="always" collisionPadding={10}
        aria-label={t(locale, "newProperty")}
        onOpenAutoFocus={event => { event.preventDefault(); nameField.current?.focus(); }}
        onInteractOutside={event => {
          if (event.target instanceof Node && anchor.current?.getAttribute("aria-haspopup") === "dialog" &&
            anchor.current.contains(event.target)) event.preventDefault();
        }}
        onEscapeKeyDown={() => { returnFocus.current = true; }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (returnFocus.current) anchor.current?.focus({ preventScroll: true });
          translate(false); setName(""); setQuery(""); setActive(0); clearError();
          returnFocus.current = false;
        }}>
        <div className="db-new-field">
          <Smile size={16} aria-hidden />
          <input ref={nameField} aria-label={t(locale, "propertyName")} maxLength={80}
            placeholder={zh ? "输入属性名称…" : "Type property name…"}
            disabled={pending} value={name} onChange={event => setName(event.target.value)} onKeyDown={keys} />
          {pending && <Loader2 className="size-4 animate-spin text-muted" />}
        </div>
        <div className="db-field-types scrollbar-thin">
        {!query && <div className="db-auto-types">
          <span>{zh ? "AI 自动填充" : "AI Autofill"}</span>
          <button type="button" disabled={pending} className="focus-ring" onClick={() => create("AI_AUTOFILL", "summary")}>
            <AlignLeft/>{zh ? "总结" : "Summarize"}<small>{zh ? "基础" : "Basic"}</small><ChevronRight/>
          </button>
          <button type="button" disabled={pending} className="focus-ring" aria-expanded={translating} onClick={() => translate(value => !value)}>
            <Languages/>{zh ? "翻译" : "Translate"}<small>{zh ? "基础" : "Basic"}</small><ChevronRight/>
          </button>
          {translating && <div>
            <button type="button" disabled={pending} className="focus-ring" onClick={() => create("AI_AUTOFILL", "zh")}>{zh ? "简体中文" : "Chinese"}</button>
            <button type="button" disabled={pending} className="focus-ring" onClick={() => create("AI_AUTOFILL", "en")}>{zh ? "英语" : "English"}</button>
          </div>}
        </div>}
        <div className="db-type-search">
          {!query && <label htmlFor={listId + "query"}>{zh ? "选择类型" : "Select type"}</label>}
          <Search className="size-4" aria-hidden />
          <input id={listId+"query"} ref={searchField} role="combobox" aria-expanded aria-controls={listId}
            aria-activedescendant={choices[active] ? listId + active : undefined}
            aria-label={zh ? "搜索属性类型" : "Search property types"}
            placeholder={zh ? "搜索类型…" : "Search types…"}
            value={query} disabled={pending} onChange={event => {
              setQuery(event.target.value); setActive(0);
              const list = document.getElementById(listId)?.parentElement;
              if (list) list.scrollTop = 0;
            }} onKeyDown={keys} />
        </div>
        <div role="listbox" id={listId} className="db-types scrollbar-thin" aria-label={t(locale, "typeLabel")}>
          {choices.map((type, index) => (
            <button data-extra={!query && index >= 12 || undefined} id={listId + index} type="button" role="option" key={type} tabIndex={-1}
              disabled={pending} aria-selected={index === active}
              onMouseMove={() => setActive(index)} onMouseDown={event => event.preventDefault()}
              onClick={() => create(type)}>
              <PropertyGlyph type={type} />
              {!zh && type === "PEOPLE" ? "Person" : !zh && type === "FILES" ? "Files & media" : propertyTypeLabel(type, locale)}
              {index === active && <span aria-hidden>↵</span>}
            </button>
          ))}
          {!choices.length && <p>{zh ? "没有匹配的类型" : "No matching types"}</p>}
        </div>
        </div>
        {error && <p className="px-3 py-2 text-xs text-danger" role="alert">{error}</p>}
      </PopoverContent>
    </Popover>
  );
}

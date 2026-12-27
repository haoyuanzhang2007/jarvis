"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { nextSlashItem } from "@/lib/slash-trigger";
import { Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { tagClass, tagStyle } from "@/lib/design-tokens";
import { t } from "@/lib/i18n";
import { normalizeOptionIds } from "@/lib/database-query";
import { optionTagHue } from "@/components/database/database-types";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export type StatusOption = {
  id: string;
  name: string;
  color?: string | null;
};

type ChoiceProps = {
  nativeSelect?: boolean;
  propertyName: string;
  options: readonly StatusOption[];
  value: unknown;
  editable: boolean;
  locale?: string;
  status?: boolean;
  className?: string;
};

export function OptionChip({ option, status }: { option: StatusOption; status?: boolean }) {
  const hue = optionTagHue(option.color);
  return (
    <span data-testid="option-chip" data-color={hue} title={hue}
      className={cn(tagClass(hue), "db-choice-chip", status && "db-status-chip")}
      style={tagStyle(hue)}>
      {option.name}
    </span>
  );
}

export function StatusCell({
  nativeSelect = true, propertyName, options, value, editable, multiple, onChange, locale = "en", status, className,
}: ChoiceProps & (
  | { multiple?: false; onChange: (next: { optionId: string } | null) => void }
  | { multiple: true; onChange: (next: { optionIds: string[] }) => void }
)) {
  const record = (value ?? {}) as { optionId?: unknown; optionIds?: unknown };
  const selectedId = typeof record.optionId === "string" ? record.optionId : "";
  const ids = multiple ? normalizeOptionIds(record.optionIds, options) : [selectedId];
  const selected = options.filter(option => ids.includes(option.id));
  // Mount the portal and keyboard/menu subscriptions on first activation.
  // Keep them mounted after closing so Radix can return focus to this cell.
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[] | null>(null);
  const checked = draft ?? ids;
  const selectedOptions = draft ? options.filter(option => draft.includes(option.id)) : selected;

  function changeOpen(next: boolean) {
    if (next) setMounted(true);
    setDraft(null);
    setOpen(next);
  }
  function choose(id: string) {
    if (multiple) {
      const next = checked.includes(id) ? checked.filter(item => item !== id) : [...checked, id];
      setDraft(next);
      onChange({ optionIds: next });
    } else {
      onChange(id ? { optionId: id } : null);
      changeOpen(false);
    }
  }

  const label = selectedOptions.length
    ? selectedOptions.map(option => <OptionChip key={option.id} option={option} status={status} />)
    : <span className="db-choice-empty">—</span>;

  if (!editable) return <div className={cn("db-choice", className)}>{label}</div>;

  const trigger = (
    <button type="button" className="db-choice-trigger focus-ring" aria-label={propertyName}
      aria-haspopup="dialog" {...(!mounted && {
        "aria-expanded": false,
        onClick: () => changeOpen(true),
      })}
      onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          event.stopPropagation();
          changeOpen(true);
        }
      }} />
  );
  const cell = (
    <div className={cn("db-choice", className)} data-single={(!multiple && nativeSelect) || undefined}>
      {label}
      {mounted ? <PopoverTrigger asChild>{trigger}</PopoverTrigger> : trigger}
      {!multiple && nativeSelect && (
        <select aria-label={propertyName} value={selectedId}
          onChange={event => choose(event.target.value)}>
          <option value="">—</option>
          {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
        </select>
      )}
    </div>
  );
  if (!mounted) return cell;
  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverAnchor asChild>{cell}</PopoverAnchor>
      <ChoiceMenu open={open} propertyName={propertyName} locale={locale}
        selectedOptions={selectedOptions} options={options} multiple={multiple}
        choose={choose} render={option => <OptionChip option={option} status={status} />} />
    </Popover>
  );
}


/** Keyboard and selection behavior shared by tags, status and people. */
export function ChoiceMenu({
  open, propertyName, locale, selectedOptions, options, multiple, render, choose, emptyKey = "noResults",
}: {
  open: boolean;
  propertyName: string;
  locale: string;
  selectedOptions: readonly StatusOption[];
  options: readonly StatusOption[];
  multiple?: boolean;
  render: (option: StatusOption) => ReactNode;
  choose: (id: string) => void;
  emptyKey?: "noResults" | "noMembersYet";
}) {
  const [search, setSearch] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<HTMLButtonElement>(null);
  const query = search.trim().toLowerCase();
  const matches = query ? options.filter(option => option.name.toLowerCase().includes(query)) : options;
  const checked = selectedOptions.map(option => option.id);
  const selectOption = (id: string) => {
    choose(id);
    setSearch("");
    setActive(0);
  };
  useEffect(() => {
    if (!open) {
      setSearch("");
      setActive(0);
    }
  }, [open]);
  useEffect(() => {
    if (open) target.current?.scrollIntoView({ block: "nearest" });
  }, [open, active, search]);

  return (
    <PopoverContent align="start" sideOffset={3} collisionPadding={10}
        aria-label={propertyName} className="db-choice-popup"
        onOpenAutoFocus={event => { event.preventDefault(); input.current?.focus(); }}
        onKeyDown={event => { if (event.key !== "Escape") event.stopPropagation(); }}>
        <div className="db-choice-search">
          {selectedOptions.map(option => (
            <button type="button" key={option.id} className="focus-ring" aria-label={t(locale, "remove") + " " + option.name}
              onMouseDown={event => event.preventDefault()}
              onClick={() => selectOption(multiple ? option.id : "")}>
              {render(option)}<X aria-hidden />
            </button>
          ))}
          <input ref={input} value={search} role="combobox" aria-label={t(locale, "search")}
            placeholder={t(locale, "search") + "…"} autoComplete="off"
            aria-expanded aria-controls={listId}
            aria-activedescendant={matches[active] ? listId + "-" + active : undefined}
            onChange={event => { setSearch(event.currentTarget.value); setActive(0); }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (nextSlashItem(event.key, active, matches.length) !== null && !event.shiftKey && !event.metaKey) {
                event.preventDefault();
                setActive(index => nextSlashItem(event.key, index, matches.length) ?? 0);
              } else if (event.key === "Enter" && matches[active]) {
                event.preventDefault();
                selectOption(matches[active].id);
              } else if (event.key === "Backspace" && !search && selectedOptions.length) {
                event.preventDefault();
                selectOption(multiple ? selectedOptions[selectedOptions.length - 1].id : "");
              }
            }} />
        </div>
        <div className="db-choice-label">{propertyName}</div>
        <div role="listbox" aria-label={propertyName} id={listId} aria-multiselectable={multiple || undefined}
          className="scrollbar-thin">
          {matches.map((option, index) => (
            <button type="button" key={option.id} id={listId + "-" + index}
              role="option" tabIndex={-1} aria-selected={checked.includes(option.id)}
              ref={index === active ? target : null} data-active={index === active || undefined}
              onMouseMove={() => setActive(index)} onMouseDown={event => event.preventDefault()}
              onClick={() => selectOption(option.id)}>
              {render(option)}
              {checked.includes(option.id) && <Check aria-hidden />}
            </button>
          ))}
          {!matches.length && <div className="px-2 py-1 text-sm text-muted">{t(locale, options.length ? "noResults" : emptyKey)}</div>}
        </div>
    </PopoverContent>
  );
}

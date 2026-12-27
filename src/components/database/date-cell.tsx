"use client";

import { useId, useRef, useState } from "react";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { datePanelSide, DatePanel, focusCalendar } from "@/components/ui/date-panel";
import { formatCell } from "@/lib/database-query";
import { dateCellLabel, readStoredDate, type StoredDate } from "@/lib/date-draft";
import type { DBProperty } from "./database-types";

export function DateCell({
  property, value, editable, errorMessage, locale, editing, onEditingChange, onChange,
}: {
  property: DBProperty;
  value: unknown;
  editable: boolean;
  errorMessage: string;
  locale: string;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onChange: (value: unknown) => void;
}) {
  const errorId = useId();
  const [mounted, setMounted] = useState(editing);
  const button = useRef<HTMLButtonElement>(null);
  const pending = useRef<StoredDate | null>(null);
  const [side, setSide] = useState<"top" | "bottom" | "left" | "right">("bottom");
  const stored = readStoredDate(value);
  const label = stored && !(property.config?.format === "friendly" && !stored.display && !stored.end && stored.allDay)
    ? dateCellLabel(stored, locale) : formatCell(value, property);
  if (!editable) {
    return (
      <span aria-label={property.name} title={label || undefined}
        className="min-w-0 max-w-full truncate text-muted">
        {label || "—"}
      </span>
    );
  }

  const commit = (next: StoredDate | null) => {
    pending.current = null;
    onEditingChange(false);
    onChange(next);
  };
  const changeOpen = (open: boolean) => {
    if (open) {
      setMounted(true);
      if (button.current) setSide(datePanelSide(button.current.getBoundingClientRect()));
    }
    if (!open && pending.current) return commit(pending.current);
    pending.current = null;
    onEditingChange(open);
  };
  const ready = mounted || editing;
  const trigger = (
    <button ref={button} type="button" aria-label={property.name} aria-haspopup="dialog"
      {...(!ready && { "aria-expanded": false, onClick: () => changeOpen(true) })}
      aria-describedby={errorMessage ? errorId : undefined}
      className="db-date-input focus-ring" title={errorMessage || label || undefined}
      data-empty={!label || undefined}>{label}</button>
  );
  const issue = errorMessage && <span className="sr-only" id={errorId}>{errorMessage}</span>;
  if (!ready) return <>{trigger}{issue}</>;
  return (
    <Popover open={editing} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      {issue}
      <PopoverContent aria-label={property.name} side={side} align="start"
        className="date-popover" onOpenAutoFocus={focusCalendar}
        onEscapeKeyDown={() => { pending.current = null; }}>
        <DatePanel locale={locale} name={property.name} value={stored} defaults={property.config?.date}
          onDraft={next => { pending.current = next; }} onCommit={commit}
          onClear={() => commit(null)} />
      </PopoverContent>
    </Popover>
  );
}

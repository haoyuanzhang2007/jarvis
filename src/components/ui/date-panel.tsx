"use client";

import { useMemo, useState } from "react";
import { ArrowRight, ChevronDown, ChevronRight, Eraser } from "lucide-react";
import { t } from "@/lib/i18n";
import {
  datePartsIn, dateStyles, labelDate, makeDateDraft, selectDay, storeDate, validDay,
  type DateDefaults, type DateDraft, type DateStyle, type StoredDate,
} from "@/lib/date-draft";
import { CalendarGrid, clampDayOfMonth, shiftMonth } from "./calendar-grid";
import { Switch } from "./switch";

type Bound = "start" | "end";

type DatePanelProps = {
  locale: string;
  name: string;
  value: StoredDate | null;
  defaults?: DateDefaults;
  onCommit: (value: StoredDate) => void;
  onClear?: () => void;
  onDraft?: (value: StoredDate | null) => void;
  /** A date mention stores one day. */
  dayOnly?: boolean;
  now?: Date;
};

function zoneChoices(current: string) {
  const catalog = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
  const zones = catalog.supportedValuesOf?.("timeZone") ?? [];
  return Array.from(new Set([current, "UTC", ...zones]));
}

export function datePanelSide(rect: DOMRect): "top" | "bottom" | "left" | "right" {
  const below = window.innerHeight - rect.bottom;
  const beside = window.innerWidth - rect.right;
  if (below >= 456) return "bottom";
  if (rect.top >= 456) return "top";
  if (beside >= 300) return "right";
  if (rect.left >= 300) return "left";
  return below >= rect.top ? "bottom" : "top";
}

export function focusCalendar(event: Event) {
  if (!(event.target instanceof HTMLElement)) return;
  const grid = event.target.querySelector<HTMLElement>('[role="grid"]');
  if (grid) {
    event.preventDefault();
    grid.focus({ preventScroll: true });
  }
}

/** Keep incomplete typing local. The owner saves once on commit or light dismiss. */
export function DatePanel({
  locale, name, value, defaults = {}, onCommit, onDraft, onClear, dayOnly = false, now,
}: DatePanelProps) {
  const [instant] = useState(() => now ?? new Date());
  const [draft, setDraft] = useState(() => makeDateDraft(
    value, defaults, instant, Intl.DateTimeFormat().resolvedOptions().timeZone,
  ));
  const [active, setActive] = useState<Bound>("start");
  const [focused, setFocused] = useState(draft.start);
  const [hover, setHover] = useState<string | null>(null);
  const [formatOpen, setFormatOpen] = useState(false);
  const [zones] = useState(() => zoneChoices(draft.zone));
  const today = useMemo(() => datePartsIn(instant, draft.zone).slice(0, 10), [instant, draft.zone]);
  const stored = useMemo(() => storeDate(draft, defaults), [draft, defaults]);
  const [year, month, day] = focused.split("-").map(Number);
  const canRange = defaults.allowRange !== false || Boolean(value?.end);
  const choosingEnd = active === "end" && draft.range;
  const preview = choosingEnd && hover ? hover : draft.range ? draft.end : draft.start;
  const update = (next: DateDraft) => {
    setDraft(next);
    onDraft?.(storeDate(next, defaults));
  };
  const pick = (day: string) => {
    const next = selectDay(draft, choosingEnd ? "end" : "start", day);
    setFocused(day);
    setHover(null);
    update(next);
    if (next.range) {
      setActive(choosingEnd ? "start" : "end");
    } else if (!next.timed) {
      const value = storeDate(next, defaults);
      if (value) onCommit(value);
    }
  };
  const shift = (delta: number) => {
    const next = shiftMonth(year, month - 1, delta);
    if (next.year < 100 || next.year > 9999) return;
    const date = clampDayOfMonth(next.year, next.month, day);
    setFocused(new Date(Date.UTC(next.year, next.month, date)).toISOString().slice(0, 10));
    setHover(null);
  };
  const field = (bound: Bound) => {
    const time = bound === "start" ? "fromTime" : "toTime";
    const label = bound === "start" ? name : name + " " + t(locale, "endDate");
    const activate = () => {
      setActive(bound);
      if (validDay(draft[bound])) setFocused(draft[bound]);
    };
    return (
      <div className="date-bound" data-current={active === bound || undefined}>
        <input aria-label={label} type="text" dir="ltr" maxLength={10}
          value={draft[bound]} placeholder="YYYY-MM-DD" spellCheck={false}
          aria-invalid={!validDay(draft[bound]) || undefined}
          onFocus={event => { activate(); event.target.select(); }}
          onChange={event => {
            const day = event.currentTarget.value;
            if (validDay(day)) setFocused(day);
            update({ ...draft, [bound]: day });
          }} />
        {draft.timed && (
          <input type="time" aria-label={label + " " + t(locale, "timeLabel")} dir="ltr"
            value={draft[time]} onFocus={activate}
            onChange={event => {
              const text = event.currentTarget.value;
              update({ ...draft, [time]: text,
                ...(time === "fromTime" && (!draft.range || draft.toTime === draft.fromTime) ? { toTime: text } : {}),
              });
            }} />
        )}
      </div>
    );
  };
  return (
    <div className="date-panel" onKeyDown={event => {
      if (event.key !== "Escape") event.stopPropagation();
      if (event.key === "Enter" && event.target instanceof HTMLInputElement &&
        event.target.type !== "checkbox" && !event.nativeEvent.isComposing) {
        event.preventDefault();
        if (stored) onCommit(stored);
      }
    }}>
      <div className="date-bounds" data-stacked={draft.timed && draft.range || undefined}>
        {field("start")}
        {draft.range && <><ArrowRight size={14} aria-hidden />{field("end")}</>}
      </div>
      {!stored && <div role="alert" className="date-error">{t(locale, "checkDateInput")}</div>}
      <div onMouseLeave={() => setHover(null)}>
        <CalendarGrid year={year} month={month - 1} locale={locale} className="date-month"
          today={today} onToday={() => { setFocused(today); setHover(null); }}
          focusKey={focused} onFocusKeyChange={next => { if (validDay(next)) setFocused(next); }}
          value={{ start: draft.start, end: preview }} onSelectDay={pick}
          onHoverDay={choosingEnd ? setHover : undefined} onShiftMonth={shift} />
      </div>
      {!dayOnly && (
        <div className="date-options">
          {canRange && (
            <Switch size="sm" label={t(locale, "endDate")} checked={draft.range}
              onCheckedChange={range => {
                const next = range ? { ...draft, range, end: draft.start, toTime: draft.fromTime } : { ...draft, range };
                update(next);
                setActive(range ? "end" : "start");
                setHover(null);
              }} />
          )}
          <Switch size="sm" label={t(locale, "includeTime")} checked={draft.timed}
            onCheckedChange={timed => update({ ...draft, timed })} />
          <button type="button" className="date-action" aria-expanded={formatOpen}
            onClick={() => setFormatOpen(open => !open)}>
            {t(locale, "dateZoneSettings")}{formatOpen ? <ChevronDown /> : <ChevronRight />}
          </button>
          {formatOpen && (
            <div className="date-format">
              <select aria-label={t(locale, "dateStyleName")} value={draft.display}
                onChange={event => update({ ...draft, display: event.target.value as DateStyle })}>
                {dateStyles.map(style => <option key={style} value={style}>
                  {labelDate(validDay(draft.start) ? draft.start : today, locale, style)}
                </option>)}
              </select>
              {draft.timed && (
                <select aria-label={t(locale, "timeZoneName")} value={draft.zone}
                  onChange={event => update({ ...draft, zone: event.target.value })}>
                  {zones.map(zone => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
                </select>
              )}
            </div>
          )}
        </div>
      )}
      <div className="date-actions">
        {onClear && <button type="button" className="date-action" onClick={onClear}>
          <Eraser /> {t(locale, "clear")}
        </button>}
        <button type="button" className="date-action" disabled={!stored}
          onClick={() => { if (stored) onCommit(stored); }}>
          {t(locale, "done")}
        </button>
      </div>
    </div>
  );
}

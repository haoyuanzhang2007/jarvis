"use client";

import { useMemo, useState } from "react";
import { calendarMonthLabel, moveFocusIndex, weekdayOrder } from "@/components/ui/calendar-grid";
import { useWeekStart } from "@/components/ui/week-start";
import { dayKey, localDay } from "@/lib/calendar-schedule";
import { t } from "@/lib/i18n";
import {
  NodeViewWrapper,
  type NodeViewProps,
} from "@tiptap/react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
} from "lucide-react";
import {
  CALENDAR_EVENT_LIMIT,
  CALENDAR_TITLE_LIMIT,
  addCalendarEvent,
  eventsForDay,
  isMonthKey,
  monthGrid,
  moveMonth,
  newCalendarEvent,
  parseCalendarEvents,
  removeCalendarEvent,
  type CalendarEvent,
} from "@/lib/calendar-block";
import { cn } from "@/lib/utils";
import { isCompositionKey } from "../use-composed-input";

/**
 * Lazy-loaded node view for the inline calendar. Keeping the grid, icons and
 * event editor in a separate chunk means a page without a calendar does not pay
 * for them in its initial bundle.
 */
export function CalendarBlockView({
  node,
  updateAttributes,
  deleteNode,
  editor,
  selected,
  locale = "en",
}: NodeViewProps & { locale?: string }) {
  const today = dayKey(localDay());
  const zh = locale.startsWith("zh");
  const weekStartsOn = useWeekStart(1) === 0 ? 0 : 1;
  // Browsing, including in read-only pages, must not edit the document.
  const [month, setMonth] = useState<string>(() =>
    isMonthKey(node.attrs.month) ? node.attrs.month : today.slice(0, 7));
  const events = useMemo(
    () => parseCalendarEvents(node.attrs.events),
    [node.attrs.events],
  );
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draft = selectedDate ? drafts[selectedDate] ?? "" : "";
  function setDraft(text: string) {
    if (!selectedDate) return;
    setDrafts((prev) => {
      const next = { ...prev };
      if (text) next[selectedDate] = text;
      else delete next[selectedDate];
      return next;
    });
  }
  const editable = editor.isEditable;
  const full = events.length >= CALENDAR_EVENT_LIMIT;
  const cells = useMemo(() => monthGrid(month, {
    weekStartsOn, today: new Date(today + "T00:00:00Z"),
  }), [month, today, weekStartsOn]);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const { date } of events) map.set(date, (map.get(date) ?? 0) + 1);
    return map;
  }, [events]);
  const [focused, setFocused] = useState<string | null>(null);
  const stop = cells.find((cell) => cell.date === focused)?.date ??
    cells.find((cell) => cell.isToday && cell.inMonth)?.date ?? month + "-01";
  const dayEvents = selectedDate ? eventsForDay(events, selectedDate) : [];
  const monthLabel = useMemo(() => {
    const [year, monthNumber] = month.split("-").map(Number);
    return calendarMonthLabel(year, monthNumber - 1, locale);
  }, [locale, month]);

  const navigate = (next: string, date: string | null = null) => {
    setMonth(next);
    setSelectedDate(date);
    setFocused(date);
  };

  const commitEvents = (next: readonly CalendarEvent[]) => {
    if (editor.isEditable) updateAttributes({ month, events: JSON.stringify(next) });
  };

  const addEvent = () => {
    if (!editor.isEditable || !selectedDate || full || draft.trim() === "") return;
    commitEvents(addCalendarEvent(events, newCalendarEvent(selectedDate, draft)));
    setDraft("");
  };

  return (
    <NodeViewWrapper
      data-calendar-block=""
      data-calendar-month={month}
      className={cn(
        "latent-calendar my-3 rounded-lg border border-border bg-bg p-3",
        selected && "border-border-strong shadow-1",
      )}
    >
      <div className="mb-2 flex items-center gap-2" contentEditable={false}>
        <CalendarDays className="h-4 w-4 text-muted" aria-hidden />
        <span className="text-sm font-semibold capitalize">{monthLabel}</span>
        <div className="ms-auto flex items-center gap-1">
          <button
            type="button"
            aria-label={t(locale, "previousMonth")}
            title={t(locale, "previousMonth")}
            disabled={month === "1970-01"}
            onClick={() => navigate(moveMonth(month, -1))}
            className="focus-ring u-interactive rounded-control p-1 text-muted hover:bg-surface-2"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label={t(locale, "nextMonth")}
            title={t(locale, "nextMonth")}
            disabled={month === "9999-12"}
            onClick={() => navigate(moveMonth(month, 1))}
            className="focus-ring u-interactive rounded-control p-1 text-muted hover:bg-surface-2"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            title={t(locale, "today")}
            onClick={() => {
              const date = dayKey(localDay());
              navigate(date.slice(0, 7), date);
            }}
            className="focus-ring u-interactive rounded-control px-2 py-0.5 text-xs text-muted hover:bg-surface-2"
          >
            {t(locale, "today")}
          </button>
          {editable && (
            <button
              type="button"
              aria-label={zh ? "移除日历" : "Remove calendar"}
              title={zh ? "移除日历" : "Remove calendar"}
              onClick={() => { if (editor.isEditable) deleteNode(); }}
              className="focus-ring u-interactive rounded-control p-1 text-muted hover:bg-surface-2 hover:text-danger"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div
        className="grid grid-cols-7 gap-1 text-center text-2xs text-muted"
        contentEditable={false}
        aria-hidden
      >
        {weekdayOrder(weekStartsOn).map((day) => (
          <span key={day} className="py-1 font-medium">
            {t(locale, day)}
          </span>
        ))}
      </div>
      <div
        className="grid grid-cols-7 gap-1"
        contentEditable={false}
        role="grid"
        aria-label={zh ? monthLabel + "日历" : monthLabel + " calendar"}
      >
        {cells.map((cell, index) => {
          const count = counts.get(cell.date) ?? 0;
          const description = zh ? `，${count} 项日程` : `, ${count} event${count === 1 ? "" : "s"}`;
          return (
            <button
              key={cell.date}
              type="button"
              role="gridcell"
              aria-selected={selectedDate === cell.date}
              aria-current={cell.isToday ? "date" : undefined}
              aria-label={cell.date + (count ? description : "")}
              tabIndex={cell.date === stop ? 0 : -1}
              disabled={!isMonthKey(cell.date.slice(0, 7))}
              onFocus={() => setFocused(cell.date)}
              onKeyDown={(event) => {
                const { key } = event;
                if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
                    isCompositionKey(event.nativeEvent)) return;
                if (key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" ||
                    key === "ArrowDown" || key === "Home" || key === "End") {
                  event.preventDefault();
                  event.stopPropagation();
                  const next = moveFocusIndex(cells.length, index, key);
                  const grid = event.currentTarget.parentElement;
                  grid?.querySelectorAll<HTMLButtonElement>('[role="gridcell"]')[next]?.focus();
                }
              }}
              onClick={() => setSelectedDate(cell.date)}
              className={cn(
                "focus-ring relative flex min-h-10 flex-col rounded-control border border-transparent p-1 text-left text-xs u-colors hover:bg-surface-2",
                !cell.inMonth && "text-muted/50",
                cell.isToday && "border-action font-semibold text-action",
                selectedDate === cell.date && "bg-surface-2",
              )}
            >
              <span className="tabular-nums">{cell.day}</span>
              {count > 0 && (
                <span className="mt-0.5 flex gap-0.5">
                  {Array.from({ length: Math.min(count, 3) }, (_, index) => (
                    <span
                      key={index}
                      className="h-1 w-1 rounded-full bg-action"
                      aria-hidden
                    />
                  ))}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {selectedDate && (
        <div className="mt-2 border-t border-border pt-2" contentEditable={false}>
          <p className="mb-1 text-xs font-medium">{selectedDate}</p>
          {dayEvents.length > 0 ? (
            <ul className="mb-2 space-y-1">
              {dayEvents.map((event) => (
                <li key={event.id} className="flex items-center gap-2 text-xs">
                  <span className="h-1.5 w-1.5 rounded-full bg-action" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{event.title}</span>
                  {editable && (
                    <button
                      type="button"
                      aria-label={t(locale, "remove") + " " + event.title}
                      onClick={() =>
                        commitEvents(removeCalendarEvent(events, event.id))
                      }
                      className="focus-ring rounded-control p-0.5 text-muted hover:bg-surface-2 hover:text-danger"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-2 text-xs text-muted">{zh ? "当天暂无日程" : "No events on this day."}</p>
          )}
          {editable && full && (
            <p className="mb-2 text-xs text-muted" role="status">
              {zh ? `此日历已达到 ${CALENDAR_EVENT_LIMIT} 项上限` : `Calendar limit of ${CALENDAR_EVENT_LIMIT} events reached.`}
            </p>
          )}
          {editable && (
            <div className="flex items-center gap-1">
              <input
                key={selectedDate}
                maxLength={CALENDAR_TITLE_LIMIT}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !isCompositionKey(event.nativeEvent)) {
                    event.preventDefault();
                    if (!event.repeat) addEvent();
                  }
                }}
                placeholder={zh ? "添加日程" : "Add an event"}
                aria-label={zh ? "日程标题" : "Event title"}
                className="focus-ring h-8 min-w-0 flex-1 rounded-control border border-border bg-bg px-2 text-xs"
              />
              <button
                type="button"
                onClick={addEvent}
                disabled={full || draft.trim() === ""}
                className="focus-ring u-interactive flex h-8 items-center gap-1 rounded-control border border-border px-2 text-xs hover:bg-surface-2 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" /> {t(locale, "add")}
              </button>
            </div>
          )}
        </div>
      )}
    </NodeViewWrapper>
  );
}

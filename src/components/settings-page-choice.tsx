"use client";

import { Check, ChevronDown, Search } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { desktopLabel } from "@/lib/desktop-locale";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { useRecentVisits, useWorkspacePages } from "./workspace-pages";
import { PageGlyph } from "./page-glyph";

type Props = {
  locale: string;
  label: string;
  value: string | null;
  onSelect: (id: string | null) => void;
  pagesOnly?: boolean;
  databasesOnly?: boolean;
  resetLabel?: string;
  disabled?: boolean;
  placeholder?: string;
};

export function SettingsPageChoice({
  locale,
  label,
  value,
  onSelect,
  pagesOnly,
  databasesOnly,
  resetLabel,
  disabled,
  placeholder,
}: Props) {
  const [open, show] = useState(false);
  const zh = locale.startsWith("zh");
  const [term, filter] = useState("");
  const [index, highlight] = useState(0);
  const tree = useWorkspacePages();
  const { visits } = useRecentVisits();
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  const options = useMemo(() => {
    if (!open) return [];
    const text = term.trim().toLowerCase();
    const recent = new Map(visits.map(({ pageId }, i) => [pageId, i]));
    const pages = [...tree.values()].filter(
      (page) =>
        !page.assistant &&
        (!pagesOnly || page.type === "PAGE") &&
        (!databasesOnly || page.type === "DATABASE") &&
        (!text || page.title.toLowerCase().includes(text)),
    );
    pages.sort(
      (a, b) =>
        Number(b.title.toLowerCase().startsWith(text)) -
          Number(a.title.toLowerCase().startsWith(text)) ||
        (recent.get(a.id) ?? Infinity) - (recent.get(b.id) ?? Infinity),
    );
    return (value || resetLabel) && !text
      ? [null, ...pages.slice(0, 100)]
      : pages.slice(0, 100);
  }, [visits, open, term, value, pagesOnly, databasesOnly, resetLabel, tree]);
  const page = value ? tree.get(value) : null;
  const untitled = desktopLabel(locale, "Untitled");
  const select = (next: string | null) => {
    show(false);
    onSelect(next);
  };
  const active = Math.min(index, options.length - 1);
  const move = (n: number) => {
    if (!options.length) return;
    const next = (active + n + options.length) % options.length;
    highlight(next);
    document
      .getElementById(id + "-" + next)
      ?.scrollIntoView({ block: "nearest" });
  };
  return (
    <Popover
      open={open}
      onOpenChange={(v) => {
        show(v);
        filter("");
        highlight(0);
      }}
    >
      <PopoverTrigger asChild>
        <button
          className="ai-pref-action focus-ring settings-page-trigger"
          type="button" disabled={disabled}
          aria-label={label}
        >
          {page && <PageGlyph type={page.type} icon={page.icon} />}
          <span className="truncate">
            {page
              ? page.title || untitled
              : value ? desktopLabel(locale, "Page unavailable") : placeholder || (zh ? "选择页面" : "Select page")}
          </span>
          <ChevronDown size={14} />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="settings-page-list"
        align="end"
        sideOffset={5}
        collisionPadding={14}
        aria-label={label}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          ref.current?.focus({ preventScroll: true });
        }}
      >
        <label>
          <Search size={15} />
          <input
            ref={ref}
            role="combobox"
            autoComplete="off"
            value={term}
            aria-expanded="true"
            aria-controls={id}
            aria-label={label}
            placeholder={zh ? "搜索页面…" : "Search pages…"}
            aria-activedescendant={active >= 0 ? id + "-" + active : undefined}
            onChange={(e) => {
              filter(e.target.value);
              highlight(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                move(e.key === "ArrowDown" ? 1 : -1);
              }
              if (e.key === "Enter" && options[active] !== undefined) {
                e.preventDefault();
                select(options[active]?.id ?? null);
              }
            }}
          />
        </label>
        <div
          role="listbox"
          id={id}
          className="scrollbar-thin"
          aria-label={label}
        >
          {!options.length && (
            <small>{desktopLabel(locale, "No results")}</small>
          )}
          {options.map((option, i) => (
            <button
              key={option?.id ?? "clear"}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={(option?.id ?? null) === value}
              id={id + "-" + i}
              data-active={active === i || undefined}
              onMouseMove={() => highlight(i)}
              onClick={() => select(option?.id ?? null)}
            >
              {option && <PageGlyph icon={option.icon} type={option.type} />}
              <span className="truncate">
                {option
                  ? option.title || untitled
                  : resetLabel || desktopLabel(locale, "Remove")}
              </span>
              {(option?.id ?? null) === value && <Check size={15} />}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

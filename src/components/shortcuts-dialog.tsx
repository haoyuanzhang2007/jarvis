"use client";

import { useCallback, useMemo, useLayoutEffect, useRef, useState } from "react";
import { Title } from "@radix-ui/react-dialog";
import {
  ChevronDown,
  CircleX,
  CodeXml,
  Command,
  Copy,
  Monitor,
  Pencil,
  Search,
  Slash,
  Star,
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { useIsMac } from "@/lib/use-is-mac";
import {
  filterGuide,
  shortcutGuide,
  type Category,
} from "./editor/shortcut-guide";
import { desktopLabel } from "@/lib/desktop-locale";
import { t } from "@/lib/i18n";

const icons = {
  popular: Star,
  desktop: Monitor,
  create: Pencil,
  edit: Copy,
  markdown: CodeXml,
  commands: Command,
  slash: Slash,
};

function Match({ text, term }: { text: string; term: string }) {
  if (!term) return text;
  const parts = text.split(
    new RegExp("(" + term.replace(/[.*+?^{}()|[\]\\$]/g, "\\$&") + ")", "gi"),
  );
  return parts.map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

export function ShortcutsDialog({
  open,
  onClose,
  locale = "en",
  canCreate = true,
}: {
  open: boolean;
  onClose: () => void;
  locale?: string;
  canCreate?: boolean;
}) {
  const mac = useIsMac();
  const l = (name: string) => desktopLabel(locale, name);
  const [active, setActive] = useState<Category>("popular");
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const [visible, setVisible] = useState(5);
  const input = useRef<HTMLInputElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const rail = useRef<HTMLElement>(null);
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const sections = useMemo(
    () => shortcutGuide(locale, mac, canCreate),
    [locale, mac, canCreate],
  );
  const filtered = useMemo(
    () => filterGuide(sections, query),
    [sections, query],
  );
  const matches = filtered.length > 0;
  const options = matches ? filtered : sections;
  const current = options.find((s) => s.id === active) ?? options[0];
  const slots = matches ? Math.max(1, visible - (searching ? 1 : 0)) : 1;
  const tabs = options.slice(0, slots);
  if (!tabs.includes(current)) tabs[tabs.length - 1] = current;
  const more = options.filter((s) => !tabs.includes(s));
  const positions = useRef<{ id: Category; top: number }[]>([]);
  const trackScroll = useCallback(() => {
    const view = list;
    if (!view || !positions.current.length) return;
    const bottom =
      view.scrollTop > 0 &&
      view.scrollTop + view.clientHeight >= view.scrollHeight - 1;
    const row = bottom
      ? positions.current.at(-1)
      : positions.current.findLast(
          (section) => section.top <= view.scrollTop + 6,
        );
    if (row) setActive(row.id);
  }, [list]);
  useLayoutEffect(() => {
    const view = list,
      el = rail.current;
    if (!open || !view || !el) return;
    const measure = () => {
      const width = el.clientWidth;
      setVisible(
        width >= 780
          ? 5
          : width >= 660
            ? 4
            : width >= 540
              ? 3
              : width >= 420
                ? 2
                : 1,
      );
      const top = view.getBoundingClientRect().top;
      positions.current = Array.from(
        view.querySelectorAll<HTMLElement>("[data-shortcut-section]"),
        (node) => ({
          id: node.dataset.shortcutSection as Category,
          top: node.getBoundingClientRect().top - top + view.scrollTop,
        }),
      );
    };
    view.scrollTop = 0;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, filtered, list]);
  useLayoutEffect(() => {
    if (searching) input.current?.focus({ preventScroll: true });
  }, [searching]);
  const visit = (id: Category) => {
    const anchor = positions.current.find((item) => item.id === id);
    if (!anchor) return;
    setActive(id);
    list?.scrollTo({
      top: anchor.top,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  };
  const startSearch = () => {
    setSearching(true);
    if (input.current) {
      input.current.focus();
      input.current.select();
    }
  };
  const term = query.trim();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="shortcut-dialog"
        overlayClassName="shortcut-shade"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          first.current?.focus({ preventScroll: true });
        }}
        onKeyDown={(event) => {
          if (
            event.defaultPrevented ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229 ||
            !(event.target instanceof Element) ||
            !event.currentTarget.contains(event.target)
          )
            return;
          if ((event.metaKey || event.ctrlKey) && event.code === "KeyF") {
            event.preventDefault();
            startSearch();
            return;
          }
          if (
            !searching &&
            !event.altKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            event.key.length === 1 &&
            event.key !== " "
          ) {
            event.preventDefault();
            setQuery(event.key);
            startSearch();
          }
        }}
        onCloseAutoFocus={() => {
          setQuery("");
          setSearching(false);
          setActive("popular");
        }}
      >
        <header>
          <Title>{t(locale, "keyboardShortcuts")}</Title>
          <nav ref={rail} aria-label={t(locale, "keyboardShortcuts")}>
            {slots > 1 &&
              tabs.map((tab, i) => {
                const Icon = icons[tab.id];
                return (
                  <button
                    key={tab.id}
                    type="button"
                    ref={i === 0 ? first : undefined}
                    className="shortcut-category focus-ring u-interactive"
                    aria-current={tab === current ? "location" : undefined}
                    onClick={() => visit(tab.id)}
                  >
                    <Icon />
                    {tab.tab}
                  </button>
                );
              })}
            {(more.length > 0 || slots === 1) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    ref={slots === 1 ? first : undefined}
                    type="button"
                    className="shortcut-category shortcut-more focus-ring u-interactive"
                    aria-current={slots === 1 ? "location" : undefined}
                  >
                    {slots === 1 ? (
                      <>
                        {current.tab}
                        <ChevronDown />
                      </>
                    ) : (
                      l("more…")
                    )}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  sideOffset={0}
                  className="shortcut-overflow"
                >
                  {(slots === 1 ? options : more).map((tab) => {
                    const Icon = icons[tab.id];
                    return (
                      <DropdownMenuItem
                        key={tab.id}
                        onSelect={() => {
                          if (!matches) setQuery("");
                          requestAnimationFrame(() => visit(tab.id));
                        }}
                      >
                        <Icon />
                        {tab.tab}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <div className="shortcut-search" data-open={searching || undefined}>
              <button
                type="button"
                className="focus-ring u-interactive"
                onClick={startSearch}
                title={l("Search shortcuts")}
                aria-label={l("Search shortcuts")}
              >
                <Search />
              </button>
              {searching && (
                <>
                  <input
                    ref={input}
                    aria-label={l("Search shortcuts")}
                    placeholder={l("Search…")}
                    value={query}
                    maxLength={250}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setActive("popular");
                    }}
                  />
                  <button
                    type="button"
                    title={l("Clear search")}
                    aria-label={l("Clear search")}
                    className="focus-ring u-interactive"
                    onClick={() => {
                      setQuery("");
                      setActive("popular");
                      setSearching(false);
                      requestAnimationFrame(() => first.current?.focus());
                    }}
                  >
                    <CircleX />
                  </button>
                </>
              )}
            </div>
          </nav>
        </header>
        <div
          ref={setList}
          className="shortcuts-list scrollbar-thin"
          tabIndex={0}
          onScroll={trackScroll}
        >
          {filtered.map((section) => (
            <section
              id={"keyboard-" + section.id}
              key={section.id}
              data-shortcut-section={section.id}
            >
              <h3>{section.title}</h3>
              {section.groups.map((group) => (
                <div key={group.name}>
                  {group.name && <h4>{group.name}</h4>}
                  <ul>
                    {group.rows.map((entry, i) => (
                      <li key={i}>
                        <span>
                          <Match text={entry.label} term={term} />
                        </span>
                        <span className="shortcut-combination">
                          {entry.keys.map((key, j) => (
                            <kbd dir="ltr" key={j}>
                              {key}
                            </kbd>
                          ))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          ))}
          {!matches && (
            <div className="shortcut-empty" role="status">
              <p>{l("No results found")}</p>
              <span>
                {l(
                  "Try searching for a different keyword or browse the categories above.",
                )}
              </span>
            </div>
          )}
        </div>
        <button
          type="button"
          className="shortcut-dismiss sr-only focus-ring"
          onClick={onClose}
        >
          {t(locale, "close")}
        </button>
      </DialogContent>
    </Dialog>
  );
}

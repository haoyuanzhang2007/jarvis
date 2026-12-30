"use client";

import { keepOpenDuringComposition } from "./use-composed-input";

import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, FileSymlink, House, Search } from "lucide-react";
import {
  useRecentVisits,
  useWorkspacePages,
} from "@/components/workspace-pages";
import { PageGlyph } from "@/components/page-glyph";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { breadcrumbFromIndex } from "@/lib/breadcrumb";
import { nextSlashItem } from "@/lib/slash-trigger";
import { t } from "@/lib/i18n";

type Props = {
  locale: string;
  pageId?: string;
  choose: (parent: string | null) => void;
};

export function TurnPagePicker(props: Props) {
  const [open, setOpen] = useState(false);
  const label = props.locale.startsWith("zh")
    ? "转换为其他位置的页面"
    : "Page in";
  return (
    <DropdownMenuSub open={open} onOpenChange={setOpen}>
      <DropdownMenuSubTrigger
        data-command="page-in"
        onPointerLeave={(event) => {
          // A flipped submenu may cover its grandparent. Keep focus in the
          // search field when moving straight from the trigger into the picker.
          const next = event.relatedTarget;
          if (next instanceof Element && next.closest(".turn-page-picker"))
            event.preventDefault();
        }}
      >
        <FileSymlink aria-hidden />
        {label}
        <ChevronRight aria-hidden className="ms-auto" />
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        onEscapeKeyDown={keepOpenDuringComposition}
        aria-label={label}
        data-selection-layer=""
        className="turn-page-picker"
        sideOffset={-1}
        collisionPadding={10}
      >
        {open && <Destinations {...props} />}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

// Only rank the workspace when the user actually opens the destination picker.
// A link stays in the source page, including when the target is the root.
function Destinations({ pageId, locale, choose }: Props) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const pages = useWorkspacePages();
  const { visits } = useRecentVisits();
  const zh = locale.startsWith("zh");
  const label = zh ? "搜索页面…" : "Search pages…";
  const listId = useId();
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const results = useMemo(() => {
    const term = query.trim().toLowerCase();
    const recent = new Map(visits.map((v, i) => [v.pageId, i]));
    const options: {
      id: string | null;
      icon: string | null;
      title: string;
      path: string;
      priority: number;
    }[] = [];
    const root = zh ? "工作区顶层" : "Top level";
    if (!term || root.toLowerCase().includes(term))
      options.push({
        id: null,
        icon: null,
        title: root,
        path: "",
        priority: 90,
      });
    for (const page of pages.values()) {
      if (page.id === pageId) continue;
      const title = page.title || t(locale, "untitled");
      const at = title.toLowerCase().indexOf(term);
      if (at < 0) continue;
      options.push({
        id: page.id,
        icon: page.icon,
        title,
        path: "",
        priority:
          (at ? 10000 : 0) +
          (recent.get(page.id) ?? (page.isFavorite ? 100 : 200)),
      });
    }
    const top = options.sort((a, b) => a.priority - b.priority).slice(0, 50);
    for (const row of top) {
      if (row.id)
        row.path = breadcrumbFromIndex(pages, row.id)
          .slice(0, -1)
          .map((n) => n.label)
          .join(" / ");
    }
    return top;
  }, [query, pageId, pages, visits, locale, zh]);
  const index = Math.min(active, Math.max(0, results.length - 1));
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() =>
      field.current?.focus({ preventScroll: true }),
    );
    return () => cancelAnimationFrame(frame);
  }, []);
  useLayoutEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index, query]);
  return (
    <>
      <label>
        <Search aria-hidden />
        <input
          ref={field}
          value={query}
          placeholder={label}
          aria-label={label}
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-haspopup="menu"
          aria-activedescendant={
            results[index] ? listId + "-" + index : undefined
          }
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" || event.key === "Tab") return;
            event.stopPropagation();
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Enter") {
              event.preventDefault();
              (
                list.current?.children[index] as HTMLElement | undefined
              )?.click();
              return;
            }
            const next = nextSlashItem(event.key, index, results.length);
            if (next !== null) {
              event.preventDefault();
              setActive(next);
            }
          }}
        />
      </label>
      <div id={listId} role="group" ref={list} className="scrollbar-thin">
        {results.map((item, i) => (
          <DropdownMenuItem
            key={item.id ?? "root"}
            id={listId + "-" + i}
            data-current={index === i || undefined}
            textValue={item.title}
            onPointerMove={(event) => {
              event.preventDefault();
              if (event.pointerType === "mouse") setActive(i);
            }}
            onSelect={() => choose(item.id)}
          >
            {item.id ? <PageGlyph icon={item.icon} /> : <House aria-hidden />}
            <span>
              {item.title}
              {item.path && <small>{item.path}</small>}
            </span>
          </DropdownMenuItem>
        ))}
      </div>
      {!results.length && <p>{t(locale, "noResultsDot")}</p>}
    </>
  );
}

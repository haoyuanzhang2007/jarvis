"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Link2, ArrowUpRight, CornerDownLeft } from "lucide-react";
import { PageGlyph } from "@/components/page-glyph";
import {
  useRecentVisits,
  useWorkspacePages,
} from "@/components/workspace-pages";
import { t } from "@/lib/i18n";
import { desktopLabel } from "@/lib/desktop-locale";
import { buildBlockDeepLink } from "@/lib/deep-links";
import { safeLink } from "./link-actions";

/** Search the same permission-filtered tree as the sidebar, offline. The
 * selected title stays untouched. Store the internal URL with the page id. */
export function LinkTargets({
  url,
  locale,
  workspaceSlug,
  pageId,
  setUrl,
  apply,
}: {
  url: string;
  locale: string;
  workspaceSlug?: string;
  pageId?: string;
  setUrl: (url: string) => void;
  apply: (url?: string) => void;
}) {
  const pages = useWorkspacePages();
  const { visits } = useRecentVisits();
  const [selected, setSelected] = useState(-1);
  const listId = useId();
  const field = useRef<HTMLInputElement>(null);
  const term = url.trim().toLocaleLowerCase();
  const options = useMemo(() => {
    if (!workspaceSlug || /^(?:[a-z]+:|[/#?])/i.test(term)) return [];
    const recent = new Map(visits.map(({ pageId: id }, i) => [id, i]));
    return [...pages.values()]
      .filter(
        (p) =>
          p.id !== pageId &&
          (term
            ? p.title.toLocaleLowerCase().includes(term)
            : recent.has(p.id)),
      )
      .sort(
        (a, b) =>
          Number(b.title.toLocaleLowerCase().startsWith(term)) -
            Number(a.title.toLocaleLowerCase().startsWith(term)) ||
          (recent.get(a.id) ?? Infinity) - (recent.get(b.id) ?? Infinity),
      )
      .slice(0, 5);
  }, [pages, visits, workspaceSlug, pageId, term]);
  const urlTarget = !!safeLink(url);
  const active =
    selected < 0 && term && !/[.:/]/.test(term) && options.length
      ? 0
      : Math.min(options.length - 1, selected);
  const choose = (id: string) =>
    apply(buildBlockDeepLink(id, undefined, { workspaceSlug }));
  return (
    <div className="link-picker">
      <label>
        <Link2 />
        <input
          autoComplete="off"
          type="text"
          role="combobox"
          ref={field}
          aria-label={t(locale, "linkUrl")}
          aria-controls={listId}
          aria-expanded={!!options.length}
          aria-autocomplete="list"
          aria-activedescendant={
            active >= 0 ? listId + "-" + active : undefined
          }
          placeholder={desktopLabel(locale, "Paste link or search pages")}
          value={url}
          onChange={(event) => {
            setUrl(event.target.value);
            setSelected(-1);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (
              (event.key === "ArrowDown" || event.key === "ArrowUp") &&
              options.length
            ) {
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              setSelected(
                active < 0
                  ? step > 0
                    ? 0
                    : options.length - 1
                  : (active + step + options.length) % options.length,
              );
            } else if (event.key === "Enter") {
              event.preventDefault();
              if (options[active]) choose(options[active].id);
              else apply();
            }
          }}
        />
        {urlTarget && <CornerDownLeft />}
      </label>
      <div
        role="listbox"
        aria-label={desktopLabel(locale, "Link to page")}
        id={listId}
      >
        {options.length > 0 && (
          <div className="link-picker-label">
            {desktopLabel(locale, term ? "Pages" : "Recently visited")}
          </div>
        )}
        {options.map((page, i) => (
          <button
            type="button"
            tabIndex={-1}
            key={page.id}
            role="option"
            id={listId + "-" + i}
            aria-selected={i === active}
            onPointerMove={() => setSelected(i)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(page.id)}
          >
            <PageGlyph icon={page.icon} type={page.type} />
            <span>{page.title || t(locale, "untitled")}</span>
            <ArrowUpRight />
          </button>
        ))}
      </div>
    </div>
  );
}

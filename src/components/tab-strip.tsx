"use client";

import { useLayoutEffect, useState, type RefObject } from "react";
import { ChevronDown, Check } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "./ui/dropdown-menu";
import { PageGlyph } from "./page-glyph";
import { desktopLabel } from "@/lib/desktop-locale";
import { t } from "@/lib/i18n";
import type { PageTreeNode } from "@/server/queries";

export function TabListMenu({
  tabs,
  active,
  select,
  locale,
}: {
  tabs: { node: PageTreeNode; entry: { key: string } }[];
  active: string | null;
  select: (id: string) => void;
  locale: string;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          data-tab-list=""
          className="shell-icon focus-ring"
          aria-label={desktopLabel(locale, "Show open tabs")}
          type="button"
        >
          <ChevronDown />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={5}
        className="w-72 max-h-[min(60vh,490px)] overflow-y-auto"
      >
        {tabs.map(({ node, entry }) => (
          <DropdownMenuItem key={entry.key} onSelect={() => select(entry.key)}>
            <PageGlyph icon={node.icon} type={node.type} />
            <span className="min-w-0 flex-1 truncate">
              {node.title.trim() || t(locale, "untitled")}
            </span>
            {entry.key === active && <Check aria-hidden className="size-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Reveal the *whole* active tab (including padding and close control).
 * Do not scroll any ancestor or the page itself. Navigation and sidebar
 * resizing can both change which tabs fit without a window resize. */
export function useTabStrip(
  ref: RefObject<HTMLElement | null>,
  order: string,
  active: string | null,
) {
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const strip = ref.current;
    if (!strip) return;
    const edges = () => {
      const extent = strip.scrollWidth - strip.clientWidth;
      const pos = Math.abs(strip.scrollLeft);
      strip.toggleAttribute("data-start-overflow", pos > 1);
      strip.toggleAttribute("data-end-overflow", pos < extent - 1);
    };
    const layout = () => {
      const width = strip.clientWidth;
      const count = strip.childElementCount;
      // Reserve room for the menu even as it first appears. The same
      // threshold in both directions makes the resize observer converge.
      const available =
        width +
        (strip.nextElementSibling?.hasAttribute("data-tab-list") ? 29 : 0);
      setCompact(count > 1 && available / count < 104);
      const current = strip.querySelector<HTMLElement>("[data-active]");
      if (current) {
        const left = current.offsetLeft;
        const right = left + current.offsetWidth;
        if (left < strip.scrollLeft) strip.scrollLeft = left;
        else if (right > strip.scrollLeft + width)
          strip.scrollLeft = right - width;
      }
      edges();
    };
    // A single tab already fits at its initial size. Let the observer read
    // its edges after layout rather than forcing a full workspace reflow.
    if (strip.childElementCount > 1) layout();
    else setCompact(false);
    const observer = new ResizeObserver(layout);
    observer.observe(strip);
    const wheel = (event: WheelEvent) => {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
        strip.scrollWidth <= strip.clientWidth
      )
        return;
      event.preventDefault();
      strip.scrollLeft +=
        event.deltaY *
        (event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? strip.clientWidth
            : 1);
    };
    strip.addEventListener("wheel", wheel, { passive: false });
    strip.addEventListener("scroll", edges, { passive: true });
    return () => {
      observer.disconnect();
      strip.removeEventListener("wheel", wheel);
      strip.removeEventListener("scroll", edges);
    };
  }, [ref, active, order]);
  return compact;
}

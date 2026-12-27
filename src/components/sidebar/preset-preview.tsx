"use client";

import { useLayoutEffect, useRef } from "react";
import { visibleItems, type SidebarTab } from "@/lib/sidebar-tabs";
import { desktopLabel } from "@/lib/desktop-locale";
import { useSidebarEditor } from "./sidebar-context";
import { ICONS, tabName } from "./tab-content";

export function PresetPreview({ tab }: { tab: SidebarTab }) {
  const { locale, setSample } = useSidebarEditor();
  const ref = useRef<HTMLDivElement>(null);
  const Icon = ICONS[tab.icon];
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    setSample({ host, tab });
    return () =>
      setSample((current) => (current?.host === host ? undefined : current));
  }, [setSample, tab]);
  const title = tabName(tab, locale) || desktopLabel(locale, "Untitled");
  return (
    <>
      <div className="preset-sample-title">
        <Icon size={17} />
        <span className="truncate">{title}</span>
      </div>
      {!visibleItems(tab).length && (
        <p className="preset-readonly">
          {desktopLabel(locale, "Add shortcuts and sections")}
        </p>
      )}
      <div
        tabIndex={0}
        role="region"
        className="preset-sample scrollbar-thin"
        aria-label={desktopLabel(locale, "Preview") + " · " + title}
        ref={ref}
      />
    </>
  );
}

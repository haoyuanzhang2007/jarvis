"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { linkedTab, tabArrow, type TabInfo } from "@/lib/article-tabs";
import { PageGlyph } from "./page-glyph";

/** Read-only documents still support switching panels. Keep mounted examples
 * alive so interacting with another panel does not reset a diagram or video. */
export function ArticleTabs({
  tabs,
  children,
  locale,
  block,
}: {
  tabs: TabInfo[];
  children: ReactNode[];
  locale: string;
  block: string;
}) {
  const label = useId();
  const [chosen, setChosen] = useState("");
  const index = Math.max(
    0,
    tabs.findIndex((tab) => tab.key === chosen),
  );
  const strip = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function follow() {
      const target = linkedTab(location.href, block, tabs);
      if (target !== -1) setChosen(tabs[target].key);
    }
    const frame = requestAnimationFrame(follow);
    window.addEventListener("hashchange", follow);
    window.addEventListener("popstate", follow);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", follow);
      window.removeEventListener("popstate", follow);
    };
  }, [block, tabs]);

  if (!tabs.length) return null;
  return (
    <div
      data-tab-set=""
      data-block-id={block || undefined}
      className="article-tabs"
    >
      <div
        className="article-tab-strip scrollbar-thin"
        role="tablist"
        ref={strip}
        aria-label={locale.startsWith("zh") ? "标签页" : "Tabs"}
      >
        {tabs.map((tab, i) => (
          <button
            type="button"
            key={tab.key + "-" + i}
            id={label + "-tab-" + i}
            aria-controls={label + "-panel-" + i}
            role="tab"
            aria-selected={i === index}
            tabIndex={index === i ? 0 : -1}
            title={tab.title}
            className="focus-ring"
            onClick={() => setChosen(tab.key)}
            onKeyDown={(event) => {
              const next = tabArrow(
                event.key,
                i,
                tabs.length,
                getComputedStyle(event.currentTarget).direction === "rtl",
              );
              if (next === null) return;
              event.preventDefault();
              event.stopPropagation();
              setChosen(tabs[next].key);
              strip.current?.querySelectorAll("button")[next]?.focus();
            }}
          >
            {tab.icon && <PageGlyph icon={tab.icon} />}
            <span>{tab.title}</span>
          </button>
        ))}
      </div>
      <div className="article-tab-content">
        {tabs.map((tab, i) => (
          <div
            data-tab-panel=""
            data-tab-name={tab.title}
            key={tab.key + "-" + i}
            role="tabpanel"
            id={label + "-panel-" + i}
            aria-labelledby={label + "-tab-" + i}
            hidden={i !== index}
          >
            {children[i]}
          </div>
        ))}
      </div>
    </div>
  );
}

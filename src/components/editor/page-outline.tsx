"use client";

import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { ChevronUp } from "lucide-react";
import { activeHeadingIndex, scrollBehavior } from "@/lib/toc";
import { headingJumpEvent, jumpToHeading } from "./heading-jump";
import { usePageOutlineDisplay } from "../discussions/display";
import { useSurfaceTransition } from "../ui/use-surface-transition";

type Entry = { node: HTMLElement; label: string; level: number };
const headingSelector = "h1,h2,h3,h4,h5,h6";

function entries(root: HTMLElement) {
  const out: Entry[] = [];
  for (const node of root.querySelectorAll<HTMLElement>(headingSelector)) {
    const label = node.textContent?.trim();
    if (!label || !node.getClientRects().length) continue;
    if (
      node
        .closest(
          'li, [data-indent]:not([data-indent="0"]), [contenteditable="false"]',
        )
        ?.closest(".ProseMirror") === root
    ) {
      // A callout may contain actual headings inside a non-editable node
      // wrapper. Ignore just the nested lists and embedded UI.
      if (
        !node.closest("[data-node-view-content]") ||
        node.closest('li, [data-indent]:not([data-indent="0"])')
      )
        continue;
    }
    if (node.closest(".ProseMirror") !== root) continue;
    out.push({ node, label, level: Number(node.tagName[1]) });
  }
  return out;
}

function touchesHeading(record: MutationRecord) {
  if (record.type === "attributes") return true;
  const target =
    record.target instanceof Element
      ? record.target
      : record.target.parentElement;
  if (target?.closest(headingSelector)) return true;
  for (const nodes of [record.addedNodes, record.removedNodes])
    for (const node of nodes)
      if (
        node instanceof Element &&
        (node.matches(headingSelector) || node.querySelector(headingSelector))
      )
        return true;
  return false;
}

export const PageOutline = memo(function PageOutline({
  editor,
  pageId,
  locale,
}: {
  editor: Editor;
  pageId: string;
  locale: string;
}) {
  const [enabled] = usePageOutlineDisplay(pageId);
  return enabled ? (
    <Outline key={pageId} editor={editor} zh={locale.startsWith("zh")} />
  ) : null;
});

function Outline({ editor, zh }: { editor: Editor; zh: boolean }) {
  const [items, list] = useState<Entry[]>([]);
  const [current, mark] = useState(0);
  const [phase, setPhase] = useState<"closed" | "open" | "closing">("closed");
  const open = phase === "open";
  const root = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scroller = useRef<HTMLElement | null>(null);
  const cancel = () => clearTimeout(timer.current);
  const label = zh ? "页面目录" : "Table of contents";

  function show(visible: boolean) {
    setPhase((previous) =>
      visible ? "open" : previous === "closed" ? "closed" : "closing",
    );
  }

  useSurfaceTransition(popover, phase === "closing" ? phase : null, () =>
    setPhase("closed"),
  );

  useEffect(() => {
    if (editor.isDestroyed) return;
    const surface = editor.view.dom;
    const main = surface.closest<HTMLElement>(".workspace-main, main");
    if (!main || surface.closest(".db-peek, .document-database")) return;
    scroller.current = main;
    const bar = main.querySelector<HTMLElement>(".document-bar");
    let rows: Entry[] = [];
    let positions: number[] = [];
    let frame = 0;
    let dirty = true;
    let reflow = true;
    let marker = 0;
    let active = -1;
    const activate = (index: number) => {
      if (active === index) return;
      active = index;
      mark(index);
    };
    let chosen: HTMLElement | null = null;
    function measure() {
      frame = 0;
      if (!main || !surface.isConnected || !root.current) return;
      if (dirty) {
        dirty = false;
        const next = entries(surface);
        if (
          next.length !== rows.length ||
          next.some(
            (row, i) =>
              row.node !== rows[i].node ||
              row.label !== rows[i].label ||
              row.level !== rows[i].level,
          )
        ) {
          rows = next;
          list(next);
          if (rows.length < 2) {
            cancel();
            show(false);
          }
        }
      }
      // Below the two-heading threshold there is no outline to position.
      // Heading mutations will schedule a fresh measurement when it appears.
      if (rows.length < 2) {
        chosen = null;
        return;
      }
      const scroll = main.scrollTop;
      if (reflow) {
        reflow = false;
        const box = main.getBoundingClientRect();
        const barHeight = bar?.offsetHeight ?? 44;
        positions = rows.map(
          (row) => row.node.getBoundingClientRect().top - box.top + scroll,
        );
        root.current.style.setProperty(
          "--outline-right",
          Math.max(0, window.innerWidth - box.right) + "px",
        );
        root.current.style.setProperty(
          "--outline-top",
          Math.round(box.top + Math.min(166, box.height * 0.22)) + "px",
        );
        root.current.style.setProperty(
          "--outline-space",
          Math.max(80, box.height - barHeight - 110) + "px",
        );
        root.current.toggleAttribute(
          "data-room",
          box.width >= 790 && box.height >= 300,
        );
        marker = barHeight + 18;
      }
      if (positions.length < 2) return;
      root.current.toggleAttribute("data-scrolled", scroll > 32);
      if (chosen) {
        const index = rows.findIndex(row => row.node === chosen);
        if (index >= 0) {
          activate(index);
          return;
        }
        chosen = null;
      }
      const bottom = main.scrollHeight - main.clientHeight;
      activate(
        bottom > 0 && scroll >= bottom - 1
          ? positions.length - 1
          : activeHeadingIndex(positions, scroll + marker),
      );
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const resize = () => {
      reflow = true;
      schedule();
    };
    const observe = new ResizeObserver(resize);
    observe.observe(main);
    observe.observe(surface);
    const heading = main.querySelector<HTMLElement>(".document-header");
    if (heading) observe.observe(heading);
    const mutations = new MutationObserver((records) => {
      // Ordinary typing does not rescan the document. ResizeObserver takes
      // care of line wrapping and late image sizes.
      if (!records.some(touchesHeading)) return;
      dirty = true;
      resize();
    });
    mutations.observe(surface, {
      attributes: true,
      attributeFilter: ["open", "data-indent", "data-heading-folded", "hidden"],
      childList: true,
      subtree: true,
      characterData: true,
    });
    const pick = (e: Event) => {
      if (e.target instanceof HTMLElement && e.target.closest(".ProseMirror") === surface) {
        chosen = e.target;
        schedule();
      }
    };
    const release = () => {
      if (!chosen) return;
      chosen = null;
      schedule();
    };
    surface.addEventListener(headingJumpEvent, pick);
    main.addEventListener("wheel", release, { passive: true });
    main.addEventListener("pointerdown", release);
    main.addEventListener("keydown", release);
    main.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", resize);
    schedule();
    return () => {
      scroller.current = null;
      clearTimeout(timer.current);
      cancelAnimationFrame(frame);
      mutations.disconnect();
      observe.disconnect();
      surface.removeEventListener(headingJumpEvent, pick);
      main.removeEventListener("wheel", release);
      main.removeEventListener("pointerdown", release);
      main.removeEventListener("keydown", release);
      main.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", resize);
    };
  }, [editor]);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = root.current?.querySelector<HTMLElement>(".outline-list");
    const row = panel?.querySelector<HTMLElement>("[aria-current]");
    if (panel && row)
      panel.scrollTop = Math.max(0, row.offsetTop - panel.clientHeight / 2);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !root.current?.contains(event.target)
      ) {
        cancel();
        show(false);
      }
    };
    const dismiss = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (root.current?.contains(document.activeElement)) {
        e.preventDefault();
        e.stopPropagation();
        trigger.current?.focus({ preventScroll: true });
      }
      cancel();
      show(false);
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", dismiss, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", dismiss, true);
    };
  }, [open]);

  function go(entry?: Entry) {
    const main = scroller.current;
    if (!main || (entry && !entry.node.isConnected)) return;
    if (entry) jumpToHeading(entry.node);
    else main.scrollTo({
      top: 0,
      behavior: scrollBehavior(matchMedia("(prefers-reduced-motion: reduce)").matches),
    });
    cancel();
    show(false);
    if (root.current?.contains(document.activeElement))
      trigger.current?.focus({ preventScroll: true });
  }
  // Keep very long outlines light when collapsed. The complete list is
  // mounted only on demand.
  const first = Math.max(0, Math.min(items.length - 19, current - 9));
  return (
    <nav
      ref={root}
      className="page-outline"
      data-ready={items.length >= 2 || undefined}
      aria-label={label}
      data-open={open || undefined}
      onPointerEnter={(event) => {
        cancel();
        if (open || event.pointerType === "touch") return;
        if (phase === "closing") {
          show(true);
          return;
        }
        const handle = event.currentTarget;
        const y = event.clientY;
        timer.current = setTimeout(() => {
          handle.style.setProperty(
            "--outline-anchor",
            y - handle.getBoundingClientRect().top + "px",
          );
          show(true);
        }, 90);
      }}
      onPointerLeave={() => {
        cancel();
        if (open && !root.current?.contains(document.activeElement))
          timer.current = setTimeout(() => show(false), 110);
      }}
      onMouseDown={(event) => {
        // WebKit blurs a keyboard-focused row before a click on another
        // button. Keep the menu mounted until that button handles the click.
        if (
          event.button === 0 &&
          event.target instanceof Element &&
          event.target.closest("button")
        )
          event.preventDefault();
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          cancel();
          show(false);
        }
      }}
      onKeyDown={(event) => {
        if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key))
          return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
        show(true);
        const key = event.key;
        requestAnimationFrame(() => {
          const nodes = Array.from(
            root.current?.querySelectorAll<HTMLButtonElement>(
              ".outline-list button",
            ) ?? [],
          );
          const at = nodes.findIndex((el) => el === document.activeElement);
          const next =
            key === "Home"
              ? 0
              : key === "End"
                ? nodes.length - 1
                : at < 0
                  ? current
                  : (at + (key === "ArrowUp" ? -1 : 1) + nodes.length) %
                    nodes.length;
          const node = nodes[next];
          node?.focus({ preventScroll: true });
          node?.scrollIntoView({ block: "nearest", inline: "nearest" });
        });
      }}
    >
      <button
        className="outline-handle focus-ring"
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-label={label}
        onClick={() => {
          cancel();
          show(!open);
        }}
      >
        {/* Reuse the stationary ticks when the window of headings shifts. */}
        {items.slice(first, first + 19).map((item, i) => (
          <i
            aria-hidden
            key={i}
            data-depth={item.level}
            data-current={first + i === current || undefined}
          />
        ))}
      </button>
      {/* Keep only an empty shell at rest so CSS can reverse from any frame.
          A closing list cannot take focus or intercept clicks. */}
      <div className="outline-pop surface-raised" ref={popover} inert={!open}>
        {phase !== "closed" && (
          <>
            <div className="outline-list scrollbar-thin">
              {items.map((item, i) => (
                <button
                  type="button"
                  key={i}
                  dir="auto"
                  title={item.label}
                  className="focus-ring"
                  data-depth={item.level}
                  aria-current={current === i ? "location" : undefined}
                  onClick={() => go(item)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="outline-return focus-ring"
              onClick={() => go()}
            >
              <ChevronUp />
              {zh ? "返回顶部" : "Back to top"}
            </button>
          </>
        )}
      </div>
    </nav>
  );
}

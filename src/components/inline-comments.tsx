"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ChevronsRight, MessageSquare, X } from "lucide-react";
import { PageActionTip } from "./ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { useSurfaceTransition } from "./ui/use-surface-transition";
import { clipDocumentSlide, slideGeometry, slideGutter } from "./ui/document-slide";
import { ResizablePanel } from "./ui/resizable-panel";
import { openDiscussions } from "@/lib/discussions";
import { useInlineMode } from "./discussions/display";
export { CommentMode } from "./discussions/display";
import { type CommentRequest } from "@/lib/editor-events";
import { desktopLabel } from "@/lib/desktop-locale";
import { placeFloating } from "@/lib/floating";
import { t } from "@/lib/i18n";
import { Z } from "@/lib/design-tokens";
import { useFloatingHost } from "@/components/ui/floating-layer";
import { MarginNotes, type MarginProps } from "./discussions/margin";
import {
  useDismissComment,
  useReplyScroll,
} from "./discussions/use-dismiss-comment";

function pageCanvas(pageId: string) {
  return document.querySelector<HTMLElement>(
    `[data-editor-page="${CSS.escape(pageId)}"]`,
  );
}

export function CommentFloat({
  pageId,
  anchor,
  expanded = false,
  children,
  locale,
  dismiss,
}: {
  pageId: string;
  anchor: CommentRequest;
  expanded?: boolean;
  children: ReactNode;
  locale: string;
  dismiss: (restoreFocus: boolean) => void;
}) {
  const host = useFloatingHost();
  const popup = useRef<HTMLDivElement>(null);
  const latest = useDismissComment(popup, dismiss);
  useReplyScroll(popup, expanded && !anchor.origin);
  useLayoutEffect(() => {
    const canvas = anchor.origin ?? pageCanvas(pageId);
    const panel = popup.current;
    if (!canvas || !panel) return;
    let frame = 0;
    const position = () => {
      if (!canvas.isConnected) {
        latest.current(false);
        return;
      }
      const viewport = canvas
        .closest("main,[data-row-id]")
        ?.getBoundingClientRect();
      const block = anchor.blockId
        ? canvas.querySelector<HTMLElement>(
            `[data-block-id="${CSS.escape(anchor.blockId)}"]`,
          )
        : null;
      const bounds = canvas.getBoundingClientRect();
      const box = anchor.bounds?.() ?? block?.getBoundingClientRect() ?? bounds;
      const left = Math.max(0, viewport?.left ?? 0);
      const top = Math.max(0, viewport?.top ?? 0) + 42;
      const right = Math.min(
        window.innerWidth,
        viewport?.right ?? window.innerWidth,
      );
      const bottom = Math.min(
        window.innerHeight,
        viewport?.bottom ?? window.innerHeight,
      );
      const width = Math.max(
        1,
        Math.min(
          anchor.reaction ? 408 : anchor.origin ? (expanded ? 358 : 332) : expanded ? 480 : 470,
          right - left - 20,
        ),
      );
      panel.style.width = width + "px";
      // A quote can be near the edge of a column. The popup may use the
      // blank page gutter, but must stay inside its actual scroll viewport.
      const maxHeight = Math.max(1, Math.floor(bottom - top - 22));
      const height = Math.min(
        maxHeight,
        panel.scrollHeight + panel.offsetHeight - panel.clientHeight,
      );
      const fit = (preferredTop: number) => {
        panel.style.maxHeight = maxHeight + "px";
        panel.style.top =
          Math.floor(
            Math.max(top + 10, Math.min(preferredTop, bottom - height - 10)),
          ) + "px";
      };
      // In Minimal mode or a narrow document, put the card immediately
      // below the selection. A long thread scrolls independently of its quote.
      const property = !!anchor.origin;
      const start = property
        ? Math.min(right - width - 10, Math.max(bounds.left, box.left))
        : (box.left + box.right - width) / 2;
      const placed = placeFloating({
        viewport: { width: right - left, height: Math.max(1, bottom - top) },
        anchor: {
          left: start - left,
          top: box.top - top,
          width: 0,
          height: Math.min(160, Math.max(0, box.bottom - box.top)),
        },
        size: { width, height },
        preferred: "bottom",
        gap: property ? 9 : 4,
        padding: 10,
        align: "start",
      });
      // placeFloating reports the space below/above the anchor. A long
      // thread may be larger on both sides. Keep the complete scrollport,
      // including its reply field, inside the panel that owns it.
      if (
        (!expanded || !property) &&
        placed.cramped &&
        placed.maxHeight >= (property ? 292 : 200) &&
        (placed.side === "bottom" || placed.side === "top")
      ) {
        panel.style.maxHeight = Math.floor(placed.maxHeight) + "px";
        panel.style.top = Math.floor(top + placed.top) + "px";
      } else fit(top + placed.top);
      panel.style.left = Math.round(left + placed.left) + "px";
      panel.dataset.side = placed.side;
      panel.style.transformOrigin =
        Math.round(
          Math.min(
            width,
            Math.max(0, (box.left + box.right) / 2 - left - placed.left),
          ),
        ) +
        "px " +
        (placed.side === "top" ? "bottom" : "top");
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    };
    position();
    // Reading a saved annotation should not activate its empty composer.
    // Keep a new comment, restored draft or database input ready for typing.
    const reading = expanded && !anchor.origin;
    const grouped = panel.querySelector(".disc-card[data-stack]");
    const input = grouped ? null : panel.querySelector<HTMLElement>(
      anchor.reaction ? "input" : reading ? "textarea:not(:placeholder-shown)" : "textarea",
    );
    (input ?? panel).focus({ preventScroll: true });
    const observer = new ResizeObserver(schedule);
    observer.observe(canvas);
    observer.observe(panel);
    if (panel.firstElementChild) observer.observe(panel.firstElementChild);
    const owner = canvas.closest("main,[data-row-id]");
    if (owner) observer.observe(owner);
    document.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      document.removeEventListener("scroll", schedule, true);
    };
  }, [pageId, anchor, expanded, latest]);
  return createPortal(
    <div
      role="dialog"
      aria-label={
        anchor.reaction ? t(locale, "reactTo") : expanded ? desktopLabel(locale, "Discussions") : t(locale, "addComment")
      }
      ref={popup}
      tabIndex={-1}
      className="floating-comment surface-raised scrollbar-thin"
      data-property={!!anchor.origin || undefined}
      data-reaction={anchor.reaction || undefined}
      style={{ zIndex: Z.popover }}
    >
      {children}
    </div>,
    host ?? document.body,
  );
}

export function DiscussionButton({
  pageId,
  locale,
  open,
  count,
  unread = false,
  preview,
}: {
  pageId: string;
  locale: string;
  open: boolean;
  count: number;
  unread?: boolean;
  preview?: ReactNode;
}) {
  const [target, attach] = useState<HTMLElement | null>(null);
  const [recent, display] = useState(false);
  useEffect(() => {
    attach(document.getElementById("discussion-button-" + pageId));
  }, [pageId]);
  useEffect(() => {
    if (open || !count) display(false);
  }, [count, open]);
  const label = desktopLabel(locale, "Discussions");
  if (!target) return null;
  const button = (
    <button
      type="button"
      className="shell-icon focus-ring discussion-button"
      aria-label={label}
      aria-expanded={open || recent}
      aria-controls={open ? "discussion-pane-" + pageId : undefined}
      data-comment-trigger
      data-unread={unread || undefined}
      onClick={
        !open && count && preview ? undefined : () => openDiscussions(pageId)
      }
    >
      <MessageSquare />
      {!!count && <span className="sr-only">{count}</span>}
    </button>
  );
  return createPortal(
    !open && !!count && preview ? (
      <Popover open={recent} onOpenChange={display}>
        <PageActionTip label={label} expanded={open || recent}>
          <PopoverTrigger asChild>{button}</PopoverTrigger>
        </PageActionTip>
        <PopoverContent
          align="end"
          sideOffset={8}
          aria-label={label}
          className="discussion-recent"
          onCloseAutoFocus={(event) => {
            if (open) event.preventDefault();
          }}
        >
          {preview}
        </PopoverContent>
      </Popover>
    ) : (
      <PageActionTip label={label} expanded={open || recent}>{button}</PageActionTip>
    ),
    target,
  );
}

const DISCUSSION_WIDTH = "latent:discussion-width";
function initialWidth() {
  try {
    const stored = Number(localStorage.getItem(DISCUSSION_WIDTH));
    if (stored >= 316 && stored <= 640) return stored;
  } catch {}
  return 384;
}

export function DiscussionPane({
  children,
  tabs,
  tools,
  locale,
  pageId,
  close,
}: {
  children: ReactNode;
  locale: string;
  pageId: string;
  close: () => void;
  tabs?: ReactNode;
  tools?: ReactNode;
}) {
  const [width, resize] = useState(initialWidth);
  const owner =
    typeof document === "undefined"
      ? null
      : document.getElementById("discussion-button-" + pageId) ?? document.getElementById("history-" + pageId);
  const peek = owner?.closest(".db-peek");
  const host = useFloatingHost();
  const stage = owner?.closest(".workspace-stage");
  // Seed the initial style before the first layout read. Deciding this only
  // from ResizeObserver would miss @starting-style on the incoming pane.
  const [initialBox] = useState(() => slideGeometry(stage ?? null, width + 1));
  const paint = useRef(initialBox.paint);
  const label = desktopLabel(locale, tabs ? "Updates & analytics" : "Discussions");
  const panel = useRef<HTMLElement>(null);
  const [slide, setSlide] = useState<"enter" | "leave" | "reverse" | null>("enter");
  const leaving = slide === "leave" || slide === "reverse";
  const dismiss = useCallback(() => {
    if (!peek) paint.current = slideGeometry(stage ?? null, width + 1).paint;
    setSlide(current => current === "enter" || current === "reverse" ? "reverse" : "leave");
  }, [stage, width, peek]);
  useLayoutEffect(() => {
    const container = panel.current?.parentElement;
    if (!slide || peek || !container) return;
    container.dataset.discussionSlide = slide;
    return () => { delete container.dataset.discussionSlide; };
  }, [peek, slide]);
  useLayoutEffect(() => {
    if (!slide || peek || panel.current?.dataset.overlay === "true" || !paint.current) return;
    return clipDocumentSlide(paint.current);
  }, [peek, slide]);
  useLayoutEffect(() => {
    if (peek && panel.current) {
      const root = panel.current;
      const place = () => {
        const box = peek.getBoundingClientRect();
        const top = Math.max(0, box.top + 43);
        const width = Math.min(340, box.width - 12);
        Object.assign(root.style, {
          left: Math.round(box.right - width - 6) + "px",
          top: Math.round(top) + "px",
          width: width + "px",
          height: Math.max(100, Math.round(box.bottom - top - 8)) + "px",
        });
      };
      place();
      const observer = new ResizeObserver(place);
      observer.observe(peek);
      window.addEventListener("resize", place);
      peek.addEventListener("transitionend", place);
      return () => {
        observer.disconnect();
        window.removeEventListener("resize", place);
        peek.removeEventListener("transitionend", place);
      };
    }
    const container = panel.current?.parentElement;
    const page = container?.querySelector("main");
    if (!container || !panel.current || !page) return;
    const aside = panel.current;
    const apply = (available: number, top: number, size: number) => {
      const overlay = String(available < 936);
      if (aside.dataset.overlay !== overlay) aside.dataset.overlay = overlay;
      const mode = available < 936 ? "overlay" : "docked";
      if (container.dataset.discussionDock !== mode) container.dataset.discussionDock = mode;
      // Track the same two breakpoints as the document container. The text
      // should arrive at its final inset before the dock takes its space.
      const gutter = slideGutter(available - size);
      const setMetric = (name: string, value: string) => {
        if (container.style.getPropertyValue(name) !== value) container.style.setProperty(name, value);
      };
      setMetric("--discussion-gutter", gutter);
      setMetric("--discussion-top", top + "px");
      setMetric("--discussion-width", size + "px");
    };
    // On mount the page still has its original width. Apply those values in
    // one write pass, then read future geometry after the browser lays it out.
    apply(initialBox.width, initialBox.top, initialBox.panel);
    const size = new ResizeObserver(() => {
      const box = page.getBoundingClientRect();
      const width = aside.offsetWidth;
      const reserved = aside.dataset.overlay === "true" || aside.dataset.slide ? 0 : width;
      apply(Math.round(box.width + reserved), box.top, width);
    });
    size.observe(container);
    size.observe(page);
    size.observe(aside);
    return () => {
      size.disconnect();
      delete container.dataset.discussionDock;
      container.style.removeProperty("--discussion-gutter");
      container.style.removeProperty("--discussion-width");
      container.style.removeProperty("--discussion-top");
    };
  }, [peek, initialBox]);
  useSurfaceTransition(panel, slide, () => {
    if (leaving) close();
    else setSlide(null);
  });
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing)
        return;
      if (
        document.querySelector(
          "[data-mentions=true],.floating-comment,[data-state=open][role=menu],[data-state=open][role=listbox],[data-selection-layer]",
        )
      )
        return;
      if (
        !peek &&
        document.querySelector(".db-peek,[role=dialog][data-state=open]")
      )
        return;
      if (
        document.activeElement?.closest(".disc-compose,.disc-search") ||
        document.activeElement
          ?.closest("[data-page-composer]")
          ?.querySelector("textarea")?.value
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [dismiss, peek]);
  if (typeof document === "undefined") return null;
  const contents = (
    <>
      <div className="disc-pane-top">
        <button
          className="shell-icon focus-ring"
          type="button"
          aria-label={t(locale, "close")}
          onClick={dismiss}
        >
          {peek ? <X /> : <ChevronsRight />}
        </button>
      </div>
      <header>
        {tabs ?? <h2>{label}</h2>}
        {tools}
      </header>
      <div className="discussion-scroll scrollbar-thin">{children}</div>
    </>
  );
  return createPortal(
    <aside
      data-peek-discussions={peek ? true : undefined}
      data-overlay={peek ? undefined : initialBox.width < 936}
      className="discussion-pane"
      data-slide={slide ?? undefined}
      data-leaving={leaving || undefined}
      inert={leaving}
      data-insights={!!tabs || undefined}
      role="complementary"
      aria-label={label}
      id={(tabs ? "page-insights-" : "discussion-pane-") + pageId}
      ref={panel}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing
        ) {
          event.stopPropagation();
          dismiss();
        }
      }}
    >
      {peek ? (
        contents
      ) : (
        <ResizablePanel
          className="disc-pane-inner"
          width={width}
          defaultWidth={384}
          min={316}
          max={640}
          edge="start"
          label={
            tabs ? (locale.startsWith("zh") ? "调整分析侧栏宽度" : "Resize analytics") : locale.startsWith("zh") ? "调整讨论侧栏宽度" : "Resize discussions"
          }
          handleClassName="disc-pane-handle"
          onResize={resize}
          onResizeEnd={(next) => {
            try {
              localStorage.setItem(DISCUSSION_WIDTH, String(next));
            } catch {}
          }}
        >
          {contents}
        </ResizablePanel>
      )}
    </aside>,
    (peek ? host : stage) ?? document.body,
  );
}

export function DiscussionMargin(props: MarginProps) {
  const [mode] = useInlineMode(props.pageId);
  return <MarginNotes {...props} mode={mode} />;
}

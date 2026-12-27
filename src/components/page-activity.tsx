"use client";

import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { History } from "lucide-react";
import { activityLabel, activityTime } from "@/lib/page-activity";
import type { PageEditedInfo } from "@/server/actions/page-menu";
import type { LocalPageInfo } from "./page-visits";
import { useSurfaceTransition } from "./ui/use-surface-transition";
import { Avatar } from "./ui/avatar";

type Props = {
  pageId: string;
  locale: string;
  info: LocalPageInfo;
  edited: PageEditedInfo;
  expanded: boolean;
  openUpdates: (keyboard: boolean) => void;
};

export function PageActivity({
  pageId,
  locale,
  info,
  edited,
  expanded,
  openUpdates,
}: Props) {
  const zh = locale.startsWith("zh");
  const [now, tick] = useState(Date.now);
  const [phase, setPhase] = useState<"idle" | "pending" | "visible" | "leaving">("idle");
  const visible = phase === "visible";
  const card = useRef<HTMLDivElement>(null);
  useSurfaceTransition(card, phase === "leaving" ? phase : null, () => setPhase("idle"));
  const cardId = useId();
  const host = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  // Closing the pane puts this control back under the pointer. Wait for a
  // deliberate move before showing the preview again.
  const openedAt = useRef<{ x: number; y: number } | null>(null);
  const wait = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!expanded && returnFocus.current) {
      if (document.activeElement === document.body)
        button.current?.focus({ preventScroll: true });
      returnFocus.current = false;
    }
  }, [expanded]);
  function dismiss() {
    window.clearTimeout(wait.current);
    setPhase(current => current === "visible" || current === "leaving" ? "leaving" : "idle");
  }
  function preview(delay: number) {
    window.clearTimeout(wait.current);
    if (visible || expanded) return;
    if (phase === "leaving") {
      setPhase("visible");
      return;
    }
    setPhase("pending");
    wait.current = window.setTimeout(() => {
      tick(Date.now());
      setPhase("visible");
    }, delay);
  }
  useEffect(() => () => window.clearTimeout(wait.current), []);
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) tick(Date.now());
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [edited.updatedAt]);
  useEffect(() => {
    if (!visible && phase !== "pending") return;
    // A previous Tab stop may have scrolled the document into view. WebKit
    // can dispatch that scroll *after* the header gets keyboard focus.
    const pane = button.current?.matches(":focus-visible")
      ? button.current.closest(".workspace-main")
      : null;
    const top = pane?.scrollTop;
    const left = pane?.scrollLeft;
    const outside = (e: Event) => {
      if (e.type === "scroll" && pane && e.target === pane &&
          pane.scrollTop === top && pane.scrollLeft === left) return;
      if (!(e.target instanceof Node) || !host.current?.contains(e.target))
        dismiss();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      dismiss();
    };
    window.addEventListener("blur", dismiss);
    document.addEventListener("keydown", escape, true);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", outside, true);
    return () => {
      window.removeEventListener("blur", dismiss);
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", outside, true);
    };
  }, [visible, phase]);

  function hover(e: PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "touch" || expanded) return;
    const point = openedAt.current;
    if (
      point &&
      Math.abs(e.clientX - point.x) < 2 &&
      Math.abs(e.clientY - point.y) < 2
    )
      return;
    openedAt.current = null;
    preview(200);
  }
  const label = activityLabel(edited.updatedAt, now, locale);
  const heading = zh ? "活动" : "Activity";
  const row = (action: string, name: string, at: string) => (
    <div className="document-activity-row">
      <Avatar
        size={28}
        alt=""
        user={{
          id: name === info.name ? info.userId : name,
          name,
          avatarUrl: name === info.name ? info.avatarUrl : null,
        }}
      />
      <div>
        <span>{action}</span> <strong>{name}</strong>
      </div>
      <time dateTime={at} title={new Date(at).toLocaleString(locale)}>
        {activityTime(at, now, locale)}
      </time>
    </div>
  );
  return (
    <div
      ref={host}
      className="document-activity"
      onPointerEnter={hover}
      onPointerMove={(event) => {
        if (openedAt.current) hover(event);
      }}
      onPointerLeave={() => {
        if (!expanded) openedAt.current = null;
        window.clearTimeout(wait.current);
        if (visible) wait.current = window.setTimeout(dismiss, 275);
        else if (phase === "pending") setPhase("idle");
      }}
      onPointerCancel={dismiss}
    >
      <button
        type="button"
        className="focus-ring document-activity-trigger"
        ref={button}
        aria-expanded={expanded}
        aria-controls={expanded ? "page-insights-" + pageId : undefined}
        aria-describedby={visible && !expanded ? cardId : undefined}
        aria-label={label}
        suppressHydrationWarning
        onFocus={(e) => {
          if (!returnFocus.current && e.currentTarget.matches(":focus-visible"))
            preview(100);
        }}
        onBlur={dismiss}
        onClick={(event) => {
          window.clearTimeout(wait.current);
          setPhase("idle");
          returnFocus.current = event.detail === 0;
          openedAt.current = returnFocus.current
            ? null
            : { x: event.clientX, y: event.clientY };
          openUpdates(returnFocus.current);
        }}
      >
        <span className="document-edited" suppressHydrationWarning>
          {label}
        </span>
        <History aria-hidden className="document-activity-icon" />
      </button>
      {(visible || phase === "leaving") && !expanded && (
        <div
          ref={card}
          role="tooltip"
          id={cardId}
          aria-hidden={!visible}
          data-leaving={!visible || undefined}
          className="document-activity-card"
        >
          <header>{heading}</header>
          {row(
            zh ? "编辑者" : "Edited by",
            edited.lastEditedBy || info.name,
            edited.updatedAt,
          )}
          {row(zh ? "创建者" : "Created by", info.createdBy, info.createdAt)}
        </div>
      )}
    </div>
  );
}

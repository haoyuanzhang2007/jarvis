"use client";
import { shortcutText, useIsMac } from "@/lib/use-is-mac";

import { useEffect, useRef, useState, type RefObject } from "react";
import {
  Ellipsis,
  ExternalLink,
  Link2,
  MessageSquare,
  PanelRightOpen,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import type { DBRow } from "./database-types";
import { COLUMN_COMMENT, type ColumnRequest } from "./cell-comment";

const rowSelector = "[data-db-row], [data-row-card]";
const moreEvent = "latent:record-menu";

export function recordComment(source: Element | null) {
  const origin = source?.closest<HTMLElement>(
    rowSelector + ", [data-row-rail]",
  );
  if (!origin) return;
  openRecordDiscussion(
    origin,
    origin.dataset.dbRow ?? origin.dataset.rowCard ?? origin.dataset.rowRail,
  );
}

// A map's list and location menus render through a portal. Anchor the
// discussion to the persistent pin or map control, not a disappearing menu.
export function openRecordDiscussion(origin: HTMLElement, pageId?: string) {
  const owner = origin.closest<HTMLElement>("[data-row-database]")?.dataset
    .rowDatabase;
  if (!owner || !pageId) return;
  window.dispatchEvent(
    new CustomEvent<ColumnRequest>(COLUMN_COMMENT, {
      detail: { owner, pageId, origin },
    }),
  );
}

/** Remain independent of the property icon even on the title cell. */
export function DiscussionCount({
  row,
  locale,
}: {
  row: DBRow;
  locale: string;
}) {
  const count = row.discussionCount;
  if (!count) return null;
  const title = locale.startsWith("zh")
    ? `${row.title} · ${count} 条讨论`
    : `${row.title} · ${count} open ${count === 1 ? "discussion" : "discussions"}`;
  return (
    <button
      type="button"
      className="db-disc-count focus-ring"
      aria-label={title}
      title={title}
      data-comment-trigger
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        recordComment(e.currentTarget);
      }}
    >
      <MessageSquare aria-hidden />
      {count}
    </button>
  );
}

export function RowMenuTrigger({
  row,
  locale,
}: {
  row: DBRow;
  locale: string;
}) {
  const label =
    (locale.startsWith("zh") ? "更多操作" : "More actions") + " · " + row.title;
  return (
    <button
      type="button"
      className="db-row-menu-trigger db-tool focus-ring"
      aria-label={label}
      aria-haspopup="menu"
      title={label}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        e.currentTarget.dispatchEvent(new Event(moreEvent, { bubbles: true }));
      }}
    >
      <Ellipsis aria-hidden />
    </button>
  );
}

type Target = {
  origin: HTMLElement;
  rowId: string;
  left: number;
  top: number;
  focus?: HTMLElement;
};

/** One menu per database, including grouped and windowed rows. Attaching
 * menus to every individual cell would make a scroll mount hundreds. */
export function RecordMenu({
  surface,
  rows,
  locale,
  slug,
  open,
  remove,
}: {
  surface: RefObject<HTMLElement | null>;
  rows: ReadonlyMap<string, DBRow>;
  locale: string;
  slug: string;
  open: (row: DBRow) => void;
  remove?: (id: string) => void;
}) {
  const appleKeys = useIsMac();
  const [target, choose] = useState<Target>();
  const restore = useRef(true);
  useEffect(() => {
    const host = surface.current;
    if (!host) return;
    // A secondary click can focus an input before contextmenu fires.
    // Give the native menu only to an editor that was already in use.
    const editable = "input,textarea,[contenteditable=true]";
    let clicked: Element | null = null;
    function beforeClick(event: PointerEvent) {
      clicked = null;
      if (event.button !== 2 && !(event.button === 0 && event.ctrlKey)) return;
      const input =
        event.target instanceof Element ? event.target.closest(editable) : null;
      if (
        !input ||
        !input.closest(rowSelector) ||
        input.contains(document.activeElement)
      )
        return;
      clicked = input;
      event.preventDefault();
    }
    function request(event: Event) {
      const el = event.target;
      if (!(el instanceof Element) || event.defaultPrevented) return;
      const origin = el.closest<HTMLElement>(rowSelector);
      const rowId = origin?.dataset.dbRow ?? origin?.dataset.rowCard;
      if (
        !origin ||
        !rowId ||
        origin.dataset.motion === "leave" ||
        !rows.has(rowId)
      )
        return;
      const trigger = el.closest<HTMLElement>(".db-row-menu-trigger");
      if (event instanceof MouseEvent) {
        // Keep system copy, spellcheck and paste in a focused editor.
        const input = el.closest(editable);
        if (
          input &&
          input !== clicked &&
          input.contains(document.activeElement)
        )
          return;
        clicked = null;
        event.preventDefault();
      }
      if (event instanceof KeyboardEvent) {
        if (event.isComposing || event.altKey) return;
        if (
          event.shiftKey &&
          (event.metaKey || event.ctrlKey) &&
          event.key.toLowerCase() === "m"
        ) {
          if (
            el.closest(
              "[data-disc-property],input,textarea,[contenteditable=true]",
            )
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          recordComment(origin);
          return;
        }
        if (
          event.key !== "ContextMenu" &&
          !(event.shiftKey && event.key === "F10")
        )
          return;
        event.preventDefault();
      }
      const rect = (trigger ?? origin).getBoundingClientRect();
      const atPointer =
        event instanceof MouseEvent && (event.clientX || event.clientY);
      restore.current = true;
      choose({
        origin,
        rowId,
        focus: trigger ?? undefined,
        left: atPointer
          ? event.clientX
          : Math.min(window.innerWidth - 210, rect.left + 8),
        top: atPointer ? event.clientY : rect.bottom,
      });
    }
    host.addEventListener("pointerdown", beforeClick, true);
    host.addEventListener("contextmenu", request);
    host.addEventListener("keydown", request);
    host.addEventListener(moreEvent, request);
    return () => {
      host.removeEventListener("pointerdown", beforeClick, true);
      host.removeEventListener("contextmenu", request);
      host.removeEventListener("keydown", request);
      host.removeEventListener(moreEvent, request);
    };
  }, [surface, rows]);
  useEffect(() => {
    if (!target) return;
    const el = target.origin;
    el.dataset.rowMenu = "true";
    const parent = el.closest<HTMLElement>(".workspace-main,main");
    // A partially visible row can scroll into focus on pointerdown. The
    // queued scroll event may arrive after contextmenu at the same offset.
    const top = parent?.scrollTop;
    const left = parent?.scrollLeft;
    const close = () => {
      if (parent?.scrollTop !== top || parent?.scrollLeft !== left)
        choose(undefined);
    };
    parent?.addEventListener("scroll", close, { passive: true });
    return () => {
      delete el.dataset.rowMenu;
      parent?.removeEventListener("scroll", close);
    };
  }, [target]);
  const row = target && rows.get(target.rowId);
  if (!row || !target || !target.origin.isConnected) return null;
  const zh = locale.startsWith("zh");
  const href =
    "/w/" + encodeURIComponent(slug) + "/" + encodeURIComponent(row.id);
  const copy = () =>
    navigator.clipboard.writeText(new URL(href, location.origin).href).then(
      () => toast.success(zh ? "已复制链接" : "Link copied"),
      () => toast.error(zh ? "无法复制链接" : "Couldn't copy the link"),
    );
  return (
    <DropdownMenu
      open
      modal={false}
      onOpenChange={(value) => {
        if (!value) choose(undefined);
      }}
    >
      <DropdownMenuTrigger asChild>
        <span
          aria-hidden
          style={{
            position: "fixed",
            pointerEvents: "none",
            left: target.left,
            top: target.top,
          }}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        sideOffset={2}
        className="w-56"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (restore.current) target.focus?.focus({ preventScroll: true });
        }}
      >
        <DropdownMenuItem
          onSelect={() => {
            restore.current = false;
            open(row);
          }}
        >
          <PanelRightOpen />
          {zh ? "打开" : "Open"}
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={href}>
            <ExternalLink />
            {zh ? "作为页面打开" : "Open as page"}
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            restore.current = false;
            recordComment(target.origin);
          }}
        >
          <MessageSquare />
          {zh ? "评论" : "Comment"}
          <span className="ms-auto text-xs text-muted">{shortcutText("⇧⌘M", appleKeys)}</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void copy()}>
          <Link2 />
          {zh ? "复制链接" : "Copy link"}
        </DropdownMenuItem>
        {remove && !row.locked && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                restore.current = false;
                remove(row.id);
              }}
            >
              <Trash2 />
              {zh ? "移至回收站" : "Move to trash"}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

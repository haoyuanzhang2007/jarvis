"use client";
import { shortcutText, useIsMac } from "@/lib/use-is-mac";
import { MessageSquare } from "lucide-react";
import type { KeyboardEvent } from "react";

export const COLUMN_COMMENT = "latent:column-discussion";
export type ColumnRequest = {
  owner: string;
  pageId: string;
  propertyId?: string;
  origin: HTMLElement;
};
export function requestColumn(origin: HTMLElement) {
  const {
    discOwner: owner,
    discRow: pageId,
    discProperty: propertyId,
  } = origin.dataset;
  if (!owner || !pageId || !propertyId) return;
  window.dispatchEvent(
    new CustomEvent<ColumnRequest>(COLUMN_COMMENT, {
      detail: { owner, pageId, propertyId, origin },
    }),
  );
}
export function commentShortcut(e: KeyboardEvent<HTMLElement>) {
  if (
    e.defaultPrevented ||
    e.nativeEvent.isComposing ||
    e.altKey ||
    !e.shiftKey ||
    !(e.metaKey || e.ctrlKey) ||
    e.key.toLowerCase() !== "m"
  )
    return;
  e.preventDefault();
  e.stopPropagation();
  requestColumn(e.currentTarget);
}
export function CellComment({
  name,
  locale,
  open,
}: {
  name: string;
  locale: string;
  open?: boolean;
}) {
  const appleKeys = useIsMac();
  const zh = locale.startsWith("zh");
  const label =
    (open
      ? zh
        ? "查看讨论"
        : "View discussion"
      : zh
        ? "评论"
        : "Comment on") +
    " " +
    name;
  return (
    <button
      type="button"
      className="db-cell-disc focus-ring"
      data-comment-trigger
      data-discussed={open || undefined}
      aria-label={label}
      title={label + shortcutText(" · ⇧⌘M", appleKeys)}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        const element =
          event.currentTarget.closest<HTMLElement>("[data-disc-row]");
        if (element) requestColumn(element);
      }}
    >
      {open ? <MessageSquare aria-hidden /> : null}
    </button>
  );
}

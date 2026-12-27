"use client";

import { forwardRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type NavProps = ComponentPropsWithoutRef<"nav">;

// The nav also contains section headers, view links, and the inline rename
// field. Only page rows should delegate a gesture to the shared Radix trigger.
const TreeSurface = forwardRef<HTMLElement, NavProps & { selectRow: (id: string) => void }>(
  function TreeSurface({ selectRow, onContextMenu, onPointerDown, ...props }, ref) {
    function select(target: EventTarget, container: HTMLElement) {
      if (!(target instanceof Element) || target.closest("input, textarea, [contenteditable]")) return false;
      const row = target.closest<HTMLElement>("[data-page-row]:not([data-db-view])");
      if (!row?.dataset.pageId || row.closest("nav") !== container) return false;
      selectRow(row.dataset.pageId);
      return true;
    }

    return <nav
      {...props}
      ref={ref}
      onContextMenu={event => {
        if (!event.defaultPrevented && select(event.target, event.currentTarget)) onContextMenu?.(event);
      }}
      onPointerDown={event => {
        if (event.pointerType !== "mouse" && !event.defaultPrevented && select(event.target, event.currentTarget)) {
          onPointerDown?.(event);
        }
      }}
    />;
  },
);

/** One pointer anchor per tree. Opening it leaves all row DOM and focus intact. */
export const TreeNavigation = forwardRef<HTMLElement, NavProps & { menuFor: (id: string) => ReactNode }>(
  function TreeNavigation({ menuFor, ...props }, ref) {
    const [pageId, selectRow] = useState<string>();
    const menu = pageId && menuFor(pageId);
    return (
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <TreeSurface {...props} ref={ref} selectRow={selectRow} />
        </ContextMenuTrigger>
        {menu && <ContextMenuContent className="tree-page-options">{menu}</ContextMenuContent>}
      </ContextMenu>
    );
  },
);

/** Preserve a focusable button in the initial HTML. As with database row
 * actions, let Radix own the first open menu and every subsequent gesture. */
export function PageMenuButton({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  const button = {
    type: "button" as const,
    "aria-label": label,
    className: "focus-ring u-interactive flex h-6 w-6 items-center justify-center rounded-control text-muted hover:bg-bg",
    children: <MoreHorizontal className="h-4 w-4" />,
  };
  if (!mounted) return (
    <button {...button} id={id} aria-haspopup="menu" aria-expanded={false}
      onPointerDown={event => {
        if (event.button !== 0 || event.ctrlKey) return;
        event.preventDefault();
        setMounted(true);
      }}
      onClick={event => { if (!event.ctrlKey) setMounted(true); }}
      onKeyDown={event => {
        if (event.key !== " " && event.key !== "Enter" && event.key !== "ArrowDown") return;
        event.preventDefault();
        setMounted(true);
      }}
    />
  );
  return (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger asChild id={id}>
        <button {...button} />
      </DropdownMenuTrigger>
      <DropdownMenuContent aria-labelledby={id} side="right" align="start" className="tree-page-options">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

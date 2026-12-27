"use client";

import Link from "next/link";
import { ArrowUpRight, ChevronRight, Ellipsis, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { desktopLabel } from "@/lib/desktop-locale";
import { displayFor } from "@/lib/sidebar-tabs";
import { useSidebar } from "./sidebar-context";
import { SidebarItemOptions } from "./item-options";

export function GroupHeader({
  id,
  title,
  open,
  toggle,
  href,
  add,
  action,
  before,
  disabled,
}: {
  id: string;
  title: string;
  open: boolean;
  toggle: () => void;
  href?: string;
  add?: () => void;
  action?: string;
  before?: ReactNode;
  disabled?: boolean;
}) {
  const sidebar = useSidebar();
  const label = (key: string) => desktopLabel(sidebar?.locale ?? "en", key);
  const create = action ?? label("Add a page");
  return (
    <div className="side-section-head">
      <button
        type="button"
        className="focus-ring"
        data-sidebar-section
        aria-expanded={open}
        onClick={toggle}
      >
        <span className="truncate">{title}</span>
        <ChevronRight aria-hidden />
      </button>
      <div className="side-row-actions">
        {before}
        {href && (
          <Tooltip label={label("View all")}>
            <Link
              className="side-row-option focus-ring"
              prefetch={false}
              href={href}
              aria-label={label("View all") + " · " + title}
            >
              <ArrowUpRight />
            </Link>
          </Tooltip>
        )}
        {add && (
          <Tooltip label={create}>
            <button
              type="button"
              className="side-row-option focus-ring"
              onClick={add}
              disabled={disabled}
              aria-label={create}
            >
              <Plus />
            </button>
          </Tooltip>
        )}
        {sidebar && <SidebarItemOptions id={id} name={title} />}
      </div>
    </div>
  );
}

export function ViewAll({
  href,
  onClick,
  label,
}: {
  href?: string;
  onClick?: () => void;
  label?: string;
}) {
  const sidebar = useSidebar();
  const content = (
    <>
      <Ellipsis />
      {label ?? desktopLabel(sidebar?.locale ?? "en", "View all")}
    </>
  );
  const cls = "sidebar-action side-view-all focus-ring";
  return href ? (
    <Link href={href} prefetch={false} className={cls}>
      {content}
    </Link>
  ) : (
    <button type="button" className={cls} onClick={onClick}>
      {content}
    </button>
  );
}

export function SidebarGroup({
  id,
  title,
  href,
  add,
  action,
  before,
  children,
}: {
  id: string;
  title: string;
  href?: string;
  add?: () => void;
  action?: string;
  before?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <section className="side-list-group" aria-label={title}>
      <GroupHeader
        id={id}
        title={title}
        href={href}
        open={open}
        toggle={() => setOpen(!open)}
        add={add}
        action={action}
        before={before}
      />
      <div className="sidebar-favorites" data-expanded={open} inert={!open}>
        <div className="min-h-0 overflow-hidden">{children}</div>
      </div>
    </section>
  );
}

export function useSectionDisplay(id: string) {
  const sidebar = useSidebar();
  return sidebar
    ? displayFor(sidebar.tab, id)
    : { limit: Infinity, sort: "manual" as const };
}

"use client";

import { useRef, type CSSProperties, type PointerEvent } from "react";
import { Check, ChevronRight, X } from "lucide-react";
import { toast } from "sonner";
import { TabPreview } from "./tab-preview";
import { desktopLabel } from "@/lib/desktop-locale";
import { MessageCircle } from "lucide-react";
import { PageGlyph } from "@/components/page-glyph";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
  ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { t } from "@/lib/i18n";
import { Popover, PopoverAnchor, PopoverContent } from "./ui/popover";
import { closingSlots, groupColors, type TabGroup, type DocumentSlot } from "@/lib/document-tabs";
import type { DocumentTabs } from "./use-document-tabs";
import type { PageTreeNode } from "@/server/queries";

export function DocumentTab({
  node,
  active,
  locale,
  href,
  entry,
  manager,
}: {
  node: PageTreeNode;
  active: boolean;
  locale: string;
  href: string;
  entry: DocumentSlot;
  manager: DocumentTabs;
}) {
  const l = (label: string) => desktopLabel(locale, label);
  const { key, pinned, group } = entry;
  const { select, close, strip } = manager;
  const onClose = () => close(key);
  const groupRequested = useRef(false);
  const requestGroup = () => { groupRequested.current = true; };
  const origin = useRef<{ x: number; left: number } | null>(null);
  const target = useRef<HTMLElement | null>(null);
  const dragging = useRef(false);
  const title = node.title.trim() || t(locale, "untitled");
  const resetTarget = () => {
    target.current?.removeAttribute("data-drop");
    target.current = null;
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const start = origin.current;
    if (!start || !(event.buttons & 1)) return;
    const tab = event.currentTarget;
    const strip = tab.parentElement;
    if (!strip) return;
    const distance = event.clientX - start.x;
    if (!dragging.current && Math.abs(distance) < 5) return;
    if (!dragging.current) {
      dragging.current = true;
      tab.setPointerCapture(event.pointerId);
      tab.setAttribute("data-dragging", "true");
    }
    // A pointer gesture works inside a webview even when the OS takes over
    // native drag-and-drop for file imports.
    const rect = strip.getBoundingClientRect();
    if (event.clientX > rect.right - 20) strip.scrollLeft += 12;
    if (event.clientX < rect.left + 20) strip.scrollLeft -= 12;
    tab.style.translate = distance + strip.scrollLeft - start.left + "px";
    const siblings = Array.from(
      strip.querySelectorAll<HTMLElement>("[data-tab-id]"),
    );
    const nearest = siblings.find((item) => {
      if (item === tab || item.hasAttribute("data-pinned") !== !!pinned) return false;
      const box = item.getBoundingClientRect();
      return event.clientX >= box.left && event.clientX <= box.right;
    });
    resetTarget();
    if (nearest) {
      target.current = nearest;
      nearest.dataset.drop =
        siblings.indexOf(nearest) < siblings.indexOf(tab) ? "before" : "after";
    }
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    origin.current = null;
    const id = target.current?.dataset.tabId;
    resetTarget();
    event.currentTarget.style.translate = "";
    event.currentTarget.removeAttribute("data-dragging");
    if (event.type === "pointerup" && dragging.current && id) manager.move(key, id);
  };
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(
        new URL(href, window.location.origin).href,
      );
      toast.success(t(locale, "copied"));
    } catch {
      toast.error(l("Could not copy link"));
    }
  };
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className="tab"
          data-active={active || undefined}
          data-tab-id={key}
          data-flip-id={key}
          data-pinned={pinned || undefined}
          data-tab-color={group?.color}
          onAuxClick={(event) => {
            if (event.button === 1) onClose();
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            dragging.current = false;
            if ((event.target as Element).closest(".tab-close")) return;
            origin.current = {
              x: event.clientX,
              left: event.currentTarget.parentElement?.scrollLeft ?? 0,
            };
          }}
          onPointerMove={move}
          onPointerLeave={(event) => {
            if (!dragging.current) end(event);
          }}
          onPointerUp={end}
          onPointerCancel={end}
          onLostPointerCapture={end}
        >
          <TabPreview node={node} locale={locale}>
            <button
              type="button"
              aria-label={title}
              title={pinned ? l("Pinned") : group?.name}
              data-page-id={node.id}
              aria-current={active ? "page" : undefined}
              onClick={(event) => {
                if (dragging.current && event.detail) return;
                if (event.metaKey || event.ctrlKey) manager.duplicate(key);
                else select(key);
              }}
              className="focus-ring flex h-full min-w-0 flex-1 items-center gap-2"
            >
              {node.assistant?<MessageCircle className="size-4" />:<PageGlyph icon={node.icon} type={node.type} />}
              <span className="truncate">{title}</span>
            </button>
          </TabPreview>
          {!pinned && <button
            type="button"
            aria-label={t(locale, "close") + " " + title}
            onClick={onClose}
            className="tab-close focus-ring grid size-5 shrink-0 place-items-center rounded-xs text-muted hover:bg-surface-3"
          >
            <X className="size-3.5" />
          </button>}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="tab-actions" onCloseAutoFocus={event => {
        if (!groupRequested.current) return;
        event.preventDefault();
        groupRequested.current = false;
        manager.createGroup(entry);
      }}>
        <ContextMenuItem onSelect={copyLink}>{t(locale, "copyLink")}</ContextMenuItem>
        <ContextMenuItem onSelect={() => manager.refresh(key)}>{l("Refresh tab")}</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => manager.duplicate(key)}>{l("Duplicate tab")}</ContextMenuItem>
        <ContextMenuItem onSelect={() => manager.pin(key)}>{l(pinned ? "Unpin tab" : "Pin tab")}</ContextMenuItem>
        {!manager.groups.length ? (
          <ContextMenuItem onSelect={requestGroup}>{l("Add tab to new group")}</ContextMenuItem>
        ) : <ContextMenuSub>
          <ContextMenuSubTrigger>{l("Add tab to group")}</ContextMenuSubTrigger>
          <ContextMenuSubContent className="tab-actions">
            <ContextMenuItem onSelect={requestGroup}>{l("New group")}</ContextMenuItem>
            {manager.groups.map(item => (
              <ContextMenuItem key={item.id} disabled={group?.id === item.id} onSelect={() => manager.group(key, item)}>
                <span className="tab-color" data-tab-color={item.color} />
                <span className="max-w-44 truncate">{item.name || l("Tab group")}</span>
                {group?.id === item.id && <Check className="size-3.5" />}
              </ContextMenuItem>
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>}
        {group && <ContextMenuItem onSelect={() => manager.group(key)}>{l("Remove from group")}</ContextMenuItem>}
        <ContextMenuItem onSelect={() => void manager.openWindow(entry)}>{l("Move tab to new window")}</ContextMenuItem>
        <ContextMenuItem disabled={!manager.canReopen} onSelect={manager.reopen}>{l("Reopen last closed tab")}</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={onClose}>{l("Close tab")}</ContextMenuItem>
        {(["others", "left", "right"] as const).map(mode => (
          <ContextMenuItem key={mode} onSelect={() => close(key, mode)}
            disabled={!closingSlots(strip.tabs, key, mode).length}>
            {l(mode === "others" ? "Close other tabs" : mode === "left" ? "Close tabs to the left" : "Close tabs to the right")}
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function TabGroupChip({ manager, group, first, locale }: {
  manager: DocumentTabs;
  group: TabGroup;
  first: string;
  locale: string;
}) {
  const l = (text: string) => desktopLabel(locale, text);
  const { id, color, name, collapsed } = group;
  const open = manager.editingGroup === id;
  const active = manager.tabs.some(t => t.entry.key === manager.active && t.entry.group?.id === id);
  const change = (patch?: Partial<Omit<TabGroup, "id">>) => manager.changeGroup(id, patch);
  const finish = () => manager.setEditingGroup(null);
  const edit = () => manager.setEditingGroup(id);
  const title = name.trim() || l("Tab group");
  return <Popover open={open} onOpenChange={on => on ? edit() : finish()}>
    <PopoverAnchor asChild>
      <button type="button" data-tab-color={color} className="tab-group-chip focus-ring"
        data-flip-id={"group-" + id} data-active={active && collapsed || undefined}
        aria-label={title} aria-expanded={!collapsed}
        style={{ "--group-size": Math.min(155, title.length * 10 + 43) + "px" } as CSSProperties}
        title={title + " · " + l("Right-click to edit group")}
        onClick={() => change({ collapsed: !collapsed })}
        onKeyDown={event => {
          if (event.key !== "F2" && !(event.key === "F10" && event.shiftKey)) return;
          event.preventDefault(); edit();
        }}
        onContextMenu={event => { event.preventDefault(); edit(); }}>
        <span><ChevronRight aria-hidden /><span className="truncate">{title}</span></span>
      </button>
    </PopoverAnchor>
    <PopoverContent aria-label={l("Edit tab group")} className="tab-group-menu w-60 p-1" sideOffset={3}
      onOpenAutoFocus={event => {
        event.preventDefault();
        requestAnimationFrame(() => {
          const input = document.querySelector<HTMLInputElement>(".tab-group-menu input");
          input?.focus(); input?.select();
        });
      }}>
      <div className="p-1.5">
        <input className="h-8 w-full rounded-md border border-border bg-surface px-2 text-sm"
          placeholder={l("Name this group")} maxLength={64} value={name} aria-label={l("Group name")}
          onChange={e => change({ name: e.target.value })}
          onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) finish(); }} />
        <div className="flex items-center justify-between pt-2">
          {groupColors.map(option => (
            <button className="tab-color focus-ring" key={option} type="button" data-tab-color={option}
              aria-label={l(option[0].toUpperCase() + option.slice(1))} aria-pressed={option === color}
              onClick={() => change({ color: option })}>
              {option === color && <Check />}
            </button>
          ))}
        </div>
      </div>
      <div className="my-1 border-t border-border" />
      <button type="button" onClick={() => { change({ collapsed: !collapsed }); finish(); }}>{l(collapsed ? "Expand group" : "Collapse group")}</button>
      <button type="button" onClick={() => { change(); finish(); }}>{l("Ungroup")}</button>
      <button type="button" onClick={() => { manager.close(first, "group"); finish(); }}>{l("Close group")}</button>
    </PopoverContent>
  </Popover>;
}

"use client";

import dynamic from "next/dynamic";
import type { Picker } from "./source-switcher";
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import {
  Check, Layers, Link2, Paintbrush, PencilLine, SlidersHorizontal, Text, Shapes, Trash2, SquarePlus,
  ChevronDown, Copy, Plus, PanelLeft, PanelLeftClose,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { pinKey,visibleItems } from "@/lib/sidebar-tabs";
import { useWorkspacePages } from "../workspace-pages";
import { useSidebar } from "@/components/sidebar/sidebar-context";
import { usePointerMove } from "./use-pointer-move";
import { useFlipList } from "@/lib/layout-shift";
import { moveView, visibleViewTabs, type TabDisplay } from "@/lib/database-navigation";
import { t } from "@/lib/i18n";
import { warmView } from "./view-content";
import type { DBView } from "@/components/database/database-types";

import { VIEW_TYPES, ViewIcon, viewName, type ViewTypeName } from "./view-kinds";
export { VIEW_TYPES, ViewIcon, viewName, type ViewTypeName };

const SourcePicker = dynamic(() => import("./source-picker").then(mod => mod.SourcePicker));
export const newViewOrder: readonly ViewTypeName[] = [
  "TABLE", "BOARD", "GALLERY", "LIST",
  "CHART", "DASHBOARD", "TIMELINE", "FEED",
  "MAP", "CALENDAR", "FORM", "CUSTOM",
];
const layoutOrder: readonly ViewTypeName[] = [
  "TABLE", "BOARD", "TIMELINE", "CALENDAR", "LIST", "GALLERY",
  "CHART", "FEED", "MAP", "DASHBOARD", "FORM", "CUSTOM",
];

export function LayoutChoices({ type, locale, select }: {
  type?: string;
  locale: string;
  select: (type: ViewTypeName) => void;
}) {
  const kinds = type ? layoutOrder : newViewOrder;
  return (
    <div className="db-layout-grid" data-new={!type || undefined}
      onKeyDown={event => {
        const columns = type ? 3 : 4;
        const move: Record<string, number> = {
          ArrowDown: columns, ArrowUp: -columns, ArrowLeft: -1, ArrowRight: 1,
        };
        if (!(event.key in move)) return;
        event.stopPropagation();
        event.preventDefault();
        const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
        const next = buttons.indexOf(event.target as HTMLButtonElement) + move[event.key];
        buttons[next]?.focus();
      }}>
      {kinds.map(kind => (
        <button type="button" className="focus-ring" key={kind}
          aria-pressed={type ? kind === type : undefined} onClick={() => select(kind)}>
          <ViewIcon type={kind} />
          {viewName(kind, locale)}
        </button>
      ))}
    </div>
  );
}

function NewView({ locale, views, onAdd, sourcePicker }: {
  locale: string;
  views: readonly DBView[];
  onAdd: (type: ViewTypeName, name: string) => void;
  sourcePicker?: Picker;
}) {
  const [open, setOpen] = useState(false);
  const [creating, showPicker] = useState(false);
  const zh = locale.startsWith("zh");
  const title = t(locale, "addViewAria");
  const choose = (value: ViewTypeName) => {
    const label = viewName(value, locale);
    let suggested = label;
    let index = 2;
    while (views.some(view => view.name === suggested)) suggested = label + " " + index++;
    setOpen(false);
    onAdd(value, suggested);
  };
  return (
    <Popover open={open} onOpenChange={next => { if (next) showPicker(false); setOpen(next); }}>
      <PopoverTrigger asChild>
        <button type="button" className="db-add-view db-tool focus-ring" title={title} aria-label={title}>
          <Plus />
        </button>
      </PopoverTrigger>
      <PopoverContent aria-label={title} className={creating ? "db-source-menu scrollbar-thin" : "db-create-view"} collisionPadding={12} sideOffset={2}
        onKeyDown={event => { if (event.key !== "Escape") event.stopPropagation(); }}>
        {creating && sourcePicker ? (
          <SourcePicker {...sourcePicker} close={() => setOpen(false)}
            onSelect={async item => {
              const result = await sourcePicker.onSelect(item);
              if (result) return result;
              setOpen(false);
            }}/>
        ) : <>
        <p className="db-section-label">{zh ? "添加新视图" : "Add a new view"}</p>
        <LayoutChoices locale={locale} select={choose} />
        {sourcePicker && <>
          <hr />
          <button type="button" className="db-settings-link focus-ring" onClick={() => {
            showPicker(true);
          }}>
            <SquarePlus />{zh ? "新建数据源" : "New data source"}
          </button>
        </>}
        </>}
      </PopoverContent>
    </Popover>
  );
}

type TabsProps = {
  databasePageId?: string;
  views: readonly DBView[];
  activeView: DBView;
  editable: boolean;
  locale: string;
  rowCount: number;
  sourcePicker?: Picker;
  displayKey: string;
  onSelect: (id: string) => void;
  onRename: (view: DBView) => void;
  onDuplicate: (view: DBView) => void;
  onRemove: (view: DBView) => void;
  onCopy: (view: DBView) => void;
  onEdit: () => void;
  onReorder: (ids: string[]) => void;
  onAdd: (type: ViewTypeName, name: string) => void;
};

export function DatabaseViewTabs({
  views, activeView, editable, locale, rowCount, displayKey, sourcePicker, databasePageId,
  onSelect, onRename, onDuplicate, onCopy, onRemove, onEdit, onReorder, onAdd,
}: TabsProps) {
  const zh = locale.startsWith("zh");
  const sidebar=useSidebar();
  const source = useWorkspacePages().get(databasePageId ?? "")?.title;
  const [display, setDisplay] = useState<TabDisplay>("both");
  const [more, setMore] = useState(false);
  const [menu, setMenu] = useState<string>();
  const nextPanel = useRef<(() => void) | null>(null);
  const [visible, setVisible] = useState<number[]>();
  const pointer = usePointerMove();
  const [dragging, setDragging] = useState("");
  const [drop, setDrop] = useState<{ id: string; after: boolean }>();
  const strip = useRef<HTMLDivElement>(null);
  const keyboardTarget = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (keyboardTarget.current !== activeView.id) return;
    keyboardTarget.current = null;
    strip.current?.querySelector<HTMLButtonElement>('[aria-current=true]')?.focus();
  }, [activeView.id]);
  const measure = useRef<HTMLDivElement>(null);
  const ids = views.map(view => view.id);
  const active = ids.indexOf(activeView.id);
  const modeLabels: [TabDisplay, string][] = [
    ["both", zh ? "图标和文字" : "Icon and text"],
    ["icon", zh ? "仅图标" : "Icon only"],
    ["text", zh ? "仅文字" : "Text only"],
  ];
  useEffect(() => {
    try {
      const mode = localStorage.getItem(displayKey);
      setDisplay(mode === "icon" || mode === "text" ? mode : "both");
    } catch { /* Keep the default. */ }
  }, [displayKey]);
  const changeDisplay = (mode: TabDisplay) => {
    setDisplay(mode);
    try { localStorage.setItem(displayKey, mode); } catch { /* Device storage is optional. */ }
  };

  // Measure intrinsic widths, not a fixed tab count. This also accounts for
  // a docked AI panel, sidebar resize, long titles and local display choices.
  const measureKey = JSON.stringify(views.map(view => [view.id, view.name]));
  useLayoutEffect(() => {
    const container = strip.current;
    const sizing = measure.current;
    if (!container || !sizing || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      const widths = Array.from(sizing.children, child => child.getBoundingClientRect().width + 4);
      const next = visibleViewTabs(widths, active, container.clientWidth - (editable ? 34 : 0), zh ? 78 : 93);
      setVisible(prev => prev?.join() === next.join() ? prev : next);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(container);
    observer.observe(sizing);
    return () => observer.disconnect();
  }, [active, display, editable, zh, measureKey]);

  const shown = new Set(visible?.includes(active) ? visible : views.map((_, i) => i));
  const overflow = views.filter((_, i) => !shown.has(i));
  // Only animate explicit tab reorders. The sidebar and chat are already
  // animating the available width, so a second translation overlaps More.
  useFlipList(strip, [ids.join(",")]);
  const body = (view: DBView) => (
    <>
      {display !== "text" && <ViewIcon type={view.type} />}
      {display !== "icon" && <span className="truncate">{view.name}</span>}
    </>
  );
  const finish = () => { setDragging(""); setDrop(undefined); };
  const dragProps = (view: DBView, vertical = false) => ({
    "data-tab-move": view.id,
    "data-drag": view.id === dragging || undefined,
    "data-slot-edge": drop?.id === view.id ? (drop.after ? "after" : "before") : undefined,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const el = event.target as Element;
      const item = event.currentTarget;
      if (!editable || !item.contains(el) || el.closest(".db-tab-arrow") || !item.parentElement) return;
      pointer(event, {
        item, scope: item.parentElement, start: () => setDragging(view.id), finish,
        update: (target, point, commit) => {
          const zone = target?.closest<HTMLElement>("[data-tab-move]");
          const id = zone?.dataset.tabMove;
          if (!id || !zone || id === view.id) { setDrop(undefined); return; }
          const rect = zone.getBoundingClientRect();
          const after = vertical ? point.y >= rect.y + rect.height / 2 :
            (point.x >= rect.x + rect.width / 2) !== (getComputedStyle(zone).direction === "rtl");
          if (commit) onReorder(moveView(ids, view.id, id, after));
          else setDrop(prev => prev?.id === id && prev.after === after ? prev : { id, after });
        },
      });
    },
  });

  return (
    <div ref={strip} className="db-tabs no-scrollbar" role="group" aria-label={zh ? "数据库视图" : "Database views"}>
      <div aria-hidden className="db-tab-measure" ref={measure}>
        {views.map(view => (
          <span key={view.id} data-active={view.id === activeView.id || undefined}>{body(view)}</span>
        ))}
      </div>
      {views.map((view, i) => {
        if (!shown.has(i)) return null;
        const current = view.id === activeView.id;
        const pin=databasePageId && pinKey(databasePageId,view.id);
        const pinned=sidebar && pin && visibleItems(sidebar.tab).includes(pin);
        return (
          <div key={view.id} data-flip-id={view.id} className="db-tab" data-current={current || undefined}
            {...dragProps(view)}
            onContextMenu={event => {
              event.preventDefault();
              if (!current) onSelect(view.id);
              setMenu(view.id);
            }}>
            <button type="button" aria-current={current ? "true" : undefined} aria-label={view.name}
              title={view.name} className="focus-ring u-colors flex items-center gap-1.5"
              onPointerEnter={() => { if (!current) warmView(view.type, editable); }}
              onFocus={() => { if (!current) warmView(view.type, editable); }}
              onKeyDown={event => {
                if (!["ArrowLeft", "ArrowRight"].includes(event.key) || event.metaKey || event.ctrlKey) return;
                const direction = event.key === "ArrowLeft" ? -1 : 1;
                const neighbor = ids[i + direction];
                // Reordering at either edge must never turn into Back/Forward.
                event.preventDefault();
                event.stopPropagation();
                if (!neighbor) return;
                if (event.altKey && editable) onReorder(moveView(ids, view.id, neighbor, direction > 0));
                else {
                  keyboardTarget.current = neighbor;
                  onSelect(neighbor);
                }
              }}
              aria-haspopup={current ? "menu" : undefined} aria-expanded={current ? menu === view.id : undefined}
              onClick={() => {
                keyboardTarget.current = null;
                if (current) setMenu(view.id);
                else onSelect(view.id);
              }}>
              {body(view)}
            </button>
            {current && (
              <DropdownMenu open={menu === view.id} onOpenChange={open => setMenu(open ? view.id : undefined)}>
                <DropdownMenuTrigger asChild>
                  <button type="button" aria-label={t(locale, "dbViewMenu")} title={t(locale, "dbViewMenu")}
                    className="db-tab-arrow focus-ring" tabIndex={-1} />
                </DropdownMenuTrigger>
                <DropdownMenuContent className="db-tab-menu" align="start" sideOffset={3}
                  onCloseAutoFocus={event => {
                    // Let the menu release its focus trap before opening a new
                    // surface. Returning focus to the arrow would close it.
                    const open = nextPanel.current;
                    if (!open) return;
                    nextPanel.current = null;
                    event.preventDefault();
                    open();
                  }}>
                  {editable && <DropdownMenuItem onSelect={() => { nextPanel.current = () => onRename(view); }}>
                    <PencilLine />{t(locale, "rename")}
                  </DropdownMenuItem>}
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger><Paintbrush />{zh ? "显示方式" : "Display as"}</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="db-tab-menu">
                      {modeLabels.map(([mode, label]) => (
                        <DropdownMenuItem key={mode} onSelect={() => changeDisplay(mode)}>
                          {mode === "both" ? <ViewIcon type={view.type} /> : mode === "icon" ? <Shapes /> : <Text />}
                          {label}{display === mode && <Check className="ms-auto" />}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  {editable && <DropdownMenuItem onSelect={() => { nextPanel.current = onEdit; }}>
                    <SlidersHorizontal />{zh ? "编辑视图" : "Edit view"}
                  </DropdownMenuItem>}
                  {source && <div className="db-tab-source">
                    <Layers />{zh ? "数据源" : "Source"}<span className="truncate">{source}</span>
                  </div>}
                  {(!sidebar?.local || (!sidebar.guest && pin)) && <DropdownMenuSeparator />}
                  {!sidebar?.local && <DropdownMenuItem onSelect={() => onCopy(view)}>
                    <Link2 />{zh ? "复制视图链接" : "Copy link to view"}
                  </DropdownMenuItem>}
                  {sidebar && !sidebar.guest && pin && <DropdownMenuItem disabled={sidebar.busy} onSelect={()=>sidebar.pin(pin)}>
                    {pinned ? <PanelLeftClose/> : <PanelLeft/>}
                    {pinned ? (zh ? "从侧边栏移除视图" : "Remove view from sidebar") : (zh ? "将视图添加到侧边栏" : "Add view to sidebar")}
                  </DropdownMenuItem>}
                  {editable && <DropdownMenuSeparator />}
                  {editable && <DropdownMenuItem onSelect={() => onDuplicate(view)}>
                    <Copy />{zh ? "创建视图副本" : "Duplicate view"}
                  </DropdownMenuItem>}
                  {editable && views.length > 1 && <DropdownMenuItem className="text-danger" onSelect={() => { nextPanel.current = () => onRemove(view); }}>
                    <Trash2 />{zh ? "删除视图" : "Delete view"}
                  </DropdownMenuItem>}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        );
      })}
      {overflow.length > 0 && (
        <Popover open={more} onOpenChange={setMore}>
          <PopoverTrigger asChild>
            <button type="button" className="db-more-views focus-ring">
              {zh ? "另 " + overflow.length + " 个" : overflow.length + " more"}<ChevronDown />
            </button>
          </PopoverTrigger>
          <PopoverContent className="db-view-list scrollbar-thin" aria-label={zh ? "所有视图" : "All views"}>
            {views.map(view => (
              <button type="button" key={view.id} className="focus-ring" {...dragProps(view, true)}
                onPointerEnter={() => warmView(view.type, editable)}
                onFocus={() => warmView(view.type, editable)}
                onClick={() => { keyboardTarget.current = null; onSelect(view.id); setMore(false); }}>
                <ViewIcon type={view.type} /><span className="truncate">{view.name}</span>
                {activeView.id === view.id && <Check className="ms-auto" />}
              </button>
            ))}
          </PopoverContent>
        </Popover>
      )}
      {editable && <NewView locale={locale} views={views} sourcePicker={sourcePicker} onAdd={onAdd} />}
      <span className="sr-only" aria-live="polite">{rowCount} {t(locale, "rowsUnit")}</span>
    </div>
  );
}

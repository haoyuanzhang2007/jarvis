"use client";
import Link from "next/link";
import { useLayoutEffect, useEffect, useState, useRef, type CSSProperties } from "react";
import {
  Eye,
  EyeOff,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Save,
  Settings,
} from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import {
  Popover,
  PopoverAnchor,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { TabIdentity } from "./tab-identity";
import { toast } from "sonner";
import { useSlotMove } from "@/components/database/use-pointer-move";
import { useFlipList } from "@/lib/layout-shift";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { desktopLabel } from "@/lib/desktop-locale";
import { t } from "@/lib/i18n";
import {
  MAX_SIDEBAR_TABS,
  sidebarTabNumber,
  MAX_SIDEBAR_PRESETS,
  addSidebarTab,
  blankSidebarTab,
  fromPreset,
  moveSidebarRow,
  removeSidebarTab,
  replaceSidebarTab,
  type SidebarTab,
} from "@/lib/sidebar-tabs";
import { ICONS, tabName } from "./tab-content";
import { useSidebarEditor } from "./sidebar-context";

export function SidebarTabStrip({ onReveal, onHome }: {
  onReveal?: () => void;
  onHome: () => void;
}) {
  const {
    layout,
    tab,
    activate,
    customizing,
    locale,
    admin,
    presets,
    presetsRevision,
    edit,
    savePresets,
    workspace,
    customize,
    busy,
  } = useSidebarEditor();
  const [menu, setMenu] = useState<string>();
  const [renaming, setRenaming] = useState<SidebarTab>();
  const pendingRename = useRef<SidebarTab | undefined>(undefined);
  const [picker, setPicker] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const { tabs } = layout;
  const ids = tabs.map((item) => item.id);
  const missing = presets.filter((p) => !ids.includes(p.id));
  const label = (name: string) => desktopLabel(locale, name);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const next = tabs[sidebarTabNumber(e)];
      if (
        !next ||
        e.defaultPrevented ||
        document.querySelector(
          '[role="dialog"][data-state="open"],[role="menu"][data-state="open"]',
        )
      )
        return;
      e.preventDefault();
      e.stopPropagation();
      activate(next.id);
      if (next.id === "home" && !customizing) onHome();
      else onReveal?.();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [activate, customizing, onHome, onReveal, tabs]);
  const move = (from: string, to: string) =>
    edit({
      ...layout,
      tabs: moveSidebarRow(tabs, ids.indexOf(from), ids.indexOf(to)),
    });
  const { grab, drag, over } = useSlotMove(strip, "[data-mode]", ids, move);
  useFlipList(strip, [ids.join(",")]);
  // Measure only the unwrapped active name. Its width is independent of the
  // animated tracks, even on the first frame of a reversed transition.
  const activeLabel = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const label = activeLabel.current;
    const root = strip.current;
    if (!label || !root) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.borderBoxSize?.[0]?.inlineSize ?? label.offsetWidth;
      root.style.setProperty("--mode-label", `${width}px`);
    });
    observer.observe(label);
    return () => observer.disconnect();
  }, [tab.id]);

  const focusSelected = () =>
    requestAnimationFrame(() =>
      strip.current
        ?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
        ?.focus(),
    );
  function add(newTab: SidebarTab, rename = false) {
    edit(addSidebarTab(layout, newTab));
    activate(newTab.id);
    setPicker(false);
    if (rename) setRenaming(newTab);
  }
  function finishName() {
    if (!renaming) return;
    const name = renaming.name.trim();
    if (name && (name !== tab.name || renaming.icon !== tab.icon)) {
      edit(replaceSidebarTab(layout, { ...renaming, name }));
    } else if (!name) toast.error(label("Give your tab a name"));
    setRenaming(undefined);
  }
  const options = [
    { id: "", name: label("Blank tab"), icon: "folder" as const },
    ...missing,
  ].filter((p) =>
    tabName(p, locale)
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
  );
  const pick = (id: string) => {
    const entry = missing.find((p) => p.id === id);
    if (entry) add(fromPreset(entry, false));
    else if (!id)
      add(blankSidebarTab(crypto.randomUUID(), label("New tab")), true);
  };
  const remove = (id: string) => {
    const next = removeSidebarTab(layout, id, presets);
    if (tab.id === id) activate(next.tabs[Math.max(0, ids.indexOf(id) - 1)].id);
    edit(next);
  };
  const preset = presets.find((p) => p.id === tab.id);
  const saveAsPreset = async () => {
    const next = {
      id: tab.id,
      icon: tab.icon,
      name: tab.name,
      items: tab.items,
      hidden: tab.hidden,
      ...(tab.sections ? { sections: tab.sections } : {}),
      primary: false,
    };
    if (await savePresets([...presets, next], presetsRevision))
      toast.success(label("Saved as an optional preset"));
  };
  return (
    <div className="sidebar-strip">
      <div
        ref={strip}
        role="tablist"
        aria-label={t(locale, "sidebarNavigation")}
        className="sidebar-tabs"
        style={{
          "--mode-index": Math.max(0, ids.indexOf(tab.id)),
          "--mode-count": tabs.length,
          // Animate all labels as one track list, even when a switch is interrupted.
          gridTemplateColumns: tabs.map((item) =>
            `var(--mode-icon-track) minmax(0, ${item.id === tab.id ? 1 : 0}fr)`
          ).join(" "),
        } as CSSProperties}
        data-size={tabs.length}
        data-hide-names={layout.hideNames || undefined}
        data-edit={customizing || undefined}
      >
        {tabs.map((item, i) => {
          const Icon = ICONS[item.icon];
          const name = tabName(item, locale);
          const current = tab.id === item.id;
          // Identify the built-in Home by id, even if renamed, moved or
          // given a different icon. Custom tabs can also use the house icon.
          const home = item.id === "home" && !customizing;
          const open = () => {
            activate(item.id);
            setMenu(item.id);
          };
          return (
            <div
              role="presentation"
              className="sidebar-mode-slot"
              key={item.id}
              data-flip-id={item.id}
              data-mode={item.id}
              data-drag={item.id === drag || undefined}
              data-over={
                item.id === over
                  ? i > ids.indexOf(drag)
                    ? "right"
                    : "left"
                  : undefined
              }
            >
              <Tooltip
                className="sidebar-hint"
                disableHoverableContent
                label={
                  <>
                    {home ? label("Open Home") : name}
                    <span className="ms-1.5 opacity-70">⌃{i + 1}</span>
                  </>
                }
                delayDuration={450}
              >
                <button
                  type="button"
                  className="focus-ring sidebar-mode"
                  role="tab"
                  id={"sidebar-tab-" + item.id}
                  aria-controls={
                    current ? "sidebar-panel-" + item.id : undefined
                  }
                  aria-label={name || label("Tab name")}
                  aria-selected={current}
                  tabIndex={current ? 0 : -1}
                  aria-haspopup="menu"
                  onPointerDown={(e) => {
                    if (!busy && customizing) grab(e, item.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    open();
                  }}
                  onClick={() => {
                    if (!home) return current ? open() : activate(item.id);
                    setMenu(undefined);
                    if (!current) activate(item.id);
                    onHome();
                  }}
                  onKeyDown={(e) => {
                    if (
                      e.key === "ArrowDown" ||
                      e.key === "ContextMenu" ||
                      (e.shiftKey && e.key === "F10")
                    ) {
                      e.preventDefault();
                      open();
                      return;
                    }
                    if (
                      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                        e.key,
                      )
                    )
                      return;
                    e.preventDefault();
                    e.stopPropagation();
                    const step = e.key === "ArrowRight" ? 1 : -1;
                    const target =
                      e.key === "Home"
                        ? 0
                        : e.key === "End"
                          ? ids.length - 1
                          : i + step;
                    if (e.altKey && customizing) {
                      if (ids[target]) move(item.id, ids[target]);
                    } else activate(ids[(target + ids.length) % ids.length]);
                    focusSelected();
                  }}
                >
                  {item.icon === "home" ? (
                    <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden>
                      <path
                        d="M3 8.5V3a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1l2.7-2.45a1.95 1.95 0 0 1 2.6 0l7.4 6.87a.95.95 0 0 1-.65 1.64h-1v7.2c0 .52-.43.94-.95.94h-4.7v-6H8.6v6H3.9a.94.94 0 0 1-.95-.94v-7.2h-1a.95.95 0 0 1-.65-1.64L3 6.84Z"
                        transform="translate(20 0) scale(-1 1)"
                      />
                    </svg>
                  ) : item.icon === "meetings" ? (
                    <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden>
                      <path
                        fillRule="evenodd"
                        d="M5 1.5h2V4h6V1.5h2V4h2.4c.6 0 1.1.5 1.1 1.1v12.3c0 .6-.5 1.1-1.1 1.1H2.6c-.6 0-1.1-.5-1.1-1.1V5.1C1.5 4.5 2 4 2.6 4H5V1.5ZM3.5 9.5v7h13v-7Z"
                      />
                    </svg>
                  ) : (
                    <Icon aria-hidden />
                  )}
                  <span>
                    {current && (
                      <span ref={activeLabel} aria-hidden className="sidebar-mode-measure">
                        {name || label("Tab name")}
                      </span>
                    )}
                    <span className="truncate">
                      {name || label("Tab name")}
                    </span>
                  </span>
                </button>
              </Tooltip>
              {renaming?.id === item.id && (
                <Popover
                  open
                  onOpenChange={(value) => {
                    if (!value) finishName();
                  }}
                >
                  <PopoverAnchor asChild>
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-0"
                    />
                  </PopoverAnchor>
                  <PopoverContent
                    className="side-tab-rename"
                    align="start"
                    sideOffset={4}
                    aria-label={label("Rename")}
                    onOpenAutoFocus={(e) => {
                      e.preventDefault();
                      (e.currentTarget as HTMLElement)
                        .querySelector("input")
                        ?.select();
                    }}
                    onEscapeKeyDown={(e) => {
                      e.preventDefault();
                      setRenaming(undefined);
                    }}
                    onCloseAutoFocus={(e) => {
                      e.preventDefault();
                      focusSelected();
                    }}
                    onKeyDown={(event) => {
                      if (
                        event.key === "Enter" &&
                        !event.nativeEvent.isComposing &&
                        event.target instanceof HTMLInputElement
                      ) {
                        event.preventDefault();
                        finishName();
                      }
                    }}
                  >
                    <TabIdentity tab={renaming} onChange={setRenaming} />
                  </PopoverContent>
                </Popover>
              )}
              {current && (
                <DropdownMenu
                  open={menu === item.id}
                  onOpenChange={(value) => setMenu(value ? item.id : undefined)}
                >
                  <DropdownMenuTrigger asChild id={"sidebar-menu-anchor-" + item.id}>
                    <span
                      tabIndex={-1}
                      aria-hidden
                      className="pointer-events-none absolute inset-0"
                    />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    className="side-options"
                    sideOffset={4}
                    align="start"
                    aria-labelledby={"sidebar-tab-" + item.id}
                    onCloseAutoFocus={(e) => {
                      e.preventDefault();
                      const pending = pendingRename.current;
                      if (pending) {
                        pendingRename.current = undefined;
                        setRenaming(pending);
                      } else focusSelected();
                    }}
                  >
                    <DropdownMenuItem
                      disabled={busy}
                      onSelect={() => {
                        pendingRename.current = item;
                      }}
                    >
                      <Pencil />
                      {label("Rename")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={tabs.length === 1 || busy}
                      onSelect={() => remove(item.id)}
                    >
                      <Trash2 />
                      {label("Delete tab")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {preset && (
                      <DropdownMenuLabel>
                        {tabName(preset, locale)}
                        {locale.startsWith("zh") ? " 预设" : " preset"}
                      </DropdownMenuLabel>
                    )}
                    {!customizing &&
                      admin &&
                      !preset &&
                      !tab.items.some((id) => id.startsWith("thread/")) && (
                        <DropdownMenuItem
                          onSelect={() => void saveAsPreset()}
                          disabled={
                            busy || presets.length >= MAX_SIDEBAR_PRESETS
                          }
                        >
                          <Save />
                          {label("Save as preset")}
                        </DropdownMenuItem>
                      )}
                    {!customizing && admin && (
                      <DropdownMenuItem asChild>
                        <Link
                          href={"/w/" + workspace.slug + "/settings/sidebar"}
                        >
                          <Settings />
                          {label("Manage preset")}
                        </Link>
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem
                      disabled={busy}
                      onSelect={() =>
                        edit(
                          replaceSidebarTab(
                            layout,
                            preset
                              ? fromPreset(preset, false)
                              : blankSidebarTab(tab.id, tab.name),
                            false,
                          ),
                        )
                      }
                    >
                      <RotateCcw />
                      {label("Reset tab")}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      disabled={busy}
                      onSelect={() =>
                        edit({ ...layout, hideNames: !layout.hideNames })
                      }
                    >
                      {layout.hideNames ? <Eye /> : <EyeOff />}
                      {label(
                        layout.hideNames ? "Show tab names" : "Hide tab names",
                      )}
                    </DropdownMenuItem>
                    {!customizing && (
                      <DropdownMenuItem onSelect={customize} disabled={busy}>
                        <SlidersHorizontal />
                        {t(locale, "customizeSidebar")}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          );
        })}
      </div>
      {customizing && (
        <Popover
          open={picker}
          onOpenChange={(v) => {
            setPicker(v);
            setQuery("");
            setSelected(0);
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              className="shell-icon focus-ring shrink-0"
              disabled={tabs.length >= MAX_SIDEBAR_TABS || busy}
              aria-label={label("Add tab")}
              title={label(
                tabs.length >= MAX_SIDEBAR_TABS
                  ? "You can have up to 6 tabs"
                  : "Add tab",
              )}
            >
              <Plus />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="side-picker side-preset-picker"
            aria-label={label("Add tab")}
            onCloseAutoFocus={(e) => e.preventDefault()}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              search.current?.focus();
            }}
          >
            <input
              ref={search}
              value={query}
              placeholder={label("Search presets…")}
              aria-label={label("Search presets")}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelected(0);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || !options.length) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  pick(options[selected].id);
                } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                  e.preventDefault();
                  const index =
                    (selected +
                      options.length +
                      (e.key === "ArrowUp" ? -1 : 1)) %
                    options.length;
                  setSelected(index);
                  e.currentTarget.parentElement
                    ?.querySelectorAll("button")
                    [index]?.scrollIntoView({ block: "nearest" });
                }
              }}
            />
            <div className="scrollbar-thin side-picker-list">
              {options.map((entry, i) => {
                const Icon = entry.id ? ICONS[entry.icon] : Plus;
                return (
                  <button
                    type="button"
                    key={entry.id}
                    data-active={selected === i || undefined}
                    onPointerMove={() => setSelected(i)}
                    onClick={() => pick(entry.id)}
                  >
                    <Icon />
                    <span className="truncate">{tabName(entry, locale)}</span>
                  </button>
                );
              })}
              {!options.length && <p>{label("No results")}</p>}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

export function SidebarFinish() {
  const { busy, layout, locale, activate, done } = useSidebarEditor();
  const label = (name: string) => desktopLabel(locale, name);
  const save = () => {
    const missing = layout.tabs.find((tab) => !tab.name.trim());
    if (missing) {
      activate(missing.id);
      toast.error(label("Give your tab a name"));
      return;
    }
    void done();
  };
  return (
    <div className="sidebar-finish">
      <button
        type="button"
        disabled={busy}
        className="focus-ring u-colors"
        onClick={save}
      >
        {label("Done")}
      </button>
    </div>
  );
}

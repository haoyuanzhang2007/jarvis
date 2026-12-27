"use client";

import { useRef, useState, type PointerEvent } from "react";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  Eye,
  Copy,
  Ellipsis,
  GripVertical,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePointerMove } from "@/components/database/use-pointer-move";
import { useFlipList } from "@/lib/layout-shift";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  BUILT_IN_TABS,
  blankSidebarTab,
  movePreset,
  MAX_SIDEBAR_TABS,
  MAX_SIDEBAR_PRESETS,
  parseTab,
  type SidebarPreset,
} from "@/lib/sidebar-tabs";
import { usePresetEdits, useSidebarEditor } from "./sidebar-context";
import { TabIdentity } from "./tab-identity";
import { PresetPreview } from "./preset-preview";
import { SidebarTabEditor } from "./tab-editor";
import { ICONS, tabName } from "./tab-content";

type Location = { primary: boolean; target?: string; after?: boolean };
function builtin(tab: SidebarPreset) {
  return BUILT_IN_TABS.some((p) => p.id === tab.id);
}

export function SidebarPresets() {
  const { locale, presets, presetsRevision, savePresets, busy } =
    useSidebarEditor();
  const t = (name: string) => desktopLabel(locale, name);
  const { changes, setChanges, selected, select } = usePresetEdits();
  const [preview, showPreview] = useState(false);
  const card = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<string>();
  const [over, setOver] = useState<Location>();
  const root = useRef<HTMLDivElement>(null);
  const begin = usePointerMove();
  const { list, removed, base } = changes ?? {
    list: presets,
    removed: [],
    base: presetsRevision,
  };
  const editing = list.find((item) => item.id === selected) ?? list[0];
  const fixed = builtin(editing);
  const zh = locale.startsWith("zh");
  const invalid = list.find((item) => !parseTab(item));
  const count = list.filter((p) => p.primary).length;
  const full = list.length + removed.length >= MAX_SIDEBAR_PRESETS;
  const update = (items: SidebarPreset[], deleted = removed) =>
    setChanges({ list: items, removed: deleted, base });
  const error = (primary: boolean) =>
    toast.error(
      t(
        primary
          ? "You can have up to 6 default presets"
          : "Keep at least one default preset",
      ),
    );
  useFlipList(root, [
    !!changes,
    list.map((p) => p.id + Number(p.primary)).join(","),
  ]);

  function place(id: string, { primary, target, after }: Location) {
    if (id === target) return;
    const next = movePreset(list, id, primary, target, after);
    if (next === list) {
      error(primary);
      return;
    }
    update(next);
  }
  function reorder(e: PointerEvent<HTMLButtonElement>, preset: SidebarPreset) {
    const item = e.currentTarget.closest<HTMLElement>("[data-preset]");
    if (!root.current || !item || busy) return;
    begin(e, {
      item,
      scope: root.current,
      start: () => setDrag(preset.id),
      finish: () => {
        setDrag(undefined);
        setOver(undefined);
      },
      update: (target, point, commit) => {
        const box = target?.closest<HTMLElement>("[data-preset-group]");
        const row = target?.closest<HTMLElement>("[data-preset]");
        if (!box || row === item) {
          setOver(undefined);
          return;
        }
        const rect = row?.getBoundingClientRect();
        const to = {
          primary: box.dataset.presetGroup === "default",
          target: row?.dataset.preset,
          after: !!rect && point.y > rect.top + rect.height / 2,
        };
        if (commit) place(preset.id, to);
        else
          setOver((current) =>
            current &&
            current.primary === to.primary &&
            current.target === to.target &&
            current.after === to.after
              ? current
              : to,
          );
      },
    });
  }
  function remove(p: SidebarPreset) {
    if (builtin(p)) return;
    if (p.primary && count === 1) {
      error(false);
      return;
    }
    if (p.id === editing.id) {
      select(undefined);
      showPreview(false);
    }
    update(
      list.filter((x) => x.id !== p.id),
      [p, ...removed],
    );
  }
  function restore(p: SidebarPreset) {
    const next = [
      ...list,
      { ...p, primary: p.primary && count < MAX_SIDEBAR_TABS },
    ].sort((a, b) => Number(b.primary) - Number(a.primary));
    update(
      next,
      removed.filter((x) => x.id !== p.id),
    );
  }

  function choose(
    preset: SidebarPreset,
    mode: "focus" | "preview" | "select" = "select",
  ) {
    select(preset.id);
    showPreview(mode === "preview");
    if (mode === "focus")
      requestAnimationFrame(() => {
        const input = card.current?.querySelector<HTMLInputElement>(
          ".sidebar-editor-name input",
        );
        if (input && !input.readOnly) {
          input.focus({ preventScroll: true });
          input.select();
        }
        root.current
          ?.querySelector('[data-preset="' + preset.id + '"]')
          ?.scrollIntoView({ block: "nearest" });
      });
  }
  function add(source?: SidebarPreset) {
    if (full || busy) return;
    const prefix = source
      ? tabName(source, locale).slice(0, 30) + " " + t("copy")
      : t("New tab");
    const taken = new Set(list.map((entry) => tabName(entry, locale)));
    let name = prefix;
    for (let n = 2; taken.has(name); n++) name = prefix + " " + n;
    const id = crypto.randomUUID();
    const draft = {
      ...(source ?? blankSidebarTab(id, name)),
      name,
      id,
      primary: false,
    };
    update([...list, draft]);
    choose(draft, "focus");
  }
  function change(next: SidebarPreset) {
    if (fixed || busy) return;
    update(list.map((item) => (item.id === next.id ? next : item)));
  }
  async function save() {
    if (invalid) {
      choose(invalid, "focus");
      toast.error(t("Give your tab a name"));
      return;
    }
    if (await savePresets(list, base)) {
      setChanges(undefined);
      toast.success(t("Sidebar presets saved"));
    }
  }
  const editorProps = {
    tab: editing,
    readOnly: fixed,
    onChange: (next: SidebarPreset | Omit<SidebarPreset, "primary">) =>
      change({ ...next, primary: editing.primary }),
  };
  const name = tabName(editing, locale);
  const dirty = !!changes;
  const builtInLabel = zh ? "由 Jarvis 创建" : "Created by Jarvis";
  const customLabel = zh ? "由你创建" : "Created by you";
  return (
    <div
      className="settings-page preset-settings"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.defaultPrevented) return;
        if (
          event.key === "Enter" && (event.metaKey || event.ctrlKey) &&
          !event.altKey && !event.shiftKey && changes && !busy && base === presetsRevision
        ) {
          event.preventDefault();
          event.stopPropagation();
          void save();
        }
      }}
    >
      <header className="settings-intro">
        <h1>{t("Sidebar")}</h1>
        <p>{t("Choose what appears in the sidebar and how it behaves")}</p>
      </header>
      <div className="preset-toolbar" data-setting="presets">
        <h2>{t("Tab presets")}</h2>
        <button
          type="button"
          disabled={busy || full}
          className="preset-button focus-ring"
          onClick={() => add()}
        >
          {t("New tab")}
        </button>
      </div>
      <div className="preset-columns" data-dirty={dirty || undefined}>
        <div className="preset-list" ref={root}>
          {[true, false].map((primary) => {
            const group = list.filter((p) => p.primary === primary);
            return (
              <section
                className="preset-group"
                key={String(primary)}
                data-preset-group={primary ? "default" : "optional"}
                data-target={
                  (over?.primary === primary && !over.target) || undefined
                }
              >
                <h3>{t(primary ? "Default tabs" : "Optional tabs")}</h3>
                {!group.length && (
                  <p className="preset-empty">
                    {t("No optional presets created")}
                  </p>
                )}
                {group.map((p, index) => {
                  const Icon = ICONS[p.icon],
                    title = tabName(p, locale) || t("Untitled"),
                    stock = builtin(p);
                  const locked = primary
                    ? count === 1
                    : count >= MAX_SIDEBAR_TABS;
                  const options = t("Preset options") + " " + title;
                  const status = t(primary ? "Default" : "Optional");
                  const targetPrimary = !primary;
                  const toggle = () => place(p.id, { primary: targetPrimary });
                  return (
                    <div
                      key={p.id}
                      className="preset-row"
                      data-flip-id={p.id}
                      data-preset={p.id}
                      data-selected={editing.id === p.id || undefined}
                      data-over={
                        over?.target === p.id
                          ? over.after
                            ? "bottom"
                            : "top"
                          : undefined
                      }
                      data-drag={p.id === drag || undefined}
                    >
                      <button
                        type="button"
                        className="sidebar-grip focus-ring"
                        aria-label={t("Reorder") + " " + title}
                        title={t("Drag or use the arrow keys to reorder")}
                        onPointerDown={(e) => reorder(e, p)}
                        disabled={busy}
                        onKeyDown={(e) => {
                          if (
                            !["ArrowDown", "ArrowUp", "Home", "End"].includes(
                              e.key,
                            )
                          )
                            return;
                          e.preventDefault();
                          e.stopPropagation();
                          const to =
                            e.key === "Home"
                              ? 0
                              : e.key === "End"
                                ? group.length - 1
                                : index + (e.key === "ArrowDown" ? 1 : -1);
                          if (group[to])
                            place(p.id, {
                              primary,
                              target: group[to].id,
                              after: to > index,
                            });
                          const grip = e.currentTarget;
                          requestAnimationFrame(() =>
                            grip.scrollIntoView({ block: "nearest" }),
                          );
                        }}
                      >
                        <GripVertical size={15} />
                      </button>
                      <button
                        type="button"
                        className="preset-detail focus-ring"
                        aria-controls="sidebar-preset-card"
                        disabled={busy}
                        onClick={() => choose(p)}
                        aria-pressed={p.id === editing.id}
                        aria-label={title}
                        onKeyDown={(e) => {
                          if (
                            !["ArrowDown", "ArrowUp", "Home", "End"].includes(
                              e.key,
                            )
                          )
                            return;
                          e.preventDefault();
                          e.stopPropagation();
                          const order = [
                            ...list.filter((a) => a.primary),
                            ...list.filter((a) => !a.primary),
                          ];
                          const i =
                            e.key === "Home"
                              ? 0
                              : e.key === "End"
                                ? order.length - 1
                                : order.indexOf(p) +
                                  (e.key === "ArrowDown" ? 1 : -1);
                          if (order[i]) {
                            choose(order[i]);
                            root.current
                              ?.querySelector<HTMLButtonElement>(
                                '[data-preset="' +
                                  order[i].id +
                                  '"] .preset-detail',
                              )
                              ?.focus();
                          }
                        }}
                      >
                        <Icon size={19} aria-hidden />
                        <span>
                          <span className="truncate">{title}</span>
                          <small>{stock ? builtInLabel : customLabel}</small>
                        </span>
                      </button>
                      <DropdownMenu onOpenChange={open=>{if(open)choose(p)}}>
                        <DropdownMenuTrigger asChild>
                          <button
                            className="preset-status focus-ring"
                            disabled={busy}
                            data-default={primary || undefined}
                            aria-label={title + " · " + status}
                          >
                            {status}
                            <ChevronDown size={13} />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          className="preset-status-menu"
                          align="end"
                          sideOffset={5}
                          aria-label={title}
                        >
                          {[true, false].map((isDefault) => (
                            <DropdownMenuItem
                              key={String(isDefault)}
                              disabled={locked && primary !== isDefault}
                              onSelect={() => {
                                if (isDefault !== primary) toggle();
                              }}
                            >
                              <span>
                                {t(isDefault ? "Default" : "Optional")}
                                <small>
                                  {isDefault
                                    ? t("Show this tab by default")
                                    : t("Available in Customize sidebar")}
                                </small>
                              </span>
                              {primary === isDefault && <Check size={16} />}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                      <DropdownMenu onOpenChange={open=>{if(open)choose(p)}}>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={options}
                            className="shell-icon focus-ring"
                          >
                            <Ellipsis />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                          <DropdownMenuItem
                            onSelect={() => choose(p, "preview")}
                          >
                            <Eye />
                            {t("Preview")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            disabled={full}
                            onSelect={() => add(p)}
                          >
                            <Copy />
                            {t("Duplicate")}
                          </DropdownMenuItem>
                          <DropdownMenuItem disabled={locked} onSelect={toggle}>
                            {primary ? <ArrowDown /> : <ArrowUp />}
                            {t(
                              primary ? "Move to Optional" : "Move to Default",
                            )}
                          </DropdownMenuItem>
                          {!stock && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                disabled={primary && locked}
                                className="text-danger"
                                onSelect={() => remove(p)}
                              >
                                <Trash2 />
                                {t("Delete preset")}
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  );
                })}
              </section>
            );
          })}
          {!!removed.length && (
            <section className="preset-group">
              <h3>{t("Deleted")}</h3>
              {removed.map((p) => (
                <div className="preset-deleted" key={p.id}>
                  <span className="truncate">{p.name || t("Untitled")}</span>
                  <button
                    className="preset-button focus-ring"
                    disabled={busy}
                    onClick={() => restore(p)}
                  >
                    <RotateCcw />
                    {t("Restore")}
                  </button>
                </div>
              ))}
            </section>
          )}
          {changes && (
            <div className="preset-save animate-fade">
              {(base !== presetsRevision || invalid) && (
                <span role="alert" className="text-xs text-danger">
                  {t(
                    base !== presetsRevision
                      ? "Presets changed. Cancel to load the latest version."
                      : "Give your tab a name",
                  )}
                </span>
              )}
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setChanges(undefined);
                  showPreview(false);
                }}
              >
                {t("Cancel")}
              </Button>
              <Button
                size="sm"
                loading={busy}
                aria-keyshortcuts="Meta+Enter Control+Enter"
                disabled={base !== presetsRevision || !!invalid}
                onClick={() => void save()}
              >
                {t("Save changes")}
              </Button>
            </div>
          )}
        </div>
        <aside
          id="sidebar-preset-card"
          ref={card}
          className="preset-card"
          aria-label={name || t("New tab")}
          data-fixed={fixed || undefined}
        >
          <div key={editing.id} className="preset-card-inner">
            {preview ? (
              <PresetPreview tab={editing} />
            ) : (
              <>
                <div className="preset-identity">
                  <TabIdentity {...editorProps} />
                  <button
                    type="button"
                    className="shell-icon focus-ring"
                    disabled={busy || full}
                    title={t("Duplicate")}
                    aria-label={t("Duplicate")}
                    onClick={() => add(editing)}
                  >
                    <Copy />
                  </button>
                </div>
                {fixed && (
                  <p className="preset-readonly">
                    {t("Jarvis presets can’t be edited.")}
                  </p>
                )}
                <div className="preset-items scrollbar-thin">
                  <SidebarTabEditor preset hideIdentity {...editorProps} />
                </div>
              </>
            )}
          </div>
          <button
            className="preset-preview-button preset-button focus-ring"
            type="button"
            aria-pressed={preview}
            onClick={() => showPreview(!preview)}
          >
            {t(preview ? "Back" : "Preview")}
          </button>
        </aside>
      </div>
    </div>
  );
}

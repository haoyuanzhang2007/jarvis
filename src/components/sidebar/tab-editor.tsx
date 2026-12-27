"use client";

import {
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  GripVertical,
  MessageCircle,
  Plus,
  Table2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useSlotMove } from "@/components/database/use-pointer-move";
import { useFlipList } from "@/lib/layout-shift";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  addSidebarRow,
  allowedInSidebar,
  isSection,
  reorderItems,
  setShortcut,
  visibleItems,
  type SidebarTab,
} from "@/lib/sidebar-tabs";
import { PageGlyph } from "@/components/page-glyph";
import { useSidebarEditor } from "./sidebar-context";
import { sidebarItem } from "./tab-content";
import { SidebarItemOptions } from "./item-options";
import { TabIdentity } from "./tab-identity";

type Props = {
  tab: SidebarTab;
  onChange: (next: SidebarTab) => void;
  readOnly?: boolean;
  preset?: boolean;
  hideIdentity?: boolean;
};
type Choice = {
  id: string;
  label: string;
  detail?: string;
  glyph: ReactNode;
  group?: string;
  children?: boolean;
};
const shortcuts = [
  ["Create", "newPage", "newChat", "newMeeting", "newDatabase"],
  [
    "Go to",
    "page",
    "thread",
    "settings",
    "library",
    "meetings",
    "skills",
    "tasks",
    "templates",
    "projects",
    "home",
    "trash",
  ],
];
const sections = [
  [
    "Pages",
    "favorites",
    "recents",
    "private",
    "teamspaces",
    "rows",
    "subpages",
  ],
  ["Chats", "pinnedChats", "chats", "agents"],
  ["Meetings", "agenda", "meetingNotes"],
  ["Advanced", "homeLinks"],
];

function AddItem({
  tab,
  onChange,
  section,
  preset,
}: Props & { section: boolean }) {
  const { local, pages, threads, guest, hasTeamspaces, workspace, locale, busy } =
    useSidebarEditor();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const uid = useId();
  const t = (key: string) => desktopLabel(locale, key);
  const shown = new Set(visibleItems(tab));
  const hint =
    mode === "thread"
      ? t("Search chats…")
      : mode === "rows"
        ? t("Search database views…")
        : mode
          ? t("Search for a page")
          : t(section ? "Search sections…" : "Search shortcuts…");
  const name = t(section ? "Add section" : "Add shortcut");
  const choices: Choice[] = [];
  const term = search.trim().toLocaleLowerCase();
  const push = (choice: Choice) => {
    if (
      !shown.has(choice.id) &&
      (!term ||
        (choice.label + " " + (choice.detail || ""))
          .toLocaleLowerCase()
          .includes(term))
    )
      choices.push(choice);
  };
  if (open) {
    if (!mode) {
      for (const [title, ...items] of section ? sections : shortcuts)
        for (const id of items) {
          if (
            (id === "teamspaces" && !hasTeamspaces && !preset) ||
            (preset && id === "thread") ||
            (!allowedInSidebar(id, guest) && id !== "page")
          )
            continue;
          const group = t(title);
          if (id === "page")
            push({
              id,
              label: t("Page"),
              group,
              glyph: <FileText />,
              children: true,
            });
          else if (id === "thread")
            push({
              id,
              label: t("Chat thread"),
              group,
              glyph: <MessageCircle />,
              children: true,
            });
          else if (id === "rows")
            push({
              id,
              label: t("Database view"),
              group,
              glyph: <Table2 />,
              children: true,
            });
          else {
            const item = sidebarItem(id, pages, workspace.slug, locale, threads, local);
            push({
              id,
              group,
              label: item.label,
              glyph: item.glyph,
              children: id === "newPage",
            });
          }
        }
    } else if (mode === "thread") {
      for (const thread of threads)
        push({
          id: "thread/" + thread.id,
          label: thread.title || t("New chat"),
          glyph: <MessageCircle />,
        });
    } else {
      if (mode === "newPage")
        push({ id: "newPage", label: t(local ? "Pages" : "Private"), glyph: <Plus /> });
      for (const page of pages.values()) {
        const title = page.title || t("Untitled");
        if (mode === "rows") {
          for (const view of page.views ?? [])
            push({
              id: "rows/" + page.id + "/" + view.id,
              label: view.name,
              detail: title,
              glyph: <Table2 />,
            });
        } else if (mode !== "newPage" || page.type === "PAGE") {
          push({
            id: mode + "/" + page.id,
            label: title,
            glyph: <PageGlyph type={page.type} icon={page.icon} />,
          });
        }
        if (choices.length >= 100) break;
      }
    }
  }
  function changeMode(next: string) {
    setMode(next);
    setSearch("");
    setIndex(0);
    list.current?.scrollTo(0, 0);
    input.current?.focus();
  }
  function choose(choice: Choice) {
    if (choice.children) {
      changeMode(choice.id);
      return;
    }
    const next = addSidebarRow(tab, choice.id);
    if (next === tab) {
      toast.error(
        t(
          choice.id.startsWith("rows/")
            ? "You can pin up to 3 views per tab"
            : "This tab can't accept another item",
        ),
      );
      return;
    }
    onChange(next);
    setOpen(false);
  }
  function key(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if ((e.key === "ArrowLeft" || e.key === "Backspace") && mode && !search) {
      e.preventDefault();
      changeMode("");
      return;
    }
    if (!choices.length) return;
    if (
      e.key === "Enter" ||
      (e.key === "ArrowRight" &&
        choices[index]?.children &&
        e.currentTarget.selectionEnd === search.length)
    ) {
      e.preventDefault();
      if (choices[index]) choose(choices[index]);
      return;
    }
    if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    const next =
      (index + choices.length + (e.key === "ArrowDown" ? 1 : -1)) %
      choices.length;
    setIndex(next);
    list.current
      ?.querySelectorAll<HTMLElement>("[role=option]")
      [next]?.scrollIntoView({ block: "nearest" });
  }
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        if (value) changeMode("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={busy}
          className="sidebar-action side-add focus-ring u-colors"
        >
          <Plus />
          {name}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="right"
        sideOffset={4}
        align="start"
        className="side-picker"
        aria-label={name}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          input.current?.focus();
        }}
        onEscapeKeyDown={(e) => {
          if (mode) {
            e.preventDefault();
            changeMode("");
          }
        }}
      >
        <div className="side-picker-search">
          {mode && (
            <button
              type="button"
              aria-label={t("Back")}
              onClick={() => changeMode("")}
            >
              <ChevronLeft />
            </button>
          )}
          <input
            ref={input}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded
            aria-controls={uid}
            aria-activedescendant={
              choices[index] ? uid + "-" + index : undefined
            }
            aria-label={hint}
            placeholder={hint}
            value={search}
            onKeyDown={key}
            onChange={(e) => {
              setSearch(e.target.value);
              setIndex(0);
              list.current?.scrollTo(0, 0);
            }}
          />
        </div>
        <div
          id={uid}
          role="listbox"
          aria-label={name}
          className="side-picker-list scrollbar-thin"
          ref={list}
        >
          {choices.map((item, i) => (
            <div key={item.id} role="presentation">
              {item.group && item.group !== choices[i - 1]?.group && (
                <div className="side-caption" role="presentation">
                  {item.group}
                </div>
              )}
              <button
                type="button"
                id={uid + "-" + i}
                role="option"
                tabIndex={-1}
                aria-selected={i === index}
                data-active={i === index || undefined}
                onClick={() => choose(item)}
                onPointerMove={() => {
                  if (i !== index) setIndex(i);
                }}
              >
                {item.glyph}
                <span className="truncate">{item.label}</span>
                {item.detail && (
                  <small className="truncate">{item.detail}</small>
                )}
                {item.children && <ChevronRight className="ms-auto" />}
              </button>
            </div>
          ))}
          {!choices.length && <p>{t("No results")}</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ItemGroup({
  tab,
  onChange,
  readOnly,
  section,
  preset,
}: Props & { section: boolean }) {
  const { local, pages, threads, locale, workspace, guest, busy, hasTeamspaces } =
    useSidebarEditor();
  const t = (key: string) => desktopLabel(locale, key);
  const items = visibleItems(tab).filter(
    (id) =>
      allowedInSidebar(id, guest) &&
      isSection(id) === section &&
      (id !== "teamspaces" || hasTeamspaces || preset),
  );
  const list = useRef<HTMLDivElement>(null);
  function reorder(from: string, to: string) {
    const order = reorderItems(tab, from, to);
    onChange(order);
  }
  const { grab, drag, over } = useSlotMove(
    list,
    "[data-sidebar-item]",
    items,
    reorder,
  );
  useFlipList(list, [items.join(",")]);
  if (readOnly && !items.length) return null;
  return (
    <div ref={list} className="side-edit-group">
      {items.map((id, i) => {
        const entry = sidebarItem(id, pages, workspace.slug, locale, threads, local);
        if(preset && id==="teamspaces")entry.label=t("Shared");
        const remove =
          t(section ? "Remove section" : "Remove shortcut") +
          " · " +
          entry.label;
        return (
          <div
            key={id}
            className="sidebar-editor-row"
            data-sidebar-item
            data-flip-id={id}
            data-drag={drag === id || undefined}
            data-over={
              over === id
                ? i > items.indexOf(drag)
                  ? "bottom"
                  : "top"
                : undefined
            }
          >
            {!readOnly && (
              <button
                type="button"
                className="sidebar-grip focus-ring"
                aria-label={t("Reorder") + " " + entry.label}
                title={t("Drag or use the arrow keys to reorder")}
                disabled={busy}
                onPointerDown={(e) => grab(e, id)}
                onKeyDown={(e) => {
                  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key))
                    return;
                  e.preventDefault();
                  e.stopPropagation();
                  const target =
                    e.key === "Home"
                      ? 0
                      : e.key === "End"
                        ? items.length - 1
                        : i + (e.key === "ArrowDown" ? 1 : -1);
                  if (!items[target]) return;
                  reorder(id, items[target]);
                  const grip = e.currentTarget;
                  requestAnimationFrame(() =>
                    grip.scrollIntoView({ block: "nearest" }),
                  );
                }}
              >
                <GripVertical size={16} />
              </button>
            )}
            <div
              className="sidebar-item-label"
              title={[entry.label, entry.description]
                .filter(Boolean)
                .join(" · ")}
            >
              {entry.glyph}
              <span className="truncate">{entry.label}</span>
              {entry.description && (
                <small className="truncate text-muted">
                  {entry.description}
                </small>
              )}
            </div>
            {!readOnly && (
              <div className="side-row-actions">
                <SidebarItemOptions
                  id={id}
                  name={entry.label}
                  editing
                  source={tab}
                  preset={preset}
                  onChange={onChange}
                  items={items}
                />
                <button
                  type="button"
                  className="focus-ring side-row-option"
                  disabled={busy}
                  title={remove}
                  aria-label={remove}
                  onClick={() => onChange(setShortcut(tab, id, false))}
                >
                  <X />
                </button>
              </div>
            )}
          </div>
        );
      })}
      {!readOnly && (
        <AddItem
          tab={tab}
          onChange={onChange}
          section={section}
          preset={preset}
        />
      )}
    </div>
  );
}

export function SidebarTabEditor(props: Props) {
  return (
    <div className="sidebar-editor">
      {props.preset && !props.hideIdentity && <TabIdentity {...props} />}
      <ItemGroup {...props} section={false} />
      <ItemGroup {...props} section />
    </div>
  );
}

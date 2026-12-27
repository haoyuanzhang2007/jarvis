"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  Eye,
  EyeOff,
  Folder,
  GripVertical,
  Layers,
  ListFilter,
  Link2,
  Lock,
  Plus,
  Search,
  SlidersHorizontal,
  SquareCheck,
  TextCursor,
  Unlock,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  filters,
  sorts,
  taskDateFilters,
  taskGroups,
  TASK_LAYOUTS,
  taskLabels,
  taskVisibility,
  visibleTaskColumn,
  type TaskColumn,
  type TaskPatch,
  type TaskSource,
  type TaskView,
} from "@/lib/my-tasks";
import { ViewIcon, viewName } from "../database/view-kinds";
import { Switch } from "../ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

export type TaskSection =
  | "settings"
  | "layout"
  | "visibility"
  | "filters"
  | "sort"
  | "group";
type Props = {
  locale: string;
  slug: string;
  view: TaskView;
  patch: TaskPatch;
  sources: TaskSource[];
  section: TaskSection | null;
  show: (section: TaskSection | null) => void;
  configure: () => void;
};
const sections = {
  settings: "View settings",
  layout: "Layout",
  visibility: "Property visibility",
  filters: "Filter",
  sort: "Sort",
  group: "Group",
};
const labels = {
  due: "Due",
  title: "Task name",
  source: "Source",
  status: "Status",
  created: "Created time",
  updated: "Last edited time",
  open: "To-do, In progress",
  todo: "To-do",
  doing: "In progress",
  done: "Done",
  any: "All",
  none: "None",
  today: "Today",
  week: "Next 7 days",
  overdue: "Overdue",
  later: "Later",
  all: "All",
  side: "Side peek",
  center: "Center peek",
  page: "Full page",
};
const iconMap: Record<TaskColumn, LucideIcon> = {
  state: SquareCheck,
  title: TextCursor,
  due: Calendar,
  source: Folder,
  owner: Users,
  created: Clock3,
  updated: Clock3,
};
type Option = { id: string; label: string };
function Choice({
  label,
  value,
  options,
  change,
  icon: Icon,
  active,
  disabled,
}: {
  label: string;
  value: string;
  options: Option[];
  change: (id: string) => void;
  icon?: LucideIcon;
  active?: boolean;
  disabled?: boolean;
}) {
  const [open, toggle] = useState(false);
  return (
    <Popover open={open} onOpenChange={toggle}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="task-choice-button focus-ring"
          data-active={active || undefined}
          disabled={disabled}
        >
          {Icon && <Icon />}
          <span className="truncate">{label}</span>
          <ChevronDown />
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="side-picker task-popover"
        aria-label={label}
        align="start"
      >
        <div className="side-picker-list">
          {options.map((option) => (
            <button
              className="focus-ring"
              key={option.id}
              onClick={() => {
                change(option.id);
                toggle(false);
              }}
            >
              <span className="truncate">{option.label}</span>
              {option.id === value && <Check className="ms-auto" />}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function FilterControls({
  view: v,
  locale,
  patch,
  sources,
  all = false,
}: {
  view: TaskView;
  locale: string;
  patch: TaskPatch;
  sources: TaskSource[];
  all?: boolean;
}) {
  const t = (key: string) => desktopLabel(locale, key);
  const map = (keys: readonly (keyof typeof labels)[]) =>
    keys.map((id) => ({ id, label: t(labels[id]) }));
  const source = sources.find((s) => s.id === v.source);
  const divider = " · ";
  const controls = [
    {
      id: "mine",
      icon: Users,
      active: v.mine,
      label: t("Assignee") + divider + t(v.mine ? "Me" : "All"),
      value: v.mine ? "mine" : "any",
      options: [
        { id: "mine", label: t("Me") },
        { id: "any", label: t("All") },
      ],
      change: (value: string) => patch({ mine: value === "mine" }),
    },
    {
      id: "state",
      icon: SquareCheck,
      active: v.state !== "any",
      label: t("Status") + divider + t(labels[v.state]),
      value: v.state,
      options: map(filters),
      change: (value: string) => patch({ state: value as TaskView["state"] }),
    },
    {
      id: "source",
      icon: Folder,
      active: !!source,
      label: t("Source") + divider + (source?.title || t("All")),
      value: source?.id || "",
      options: [
        { id: "", label: t("All sources") },
        ...sources.map((s) => ({ id: s.id, label: s.title || t("Untitled") })),
      ],
      change: (value: string) => patch({ source: value }),
    },
    {
      id: "due",
      icon: Calendar,
      active: v.due !== "any",
      label:
        t("Due") + divider + t(v.due === "none" ? "No date" : labels[v.due]),
      value: v.due,
      options: taskDateFilters.map((id) => ({
        id,
        label: t(id === "none" ? "No date" : labels[id]),
      })),
      change: (value: string) => patch({ due: value as TaskView["due"] }),
    },
  ];
  return (
    <>
      {controls.map(
        ({ id, ...control }) =>
          (all || control.active) && (
            <Choice {...control} key={id} disabled={v.locked} />
          ),
      )}
    </>
  );
}

export function TaskToolbar({
  locale,
  view: v,
  patch,
  sources,
  section,
  show,
  create,
  query,
  search,
}: Props & {
  create: () => void;
  query: string;
  search: (term: string) => void;
}) {
  const t = (key: string) => desktopLabel(locale, key);
  const [expanded, expand] = useState(false);
  const [editing, focus] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [picker, open] = useState(false);
  const toggle = (next: TaskSection) => show(section === next ? null : next);
  const reset = () => {
    focus(false);
    search("");
  };
  return (
    <>
      <div className="task-header-row">
        <Popover open={picker} onOpenChange={open}>
          <PopoverTrigger asChild>
            <button className="task-view-tab focus-ring">
              <SquareCheck />
              {t("My tasks")}
            </button>
          </PopoverTrigger>
          <PopoverContent className="side-picker task-popover" align="start">
            <div className="side-picker-list">
              <button
                className="focus-ring"
                onClick={() => {
                  open(false);
                  show("settings");
                }}
              >
                <SlidersHorizontal />
                {t("View settings")}
              </button>
              <button
                className="focus-ring"
                onClick={() => {
                  open(false);
                  show("layout");
                }}
              >
                <ViewIcon type={v.layout} />
                {viewName(v.layout, locale)}
              </button>
            </div>
          </PopoverContent>
        </Popover>
        <div className="task-header-actions">
          <button
            className="shell-icon focus-ring"
            aria-label={t("Filter")}
            aria-expanded={expanded}
            title={t("Filter")}
            data-used={
              v.mine ||
              v.state !== "any" ||
              !!v.source ||
              v.due !== "any" ||
              undefined
            }
            onClick={() => expand(!expanded)}
          >
            <ListFilter />
          </button>
          <button
            className="shell-icon focus-ring"
            aria-label={t("Sort")}
            aria-pressed={section === "sort"}
            title={t("Sort")}
            data-used
            onClick={() => toggle("sort")}
          >
            <ArrowUpDown />
          </button>
          {editing ? (
            <div className="task-search">
              <Search />
              <input
                aria-label={t("Search tasks")}
                placeholder={t("Search…")}
                value={query}
                ref={input}
                onChange={(e) => search(e.target.value)}
                onBlur={() => {
                  if (!query) focus(false);
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === "Escape" &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.stopPropagation();
                    reset();
                  }
                }}
              />
              {query && (
                <button
                  className="focus-ring"
                  onClick={reset}
                  aria-label={t("Clear search")}
                >
                  <X />
                </button>
              )}
            </div>
          ) : (
            <button
              className="shell-icon focus-ring"
              aria-label={t("Search tasks")}
              title={t("Search")}
              onClick={() => {
                focus(true);
                requestAnimationFrame(() => input.current?.focus());
              }}
            >
              <Search />
            </button>
          )}
          <button
            className="shell-icon focus-ring"
            aria-label={t("View settings")}
            title={t("View settings")}
            aria-pressed={!!section}
            onClick={() => show(section ? null : "settings")}
          >
            {v.locked ? <Lock /> : <SlidersHorizontal />}
          </button>
          <button className="meeting-new focus-ring" onClick={create}>
            {t("New task")}
          </button>
        </div>
      </div>
      {expanded && (
        <div className="task-filter-line">
          <Choice
            label={t(labels[v.sort])}
            options={sorts.map((id) => ({ id, label: t(labels[id]) }))}
            icon={v.order === "asc" ? ArrowUp : ArrowDown}
            active
            disabled={v.locked}
            value={v.sort}
            change={(id) => patch({ sort: id as TaskView["sort"] })}
          />
          <span className="task-filter-divider" />
          <FilterControls
            view={v}
            patch={patch}
            locale={locale}
            sources={sources}
          />
          <button
            className="task-filter-add focus-ring"
            onClick={() => toggle("filters")}
          >
            <Plus />
            {t("Filter")}
          </button>
        </div>
      )}
    </>
  );
}

function Visibility({
  v,
  patch,
  t,
}: {
  v: TaskView;
  patch: TaskPatch;
  t: (key: string) => string;
}) {
  const [term, find] = useState("");
  const [drag, start] = useState<TaskColumn>();
  const keys = v.columns.filter((key) =>
    t(taskLabels[key]).toLowerCase().includes(term.trim().toLowerCase()),
  );
  function move(source: TaskColumn, target: TaskColumn) {
    if (source === target || v.locked) return;
    const order = v.columns.filter((k) => k !== source);
    order.splice(v.columns.indexOf(target), 0, source);
    patch({ columns: order });
  }
  return (
    <>
      <input
        className="task-panel-query"
        autoFocus
        aria-label={t("Search for a property…")}
        placeholder={t("Search for a property…")}
        value={term}
        onChange={(event) => find(event.target.value)}
      />
      {[true, false].map((shown) => {
        const items = keys.filter((key) => visibleTaskColumn(v, key) === shown);
        return (
          !!items.length && (
            <section key={String(shown)}>
              <p>
                {t(shown ? "Shown in view" : "Hidden in view")}
                <button
                  className="focus-ring"
                  disabled={v.locked}
                  onClick={() =>
                    patch(
                      Object.fromEntries(
                        items.flatMap((key) =>
                          key === "title"
                            ? []
                            : [[taskVisibility[key], !shown]],
                        ),
                      ),
                    )
                  }
                >
                  {t(shown ? "Hide all" : "Show all")}
                </button>
              </p>
              {items.map((key) => {
                const Icon = iconMap[key];
                return (
                  <div
                    className="task-column"
                    key={key}
                    onDragOver={(e) => {
                      if (drag) e.preventDefault();
                    }}
                    onDrop={(e) => {
                      if (!drag) return;
                      e.preventDefault();
                      move(drag, key);
                      start(undefined);
                    }}
                  >
                    <button
                      className="task-handle focus-ring"
                      draggable={!v.locked}
                      disabled={v.locked}
                      aria-label={t("Move") + " · " + t(taskLabels[key])}
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", key);
                        start(key);
                      }}
                      onDragEnd={() => start(undefined)}
                      onKeyDown={(e) => {
                        if (e.key !== "ArrowUp" && e.key !== "ArrowDown")
                          return;
                        e.preventDefault();
                        const to =
                          items[
                            items.indexOf(key) + (e.key === "ArrowUp" ? -1 : 1)
                          ];
                        if (to) move(key, to);
                      }}
                    >
                      <GripVertical />
                    </button>
                    <button
                      className="focus-ring"
                      aria-pressed={shown}
                      disabled={key === "title" || v.locked}
                      onClick={() => {
                        if (key !== "title")
                          patch({ [taskVisibility[key]]: !shown });
                      }}
                    >
                      <Icon />
                      {t(taskLabels[key])}
                      {shown ? <Eye /> : <EyeOff />}
                    </button>
                  </div>
                );
              })}
            </section>
          )
        );
      })}
      {!keys.length && <p>{t("No results")}</p>}
    </>
  );
}

export function TaskSettings({
  locale,
  slug,
  view: v,
  patch,
  section,
  show,
  configure,
  sources,
}: Props) {
  const t = (key: string) => desktopLabel(locale, key);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!section) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key !== "Escape" ||
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector(
          '[role="dialog"][data-state="open"],[role="menu"][data-state="open"]',
        )
      )
        return;
      show(section === "settings" ? null : "settings");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [section, show]);
  if (!section) return null;
  const button = (
    icon: ReactNode,
    key: Exclude<TaskSection, "settings">,
    info?: string,
  ) => (
    <button className="task-setting focus-ring" onClick={() => show(key)}>
      {icon}
      {t(sections[key])}
      <small>{info}</small>
      <ChevronRight />
    </button>
  );
  const list = (
    options: readonly (keyof typeof labels)[],
    selected: string,
    choose: (id: string) => void,
  ) =>
    options.map((id) => (
      <button
        key={id}
        className="task-setting focus-ring"
        disabled={v.locked}
        onClick={() => choose(id)}
      >
        {t(labels[id])}
        {selected === id && <Check className="ms-auto" />}
      </button>
    ));
  const switchRow = (label: string, field: "showIcon" | "directEdit") => (
    <label className="task-setting">
      {t(label)}
      <Switch
        size="sm"
        checked={v[field]}
        disabled={v.locked}
        onCheckedChange={(next) => patch({ [field]: next })}
      />
    </label>
  );
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        location.origin + "/w/" + encodeURIComponent(slug) + "/tasks",
      );
      toast.success(t("Link copied"));
    } catch {
      toast.error(t("Could not copy link"));
    }
  };
  const n =
    Number(v.mine) +
    Number(v.state !== "any") +
    Number(!!v.source) +
    Number(v.due !== "any");
  return (
    <aside
      className="task-settings scrollbar-thin"
      ref={root}
      aria-label={t(sections[section])}
    >
      <header>
        {section !== "settings" && (
          <button
            className="shell-icon focus-ring"
            onClick={() => show("settings")}
            aria-label={t("Back")}
          >
            <ArrowLeft />
          </button>
        )}
        <b>{t(sections[section])}</b>
        <button
          className="shell-icon focus-ring"
          onClick={() => show(null)}
          aria-label={t("Close")}
        >
          <X />
        </button>
      </header>
      {section === "settings" ? (
        <>
          {button(
            <ViewIcon type={v.layout} />,
            "layout",
            viewName(v.layout, locale),
          )}
          {button(
            <Eye />,
            "visibility",
            String(v.columns.filter((k) => visibleTaskColumn(v, k)).length),
          )}
          {button(<ListFilter />, "filters", n ? String(n) : "")}
          {button(<ArrowUpDown />, "sort", t(labels[v.sort]))}
          {button(
            <Layers />,
            "group",
            v.group === "none" ? "" : t(labels[v.group]),
          )}
          <button className="task-setting focus-ring" onClick={copy}>
            <Link2 />
            {t("Copy link to view")}
          </button>
          <hr />
          <p>{t("Data source settings")}</p>
          <button
            className="task-setting focus-ring"
            disabled={v.locked}
            onClick={configure}
          >
            <SlidersHorizontal />
            {t("Task sources")}
            <small>{sources.length || ""}</small>
            <ChevronRight />
          </button>
          <hr />
          <button
            className="task-setting focus-ring"
            onClick={() => patch({ locked: !v.locked })}
          >
            {v.locked ? <Unlock /> : <Lock />}
            {t(v.locked ? "Unlock views" : "Lock views")}
          </button>
          <button
            className="task-setting subtle focus-ring"
            disabled={v.locked}
            onClick={configure}
          >
            <CircleHelp />
            {t("Don’t see your tasks?")}
          </button>
          <Link
            className="task-setting subtle focus-ring"
            href={"/w/" + slug + "/tickets?mine=1"}
          >
            <SquareCheck />
            {t("My tickets")}
          </Link>
        </>
      ) : section === "layout" ? (
        <>
          <div className="task-layouts">
            {TASK_LAYOUTS.map((layout) => (
              <button
                key={layout}
                disabled={v.locked}
                className="focus-ring"
                aria-pressed={v.layout === layout}
                onClick={() => patch({ layout })}
              >
                <ViewIcon type={layout} />
                {viewName(layout, locale)}
              </button>
            ))}
          </div>
          {switchRow("Show page icon", "showIcon")}
          {switchRow("Directly edit page name", "directEdit")}
          <Choice
            label={t("Open pages in") + " · " + t(labels[v.open])}
            value={v.open}
            disabled={v.locked}
            options={["side", "center", "page"].map((id) => ({
              id,
              label: t(labels[id as TaskView["open"]]),
            }))}
            change={(id) => patch({ open: id as TaskView["open"] })}
          />
        </>
      ) : section === "visibility" ? (
        <Visibility v={v} patch={patch} t={t} />
      ) : section === "filters" ? (
        <>
          <FilterControls
            view={v}
            locale={locale}
            patch={patch}
            sources={sources}
            all
          />
          <hr />
          <button
            className="task-setting focus-ring"
            disabled={v.locked}
            onClick={() =>
              patch({ state: "any", mine: false, source: "", due: "any" })
            }
          >
            {t("Clear filters")}
          </button>
        </>
      ) : section === "sort" ? (
        <>
          {list(sorts, v.sort, (id) => patch({ sort: id as TaskView["sort"] }))}
          <hr />
          {(["asc", "desc"] as const).map((order, i) => (
            <button
              key={order}
              className="task-setting focus-ring"
              disabled={v.locked}
              onClick={() => patch({ order })}
            >
              {i ? <ArrowDown /> : <ArrowUp />}
              {t(i ? "Descending" : "Ascending")}
              {order === v.order && <Check className="ms-auto" />}
            </button>
          ))}
        </>
      ) : (
        list(taskGroups, v.group, (id) =>
          patch({ group: id as TaskView["group"] }),
        )
      )}
    </aside>
  );
}

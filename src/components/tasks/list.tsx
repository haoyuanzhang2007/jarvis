"use client";
import Link from "next/link";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Ellipsis,
  Minus,
  Plus,
} from "lucide-react";
import { desktopLabel } from "@/lib/desktop-locale";
import { dateCellLabel, type StoredDate } from "@/lib/date-draft";
import {
  optionFor,
  taskDateGroup,
  taskDay,
  taskLabels,
  visibleTaskColumn,
  type TaskColumn,
  type TaskEntry,
  type TaskRowsProps,
  type TaskSource,
} from "@/lib/my-tasks";
import { RowMenuTrigger } from "../database/row-discussions";
import { PageGlyph } from "../page-glyph";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { DatePanel, focusCalendar } from "../ui/date-panel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";

type RowAction = { row: TaskEntry; source: TaskSource; locale: string };
export function TaskStatus({
  row,
  source,
  locale,
  change,
}: { change: (option: string | null) => void } & RowAction) {
  const t = (s: string) => desktopLabel(locale, s);
  const done = row.state === "done";
  const toggle =
    optionFor(source, done ? "todo" : "done") ??
    (done ? optionFor(source, "doing") : null);
  const button = done ? "Mark as incomplete" : "Complete task";
  const choices = source.checkbox
    ? [
        { name: t("To-do"), id: "unchecked" },
        { name: t("Done"), id: "checked" },
      ]
    : source.options;
  return (
    <div className="task-check">
      <button
        className="task-state focus-ring"
        role="checkbox"
        aria-checked={done ? true : row.state === "doing" ? "mixed" : false}
        title={choices.find((o) => o.id === row.option)?.name || t(button)}
        aria-label={t(button) + " · " + row.title}
        disabled={row.locked || !toggle}
        data-status={row.state}
        onClick={() => change(toggle)}
      >
        <span>
          {done ? <Check /> : row.state === "doing" ? <Minus /> : null}
        </span>
      </button>
      {!source.checkbox && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className="task-state-more focus-ring"
              aria-label={t("Change status") + " · " + row.title}
              disabled={row.locked}
            >
              <Ellipsis />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="side-options">
            {choices.map((o) => (
              <DropdownMenuItem key={o.id} onSelect={() => change(o.id)}>
                <span className="truncate">{o.name}</span>
                {o.id === row.option && <Check className="ms-auto" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

export function TaskDue({
  row,
  locale,
  source,
  change,
}: { change: (date: StoredDate | null) => void } & RowAction) {
  const t = (s: string) => desktopLabel(locale, s);
  const [open, toggle] = useState(false);
  const date = useRef<StoredDate | null>(null);
  const commit = (next: StoredDate | null) => {
    date.current = null;
    toggle(false);
    change(next);
  };
  const text = row.start ? dateCellLabel(row.start, locale) : "";
  if (!source.due) return <span />;
  return (
    <Popover
      open={open}
      onOpenChange={(show) => {
        if (!show && date.current) commit(date.current);
        else toggle(show);
      }}
    >
      <PopoverTrigger asChild>
        <button
          className="task-due focus-ring"
          disabled={row.locked}
          data-empty={!text || undefined}
          title={text || t("Set due date")}
          aria-label={t("Due") + " · " + row.title}
        >
          <span className="truncate" suppressHydrationWarning>
            {text || t("Set due date")}
          </span>
        </button>
      </PopoverTrigger>
      {open && (
        <PopoverContent
          className="date-popover"
          side="bottom"
          align="end"
          aria-label={t("Due")}
          onEscapeKeyDown={() => {
            date.current = null;
          }}
          onOpenAutoFocus={focusCalendar}
        >
          <DatePanel
            locale={locale}
            name={t("Due")}
            value={row.start}
            onDraft={(v) => {
              date.current = v;
            }}
            onCommit={commit}
            onClear={() => commit(null)}
          />
        </PopoverContent>
      )}
    </Popover>
  );
}

function TaskName({
  row,
  slug,
  locale,
  view,
  actions,
}: Pick<TaskRowsProps, "slug" | "locale" | "view" | "actions"> & {
  row: TaskEntry;
}) {
  const [editing, edit] = useState(false);
  const stopped = useRef(false);
  const title = row.title || desktopLabel(locale, "Untitled");
  const quick = view.directEdit && !row.locked;
  const begin = () => {
    stopped.current = false;
    edit(true);
  };
  return (
    <div className="task-name">
      {view.showIcon && (
        <button
          className="task-open focus-ring"
          onClick={() => actions.open(row)}
          title={desktopLabel(locale, "Open")}
          aria-label={desktopLabel(locale, "Open") + " · " + title}
        >
          <PageGlyph type="PAGE" icon={row.icon} />
        </button>
      )}
      {editing ? (
        <input
          autoFocus
          aria-label={desktopLabel(locale, "Task name")}
          defaultValue={row.title}
          maxLength={2000}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" || event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              stopped.current = event.key === "Escape";
              event.currentTarget.blur();
            }
          }}
          onBlur={(event) => {
            const value = event.target.value.trim();
            edit(false);
            if (!stopped.current && value && value !== row.title)
              void actions.rename(row, value);
          }}
        />
      ) : (
        <a
          className="truncate focus-ring"
          href={"/w/" + slug + "/" + row.id}
          onKeyDown={(event) => {
            if (!row.locked && event.key === "F2") {
              event.preventDefault();
              begin();
            }
          }}
          onClick={(event) => {
            if (
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            if (quick) begin();
            else actions.open(row);
          }}
        >
          {title}
        </a>
      )}
      {quick && !editing && (
        <button
          className="shell-icon focus-ring"
          aria-label={desktopLabel(locale, "Open page")}
          onClick={() => actions.open(row)}
        >
          <ArrowUpRight />
        </button>
      )}
      <RowMenuTrigger
        locale={locale}
        row={{ id: row.id, title, icon: row.icon, propertyValues: [] }}
      />
    </div>
  );
}

const widths: Record<TaskColumn, string> = {
  state: "28px",
  title: "minmax(150px,1fr)",
  due: "minmax(80px,max-content)",
  source: "minmax(65px,max-content)",
  owner: "minmax(70px,145px)",
  created: "140px",
  updated: "140px",
};
const columnWidths: Record<TaskColumn, string> = {
  ...widths,
  state: "72px",
  due: "166px",
  source: "172px",
  owner: "144px",
};
const limit = 100;
export function TaskList({
  sources,
  rows,
  locale,
  slug,
  view: v,
  actions,
  today,
}: TaskRowsProps & { today: string }) {
  const t = (key: string) => desktopLabel(locale, key);
  const [cap, more] = useState(limit);
  const [closed, fold] = useState<Set<string>>(new Set());
  const end = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const target = end.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (events) => {
        if (events[0]?.isIntersecting) more((prev) => prev + limit);
      },
      { rootMargin: "300px" },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [cap, rows.length]);
  const index = useMemo(
    () => new Map(sources.map((s) => [s.id, s])),
    [sources],
  );
  const groups = new Map<string, TaskEntry[]>();
  const titles: Record<string, string> = {
    todo: "To-do",
    doing: "In progress",
    done: "Done",
    today: "Today",
    week: "Next 7 days",
    later: "Later",
    overdue: "Overdue",
    none: "No date",
  };
  function groupId(row: TaskEntry) {
    return v.group === "status"
      ? row.state
      : v.group === "due"
        ? taskDateGroup(taskDay(row.start), today)
        : v.group === "source"
          ? row.source
          : "";
  }
  const grouped = v.group !== "none";
  for (const row of rows) {
    const id = groupId(row);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(row);
  }
  const columns = v.columns.filter((key) => visibleTaskColumn(v, key));
  const table = v.layout === "TABLE";
  const style = {
    gridTemplateColumns: columns
      .map((key) => (table ? columnWidths : widths)[key])
      .join(" "),
  } satisfies CSSProperties;
  const time = useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "medium" }),
    [locale],
  );
  function cell(key: TaskColumn, row: TaskEntry, source: TaskSource) {
    switch (key) {
      case "state":
        return (
          <TaskStatus
            {...{ row, source, locale }}
            change={(id) => void actions.status(row, id)}
          />
        );
      case "title":
        return <TaskName {...{ row, locale, slug, actions, view: v }} />;
      case "due":
        return (
          <TaskDue
            {...{ row, source, locale }}
            change={(date) => void actions.due(row, date)}
          />
        );
      case "source":
        return (
          <Link
            className="task-source focus-ring"
            href={"/w/" + slug + "/" + source.id}
          >
            <PageGlyph type="DATABASE" icon={source.icon} />
            <span className="truncate">{source.title || t("Untitled")}</span>
          </Link>
        );
      case "owner":
        return (
          <span className="truncate">
            {row.owners.join(", ") || (!source.owner ? t("Me") : "")}
          </span>
        );
      case "created":
      case "updated":
        return (
          <span className="truncate" suppressHydrationWarning>
            {time.format(row[key])}
          </span>
        );
    }
  }
  const name = (id: string) =>
    v.group === "source"
      ? index.get(id)?.title || t("Untitled")
      : t(titles[id]);
  const byGroup = [...groups];
  const shown = byGroup.reduce(
    (sum, [id, list]) => sum + (closed.has(id) ? 0 : list.length),
    0,
  );
  let remaining = cap;
  return (
    <div className="task-rows scrollbar-thin" data-table={table || undefined}>
      {table && (
        <div className="task-line task-columns" style={style}>
          {columns.map((key) => (
            <span key={key}>{t(taskLabels[key])}</span>
          ))}
        </div>
      )}
      {byGroup.map(([id, entries]) => {
        const expanded = !grouped || !closed.has(id);
        const visible = expanded ? entries.slice(0, remaining) : [];
        remaining -= visible.length;
        return (
          <section key={id}>
            {grouped && (
              <button
                className="task-group focus-ring"
                aria-expanded={expanded}
                onClick={() =>
                  fold((prev) => {
                    const next = new Set(prev);
                    if (expanded) next.add(id);
                    else next.delete(id);
                    return next;
                  })
                }
              >
                <ChevronRight />
                {name(id)}
                <small>{entries.length}</small>
              </button>
            )}
            {visible.map((row) => {
              const source = index.get(row.source);
              if (!source) return null;
              return (
                <div
                  className="task-line"
                  style={style}
                  key={row.id}
                  data-db-row={row.id}
                  data-complete={row.state === "done" || undefined}
                  onClick={(e) => {
                    if (
                      !(e.target as Element).closest(
                        "button,a,input,[role=dialog],[role=menu]",
                      )
                    )
                      actions.open(row);
                  }}
                >
                  {columns.map((key) => (
                    <div className="task-cell" key={key} data-col={key}>
                      {cell(key, row, source)}
                    </div>
                  ))}
                </div>
              );
            })}
          </section>
        );
      })}
      {shown > cap && (
        <button
          ref={end}
          className="task-more focus-ring"
          onClick={() => more(cap + limit)}
        >
          {t("Show more")}
        </button>
      )}
      <button className="task-more focus-ring" onClick={() => actions.create()}>
        <Plus />
        {t("New task")}
      </button>
    </div>
  );
}

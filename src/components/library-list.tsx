"use client";
import Link from "next/link";
import { useMemo, useState, type CSSProperties } from "react";
import {
  ArrowDownUp,
  Check,
  ChevronRight,
  CircleUserRound,
  Clock,
  Eye,
  EyeOff,
  FileText,
  Filter,
  LockKeyhole,
  Send,
  SlidersHorizontal,
} from "lucide-react";
import { useSidebar } from "./sidebar/sidebar-context";
import { desktopLabel } from "@/lib/desktop-locale";
import { formatRelativeTime } from "@/lib/i18n-format";
import {
  libraryRows,
  type LibraryFilter,
  type LibraryOrder,
  type LibraryMeta,
  type PageList,
} from "@/lib/library-index";
import { useRecentVisits, useWorkspacePages } from "./workspace-pages";
import { PageGlyph } from "./page-glyph";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuLabel,
  DropdownMenuItem,
} from "./ui/dropdown-menu";
import { useDevicePreference, writePreference } from "./device-preferences";

const columns = {
  author: ["Created by", CircleUserRound],
  source: ["Source", Send],
  modified: ["Last edited time", Clock],
  created: ["Created time", Clock],
  visited: ["Last visited time", Clock],
} as const;
const keys = Object.keys(columns) as (keyof typeof columns)[];
const order = {
  default: "Default",
  asc: "Name A–Z",
  desc: "Name Z–A",
  edited: "Last edited time",
  created: "Created time",
  visited: "Last visited time",
};
const filters = {
  all: "All pages",
  today: "Edited today",
  week: "Edited in the last week",
  root: "Top level",
  nested: "Sub-pages",
  favorites: "Favorites",
};

export function useLibraryTools(
  view: string,
  storage: string,
  locale: string,
  guest: boolean,
) {
  const prefix = storage + "." + view;
  const t = (key: string) => desktopLabel(locale, key);
  const sort = useDevicePreference(prefix + ".sort");
  const sortKey =
    sort && Object.hasOwn(order, sort) ? (sort as LibraryOrder) : "default";
  const filter = useDevicePreference(prefix + ".filter");
  const filterKey =
    filter && Object.hasOwn(filters, filter)
      ? (filter as LibraryFilter)
      : "all";
  const selected = useDevicePreference(prefix + ".columns");
  const visible = keys.filter(
    (k) =>
      !(guest && k === "author") &&
      (selected !== null
        ? selected.split(",").includes(k)
        : view === "private"
          ? k === "modified"
          : k === "source" || k === "modified" || k === "author"),
  );
  function button(kind: "sort" | "filter" | "fields") {
    const data = kind === "sort" ? order : kind === "filter" ? filters : null;
    const current = kind === "sort" ? sortKey : filterKey;
    const Icon =
      kind === "sort"
        ? ArrowDownUp
        : kind === "filter"
          ? Filter
          : SlidersHorizontal;
    const name = t(
      kind === "sort"
        ? "Sort"
        : kind === "filter"
          ? "Filter"
          : "Property visibility",
    );
    return (
      <DropdownMenu key={kind}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={name}
            className="focus-ring shell-icon"
            title={name}
            data-filtered={
              (!!data &&
                (kind === "sort"
                  ? sortKey !== "default"
                  : filterKey !== "all")) ||
              undefined
            }
          >
            <Icon />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          aria-label={name}
          align="end"
          className="side-options"
        >
          <DropdownMenuLabel>{name}</DropdownMenuLabel>
          {data
            ? Object.entries(data).map(([id, label]) => (
                <DropdownMenuItem
                  key={id}
                  onSelect={() => writePreference(prefix + "." + kind, id)}
                >
                  {t(label)}
                  {id === current && <Check className="ms-auto" />}
                </DropdownMenuItem>
              ))
            : keys
                .filter((key) => !guest || key !== "author")
                .map((key) => {
                  const [label, Field] = columns[key];
                  const on = visible.includes(key);
                  const Toggle = on ? Eye : EyeOff;
                  return (
                    <DropdownMenuItem
                      key={key}
                      onSelect={(e) => {
                        e.preventDefault();
                        writePreference(
                          prefix + ".columns",
                          (on
                            ? visible.filter((k) => k !== key)
                            : [...visible, key]
                          ).join(","),
                        );
                      }}
                    >
                      <Field />
                      {t(label)}
                      <Toggle className="ms-auto" />
                    </DropdownMenuItem>
                  );
                })}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }
  return { sort: sortKey, filter: filterKey, visible, button };
}

type Props = {
  metadata: LibraryMeta[];
  search: string;
  now: number;
  view: PageList;
  tools: ReturnType<typeof useLibraryTools>;
  locale: string;
  slug: string;
};
export function LibraryList({
  metadata,
  tools,
  now,
  view,
  search,
  locale,
  slug,
}: Props) {
  const { sort, filter, visible } = tools;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [cap, more] = useState(100);
  const pages = useWorkspacePages();
  const { visits } = useRecentVisits();
  const local = useSidebar()?.local;
  const t = (key: string) => desktopLabel(locale, key);
  const rows = useMemo(
    () =>
      libraryRows({
        pages,
        metadata,
        visits,
        section: view,
        search,
        sort,
        filter,
        expanded,
        locale,
        now,
      }),
    [
      pages,
      metadata,
      visits,
      view,
      search,
      sort,
      filter,
      expanded,
      locale,
      now,
    ],
  );
  function date(n: number) {
    if (!n) return null;
    const at = new Date(n);
    const text =
      now - n < 7 * 86400000
        ? formatRelativeTime(n, { base: now, locale, style: "compact" })
        : at.toLocaleDateString(locale, {
            month: "short",
            day: "numeric",
            year:
              at.getFullYear() !== new Date(now).getFullYear()
                ? "numeric"
                : undefined,
          });
    return (
      <time
        dateTime={at.toISOString()}
        title={at.toLocaleString(locale)}
        suppressHydrationWarning
      >
        {text}
      </time>
    );
  }
  const sizes = [
    "minmax(245px, " + (visible.length > 1 ? 2.4 : 1) + "fr)",
    ...visible.map((c) =>
      c === "author" ? "minmax(135px,1.15fr)" : "minmax(151px,1.15fr)",
    ),
  ];
  const style = { "--library-grid": sizes.join(" ") } as CSSProperties;
  return (
    <div className="library-list scrollbar-thin" style={style}>
      <div className="library-fields">
        <span>
          <FileText />
          {t("Page name")}
        </span>
        {visible.map((id) => {
          const [label, Icon] = columns[id];
          return (
            <span key={id}>
              <Icon />
              {t(label)}
            </span>
          );
        })}
      </div>
      {rows.slice(0, cap).map((row) => {
        const { page, depth, hasChildren } = row;
        const title = page.title || t("Untitled");
        const parent = page.parentId ? pages.get(page.parentId) : null;
        const open = expanded.has(page.id);
        return (
          <div
            key={page.id}
            className="library-page-row"
            style={{ "--page-depth": Math.min(8, depth) } as CSSProperties}
          >
            {hasChildren && (
              <button
                type="button"
                aria-expanded={open}
                className="focus-ring"
                aria-label={title}
                onClick={() =>
                  setExpanded((before) => {
                    const next = new Set(before);
                    if (open) next.delete(page.id);
                    else next.add(page.id);
                    return next;
                  })
                }
              >
                <ChevronRight />
              </button>
            )}
            <Link
              href={"/w/" + slug + "/" + page.id}
              prefetch={false}
              className="focus-ring"
            >
              <span>
                <PageGlyph type={page.type} icon={page.icon} />
                <b className="truncate">{title}</b>
              </span>
              {visible.map((col) => {
                if (col === "author")
                  return (
                    <span key={col}>
                      {row.author && (
                        <>
                          <i>{Array.from(row.author)[0]}</i>
                          <span className="truncate">{row.author}</span>
                        </>
                      )}
                    </span>
                  );
                if (col === "source")
                  return (
                    <span key={col}>
                      {parent ? (
                        <>
                          <PageGlyph type={parent.type} icon={parent.icon} />
                          <span className="truncate">
                            {parent.title || t("Untitled")}
                          </span>
                        </>
                      ) : (
                        <>
                          {local ? <FileText /> : <LockKeyhole />}
                          {local ? (locale.startsWith("zh") ? "工作区" : "Workspace") : t("Private")}
                        </>
                      )}
                    </span>
                  );
                return <span key={col}>{date(row[col])}</span>;
              })}
            </Link>
          </div>
        );
      })}
      {!rows.length && (
        <p>{t(search || filter !== "all" ? "No results" : "No pages yet")}</p>
      )}
      {rows.length > cap && (
        <button
          className="library-next focus-ring"
          onClick={() => more(cap + 100)}
        >
          {t("Show more")}
        </button>
      )}
    </div>
  );
}

"use client";

import { useRef, useState, useTransition, useMemo, useLayoutEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowDownAZ,
  ArrowUpAZ,
  Check,
  ChevronDown,
  FileText,
  History,
  Repeat2,
  Star,
  LockKeyhole,
  FileAudio,
  Filter,
  LayoutList,
  Link2,
  Plus,
  Search,
  SlidersHorizontal,
  Table,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { createPageAction } from "@/server/actions/pages";
import { createBlockTemplateAction } from "@/server/actions/home-templates";
import { safeAction } from "@/lib/actions-client";
import { desktopLabel } from "@/lib/desktop-locale";
import type { LibraryMeta } from "@/lib/library-index";
import {
  parseMeetingView,
  type MeetingView,
  type MeetingIndexEntry,
} from "@/lib/meeting-index";
import { MeetingTable } from "./meetings/table";
import { ViewSettings } from "./meetings/settings";
import { getMeetingCreationOptions } from "./meeting-preferences";
import { useDevicePreference, writePreference } from "./device-preferences";
import { useSidebar } from "./sidebar/sidebar-context";
import { useWorkspacePages } from "./workspace-pages";
import {RoutineTable,NewRoutine} from "./library-routines";
import {useCustomAgents} from "./custom-agents-context";
import type {RoutineRow} from "@/server/agent/routines";
import { LibraryList, useLibraryTools } from "./library-list";
import { skillTitle } from "@/lib/agent-skills";
import { t } from "@/lib/i18n";
import { SkillRun, SkillSettings, SkillSwitch } from "./skill-controls";
import { useSkills } from "./skill-context";
import { PageGlyph } from "./page-glyph";
import { Popover, PopoverTrigger, PopoverContent } from "./ui/popover";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "./ui/dropdown-menu";

const tabs = [
  "recents",
  "favorites",
  "private",
  "meetings",
  "skills",
  "routines",
  "pages",
  "databases",
] as const;
type Tab = (typeof tabs)[number];
export function Library({
  slug,
  locale,
  metadata,
  workspaceId,
  userId,
  guest,
  notes,
  routines=[],
  now,
}: {
  slug: string;
  locale: string;
  workspaceId: string;
  userId: string;
  guest: boolean;
  now: number;
  metadata: LibraryMeta[];
  notes: MeetingIndexEntry[];
  routines?: RoutineRow[];
}) {
  const { skills, save, busy, available } = useSkills();
  const zh = locale.startsWith("zh");
  const router = useRouter();
  const query = useSearchParams();
  const label = (text: string) => desktopLabel(locale, text);
  const index = useWorkspacePages();
  const local = useSidebar()?.local;
  const tree = useMemo(() => Array.from(index.values()), [index]);
  const {schedule}=useCustomAgents();
  const choices = tabs.filter(
    (k) => (k !== "routines" || (!!schedule && !guest)) && (k !== "skills" || available) && (k !== "meetings" || !guest),
  );
  const tab = choices.find((k) => k === query.get("tab")) ?? "recents";
  const titles: Record<Tab, string> = {
    recents: label("Recents"),
    favorites: label("Favorites"),
    private: local ? (zh ? "工作区" : "Workspace") : label("Private"),
    meetings: label("Meeting notes"),
    skills: label("Skills"),
    routines: label("Routines"),
    pages: label("Pages"),
    databases: label("Databases"),
  };
  const icons = {
    recents: History,
    favorites: Star,
    private: local ? FileText : LockKeyhole,
    meetings: FileAudio,
    pages: FileText,
    databases: Table,
    skills: Zap,
    routines: Repeat2,
  };
  const base = "/w/" + slug;
  const [pending, creating] = useTransition();
  const [moreOpen, more] = useState(false);
  const [filterView, searchTabs] = useState("");
  const bar=useRef<HTMLDivElement>(null);
  const [capacity,resize]=useState(6);
  useLayoutEffect(()=>{
    const element=bar.current;
    if(!element)return;
    const observer=new ResizeObserver(([entry])=>{
      const width=entry.contentRect.width;
      resize(width>=844?6:width>=755?5:width>=648?4:width>=537?3:width>=400?2:1);
    });
    observer.observe(element);
    return ()=>observer.disconnect();
  },[]);
  const visible = choices.slice(0, capacity);
  if (!visible.includes(tab)) visible[visible.length - 1] = tab;
  const href = (k: Tab) =>
    base + "/library" + (k === "recents" ? "" : "?tab=" + k);
  const tools = useLibraryTools(
    tab,
    "latent.library." + workspaceId + "." + userId,
    locale,
    guest,
  );
  const storage = "latent.meeting.view." + workspaceId + "." + userId;
  const view = parseMeetingView(useDevicePreference(storage));
  const [tool, showTool] = useState<"settings" | "filter" | null>(null);
  function change(patch: Partial<MeetingView>) {
    if (!writePreference(storage, JSON.stringify({ ...view, ...patch })))
      toast.error(label("Couldn't save view"));
  }
  function addDocument() {
    creating(async () => {
      const result = await safeAction(
        async () =>
          tab === "meetings"
            ? createBlockTemplateAction({
                workspaceId,
                templateId: "meeting",
                meeting: getMeetingCreationOptions(workspaceId),
              })
            : createPageAction({
                workspaceId,
                parentId: null,
                type: tab === "databases" ? "DATABASE" : "PAGE",
                sourcePreset: tab === "databases" ? "empty" : undefined,
              }),
        { retries: 0 },
      );
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      if ("error" in result.value) {
        toast.error(result.value.error);
        return;
      }
      router.push(base + "/" + result.value.id);
    });
  }
  const [search, setSearch] = useState(false);
  const [input, setInput] = useState("");
  const [adding, setAdding] = useState(false);
  const [pageQuery, setPageQuery] = useState("");
  const [sort, setSort] = useState<"default" | "asc" | "desc">("default");
  const [filter, setFilter] = useState<"all" | "on" | "off">("all");
  const file = useRef<HTMLInputElement>(null);
  const find = useRef<HTMLInputElement>(null);
  const match = (value: string, raw = input) =>
    value
      .normalize("NFKC")
      .toLowerCase()
      .includes(raw.trim().normalize("NFKC").toLowerCase());
  const compare = (a: { title: string }, b: { title: string }) =>
    sort === "default"
      ? 0
      : (sort === "asc" ? 1 : -1) *
        a.title.localeCompare(b.title, locale, { numeric: true });
  const items = skills
    .filter(
      (s) =>
        match(s.title + " " + s.description) &&
        (filter === "all" || s.enabled === (filter === "on")),
    )
    .sort(compare);
  const addable = adding
    ? tree
        .filter(
          (p) =>
            p.type === "PAGE" &&
            !skills.some((s) => s.pageId === p.id) &&
            match(p.title, pageQuery),
        )
        .slice(0, 80)
    : [];
  const open = (id?: string) => {
    if (id) router.push(base + "/" + id);
  };
  const create = () => void save({ kind: "create" }).then(open);
  const resetSearch = () => {
    setSearch(false);
    setInput("");
  };
  const expand = () => {
    setSearch(true);
    requestAnimationFrame(() => find.current?.focus());
  };
  const sortName = zh ? "排序和筛选" : "Sort and filter";
  const choosePage = zh ? "选择现有页面" : "Choose an existing page";
  const noResults = zh ? "没有匹配的结果" : "No results";
  const controls = (
    <div className="library-tools">
      {tab !== "skills" && tab !== "routines" && tab !== "meetings" && (
        <>
          {tools.button("filter")}
          {tools.button("sort")}
        </>
      )}
      {tab === "meetings" &&
        (["filter", "settings"] as const).map((mode) => (
          <Popover
            key={mode}
            open={tool === mode}
            onOpenChange={(open) => showTool(open ? mode : null)}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                className="shell-icon focus-ring"
                data-filtered={
                  (mode === "filter" && view.filter !== "all") || undefined
                }
                aria-label={label(
                  mode === "filter" ? "Filter" : "View settings",
                )}
              >
                {mode === "filter" ? <Filter /> : <SlidersHorizontal />}
              </button>
            </PopoverTrigger>
            <PopoverContent className="meeting-view-panel" align="end">
              <ViewSettings
                initial={mode}
                close={() => showTool(null)}
                locale={locale}
                view={view}
                change={change}
              />
            </PopoverContent>
          </Popover>
        ))}

      <div className="library-search" data-open={search || undefined}>
        <button
          type="button"
          className="shell-icon focus-ring"
          aria-label={t(locale, "search")}
          title={t(locale, "search")}
          onClick={expand}
        >
          <Search />
        </button>
        <input
          type="text"
          ref={find}
          tabIndex={search ? 0 : -1}
          aria-hidden={!search}
          value={input}
          placeholder={zh ? "搜索…" : "Search…"}
          aria-label={zh ? "搜索资料库" : "Search library"}
          onBlur={() => {
            if (!input) setSearch(false);
          }}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && !e.nativeEvent.isComposing) {
              e.stopPropagation();
              resetSearch();
              e.currentTarget.blur();
            }
          }}
        />
        {search && input && (
          <button
            type="button"
            className="shell-icon focus-ring"
            aria-label={zh ? "清除搜索" : "Clear search"}
            onClick={resetSearch}
          >
            <X />
          </button>
        )}
      </div>
      {tab !== "skills" ? (
        tab !== "meetings" && tab !== "routines" && tools.button("fields")
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild id="library-sort-menu">
            <button
              type="button"
              className="shell-icon focus-ring"
              data-filtered={
                sort !== "default" || filter !== "all" || undefined
              }
              title={sortName}
              aria-label={sortName}
            >
              <SlidersHorizontal />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            aria-labelledby="library-sort-menu"
            align="end"
            className="w-56"
          >
            <DropdownMenuLabel>{zh ? "排序" : "Sort"}</DropdownMenuLabel>
            {(["default", "asc", "desc"] as const).map((key, i) => {
              const Icon = [LayoutList, ArrowDownAZ, ArrowUpAZ][i];
              return (
                <DropdownMenuItem key={key} onSelect={() => setSort(key)}>
                  <Icon className="size-4" />
                  {
                    (zh
                      ? ["默认", "名称升序", "名称降序"]
                      : ["Default", "Name A–Z", "Name Z–A"])[i]
                  }
                  {sort === key && <Check className="ms-auto size-4" />}
                </DropdownMenuItem>
              );
            })}
            {tab === "skills" && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>
                  {zh ? "筛选技能" : "Show skills"}
                </DropdownMenuLabel>
                {(["all", "on", "off"] as const).map((key, i) => (
                  <DropdownMenuItem key={key} onSelect={() => setFilter(key)}>
                    {
                      (zh
                        ? ["全部", "已启用", "已停用"]
                        : ["All", "Enabled", "Disabled"])[i]
                    }
                    {filter === key && <Check className="ms-auto size-4" />}
                  </DropdownMenuItem>
                ))}
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
  const add =
    tab === "routines" ? <NewRoutine locale={locale}/> : tab === "skills" ? (
      <div className="library-new">
        <button
          className="focus-ring"
          type="button"
          disabled={busy}
          onClick={create}
        >
          {zh ? "新建技能" : "New skill"}
        </button>
        <input
          ref={file}
          type="file"
          hidden
          accept=".md,.markdown,.zip"
          onChange={(e) => {
            const upload = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (upload) void save({ kind: "import" }, upload).then(open);
          }}
        />
        <Popover
          open={adding}
          onOpenChange={(value) => {
            setAdding(value);
            setPageQuery("");
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              className="focus-ring"
              disabled={busy}
              aria-label={
                zh ? "更多添加技能的方式" : "More ways to add a skill"
              }
            >
              <ChevronDown />
            </button>
          </PopoverTrigger>
          <PopoverContent className="library-add" align="end">
            <button
              type="button"
              className="focus-ring"
              onClick={() => {
                setAdding(false);
                file.current?.click();
              }}
            >
              <Upload />
              {zh ? "上传技能" : "Upload skill"}
              <small>.md, .zip</small>
            </button>
            <button
              className="focus-ring"
              type="button"
              onClick={() => {
                setAdding(false);
                create();
              }}
            >
              <Plus />
              {zh ? "新建空白技能" : "New blank skill"}
            </button>
            <hr />
            <label>
              <Link2 />
              {choosePage}
            </label>
            <input
              type="text"
              aria-label={choosePage}
              placeholder={zh ? "按名称搜索…" : "Search by name…"}
              value={pageQuery}
              onChange={(e) => setPageQuery(e.target.value)}
            />
            <div className="scrollbar-thin">
              {addable.slice(0, 60).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="focus-ring"
                  onClick={() => {
                    setAdding(false);
                    void save({ kind: "link", pageId: p.id }).then(open);
                  }}
                >
                  <PageGlyph icon={p.icon} type={p.type} />
                  <span className="truncate">
                    {p.title || t(locale, "untitled")}
                  </span>
                </button>
              ))}
              {!addable.length && <p>{noResults}</p>}
            </div>
          </PopoverContent>
        </Popover>
      </div>
    ) : (
      !guest && (
        <button
          type="button"
          className="meeting-new focus-ring"
          disabled={pending}
          onClick={addDocument}
        >
          {label(
            tab === "meetings"
              ? "New meeting note"
              : tab === "databases"
                ? "New database"
                : "New page",
          )}
        </button>
      )
    );
  return (
    <div className="workspace-tool library-desktop">
      <header>
        <h1>{t(locale, "library")}</h1>
        {add}
      </header>
      <div className="library-bar" ref={bar}>
        <nav aria-label={t(locale, "library")}>
          {visible.map((k) => {
            const Icon = icons[k];
            return (
              <Link
                key={k}
                href={href(k)}
                scroll={false}
                aria-current={tab === k ? "page" : undefined}
                className="focus-ring"
                onClick={() => {
                  resetSearch();
                  setFilter("all");
                }}
              >
                <Icon />
                {titles[k]}
              </Link>
            );
          })}
          {choices.length > visible.length && (
            <Popover
              open={moreOpen}
              onOpenChange={(value) => {
                more(value);
                searchTabs("");
              }}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="library-more focus-ring"
                  aria-label={label("More views")}
                >
                  {choices.length - visible.length}
                  {zh ? " 个更多…" : " more…"}
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="end"
                className="side-picker"
                aria-label={label("More views")}
              >
                <input
                  autoFocus
                  aria-label={label("Search for a view")}
                  placeholder={label("Search for a view")}
                  value={filterView}
                  onChange={(e) => searchTabs(e.target.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    const matchTab = choices.find((k) =>
                      match(titles[k], filterView),
                    );
                    if (event.key === "Enter" && matchTab) {
                      more(false);
                      resetSearch();
                      router.push(href(matchTab));
                    }
                  }}
                />
                <div className="side-picker-list">
                  {choices
                    .filter((k) => match(titles[k], filterView))
                    .map((k) => {
                      const Icon = icons[k];
                      return (
                        <button
                          type="button"
                          key={k}
                          data-active={tab === k || undefined}
                          onClick={() => {
                            more(false);
                            resetSearch();
                            setFilter("all");
                            router.push(href(k), { scroll: false });
                          }}
                        >
                          <Icon />
                          {titles[k]}
                          {tab === k && <Check className="ms-auto" />}
                        </button>
                      );
                    })}
                  {!choices.some((k) => match(titles[k], filterView)) && (
                    <p>{noResults}</p>
                  )}
                </div>
              </PopoverContent>
            </Popover>
          )}
        </nav>
        {controls}
      </div>
      {tab === "skills" ? (
        <div className="library-body" key="skills">
          <div className="library-head">
            <span>{zh ? "技能名称" : "Skill name"}</span>
            <span>{zh ? "描述" : "Description"}</span>
            <span>{zh ? "为我启用" : "Enable for me"}</span>
            <span />
          </div>
          {items.map((skill) => (
            <div key={skill.pageId} className="library-item">
              <Link href={base + "/" + skill.pageId} className="focus-ring">
                {skill.icon ? (
                  <PageGlyph icon={skill.icon} type="PAGE" />
                ) : (
                  <Zap />
                )}
                <span className="truncate">{skillTitle(skill, zh)}</span>
              </Link>
              <span className="library-description" title={skill.description}>
                {skill.description || "—"}
              </span>
              <div className="library-enabled">
                <SkillSwitch skill={skill} />
              </div>
              <div className="library-item-actions">
                <SkillRun skill={skill} compact />
                <SkillSettings skill={skill} library />
              </div>
            </div>
          ))}
          {!items.length &&
            (skills.length === 0 && !input ? (
              <div className="library-empty">
                <Zap />
                <h2>{zh ? "创建你的第一个技能" : "Create your first skill"}</h2>
                <p>
                  {zh
                    ? "把常用指令写成页面。在 AI 对话里输入 / 就能再次调用。"
                    : "Save instructions on a page, then type / in AI chat to use them again."}
                </p>
                <button
                  type="button"
                  disabled={busy}
                  className="focus-ring"
                  onClick={create}
                >
                  <Plus />
                  {zh ? "新建技能" : "New skill"}
                </button>
              </div>
            ) : (
              <p>{noResults}</p>
            ))}
        </div>
      ) : tab === "routines" ? (
        <RoutineTable rows={routines} locale={locale} workspaceId={workspaceId} query={input}/>
      ) : tab === "meetings" ? (
        <MeetingTable
          entries={notes}
          view={view}
          locale={locale}
          slug={slug}
          query={input}
          change={change}
        />
      ) : (
        <LibraryList
          key={tab}
          view={tab}
          now={now}
          metadata={metadata}
          search={input}
          tools={tools}
          slug={slug}
          locale={locale}
        />
      )}
    </div>
  );
}

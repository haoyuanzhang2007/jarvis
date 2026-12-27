"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  BriefcaseBusiness,
  ChevronDown,
  FileText,
  GraduationCap,
  Leaf,
  LoaderCircle,
  Search,
  Table2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  galleryItems,
  matchesGalleryItem,
  type GalleryCategory,
  type GalleryItem,
  type GalleryKind,
  type TemplateSummary,
} from "@/lib/personal-gallery";
import type { TemplateSortKey } from "@/lib/template-gallery";
import { useCustomAgents } from "./custom-agents-context";
import { useSkills } from "./skill-context";
import { GalleryArt } from "./gallery-art";
import { PageGlyph } from "./page-glyph";
import { getMeetingCreationOptions } from "./meeting-preferences";
import {
  createBlockTemplateAction,
  createGalleryTemplateAction,
  createQuickStartAction,
  instantiateWorkspaceTemplateAction,
  manageWorkspaceTemplateAction,
  type TemplateResult,
} from "@/server/actions/home-templates";
import "@/app/personal-gallery.css";

type Tab = GalleryKind | "discover" | "saved";
type Props = {
  slug: string;
  workspaceId: string;
  locale: string;
  query: string;
  sort: TemplateSortKey;
  saved: TemplateSummary[];
  defaultTemplateId: string | null;
};
const allTabs: Tab[] = ["discover", "templates", "agents", "skills", "saved"];
const categories: GalleryCategory[] = ["work", "life", "school"];
const icon = { work: BriefcaseBusiness, life: Leaf, school: GraduationCap };

export function PersonalGallery({
  slug,
  workspaceId,
  locale,
  query,
  sort,
  saved,
  defaultTemplateId,
}: Props) {
  const zh = locale.startsWith("zh");
  const t = (en: string, cn: string) => (zh ? cn : en);
  const agents = useCustomAgents(),
    skills = useSkills();
  const router = useRouter(),
    params = useSearchParams();
  const [search, changeSearch] = useState(query);
  const [order, sortBy] = useState<TemplateSortKey>(sort);
  const [pending, run] = useTransition();
  const root = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const returnRow = useRef<{ key: string; scroll: number } | null>(null);
  const [showAll, expand] = useState(false);
  const cat = params.get("category");
  const category = categories.find((c) => c === cat);
  const tab = allTabs.find((s) => s === params.get("tab")) ?? "templates";
  const names: Record<Tab, string> = {
    discover: t("Discover", "发现"),
    templates: t("Templates", "模板"),
    agents: t("Agents", "智能体"),
    skills: t("Skills", "技能"),
    saved: t("My library", "我的素材库"),
  };
  const categoryNames = {
    work: t("Work", "工作"),
    life: t("Life", "生活"),
    school: t("School", "学习"),
  };
  const headings = {
    discover: t("Discover your next project", "发现新项目"),
    templates: t("Get started faster with templates", "从模板开始"),
    agents: t("An agent for every task", "为不同任务选择智能体"),
    skills: t("Add skills to your agents", "为智能体添加技能"),
    saved: t("Saved in this workspace", "保存在此工作区"),
  };
  const typeName = (item: GalleryItem) =>
    item.source === "database"
      ? t("Database", "数据库")
      : item.source === "saved"
        ? t("Database template", "数据库模板")
        : item.kind === "templates"
          ? t("Page", "页面")
          : names[item.kind];
  const items = useMemo(
    () => galleryItems(zh, saved, agents.agents, skills.skills),
    [zh, saved, agents.agents, skills.skills],
  );
  const current = items.find((item) => item.key === params.get("item"));
  const savedSort = (a: GalleryItem, b: GalleryItem) => {
    if (a.source === "saved" && b.source === "saved") {
      if (order === "usage") return b.row.usageCount - a.row.usageCount;
      if (order === "updated")
        return b.row.updatedAt.localeCompare(a.row.updatedAt);
      if (order === "created")
        return b.row.createdAt.localeCompare(a.row.createdAt);
    }
    return order === "relevance" ? 0 : a.title.localeCompare(b.title, locale);
  };
  const matches = items.filter((item) => {
    if (tab === "saved" ? !item.own : tab !== "discover" && item.kind !== tab)
      return false;
    if (category && category !== item.category) return false;
    return !search || matchesGalleryItem(item, search);
  });
  if (tab === "saved") matches.sort(savedSort);
  const featured =
    search.trim() || tab === "saved" || showAll
      ? []
      : tab === "discover"
        ? ["lecture", "agent-0"].flatMap((key) =>
            matches.filter((i) => i.key === key),
          )
        : matches.filter((i) => !i.own).slice(0, 2);
  const list = matches.filter((i) => !featured.includes(i));
  const path = "/w/" + encodeURIComponent(slug) + "/";
  const url = (parts: Record<string, string | undefined>, push = false) => {
    const destination = new URL(location.href);
    for (const [key, value] of Object.entries(parts)) {
      if (value) destination.searchParams.set(key, value);
      else destination.searchParams.delete(key);
    }
    if (push) history.pushState(null, "", destination);
    else history.replaceState(null, "", destination);
  };
  const scroller = () => root.current?.closest<HTMLElement>(".workspace-main");
  const view = (entry: GalleryItem) => {
    returnRow.current = { key: entry.key, scroll: scroller()?.scrollTop ?? 0 };
    url({ item: entry.key, q: search }, true);
  };
  const currentKey=current?.key;
  useEffect(() => {
    if (currentKey) {
      scroller()?.scrollTo({ top: 0 });
      root.current
        ?.querySelector<HTMLButtonElement>(".gallery-return")
        ?.focus({ preventScroll: true });
    } else if (returnRow.current) {
      const pos = returnRow.current;
      scroller()?.scrollTo({ top: pos.scroll });
      root.current
        ?.querySelector<HTMLButtonElement>(
          '[data-gallery-key="' + CSS.escape(pos.key) + '"]',
        )
        ?.focus({ preventScroll: true });
      returnRow.current = null;
    }
  }, [currentKey]);
  const back = () => {
    if (returnRow.current) history.back();
    else url({ item: undefined });
  };
  const select = (next: Tab) => {
    changeSearch("");
    expand(false);
    url({
      tab: next,
      item: undefined,
      category: undefined,
      q: undefined,
      sort: undefined,
    });
  };
  const toPage = (id: string) => router.push(path + encodeURIComponent(id));
  const perform = (operation: () => Promise<unknown>) => {
    if (pending) return;
    run(async () => {
      try {
        await operation();
      } catch {
        toast.error(
          t("Could not save changes. Try again.", "未能保存，请重试。"),
        );
      }
    });
  };
  const create = async (task: Promise<TemplateResult>) => {
    const result = await task;
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    toPage(result.id);
  };
  const manage = (
    entry: Extract<GalleryItem, { source: "saved" }>,
    op: string,
    name?: string,
  ) => {
    const data = new FormData();
    data.set("workspaceId", workspaceId);
    data.set("templateId", entry.row.id);
    data.set("op", op);
    if (name?.trim()) data.set("name", name.trim());
    perform(async () => {
      await manageWorkspaceTemplateAction(data);
      router.refresh();
    });
  };
  const apply = (item: GalleryItem) =>
    perform(async () => {
      switch (item.source) {
        case "page":
          return create(
            createBlockTemplateAction({
              workspaceId,
              templateId: item.id,
              ...(item.id === "meeting"
                ? { meeting: getMeetingCreationOptions(workspaceId) }
                : {}),
            }),
          );
        case "database":
          return create(
            createGalleryTemplateAction({ workspaceId, templateId: item.id }),
          );
        case "saved":
          return create(
            instantiateWorkspaceTemplateAction({
              workspaceId,
              templateId: item.row.id,
            }),
          );
        case "custom":
          return agents.edit?.(item.id);
        case "preset":
          return agents.preset?.(item.index);
        case "skill": {
          const page = await skills.save({
            kind: "create",
            title: item.title,
            description: item.summary,
            markdown: item.instruction,
          });
          if (page) toPage(page);
          return;
        }
        case "linked":
          return toPage(item.id);
      }
    });
  const action = (item: GalleryItem) =>
    item.source === "skill"
      ? t("Add skill", "添加技能")
      : item.source === "linked"
        ? t("Open skill", "打开技能")
        : item.source === "custom"
          ? t("Edit agent", "编辑智能体")
          : item.source === "preset"
            ? t("Customize agent", "自定义智能体")
            : t("Use template", "使用模板");
  const needsSetup = (item: GalleryItem) =>
    (item.kind === "agents" && !agents.edit) ||
    (item.kind === "skills" && !skills.available);
  const open = (entry: GalleryItem) => {
    const Tag =
      entry.kind === "templates"
        ? entry.key === "semester"
          ? GraduationCap
          : BookOpen
        : icon[entry.category];
    const label =
      entry.key === "lecture"
        ? t("Students", "学生")
        : entry.key === "semester"
          ? t("Education", "教育")
          : typeName(entry);
    return (
      <button
        key={entry.key}
        className="gallery-feature focus-ring"
        data-gallery-key={entry.key}
        data-category={entry.category}
        onClick={() => view(entry)}
      >
        <span className="gallery-kicker">
          <Tag />
          {label}
        </span>
        <strong>{entry.title}</strong>
        <span className="gallery-description">{entry.summary}</span>
        <span className="gallery-explore">
          {t("Explore", "查看详情")}
          <ArrowRight />
        </span>
        <GalleryArt item={entry} />
      </button>
    );
  };
  const isDefault = (entry: GalleryItem) =>
    entry.source === "saved" && entry.row.id === defaultTemplateId;
  const sorts: Record<TemplateSortKey, string> = {
    relevance: t("Relevance", "相关程度"),
    name: t("Name", "名称"),
    created: t("Newest", "最近创建"),
    updated: t("Last edited", "最近修改"),
    usage: t("Most used", "使用最多"),
  };
  const card = (entry: GalleryItem) => (
    <button
      className="gallery-tile focus-ring"
      type="button"
      key={entry.key}
      data-gallery-key={entry.key}
      onClick={() => view(entry)}
    >
      <span className="gallery-tile-pic" data-category={entry.category}>
        <span className="gallery-paper" aria-hidden>
          <b>{entry.title}</b>
          {entry.lines.slice(0, 4).map((line, i) => (
            <span key={i}>{line}</span>
          ))}
        </span>
      </span>
      <span className="gallery-tile-label">
        <PageGlyph icon={entry.icon} />
        <b>{entry.title}</b>
      </span>
      <small>
        {typeName(entry)}
        {isDefault(entry) ? " · " + t("Default", "默认") : ""}
      </small>
    </button>
  );
  return (
    <section
      ref={root}
      className="personal-gallery"
      aria-label={names.templates}
      onKeyDown={(e) => {
        if (
          e.key === "Escape" &&
          !e.nativeEvent.isComposing &&
          !(e.target as Element).closest("[role=dialog]")
        ) {
          if (current) {
            e.preventDefault();
            e.stopPropagation();
            back();
          } else if (search) {
            e.preventDefault();
            changeSearch("");
            url({ q: undefined });
          }
        }
      }}
    >
      {current ? (
        <section className="gallery-detail">
          <button className="gallery-return focus-ring" onClick={back}>
            <ArrowLeft />
            {names[tab]}
          </button>
          <div className="gallery-landing">
            <div className="gallery-summary">
              <div>
                <PageGlyph icon={current.icon} />
                {typeName(current)}
              </div>
              <h1>{current.title}</h1>
              <p>{current.summary}</p>
              {needsSetup(current) ? (
                <Link
                  className="gallery-apply"
                  href={path + "settings?section=ai"}
                >
                  {t("AI settings", "AI 设置")}
                </Link>
              ) : (
                <button
                  className="gallery-apply focus-ring"
                  onClick={() => apply(current)}
                  disabled={pending || skills.busy}
                >
                  {pending && <LoaderCircle className="animate-spin" />}
                  {action(current)}
                </button>
              )}
            </div>
            <div className="gallery-example" data-category={current.category}>
              <div className="gallery-cover">
                <GalleryArt item={current} />
              </div>
              <div className="gallery-example-body">
                <PageGlyph icon={current.icon} />
                <h2>{current.title}</h2>
                {current.lines.map((line, i) => (
                  <p
                    key={i}
                    data-heading={
                      (current.category === "school" &&
                        current.kind === "templates" &&
                        i % 2 === 0) ||
                      undefined
                    }
                  >
                    {line}
                  </p>
                ))}
              </div>
            </div>
          </div>
          {current.source === "saved" && (
            <div className="gallery-management">
              <h2>{t("Template settings", "模板设置")}</h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  manage(
                    current,
                    "rename",
                    String(new FormData(e.currentTarget).get("name") ?? ""),
                  );
                }}
              >
                <input
                  key={current.title}
                  name="name"
                  required
                  maxLength={100}
                  defaultValue={current.title}
                  aria-label={t("Name", "名称")}
                />
                <button disabled={pending}>{t("Rename", "重命名")}</button>
              </form>
              <div>
                <button
                  disabled={pending}
                  onClick={() => manage(current, "duplicate")}
                >
                  {t("Duplicate", "创建副本")}
                </button>
                <button
                  disabled={pending}
                  onClick={() =>
                    manage(
                      current,
                      isDefault(current) ? "clear-default" : "default",
                    )
                  }
                >
                  {isDefault(current)
                    ? t("Clear default", "取消默认")
                    : t("Set as default", "设为默认")}
                </button>
                <button
                  disabled={pending}
                  onClick={() => manage(current, "move-up")}
                >
                  {t("Move up", "上移")}
                </button>
                <button
                  disabled={pending}
                  onClick={() => manage(current, "move-down")}
                >
                  {t("Move down", "下移")}
                </button>
                <Link
                  href={path + encodeURIComponent(current.row.sourcePageId)}
                >
                  {t("Open database", "打开数据库")}
                </Link>
              </div>
            </div>
          )}
        </section>
      ) : (
        <>
          <nav aria-label={names.templates} className="gallery-nav">
            {allTabs.map((id) => (
              <button
                className="focus-ring"
                key={id}
                aria-current={tab === id ? "page" : undefined}
                onClick={() => select(id)}
              >
                {names[id]}
              </button>
            ))}
          </nav>
          <h1>{headings[tab]}</h1>
          <div className="gallery-search">
            <Search aria-hidden />
            <input
              ref={input}
              value={search}
              placeholder={
                tab === "templates"
                  ? t("Describe what template you need", "描述你需要的模板")
                  : t("Search", "搜索")
              }
              aria-label={t("Search", "搜索")}
              onChange={(e) => changeSearch(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing &&
                  matches[0] &&
                  !e.repeat &&
                  e.nativeEvent.keyCode !== 229
                ) {
                  // Focus moves to the return button in this keydown. Don't
                  // let Enter activate that newly focused button a second time.
                  e.preventDefault();
                  e.stopPropagation();
                  view(matches[0]);
                }
              }}
            />
            {search && (
              <button
                aria-label={t("Clear search", "清除搜索")}
                onClick={() => {
                  changeSearch("");
                  url({ q: undefined });
                  input.current?.focus();
                }}
              >
                <X />
              </button>
            )}
          </div>
          <div className="gallery-filters">
            {tab === "saved" ? (
              <label>
                {t("Sort", "排序")}
                <select
                  className="focus-ring"
                  value={order}
                  onChange={(e) => {
                    sortBy(e.target.value as TemplateSortKey);
                    url({ sort: e.target.value });
                  }}
                >
                  {Object.entries(sorts).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
                <ChevronDown />
              </label>
            ) : (
              categories.map((id) => {
                const Symbol = icon[id];
                const available = items.some(
                  (entry) =>
                    (tab === "discover" || entry.kind === tab) &&
                    entry.category === id,
                );
                return available ? (
                  <button
                    className="focus-ring"
                    data-category={id}
                    key={id}
                    aria-pressed={category === id}
                    onClick={() => {
                      expand(false);
                      url({
                        category: category === id ? undefined : id,
                        q: search,
                      });
                    }}
                  >
                    <Symbol />
                    {categoryNames[id]}
                  </button>
                ) : null;
              })
            )}
          </div>
          <section className="gallery-collection">
            <header>
              <h2>
                {search
                  ? t("Search results", "搜索结果")
                  : category
                    ? categoryNames[category]
                    : tab === "templates"
                      ? t("Work smarter", "精选模板")
                      : names[tab]}
              </h2>
              {!!featured.length && !!list.length && (
                <button className="focus-ring" onClick={() => expand(true)}>
                  {t("See all", "查看全部")}
                </button>
              )}
            </header>
            {featured.length > 0 && (
              <div className="gallery-featured">{featured.map(open)}</div>
            )}
            {list.length > 0 && (
              <>
                {featured.length > 0 && (
                  <h2>
                    {t("Browse ", "浏览")}
                    {names[tab]}
                  </h2>
                )}
                <div className="gallery-list">{list.map(card)}</div>
              </>
            )}
            {!matches.length && (
              <p className="gallery-empty">
                {search
                  ? t(
                      "No results found. Try a different search.",
                      "没有找到匹配项，试试其他关键词。",
                    )
                  : t(
                      "Saved templates, agents and skills will appear here.",
                      "保存的模板、智能体和技能会显示在这里。",
                    )}
              </p>
            )}
          </section>
          {!search && (tab === "templates" || tab === "discover") && (
            <div className="gallery-create">
              {(["page", "database"] as const).map((kind) => (
                <button
                  className="focus-ring"
                  key={kind}
                  disabled={pending}
                  onClick={() =>
                    perform(() =>
                      create(createQuickStartAction({ workspaceId, kind })),
                    )
                  }
                >
                  {kind === "page" ? <FileText /> : <Table2 />}
                  {kind === "page"
                    ? t("Empty page", "空白页面")
                    : t("Empty database", "空白数据库")}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

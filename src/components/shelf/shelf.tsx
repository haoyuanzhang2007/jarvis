"use client";
import { useContext, useEffect, useCallback, useState, useRef } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, usePathname } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Download,
  Layers,
  LayoutList,
  ListFilter,
  MoreHorizontal,
  SquarePen,
  Plus,
  Search,
  Shuffle,
  Sparkles,
  Star,
  Table2,
  X,
} from "lucide-react";
import {
  AppendCreatedPage,
  useRecentVisits,
  useWorkspacePages,
} from "@/components/workspace-pages";
import {
  batchSize,
  topicsOf,
  webLink,
  type Mode,
  type ShelfResult,
  type ShelfRow,
} from "@/lib/shelf";
import {
  Choices,
  label,
  ShelfForm,
  SourceIcon,
  type FormState,
  type Via,
} from "./form";
import { markPagesCommitted } from "@/lib/page-commits";
import { liveEditors } from "@/lib/live-pages";
import { watchDiscussions } from "@/lib/discussion-updates";
import { SavedReason } from "./reason";
import { AskShelf } from "./ask";
import "./shelf.css";

type View = "feed" | "list" | "topics" | "ask";
const empty = { root: null, rows: [], more: false } as ShelfResult;
function failure(code: string, zh: boolean) {
  const message: Record<string, string[]> = {
    ai: [
      "模型暂时无法完成请求，请重试。",
      "Model unavailable. Please try again.",
    ],
    config: ["请先在设置中连接 Codex。", "Connect Codex in Settings."],
    stale: ["页面已修改，请重试。", "Page changed. Please retry."],
    video: [
      "暂时无法保存视频，原帖和笔记已保留。",
      "Video unavailable. The original page is unchanged.",
    ],
    budget: ["工作区的 AI 额度不足。", "Workspace AI budget exceeded."],
    url: ["请检查链接和选择的来源。", "Check the link and source."],
    empty: ["未取得可保存的正文。", "No readable text found."],
    fetch: ["暂时无法读取这条内容。", "Could not read this source."],
    locked: ["页面已锁定或已移出收藏库。", "Page locked or moved."],
    large: [
      "内容超过单页限制，请分段保存。",
      "Too large for one page. Split the text.",
    ],
    schema: [
      "收藏库的属性已变更，请在表格中检查。",
      "Check the database fields.",
    ],
    access: ["需要本机工作区所有者权限。", "Local owner access required."],
    limit: ["操作过于频繁，请稍后重试。", "Too many requests. Try again soon."],
  };
  return (message[code] || [
    "未能完成操作，请重试。",
    "Could not complete this action. Try again.",
  ])[zh ? 0 : 1];
}
export function Shelf({
  workspaceId,
  slug,
  locale,
  title,
}: {
  workspaceId: string;
  slug: string;
  locale: string;
  title?: string;
}) {
  const zh = locale.startsWith("zh"),
    l = (a: string, b: string) => (zh ? a : b);
  const [view, setView] = useState<View>("feed"),
    [mode, setMode] = useState<Mode>("revisit");
  const [term, setTerm] = useState(""),
    [q, search] = useState(""),
    [source, filter] = useState(""),
    [topic, group] = useState("");
  const [offset, page] = useState(0),
    [revision, refresh] = useState(0),
    [seed, shuffle] = useState("");
  const [data, show] = useState<ShelfResult>(empty),
    [loading, loadingSet] = useState(true),
    [error, warn] = useState("");
  const [form, open] = useState<FormState | null>(null),
    [editing, setEditing] = useState("");
  const pages = useWorkspacePages(),
    append = useContext(AppendCreatedPage);
  const { visits, openInPeek } = useRecentVisits();
  const [recent] = useState(() => visits.map((v) => v.pageId));
  const [working, mark] = useState<string[]>([]);
  const [downloading, setDownloading] = useState("");
  async function downloadVideo(row: ShelfRow) {
    if (liveEditors.has(row.id) || peek === row.id) {
      toast.message(
        l(
          "请先关闭这篇收藏的预览，再保存视频。",
          "Close this preview before saving the video.",
        ),
      );
      return;
    }
    setDownloading(row.id);
    try {
      await api({ kind: "video", id: row.id, version: row.version });
      markPagesCommitted([row.id]);
      router.refresh();
      toast.success(
        l("视频已保存到原页面", "Saved video to the original page"),
      );
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setDownloading("");
      refresh((n) => n + 1);
    }
  }
  const previousPeek = useRef(false);
  const router = useRouter(),
    path = usePathname(),
    prefix = "/w/" + slug + "/";
  const box = useRef<HTMLDivElement>(null);
  const peek = path.includes("/peek/") ? path.split("/").pop() : null;
  useEffect(
    () =>
      watchDiscussions((id) => {
        if (data.rows.some((row) => row.id === id)) refresh((n) => n + 1);
      }),
    [data.rows],
  );
  const api = useCallback(
    async (action: unknown, signal?: AbortSignal) => {
      const res = await fetch("/api/desktop/shelf", {
        method: "POST",
        headers: { "content-type": "application/json", "x-jarvis-shelf": "1" },
        body: JSON.stringify({ workspaceId, action }),
        signal,
      });
      const result = await res.json();
      if (!res.ok)
        throw Error(failure(res.status === 429 ? "limit" : result.error, zh));
      return result;
    },
    [workspaceId, zh],
  );
  function top() {
    box.current?.closest("main")?.scrollTo({ top: 0 });
  }
  function first() {
    page(0);
    top();
  }
  function reset() {
    filter("");
    group("");
    setTerm("");
    search("");
    first();
  }
  function change(next: View) {
    setView(next);
    setMode(next === "feed" ? "revisit" : "recent");
    reset();
  }
  useEffect(() => {
    const t = setTimeout(() => {
      search(term.trim());
      page(0);
    }, 210);
    return () => clearTimeout(t);
  }, [term]);
  useEffect(() => {
    if (view === "ask") return;
    const abort = new AbortController();
    loadingSet(true);
    warn("");
    api(
      {
        kind: "list",
        mode,
        q,
        source,
        topic,
        offset,
        seed: seed || new Date().toISOString().slice(0, 10),
        groups: view === "topics",
        recent,
      },
      abort.signal,
    )
      .then((value) => {
        if (!abort.signal.aborted) {
          if (offset && !value.rows.length)
            page(Math.max(0, offset - batchSize));
          else show(value);
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) warn(e.message);
      })
      .finally(() => {
        if (!abort.signal.aborted) loadingSet(false);
      });
    return () => abort.abort();
  }, [api, mode, q, topic, source, offset, view, revision, seed, recent]);
  useEffect(() => {
    if (!peek && previousPeek.current) refresh((n) => n + 1);
    previousPeek.current = !!peek;
  }, [peek]);
  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (
        form ||
        peek ||
        e.defaultPrevented ||
        document.querySelector('[role="dialog"]') ||
        !box.current?.isConnected ||
        window.getSelection()?.toString()
      )
        return;
      if (
        e.target instanceof Element &&
        e.target.closest(
          'textarea,input,[contenteditable],aside,[role="textbox"]',
        )
      )
        return;
      const value = e.clipboardData?.getData("text/plain").trim();
      if (!value) return;
      e.preventDefault();
      const url = webLink(value);
      if (!url) {
        open({ via: "text", text: value });
        return;
      }
      const host = new URL(url).hostname;
      open({
        url,
        via: /^(?:www\.|mobile\.)?(x|twitter)\.com$/.test(host)
          ? "X"
          : host === "mp.weixin.qq.com"
            ? "WeChat"
            : /(^|\.)youtube\.com$|^youtu\.be$/.test(host)
              ? "YouTube"
              : "web",
      });
    }
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [form, peek]);
  const selectTopic = (name: string) => {
    change("list");
    group(name);
  };
  const choose = (via: Via) => open({ via });
  const read = (id: string) => {
    if (pages.has(id) && openInPeek) openInPeek(id);
    else router.push(prefix + id);
  };
  async function classify(id: string, version: string, keepTitle: boolean) {
    mark((ids) => [...ids, id]);
    try {
      const result = await api({ kind: "classify", id, version, keepTitle });
      if (result.changed) {
        refresh((n) => n + 1);
        router.refresh();
        toast.success(l("已整理标题和专题", "Title and topics ready"));
      }
    } catch (e) {
      toast.message(l("原文已保留。", "Page kept. ") + (e as Error).message);
    } finally {
      mark((ids) => ids.filter((item) => item !== id));
    }
  }
  async function submit(action: Record<string, unknown>, blank = false) {
    const r = await api(action);
    if (r.database && !pages.has(r.database.id)) await append?.(r.database);
    if (r.entry && !pages.has(r.entry.id)) await append?.(r.entry);
    if (r.entry) {
      reset();
      setView("feed");
      setMode("recent");
      if (action.auto && !blank && !r.duplicate)
        void classify(
          r.entry.id,
          r.version,
          Boolean(String(action.title || "").trim()),
        );
      if (blank || r.duplicate) router.push(prefix + r.entry.id);
      toast.success(
        r.duplicate
          ? l("已收藏，打开原页面", "Already saved. Opening page.")
          : l("已保存为本地页面", "Saved as a local page"),
      );
    }
    refresh((n) => n + 1);
  }
  async function toggle(row: ShelfRow) {
    if (editing) return;
    setEditing(row.id);
    try {
      await api({ kind: "edit", id: row.id, changes: { star: !row.star } });
      show((data) => ({
        ...data,
        rows: data.rows.map((item) =>
          item.id === row.id ? { ...item, star: !row.star } : item,
        ),
      }));
      if (mode === "star") refresh((n) => n + 1);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setEditing("");
    }
  }
  const modes = [
    ["revisit", l("为你回顾", "Revisit")],
    ["recent", l("最近收藏", "Recent")],
    ["star", l("精选", "Starred")],
    ["shuffle", l("随机漫游", "Shuffle")],
  ] as const;
  const hasFilter = !!(term || source || topic || mode === "star" || offset);
  const isEmpty =
    view !== "topics" &&
    view !== "ask" &&
    !data.rows.length &&
    !hasFilter &&
    !loading &&
    !error;
  const names: Record<string, string> = {
    partial: l("部分配图未保存", "Some images unavailable"),
    captions: l("简介和字幕", "Description and captions"),
    description: l("仅视频简介", "Description only"),
    paste: l("粘贴的正文", "Pasted text"),
  };
  return (
    <div className="shelf-host" ref={box}>
      <section className="shelf" data-view={view}>
        <header className="shelf-line">
          <h1>{title || l("收藏库", "Saved")}</h1>
          {data.root && (
            <Link
              className="shell-icon"
              href={prefix + data.root + "?shelf=table"}
              prefetch={false}
              title={l("表格管理", "Manage in table")}
              aria-label={l("表格管理", "Manage in table")}
            >
              <Table2 />
            </Link>
          )}
          <button className="shelf-primary" onClick={() => open({})}>
            <Plus />
            {l("添加收藏", "Add")}
          </button>
        </header>
        <div className="shelf-line shelf-nav">
          <nav>
            {(
              [
                ["feed", BookOpen, l("浏览", "Browse")],
                ["list", LayoutList, l("馆藏", "Library")],
                ["topics", Layers, l("专题", "Collections")],
                ["ask", Sparkles, l("AI 搜索", "AI search")],
              ] as const
            ).map(([key, Icon, name]) => (
              <button
                key={key}
                aria-pressed={view === key}
                onClick={() => change(key)}
              >
                <Icon />
                {name}
              </button>
            ))}
          </nav>
          {view !== "topics" && view !== "ask" && (
            <div className="shelf-search">
              <Search />
              <input
                type="search"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                maxLength={180}
                placeholder={l(
                  "搜索正文、作者或想法",
                  "Search text, authors, notes",
                )}
              />
            </div>
          )}
        </div>
        {!isEmpty && view !== "topics" && view !== "ask" && (
          <div className="shelf-line shelf-filters">
            {topic && (
              <button onClick={() => group("")}>
                {topic}
                <X />
              </button>
            )}
            {modes
              .filter(
                ([k]) => view === "feed" || k === "recent" || k === "star",
              )
              .map(([key, name]) => (
                <button
                  key={key}
                  aria-pressed={mode === key}
                  onClick={() => {
                    setMode(key);
                    if (key === "shuffle") shuffle(String(Math.random()));
                    first();
                  }}
                >
                  {key === "shuffle" && <Shuffle />}
                  {name}
                </button>
              ))}
            <label>
              <ListFilter />
              <select
                aria-label={l("来源筛选", "Source")}
                value={source}
                onChange={(e) => {
                  filter(e.target.value);
                  first();
                }}
              >
                <option value="">{l("全部来源", "All sources")}</option>
                {["X", "WeChat", "YouTube", "web", "text"].map((v) => (
                  <option key={v} value={v}>
                    {label(v, zh)}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {view === "ask" ? (
          <AskShelf key={workspaceId} api={api} read={read} zh={zh} />
        ) : error ? (
          <div className="shelf-empty" role="alert">
            {error}
            <button onClick={() => refresh((n) => n + 1)}>
              {l("重试", "Retry")}
            </button>
          </div>
        ) : loading && !data.rows.length ? (
          <div className="shelf-empty" role="status">
            {l("正在读取…", "Loading…")}
          </div>
        ) : view === "topics" ? (
          <div className="shelf-topics">
            {data.groups?.length ? (
              data.groups.map(({ name, count }) => (
                <button key={name} onClick={() => selectTopic(name)}>
                  <FolderOpen />
                  {name}
                  <span>{count}</span>
                </button>
              ))
            ) : (
              <div className="shelf-empty">
                {l(
                  "添加或整理收藏时填写专题，同一页可以归入多个专题。",
                  "Add collections when saving or organizing a page.",
                )}
              </div>
            )}
          </div>
        ) : isEmpty ? (
          <div className="shelf-intro">
            <h2>{l("添加到收藏库", "Save your first page")}</h2>
            <p>
              {l(
                "选择来源，或按 ⌘ V 直接粘贴。",
                "Paste a link or text here, or choose a source.",
              )}
            </p>
            <Choices zh={zh} choose={choose} />
            {!data.root && (
              <button
                className="shelf-init"
                onClick={() =>
                  submit({ kind: "create" }).catch((e) =>
                    toast.error(e.message),
                  )
                }
              >
                <Table2 />
                {l("先创建空的收藏数据库", "Create an empty database")}
              </button>
            )}
          </div>
        ) : !data.rows.length ? (
          <div className="shelf-empty">
            {l("没有符合条件的收藏", "No matching pages")}
            <button onClick={() => change(view)}>
              {l("查看全部", "Show all")}
            </button>
          </div>
        ) : (
          <div
            className="shelf-items"
            aria-busy={loading}
            onKeyDown={(e) => {
              if (
                !(e.target instanceof Element) ||
                !e.target.closest(".shelf-read")
              )
                return;
              const buttons = [
                ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
                  ".shelf-read",
                ),
              ];
              const i = buttons.indexOf(e.target as HTMLButtonElement);
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                buttons[i + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
              }
            }}
          >
            {data.rows.map((row) => (
              <article
                key={row.id}
                data-selected={peek === row.id}
                data-source={row.source}
              >
                <button className="shelf-read" onClick={() => read(row.id)}>
                  <span className="shelf-by">
                    <SourceIcon via={row.source} />
                    {label(row.source, zh)}
                    {row.author && <b>{row.author}</b>}
                    <time>
                      {new Date(row.created).toLocaleDateString(locale, {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </time>
                  </span>
                  {row.image && view === "feed" && (
                    <Image
                      unoptimized
                      width={320}
                      height={200}
                      src={row.image}
                      loading="lazy"
                      decoding="async"
                      alt=""
                    />
                  )}
                  <strong>{row.title || l("无标题", "Untitled")}</strong>
                  {row.excerpt && row.excerpt !== row.title && (
                    <span className="shelf-excerpt">{row.excerpt}</span>
                  )}
                  {row.note && <span className="shelf-note">{row.note}</span>}
                </button>
                <div className="shelf-line shelf-actions">
                  <button
                    aria-label={l("精选", "Star")}
                    aria-pressed={row.star}
                    disabled={editing === row.id}
                    onClick={() => void toggle(row)}
                  >
                    <Star fill={row.star ? "currentColor" : "none"} />
                  </button>
                  <button onClick={() => open({ row, reason: true })}>
                    <SquarePen />
                    {row.note
                      ? l("编辑收藏理由", "Edit reason")
                      : l("写收藏理由", "Write reason")}
                  </button>
                  <button
                    aria-label={l("整理收藏", "Organize")}
                    title={l("整理收藏", "Organize")}
                    onClick={() => open({ row })}
                  >
                    <MoreHorizontal />
                  </button>
                  {working.includes(row.id) ? (
                    <span role="status" className="shelf-working">
                      <Sparkles />
                      {l("正在拟标题和分类", "Organizing…")}
                    </span>
                  ) : (
                    !row.topics &&
                    row.capture !== "blank" && (
                      <button
                        title={l(
                          "使用 GPT-6.2 Sol · Light 分类，保留原标题",
                          "Classify via GPT-6.2 Sol · Light, keeping the title",
                        )}
                        onClick={() => void classify(row.id, row.version, true)}
                      >
                        <Sparkles />
                        {l("AI 分类", "Classify")}
                      </button>
                    )
                  )}
                  {topicsOf(row.topics).map((t) => (
                    <button key={t} onClick={() => selectTopic(t)}>
                      {t}
                    </button>
                  ))}
                  {row.videoPending && (
                    <button
                      disabled={!!downloading || working.includes(row.id)}
                      onClick={() => void downloadVideo(row)}
                    >
                      <Download />
                      {downloading === row.id
                        ? l("保存中…", "Saving…")
                        : l("保存视频", "Save video")}
                    </button>
                  )}
                  <span className="shelf-capture">{names[row.capture]}</span>
                  {row.url && (
                    <a href={row.url} target="_blank" rel="noreferrer noopener">
                      {l("原文", "Source")}
                      <ArrowUpRight />
                    </a>
                  )}
                  <Link prefetch={false} href={prefix + row.id}>
                    {l("打开页面", "Open page")}
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
        {view !== "topics" && view !== "ask" && (data.more || offset > 0) && (
          <div className="shelf-line shelf-pager">
            <button
              disabled={!offset}
              onClick={() => {
                page(offset - batchSize);
                top();
              }}
            >
              <ChevronLeft />
              {l("上一页", "Previous")}
            </button>
            {offset / batchSize + 1}
            <button
              disabled={!data.more}
              onClick={() => {
                page(offset + batchSize);
                top();
              }}
            >
              {l("下一页", "Next")}
              <ChevronRight />
            </button>
          </div>
        )}
      </section>
      {form?.row && form.reason ? (
        <SavedReason
          workspaceId={workspaceId}
          pageId={form.row.id}
          title={form.row.title}
          initial={form.row.note}
          locale={locale}
          close={() => open(null)}
        />
      ) : (
        form && (
          <ShelfForm
            locale={locale}
            start={form}
            zh={zh}
            topic={topic}
            close={() => open(null)}
            submit={submit}
          />
        )
      )}
    </div>
  );
}

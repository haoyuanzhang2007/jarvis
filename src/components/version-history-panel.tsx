"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  ChevronRight,
  PanelLeft,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import { Title } from "@radix-ui/react-dialog";
import { toast } from "sonner";
import { Dialog, DialogContent } from "./ui/dialog";
import { OPEN_CHAT_EVENT } from "./topbar/chat-bridge";
import type { VersionRow } from "./version-history";
import {
  groupOf,
  groupRevisions,
  revisionChanges,
  revisionChangeLabel,
  type RevisionGrouping,
} from "@/lib/revision-navigation";
import {
  RevisionGroupPicker,
  RevisionNavigator,
  RevisionOptions,
} from "./revision-tools";
import { RevisionDocument } from "./revision-document";
import { AgentChanges } from "./agent-changes";
import { undoTurn } from "./discussions/client";
import { t } from "@/lib/i18n";
import { safeAction } from "@/lib/actions-client";
import { flushLivePages, syncAgentPages } from "@/lib/live-pages";
import { MAX_VERSION_LABEL_LENGTH } from "@/lib/version-history";
import type {
  HistoryEntry,
  HistoryList,
  HistoryTask,
  RevisionPreview,
} from "@/lib/revision-preview";
import { restorePageVersionAction } from "@/server/actions/page-versions";
import {
  versionTimelineAction,
  previewRevisionAction,
  bookmarkRevisionAction,
  pageAgentLogAction,
} from "@/server/actions/revisions";
import "@/app/revisions.css";

export type VersionHistoryCurrent = {
  title: string;
  updatedAt: string;
  content?: string | null;
};
export type VersionHistoryPanelProps = {
  pageId: string;
  versions: VersionRow[];
  current: VersionHistoryCurrent;
  locale: string;
  onClose: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
  initialId?: string | null;
};
const draftError = (zh: boolean) =>
  zh ? "请先保存或恢复当前草稿。" : "Save or recover the pending draft first.";
const label = (zh: boolean, kind: HistoryEntry["kind"]) =>
  kind === "undo"
    ? zh
      ? "撤销 AI 修改"
      : "Undid AI edit"
    : kind === "restore"
      ? zh
        ? "恢复版本"
        : "Restored"
      : kind === "original"
        ? zh
          ? "初始版本"
          : "Original"
        : "";

function timestamp(iso: string, locale: string, precise = false) {
  const zh = locale.startsWith("zh");
  const date = new Date(iso),
    now = new Date(),
    yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const day =
    now.toDateString() === date.toDateString()
      ? zh
        ? "今天"
        : "Today"
      : yesterday.toDateString() === date.toDateString()
        ? zh
          ? "昨天"
          : "Yesterday"
        : date.toLocaleDateString(locale, {
            month: "short",
            day: "numeric",
            ...(now.getFullYear() === date.getFullYear()
              ? {}
              : { year: "numeric" }),
          });
  return (
    day +
    (zh ? " " : " at ") +
    date.toLocaleTimeString(locale, {
      hour: "numeric",
      minute: "2-digit",
      ...(precise ? { second: "2-digit" } : {}),
    })
  );
}

function IconButton({
  name,
  children,
  click,
  pressed,
  disabled,
}: {
  name: string;
  children: ReactNode;
  click: () => void;
  pressed?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="rev-icon focus-ring"
      aria-label={name}
      title={name}
      onClick={click}
      aria-pressed={pressed}
      disabled={disabled}
    >
      {children}
    </button>
  );
}

export function VersionHistoryDialog(props: VersionHistoryPanelProps) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <DialogContent
        className="revision-dialog"
        overlayClassName="revision-backdrop"
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.target as HTMLElement)
            ?.querySelector<HTMLElement>(".rev-pane")
            ?.focus({ preventScroll: true });
        }}
      >
        <Title className="sr-only">{t(props.locale, "history")}</Title>
        <VersionHistoryPanel {...props} />
      </DialogContent>
    </Dialog>
  );
}

function TaskList({
  history,
  locale,
  pageId,
  openLog,
  refresh,
}: {
  history: HistoryList;
  locale: string;
  pageId: string;
  openLog: (id: string) => void;
  refresh: () => void;
}) {
  const zh = locale.startsWith("zh");
  const [tasks, setTasks] = useState<HistoryTask[]>([]);
  const [next, setNext] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cursor, setCursor] = useState<string>();
  useEffect(() => {
    let live = true;
    void safeAction(() => pageAgentLogAction(pageId, cursor)).then((result) => {
      if (!live) return;
      if (!result.ok) return setError(result.error);
      if ("error" in result.value) return setError(result.value.error);
      const { tasks: data, next } = result.value;
      setTasks((previous) => (cursor ? [...previous, ...data] : data));
      setNext(next);
    });
    return () => {
      live = false;
    };
  }, [pageId, cursor]);
  return (
    <div className="rev-log">
      {error && <p role="alert">{error}</p>}
      {!error &&
        !tasks.length &&
        (next === undefined ? (
          <LoaderCircle
            aria-label={zh ? "加载中" : "Loading"}
            className="rev-loading"
          />
        ) : (
          <p>{zh ? "本页还没有 AI 修改。" : "No AI edits on this page yet."}</p>
        ))}
      {tasks.map((task) => (
        <section key={task.change.id} className="rev-receipt">
          <header>
            <span>
              {timestamp(task.createdAt, locale)}
              {task.model ? " · " + task.model : ""}
            </span>
            <button
              type="button"
              className="rev-button"
              onClick={() => openLog(task.threadId)}
            >
              {zh ? "查看工作记录" : "Open work log"}
              <ArrowUpRight aria-hidden />
            </button>
          </header>
          <AgentChanges
            changes={[task.change]}
            workspaceId={history.workspaceId}
            locale={locale}
            slug={history.slug}
            busy={busy}
            onUndo={
              !history.canEdit
                ? undefined
                : async () => {
                    setBusy(true);
                    try {
                      await undoTurn(
                        {
                          workspaceId: history.workspaceId,
                          pageId,
                          zh,
                          refresh,
                        },
                        task.threadId,
                        task.messageId,
                        [task.change],
                        task.change.id,
                      );
                    } finally {
                      setBusy(false);
                    }
                  }
            }
          />
        </section>
      ))}
      {next && (
        <button
          type="button"
          disabled={next === cursor}
          onClick={() => setCursor(next)}
          className="rev-button rev-more"
        >
          {zh ? "加载更多" : "Load more"}
        </button>
      )}
    </div>
  );
}

export function VersionHistoryPanel({
  pageId,
  versions,
  current,
  locale,
  onClose,
  initialId,
}: VersionHistoryPanelProps) {
  const router = useRouter();
  const zh = locale.startsWith("zh");
  const [history, setHistory] = useState<HistoryList>();
  const [selected, setSelected] = useState<string | null>(initialId ?? null);
  const [error, setError] = useState("");
  const [highlight, setHighlight] = useState(true);
  const [diffOnly, setDiffOnly] = useState(false);
  const [grouping, setGrouping] = useState<RevisionGrouping>(1);
  const [detail, setDetail] = useState(initialId !== undefined);
  const [single, setSingle] = useState(initialId !== undefined);
  const [collapsed, setCollapsed] = useState(false);
  const [markup, setMarkup] = useState(false);
  const [cursor, setCursor] = useState<{ key: string; pos: number }>();
  const [limit, setLimit] = useState(80);
  const [compare, setCompare] = useState(false);
  const [log, setLog] = useState(false);
  const [name, setName] = useState<{ item: HistoryEntry; value: string }>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState(0);
  const [preview, setPreview] = useState<{
    key: string;
    doc: RevisionPreview;
  }>();
  const list = useRef<HTMLDivElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const groups = useMemo(
    () => groupRevisions(history?.entries ?? [], grouping),
    [history, grouping],
  );
  const chosen = groupOf(groups, selected) ?? groups[0];
  const picked =
    (detail && single && chosen?.children.find((e) => e.id === selected)) ||
    chosen?.first;
  const base =
    compare && picked?.id
      ? "current"
      : detail && single
        ? (picked?.previousId ?? null)
        : (chosen?.end ?? null);
  const stamp = history?.currentStamp;
  const id = picked?.id ?? null;
  const key = JSON.stringify([stamp, id, base, token]);
  const data = preview?.key === key ? preview.doc : undefined;
  const targets = useMemo(() => revisionChanges(data), [data]);
  const pos =
    cursor?.key === key && cursor.pos < targets.length ? cursor.pos : 0;
  const move = (index: number) => {
    if (index < 0 || index >= targets.length) return;
    setHighlight(true);
    setLimit((n) => Math.max(n, index + 1));
    setCursor({ key, pos: index });
  };
  const title = history?.entries[0]?.title ?? current.title;
  const refresh = () => {
    setError("");
    setHistory(undefined);
    setPreview(undefined);
    setCompare(false);
    setConfirm(false);
    setDetail(false);
    setSingle(false);
    setToken((n) => n + 1);
  };
  const reset = (entry?: HistoryEntry, individual = false) => {
    setSelected(entry?.id ?? null);
    setSingle(individual);
    setCursor(undefined);
    setLimit(80);
    setLog(false);
    setConfirm(false);
    setCompare(false);
    setName(undefined);
    setError("");
  };
  useEffect(() => {
    let live = true;
    void (async () => {
      if (!(await flushLivePages([pageId]))) {
        if (live) setError(draftError(zh));
        return;
      }
      if (!live) return;
      const res = await safeAction(() => versionTimelineAction(pageId));
      if (!live) return;
      if (!res.ok) return setError(res.error);
      if ("error" in res.value) return setError(res.value.error);
      setHistory(res.value.history);
    })().catch(() => {
      if (live) setError(draftError(zh));
    });
    return () => {
      live = false;
    };
  }, [pageId, token, zh]);
  useEffect(() => {
    if (!stamp || log || !picked) return;
    let live = true;
    pane.current?.scrollTo({ top: 0 });
    void safeAction(() => previewRevisionAction(pageId, stamp, id, base)).then(
      (result) => {
        if (!live) return;
        if (!result.ok) return setError(result.error);
        if ("error" in result.value) return setError(result.value.error);
        setPreview({ key, doc: result.value.preview });
      },
    );
    return () => {
      live = false;
    };
  }, [pageId, id, base, stamp, key, log, picked]);

  const more = async () => {
    if (!history?.next || busy) return;
    setBusy(true);
    const res = await safeAction(() =>
      versionTimelineAction(pageId, history.next ?? undefined),
    );
    setBusy(false);
    if (!res.ok) return setError(res.error);
    if ("error" in res.value) return setError(res.value.error);
    if (res.value.history.currentStamp !== stamp)
      return setError(
        zh ? "页面已更新，请刷新。" : "The page changed. Refresh history.",
      );
    setHistory({
      ...history,
      entries: [...history.entries, ...res.value.history.entries],
      next: res.value.history.next,
    });
  };
  const bookmark = async (remove = false) => {
    if (!name || !stamp || busy) return;
    setBusy(true);
    const res = await safeAction(
      () =>
        bookmarkRevisionAction(
          pageId,
          stamp,
          name.item.id,
          remove ? null : name.value,
        ),
      { retries: 0 },
    );
    setBusy(false);
    if (!res.ok) return setError(res.error);
    if ("error" in res.value) return setError(res.value.error);
    const saved = res.value.id;
    if (name.item.id === null) {
      setSelected(saved);
      refresh();
    } else if (history)
      setHistory({
        ...history,
        entries: history.entries.map((e) =>
          e.id === saved
            ? { ...e, label: remove ? null : name.value.trim() }
            : e,
        ),
      });
    if (remove && grouping === "bookmarks") {
      setGrouping(1);
      setDetail(false);
    }
    setName(undefined);
    toast.success(
      remove
        ? zh
          ? "已移除书签"
          : "Bookmark removed"
        : zh
          ? "已保存书签"
          : "Bookmark saved",
    );
  };
  const restore = async () => {
    if (!history?.canEdit || !id || !stamp || busy || !data) return;
    setBusy(true);
    try {
      if (!(await flushLivePages([pageId]))) return setError(draftError(zh));
      const res = await safeAction(
        () => restorePageVersionAction(id, { pageId, updatedAt: stamp }),
        { retries: 0 },
      );
      if (!res.ok) return setError(res.error);
      if ("error" in res.value) return setError(res.value.error);
      const synced = await syncAgentPages([pageId]);
      if (synced) toast.success(zh ? "已恢复版本" : "Version restored");
      else
        toast.message(
          zh
            ? "已恢复版本，当前草稿已保留。"
            : "Restored. Your pending draft was kept.",
        );
      onClose();
      router.refresh();
    } finally {
      setBusy(false);
    }
  };
  const openLog = (threadId: string) => {
    onClose();
    requestAnimationFrame(() =>
      window.dispatchEvent(
        new CustomEvent(OPEN_CHAT_EVENT, { detail: { threadId } }),
      ),
    );
  };
  const startNaming = (item: HistoryEntry) => {
    reset(item, detail && single);
    setName({ item, value: item.label ?? "" });
  };
  const openDetails = (item: HistoryEntry) => {
    reset(item);
    setDetail(true);
  };
  const back = () => {
    reset(chosen?.first);
    setDetail(false);
    requestAnimationFrame(() =>
      list.current
        ?.querySelector<HTMLButtonElement>(".rev-item-main[aria-current]")
        ?.focus(),
    );
  };
  const row = (item: HistoryEntry, nested = false) => {
    const rowId = item.id ?? "live",
      active = !log && item === picked && (!detail || nested === single);
    const action = label(zh, item.kind);
    const bookmarkLabel = item.label
      ? zh
        ? "编辑书签"
        : "Edit bookmark"
      : zh
        ? "添加书签"
        : "Bookmark this version";
    const date = timestamp(item.createdAt, locale, nested);
    return (
      <div
        key={rowId}
        className="rev-item"
        data-nested={nested}
        data-active={active}
        data-kind={item.kind}
      >
        <button
          type="button"
          className="rev-item-main focus-ring"
          aria-current={active ? "true" : undefined}
          disabled={busy}
          title={[
            item.title,
            new Date(item.createdAt).toLocaleString(locale),
            item.model || item.summary,
          ]
            .filter(Boolean)
            .join(" · ")}
          onClick={() => reset(item, nested)}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight" && !detail) {
              e.preventDefault();
              openDetails(item);
            }
          }}
        >
          <span className="rev-date">
            {item.label ? (
              <strong data-testid="version-label">{item.label}</strong>
            ) : (
              date
            )}
          </span>
          <span className="rev-who">
            <i />
            {item.author ?? (zh ? "原作者" : "Former member")}
            {action && " · " + action}
            {item.label && " · " + date}
          </span>
        </button>
        <div className="rev-item-actions">
          {history?.canEdit && (
            <IconButton
              disabled={busy}
              name={bookmarkLabel}
              click={() => startNaming(item)}
              pressed={!!item.label}
            >
              <Bookmark
                fill={item.label ? "currentColor" : "none"}
                aria-hidden
              />
            </IconButton>
          )}
          {!detail && (
            <IconButton
              name={zh ? "查看版本详情" : "View version details"}
              disabled={busy}
              click={() => openDetails(item)}
            >
              <ChevronRight aria-hidden />
            </IconButton>
          )}
        </div>
      </div>
    );
  };

  return (
    <section
      className="rev-pane"
      data-collapsed={collapsed || undefined}
      onKeyDown={(e) => {
        if (
          e.key === "ArrowLeft" &&
          detail &&
          !name &&
          !collapsed &&
          (e.target as HTMLElement).closest(".rev-side")
        ) {
          e.preventDefault();
          back();
        }
      }}
      ref={list}
      data-testid="version-history-panel"
      tabIndex={-1}
    >
      <aside
        className="rev-side"
        hidden={collapsed}
        data-detail={detail || undefined}
      >
        <header>
          {detail ? (
            <button
              type="button"
              className="rev-back focus-ring"
              onClick={back}
              disabled={busy}
            >
              <ArrowLeft aria-hidden />
              {zh ? "所有版本" : "All versions"}
            </button>
          ) : (
            <>
              <span>{t(locale, "history")}</span>
              <h2 title={title}>{title || t(locale, "untitled")}</h2>
              <RevisionGroupPicker
                value={grouping}
                zh={zh}
                disabled={busy}
                change={(value) => {
                  const options = groupRevisions(history?.entries ?? [], value);
                  setGrouping(value);
                  reset(groupOf(options, selected)?.first ?? options[0]?.first);
                  list.current
                    ?.querySelector(".rev-list")
                    ?.scrollTo({ top: 0 });
                }}
              />
            </>
          )}
          <IconButton
            name={zh ? "收起侧边栏" : "Close sidebar"}
            click={() => setCollapsed(true)}
            disabled={!!name}
          >
            <PanelLeft aria-hidden />
          </IconButton>
        </header>
        <div
          className="rev-list"
          onKeyDown={(e) => {
            if (
              !["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key) ||
              !(e.target as HTMLElement).matches(".rev-item-main")
            )
              return;
            const rows = Array.from(
              e.currentTarget.querySelectorAll<HTMLButtonElement>(
                ".rev-item-main",
              ),
            );
            const index = rows.indexOf(e.target as HTMLButtonElement);
            const target =
              rows[
                e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? rows.length - 1
                    : index + (e.key === "ArrowUp" ? -1 : 1)
              ];
            e.preventDefault();
            target?.focus();
            target?.click();
          }}
        >
          {!history &&
            versions.map((v) => (
              <div className="rev-static" key={v.id}>
                {v.title}
              </div>
            ))}
          {detail && chosen ? (
            <>
              <div className="rev-selection">{row(chosen.first)}</div>
              {data && picked && !log && (
                <div className="rev-change-list">
                  {targets.slice(0, limit).map((index, n) => {
                    const author =
                      picked.author ?? (zh ? "原作者" : "Former member");
                    return (
                      <button
                        key={index}
                        className="rev-edit focus-ring"
                        type="button"
                        aria-current={(n === pos && highlight) || undefined}
                        onClick={() => move(n)}
                      >
                        <span className="rev-initial" aria-hidden>
                          {Array.from(author)[0]}
                        </span>
                        <span>
                          <strong>{author}</strong>{" "}
                          {revisionChangeLabel(data, index, zh)}
                          <time dateTime={picked.createdAt}>
                            {timestamp(picked.createdAt, locale, true)}
                          </time>
                        </span>
                      </button>
                    );
                  })}
                  {targets.length > limit && (
                    <button
                      className="rev-more rev-button"
                      type="button"
                      onClick={() => setLimit(limit + 80)}
                    >
                      {zh ? "更多改动" : "More changes"}
                    </button>
                  )}
                  {!targets.length && (
                    <p className="rev-muted">
                      {zh ? "正文没有变化" : "No content changes"}
                    </p>
                  )}
                </div>
              )}
              {!!chosen.children.length && (
                <section className="rev-snapshots">
                  <h3>{zh ? "分组中的版本" : "Versions in this group"}</h3>
                  {row(chosen.first, true)}
                  {chosen.children.map((item) => row(item, true))}
                </section>
              )}
            </>
          ) : (
            groups.map((g) => (
              <div key={g.first.id ?? "live"} className="rev-group">
                {row(g.first)}
              </div>
            ))
          )}
          {history && !groups.length && grouping === "bookmarks" && (
            <p className="rev-empty">
              {zh ? "这些版本还没有书签。" : "No bookmarks in these versions."}
            </p>
          )}
          {!detail && history?.next && (
            <button
              className="rev-button rev-more"
              type="button"
              onClick={more}
              disabled={busy}
            >
              {zh ? "显示更早版本" : "Show earlier versions"}
            </button>
          )}
        </div>
        {name && (
          <form
            className="rev-naming"
            onSubmit={(e) => {
              e.preventDefault();
              void bookmark();
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setName(undefined);
              }
            }}
          >
            <label>
              {zh ? "书签名称" : "Bookmark name"}
              <input
                value={name.value}
                onChange={(e) => setName({ ...name, value: e.target.value })}
                placeholder={name.item.title}
                required
                autoFocus
                maxLength={MAX_VERSION_LABEL_LENGTH}
              />
            </label>
            <div>
              {name.item.label && (
                <button
                  className="rev-button rev-remove"
                  type="button"
                  disabled={busy}
                  onClick={() => bookmark(true)}
                >
                  {zh ? "删除书签" : "Remove"}
                </button>
              )}
              <button
                className="rev-button"
                type="button"
                onClick={() => setName(undefined)}
              >
                {zh ? "取消" : "Cancel"}
              </button>
              <button
                className="rev-button rev-primary"
                type="submit"
                disabled={!name.value.trim() || busy}
              >
                {zh ? "保存" : "Save"}
              </button>
            </div>
          </form>
        )}
      </aside>
      <main className="rev-body" data-kind={compare ? "restore" : picked?.kind}>
        <header className="rev-bar">
          {collapsed && (
            <IconButton
              name={zh ? "打开侧边栏" : "Open sidebar"}
              click={() => setCollapsed(false)}
            >
              <PanelLeft aria-hidden />
            </IconButton>
          )}
          <h3>
            {log
              ? zh
                ? "AI 更改"
                : "AI edits"
              : history && !picked
                ? zh
                  ? "书签"
                  : "Bookmarks"
                : picked?.label ||
                  timestamp(picked?.createdAt ?? current.updatedAt, locale)}
          </h3>
          {!log && !id && picked && (
            <span className="rev-tag">
              {zh ? "当前版本" : "Current version"}
            </span>
          )}
          <div className="rev-actions">
            {!log && picked && (
              <>
                {picked.threadId && (
                  <button
                    className="rev-button rev-work"
                    type="button"
                    onClick={() => openLog(picked.threadId!)}
                  >
                    <ArrowUpRight aria-hidden />
                    {zh ? "工作记录" : "Work log"}
                  </button>
                )}
                {history?.canEdit && !confirm && (
                  <button
                    type="button"
                    className="rev-button rev-primary"
                    disabled={busy || !id || !data || !!error}
                    data-testid="version-restore-affordance"
                    onClick={() => {
                      setCompare(true);
                      setHighlight(true);
                      setDiffOnly(false);
                      setConfirm(true);
                      setName(undefined);
                    }}
                  >
                    <RefreshCw aria-hidden />
                    {zh ? "开始恢复" : "Begin restore"}
                  </button>
                )}
              </>
            )}
            {!confirm && (
              <RevisionOptions
                zh={zh}
                disabled={busy}
                canCompare={!!id}
                compare={compare}
                comparing={setCompare}
                highlight={highlight}
                highlighting={setHighlight}
                diffOnly={diffOnly}
                only={setDiffOnly}
                markup={markup}
                showMarkup={setMarkup}
                model={picked?.model}
                tasks={log}
                refresh={() => {
                  setName(undefined);
                  setLog(false);
                  refresh();
                }}
                showTasks={
                  history?.hasAgentLog
                    ? () => {
                        setLog(!log);
                        setName(undefined);
                        setCompare(false);
                        setConfirm(false);
                        setError("");
                        pane.current?.scrollTo({ top: 0 });
                      }
                    : undefined
                }
              />
            )}
            <IconButton
              name={zh ? "关闭版本历史" : "Close history"}
              click={onClose}
            >
              <X aria-hidden />
            </IconButton>
          </div>
        </header>
        {error && (
          <div className="rev-warning" role="alert">
            {error}
            <button type="button" className="rev-button" onClick={refresh}>
              {zh ? "刷新" : "Refresh"}
            </button>
          </div>
        )}
        {log && history ? (
          <div className="rev-view" ref={pane}>
            <TaskList
              key={token}
              history={history}
              locale={locale}
              pageId={pageId}
              openLog={openLog}
              refresh={() => {
                refresh();
                router.refresh();
              }}
            />
          </div>
        ) : (
          <>
            {confirm && (
              <div
                className="rev-confirm"
                role="group"
                aria-label={zh ? "恢复此版本" : "Restore this version"}
              >
                <RotateCcw aria-hidden />
                <p>
                  {zh
                    ? "恢复这个版本的标题和正文？当前内容会保存在版本历史里。"
                    : "Restore this title and page content? The current version will stay in history."}
                </p>
                <button
                  className="rev-button"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setConfirm(false);
                    setCompare(false);
                  }}
                >
                  {zh ? "取消" : "Cancel"}
                </button>
                <button
                  type="button"
                  className="rev-button rev-primary"
                  disabled={!data || busy || !!error}
                  data-testid="version-restore-confirm"
                  onClick={restore}
                >
                  {zh ? "确认恢复" : "Restore version"}
                </button>
              </div>
            )}
            {compare && !confirm && (
              <div className="rev-comparison">
                {zh ? "与当前版本比较" : "Compared with current"}
                <button
                  type="button"
                  className="rev-button"
                  onClick={() => setCompare(false)}
                >
                  {zh ? "结束比较" : "Stop comparing"}
                </button>
              </div>
            )}
            <div
              className="rev-view"
              ref={pane}
              aria-busy={!data && !error && (!history || !!picked)}
            >
              {history && !picked ? (
                <p className="rev-blank">
                  {zh ? "未选择版本" : "No version selected"}
                </p>
              ) : data ? (
                <RevisionDocument
                  key={key}
                  data={data}
                  zh={zh}
                  highlight={highlight}
                  onlyChanges={diffOnly && !confirm}
                  markup={markup || confirm || compare}
                  focusIndex={targets[pos]}
                />
              ) : (
                !error && (
                  <div role="status" className="rev-wait">
                    <LoaderCircle className="rev-loading" aria-hidden />
                    {zh ? "加载版本中…" : "Loading version…"}
                  </div>
                )
              )}
            </div>
            {highlight && data && picked && (
              <RevisionNavigator
                zh={zh}
                pos={pos}
                total={targets.length}
                move={move}
              />
            )}
          </>
        )}
      </main>
    </section>
  );
}

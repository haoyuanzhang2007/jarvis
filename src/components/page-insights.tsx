"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import {
  CalendarDays,
  CaseSensitive,
  Check,
  ChevronDown,
  History,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { activityTime } from "@/lib/page-activity";
import { Tooltip } from "./ui/tooltip";
import { formatRelativeTime } from "@/lib/i18n-format";
import { flushLivePages } from "@/lib/live-pages";
import {
  viewBuckets,
  viewPlot,
  viewRanges,
  type PageViews,
  type ViewRange,
} from "@/lib/page-views";
import type { PageUpdate } from "@/lib/page-updates";
import type { PageEditedInfo, PageMenuData } from "@/server/actions/page-menu";
import { pageUpdatesAction } from "@/server/actions/revisions";
import { DiscussionPane } from "./inline-comments";
import {
  localViews,
  observeLocalViews,
  type LocalPageInfo,
} from "./page-visits";
import { Avatar } from "./ui/avatar";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "./ui/dropdown-menu";
import "@/app/page-insights.css";

const VersionDialog = dynamic(
  () =>
    import("./version-history-panel").then(
      (module) => module.VersionHistoryDialog,
    ),
  { ssr: false },
);

type PanelProps = {
  pageId: string;
  locale: string;
  title: string;
  info: LocalPageInfo;
  path: string;
  data: PageMenuData | null;
  edited: PageEditedInfo;
  close: () => void;
  focusOnOpen?: boolean;
};

function VisitGraph({
  history,
  locale,
}: {
  history: PageViews;
  locale: string;
}) {
  const zh = locale.startsWith("zh");
  const [range, change] = useState<ViewRange>(28);
  const [hover, select] = useState<number>();
  const { points, interval, total } = viewBuckets(history, range, new Date());
  const label = (days: ViewRange) =>
    days === "all"
      ? zh
        ? "全部时间"
        : "All Time"
      : zh
        ? "过去 " + days + " 天"
        : "Last " + days + " Days";
  const noun = zh ? "浏览次数" : "Views";
  const date = (s: string) =>
    new Date(s + "T12:00:00").toLocaleDateString(
      locale,
      interval === "day"
        ? { month: "short", day: "numeric" }
        : interval === "month"
          ? { month: "short", year: "numeric" }
          : { year: "numeric" },
    );
  const { ticks, x, y, labels, views, viewers } = viewPlot(points);
  const index = hover === undefined ? undefined : points[hover];
  const unique = zh ? "浏览者" : "Viewers";
  const description = (p: (typeof points)[number]) =>
    date(p.date) +
    " · " +
    noun +
    " " +
    p.count +
    " · " +
    unique +
    " " +
    Math.min(p.count, 1);
  return (
    <>
      <div className="insight-chart-heading">
        <h3>
          {noun}{" "}
          <span>
            {zh ? "（共 " + total + " 次）" : "(" + total + " total)"}
          </span>
        </h3>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className="insight-range focus-ring">
              <CalendarDays />
              {label(range)}
              <ChevronDown />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="insight-range-menu" align="end">
            {viewRanges.map((r) => (
              <DropdownMenuItem
                key={r}
                onSelect={() => {
                  select(undefined);
                  change(r);
                  select(undefined);
                }}
              >
                {label(r)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="insight-chart">
        <div
          className="insight-bars focus-ring"
          tabIndex={0}
          role="slider"
          aria-label={noun}
          aria-valuemin={1}
          aria-valuemax={points.length}
          aria-valuenow={(hover ?? points.length - 1) + 1}
          aria-valuetext={index ? description(index) : total + " " + noun}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            select(
              Math.max(
                0,
                Math.min(
                  points.length - 1,
                  Math.round(
                    ((e.clientX - rect.left) * (points.length - 1)) /
                      rect.width,
                  ),
                ),
              ),
            );
          }}
          onPointerLeave={() => select(undefined)}
          onFocus={() => select(points.length - 1)}
          onBlur={() => select(undefined)}
          onKeyDown={(e) => {
            const n = hover ?? points.length - 1;
            const key = e.key;
            if (
              ![
                "ArrowLeft",
                "ArrowRight",
                "ArrowUp",
                "ArrowDown",
                "Home",
                "End",
              ].includes(key)
            )
              return;
            e.preventDefault();
            select(
              key === "Home"
                ? 0
                : key === "End"
                  ? points.length - 1
                  : key === "ArrowLeft" || key === "ArrowDown"
                    ? Math.max(0, n - 1)
                    : Math.min(points.length - 1, n + 1),
            );
          }}
        >
          {ticks.map((tick) => (
            <span
              key={tick}
              aria-hidden
              className="insight-axis"
              style={{ top: y(tick) + "%" }}
            >
              {tick}
            </span>
          ))}
          <svg
            className="insight-plot"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden
          >
            {[views, viewers].map((line, i) => (
              <g key={i}>
                {points.length > 1 ? (
                  <>
                    <polygon
                      fill="currentColor"
                      points={"0,100 " + line + " 100,100"}
                    />
                    <polyline
                      points={line}
                      vectorEffect="non-scaling-stroke"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1"
                      strokeLinejoin="round"
                    />
                  </>
                ) : (
                  <polyline
                    points={"50,100 " + line}
                    vectorEffect="non-scaling-stroke"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                )}
              </g>
            ))}
          </svg>
          {points.map((p, i) => (
            <div
              key={p.date}
              aria-hidden
              data-current={i === hover || undefined}
              style={{ left: x(i) + "%" }}
            />
          ))}
          {index && hover !== undefined && (
            <span
              className="insight-point"
              style={{ left: "clamp(72px," + x(hover) + "%,100% - 72px)" }}
            >
              <strong>{date(index.date)}</strong>
              <span>
                {noun} <b>{index.count}</b>
              </span>
              <span>
                {unique} <b>{Math.min(index.count, 1)}</b>
              </span>
            </span>
          )}
        </div>
        <div className="insight-legend" aria-hidden>
          {labels.map((i) => (
            <span key={i} style={{ left: x(i) + "%" }}>
              {date(points[i].date)}
            </span>
          ))}
        </div>
      </div>
    </>
  );
}

function Analytics({ pageId, locale, info, data, edited }: PanelProps) {
  const zh = locale.startsWith("zh");
  const [history, set] = useState<PageViews>();
  const [denied, fail] = useState(false);
  const [clear, ask] = useState(false);
  useEffect(() => {
    let active = true;
    const read = () => {
      void localViews(info.userId, pageId)
        .then((n) => {
          if (active) {
            set(n);
            fail(false);
          }
        })
        .catch(() => {
          if (active) fail(true);
        });
    };
    read();
    const off = observeLocalViews(info.userId, pageId, read);
    return () => {
      active = false;
      off();
    };
  }, [info.userId, pageId]);
  const change = async (action: "allow" | "pause" | "clear") => {
    try {
      set(await localViews(info.userId, pageId, action));
      ask(false);
    } catch {
      toast.error(zh ? "无法保存浏览设置" : "Could not save view preferences");
    }
  };
  const person = (name: string, at: number | string) => (
    <div className="insight-person">
      <Avatar
        size={20}
        alt=""
        user={{
          id: name === info.name ? info.userId : name,
          name,
          avatarUrl: name === info.name ? info.avatarUrl : null,
        }}
      />
      <strong className="truncate">{name}</strong>
      <time title={new Date(at).toLocaleString(locale)}>
        {formatRelativeTime(at, { locale })}
      </time>
    </div>
  );
  const views = zh ? "浏览者" : "Viewers";
  const allow = zh ? "允许" : "Allow",
    pause = zh ? "暂停" : "Pause";
  return (
    <section className="insight-analytics">
      {history && <VisitGraph history={history} locale={locale} />}
      {denied && (
        <p role="alert">
          {zh
            ? "此设备未启用页面浏览记录。"
            : "View history is unavailable on this device."}
        </p>
      )}
      {history && (
        <>
          <h3>{views}</h3>
          <div className="insight-privacy">
            <div>
              <strong>
                {zh ? "记录本页浏览历史" : "Record views of this page"}
              </strong>
              <p>
                {zh
                  ? "浏览次数和上次打开时间只保存在本机。"
                  : "View counts and last visit stay on this device."}
              </p>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="insight-setting focus-ring" type="button">
                  {history.disabled ? pause : allow}
                  <ChevronDown />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="insight-privacy-menu">
                <DropdownMenuItem onSelect={() => void change("allow")}>
                  {allow}
                  {!history.disabled && <Check className="ms-auto" />}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void change("pause")}>
                  {pause}
                  {history.disabled && <Check className="ms-auto" />}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!history.last}
                  onSelect={() => ask(true)}
                >
                  <Trash2 />
                  {zh ? "清除浏览历史" : "Clear view history"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {clear && (
            <div className="insight-clear">
              <span>
                {zh
                  ? "清除本页的全部浏览记录？"
                  : "Clear all view history for this page?"}
              </span>
              <button
                type="button"
                className="focus-ring"
                onClick={() => ask(false)}
              >
                {zh ? "取消" : "Cancel"}
              </button>
              <button
                type="button"
                className="focus-ring"
                onClick={() => void change("clear")}
              >
                {zh ? "清除" : "Clear"}
              </button>
            </div>
          )}
          {history.last !== null && person(info.name, history.last)}
        </>
      )}
      <h3>{zh ? "编辑者" : "Editors"}</h3>
      <small>{zh ? "创建者" : "Created by"}</small>
      {person(info.createdBy, info.createdAt)}
      {edited.lastEditedBy && (
        <>
          <small>{zh ? "最近编辑者" : "Recently edited by"}</small>
          {person(edited.lastEditedBy, edited.updatedAt)}
        </>
      )}
      {data && data.updatedAt === edited.updatedAt && (
        <>
          <h3>{zh ? "页面统计" : "Page statistics"}</h3>
          <p className="insight-stats">
            {zh
              ? data.stats.words + " 词 · " + data.stats.chars + " 个字符"
              : data.stats.words +
                " words · " +
                data.stats.chars +
                " characters · " +
                data.stats.reading}
          </p>
        </>
      )}
    </section>
  );
}

function UpdateValue({ value }: { value: string | string[] }) {
  if (!Array.isArray(value)) return value;
  return (
    <table>
      <tbody>
        <tr>
          {value.map((cell, i) => (
            <td key={i}>{cell}</td>
          ))}
        </tr>
      </tbody>
    </table>
  );
}

function UpdateLines({
  pageId,
  update,
  zh,
}: {
  pageId: string;
  update: PageUpdate;
  zh: boolean;
}) {
  const { entry } = update;
  const [more, append] = useState<PageUpdate>();
  const [busy, wait] = useState(false);
  const remaining = more?.remaining ?? update.remaining;
  const changes = more?.changes ?? update.changes;
  const expand = async () => {
    if (busy) return;
    wait(true);
    const { id, previousId, createdAt } = entry;
    const result = await safeAction(() =>
      pageUpdatesAction(pageId, {
        id,
        previousId,
        createdAt,
        offset: changes.length,
      }),
    );
    wait(false);
    if (!result.ok || "error" in result.value || !result.value.updates.length) {
      toast.error(
        zh
          ? "无法展开这次更新，请重新打开更新记录。"
          : "Reopen Updates to load these changes.",
      );
      return;
    }
    const next = result.value.updates[0];
    append({ ...next, changes: [...changes, ...next.changes] });
  };
  return (
    <>
      {changes.map((item, i) => (
        <div key={i} className="insight-line" data-block={item.block}>
          {item.block === "title" && (
            <span className="insight-field">
              <CaseSensitive aria-hidden />
              {zh ? "标题" : "Title"}
            </span>
          )}
          {item.before && (
            <>
              {item.block !== "title" && (
                <span>{zh ? "已删除" : "Deleted"}</span>
              )}
              <del>
                <UpdateValue value={item.before} />
              </del>
            </>
          )}
          {item.after && (
            <ins>
              <UpdateValue value={item.after} />
            </ins>
          )}
          {!item.before && !item.after && (
            <span>{zh ? "区块已修改" : "Block changed"}</span>
          )}
        </div>
      ))}
      {remaining > 0 && (
        <button
          type="button"
          className="insight-remaining focus-ring"
          onClick={() => void expand()}
          disabled={busy}
          aria-busy={busy}
        >
          {busy
            ? zh
              ? "正在加载…"
              : "Loading…"
            : zh
              ? "再查看 " + remaining + " 处更改"
              : "View " + remaining + " more"}
        </button>
      )}
    </>
  );
}

function Updates({ pageId, info, title, locale, edited, path }: PanelProps) {
  const zh = locale.startsWith("zh");
  const [items, set] = useState<PageUpdate[]>();
  const [error, fail] = useState("");
  const [refresh, reload] = useState(0);
  const [revision, open] = useState<{ id?: string | null }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const loaded = useRef(false);
  useEffect(() => {
    let live = true;
    fail("");
    const load = async () => {
      // Only a user-initiated open or retry should force a pending save.
      // Background refreshes follow committed edits without touching the caret.
      if (!loaded.current && !(await flushLivePages([pageId])))
        throw Error(
          zh ? "请先保存当前草稿。" : "Save the current draft first.",
        );
      if (!live) return;
      const response = await safeAction(() => pageUpdatesAction(pageId));
      if (!live) return;
      if (!response.ok) fail(response.error);
      else if ("error" in response.value) fail(response.value.error);
      else {
        loaded.current = true;
        set(response.value.updates);
      }
    };
    const run = () =>
      void load().catch((reason) => {
        if (live)
          fail(reason instanceof Error ? reason.message : String(reason));
      });
    const timer = loaded.current ? window.setTimeout(run, 240) : undefined;
    if (!loaded.current) run();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [pageId, edited.updatedAt, refresh, zh]);
  return (
    <section className="insight-updates">
      {error && (
        <div className="insight-error" role="alert">
          {error}
          <button
            type="button"
            className="focus-ring"
            onClick={() => {
              loaded.current = false;
              reload((n) => n + 1);
            }}
          >
            <RefreshCw />
            {zh ? "重试" : "Retry"}
          </button>
        </div>
      )}
      {!items && !error && (
        <div role="status" className="insight-loading">
          <span className="sr-only">{zh ? "正在加载…" : "Loading…"}</span>
          {[0, 1].map(i => (
            <div aria-hidden="true" className="insight-loading-row" key={i}>
              <div className="notion-skeleton animate-shimmer size-6 rounded-full" />
              <div>
                {[55, 94, 85, 68].map(width => (
                  <div className="notion-skeleton animate-shimmer" key={width}
                    style={{ width: width + "%", height: 7, marginBlock: "8px 13px", borderRadius: 4 }} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {items?.map((update) => {
        const { entry } = update;
        const author = entry.author ?? info.name;
        const when = new Date(entry.createdAt);
        const action = {
          restore: zh ? "恢复了" : "restored",
          undo: zh ? "撤销了对以下页面的修改" : "undid edits to",
          original: zh ? "创建了" : "created",
          person: zh ? "编辑了" : "edited",
          agent: zh ? "编辑了" : "edited",
        }[entry.kind];
        return (
          <article className="insight-update" key={entry.id ?? "current"}>
            <Avatar
              size={24}
              alt=""
              user={{
                id: author === info.name ? info.userId : author,
                name: author,
                avatarUrl: author === info.name ? info.avatarUrl : null,
              }}
            />
            <div>
              <h3>
                {author === info.name ? (zh ? "你" : "You") : author}
                {zh && author === info.name ? "" : " "}
                {action}{" "}
                <strong>{entry.title || (zh ? "无标题" : "Untitled")}</strong>
              </h3>
              <time
                dateTime={entry.createdAt}
                title={when.toLocaleString(locale)}
              >
                {activityTime(entry.createdAt, Date.now(), locale)}
                {path && <> · {path}</>}
              </time>
              {entry.label && <p>{entry.label}</p>}
              <UpdateLines
                key={entry.createdAt + ":" + entry.previousId}
                pageId={pageId}
                update={update}
                zh={zh}
              />
            </div>
            <Tooltip
              label={zh ? "查看此次更新的版本" : "View version for this update"}
            >
              <button
                className="shell-icon focus-ring"
                type="button"
                onClick={(event) => {
                  trigger.current = event.currentTarget;
                  open({ id: entry.id });
                }}
                aria-label={zh ? "查看此版本" : "View this version"}
              >
                <History />
              </button>
            </Tooltip>
          </article>
        );
      })}
      {items && (
        <button
          type="button"
          className="insight-all focus-ring"
          onClick={(event) => {
            trigger.current = event.currentTarget;
            open({});
          }}
        >
          <History />
          {zh ? "查看所有版本" : "View all versions"}
        </button>
      )}
      {revision && (
        <VersionDialog
          pageId={pageId}
          current={{ title, updatedAt: edited.updatedAt }}
          locale={locale}
          versions={[]}
          initialId={revision.id}
          onClose={() => {
            open(undefined);
            reload((n) => n + 1);
          }}
          returnFocusRef={trigger}
        />
      )}
    </section>
  );
}

export function PageInsights(
  props: PanelProps & { initialTab?: "updates" | "analytics" },
) {
  const zh = props.locale.startsWith("zh");
  const [active, choose] = useState(props.initialTab === "updates" ? 0 : 1);
  const buttons = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (props.focusOnOpen)
      buttons.current
        ?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
        ?.focus({ preventScroll: true });
  }, [props.focusOnOpen]);
  const tabs = (
    <div
      role="tablist"
      aria-label={zh ? "更新与分析" : "Updates & analytics"}
      ref={buttons}
      className="insight-tabs"
      onKeyDown={(e) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const next = e.key === "Home" ? 0 : e.key === "End" ? 1 : 1 - active;
        choose(next);
        buttons.current?.querySelectorAll("button")[next]?.focus();
      }}
    >
      {(zh ? ["更新", "分析"] : ["Updates", "Analytics"]).map((label, i) => (
        <button
          type="button"
          key={label}
          role="tab"
          id={"insight-tab-" + i + "-" + props.pageId}
          aria-controls={
            i === active ? "insight-content-" + props.pageId : undefined
          }
          tabIndex={i === active ? 0 : -1}
          aria-selected={active === i}
          className="focus-ring"
          onClick={() => choose(i)}
        >
          {label}
        </button>
      ))}
    </div>
  );
  return (
    <DiscussionPane
      locale={props.locale}
      pageId={props.pageId}
      close={props.close}
      tabs={tabs}
    >
      <div
        role="tabpanel"
        id={"insight-content-" + props.pageId}
        aria-labelledby={"insight-tab-" + active + "-" + props.pageId}
      >
        {active === 1 ? <Analytics {...props} /> : <Updates {...props} />}
      </div>
    </DiscussionPane>
  );
}

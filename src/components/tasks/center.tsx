"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { CircleHelp, Star } from "lucide-react";
import { toast } from "sonner";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  optionFor,
  parseTaskView,
  visibleTasks,
  type TaskActions,
  type TaskPatch,
  type TaskSnapshot,
  type NewTask,
} from "@/lib/my-tasks";
import {
  useDevicePreference,
  readPreference,
  writePreference,
  useFavoriteTasks,
} from "../device-preferences";
import type { CommentAuthor } from "../comment-panel";
import type { DBRow } from "../database/database-types";
import { RecordMenu } from "../database/row-discussions";
import { COLUMN_COMMENT, type ColumnRequest } from "../database/cell-comment";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import { TaskToolbar, TaskSettings, type TaskSection } from "./controls";
import { TaskList } from "./list";
import { useLocalDay, useTasks } from "./use-tasks";
const TaskSourcePicker = dynamic(() =>
  import("./source-picker").then((m) => m.TaskSourcePicker),
);
const TaskLayouts = dynamic(() =>
  import("./layouts").then((m) => m.TaskLayouts),
);
const TaskPeek = dynamic(() => import("./overlays").then((m) => m.TaskPeek));
const TaskDiscussion = dynamic(() =>
  import("./overlays").then((m) => m.TaskDiscussion),
);
const CreateTask = dynamic(() =>
  import("./overlays").then((m) => m.CreateTask),
);

type Props = {
  workspaceId: string;
  viewer: CommentAuthor;
  locale: string;
  slug: string;
  snapshot: TaskSnapshot;
  today: string;
};
export function TaskCenter({
  workspaceId,
  viewer,
  locale,
  slug,
  snapshot,
  today: initial,
}: Props) {
  const t = (key: string) => desktopLabel(locale, key);
  const router = useRouter();
  const day = useLocalDay(initial);
  const key = `latent:task-view:${workspaceId}:${viewer.id}`;
  const pref = useDevicePreference(key);
  const [favorite, star] = useFavoriteTasks(workspaceId, viewer.id);
  const [query, search] = useState("");
  const [section, show] = useState<TaskSection | null>(null);
  const [picking, pick] = useState(false);
  const [seed, add] = useState<NewTask>();
  const [peek, change] = useState("");
  const [request, discuss] = useState<ColumnRequest>();
  const { entries, edits, sources, byId, loading, failed } = useTasks(
    workspaceId,
    snapshot,
    locale,
  );
  const view = useMemo(() => {
    const next = parseTaskView(pref);
    if (!byId.has(next.source)) next.source = "";
    return next;
  }, [pref, byId]);
  const patch: TaskPatch = (update) => {
    const next = { ...parseTaskView(readPreference(key)), ...update };
    if (!writePreference(key, JSON.stringify(next)))
      toast.error(t("Could not save view settings"));
  };
  const rows = useMemo(
    () => visibleTasks(entries, sources, view, query, day, locale),
    [entries, sources, view, query, day, locale],
  );
  const full = useMemo(
    () => new Map(entries.map((row) => [row.id, row])),
    [entries],
  );
  const menu = useMemo(
    () =>
      new Map<string, DBRow>(
        rows.map(({ id, title, icon, locked }) => [
          id,
          { id, title, icon, locked, propertyValues: [] },
        ]),
      ),
    [rows],
  );
  const surface = useRef<HTMLDivElement>(null);
  const marker = "tasks:" + workspaceId;
  useEffect(() => {
    const onRequest = (event: Event) => {
      const detail = (event as CustomEvent<ColumnRequest>).detail;
      if (detail?.owner !== marker || !surface.current?.contains(detail.origin))
        return;
      const task = full.get(detail.pageId);
      if (task) discuss({ ...detail, owner: task.source });
    };
    window.addEventListener(COLUMN_COMMENT, onRequest);
    return () => window.removeEventListener(COLUMN_COMMENT, onRequest);
  }, [marker, full]);

  const configure = () => pick(true);
  const actions: TaskActions = {
    ...edits,
    open(row) {
      if (view.open === "page") router.push("/w/" + slug + "/" + row.id);
      else change(row.id);
    },
    create(seed = {}) {
      if (!sources.length) {
        configure();
        return;
      }
      const target = seed.source || view.source;
      const allowed = sources.filter(
        (source) =>
          !source.locked &&
          (!seed.day || source.due) &&
          optionFor(source, seed.state ?? "todo"),
      );
      if (
        !allowed.length ||
        (target && !allowed.some((s) => s.id === target))
      ) {
        toast.message(t("No editable source matches this task."), {
          action: { label: t("Task sources"), onClick: configure },
        });
        return;
      }
      add({ ...seed, source: target || allowed[0].id });
    },
  };
  const props = {
    locale,
    slug,
    sources,
    view,
    patch,
    section,
    show,
    configure,
  };
  const list = { workspaceId, slug, locale, view, rows, actions, sources };
  const favoriteLabel = t(
    favorite ? "Remove from favorites" : "Add to favorites",
  );
  const inList = view.layout === "LIST" || view.layout === "TABLE";
  const reload = () => router.refresh();
  return (
    <div className="task-center">
      <div className="task-utilities">
        <button
          className="shell-icon focus-ring"
          aria-pressed={favorite}
          aria-label={favoriteLabel}
          title={favoriteLabel}
          onClick={() => {
            if (!star(!favorite))
              toast.error(t("Could not save view settings"));
          }}
        >
          <Star />
        </button>
        <Popover>
          <PopoverTrigger asChild>
            <button
              className="shell-icon focus-ring"
              aria-label={t("About My tasks")}
              title={t("About My tasks")}
            >
              <CircleHelp />
            </button>
          </PopoverTrigger>
          <PopoverContent className="task-help" align="end">
            <strong>{t("My tasks")}</strong>
            <p>
              {locale.startsWith("zh")
                ? "汇总不同数据库里分配给你的任务，没有负责人列的数据库会作为个人清单。修改会同步到原表。"
                : "See tasks assigned to you across databases. Lists without an assignee are personal. Changes are saved to the original database."}
            </p>
            <button className="focus-ring" onClick={configure}>
              {t("Task sources")}
            </button>
          </PopoverContent>
        </Popover>
      </div>
      <h1>{t("My tasks")}</h1>
      <TaskToolbar
        {...props}
        create={() => actions.create()}
        query={query}
        search={search}
      />
      <div className="task-space">
        <div
          className="task-surface scrollbar-thin"
          ref={surface}
          data-layout={view.layout}
          data-row-database={marker}
          aria-busy={loading}
          onClickCapture={(event) => {
            if (
              inList ||
              event.defaultPrevented ||
              event.button !== 0 ||
              event.altKey ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey
            )
              return;
            const target = event.target;
            if (
              !(target instanceof Element) ||
              !surface.current?.contains(target) ||
              target.closest(
                "button,input,textarea,select,[contenteditable=true],[role=menu],[role=listbox]",
              )
            )
              return;
            const href = target.closest("a")?.getAttribute("href");
            const prefix = "/w/" + slug + "/";
            if (!href?.startsWith(prefix)) return;
            const row = full.get(href.slice(prefix.length).split(/[?#]/)[0]);
            if (row) {
              event.preventDefault();
              actions.open(row);
            }
          }}
        >
          {snapshot.unavailable > 0 && (
            <div className="task-message" role="status">
              {t("A task source is no longer available.")}
              <button className="focus-ring" onClick={configure}>
                {t("Review sources")}
              </button>
            </div>
          )}
          {!sources.length ? (
            <div className="task-message">
              <span>{t("Choose the databases to show here.")}</span>
              <button className="focus-ring" onClick={configure}>
                {t("Task sources")}
              </button>
            </div>
          ) : (
            <>
              {!loading &&
                !failed &&
                !rows.length &&
                (query || entries.length > 0) && (
                  <div className="task-message">
                    {t("No tasks match these filters.")}
                    <button
                      className="focus-ring"
                      onClick={() => {
                        search("");
                        if (!view.locked)
                          patch({
                            mine: false,
                            state: "any",
                            due: "any",
                            source: "",
                          });
                        else show("settings");
                      }}
                    >
                      {t(view.locked ? "View settings" : "Clear filters")}
                    </button>
                  </div>
                )}
              {inList ? (
                <TaskList {...list} today={day} />
              ) : (
                <TaskLayouts {...list} user={viewer} />
              )}
            </>
          )}
          {loading && (
            <div className="task-message" role="status">
              {t("Loading tasks…")}
            </div>
          )}
          {failed && (
            <div className="task-message" role="alert">
              {t("Some tasks could not be loaded.")}
              <button className="focus-ring" onClick={reload}>
                {t("Retry")}
              </button>
            </div>
          )}
          <RecordMenu
            surface={surface}
            rows={menu}
            locale={locale}
            slug={slug}
            open={(row) => {
              const entry = full.get(row.id);
              if (entry) actions.open(entry);
            }}
          />
        </div>
        {section && <TaskSettings {...props} />}
      </div>
      {picking && (
        <TaskSourcePicker
          {...{ locale, workspaceId, snapshot }}
          close={() => pick(false)}
        />
      )}
      {seed && (
        <CreateTask
          {...{ locale, slug, sources, seed }}
          revision={snapshot.revision}
          close={() => add(undefined)}
        />
      )}
      {peek && (
        <TaskPeek
          {...list}
          rows={menu.has(peek) ? rows : entries}
          id={peek}
          change={change}
          databases={snapshot.databases}
        />
      )}
      {request && (
        <TaskDiscussion
          {...{ request, workspaceId, slug, locale, viewer }}
          close={() => discuss(undefined)}
        />
      )}
    </div>
  );
}

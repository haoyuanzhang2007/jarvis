"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Description, Title } from "@radix-ui/react-dialog";
import { ChevronDown, ChevronRight, Plus, Settings2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  TASK_SOURCE_LIMIT,
  defaultTaskBinding,
  doneOption,
  taskStatusField,
  type TaskBinding,
  type TaskDatabase,
  type TaskSnapshot,
} from "@/lib/my-tasks";
import { createPageAction } from "@/server/actions/pages";
import { saveTaskSourcesAction } from "@/server/actions/my-tasks";
import { Dialog, DialogContent } from "../ui/dialog";
import { PageGlyph } from "../page-glyph";
import { useWorkspacePages } from "../workspace-pages";

function Columns({
  source,
  item,
  locale,
  change,
}: {
  source: TaskDatabase;
  item: TaskBinding;
  locale: string;
  change: (patch: Partial<TaskBinding>) => void;
}) {
  const t = (key: string) => desktopLabel(locale, key);
  const states = source.fields.filter(taskStatusField);
  const state = states.find((field) => field.id === item.status);
  const options = (
    field: "owner" | "due" | "place",
    type: string,
    label: string,
    empty: string,
  ) => {
    const fields = source.fields.filter((f) => f.type === type);
    if (!fields.length) return null;
    return (
      <label>
        {t(label)}
        <select
          value={item[field] || ""}
          onChange={(event) => change({ [field]: event.target.value || null })}
        >
          <option value="">{t(empty)}</option>
          {fields.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
    );
  };
  return (
    <section className="task-bindings">
      <label>
        {t("Status")}
        <select
          value={item.status}
          onChange={(e) => {
            const selected = states.find((f) => f.id === e.currentTarget.value);
            if (selected)
              change({ status: selected.id, done: doneOption(selected) });
          }}
        >
          {states.map((f) => (
            <option value={f.id} key={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      {state && state.type !== "CHECKBOX" && (
        <label>
          {t("Completed when")}
          <select
            value={item.done || ""}
            onChange={(e) => change({ done: e.target.value })}
          >
            {state.options.map((o) => (
              <option value={o.id} key={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {options("owner", "PEOPLE", "Assignee", "Personal list")}
      {options("due", "DATE", "Due", "None")}
      {options("place", "PLACE", "Place", "None")}
    </section>
  );
}

export function TaskSourcePicker({
  locale,
  workspaceId,
  snapshot,
  close,
}: {
  locale: string;
  workspaceId: string;
  snapshot: TaskSnapshot;
  close: () => void;
}) {
  const t = (key: string) => desktopLabel(locale, key);
  const zh = locale.startsWith("zh");
  const router = useRouter();
  const pages = useWorkspacePages();
  const { databases, bindings, revision } = snapshot;
  const initial = useRef(revision);
  const [list, set] = useState(bindings);
  const [busy, start] = useTransition();
  const [filter, search] = useState("");
  const [details, toggle] = useState("");
  const [explain, help] = useState(false);
  const [added, select] = useState("");
  const [stale, setStale] = useState(false);
  const query = filter.trim().normalize("NFKC").toLowerCase();
  const selected = useMemo(
    () => new Map(databases.map((d) => [d.id, d])),
    [databases],
  );
  const available = databases.filter(
    (db) =>
      !list.some((item) => item.id === db.id) &&
      db.title.normalize("NFKC").toLowerCase().includes(query),
  );
  const full = list.length >= TASK_SOURCE_LIMIT;
  function add(db: TaskDatabase) {
    const binding = defaultTaskBinding(db);
    if (!binding || full) return;
    set((prev) =>
      prev.some((p) => p.id === db.id) ? prev : [...prev, binding],
    );
  }
  useEffect(() => {
    if (!added) return;
    const source = selected.get(added);
    if (!source) {
      const timer = window.setTimeout(() => {
        select("");
        setStale(true);
      }, 6000);
      return () => clearTimeout(timer);
    }
    const binding = defaultTaskBinding(source);
    if (binding)
      set((prev) =>
        prev.length >= TASK_SOURCE_LIMIT || prev.some((p) => p.id === added)
          ? prev
          : [...prev, binding],
      );
    select("");
  }, [selected, added]);
  function create() {
    if (full || busy) return;
    start(async () => {
      const result = await safeAction(
        () =>
          createPageAction({
            workspaceId,
            type: "DATABASE",
            sourcePreset: "tasks",
            emptyDatabase: true,
            title: t("Tasks Tracker"),
          }),
        { locale, retries: 0 },
      );
      if (!result.ok) toast.error(result.error);
      else if ("error" in result.value) toast.error(result.value.error);
      else {
        select(result.value.id);
        search("");
        router.refresh();
      }
    });
  }
  const save = () =>
    start(async () => {
      const result = await safeAction(
        () => saveTaskSourcesAction(workspaceId, initial.current, list),
        { locale, retries: 0 },
      );
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      if (!result.value) {
        setStale(true);
        router.refresh();
        return;
      }
      close();
    });
  const name = (db: TaskDatabase) => {
    const parent = db.parentId && pages.get(db.parentId)?.title;
    return (
      <>
        <PageGlyph type="DATABASE" icon={db.icon} />
        <span>
          <b className="truncate">{db.title || t("Untitled")}</b>
          {parent && <small className="truncate">{parent}</small>}
        </span>
      </>
    );
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) close();
      }}
    >
      <DialogContent
        className="task-source-picker"
        overlayClassName="tasks-scrim"
      >
        <button
          className="shell-icon focus-ring"
          aria-label={t("Close")}
          disabled={busy}
          onClick={close}
        >
          <X />
        </button>
        <Title>{t("Add task sources")}</Title>
        <Description>
          {zh
            ? "最多选择 10 个数据库，它们的任务会显示在「我的任务」中。"
            : "Select up to 10 sources. Tasks from these databases will appear in My tasks."}
        </Description>
        <div className="task-choices">
          <div className="task-find">
            <input
              autoFocus
              aria-label={t("Search for a database")}
              placeholder={t("Search for a database")}
              value={filter}
              onChange={(event) => search(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.nativeEvent.isComposing &&
                  available[0]
                )
                  add(available[0]);
              }}
            />
            <div className="task-choice-list scrollbar-thin">
              {available.map((db) => (
                <button
                  key={db.id}
                  className="task-choice focus-ring"
                  disabled={busy || full}
                  onClick={() => add(db)}
                >
                  {name(db)}
                  <Plus />
                </button>
              ))}
              {!available.length && filter && <p>{t("No results")}</p>}
              {!filter && !full && (
                <button
                  className="task-choice task-new-db focus-ring"
                  disabled={busy || !!added}
                  onClick={create}
                >
                  <Plus />
                  {t("New task database")}
                </button>
              )}
            </div>
          </div>
          <div className="task-picked scrollbar-thin">
            <p>
              {zh
                ? "已选择 " + list.length + " / 10"
                : list.length + " of 10 selected"}
            </p>
            {list.map((item) => {
              const db = selected.get(item.id);
              if (!db) return null;
              const expanded = details === db.id;
              return (
                <div key={item.id}>
                  <div className="task-selected">
                    <button
                      className="task-choice focus-ring"
                      aria-expanded={expanded}
                      disabled={busy}
                      title={t("Choose task properties")}
                      onClick={() => toggle(expanded ? "" : db.id)}
                    >
                      {name(db)}
                      {expanded ? <ChevronDown /> : <Settings2 />}
                    </button>
                    <button
                      className="shell-icon focus-ring"
                      disabled={busy}
                      onClick={() => set(list.filter((r) => r.id !== item.id))}
                      aria-label={t("Remove source") + " · " + db.title}
                    >
                      <X />
                    </button>
                  </div>
                  {expanded && (
                    <Columns
                      locale={locale}
                      source={db}
                      item={item}
                      change={(change) =>
                        set(
                          list.map((row) =>
                            row.id === item.id ? { ...row, ...change } : row,
                          ),
                        )
                      }
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
        {explain && (
          <p className="task-source-hint">
            {zh
              ? "任务数据库需要状态、单选或复选框属性。点击已选择的数据库，可以指定完成状态、截止日期、负责人和地点。个人清单可不设置负责人。"
              : "Use a Status, Select or Checkbox property to track completion. Click a selected source to choose its status, due date, assignee and place. Personal lists can omit the assignee."}
          </p>
        )}
        {stale && (
          <p role="alert">
            {t(
              "Task sources changed. Reopen this window to use the latest version.",
            )}
          </p>
        )}
        <footer>
          <button
            className="focus-ring"
            onClick={() => help(!explain)}
            aria-expanded={explain}
          >
            {t("Don’t see your tasks?")}
            <ChevronRight />
          </button>
          <button
            className="meeting-new focus-ring"
            onClick={save}
            disabled={busy || !!added || stale}
          >
            {t("Done")}
          </button>
        </footer>
      </DialogContent>
    </Dialog>
  );
}

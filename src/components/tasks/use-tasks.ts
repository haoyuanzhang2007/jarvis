"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useOptimistic,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { datePartsIn } from "@/lib/date-draft";
import {
  bindTaskSources,
  optionValue,
  stateFor,
  type TaskActions,
  type TaskEntry,
  type TaskSnapshot,
} from "@/lib/my-tasks";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  notifyRowChanges,
  trackRowWrite,
  watchRowChanges,
} from "@/lib/row-sync";
import { moreTasksAction } from "@/server/actions/my-tasks";
import {
  editSelectedCellsAction,
  rescheduleRowAction,
} from "@/server/actions/database";
import { updatePageAction } from "@/server/actions/pages";

export function useLocalDay(initial: string) {
  const [day, set] = useState(initial);
  useEffect(() => {
    let tick = 0;
    const refresh = () => {
      const now = new Date();
      set(
        datePartsIn(
          now,
          Intl.DateTimeFormat().resolvedOptions().timeZone,
        ).slice(0, 10),
      );
      const midnight = new Date(+now);
      midnight.setHours(24, 0, 0, 20);
      clearTimeout(tick);
      tick = window.setTimeout(refresh, +midnight - +now);
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      clearTimeout(tick);
    };
  }, []);
  return day;
}

type Page = {
  root: TaskSnapshot;
  entries: TaskEntry[];
  failed: boolean;
  complete: boolean;
};
type Operation = () => Promise<{ ok: true } | { error: string }>;
type Update = { id: string; patch: Partial<TaskEntry> };
export function useTasks(
  workspaceId: string,
  snapshot: TaskSnapshot,
  locale: string,
) {
  const router = useRouter();
  const sources = useMemo(
    () => bindTaskSources(snapshot.databases, snapshot.bindings),
    [snapshot],
  );
  const byId = useMemo(() => new Map(sources.map((s) => [s.id, s])), [sources]);
  const [tail, publish] = useState<Page>();
  const current = tail?.root === snapshot ? tail : undefined;
  const rows = current?.entries ?? snapshot.entries;
  const [entries, stage] = useOptimistic(rows, (all, update: Update) =>
    all.map((row) =>
      row.id === update.id ? { ...row, ...update.patch } : row,
    ),
  );
  const [, start] = useTransition();
  const t = useCallback((key: string) => desktopLabel(locale, key), [locale]);
  useEffect(() => {
    if (!snapshot.cursor) return;
    let active = true;
    const load = async () => {
      const binding = JSON.stringify(snapshot.bindings);
      let entries = snapshot.entries;
      let cursor = snapshot.cursor;
      while (cursor && active) {
        const from: string = cursor;
        const next = await safeAction(
          () => moreTasksAction(workspaceId, snapshot.revision, from),
          { locale },
        );
        if (!active) return;
        if (
          !next.ok ||
          !next.value ||
          next.value.cursor === from ||
          JSON.stringify(next.value.bindings) !== binding
        ) {
          publish({ root: snapshot, entries, failed: true, complete: false });
          return;
        }
        entries = entries.concat(next.value.entries);
        cursor = next.value.cursor;
        publish({ root: snapshot, entries, failed: false, complete: !cursor });
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [workspaceId, snapshot, locale]);

  useEffect(() => {
    const ids = new Set(rows.map((r) => r.id));
    let timer = 0;
    const unwatch = watchRowChanges((items, remote, membership) => {
      if (
        !remote ||
        (!(membership && byId.has(membership)) &&
          !items.some((id) => ids.has(id) || byId.has(id)))
      )
        return;
      clearTimeout(timer);
      timer = window.setTimeout(() => router.refresh(), 100);
    });
    return () => {
      clearTimeout(timer);
      unwatch();
    };
  }, [rows, router, byId]);

  function transact(
    row: TaskEntry,
    patch: Partial<TaskEntry>,
    apply: Operation,
    reverse: Operation,
    message: string,
  ) {
    if (row.locked) return Promise.resolve(false);
    function run(forward: boolean) {
      const draft = forward
        ? patch
        : Object.fromEntries(
            Object.keys(patch).map((key) => [key, row[key as keyof TaskEntry]]),
          );
      return new Promise<boolean>((resolve) =>
        start(async () => {
          stage({ id: row.id, patch: draft });
          const result = await safeAction(
            () => trackRowWrite(forward ? apply() : reverse()),
            { locale, retries: 0 },
          );
          const error = !result.ok
            ? result.error
            : "error" in result.value
              ? t(result.value.error)
              : null;
          if (error !== null) {
            toast.error(error);
            router.refresh();
            resolve(false);
            return;
          }
          notifyRowChanges([row.id], row.source);
          if (forward)
            toast.success(t(message), {
              action: { label: t("Undo"), onClick: () => void run(false) },
            });
          resolve(true);
        }),
      );
    }
    return run(true);
  }
  const edits: Omit<TaskActions, "open" | "create"> = {
    status(row, option) {
      const source = byId.get(row.source);
      if (!source || option === row.option) return Promise.resolve(!!source);
      const next = optionValue(source, option);
      const modify = (before: unknown, after: unknown) => () =>
        editSelectedCellsAction(row.source, source.status, [
          { rowId: row.id, before, after },
        ]);
      const state = stateFor(source, option);
      return transact(
        row,
        { state, option, rawStatus: next },
        modify(row.rawStatus, next),
        modify(next, row.rawStatus),
        state === "done" ? "Task completed" : "Status updated",
      );
    },
    due(row, date) {
      const propertyId = byId.get(row.source)?.due;
      if (!propertyId) {
        toast.message(t("Choose a date property in Task sources."));
        return Promise.resolve(false);
      }
      const modify =
        (before: TaskEntry["start"], after: TaskEntry["start"]) => () =>
          rescheduleRowAction(row.source, row.id, [
            { propertyId, before, after },
          ]);
      return transact(
        row,
        { start: date },
        modify(row.start, date),
        modify(date, row.start),
        "Due date updated",
      );
    },
    place(row, value) {
      const propertyId = byId.get(row.source)?.place;
      if (!propertyId) {
        toast.message(t("Choose a place property in Task sources."));
        return Promise.resolve(false);
      }
      const modify = (before: unknown, after: unknown) => () =>
        editSelectedCellsAction(row.source, propertyId, [
          { rowId: row.id, before, after },
        ]);
      return transact(
        row,
        { place: value },
        modify(row.place, value),
        modify(value, row.place),
        "Place updated",
      );
    },
    rename(row, title) {
      const modify = (ifTitleMatches: string, title: string) => () =>
        updatePageAction(row.id, { title, ifTitleMatches });
      return transact(
        row,
        { title },
        modify(row.title, title),
        modify(title, row.title),
        "Task renamed",
      );
    },
  };
  return {
    entries,
    edits,
    sources,
    byId,
    loading: !!snapshot.cursor && !current?.complete && !current?.failed,
    failed: current?.failed,
  };
}

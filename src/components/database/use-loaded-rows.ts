"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { watchRowChanges } from "@/lib/row-sync";
import { refreshDatabaseRowsAction } from "@/server/actions/database";
import type { DBRow } from "./database-types";
import {
  mergeLoadedRows,
  planRowRefresh,
  type LoadedWindow,
} from "./loaded-rows";

/** A router refresh supplies only the first keyset window. Keep the already
 * loaded tail, cursor and scroll position while refreshing changed records. */
export function useLoadedRows(
  databaseId: string,
  { head, rows, peekId, hasMore, through }: LoadedWindow,
  setRows: Dispatch<SetStateAction<DBRow[]>>,
  setPeek: Dispatch<SetStateAction<DBRow | null>>,
  locale: string,
) {
  const router = useRouter();
  const current = useRef({ head, rows, peekId, hasMore, through });
  const reconcile = useRef<((ids: string[]) => void) | null>(null);
  useLayoutEffect(() => {
    const prior = current.current;
    current.current = { head, rows, peekId, hasMore, through };
    if (prior.head !== head && through) {
      // A restored row at the front can push the former hundredth row into
      // the next window. Re-read it to distinguish displacement from deletion.
      const visible = new Set([...head, ...rows].map((r) => r.id));
      const missing = prior.head
        .map((r) => r.id)
        .filter((id) => !visible.has(id));
      if (missing.length) reconcile.current?.(missing);
    }
  }, [head, rows, peekId, hasMore, through]);

  useEffect(() => {
    const pending = new Set<string>();
    let running = false,
      disposed = false,
      route = false;
    let timer: number | undefined;
    const schedule = () => {
      if (
        !running &&
        !disposed &&
        (pending.size || route) &&
        timer === undefined
      )
        timer = window.setTimeout(() => {
          timer = undefined;
          void refresh();
        }, 36);
    };
    async function refresh() {
      running = true;
      try {
        if (route) {
          route = false;
          router.refresh();
        }
        if (!pending.size) return;
        const loaded = new Map(
          current.current.rows.map((row) => [row.id, row]),
        );
        const requested = new Map<string, DBRow | undefined>();
        for (const id of pending) {
          if (requested.size >= 100) break;
          pending.delete(id);
          requested.set(id, loaded.get(id));
        }
        const out = await safeAction(
          () => refreshDatabaseRowsAction(databaseId, [...requested.keys()]),
          { locale, retries: 0 },
        );
        if (disposed) return;
        if (!out.ok || "error" in out.value) {
          pending.clear();
          toast.error(
            locale.startsWith("zh")
              ? "未能刷新记录，请重新打开表格。"
              : "Couldn’t refresh records. Reopen the database.",
          );
          return;
        }
        const { rows: next } = out.value;
        const latest = current.current;
        const headIds = new Set(latest.head.map((r) => r.id));
        const tail = next.filter((r) => !headIds.has(r.id));
        if (latest.through)
          setRows((before) =>
            mergeLoadedRows(
              before,
              requested,
              tail,
              latest.hasMore,
              latest.through,
            ),
          );
        if (latest.peekId && requested.has(latest.peekId)) {
          const updated = next.find((r) => r.id === latest.peekId);
          setPeek((before) =>
            before?.id === latest.peekId ? (updated ?? null) : before,
          );
        }
      } finally {
        running = false;
        schedule();
      }
    }
    reconcile.current = (ids) => {
      for (const id of ids) pending.add(id);
      schedule();
    };
    const off = watchRowChanges((ids, remote, membership) => {
      const plan = planRowRefresh(databaseId, current.current, ids, membership);
      if (remote && plan.refreshHead) route = true;
      for (const id of plan.tail) pending.add(id);
      schedule();
    });
    return () => {
      disposed = true;
      reconcile.current = null;
      window.clearTimeout(timer);
      off();
    };
  }, [databaseId, setRows, setPeek, locale, router]);
}

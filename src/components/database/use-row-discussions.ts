"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { recentlyDiscussed, watchDiscussions } from "@/lib/discussion-updates";
import {
  mergeRowDiscussions,
  type RowDiscussions,
} from "@/lib/row-discussions";
import { getRowDiscussionCountsAction } from "@/server/actions/database";
import type { DBRow } from "./database-types";

/** Keep the current editor and the cursor window intact. Never apply a
 * returned title or cell value over a newer local edit just to update a count. */
export function useRowDiscussions(
  databaseId: string,
  rows: DBRow[],
  locale: string,
) {
  const ids = useMemo(() => new Set(rows.map((row) => row.id)), [rows]);
  const visible = useRef(ids);
  const request = useRef<((id: string) => void) | null>(null);
  const [state, setState] = useState<{
    databaseId: string;
    counts: Map<string, RowDiscussions>;
  }>();
  useLayoutEffect(() => {
    const last = visible.current;
    visible.current = ids;
    for (const id of ids)
      if (!last.has(id) && recentlyDiscussed(id)) request.current?.(id);
  }, [ids]);

  useEffect(() => {
    const pending = new Set<string>();
    let closed = false;
    let running = false;
    let timer: number | undefined;
    function schedule(id: string) {
      if (closed || !visible.current.has(id)) return;
      pending.add(id);
      if (!running && timer === undefined) timer = window.setTimeout(drain, 24);
    }
    async function drain() {
      timer = undefined;
      running = true;
      try {
        while (!closed && pending.size) {
          const batch: string[] = [];
          for (const id of pending) {
            pending.delete(id);
            if (visible.current.has(id)) batch.push(id);
            if (batch.length === 100) break;
          }
          if (!batch.length) continue;
          const result = await safeAction(
            () => getRowDiscussionCountsAction(databaseId, batch),
            { locale, retries: 0 },
          );
          if (closed) return;
          if (!result.ok || "error" in result.value) {
            toast.error(
              locale.startsWith("zh")
                ? "无法更新评论数量。"
                : "Unable to update discussion counts.",
            );
            continue;
          }
          const current = result.value.rows.filter(
            (row) => visible.current.has(row.id) && !pending.has(row.id),
          );
          if (!current.length) continue;
          setState((before) => {
            const counts = new Map(
              before?.databaseId === databaseId ? before.counts : [],
            );
            for (const row of current) counts.set(row.id, row);
            return { databaseId, counts };
          });
        }
      } finally {
        running = false;
      }
    }
    request.current = schedule;
    const stop = watchDiscussions(schedule);
    for (const id of visible.current) if (recentlyDiscussed(id)) schedule(id);
    return () => {
      stop();
      closed = true;
      window.clearTimeout(timer);
      request.current = null;
    };
  }, [databaseId, locale]);
  return useMemo(
    () =>
      state?.databaseId === databaseId
        ? mergeRowDiscussions(rows, state.counts)
        : rows,
    [rows, databaseId, state],
  );
}

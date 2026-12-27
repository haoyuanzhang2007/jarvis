"use client";

import { useCallback, useEffect, useState } from "react";
import { loadLiveChartAction } from "@/server/actions/database";
import type { LiveSnapshot, LiveCursor } from "@/server/queries/live-chart";
import type { DBRow } from "@/components/database/database-types";
import { waitForRowWrites, watchRowChanges } from "@/lib/row-sync";
import { canSplit, type LiveChart } from "@/lib/visuals/live-chart";

// Share concurrent reads by the chat and the inserted block. No row data
// survives as a global cache, or crosses a workspace / database boundary.
const loading = new Map<string, Promise<LiveSnapshot | null>>();
function fetchSnapshot(workspaceId: string, source: string) {
  const key = workspaceId + "\n" + source;
  const pending = loading.get(key);
  if (pending) return pending;
  const task = (async () => {
    if (!(await waitForRowWrites())) throw new Error("Pending edit failed");
    const rows: DBRow[] = [];
    let cursor: LiveCursor | null = null;
    let version: string | undefined;
    const ids = new Set<string>();
    for (;;) {
      const chunk: LiveSnapshot | null = await loadLiveChartAction(
        workspaceId,
        source,
        cursor,
      );
      if (!chunk || !chunk.binding) return chunk;
      const schema = JSON.stringify([chunk.binding, chunk.properties]);
      if (version && version !== schema) throw new Error("Schema changed");
      version = schema;
      for (const row of chunk.rows) {
        if (ids.has(row.id)) throw new Error("Order changed");
        ids.add(row.id);
        rows.push(row);
      }
      if (!chunk.next) return { ...chunk, rows };
      cursor = chunk.next;
    }
  })().finally(() => loading.delete(key));
  loading.set(key, task);
  return task;
}

/** Only column changes need new data. Chart type, aggregation, labels, date
 * buckets and sorting are applied to the current rows immediately. */
function projection(config: LiveChart) {
  const { databaseId, viewId, chart, axis, split, value } = config;
  return JSON.stringify({
    databaseId,
    viewId,
    chart: chart === "number" ? "number" : "vertical",
    axis: chart === "number" ? undefined : axis,
    split: canSplit(chart) ? split : undefined,
    value,
  });
}

type Read = { key: string; snapshot: LiveSnapshot | null; failed?: boolean };
export function useLiveChart(
  workspaceId: string | undefined,
  config: LiveChart | null,
) {
  const databaseId = config?.databaseId;
  const viewId = config?.viewId;
  const source = config ? projection(config) : "";
  const key = (workspaceId ?? "") + "\n" + source;
  const [result, setResult] = useState<Read>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => setRevision((old) => old + 1), []);
  const current = result?.key === key ? result : undefined;

  useEffect(() => {
    if (!workspaceId || !source) return;
    let active = true;
    let dirty = false;
    let timer: ReturnType<typeof setTimeout>;
    const update = async () => {
      try {
        setBusy(true);
        const snapshot = await fetchSnapshot(workspaceId, source);
        if (active) setResult({ key, snapshot });
      } catch {
        if (active) setResult({ key, snapshot: null, failed: true });
      } finally {
        if (active) setBusy(false);
      }
    };
    const queue = () => {
      dirty = true;
      clearTimeout(timer);
      if (document.hidden) return;
      timer = setTimeout(() => {
        if (!active) return;
        dirty = false;
        // A change arriving inside a read belongs to the next snapshot.
        const pending = loading.get(key);
        if (pending) {
          void pending
            .catch(() => null)
            .then(() => {
              if (active) queue();
            });
        } else void update();
      }, 120);
    };
    const off = watchRowChanges((changed, _remote, membership) => {
      if (
        !membership ||
        membership === databaseId ||
        (databaseId && changed.includes(databaseId))
      )
        queue();
    }, viewId);
    const visible = () => {
      if (!document.hidden) queue();
    };
    const initial = () => {
      if (active && !dirty) void update();
    };
    // Defer one microtask to coalesce strict-mode mounts.
    queueMicrotask(initial);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", queue);
    window.addEventListener("pageshow", queue);
    return () => {
      active = false;
      off();
      clearTimeout(timer);
      window.removeEventListener("focus", queue);
      window.removeEventListener("pageshow", queue);
      document.removeEventListener("visibilitychange", visible);
    };
    // Subscriptions depend only on the projection. A row may have just
    // been added, so an event without a membership hint always refreshes.
  }, [key, source, workspaceId, revision, databaseId, viewId]);
  const metadata =
    result?.key.startsWith((workspaceId ?? "") + "\n") &&
    result.snapshot?.binding?.databaseId === databaseId &&
    result.snapshot?.binding?.viewId === viewId
      ? result.snapshot
      : undefined;
  return {
    snapshot: current?.snapshot,
    metadata: current ? current.snapshot : metadata,
    failed: current?.failed,
    busy: busy || current === undefined,
    refresh,
  };
}

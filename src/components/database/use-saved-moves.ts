"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import { applyColumnSettings, type ColumnSettings } from "@/lib/column-layout";
import { notifyRowChanges, waitForRowWrites } from "@/lib/row-sync";
import type { DBRow, DBView } from "./database-types";
import { movedRow, movedViews, type SavedMove } from "./move-projection";

type Snapshot = { rows: DBRow[]; views: DBView[] };

/**
 * A sequence of move / undo / redo used to stream the entire workspace for
 * every step. A delayed render could strand the preview even after undo
 * committed. Apply each acknowledgement to the local window, then refresh
 * computed fields and other page data once the burst is over.
 */
export function useSavedMoves(rows: DBRow[], views: DBView[]) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<{
    base: Snapshot;
    value: Snapshot;
    revision: number;
  }>();
  const newest = useRef(0);
  const current = useRef<Snapshot | null>(null);
  useLayoutEffect(() => {
    current.current = { rows, views };
    return () => {
      current.current = null;
    };
  }, [rows, views]);

  const confirmMove = useCallback(
    (move: SavedMove) => {
      const base = current.current;
      if (base) {
        const revision = ++newest.current;
        setSnapshot((previous) => {
          const input = previous?.base === base ? previous.value : base;
          return {
            base,
            revision,
            value: {
              rows: input.rows.map((row) => movedRow(row, move)),
              views: movedViews(input.views, move),
            },
          };
        });
      } else {
        // A global undo can run after leaving this database.
        router.refresh();
      }
      notifyRowChanges([move.rowId]);
    },
    [router],
  );

  const confirmColumns = useCallback((viewId: string, columns: ColumnSettings) => {
    const base = current.current;
    if (!base) return;
    setSnapshot(previous => {
      const local = previous?.base === base ? previous : undefined;
      const input = local?.value ?? base;
      const views = input.views.map(view => view.id === viewId
        ? { ...view, config: applyColumnSettings(view.config ?? {}, columns) }
        : view);
      // A width or visibility change has no computed fields to refresh.
      // Keep any pending row refresh, including changes in another view.
      return { base, value: { ...input, views }, revision: local?.revision ?? 0 };
    });
  }, []);

  useEffect(() => {
    if (!snapshot?.revision) return;
    let live = true;
    const timer = window.setTimeout(async () => {
      await waitForRowWrites();
      // A newer acknowledgement can arrive while this timer awaits the
      // writes, before React runs the cleanup for the old snapshot.
      if (live && snapshot.revision === newest.current) router.refresh();
    }, 240);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [router, snapshot]);

  // A new server projection always wins, including removals and lock changes.
  const local = snapshot?.base.rows === rows && snapshot.base.views === views;
  return {
    initialRows: local ? snapshot.value.rows : rows,
    storedViews: local ? snapshot.value.views : views,
    confirmMove,
    confirmColumns,
  };
}

"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {choiceName} from "@/lib/codex-routing";
import { toast } from "sonner";
import { runAiAutofillAction } from "@/server/actions/ai-autofill";
import { editSelectedCellsAction } from "@/server/actions/database";
import { safeAction } from "@/lib/actions-client";
import { invertCellChanges, type CellDelta } from "@/lib/bulk-cells";
import {
  historyGroups,
  type AutofillPlan,
  type FillExpectation,
} from "@/lib/autofill-batch";
import { useUndoRedo } from "./providers/undo-redo-provider";

type Fill = { rowId: string; expected?: FillExpectation };

/** Run records one at a time. Stopping the queue keeps already committed
 * cells, including an in-flight write, in the same undo entry. A redo never
 * issues another provider request. */
export function useAutofill(
  workspaceId: string,
  locale: string,
  patch?: (targetId: string, change: CellDelta) => void,
) {
  const router = useRouter();
  const stack = useUndoRedo();
  const latest = useRef(stack);
  const running = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const zh = locale.startsWith("zh");
  useLayoutEffect(() => {
    latest.current = stack;
  }, [stack]);
  useLayoutEffect(
    () => () => {
      running.current?.abort();
    },
    [workspaceId],
  );

  const execute = useCallback(
    async (rows: Fill[], propertyId: string, name: string) => {
      if (running.current) {
        toast.info(
          zh ? "请等待当前自动填充完成。" : "Autofill is already running.",
        );
        return;
      }
      if (!rows.length) return;
      const control = new AbortController();
      running.current = control;
      setBusy(true);
      const multiple = rows.length > 1;
      const label = (zh ? "自动填充 · " : "AI autofill · ") + name;
      const id = crypto.randomUUID();
      const models=new Set<string>();
      const deltas: CellDelta[] = [];
      let targetId = "",
        databaseId = "",
        processed = 0,
        error: string | undefined,
        value: string | undefined;
      const stop = () => {
        control.abort();
        toast.loading(
          zh ? "将在当前页完成后停止" : "Stopping after this page",
          { id, dismissible: false, action: undefined },
        );
      };
      try {
        for (const { rowId, expected } of rows) {
          if (control.signal.aborted) break;
          if (multiple)
            toast.loading(label, {
              id,
              description: zh
                ? `正在处理第 ${processed + 1} 页，共 ${rows.length} 页`
                : `Page ${processed + 1} of ${rows.length}`,
              dismissible: false,
              duration: Infinity,
              action: {
                label: zh ? "停止" : "Stop",
                onClick: (event) => {
                  event.preventDefault();
                  stop();
                },
              },
            });
          const sent = await safeAction(
            () =>
              runAiAutofillAction({
                workspaceId,
                propertyId,
                rowId,
                expected,
                receipt: true,
              }),
            { retries: 0 },
          );
          if (!sent.ok) {
            error = sent.error;
            break;
          }
          const result = sent.value;
          if (!result.ok) {
            error = result.error;
            break;
          }
          if(result.decision)models.add(choiceName(result.decision));
          processed++;
          value = result.value;
          if (result.receipt) {
            targetId = result.propertyId;
            databaseId = result.receipt.databaseId;
            deltas.push(result.receipt.change);
            patch?.(targetId, result.receipt.change);
          }
        }
      } catch {
        error = zh
          ? "自动填充中断，请查看已更新的单元格。"
          : "Autofill was interrupted. Check the updated cells.";
      } finally {
        running.current = null;
        setBusy(false);
        if (multiple) toast.dismiss(id);
        const stopped = control.signal.aborted && processed < rows.length;
        const summary = zh
          ? `已填充 ${deltas.length} 个单元格`
          : `Filled ${deltas.length} cell${deltas.length === 1 ? "" : "s"}`;
        if (deltas.length) {
          const apply = async (group: CellDelta[]) => {
            const sent = await safeAction(
              () => editSelectedCellsAction(databaseId, targetId, group),
              { retries: 0 },
            );
            if (!sent.ok) toast.error(sent.error);
            else if ("error" in sent.value) toast.error(sent.value.error);
            else for (const change of group) patch?.(targetId, change);
            router.refresh();
          };
          const groups = historyGroups(deltas);
          let recent = "";
          for (const group of groups) {
            recent = crypto.randomUUID();
            latest.current.push({
              id: recent,
              label,
              apply: (s) => s,
              invert: (s) => s,
              at: Date.now(),
              onUndo: () => apply(invertCellChanges(group)),
              onRedo: () => apply(group),
            });
          }
          const message = multiple
            ? summary
            : zh
              ? "已填充「" + name + "」"
              : "Filled " + name;
          const detail =
            error ??
            (stopped
              ? zh
                ? "已停止自动填充"
                : "Autofill stopped"
              : groups.length > 1
                ? zh
                  ? `可分 ${groups.length} 次撤销`
                  : `Undo in ${groups.length} steps`
                : undefined);
          const notify = error ? toast.warning : toast.success;
          notify(message, {
            description: [detail,...models].filter(Boolean).join(" · ")||undefined,
            duration: 6500,
            action: {
              label: zh ? "撤销" : "Undo",
              onClick: () => {
                const current = latest.current;
                const top = current.history
                  .filter((h) => h.applied && !h.remote)
                  .at(-1);
                if (top?.id === recent) current.undo();
                else
                  toast.info(
                    zh
                      ? "请先撤销最近的修改。"
                      : "Undo the most recent change first.",
                  );
              },
            },
          });
          router.refresh();
        } else if (error) toast.error(error);
        else if (stopped)
          toast.info(zh ? "已停止自动填充" : "Autofill stopped");
        else toast.success(zh ? "内容已是最新" : "Already up to date",{description:[...models].join(" · ")||undefined});
      }
      return value;
    },
    [workspaceId, router, patch, zh],
  );

  return {
    busy,
    run: (rowId: string, propertyId: string, name: string) =>
      execute([{ rowId }], propertyId, name),
    runMany: (databaseId: string, plan: AutofillPlan) => {
      const {
        cells,
        sourceId,
        targetId,
        primary,
        name,
        config,
        shape,
        sourceType,
      } = plan;
      return execute(
        cells.map(({ rowId, before }) => ({
          rowId,
          expected: {
            databaseId,
            before,
            targetId,
            primary,
            config,
            shape,
            sourceType,
            automatic:plan.automatic,
          },
        })),
        sourceId,
        name,
      );
    },
  };
}

"use client";

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { safeAction } from "@/lib/actions-client";
import { emptyAutofillValue } from "@/lib/autofill-batch";
import {
  applicableRules,
  bindingOf,
  IDLE_FILL_DELAY,
  LOCAL_ROW_EDIT,
  mergeLocalEdit,
  readRules,
  RULES_UPDATED,
  type LocalRowEdit,
  type PendingEdit,
} from "@/lib/autofill-rules";
import { localAutofillPlansAction } from "@/server/actions/ai-autofill";
import { useAutofill } from "./use-autofill";

const AutofillScope = createContext("");
export function useAutofillScope() {
  return useContext(AutofillScope);
}

export function LocalAutofill({
  workspaceId,
  enabled,
  actor,
  locale,
  children,
}: {
  workspaceId: string;
  enabled: boolean;
  actor?: string;
  locale: string;
  children: ReactNode;
}) {
  const scope =
    enabled && actor ? "latent:autofill:v1:" + workspaceId + ":" + actor : "";
  return (
    <AutofillScope.Provider value={scope}>
      {scope && (
        <FillListener
          key={scope}
          workspaceId={workspaceId}
          scope={scope}
          locale={locale}
        />
      )}
      {children}
    </AutofillScope.Provider>
  );
}

/** Only successful manual writes from this client enter the queue. We never
 * scan on mount, refresh, page navigation, Undo, Redo or an AI write. */
function FillListener({
  workspaceId,
  scope,
  locale,
}: {
  workspaceId: string;
  scope: string;
  locale: string;
}) {
  const zh = locale.startsWith("zh");
  const { runMany } = useAutofill(workspaceId, locale);
  const run = useRef(runMany);
  useLayoutEffect(() => {
    run.current = runMany;
  }, [runMany]);
  useEffect(() => {
    let rules = readRules(scope);
    const waiting = new Map<
      string,
      { edit: PendingEdit; timer: ReturnType<typeof setTimeout> }
    >();
    let disposed = false;
    let queue = Promise.resolve();
    const reload = () => {
      rules = readRules(scope);
    };
    const process = async (edit: PendingEdit) => {
      if (disposed || waiting.get(edit.rowId)?.edit !== edit) return;
      const candidates = applicableRules(rules, edit);
      if (!candidates.length) return;
      const fresh = await safeAction(
        () =>
          localAutofillPlansAction(
            workspaceId,
            edit.rowId,
            candidates.map((rule) => rule.propertyId),
          ),
        { retries: 0 },
      );
      if (!fresh.ok) {
        if (!disposed) toast.error(fresh.error);
        return;
      }
      for (const { databaseId, plan } of fresh.value) {
        if (disposed || waiting.get(edit.rowId)?.edit !== edit) return;
        const digest = await bindingOf(plan);
        if (disposed || waiting.get(edit.rowId)?.edit !== edit) return;
        const rule = applicableRules(rules, edit).find(
          (r) => r.propertyId === plan.sourceId && r.databaseId === databaseId,
        );
        if (!rule) continue;
        if (rule.binding !== digest) {
          toast.info(
            zh
              ? "自动填充已暂停，请重新发布更改。"
              : "Autofill paused. Publish the property settings again.",
            { description: plan.name },
          );
          continue;
        }
        if (
          !plan.cells.length ||
          (rule.emptyOnly && !emptyAutofillValue(plan.cells[0].before))
        )
          continue;
        const id = toast.loading(
          (zh ? "正在自动填充 · " : "Auto-filling · ") + plan.name,
        );
        try {
          await run.current(databaseId, { ...plan, automatic: true });
        } finally {
          toast.dismiss(id);
        }
      }
    };
    const save = (event: Event) => {
      const detail = (event as CustomEvent<LocalRowEdit>).detail;
      if (!rules.length || !detail?.rowId) return;
      const old = waiting.get(detail.rowId);
      const edit = mergeLocalEdit(old?.edit, detail);
      if (old) clearTimeout(old.timer);
      // A manual change to the target while a job is queued always wins.
      if (!applicableRules(rules, edit).length) {
        waiting.delete(edit.rowId);
        return;
      }
      const timer = setTimeout(() => {
        queue = queue
          .then(() => process(edit))
          .catch(() => {
            if (!disposed)
              toast.error(zh ? "自动填充未完成" : "Autofill could not finish");
          })
          .finally(() => {
            if (waiting.get(edit.rowId)?.edit === edit)
              waiting.delete(edit.rowId);
          });
      }, IDLE_FILL_DELAY);
      waiting.set(edit.rowId, { edit, timer });
    };
    window.addEventListener(LOCAL_ROW_EDIT, save);
    window.addEventListener(RULES_UPDATED, reload);
    window.addEventListener("storage", reload);
    return () => {
      disposed = true;
      for (const item of waiting.values()) clearTimeout(item.timer);
      waiting.clear();
      window.removeEventListener(LOCAL_ROW_EDIT, save);
      window.removeEventListener(RULES_UPDATED, reload);
      window.removeEventListener("storage", reload);
    };
  }, [scope, workspaceId, zh]);
  return null;
}

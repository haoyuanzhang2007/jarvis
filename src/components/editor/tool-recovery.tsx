"use client";

import { createContext, useContext, useEffect, useState, type ComponentType, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { lazyClient } from "@/components/ui/lazy-client";
import { reloadAfterSaving } from "@/lib/editor-reload";

// These controls enhance a mounted editor. Losing a menu during a network
// interruption must not tear down its document, selection or undo history.
const MissingTools = createContext<Dispatch<SetStateAction<number>> | null>(null);

function Unavailable() {
  const count = useContext(MissingTools);
  useEffect(() => {
    count?.(value => value + 1);
    return () => count?.(value => value - 1);
  }, [count]);
  return null;
}

export function editorTool<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  return lazyClient(load, undefined, Unavailable);
}

export function EditorTools({ pageId, locale, allowReload, children }: {
  pageId: string;
  locale: string;
  allowReload: boolean;
  children: ReactNode;
}) {
  const [missing, count] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const zh = locale.startsWith("zh");
  async function reload() {
    setSaving(true);
    if (await reloadAfterSaving(pageId)) return;
    setSaving(false);
    setFailed(true);
  }
  return (
    <MissingTools.Provider value={count}>
      {missing > 0 && (
        <div role="status" className="mb-3 flex flex-wrap items-center gap-2 rounded-control border border-border bg-surface px-3 py-2 text-sm">
          <span>{failed
            ? (zh ? "还有更改未保存。请确认保存后重试。" : "There are unsaved changes. Save them before trying again.")
            : (zh ? "部分编辑工具未能加载，仍可继续输入。" : "Some editing tools couldn’t load. You can keep typing.")}</span>
          {allowReload && (
            <button type="button" disabled={saving} onClick={reload}
              className="focus-ring rounded-control border border-border px-2 py-1 text-xs hover:bg-surface-2">
              {saving ? (zh ? "保存中…" : "Saving…") : (zh ? "保存并重新加载" : "Save and reload")}
            </button>
          )}
        </div>
      )}
      {children}
    </MissingTools.Provider>
  );
}

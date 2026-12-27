"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Check, ChevronDown, Database, Loader2, Unlink } from "lucide-react";
import { toast } from "sonner";
import { getInlineSourceAction } from "@/server/actions/linked-database";
import { linkDatabaseSourceAction } from "@/server/actions/database";
import { useViewLocation, useWorkspacePages } from "../workspace-pages";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../ui/dropdown-menu";
import type { SourcePickerProps } from "./source-picker";

type Options = {
  databasePageId: string;
  workspaceId: string;
  locale: string;
  viewerId?: string;
  inlineKey?: string;
  editable: boolean;
  schemaLocked?: boolean;
  manageSources?: boolean;
  sourceIds?: string[];
  databases: { id: string; title: string }[];
};
type Snapshot = Extract<Awaited<ReturnType<typeof getInlineSourceAction>>, { data: unknown }>;
export type Picker = Omit<SourcePickerProps, "close">;

/** Only the host controls its list of sources. Never recursively mount the
 * linked source's own switcher, even for a pair of reciprocal links. */
export function useDatabaseSources({
  databasePageId: hostId, workspaceId, viewerId, inlineKey, locale, editable,
  schemaLocked, manageSources, sourceIds: linked = [], databases,
}: Options) {
  const pages = useWorkspacePages();
  const router = useRouter();
  const query = useSearchParams();
  const { inDocumentPeek } = useViewLocation();
  const zh = locale.startsWith("zh");
  const editableHost = editable && manageSources && !schemaLocked;
  const storageKey = "latent:source:" + viewerId + ":" + hostId + ":" + (inlineKey || "peek");
  const local = inlineKey || inDocumentPeek;
  const [selection, select] = useState<string>();
  const [snapshot, receive] = useState<Snapshot>();
  const [failed, setFailed] = useState("");
  const [retry, reload] = useState(0);
  const [unlinking, unlink] = useState(false);
  // WebKit can replay the old history entry between replaceState and the
  // RSC refresh. Keep a confirmed removal hidden until the server catches up.
  const [removed, setRemoved] = useState<string[]>([]);
  const sourceIds = removed.length ? linked.filter(id => !removed.includes(id)) : linked;
  const requested = local ? selection : query?.get("source");
  useEffect(() => {
    if (!removed.length || requested && removed.includes(requested)) return;
    if (removed.every(id => !linked.includes(id))) setRemoved([]);
  }, [requested, removed, linked, router]);
  const active = requested && sourceIds.includes(requested) ? requested : hostId;
  const alternate = active !== hostId;
  const current = alternate && snapshot?.data.databasePageId === active ? snapshot : undefined;
  const error = zh ? "暂时无法打开此数据源" : "Could not open this data source";
  const name = (id: string) => pages.get(id)?.title || databases.find(item => item.id === id)?.title ||
    (zh ? "未命名数据库" : "Untitled database");

  useEffect(() => {
    if (!local) return;
    try { select(localStorage.getItem(storageKey) || undefined); } catch { /* Optional preference. */ }
  }, [storageKey, local]);

  useEffect(() => {
    if (!alternate) {
      receive(undefined);
      return;
    }
    let live = true;
    setFailed("");
    getInlineSourceAction(workspaceId, active).then(result => {
      if (!live) return;
      if ("data" in result) receive(result);
      else { receive(undefined); setFailed(active); }
    }).catch(() => { if (live) { receive(undefined); setFailed(active); } });
    return () => { live = false; };
  }, [active, alternate, pages, workspaceId, retry]);

  function change(id: string) {
    if (local) {
      select(id);
      try { localStorage.setItem(storageKey, id); } catch { /* Optional preference. */ }
    } else {
      const url = new URL(location.href);
      if (id === hostId) url.searchParams.delete("source");
      else url.searchParams.set("source", id);
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  }

  async function detach(id: string) {
    if (unlinking) return;
    unlink(true);
    try {
      const result = await linkDatabaseSourceAction(hostId, id, false);
      if ("error" in result) { toast.error(result.error); return; }
      setRemoved(current => [...current, id]);
      change(hostId);
      router.refresh();
      const beforeUndo = location.href;
      toast.success(zh ? "已取消关联，原始数据已保留" : "Source unlinked. Original data kept.", {
        action: {
          label: zh ? "撤销" : "Undo",
          onClick: () => void linkDatabaseSourceAction(hostId, id, true).then(result => {
            if ("error" in result) toast.error(result.error);
            else { setRemoved(current => current.filter(value => value !== id)); if (location.href === beforeUndo) change(id); router.refresh(); }
          }).catch(() => toast.error(error)),
        },
      });
    } catch { toast.error(error); }
    finally { unlink(false); }
  }

  const picker: Picker | undefined = editableHost ? {
    locale, workspaceId, parentId: pages.get(hostId)?.parentId ?? null, exclude: hostId,
    onSelect: async item => {
      if (!sourceIds.includes(item.id)) {
        const result = await linkDatabaseSourceAction(hostId, item.id, true);
        if ("error" in result) return { error: result.error };
      }
      setRemoved(current => current.filter(value => value !== item.id));
      change(item.id);
      router.refresh();
    },
  } : undefined;
  const label = zh ? "切换数据源" : "Switch data source";
  const switcher = sourceIds.length ? (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" className="db-switch-source focus-ring" aria-label={label} title={name(active)} disabled={unlinking}>
          {unlinking ? <Loader2 className="animate-spin"/> : <Database/>}
          <span className="truncate">{name(active)}</span><ChevronDown/>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="db-switch-menu" align="start" aria-label={label}>
        <p className="db-section-label">{zh ? "数据源" : "Data sources"}</p>
        {[hostId, ...sourceIds].map(id => (
          <DropdownMenuItem key={id} onSelect={() => change(id)}>
            <Database/><span className="truncate">{name(id)}</span>{active === id && <Check className="ms-auto"/>}
          </DropdownMenuItem>
        ))}
        {alternate && editableHost && <>
          <DropdownMenuSeparator/>
          <DropdownMenuItem onSelect={() => void detach(active)}>
            <Unlink/>{zh ? "取消关联此数据源" : "Unlink this source"}
          </DropdownMenuItem>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null;
  const missing = alternate && !current ? (
    <div className="db-source-status">
      {failed === active ? switcher : <span>{name(active)}</span>}
      {failed === active ? <>
        <span role="alert">{error}</span>
        <button type="button" className="focus-ring" onClick={() => reload(n => n + 1)}>{zh ? "重试" : "Try again"}</button>
      </> : <Loader2 role="status" className="animate-spin"/>}
    </div>
  ) : null;

  return { picker, switcher, missing, alternate: current?.data };
}

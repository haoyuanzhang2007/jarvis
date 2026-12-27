"use client";

import { useRef, useState, useTransition } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { Download, Link2, LockKeyhole, Star } from "lucide-react";
import { toast } from "sonner";
import { t } from "@/lib/i18n";
import { useSidebar } from "../sidebar/sidebar-context";
import { useWorkspacePages } from "../workspace-pages";
import { toggleFavoriteAction } from "@/server/actions/pages";

const Export = dynamic(() => import("../page-export-dialog").then(m => m.PageExportDialog), { ssr: false });
const Share = dynamic(() => import("../share-dialog").then(m => m.ShareDialog), { ssr: false });

export function RowPageControls({ pageId, locale, workspaceId, workspaceSlug, canShare }: {
  pageId: string;
  locale: string;
  workspaceId: string;
  workspaceSlug: string;
  canShare: boolean;
}) {
  const router = useRouter();
  const local = useSidebar()?.local;
  const pages = useWorkspacePages();
  const favorite = !!pages.get(pageId)?.isFavorite;
  const [pending, start] = useTransition();
  const [open, show] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const label = local ? t(locale, "exportHeading") : t(locale, "share");
  const title = favorite ? t(locale, "removeFromFavorites") : t(locale, "addToFavorites");
  return <>
    <button className="focus-ring row-share" ref={anchor} type="button" aria-haspopup="dialog"
      aria-expanded={open} aria-label={label} onClick={() => show(!open)}>
      {local ? <Download/> : <LockKeyhole/>}{label}
    </button>
    {open && local && <Export key={pageId} pageId={pageId} locale={locale} open show={show} />}
    {open && !local && <Share pageId={pageId} locale={locale} open token={token} onTokenChange={setToken}
      onClose={() => show(false)} canShare={canShare} workspaceSlug={workspaceSlug} anchor={anchor} />}
    {!local && <button className="focus-ring" type="button" title={t(locale, "copyLink")} aria-label={t(locale, "copyLink")}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(location.origin + "/w/" + workspaceSlug + "/" + pageId);
          toast.success(t(locale, "copiedWord"));
        } catch { toast.error(locale.startsWith("zh") ? "无法复制链接" : "Could not copy the link."); }
      }}><Link2/></button>}
    <button className="focus-ring" type="button" aria-pressed={favorite} title={title} aria-label={title}
      disabled={pending} onClick={() => start(async () => {
        try {
          const result = await toggleFavoriteAction(workspaceId, pageId);
          if ("error" in result) toast.error(result.error);
          else router.refresh();
        } catch { toast.error(t(locale, "saveFailed")); }
      })}><Star className={favorite ? "text-warning fill-current" : undefined}/></button>
  </>;
}

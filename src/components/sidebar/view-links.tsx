"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { sidebarViewRowsAction } from "@/server/actions/linked-database";
import { safeAction } from "@/lib/actions-client";
import { desktopLabel } from "@/lib/desktop-locale";
import { viewHref } from "@/lib/database-navigation";
import { PageGlyph } from "@/components/page-glyph";
import { useRecentVisits } from "@/components/workspace-pages";
import { useSidebarEditor } from "./sidebar-context";
import { SidebarGroup, useSectionDisplay, ViewAll } from "./group-header";

type Row = { id: string; title: string; icon: string | null };
export function SidebarViewRows({ item }: { item: string }) {
  const [, pageId, viewId] = item.split("/");
  const { limit } = useSectionDisplay(item);
  const { workspace, locale, pages } = useSidebarEditor();
  const { contentPath, openInPeek } = useRecentVisits();
  const page = pages.get(pageId);
  const name = page?.views?.find((v) => v.id === viewId)?.name;
  const href = viewHref(workspace.slug, pageId, viewId);
  const t = (key: string) => desktopLabel(locale, key);
  const [rows, setRows] = useState<Row[]>();
  const [failed, setFailed] = useState(false);
  const [retry, refresh] = useState(0);
  useEffect(() => {
    if (!name) return;
    let live = true;
    void safeAction(
      () => sidebarViewRowsAction(workspace.id, pageId, viewId, limit),
      { retries: 0 },
    ).then((res) => {
      if (!live) return;
      if (res.ok && "items" in res.value) {
        setRows(res.value.items);
        setFailed(false);
      } else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [workspace.id, pageId, viewId, limit, name, contentPath, retry]);
  if (!name) return null;
  return (
    <SidebarGroup id={item} title={name} href={href}>
      {!rows && !failed && (
        <div aria-busy className="notion-skeleton m-2 h-3 rounded-full" />
      )}
      {failed && (
        <button
          type="button"
          className="sidebar-action focus-ring"
          onClick={() => refresh((n) => n + 1)}
        >
          <RefreshCw />
          {t("Retry")}
        </button>
      )}
      {rows?.map((row) => (
        <Link
          prefetch={false}
          href={"/w/" + workspace.slug + "/" + row.id}
          key={row.id}
          className="sidebar-action focus-ring"
          onClick={(e) => {
            if (
              !openInPeek ||
              e.metaKey ||
              e.ctrlKey ||
              e.altKey ||
              e.shiftKey ||
              e.button
            )
              return;
            e.preventDefault();
            openInPeek(row.id);
          }}
        >
          <PageGlyph icon={row.icon} />
          <span className="truncate">
            {pages.get(row.id)?.title || row.title || t("Untitled")}
          </span>
        </Link>
      ))}
      <ViewAll href={href} />
    </SidebarGroup>
  );
}

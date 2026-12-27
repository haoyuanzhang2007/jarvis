"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { FileAudio, RefreshCw } from "lucide-react";
import { safeAction } from "@/lib/actions-client";
import { desktopLabel } from "@/lib/desktop-locale";
import { meetingLinksAction } from "@/server/actions/meeting-index";
import { useRecentVisits } from "@/components/workspace-pages";
import { useSidebarEditor } from "./sidebar-context";
import { SidebarGroup, ViewAll, useSectionDisplay } from "./group-header";

type Entry = { id: string; title: string; icon: string | null };
const inFlight = new Map<string, ReturnType<typeof request>>();
function request(id: string, take: number) {
  return safeAction(() => meetingLinksAction(id, take), { retries: 0 });
}

export function SidebarMeetingNotes({ add }: { add: () => void }) {
  const { workspace, locale, pages, storageKey } = useSidebarEditor();
  const { limit } = useSectionDisplay("meetingNotes");
  const { contentPath } = useRecentVisits();
  const [items, setItems] = useState<Entry[]>();
  const [failed, setFailed] = useState(false);
  const [retry, refresh] = useState(0);
  const t = (key: string) => desktopLabel(locale, key);
  const base = "/w/" + workspace.slug;
  const href = base + "/library?tab=meetings";
  useEffect(() => {
    let live = true;
    const key = storageKey + ":" + limit;
    const pending = inFlight.get(key) ?? request(workspace.id, limit);
    inFlight.set(key, pending);
    void pending.then((result) => {
      if (inFlight.get(key) === pending) inFlight.delete(key);
      if (!live) return;
      if (result.ok && "items" in result.value) {
        setItems(result.value.items);
        setFailed(false);
      } else setFailed(true);
    });
    return () => {
      live = false;
    };
  }, [workspace.id, storageKey, limit, contentPath, retry]);
  return (
    <SidebarGroup
      id="meetingNotes"
      title={t("Meeting Notes")}
      href={href}
      add={add}
      action={t("New meeting note")}
    >
      {!items && !failed && (
        <div aria-busy>
          {[0, 1, 2, 3].map((i) => (
            <div className="sidebar-action" key={i}>
              <FileAudio />
              <div className="notion-skeleton h-2.5 w-3/5 rounded-full" />
            </div>
          ))}
        </div>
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
      {items
        ?.filter((row) => pages.has(row.id))
        .map((row) => {
          const title = pages.get(row.id)?.title || row.title || t("Untitled");
          const link = base + "/" + row.id;
          return (
            <Link
              key={row.id}
              href={link}
              className="sidebar-action focus-ring"
              title={title}
              aria-current={link === contentPath ? "page" : undefined}
              prefetch={false}
            >
              <FileAudio />
              <span className="truncate">{title}</span>
            </Link>
          );
        })}
      <ViewAll href={href} />
    </SidebarGroup>
  );
}

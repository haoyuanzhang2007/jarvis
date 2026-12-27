"use client";
import { useState } from "react";
import { useMeetingNote } from "./use-meeting-note";
import Link from "next/link";
import {
  CalendarDays,
  CalendarRange,
  FileAudio,
  Funnel,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { toast } from "sonner";
import type { MeetingIndexEntry, MeetingView } from "@/lib/meeting-index";
import { parseMeetingView } from "@/lib/meeting-index";
import {
  useDevicePreference,
  writePreference,
} from "@/components/device-preferences";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  SidebarMeetings,
  type MeetingEventView,
  type CalendarFeedView,
} from "@/components/sidebar-meetings";
import { MeetingTable } from "./table";
import { ViewSettings } from "./settings";

type Props = {
  workspaceId: string;
  slug: string;
  locale: string;
  role: string;
  userId: string;
  items: MeetingIndexEntry[];
  events: MeetingEventView[];
  feeds: CalendarFeedView[];
};
function SchedulePreview({ zh }: { zh: boolean }) {
  const sample = zh
    ? ["每周例会", "项目进度回顾", "季度规划", "工作小结"]
    : [
        "Weekly check-in",
        "Project review",
        "Quarterly planning",
        "Daily wrap-up",
      ];
  return (
    <div className="meeting-example" aria-hidden>
      {sample.map((text, i) => (
        <div key={text}>
          <div>
            {text}
            <small>
              {["9 – 10 AM", "10 – 11 AM", "2 – 3:30 PM", "5 – 5:30 PM"][i]}
              <span>
                {Array.from({ length: [5, 5, 3, 3][i] }, (_, j) => (
                  <i key={j} />
                ))}
              </span>
              {["+6", "+13", "", ""][i]}
            </small>
          </div>
          {i === 0 && <span>{zh ? "转写" : "Transcribe"}</span>}
        </div>
      ))}
    </div>
  );
}

export function MeetingCenter({
  items,
  events,
  feeds,
  locale,
  role,
  workspaceId,
  slug,
  userId,
}: Props) {
  const zh = locale.startsWith("zh");
  const t = (name: string) => desktopLabel(locale, name);
  const { busy, openNote } = useMeetingNote(workspaceId);
  const [search, setSearch] = useState(false);
  const [term, query] = useState("");
  const [tools, panel] = useState<"settings" | "filter" | null>(null);
  const storage = "latent.meeting.view." + workspaceId + "." + userId;
  const view = parseMeetingView(useDevicePreference(storage));
  function change(next: Partial<MeetingView>) {
    if (!writePreference(storage, JSON.stringify({ ...view, ...next })))
      toast.error(t("Couldn't save view"));
  }
  const connect = (asIcon = false) => (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={
            asIcon ? "shell-icon focus-ring" : "focus-ring meeting-connect"
          }
          aria-label={t(asIcon ? "Manage calendars" : "Connect Calendar")}
        >
          {asIcon ? <SlidersHorizontal /> : t("Connect Calendar")}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align={asIcon ? "end" : "center"}
        className="meeting-connect-menu"
        aria-label={t("Manage calendars")}
      >
        <SidebarMeetings
          events={[]}
          feeds={feeds}
          role={role}
          workspaceId={workspaceId}
          slug={slug}
          locale={locale}
          manageOnly
        />
      </PopoverContent>
    </Popover>
  );
  function dismiss() {
    setSearch(false);
    query("");
  }
  const stamp = (date: Date | string) =>
    new Date(date).toLocaleTimeString(locale, {
      hour: "numeric",
      minute: "2-digit",
    });
  return (
    <div className="meeting-center">
      <h1 className="sr-only">{t("Meetings")}</h1>
      <section aria-label={t("Upcoming events")}>
        <div className="meeting-section-tools">
          <h2>
            <CalendarRange />
            {t("Upcoming events")}
          </h2>
          {!!(feeds.length || events.length) && connect(true)}
        </div>
        <div className="meet-index-card">
          {!events.length && !feeds.length ? (
            <div className="meeting-onboarding">
              <div>
                <CalendarDays />
                <p>
                  {zh
                    ? "连接日历，为即将开始的会议准备记录和实时转写。"
                    : "Connect your calendar to take notes and transcribe upcoming meetings."}
                </p>
                {connect()}
              </div>
              <SchedulePreview zh={zh} />
            </div>
          ) : (
            <div className="event-overview scrollbar-thin">
              {events.map((item) => (
                <div key={item.id}>
                  <time
                    dateTime={new Date(item.start).toISOString()}
                    suppressHydrationWarning
                  >
                    {new Date(item.start).toLocaleDateString(locale, {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                    })}
                  </time>
                  <div
                    style={{ borderColor: item.feed?.color || "var(--muted)" }}
                  >
                    <b className="truncate">{item.title}</b>
                    <small className="truncate" suppressHydrationWarning>
                      {item.allDay
                        ? t("All day")
                        : [stamp(item.start), item.end && stamp(item.end)]
                            .filter(Boolean)
                            .join(" – ")}
                      {item.location && " · " + item.location}
                    </small>
                  </div>
                  {item.notesPageId ? (
                    <Link
                      className="focus-ring"
                      href={"/w/" + slug + "/" + item.notesPageId}
                    >
                      {t("Open notes")}
                    </Link>
                  ) : (
                    <button
                      className="focus-ring"
                      type="button"
                      disabled={busy}
                      onClick={() => openNote(item.id)}
                    >
                      <Plus />
                      {t("Meeting notes")}
                    </button>
                  )}
                </div>
              ))}
              {!events.length && <p>{t("No upcoming events")}</p>}
            </div>
          )}
        </div>
      </section>
      <section aria-label={t("Meeting notes")}>
        <div className="meeting-section-tools meeting-notes-tools">
          <h2>
            <FileAudio />
            {t("Meeting notes")}
          </h2>
          <div>
            {search && (
              <label className="meet-index-search">
                <Search />
                <input
                  autoFocus
                  aria-label={t("Search meeting notes")}
                  placeholder={t("Search…")}
                  value={term}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") dismiss();
                  }}
                  onChange={(e) => query(e.target.value)}
                />
                <button
                  className="focus-ring"
                  aria-label={t("Close")}
                  onClick={dismiss}
                >
                  <X />
                </button>
              </label>
            )}
            {(["filter", "search", "settings"] as const).map((type) => {
              const Icon =
                type === "filter"
                  ? Funnel
                  : type === "settings"
                    ? SlidersHorizontal
                    : Search;
              const name = t(
                type === "filter"
                  ? "Filter"
                  : type === "settings"
                    ? "View settings"
                    : "Search meeting notes",
              );
              const button = (
                <button
                  type="button"
                  aria-label={name}
                  className="shell-icon focus-ring"
                  data-filtered={
                    (type === "filter" && view.filter !== "all") || undefined
                  }
                  onClick={
                    type === "search" ? () => setSearch(true) : undefined
                  }
                >
                  <Icon />
                </button>
              );
              return type === "search" ? (
                !search && (
                  <Tooltip key={type} label={name}>
                    {button}
                  </Tooltip>
                )
              ) : (
                <Popover
                  key={type}
                  open={tools === type}
                  onOpenChange={(open) => panel(open ? type : null)}
                >
                  <PopoverTrigger asChild>{button}</PopoverTrigger>
                  <PopoverContent
                    align="start"
                    sideOffset={3}
                    className="meeting-view-panel"
                    aria-label={name}
                  >
                    <ViewSettings
                      initial={type}
                      view={view}
                      change={change}
                      locale={locale}
                      close={() => panel(null)}
                    />
                  </PopoverContent>
                </Popover>
              );
            })}
            <button
              type="button"
              disabled={busy}
              className="meeting-new focus-ring"
              onClick={() => openNote()}
            >
              {t("New meeting note")}
            </button>
          </div>
        </div>
        <MeetingTable
          entries={items}
          view={view}
          query={term}
          locale={locale}
          slug={slug}
          change={change}
        />
      </section>
    </div>
  );
}

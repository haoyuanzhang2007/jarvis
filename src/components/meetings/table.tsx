"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight, FileAudio } from "lucide-react";
import { desktopLabel } from "@/lib/desktop-locale";
import { clockTime } from "@/lib/meeting-notes";
import {
  type MeetingColumn,
  type MeetingView,
  type MeetingIndexEntry,
  meetingGroups,
  meetingStatus,
} from "@/lib/meeting-index";
import { useSidebar } from "../sidebar/sidebar-context";
import { useWorkspacePages } from "../workspace-pages";
import { properties } from "./settings";

export function MeetingTable({
  entries,
  view,
  locale,
  slug,
  query,
  change,
}: {
  entries: MeetingIndexEntry[];
  view: MeetingView;
  locale: string;
  slug: string;
  query: string;
  change: (patch: Partial<MeetingView>) => void;
}) {
  const pages = useWorkspacePages();
  const local = useSidebar()?.local;
  const t = (name: string) => desktopLabel(locale, name);
  const folder = (id: string | null) =>
    id ? pages.get(id)?.title || t("Untitled") : t(local ? "Pages" : "Private");
  const status = (row: MeetingIndexEntry) =>
    t(
      {
        notes: "Notes only",
        transcribed: "Transcribed",
        summarized: "Summarized",
      }[meetingStatus(row)],
    );
  const groups = meetingGroups(entries, view, query, locale, folder, status);
  const [collapsed, fold] = useState<string[]>([]);
  const cols = view.order.filter((id) => view.columns.includes(id));
  const current = new Date().getFullYear();
  const date = (value: string) => {
    const day = new Date(value);
    return (
      <time
        suppressHydrationWarning
        title={day.toLocaleString(locale)}
        dateTime={value}
      >
        {day.toLocaleDateString(locale, {
          day: "numeric",
          month: "short",
          year: day.getFullYear() === current ? undefined : "numeric",
        })}
      </time>
    );
  };
  function cell(row: MeetingIndexEntry, id: MeetingColumn) {
    switch (id) {
      case "title":
        return (
          <>
            <FileAudio />
            <b className="truncate">{row.title || t("Untitled")}</b>
          </>
        );
      case "created":
        return date(row.createdAt);
      case "updated":
        return date(row.updatedAt);
      case "duration":
        return row.duration ? clockTime(row.duration) : "";
      case "status":
        return status(row);
      case "folder":
        return row.parentId ? folder(row.parentId) : "";
      case "speakers":
        return row.speakers.join(", ");
    }
  }
  const style = {
    gridTemplateColumns: cols
      .map((id) =>
        id === "title" ? "minmax(240px, 1.45fr)" : "minmax(136px,1fr)",
      )
      .join(" "),
  };
  return (
    <div className="meet-index-card meeting-list">
      {!groups.length && (
        <div className="meeting-list-empty">
          <FileAudio />
          <p>
            {t(entries.length ? "No matching notes" : "No meeting notes yet")}
          </p>
          {view.filter !== "all" && (
            <button
              type="button"
              className="focus-ring"
              onClick={() => change({ filter: "all" })}
            >
              {t("Clear filter")}
            </button>
          )}
        </div>
      )}
      {groups.map(([label, rows]) => {
        const open = !label || !collapsed.includes(label);
        return (
          <div key={label}>
            {label && (
              <button
                type="button"
                className="meeting-list-group focus-ring"
                aria-expanded={open}
                onClick={() =>
                  fold((old) =>
                    open
                      ? [...old, label]
                      : old.filter((name) => name !== label),
                  )
                }
              >
                <ChevronRight />
                <span suppressHydrationWarning>{label}</span>
              </button>
            )}
            {open && (
              <div
                className="meeting-list-rows scrollbar-thin"
                role="table"
                aria-label={label || t("Meeting notes")}
              >
                <div className="meeting-list-head" role="row" style={style}>
                  {cols.map((id) => {
                    const [name, Icon] = properties[id];
                    return (
                      <span role="columnheader" key={id}>
                        <Icon />
                        {t(name)}
                      </span>
                    );
                  })}
                </div>
                {rows.map((row) => (
                  <Link
                    key={row.id}
                    prefetch={false}
                    className="focus-ring"
                    role="row"
                    href={"/w/" + slug + "/" + row.id}
                    style={style}
                  >
                    {cols.map((id) => (
                      <span
                        role="cell"
                        key={id}
                        className="truncate"
                        data-col={id}
                      >
                        {cell(row, id)}
                      </span>
                    ))}
                  </Link>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

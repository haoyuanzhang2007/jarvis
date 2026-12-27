"use client";

import { useRef, useState } from "react";
import {
  ArrowDownUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Filter,
  GripVertical,
  ListFilter,
  Send,
  TextCursorInput,
  Timer,
  Users,
  X,
  CircleDot,
  Layers,
} from "lucide-react";
import { desktopLabel } from "@/lib/desktop-locale";
import {
  MEETING_COLUMNS,
  type MeetingView,
  type MeetingColumn,
} from "@/lib/meeting-index";
import { moveSidebarRow } from "@/lib/sidebar-tabs";
import { useSlotMove } from "../database/use-pointer-move";

export const properties = {
  title: ["Title", TextCursorInput],
  speakers: ["Speakers", Users],
  created: ["Created time", Clock],
  folder: ["Filed in", Send],
  updated: ["Last edited", Clock],
  duration: ["Duration", Timer],
  status: ["Status", CircleDot],
} as const;
const groups = {
  created: "Created time",
  updated: "Last edited",
  folder: "Filed in",
  status: "Status",
  none: "None",
};
const filters = {
  all: "All notes",
  notes: "Notes only",
  transcribed: "With transcript",
  summarized: "Summarized",
};
type Menu = "settings" | "columns" | "group" | "filter";
type Props = {
  initial: "settings" | "filter";
  view: MeetingView;
  change: (patch: Partial<MeetingView>) => void;
  locale: string;
  close: () => void;
};
export function ViewSettings({ initial, view, change, locale, close }: Props) {
  const [menu, set] = useState<Menu>(initial);
  const [term, search] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const t = (key: string) => desktopLabel(locale, key);
  function back() {
    search("");
    if (menu === initial) close();
    else set(initial);
  }
  function reorder(id: string, other: string) {
    const order = view.order;
    if (!other || other === "title" || id === "title") return;
    change({
      order: moveSidebarRow(
        order,
        order.indexOf(id as MeetingColumn),
        order.indexOf(other as MeetingColumn),
      ),
    });
  }
  const { grab, drag, over } = useSlotMove(
    list,
    "[data-field]",
    view.order.slice(1),
    reorder,
  );
  const title = {
    settings: "View settings",
    columns: "Property visibility",
    filter: "Filter",
    group: "Group",
  };
  const choice = menu === "filter" ? filters : groups;
  return (
    <div
      className="meeting-view-options"
      onKeyDown={(e) => {
        if (e.key === "Escape" && menu !== initial) {
          e.preventDefault();
          e.stopPropagation();
          back();
        }
      }}
    >
      <header>
        {menu !== initial && (
          <button
            type="button"
            className="shell-icon focus-ring"
            aria-label={t("Back")}
            onClick={back}
          >
            <ChevronLeft />
          </button>
        )}
        <strong>{t(title[menu])}</strong>
        <button
          type="button"
          className="shell-icon focus-ring"
          aria-label={t("Close")}
          onClick={close}
        >
          <X />
        </button>
      </header>
      {menu === "settings" && (
        <>
          {(
            [
              ["columns", Eye, view.columns.length],
              [
                "filter",
                Filter,
                view.filter === "all" ? "" : t(filters[view.filter]),
              ],
              ["group", Layers, t(groups[view.group])],
            ] as const
          ).map(([key, Icon, detail]) => (
            <button
              type="button"
              className="meet-view-row focus-ring"
              key={key}
              aria-label={t(title[key])}
              onClick={() => set(key)}
            >
              <Icon />
              {t(title[key])}
              <span className="truncate">{detail}</span>
              <ChevronRight />
            </button>
          ))}
          <button
            type="button"
            className="meet-view-row focus-ring"
            onClick={() => change({ ascending: !view.ascending })}
          >
            <ArrowDownUp />
            {t("Sort")}
            <span>{t(view.ascending ? "Oldest first" : "Newest first")}</span>
          </button>
        </>
      )}
      {(menu === "group" || menu === "filter") &&
        Object.entries(choice).map(([key, text]) => (
          <button
            key={key}
            type="button"
            className="meet-view-row focus-ring"
            aria-pressed={view[menu] === key}
            onClick={() => {
              change({ [menu]: key });
              back();
            }}
          >
            {menu === "group" ? <Layers /> : <ListFilter />}
            {t(text)}
            {view[menu] === key && <Check className="ms-auto" />}
          </button>
        ))}
      {menu === "columns" && (
        <div ref={list}>
          <input
            autoFocus
            value={term}
            onChange={(e) => search(e.target.value)}
            aria-label={t("Search for a property")}
            placeholder={t("Search for a property")}
          />
          {[true, false].map((shown) => {
            const rows = view.order.filter(
              (id) =>
                view.columns.includes(id) === shown &&
                t(properties[id][0])
                  .toLowerCase()
                  .includes(term.trim().toLowerCase()),
            );
            if (!rows.length && term) return null;
            return (
              <section key={String(shown)}>
                <div className="meet-field-caption">
                  {t(shown ? "Shown in table" : "Hidden in table")}
                  <button
                    type="button"
                    onClick={() =>
                      change({
                        columns: shown ? ["title"] : [...MEETING_COLUMNS],
                      })
                    }
                  >
                    {t(shown ? "Hide all" : "Show all")}
                  </button>
                </div>
                {rows.map((id, i) => {
                  const [name, Icon] = properties[id];
                  const label = t(name);
                  return (
                    <div
                      key={id}
                      data-field={id}
                      data-flip-id={id}
                      data-drag={drag === id || undefined}
                      data-drop={over === id || undefined}
                      className="meet-view-row"
                    >
                      <button
                        type="button"
                        className="focus-ring"
                        aria-label={t("Reorder") + " " + label}
                        disabled={id === "title"}
                        onPointerDown={(e) => grab(e, id)}
                        onKeyDown={(e) => {
                          if (e.key !== "ArrowUp" && e.key !== "ArrowDown")
                            return;
                          e.preventDefault();
                          reorder(
                            id,
                            rows[i + (e.key === "ArrowDown" ? 1 : -1)],
                          );
                        }}
                      >
                        <GripVertical />
                      </button>
                      <button
                        type="button"
                        className="focus-ring"
                        disabled={id === "title"}
                        aria-pressed={shown}
                        onClick={() =>
                          change({
                            columns: shown
                              ? view.columns.filter((c) => c !== id)
                              : [...view.columns, id],
                          })
                        }
                      >
                        <Icon />
                        {label}
                        {shown ? <Eye /> : <EyeOff />}
                      </button>
                    </div>
                  );
                })}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

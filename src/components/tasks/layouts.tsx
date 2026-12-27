"use client";
import dynamic from "next/dynamic";
import { useMemo } from "react";
import {
  readPreference,
  useDevicePreference,
  writePreference,
} from "../device-preferences";
import { parseViewConfig } from "@/lib/database-query";
import { toast } from "sonner";
import { desktopLabel } from "@/lib/desktop-locale";
import { readStoredDate } from "@/lib/date-draft";
import type { DateEdit, ScheduleConfig } from "@/lib/calendar-schedule";
import {
  optionFor,
  TASK_STATES,
  taskLabels,
  visibleTaskColumn,
  type TaskRowsProps,
  type TaskState,
} from "@/lib/my-tasks";
import type { DBRow, DBProperty } from "../database/database-types";
import type { BoardPresentation } from "../database/board-card";
import type { ChartOptions } from "@/lib/chart-options";

const Board = dynamic(() =>
  import("../database/board-view").then((m) => m.BoardView),
);
const Calendar = dynamic(() =>
  import("../database/timeline-chart-views").then((m) => m.CalendarView),
);
const Timeline = dynamic(() =>
  import("../database/timeline-chart-views").then((m) => m.TimelineView),
);
const Gallery = dynamic(() =>
  import("../database/gallery-view").then((m) => m.GalleryView),
);
const Chart = dynamic(() =>
  import("../database/timeline-chart-views").then((m) => m.ChartView),
);
const Feed = dynamic(() => import("../database/feed-view"));
const MapLayout = dynamic(() =>
  import("../database/map-view").then((m) => m.MapView),
);
const colors = ["gray", "blue", "green", "purple", "yellow", "red", "orange"];
const states = ["To-do", "In progress", "Done"];
const valueFor = (row: DBRow, id: string) =>
  row.propertyValues.find((cell) => cell.propertyId === id)?.value;
const stateKey = (key?: string | null): TaskState | undefined =>
  TASK_STATES.find((state) => state === key);

export function TaskLayouts({
  workspaceId,
  slug,
  locale,
  rows,
  sources,
  view: v,
  actions,
  user,
}: TaskRowsProps & { user: { id: string; name: string } }) {
  const key =
    "latent:task-layout:" +
    workspaceId +
    ":" +
    user.id +
    ":" +
    v.layout +
    ":" +
    v.group;
  const pref = useDevicePreference(key);
  const board = useMemo(() => parseViewConfig(pref), [pref]);
  const schedule: ScheduleConfig = {
    ...board.schedule,
    propertyId: "due",
    hideIcon: !v.showIcon,
  };
  const chart = board.chart;
  function configure(patch: Partial<BoardPresentation["config"]>) {
    if (v.locked) return;
    const current = parseViewConfig(readPreference(key));
    if (
      !writePreference(
        key,
        JSON.stringify(parseViewConfig({ ...current, ...patch })),
      )
    )
      toast.error(desktopLabel(locale, "Could not save view settings"));
  }
  const change = (chart: ChartOptions) => configure({ chart });
  const t = (key: string) => desktopLabel(locale, key);
  const props: DBProperty[] = [
    {
      id: "title",
      name: t(taskLabels.title),
      type: "TEXT",
      config: { primary: true },
    },
    {
      id: "state",
      name: t("Status"),
      type: "STATUS",
      config: {
        options: TASK_STATES.map((id, i) => ({
          id,
          name: t(states[i]),
          color: colors[i],
        })),
      },
    },
    { id: "due", name: t("Due"), type: "DATE", config: {} },
    {
      id: "source",
      name: t("Source"),
      type: "SELECT",
      config: {
        options: sources.map((s, i) => ({
          id: s.id,
          name: s.title || t("Untitled"),
          color: colors[i % colors.length],
        })),
      },
    },
    { id: "owner", name: t("Assignee"), type: "PEOPLE", config: {} },
    {
      id: "created",
      name: t("Created time"),
      type: "CREATED_TIME",
      config: {},
    },
    {
      id: "updated",
      name: t("Last edited time"),
      type: "LAST_EDITED_TIME",
      config: {},
    },
  ];
  if (sources.some((s) => s.place))
    props.push({ id: "place", name: t("Place"), type: "PLACE", config: {} });
  const properties = [
    ...v.columns.map((k) => props.find((p) => p.id === k)!),
    ...props.filter((p) => p.id === "place"),
  ];
  const entries = useMemo(
    () => new Map(rows.map((row) => [row.id, row])),
    [rows],
  );
  const byId = useMemo(
    () => new Map(sources.map((source) => [source.id, source])),
    [sources],
  );
  const projected = useMemo<DBRow[]>(
    () =>
      rows.map((row) => {
        const createdAt = new Date(row.created).toISOString(),
          updatedAt = new Date(row.updated).toISOString();
        return {
          id: row.id,
          title: row.title,
          icon: v.showIcon ? row.icon : null,
          locked: row.locked,
          createdAt,
          updatedAt,
          propertyValues: [
            { propertyId: "state", value: { optionId: row.state } },
            { propertyId: "title", value: { text: row.title } },
            { propertyId: "source", value: { optionId: row.source } },
            { propertyId: "due", value: row.start },
            { propertyId: "place", value: row.place },
            { propertyId: "owner", value: { names: row.owners } },
            { propertyId: "created", value: createdAt },
            { propertyId: "updated", value: updatedAt },
          ],
        };
      }),
    [rows, v.showIcon],
  );
  const common = {
    locale,
    workspaceSlug: slug,
    properties,
    rows: projected,
    valueFor,
    hidden: Object.fromEntries(
      v.columns.map((key) => [key, !visibleTaskColumn(v, key)]),
    ),
  };
  const onOpen = (row: DBRow) => {
    const entry = entries.get(row.id);
    if (entry) actions.open(entry);
  };
  const add = () => actions.create();
  const canDate = sources.some((source) => source.due && !source.locked);
  const onReschedule = async (id: string, changes: DateEdit[]) => {
    const entry = entries.get(id);
    if (!entry || changes.length !== 1 || changes[0].propertyId !== "due")
      return false;
    return actions.due(entry, changes[0].after);
  };
  const dateProps = {
    ...common,
    schedule,
    onScheduleChange: v.locked
      ? undefined
      : (patch: ScheduleConfig) =>
          configure({ schedule: { ...schedule, ...patch } }),
    onReschedule: canDate ? onReschedule : undefined,
    onAddDay: canDate
      ? (_: string, day: string) => actions.create({ day })
      : undefined,
  };
  const update = async (id: string, next: unknown) => {
    const entry = entries.get(id);
    const source = entry && byId.get(entry.source);
    const state = next && typeof next === "string" ? stateKey(next) : "todo";
    if (!source || !entry || !state) return false;
    const option = optionFor(source, state);
    if (!option) {
      toast.message(t("This source doesn’t have a matching status."));
      return false;
    }
    return actions.status(entry, option);
  };
  const group = v.group === "source" ? "source" : "state";
  switch (v.layout) {
    case "BOARD":
      return (
        <Board
          {...common}
          workspaceId={workspaceId}
          editable
          colorOf={() => null}
          primary={props[0]}
          groupBy={group}
          config={board}
          onChange={v.locked ? undefined : configure}
          canEditField={(row, field) => {
            const source = byId.get(entries.get(row.id)?.source || "");
            return (
              field.id === "state" || !!(field.id === "due" && source?.due)
            );
          }}
          setValue={(id, property, value) => {
            if (property === "state")
              void update(
                id,
                (value as { optionId?: string } | null)?.optionId,
              );
            if (property === "due") {
              const row = entries.get(id);
              if (row) void actions.due(row, readStoredDate(value));
            }
          }}
          onMove={
            group === "state"
              ? (move) => update(move.rowId, move.fields[0]?.after[0])
              : undefined
          }
          onAddRow={add}
          onAddToColumn={({ optionId }) =>
            actions.create(
              group === "source"
                ? { source: optionId || undefined }
                : { state: stateKey(optionId) },
            )
          }
        />
      );
    case "CALENDAR":
      return <Calendar {...dateProps} />;
    case "TIMELINE":
      return <Timeline {...dateProps} editable={canDate} />;
    case "GALLERY":
      return (
        <Gallery
          {...common}
          primary={props[0]}
          onAddRow={add}
          gallery={{ source: "none", ...board.gallery, hideIcon: !v.showIcon }}
          onGalleryChange={
            v.locked
              ? undefined
              : (patch) =>
                  configure({ gallery: { ...board.gallery, ...patch } })
          }
        />
      );
    case "FEED":
      return (
        <Feed
          {...common}
          config={{
            kind: "FEED",
            byline: false,
            wrap: false,
            limit: 25,
            icon: v.showIcon,
          }}
          viewerId={user.id}
          viewerName={user.name}
          fields={v.columns.filter(
            (k) => k !== "title" && visibleTaskColumn(v, k),
          )}
          add={add}
          computedFor={() => undefined}
          pending={false}
        />
      );
    case "CHART":
      return (
        <Chart
          {...common}
          groupByPropertyId={group}
          options={chart}
          onOptions={v.locked ? undefined : change}
          onOpenRow={onOpen}
        />
      );
    case "MAP":
      return (
        <MapLayout
          {...common}
          placePropertyId="place"
          filterKey={sources.map((s) => s.id).join("/")}
          onOpen={onOpen}
          onEdit={async (_, changes) => {
            if (changes.length !== 1) return false;
            const entry = entries.get(changes[0].rowId);
            return !!entry && actions.place(entry, changes[0].after);
          }}
        />
      );
    default:
      return null;
  }
}

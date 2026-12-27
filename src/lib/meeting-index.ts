/** The navigation projection contains no audio, transcript or AI output. */
export type MeetingIndexEntry = {
  id: string;
  title: string;
  icon: string | null;
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
  duration: number;
  speakers: string[];
  summarized: boolean;
  transcribed: boolean;
};

export const MEETING_COLUMNS = [
  "title",
  "speakers",
  "created",
  "folder",
  "updated",
  "duration",
  "status",
] as const;
export type MeetingColumn = (typeof MEETING_COLUMNS)[number];
export type MeetingView = {
  columns: MeetingColumn[];
  order: MeetingColumn[];
  group: "created" | "updated" | "folder" | "status" | "none";
  filter: "all" | "notes" | "transcribed" | "summarized";
  ascending: boolean;
};

export const defaultMeetingView: MeetingView = {
  columns: ["title", "speakers", "created", "folder"],
  order: [...MEETING_COLUMNS],
  group: "created",
  filter: "all",
  ascending: false,
};
export function parseMeetingView(serialized: string | null): MeetingView {
  try {
    const view = JSON.parse(serialized ?? "null");
    if (!view || !Array.isArray(view.columns) || !Array.isArray(view.order))
      return defaultMeetingView;
    const selected = MEETING_COLUMNS.filter(
      (c) => c === "title" || view.columns.includes(c),
    );
    const order = [
      ...new Set<MeetingColumn>([
        "title",
        ...view.order.filter((c: MeetingColumn) => MEETING_COLUMNS.includes(c)),
        ...MEETING_COLUMNS,
      ]),
    ];
    return {
      columns: selected,
      order,
      filter: ["all", "notes", "transcribed", "summarized"].includes(
        view.filter,
      )
        ? view.filter
        : "all",
      group: ["created", "updated", "folder", "status", "none"].includes(
        view.group,
      )
        ? view.group
        : "created",
      ascending: view.ascending === true,
    };
  } catch {
    return defaultMeetingView;
  }
}

export function meetingStatus(row: MeetingIndexEntry) {
  return row.summarized
    ? "summarized"
    : row.transcribed
      ? "transcribed"
      : "notes";
}
export function meetingGroups(
  items: MeetingIndexEntry[],
  view: MeetingView,
  query: string,
  locale: string,
  name: (id: string | null) => string,
  status: (row: MeetingIndexEntry) => string,
  timeZone?: string,
) {
  const term = query.trim().toLocaleLowerCase();
  const groups = new Map<string, MeetingIndexEntry[]>();
  const month = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    timeZone,
  });
  const date = (item: MeetingIndexEntry) =>
    view.group === "updated" ? item.updatedAt : item.createdAt;
  const rows = items
    .filter((item) => {
      if (
        view.filter === "transcribed"
          ? !item.transcribed
          : view.filter !== "all" && meetingStatus(item) !== view.filter
      )
        return false;
      return (
        !term ||
        [item.title, ...item.speakers, name(item.parentId)].some((text) =>
          text.toLocaleLowerCase().includes(term),
        )
      );
    })
    .sort((a, b) => (view.ascending ? 1 : -1) * date(a).localeCompare(date(b)));
  for (const item of rows) {
    const group =
      view.group === "folder"
        ? name(item.parentId)
        : view.group === "status"
          ? status(item)
          : view.group === "none"
            ? ""
            : month.format(new Date(date(item)));
    const existing = groups.get(group);
    if (existing) existing.push(item);
    else groups.set(group, [item]);
  }
  return [...groups.entries()];
}

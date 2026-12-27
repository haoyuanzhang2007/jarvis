import { readStoredDate, validDay, type StoredDate } from "./date-draft";

export const TASK_SOURCE_LIMIT = 10;
export const TASK_LAYOUTS = [
  "TABLE",
  "BOARD",
  "TIMELINE",
  "CALENDAR",
  "LIST",
  "GALLERY",
  "CHART",
  "FEED",
  "MAP",
] as const;
export const TASK_STATES = ["todo", "doing", "done"] as const;
export type TaskState = (typeof TASK_STATES)[number];
export type TaskOption = {
  id: string;
  name: string;
  color: string;
  group?: TaskState;
};
export type TaskField = {
  id: string;
  name: string;
  type: string;
  options: TaskOption[];
};
export type TaskDatabase = {
  id: string;
  title: string;
  icon: string | null;
  parentId: string | null;
  fields: TaskField[];
  locked: boolean;
};
export type TaskBinding = {
  id: string;
  status: string;
  done: string | null;
  owner: string | null;
  due: string | null;
  place: string | null;
};
export type TaskSource = TaskBinding & {
  title: string;
  icon: string | null;
  locked: boolean;
  options: TaskOption[];
  checkbox: boolean;
};
export type TaskEntry = {
  id: string;
  source: string;
  title: string;
  icon: string | null;
  locked: boolean;
  updated: number;
  created: number;
  start: StoredDate | null;
  state: TaskState;
  rawStatus: unknown;
  option: string | null;
  owners: string[];
  mine: boolean;
  place: unknown;
};
export type TaskSnapshot = {
  databases: TaskDatabase[];
  bindings: TaskBinding[];
  revision: string | null;
  unavailable: number;
  entries: TaskEntry[];
  cursor: string | null;
};
export type TaskInput = {
  id: string;
  title: string;
  icon: string | null;
  parentId: string | null;
  locked: boolean;
  updatedAt: Date;
  createdAt: Date;
  propertyValues: { propertyId: string; value: unknown }[];
};

export function taskField(field: {
  id: string;
  name: string;
  type: string;
  config: unknown;
}): TaskField {
  const { id, name, type } = field;
  const options = (field.config as { options?: unknown } | null)?.options;
  return {
    id,
    name,
    type,
    options: Array.isArray(options)
      ? options.flatMap((item) =>
          item &&
          typeof item.id === "string" &&
          item.id &&
          typeof item.name === "string"
            ? [
                {
                  id: item.id as string,
                  name: item.name as string,
                  color:
                    typeof item.color === "string"
                      ? (item.color as string)
                      : "gray",
                  group:
                    field.type === "STATUS"
                      ? TASK_STATES.find((g) => g === item.group)
                      : undefined,
                },
              ]
            : [],
        )
      : [],
  };
}
export const taskStatusField = (field: TaskField) =>
  field.type === "CHECKBOX" ||
  ((field.type === "STATUS" || field.type === "SELECT") &&
    field.options.length >= 2);
export function doneOption(field: TaskField) {
  if (field.type === "CHECKBOX") return null;
  return (
    field.options.find((o) => o.group === "done")?.id ??
    field.options.find((o) => o.id === "done")?.id ??
    field.options.find((o) =>
      /^(done|completed?|finished|closed|已?完成|已?结束|完了)$/iu.test(
        o.name.trim(),
      ),
    )?.id ??
    field.options.at(-1)?.id ??
    null
  );
}
/** A database without an assignee column is a personal list. A binding
 * always names a specific completion property, never just its current label. */
export function defaultTaskBinding(db: TaskDatabase): TaskBinding | null {
  const states = db.fields.filter(taskStatusField);
  const status =
    states.find((f) => f.type === "STATUS") ??
    states.find((f) => f.type === "CHECKBOX") ??
    states[0];
  if (!status) return null;
  const pick = (type: string, preferred?: RegExp) => {
    const fields = db.fields.filter((f) => f.type === type);
    return (
      (preferred ? fields.find((f) => preferred.test(f.name)) : null)?.id ??
      fields[0]?.id ??
      null
    );
  };
  return {
    id: db.id,
    status: status.id,
    done: doneOption(status),
    due: pick("DATE", /due|deadline|截止|到期/i),
    owner: pick("PEOPLE", /assigned|assignee|owner|负责人|执行人/i),
    place: pick("PLACE"),
  };
}
export function suggestedTaskSources(databases: TaskDatabase[]) {
  return databases
    .flatMap((db) => {
      const taskName =
        /^(tasks?(?:[ -]?tracker)?|to[ -]?do(?: list)?|任务(?:跟踪|列表)?|待办(?:事项|清单)?)$/i.test(
          db.title.trim(),
        );
      const canonical =
        db.fields.some((f) => f.type === "STATUS") &&
        db.fields.some((f) => f.type === "PEOPLE") &&
        db.fields.some((f) => f.type === "DATE");
      const binding = (taskName || canonical) && defaultTaskBinding(db);
      return binding ? [binding] : [];
    })
    .slice(0, TASK_SOURCE_LIMIT);
}

export function bindTaskSource(
  db: TaskDatabase,
  binding: TaskBinding,
): TaskSource | null {
  if (binding.id !== db.id) return null;
  const status = db.fields.find((f) => f.id === binding.status);
  if (!status || !taskStatusField(status)) return null;
  const checkbox = status.type === "CHECKBOX";
  if (
    checkbox
      ? binding.done !== null
      : !status.options.some((o) => o.id === binding.done)
  )
    return null;
  const valid = (id: string | null, type: string) =>
    id === null || db.fields.some((f) => f.type === type && f.id === id);
  if (
    !valid(binding.owner, "PEOPLE") ||
    !valid(binding.due, "DATE") ||
    !valid(binding.place, "PLACE")
  )
    return null;
  return {
    ...binding,
    title: db.title,
    icon: db.icon,
    locked: db.locked,
    options: status.options,
    checkbox,
  };
}
export function bindTaskSources(
  databases: TaskDatabase[],
  bindings: TaskBinding[],
) {
  const index = new Map(databases.map((d) => [d.id, d]));
  return bindings.flatMap((binding) => {
    const db = index.get(binding.id);
    const linked = db && bindTaskSource(db, binding);
    return linked ? [linked] : [];
  });
}
const nameKey = (name: string) => name.trim().normalize("NFKC").toLowerCase();
export function stateFor(source: TaskSource, option: string | null): TaskState {
  if (!option) return "todo";
  if (source.checkbox) return option === "checked" ? "done" : "todo";
  if (option === source.done) return "done";
  const current = source.options.find((o) => o.id === option);
  if (!current) return "todo";
  const completion = source.options.find((o) => o.id === source.done);
  if (completion?.group === "done" && current.group === "done") return "done";
  if (current.group === "todo" || current.group === "doing")
    return current.group;
  const first = source.options.find((o) => o.id !== source.done);
  return first && current.id !== first.id ? "doing" : "todo";
}
export function optionFor(source: TaskSource, state: TaskState) {
  if (source.checkbox)
    return state === "done" ? "checked" : state === "todo" ? "unchecked" : null;
  if (state === "done") return source.done;
  const remaining = source.options.filter((o) => o.id !== source.done);
  const match =
    remaining.find((o) => o.group === state) ??
    remaining.find((o) => stateFor(source, o.id) === state);
  return match?.id ?? null;
}
export function optionValue(source: TaskSource, option: string | null) {
  if (source.checkbox) return { checked: option === "checked" };
  return option ? { optionId: option } : null;
}
export function taskEntry(
  row: TaskInput,
  source: TaskSource,
  ownerNames: Set<string>,
): TaskEntry {
  const values = new Map(
    row.propertyValues.map((field) => [field.propertyId, field.value]),
  );
  const status = values.get(source.status) as {
    optionId?: unknown;
    checked?: unknown;
  } | null;
  const option = source.checkbox
    ? status?.checked === true
      ? "checked"
      : "unchecked"
    : typeof status?.optionId === "string"
      ? status.optionId
      : null;
  const raw =
    source.owner &&
    (values.get(source.owner) as { names?: unknown } | null)?.names;
  const owners = Array.isArray(raw)
    ? raw.filter((n): n is string => typeof n === "string")
    : [];
  return {
    id: row.id,
    title: row.title,
    icon: row.icon,
    source: source.id,
    locked: source.locked || row.locked,
    created: +row.createdAt,
    updated: +row.updatedAt,
    rawStatus: status ?? null,
    option,
    state: stateFor(source, option),
    owners,
    mine: !source.owner || owners.some((n) => ownerNames.has(nameKey(n))),
    start: source.due ? readStoredDate(values.get(source.due)) : null,
    place: source.place ? (values.get(source.place) ?? null) : null,
  };
}
export function ownerAliases(...names: (string | null | undefined)[]) {
  return new Set(names.flatMap((s) => (s?.trim() ? [nameKey(s)] : [])));
}

export const taskColumns = [
  "state",
  "title",
  "due",
  "source",
  "owner",
  "created",
  "updated",
] as const;
export type TaskColumn = (typeof taskColumns)[number];
export const sorts = [
  "due",
  "title",
  "created",
  "updated",
  "source",
  "status",
] as const;
export const filters = ["open", "any", "todo", "doing", "done"] as const;
export const taskGroups = ["none", "status", "source", "due"] as const;
export const taskDateFilters = [
  "any",
  "today",
  "week",
  "overdue",
  "none",
] as const;
export type TaskView = {
  layout: (typeof TASK_LAYOUTS)[number];
  sort: (typeof sorts)[number];
  order: "asc" | "desc";
  mine: boolean;
  state: (typeof filters)[number];
  source: string;
  due: (typeof taskDateFilters)[number];
  group: (typeof taskGroups)[number];
  showState: boolean;
  showDate: boolean;
  showSource: boolean;
  columns: TaskColumn[];
  showCreated: boolean;
  showUpdated: boolean;
  showOwner: boolean;
  showIcon: boolean;
  directEdit: boolean;
  locked: boolean;
  open: "side" | "center" | "page";
};
export const taskDefaults: TaskView = {
  layout: "LIST",
  sort: "due",
  order: "asc",
  mine: true,
  state: "open",
  source: "",
  due: "any",
  group: "none",
  showState: true,
  showDate: true,
  showSource: true,
  columns: [...taskColumns],
  showCreated: false,
  showUpdated: false,
  showOwner: false,
  showIcon: true,
  directEdit: false,
  locked: false,
  open: "side",
};
export function parseTaskView(raw: string | null): TaskView {
  const out = { ...taskDefaults };
  if (!raw) return out;
  try {
    const input = JSON.parse(raw);
    if (!input || typeof input !== "object") return out;
    for (const key of Object.keys(out) as (keyof TaskView)[]) {
      if (typeof out[key] === "boolean" && typeof input[key] === "boolean")
        Object.assign(out, { [key]: input[key] });
    }
    if (
      Array.isArray(input.columns) &&
      input.columns.length === taskColumns.length &&
      new Set(input.columns).size === taskColumns.length &&
      taskColumns.every((key) => input.columns.includes(key))
    )
      out.columns = input.columns;
    if (typeof input.source === "string" && input.source.length <= 96)
      out.source = input.source;
    if (TASK_LAYOUTS.includes(input.layout)) out.layout = input.layout;
    if (sorts.includes(input.sort)) out.sort = input.sort;
    if (filters.includes(input.state)) out.state = input.state;
    if (input.order === "desc") out.order = "desc";
    if (taskGroups.includes(input.group)) out.group = input.group;
    if (taskDateFilters.includes(input.due)) out.due = input.due;
    if (["side", "center", "page"].includes(input.open)) out.open = input.open;
  } catch {
    /* Recover an older local view without changing its source bindings. */
  }
  return out;
}

export function taskDay(date: StoredDate | null) {
  const day = date?.start?.slice(0, 10);
  return day && validDay(day) ? day : "";
}
export function taskDateGroup(day: string, today: string) {
  if (!day) return "none";
  if (day === today) return "today";
  if (day < today) return "overdue";
  return Date.parse(day) - Date.parse(today) < 7 * 86400000 ? "week" : "later";
}
export function visibleTasks(
  entries: TaskEntry[],
  sources: TaskSource[],
  view: TaskView,
  query: string,
  today: string,
  locale: string,
) {
  const find = nameKey(query);
  const names = new Map(sources.map((s) => [s.id, s.title]));
  const matched = entries.filter((task) => {
    if (view.mine && !task.mine) return false;
    if (view.source && names.has(view.source) && task.source !== view.source)
      return false;
    if (
      view.state === "open"
        ? task.state === "done"
        : view.state !== "any" && view.state !== task.state
    )
      return false;
    if (view.due !== "any") {
      const group = taskDateGroup(taskDay(task.start), today);
      if (group !== view.due && !(group === "today" && view.due === "week"))
        return false;
    }
    return (
      !find ||
      nameKey(
        [task.title, ...task.owners, names.get(task.source)].join(" "),
      ).includes(find)
    );
  });
  const compare = new Intl.Collator(locale, {
    numeric: true,
    sensitivity: "base",
  }).compare;
  const value = (entry: TaskEntry) =>
    view.sort === "title"
      ? entry.title
      : view.sort === "source"
        ? (names.get(entry.source) ?? "")
        : view.sort === "status"
          ? TASK_STATES.indexOf(entry.state)
          : view.sort === "due"
            ? (entry.start?.start ?? "")
            : entry[view.sort];
  return matched.sort((a, b) => {
    const x = value(a),
      y = value(b);
    if (view.sort === "due" && (!x || !y)) return Number(!x) - Number(!y);
    const d =
      typeof x === "number" && typeof y === "number"
        ? x - y
        : compare(String(x), String(y));
    return view.order === "asc" ? d : -d;
  });
}

export const taskLabels: Record<TaskColumn, string> = {
  state: "Status",
  title: "Task name",
  due: "Due",
  owner: "Assignee",
  source: "Source",
  created: "Created time",
  updated: "Last edited time",
};
export const taskVisibility = {
  state: "showState",
  due: "showDate",
  source: "showSource",
  owner: "showOwner",
  created: "showCreated",
  updated: "showUpdated",
} as const;
export const visibleTaskColumn = (view: TaskView, key: TaskColumn) =>
  key === "title" || view[taskVisibility[key]];
export type TaskPatch = (patch: Partial<TaskView>) => void;
export type NewTask = { day?: string; state?: TaskState; source?: string };
export type TaskActions = {
  open: (row: TaskEntry) => void;
  create: (seed?: NewTask) => void;
  status: (row: TaskEntry, option: string | null) => Promise<boolean>;
  due: (row: TaskEntry, value: StoredDate | null) => Promise<boolean>;
  place: (row: TaskEntry, value: unknown) => Promise<boolean>;
  rename: (row: TaskEntry, title: string) => Promise<boolean>;
};
export type TaskRowsProps = {
  workspaceId: string;
  locale: string;
  slug: string;
  view: TaskView;
  rows: TaskEntry[];
  sources: TaskSource[];
  actions: TaskActions;
};

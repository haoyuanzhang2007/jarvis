import { describe, expect, it } from "vitest";
import {
  bindTaskSource,
  defaultTaskBinding,
  doneOption,
  optionFor,
  ownerAliases,
  parseTaskView,
  stateFor,
  suggestedTaskSources,
  taskColumns,
  taskDateGroup,
  taskDefaults,
  taskEntry,
  taskField,
  TASK_SOURCE_LIMIT,
  visibleTasks,
  type TaskDatabase,
  type TaskEntry,
  type TaskView,
} from "./my-tasks";
const field = (id: string, type: string, options: unknown[] = []) =>
  taskField({ id, type, name: id, config: { options } });
const phases = field("Progress", "STATUS", [
  { id: "closed", group: "done", name: "Closed" },
  { id: "active", group: "doing", name: "Review" },
  { id: "open", name: "Open", group: "todo" },
  { id: "complete", name: "Published", group: "done" },
]);
const db: TaskDatabase = {
  id: "main",
  title: "Course notes",
  parentId: null,
  icon: null,
  locked: false,
  fields: [
    field("Start", "DATE"),
    phases,
    field("负责人", "PEOPLE"),
    field("Due date", "DATE"),
    field("Campus", "PLACE"),
  ],
};
const binding = defaultTaskBinding(db)!;
const source = bindTaskSource(db, binding)!;
const today = "2026-12-26";
const make = (id: string, title: string, owner: string, day?: string) =>
  taskEntry(
    {
      id,
      title,
      locked: false,
      icon: null,
      parentId: "main",
      createdAt: new Date(42),
      updatedAt: new Date(44),
      propertyValues: [
        { propertyId: "负责人", value: { names: [owner] } },
        { propertyId: "Progress", value: { optionId: "active" } },
        {
          propertyId: "Due date",
          value: day ? { start: day, allDay: true } : null,
        },
      ],
    },
    source,
    ownerAliases("Lin", "li@example.invalid", "local_id"),
  );
describe("task sources", () => {
  it("uses grouped status semantics independently of column order", () => {
    expect(binding).toEqual({
      id: "main",
      done: "closed",
      owner: "负责人",
      due: "Due date",
      place: "Campus",
      status: "Progress",
    });
    for (const state of ["todo", "doing", "done"] as const)
      expect(stateFor(source, optionFor(source, state))).toBe(state);
    expect(stateFor(source, "complete")).toBe("done");
    expect(stateFor(source, "old")).toBe("todo");
    expect(bindTaskSource(db, { ...binding, owner: "Campus" })).toBeNull();
    expect(bindTaskSource(db, { ...binding, done: "gone" })).toBeNull();
  });
  it("preserves personally selected completion options and does not use stale checkbox metadata", () => {
    const checkbox = field("Finished", "CHECKBOX", [
      { id: "done", name: "Done" },
    ]);
    expect(doneOption(checkbox)).toBeNull();
    const single = { ...db, title: "To-do list", fields: [checkbox] };
    const src = bindTaskSource(single, defaultTaskBinding(single)!)!;
    expect(optionFor(src, "doing")).toBeNull();
    expect(optionFor(src, "done")).toBe("checked");
    expect(stateFor(src, "unchecked")).toBe("todo");
    expect(bindTaskSource(db, { ...binding, done: "active" })?.done).toBe(
      "active",
    );
    expect(
      suggestedTaskSources([{ ...single, title: "Reports" }, single]),
    ).toHaveLength(1);
    expect(
      suggestedTaskSources(
        Array.from({ length: 14 }, (_, i) => ({ ...db, id: String(i) })),
      ),
    ).toHaveLength(TASK_SOURCE_LIMIT);
  });
});
describe("personal task filtering", () => {
  const rows = [
    make("1", "Lecture 10", " Ｌin ", today),
    make("2", "Lecture 3", "LI@example.invalid", "2026-12-25"),
    make("3", "Exercises", "Sam", "2026-12-31"),
    make("4", "Later", "local_id"),
    { ...make("5", "Done", "Lin", today), state: "done" as const },
  ];
  const ids = (
    view: Partial<TaskView>,
    search = "",
    tasks: TaskEntry[] = rows,
  ) =>
    visibleTasks(
      tasks,
      [source],
      { ...taskDefaults, ...view },
      search,
      today,
      "en",
    ).map((r) => r.id);
  it("matches owner aliases, folds case, includes today for seven days and excludes completed tasks by default", () => {
    expect(ids({})).toEqual(["2", "1", "4"]);
    expect(ids({ sort: "title" }, "ＬECTURE")).toEqual(["2", "1"]);
    expect(ids({ mine: false, due: "week" })).toEqual(["1", "3"]);
    expect(ids({ state: "done", source: "main" })).toEqual(["5"]);
    expect(ids({ due: "overdue" })).toEqual(["2"]);
    expect(ids({ due: "none" })).toEqual(["4"]);
    expect(taskDateGroup("2027-01-01", today)).toBe("week");
    expect(taskDateGroup("2027-01-02", today)).toBe("later");
  });
  it("keeps empty dates at the bottom and tolerates a removed source filter", () => {
    expect(ids({ source: "gone", order: "desc" })).toEqual(["1", "2", "4"]);
    expect(ids({ mine: false }, "COURSE NOTES")).toEqual(["2", "1", "3", "4"]);
  });
  it("only restores a complete property order and known controls", () => {
    expect(parseTaskView("bad")).toEqual(taskDefaults);
    expect(
      parseTaskView(
        JSON.stringify({
          columns: ["state", "state"],
          order: "oops",
          state: "missing",
          mine: "yes",
        }),
      ),
    ).toEqual(taskDefaults);
    const view = {
      ...taskDefaults,
      layout: "BOARD",
      mine: false,
      open: "center",
      columns: [...taskColumns].reverse(),
    };
    expect(parseTaskView(JSON.stringify(view))).toEqual(view);
  });
});

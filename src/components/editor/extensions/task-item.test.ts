import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import { describe, expect, it } from "vitest";
import { taskItem } from "./task-item";

describe("to-do checkbox names", () => {
  const schema = getSchema([StarterKit, TaskList, taskItem("zh")]);
  const p = (text: string) => schema.node("paragraph", {}, text ? schema.text(text) : undefined);
  const child = schema.node("taskItem", null, p("复查"));
  const parent = schema.node("taskItem", null, [p(" 买票 "), schema.node("taskList", null, child)]);
  it("names the row without reading its children or repeating the native checked state", () => {
    const name = taskItem("zh").options.a11y!.checkboxLabel!;
    expect(name(parent, false)).toBe("待办 买票");
    expect(name(parent, true)).toBe("待办 买票");
    expect(name(child, false)).toBe("待办 复查");
  });
  it("uses the active language even for an empty row", () => {
    const item = schema.node("taskItem", null, p(""));
    expect(taskItem("zh-CN").options.a11y!.checkboxLabel!(item, false)).toBe("待办 无标题");
    expect(taskItem("en").options.a11y!.checkboxLabel!(item, false)).toBe("To-do Untitled");
  });
});

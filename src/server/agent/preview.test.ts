import { describe, expect, it } from "vitest";
import { changePreview, pagePreview } from "./preview";
import { activitySummary, changeVerb } from "@/lib/agent-verbs";

describe("agent changes in chat", () => {
  it("shows only the new paragraph for an appended to-do", () => {
    expect(changePreview("Notes", "Notes\n\n- [ ] 核对进度")).toEqual({
      before: "", after: "- [ ] 核对进度", truncated: false,
    });
    expect(changePreview("Alpha", "Alpha")).toBeUndefined();
  });
  it("removes incidental markers from page diffs only and retains formatting-only edits", () => {
    const page = (text: string, bold: boolean) => ({
      title: "Project",
      content: { type: "doc", content: [{ type: "paragraph", content: [
        { type: "text", text: "Status " }, { type: "text", text, marks: bold ? [{ type: "bold" }] : [] },
      ] }] },
    });
    expect(pagePreview(page("Orchid", true), page("Violet", true))).toEqual({
      leading: "Status ", before: "Orchid", after: "Violet", truncated: false,
    });
    expect(changePreview("**Orchid**", "**Violet**")).toMatchObject({ leading: "**", trailing: "**" });
    expect(pagePreview(page("Orchid", false), page("Orchid", true))?.after).toBe("**Orchid**");
    expect(changeVerb("edit_selection", {})).toBe("selection");
  });
  it("keeps unchanged context on the same line only", () => {
    expect(changePreview("Title\n\nStatus Orchid", "Title\n\nStatus Iris")).toMatchObject({
      before: "Orchid", after: "Iris", leading: "Status ",
    });
    expect(changePreview("颜色是蓝色。", "颜色是绿色。")).toMatchObject({
      leading: "颜色是", before: "蓝", after: "绿", trailing: "色。",
    });
  });
  it("does not split emoji at change or truncation boundaries", () => {
    expect(changePreview("a😀b", "a😃b")).toMatchObject({ before: "😀", after: "😃" });
    const diff = changePreview("old", "x" + "💚".repeat(1500));
    expect(diff?.truncated).toBe(true);
    expect(Buffer.from(diff!.after).toString()).toBe(diff!.after);
  });
  it("distinguishes verbs without showing raw tool names", () => {
    expect(changeVerb("update_page", { title: "New" })).toBe("rename");
    expect(changeVerb("edit_page", { action: "append" })).toBe("append");
    expect(changeVerb("database_manage", { action: "create_view" })).toBe("create_view");
    expect(activitySummary(["read_page", "get_page", "read_local_file"], true)).toBe("已读取页面 · 已读取附件");
  });
});


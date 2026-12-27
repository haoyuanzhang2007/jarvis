import { describe, expect, it } from "vitest";
import {
  displayComment,
  editCommentDraft,
  replaceInComment,
} from "./comment-draft";
import { agentMention } from "./discussion-agent";
import { parseCommentBody } from "./comment-body";

describe("labels in discussion drafts", () => {
  const a = "@[重名](page:first)",
    b = "@[重名](page:second)";
  it("preserves distinct ids when text changes before, after or between equal titles", () => {
    const draft = displayComment("我看了" + a + " 和 " + b);
    expect(draft.value).toBe("我看了@重名 和 @重名");
    expect(editCommentDraft(draft, "我看了@重名", 3)).toBe("我看了" + b);
    expect(editCommentDraft(draft, "我看了@重名", 6)).toBe("我看了" + a);
    expect(editCommentDraft(draft, "🌙 " + draft.value, 3)).toBe(
      "🌙 我看了" + a + " 和 " + b,
    );
    expect(
      editCommentDraft(draft, draft.value + "。", draft.value.length + 1),
    ).toBe("我看了" + a + " 和 " + b + "。");
    expect(replaceInComment(draft, 6, 9, "，")).toBe("我看了" + a + "，" + b);
  });
  it("removes a broken link without exposing an id or damaging adjacent tokens", () => {
    const draft = displayComment("See " + a + " " + b);
    expect(replaceInComment(draft, 4, 7, "")).toBe("See  " + b);
    expect(replaceInComment(draft, 6, 7, "点")).toBe("See @重点 " + b);
    expect(replaceInComment(draft, 3, 4, "")).toBe("See@重名 " + b);
    expect(editCommentDraft(draft, "See @重名 @重名", 3)).toBe(
      "See " + a + " " + b,
    );
  });
  it("retains two adjacent Latin titles when removing the space between them", () => {
    const one = "@[Field notes](page:first)",
      two = "@[Survey](page:second)";
    const draft = displayComment(one + " " + two);
    const boundary = draft.references[0].end;
    expect(replaceInComment(draft, boundary, boundary + 1, "")).toBe(one + two);
    expect(displayComment(one + two).references).toHaveLength(2);
  });
  it("keeps a page called Agent separate from a skill with the same label", () => {
    const title = "@[Agent](page:one)";
    const skill = "@[Agent](agent:two)";
    for (const source of [title, skill]) {
      const draft = displayComment(source);
      const stored = editCommentDraft(
        draft,
        draft.value + " 读一下",
        draft.value.length + 4,
      );
      expect(parseCommentBody(stored)[0]).toMatchObject({ type: "mention" });
      if (source === title) expect(agentMention(stored)).toBeNull();
      else expect(agentMention(stored)).toMatchObject({ skillPageId: "two" });
    }
  });
  it("leaves URLs, emoji shortcodes and literal text alone", () => {
    const text =
      "https://example.org/@[a](page:one) :wave: a@[b](user:two) @[broken](";
    expect(displayComment(text)).toEqual({ value: text, references: [] });
  });
});

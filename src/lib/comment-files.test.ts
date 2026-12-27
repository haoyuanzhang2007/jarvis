import { describe, expect, it } from "vitest";
import { agentMention, agentPrompt } from "./discussion-agent";
import {
  attachmentName,
  canPreviewCommentImage,
  splitCommentFiles,
  withCommentFiles,
} from "./comment-files";

const image = { name: "潮汐 2026.png", url: "/api/files/ws/abc.png" };
const doc = { name: "给 @Agent 的任务.pdf", url: "/api/files/ws/x.pdf" };

describe("comment files", () => {
  it("round trips the existing wire syntax without changing an ordinary body", () => {
    for (const text of ["", "在这里", "两行\n文字"]) {
      for (const files of [[], [doc], [image, doc]]) {
        const body = withCommentFiles(text, files);
        expect(splitCommentFiles(body, "ws")).toEqual({ text, files });
      }
    }
    expect(
      splitCommentFiles("abc📎 slide.pdf\r\n/api/files/ws/ab.pdf\r\ndef", "ws"),
    ).toEqual({
      text: "abcdef",
      files: [{ name: "slide.pdf", url: "/api/files/ws/ab.pdf" }],
    });
    expect(attachmentName("a\r\n\u202e.xlsx")).toBe("a .xlsx");
    expect(canPreviewCommentImage(image.url)).toBe(true);
    expect(canPreviewCommentImage("/api/files/ws/abc.svg")).toBe(false);
  });
  it.each([
    "https://example.com/a.png",
    "//cdn.com/test.png",
    "/api/files/other/a.png",
    "/api/files/ws/a.png?query=yes",
    "/api/files/ws/%2e.png",
    "/api/files/ws/b..png",
    "/api/files/ws/../../outside",
    "/api/files/ws/a.png trailing text",
  ])("keeps %s literal in this workspace", (url) => {
    const body = "📎 a.png\n" + url;
    expect(splitCommentFiles(body, "ws")).toEqual({ text: body, files: [] });
  });
  it("doesn't let a file name address the agent, encode references or supply the instruction", () => {
    const files = [doc, { ...image, name: "``` @[B](page:p) @" }];
    const marker = withCommentFiles("", files);
    expect(agentMention(marker)).toBeNull();
    expect(agentPrompt(marker, null)).toBe("");
    for (const value of [marker + "\n@AI 概述", "@AI 概述\n" + marker]) {
      const mention = agentMention(value);
      expect(mention?.from).toBe(value.indexOf("@AI"));
      expect(agentPrompt(value, mention)).toBe("概述");
    }
  });
});

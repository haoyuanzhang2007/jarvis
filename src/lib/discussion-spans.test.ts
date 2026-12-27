import { describe, expect, it } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { anchorPreview } from "./comment-anchors";
import {
  discussionIndex,
  resolveSpans,
  currentSpans,
  discussionSelection,
  replacedSpan,
} from "./discussion-spans";
import {
  selectionSpans,
  blockComment,
} from "@/components/editor/comment-selection";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: {
      group: "block",
      content: "inline*",
      attrs: { id: { default: null } },
    },
    blockquote: {
      group: "block",
      content: "block+",
      attrs: { id: { default: null } },
    },
    mention: { group: "inline", inline: true, atom: true },
    text: { group: "inline" },
  },
  marks: { bold: {} },
});
const p = (id: string, text: string) =>
  schema.node("paragraph", { id }, [schema.text(text)]);
const doc = (...children: Parameters<typeof schema.node>[2][]) =>
  schema.node("doc", null, children.flat() as ReturnType<typeof p>[]);
const span = { blockId: "p1", from: 2, to: 6, quote: "iris" };
const root = { blockId: "p1", quote: "iris", anchorFrom: 2, anchorTo: 6 };
describe("Inline discussion anchors", () => {
  it("keeps the original complete UTF-16 span while storing a safe preview", () => {
    const text = "a".repeat(499) + "🌱b".repeat(500);
    const content = doc(p("p1", text));
    const { spans } = selectionSpans(content, 1, text.length + 1);
    expect(spans[0].quote).toBe(text);
    expect(anchorPreview(text)).toBe("a".repeat(499));
    expect(
      currentSpans(discussionIndex(content.toJSON()), {
        ...root,
        anchorRanges: spans,
      }),
    ).toEqual(spans);
  });
  it("locates endpoints through emphasis, inline atoms, and different paragraphs", () => {
    const first = schema.node("paragraph", { id: "p1" }, [
      schema.text("A "),
      schema.node("mention"),
      schema.text("iris", [schema.mark("bold")]),
    ]);
    const content = doc(first, p("p2", "in June."));
    const json = content.toJSON(),
      index = discussionIndex(json);
    const { spans } = selectionSpans(content, 4, first.nodeSize + 1 + 7);
    expect(spans).toEqual([
      span,
      { blockId: "p2", from: 0, to: 7, quote: "in June" },
    ]);
    expect(
      discussionSelection("page", json, index, root, spans)?.range,
    ).toEqual({
      kind: "text",
      from: { path: [0], offset: 3 },
      to: { path: [1], offset: 7 },
    });
    expect(resolveSpans(index, [spans[1], span])).toBeNull();
    expect(resolveSpans(index, [span, span])).toBeNull();
  });
  it("resolves a nested selection and a block-level comment", () => {
    const content = doc(
      schema.node("blockquote", { id: "p1" }, [p("child", "A iris")]),
    );
    const index = discussionIndex(content.toJSON());
    expect(
      discussionSelection("page", content.toJSON(), index, root, [span])?.range,
    ).toMatchObject({
      kind: "text",
      from: { path: [0, 0], offset: 2 },
      to: { path: [0, 0], offset: 6 },
    });
    expect(blockComment(content, "p1").quote).toBe("A iris");
    expect(blockComment(doc(p("big", "x".repeat(31000))), "big")).toMatchObject(
      { blockId: "big" },
    );
  });
  it("moves with a block but does not guess between duplicate passages or ids", () => {
    const index = (text: string) =>
      discussionIndex(doc(p("p2", "Other"), p("p1", text)).toJSON());
    expect(currentSpans(index("The iris"), root)).toEqual([
      { ...span, from: 4, to: 8 },
    ]);
    expect(currentSpans(index("The iris and iris"), root)).toHaveLength(0);
    expect(
      currentSpans(
        discussionIndex(doc(p("p1", "A iris"), p("p1", "A iris")).toJSON()),
        root,
      ),
    ).toHaveLength(0);
    expect(replacedSpan(span, index("A iris"), index("A blue iris"))).toEqual({
      ...span,
      to: 11,
      quote: "blue iris",
    });
    expect(replacedSpan(span, index("A iris"), index("Some rose"))).toBeNull();
  });
  it("does not expand a multi-block anchor through unrelated newly inserted content", () => {
    const content = doc(
      p("p1", "A iris"),
      p("new", "New block"),
      p("p2", "in June"),
    ).toJSON();
    expect(
      discussionSelection("page", content, discussionIndex(content), root, [
        span,
        { blockId: "p2", from: 0, to: 7, quote: "in June" },
      ]),
    ).toBeNull();
  });
});

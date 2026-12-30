import { describe, it, expect } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { linkSelection, safeLink } from "./link-actions";
import { parsePaint, repeatPaint } from "./repeat-paint";

const schema = new Schema({
  nodes: {
    doc: { content: "paragraph+" },
    paragraph: { content: "inline*", attrs: { blockColor: { default: null } } },
    text: { group: "inline" },
    mention: { group: "inline", atom: true, inline: true },
  },
  marks: {
    bold: {},
    italic: {},
    code: { excludes: "_" },
    link: { attrs: { href: {}, target: { default: null } } },
    textStyle: { attrs: { color: { default: null }, font: { default: null } } },
    highlight: { attrs: { color: { default: null } } },
  },
});
const doc = schema.node("doc", null, [
  schema.node("paragraph", null, [
    schema.text("Blue", [schema.mark("bold")]),
    schema.node("mention"),
    schema.text(" word", [schema.mark("italic")]),
  ]),
  schema.node("paragraph", null, [
    schema.text("Hello", [schema.mark("textStyle", { font: "serif" })]),
    schema.text(" Code", [schema.mark("code")]),
  ]),
]);
const state = (from: number, to = from) =>
  EditorState.create({ doc, selection: TextSelection.create(doc, from, to) });
const url = "https://example.org/docs";
describe("selection links", () => {
  it("covers only plain text, preserving different marks, atoms and block boundaries", () => {
    const tr = linkSelection(state(1, 23), url, true)!;
    tr.doc.check();
    expect(tr.doc.childCount).toBe(2);
    expect(
      tr.doc
        .child(0)
        .child(0)
        .marks.map((m) => m.type.name),
    ).toEqual(["bold", "link"]);
    expect(tr.doc.child(0).child(1).marks).toEqual([]);
    expect(
      tr.doc
        .child(0)
        .child(2)
        .marks.map((m) => m.type.name),
    ).toEqual(["italic", "link"]);
    expect(
      tr.doc
        .child(1)
        .child(1)
        .marks.map((m) => m.type.name),
    ).toEqual(["code"]);
    expect(tr.doc.textContent).toBe(doc.textContent);
    expect(tr.selection.empty).toBe(true);
    expect((tr.storedMarks??tr.selection.$from.marks()).some((m) => m.type.name === "link")).toBe(false);
  });
  it("permits changing a caption without deleting an adjacent mention", () => {
    expect(linkSelection(state(1, 11), url, false, "Different")).toBeNull();
    const tr = linkSelection(state(1, 5), "/w/home/check", false, "Local")!;
    expect(tr.doc.firstChild?.firstChild?.text).toBe("Local");
    expect(
      tr.doc.firstChild?.firstChild?.marks.map((m) => m.type.name),
    ).toEqual(["bold", "link"]);
    expect(tr.selection.from).toBe(6);
  });
  it("allows only usable targets", () => {
    for (const value of [
      "/w/alpha/notes",
      "#target",
      "mailto:a@example.org",
      "tel:+12123",
      url,
    ])
      expect(safeLink(value)).toBe(value);
    for (const value of [
      "https://",
      "javascript:qa",
      "data:text/html,here",
      "//external.invalid",
      "http://test:pass@qa.invalid",
      "mailto://example.org/person@site.test",
      "tel:call-me",
      "https:///malformed.example",
      "x\nlink",
    ])
      expect(safeLink(value)).toBeNull();
  });
});
describe("last color", () => {
  it("accepts theme hues and existing token values only", () => {
    expect(parsePaint("text", "var(--tag-blue-fg)")).toEqual({
      kind: "text",
      hue: "blue",
    });
    expect(parsePaint("background", "blue")?.hue).toBe("blue");
    expect(parsePaint("text", "url(https://example.org)")).toBeNull();
    expect(parsePaint("other", "red")).toBeNull();
  });
  it("repeats mark or block color at the intended scope and preserves other attributes", () => {
    const tr = repeatPaint(state(13, 18), { kind: "text", hue: "purple" })!;
    const ink = tr.doc.child(1).firstChild?.marks[0];
    expect(ink?.attrs).toEqual({
      font: "serif",
      color: "var(--tag-purple-fg)",
    });
    expect(tr.doc.child(0).eq(doc.child(0))).toBe(true);
    const bg = repeatPaint(state(2), { kind: "background", hue: "blue" })!;
    expect(bg.doc.child(0).attrs.blockColor).toBe("blue");
    expect(bg.doc.child(1).attrs.blockColor).toBeNull();
    const shade = repeatPaint(state(2), { kind: "highlight", hue: "red" })!;
    expect(
      shade.doc
        .child(0)
        .child(2)
        .marks.some((m) => m.attrs.color === "var(--tag-red-bg)"),
    ).toBe(true);
    expect(shade.selection.from).toBe(2);
  });
});

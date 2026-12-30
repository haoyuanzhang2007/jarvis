import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { Fragment, Slice } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { editorLinkOptions, plainTextLinks, preserveClipboardMarks, textLinkKey } from "./text-links";

const schema = getSchema([StarterKit]);
const url = "https://example.org/path";
const p = (text: string) => schema.node("paragraph", null, schema.text(text));
const init = (...children: ReturnType<typeof p>[]) => EditorState.create({
  doc: schema.node("doc", null, children), plugins: [history(), plainTextLinks()],
});
const links = (state: EditorState) => textLinkKey.getState(state)!.find().map(item =>
  [state.doc.textBetween(item.from, item.to), item.spec.href]);

describe("unmarked web addresses", () => {
  it("accepts the browser's canonical origin without discarding a different or styled link", () => {
    const visible = "https://example.org";
    const from = (href: string, bold = false) => new Slice(Fragment.from(
      schema.text(visible, [schema.mark("link", {href}), ...(bold ? [schema.mark("bold")] : [])]),
    ), 0, 0);
    expect(preserveClipboardMarks(from(visible + "/"), visible)).toBe(false);
    expect(preserveClipboardMarks(from(visible + "/", true), visible)).toBe(true);
    expect(preserveClipboardMarks(from(url + "/"), url)).toBe(true);
    for (const href of ["http://example.org/", "https://www.example.org/", visible + "?q=1",
      visible + "#section", visible + ":8080", "https://["]) {
      expect(preserveClipboardMarks(from(href), visible)).toBe(true);
    }
  });

  it("uses rich clipboard content if its address or formatting differs from the visible URL", () => {
    const link = schema.mark("link", { href: url });
    const rich = new Slice(Fragment.from(schema.node("paragraph", null, [
      schema.text("www.example.org", [link, schema.mark("bold")]),
    ])), 1, 1);
    const simple = new Slice(Fragment.from(schema.text(url, [link])), 0, 0);
    expect(preserveClipboardMarks(rich, url)).toBe(true);
    expect(preserveClipboardMarks(simple, url + "?different")).toBe(true);
    expect(preserveClipboardMarks(simple, null)).toBe(true);
    expect(preserveClipboardMarks(simple, url)).toBe(false);
    expect(preserveClipboardMarks(Slice.empty, url)).toBe(false);
  });

  it("does not rewrite the note or change history and handles marks and inline atoms", () => {
    const node = schema.node("paragraph", null, [
      schema.text("详见" + url), schema.text("(2)", [schema.mark("bold")]), schema.node("hardBreak"),
      schema.text("www.example.org，后续内容"),
    ]);
    const state = init(node);
    expect(links(state)).toEqual([[url + "(2)", url + "(2)"], ["www.example.org", "https://www.example.org"]]);
    expect(state.doc.firstChild).toBe(node);
    expect(undo(state)).toBe(false);
    const next = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2)));
    expect(textLinkKey.getState(next)).toBe(textLinkKey.getState(state));
  });

  it("updates changed text and mapped positions, including deletions and undo", () => {
    const original = init(p(url), p(url + "/b"));
    const changed = original.apply(original.tr.insertText("/a", 1 + url.length));
    expect(links(changed)).toEqual([[url + "/a", url + "/a"], [url + "/b", url + "/b"]]);
    const removed = changed.apply(changed.tr.delete(1, 9));
    expect(links(removed)).toEqual([[url + "/b", url + "/b"]]);
    expect(undo(removed, tr => {
      const restored = removed.apply(tr);
      expect(links(restored)).toEqual(links(init(...restored.doc.content.content)));
    })).toBe(true);
  });

  it("avoids code spans, code blocks and explicit author-supplied destinations", () => {
    const code = schema.node("codeBlock", null, schema.text(url));
    const inline = schema.node("paragraph", null, schema.text(url, [schema.mark("code")]));
    const state = init(p(url), code, inline);
    expect(links(state)).toHaveLength(1);
    const mark = schema.mark("link", { href: "https://other.example.org" });
    expect(links(state.apply(state.tr.addMark(1, url.length + 1, mark)))).toEqual([]);
  });

  it("matches a fresh scan after splitting and rejoining an address and removing an entire paragraph", () => {
    const initial = init(p(url), p("other " + url), p(url + "/end"));
    const split = initial.apply(initial.tr.split(12));
    const joined = split.apply(split.tr.join(13));
    const removed = joined.apply(joined.tr.delete(0, joined.doc.child(0).nodeSize));
    const marked = removed.apply(removed.tr.addMark(8, 13, schema.mark("bold")));
    for (const state of [split, joined, removed, marked]) {
      expect(links(state)).toEqual(links(init(...state.doc.content.content)));
    }
  });

  it("keeps normal automatic linking without storing an address that contains the following sentence", () => {
    expect(editorLinkOptions.shouldAutoLink(url)).toBe(true);
    expect(editorLinkOptions.shouldAutoLink(url + "，见后文")).toBe(false);
    expect(editorLinkOptions.shouldAutoLink("test@example.org")).toBe(true);
    expect(editorLinkOptions.shouldAutoLink("127.0.0.1")).toBe(false);
  });
});

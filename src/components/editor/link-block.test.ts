import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo, redo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { describe, it, expect } from "vitest";
import { BlockIds } from "./extensions/block-ids";
import { Bookmark, Embed } from "./extensions/bookmark";
import { bookmarkForLine, cardAddress, changeLinkStyle } from "./link-block";
import { continueAfterBlock } from "./line-edit";
const schema = getSchema([StarterKit, BlockIds, Bookmark, Embed]);
const origin = "https://local.example";
const href = "https://example.org/help/build-a-page";
const block = schema.node("embed", { id: "embed-id" });
const p = schema.node("paragraph", { id: "below" }, schema.text("After"));
const state = (nested = false) =>
  EditorState.create({
    doc: schema.node("doc", null, [
      nested ? schema.node("blockquote", null, [block]) : block,
      p,
    ]),
    plugins: [history()],
  });
describe("Link block behavior", () => {
  it("converts a standalone URL after the paste menu has closed and restores the exact original on undo", () => {
    const line = schema.node("paragraph", { id: "original" }, schema.text(href));
    const doc = schema.node("doc", null, [line, p]);
    let s = EditorState.create({ doc, plugins: [history()] });
    s = s.apply(bookmarkForLine(s, 0)!);
    expect(s.doc.firstChild?.attrs).toMatchObject({ id: "original", url: href, title: "example.org" });
    expect(s.doc.lastChild).toBe(p);
    expect(s.selection.$from.parent.content.size).toBe(0);
    undo(s, tr => { s = s.apply(tr); });
    expect(s.doc.eq(doc)).toBe(true);
  });
  it("uses the real destination and leaves mixed text, unsafe targets and code untouched", () => {
    const label = schema.text("Read this", [schema.mark("link", { href })]);
    const run = (...children: typeof label[]) => bookmarkForLine(EditorState.create({
      doc: schema.node("doc", null, schema.node("paragraph", null, children)),
    }), 0);
    expect(run(label)?.doc.firstChild?.attrs).toMatchObject({ url: href, title: "Read this" });
    expect(run(label, schema.text(" after"))).toBeNull();
    expect(run(schema.text(href, [schema.mark("code")]))).toBeNull();
    expect(run(schema.text(href, [schema.mark("link", { href: "javascript:bad" })]))).toBeNull();
    expect(run(schema.text("See " + href))).toBeNull();
  });
  it("gives a slash bookmark a new writing line without consuming existing text", () => {
    const s = state();
    const card = schema.node("bookmark", { url: href, id: "embed-id" });
    const tr = continueAfterBlock(s.tr.replaceWith(0, 1, card), 0);
    expect(tr.selection.empty).toBe(true);
    expect(tr.storedMarks).toEqual([]);
    tr.insertText("继续");
    tr.doc.check();
    expect(tr.doc.toString()).toBe('doc(bookmark, paragraph("继续"), paragraph("After"))');
    expect(tr.doc.firstChild?.attrs.id).toBe("embed-id");
    expect(tr.doc.lastChild).toBe(p);
  });
  it("keeps the next line inside the same parent and reuses a trailing empty paragraph", () => {
    const s = state(true);
    const nested = changeLinkStyle(s, 1, href, origin, "bookmark")!;
    expect(nested.doc.toString()).toBe('doc(blockquote(bookmark, paragraph), paragraph("After"))');
    expect(nested.selection.$from.node(-1).type.name).toBe("blockquote");
    const empty = schema.node("paragraph", { id: "tail" });
    const doc = schema.node("doc", null, [block, empty, p]);
    const tr = changeLinkStyle(EditorState.create({ doc }), 0, href, origin, "bookmark")!;
    expect(tr.doc.childCount).toBe(3);
    expect(tr.selection.$from.parent).toBe(empty);
  });
  it("replaces an unsupported provider with a stable bookmark and preserves the neighboring block", () => {
    let s = state();
    const original = s.doc;
    const tr = changeLinkStyle(s, 0, href, origin, "embed")!;
    s = s.apply(tr);
    expect(s.doc.firstChild?.toJSON()).toMatchObject({
      type: "bookmark",
      attrs: {
        id: "embed-id",
        title: "example.org",
        url: href,
        host: "example.org",
      },
    });
    expect(s.doc.lastChild?.eq(p)).toBe(true);
    expect(s.selection.from).toBe(2);
    expect(
      undo(s, (t) => {
        s = s.apply(t);
      }),
    ).toBe(true);
    expect(s.doc.eq(original)).toBe(true);
    expect(
      redo(s, (t) => {
        s = s.apply(t);
      }),
    ).toBe(true);
    expect(s.doc.firstChild?.type.name).toBe("bookmark");
  });
  it("reuses the trailing cursor paragraph after dismissing a blank form",()=>{
    const tail=schema.node("paragraph",{id:"cursor"});
    const doc=schema.node("doc",null,[block,tail]);
    const next=changeLinkStyle(EditorState.create({doc}),0,"",origin,"empty")!;
    expect(next.doc.childCount).toBe(1);
    expect(next.doc.firstChild?.eq(tail)).toBe(true);
    expect(next.selection.from).toBe(1);
  });
  it("keeps explicit titles and the readable mention when using the site as a bookmark placeholder", () => {
    const card = changeLinkStyle(state(), 0, href, origin, "bookmark", "My guide")!;
    expect(card.doc.firstChild?.attrs.title).toBe("My guide");
    const mention = changeLinkStyle(state(), 0, href, origin, "mention")!;
    expect(mention.doc.firstChild?.textContent).toBe("Build a page");
    const local = changeLinkStyle(state(), 0, "/w/personal/home", origin, "bookmark")!;
    expect(local.doc.firstChild?.attrs.title).toBe("Jarvis");
  });
  it("uses only registry URLs for embedded content", () => {
    const s = state(true);
    const tr = changeLinkStyle(s, 1, "https://youtu.be/xyz", origin, "embed")!;
    expect(tr.doc.firstChild?.firstChild?.attrs.provider).toBe("youtube");
    expect(tr.doc.firstChild?.firstChild?.attrs.id).toBe("embed-id");
    expect(tr.doc.lastChild?.eq(p)).toBe(true);
    expect(cardAddress("example.org/notes", origin)?.url).toBe(
      "https://example.org/notes",
    );
    expect(cardAddress("/w/personal/hello", origin)?.embed).toBeNull();
  });
  it("converts to a link or a mention and clears stored marks", () => {
    for (const style of ["link", "mention"] as const) {
      const tr = changeLinkStyle(state(), 0, href, origin, style, "Details")!;
      const line = tr.doc.firstChild!;
      expect(line.attrs.id).toBe("embed-id");
      expect(line.textContent).toBe(style === "mention" ? "Details" : href);
      expect(line.firstChild?.marks[0].attrs.href).toBe(href);
      expect(tr.storedMarks).toEqual([]);
    }
  });
  it("keeps invalid user input out of the document and never overwrites the next paragraph", () => {
    for (const invalid of [
      "",
      "//example.org",
      "tel:0",
      "not a link",
      "https://u:p@example.org",
      "file:///tmp/test",
    ]) {
      expect(changeLinkStyle(state(), 0, invalid, origin, "embed")).toBeNull();
    }
    expect(changeLinkStyle(state(), 1, href, origin, "bookmark")).toBeNull();
    const empty = changeLinkStyle(state(), 0, "", origin, "empty")!;
    expect(empty.doc.firstChild?.type.name).toBe("paragraph");
    expect(empty.doc.firstChild?.attrs.id).toBe("embed-id");
    expect(empty.selection.from).toBe(1);
  });
});

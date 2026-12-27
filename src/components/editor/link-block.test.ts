import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo, redo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { describe, it, expect } from "vitest";
import { BlockIds } from "./extensions/block-ids";
import { Bookmark, Embed } from "./extensions/bookmark";
import { cardAddress, changeLinkStyle } from "./link-block";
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
  it("replaces an unsupported provider with a stable bookmark and preserves the neighboring block", () => {
    let s = state();
    const original = s.doc;
    const tr = changeLinkStyle(s, 0, href, origin, "embed")!;
    s = s.apply(tr);
    expect(s.doc.firstChild?.toJSON()).toMatchObject({
      type: "bookmark",
      attrs: {
        id: "embed-id",
        title: "Build a page",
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

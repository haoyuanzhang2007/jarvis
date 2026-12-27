import { describe, expect, it } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import {
  acceptsMedia,
  mediaFromLink,
  findMediaSlot,
  mediaBookmark,
} from "./media-insert";
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { content: "text*", group: "block" },
    text: { group: "inline" },
    mediaSlot: { group: "block", atom: true, attrs: { kind: {}, id: {} } },
  },
});
const p = (text: string) => schema.node("paragraph", null, schema.text(text));
const slot = { id: "original", kind: "Image" } as const;
function page() {
  return EditorState.create({
    doc: schema.node("doc", null, [
      p("One"),
      p("Two"),
      schema.node("mediaSlot", slot),
    ]),
  });
}
describe("page attachment destinations", () => {
  it("tracks edits above a pasted picture and rejects a missing destination", () => {
    const state = page();
    const point = mediaBookmark(
      state.doc,
      TextSelection.create(state.doc, 7).getBookmark(),
    );
    const before = state.tr.insertText("xxx", 2);
    point.map(before);
    expect(point.resolve(before.doc)).toEqual({ from: 10, to: 10 });
    const remove = state.apply(before).tr.delete(8, 13);
    point.map(remove);
    expect(point.resolve(remove.doc)).toBeNull();
  });
  it("does not silently replace a text selection edited during upload", () => {
    const state = page();
    const selection = mediaBookmark(
      state.doc,
      TextSelection.create(state.doc, 6, 9).getBookmark(),
    );
    const inside = state.tr.insertText("Extra", 7);
    selection.map(inside);
    expect(selection.resolve(inside.doc)).toBeNull();
  });
  it("follows the placeholder ID, never the current caret or another empty slot", () => {
    const state = page();
    expect(findMediaSlot(state.doc, slot)).toEqual({ from: 10, to: 11 });
    const move = state.tr.insert(
      0,
      schema.node("mediaSlot", { ...slot, id: "else" }),
    );
    expect(findMediaSlot(move.doc, slot)).toEqual({ from: 11, to: 12 });
    move.delete(11, 12);
    expect(findMediaSlot(move.doc, slot)).toBeNull();
  });
  it.each([
    "//example.com/a.png",
    "file:///a.png",
    "javascript:alert(1)",
    "http://x.test/x",
    "https://a:b@foo.test/files",
    "https://127.0.0.1/x",
    "https://[::1]",
    "https://100.0.0.0@localhost:8080/",
    "/api/files/other/one.png",
    "/api/files/ws/%2e%2e",
    "/api/files/ws/name.jpg#x",
    "/api/files/ws/../outside",
  ])("rejects %s", (raw) =>
    expect(mediaFromLink("Image", raw, "ws")).toBeNull(),
  );
  it("accepts workspaced files and retains explicit media type", () => {
    expect(
      mediaFromLink("Image", "https://example.org/photo%20one.png", "ws")
        ?.attrs,
    ).toMatchObject({ alt: "photo one.png", mediaType: "image" });
    expect(mediaFromLink("PDF", "/api/files/ws/one.pdf", "ws")?.type).toBe(
      "pdfPreview",
    );
    expect(
      mediaFromLink("PDF", "https://example.org/report.pdf", "ws")?.attrs
        ?.mediaType,
    ).toBe("file");
    expect(
      mediaFromLink("File", "https://example.org/poster.png", "ws")?.attrs
        ?.mediaType,
    ).toBe("file");
  });
  it("uses the provider registry for a player and never turns unknown hosts into frames", () => {
    expect(
      mediaFromLink(
        "Video",
        "https://www.youtube.com/watch?v=abcdefghijk",
        "ws",
      ),
    ).toMatchObject({ type: "embed", attrs: { provider: "youtube" } });
    expect(
      mediaFromLink("Video", "https://example.org/clip.mp4", "ws"),
    ).toMatchObject({ type: "image", attrs: { mediaType: "video" } });
  });
  it("enforces target kind on drop and paste", () => {
    expect(
      acceptsMedia("Audio", { name: "note.wav", type: "audio/x-wav" }),
    ).toBe(true);
    expect(
      acceptsMedia("Audio", { name: "image.png", type: "image/png" }),
    ).toBe(false);
    expect(acceptsMedia("PDF", { name: "file.pdf", type: "" })).toBe(true);
  });
});

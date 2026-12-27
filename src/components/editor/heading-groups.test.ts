import { getSchema, type CommandProps } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { describe, it, expect } from "vitest";
import { BlockIds } from "./extensions/block-ids";
import { BlockColors } from "./extensions/block-colors";
import {
  ToggleHeading,
  toggleHeadingDecorations,
} from "./extensions/custom-blocks";
import { outlineOf, keepCaretVisible } from "./heading-groups";
import { formatHeading } from "./block-format";

const schema = getSchema([StarterKit, BlockIds, BlockColors, ToggleHeading]);
const p = (id: string) =>
  schema.node(
    "paragraph",
    { id, blockColor: "gray" },
    schema.text(id, [schema.mark("bold")]),
  );
const h = (id: string, level: number) =>
  schema.node("heading", { id, level, toggleHeading: true }, schema.text(id));
const doc = schema.node("doc", {}, [
  h("parent", 1),
  p("lead"),
  h("child", 2),
  p("inside"),
  h("peer", 1),
  p("outside"),
]);
describe("desktop toggle heading sections", () => {
  it("distinguishes nested headings, stops before the peer and keeps its content visible", () => {
    const [parent, child, peer] = outlineOf(doc);
    expect(parent.end).toBe(peer.pos);
    expect(child.end).toBe(peer.pos);
    const collapsed = toggleHeadingDecorations(doc, new Set(["parent"]), "en");
    expect(
      collapsed
        .find()
        .filter((d) => d.from < d.to)
        .map((d) => [d.from, d.to]),
    ).toEqual([
      [parent.titleEnd, child.pos],
      [child.pos, child.titleEnd],
      [child.titleEnd, peer.pos],
      [peer.titleEnd, peer.end],
    ]);
    const open = toggleHeadingDecorations(doc, new Set(), "en");
    expect(
      open.find().some((d) => d.spec.key === "toggle-heading-child-expanded"),
    ).toBe(true);
  });
  it("keeps an empty toggle accessible, and folds within a nested container only", () => {
    const section = schema.node("blockquote", { id: "call" }, [
      h("note", 2),
      p("inside"),
    ]);
    const root = schema.node("doc", {}, [section, p("outside"), h("empty", 1)]);
    const [inner, empty] = outlineOf(root);
    expect(inner.id).toBe("call/note");
    expect(inner.end).toBe(section.nodeSize - 1);
    expect(empty.titleEnd).toBe(empty.end);
    const view = toggleHeadingDecorations(root, new Set(["call/note"]), "en");
    expect(
      view.find().some((d) => d.spec.key === "toggle-heading-empty-expanded"),
    ).toBe(true);
    expect(
      view
        .find()
        .filter((d) => d.from < d.to)
        .map((d) => [d.from, d.to]),
    ).toEqual([[inner.titleEnd, inner.end]]);
  });
  it("collapses a cursor inside the region but leaves the next heading alone", () => {
    const [parent, child, peer] = outlineOf(doc);
    const tr = EditorState.create({ doc }).tr;
    tr.setSelection(TextSelection.create(doc, child.titleEnd + 1));
    expect(keepCaretVisible(tr, [parent, child]).selection.from).toBe(
      parent.titleEnd - 1,
    );
    tr.setSelection(TextSelection.create(doc, peer.pos + 1));
    expect(keepCaretVisible(tr, [parent]).selection.from).toBe(peer.pos + 1);
    expect(tr.docChanged).toBe(false);
  });
  it("retains ids, color and rich inline text when turning a paragraph into a toggle and back into a plain heading", () => {
    const root = schema.node("doc", {}, [p("test"), p("aside")]);
    const tr = EditorState.create({ doc: root }).tr;
    const props = { tr } as CommandProps;
    expect(formatHeading(2, true)(props)).toBe(true);
    const title = tr.doc.firstChild!;
    expect(title.type.name).toBe("heading");
    expect(title.attrs).toMatchObject({
      id: "test",
      blockColor: "gray",
      level: 2,
      toggleHeading: true,
    });
    expect(title.content.eq(root.firstChild!.content)).toBe(true);
    expect(tr.doc.lastChild).toBe(root.lastChild);
    expect(formatHeading(2, false)(props)).toBe(true);
    expect(tr.doc.firstChild!.attrs.toggleHeading).toBeNull();
    expect(tr.doc.firstChild!.attrs.id).toBe("test");
  });
});

import { history, undo } from "@tiptap/pm/history";
import { Schema } from "@tiptap/pm/model";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import type { PageTreeNode } from "@/server/queries";
import { childPageRow, pageRowId, pageRowToText } from "./page-row";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*", attrs: { id: { default: null } } },
    heading: { group: "block", content: "inline*" },
    text: { group: "inline" },
    hardBreak: { inline: true, group: "inline" },
    mention: {
      inline: true,
      group: "inline",
      atom: true,
      attrs: { type: {}, id: {}, label: { default: "Old title" } },
    },
  },
  marks: { link: { attrs: { href: {}, target: { default: null } } } },
});
const page: PageTreeNode = {
  id: "course", parentId: "school", teamspaceId: null, type: "PAGE",
  icon: null, position: 0, title: "Algorithms", isFavorite: false,
};
const pages = new Map([[page.id, page]]);
const mention = schema.node("mention", { id: "course", type: "page" });
const row = schema.node("paragraph", { id: "row" }, [mention]);

describe("child pages stored in a document", () => {
  it("uses the scoped page tree for type and live title", () => {
    expect(pageRowId(row)).toBe("course");
    expect(childPageRow(row, pages, "school")).toBe(page);
    expect(childPageRow(row, pages, "other")).toBeNull();
    expect(childPageRow(row, new Map(), "school")).toBeNull();
    expect(childPageRow(row, new Map([[page.id, { ...page, type: "DATABASE" }]]), "school")).toBeNull();
  });

  it("recognizes a single child with the picker space or pasted horizontal padding", () => {
    for (const content of [
      [mention, schema.text(" ")],
      [schema.text("\u3000"), mention, schema.text("\t\u00a0")],
    ]) {
      const padded = schema.node("paragraph", null, content);
      expect(pageRowId(padded)).toBe(page.id);
      expect(childPageRow(padded, pages, "school")).toBe(page);
      expect(childPageRow(padded, pages, "other")).toBeNull();
    }
  });

  it("leaves sentences, mixed links, headings and non-page references alone", () => {
    for (const node of [
      null, schema.node("paragraph"), schema.node("heading", null, [mention]),
      schema.node("paragraph", null, [schema.text("See "), mention]),
      schema.node("paragraph", null, [mention, schema.text(" details")]),
      schema.node("paragraph", null, [mention, schema.text("\n")]),
      schema.node("paragraph", null, [mention, schema.node("hardBreak")]),
      schema.node("paragraph", null, [mention, schema.text(" "), mention]),
      schema.node("paragraph", null, [schema.text(" ")]),
      schema.node("paragraph", null, [mention, mention]),
      schema.node("paragraph", null, [schema.node("mention", { id: "course", type: "block" })]),
    ]) expect(pageRowId(node)).toBeNull();
  });

  it("keeps padding and formatting when converting a padded row using its saved label", () => {
    const padding = schema.text("\u3000", [schema.mark("link", { href: "/original" })]);
    const padded = schema.node("paragraph", { id: "padded" }, [padding, mention, schema.text(" ")]);
    const doc = schema.node("doc", null, [row, padded]);
    let state = EditorState.create({ doc, plugins: [history()] });
    state = state.apply(pageRowToText(state, row.nodeSize, { ...page, title: "" }, "personal")!);
    const converted = state.doc.lastChild!;
    expect(converted.attrs.id).toBe("padded");
    expect(converted.textContent).toBe("\u3000Old title ");
    expect(converted.firstChild?.eq(padding)).toBe(true);
    expect(converted.child(1).marks[0].attrs.href).toBe("/w/personal/course");
    expect(converted.lastChild?.marks).toHaveLength(0);
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.eq(doc)).toBe(true);
  });

  it("converts just the reference to a linked title and undoes in one step", () => {
    const doc = schema.node("doc", null, [row, schema.node("paragraph")]);
    let state = EditorState.create({ doc, plugins: [history()] });
    expect(pageRowToText(state, 0, { ...page, id: "other" })).toBeNull();
    expect(pageRowToText(state, row.nodeSize, page)).toBeNull();
    state = state.apply(pageRowToText(state, 0, page, "personal")!);
    const result = state.doc.firstChild!;
    expect(result.attrs.id).toBe("row");
    expect(result.textContent).toBe("Algorithms");
    expect(result.firstChild?.marks[0].attrs.href).toBe("/w/personal/course");
    expect(pageRowId(result)).toBeNull();
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.eq(doc)).toBe(true);
  });
});

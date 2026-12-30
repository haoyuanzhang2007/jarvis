import { Schema, type Node as PMNode } from "@tiptap/pm/model";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DocumentLead } from "./document-lead";
import { documentFeatures, sameTopLevelIds } from "./document-features";
import { PageEditor } from "./page-editor";
import { pullQuoteDecorations } from "./extensions/custom-blocks";

vi.mock("@/server/actions/pages", () => ({ getPageContentAction: vi.fn(), updatePageAction: vi.fn() }));
vi.mock("./collaboration-session", () => ({ collaborationUrl: () => "" }));

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    text: { group: "inline" },
    paragraph: { group: "block", content: "inline*", attrs: { id: { default: null } } },
    heading: { group: "block", content: "inline*" },
    inlineMath: { group: "inline", inline: true },
    blockMath: { group: "block" },
    mention: { group: "inline", inline: true, attrs: { type: {}, id: {} } },
    codeBlock: { group: "block", content: "text*" },
    blockquote: { group: "block", content: "block+", attrs: { size: {} } },
    tabSet: { group: "block", content: "block+" },
    indentGroup: { group: "block", content: "block+" },
    syncedBlock: { group: "block" },
  },
});
const p = (text: string) => schema.node("paragraph", null, schema.text(text));
const nested = schema.node("indentGroup", null, [
  schema.node("tabSet", null, [
    schema.node("heading", null, schema.node("inlineMath")),
    schema.node("paragraph", null, [
      schema.text(" "), schema.node("mention", { type: "page", id: "a" }), schema.text(" "),
    ]),
    schema.node("blockMath"),
    schema.node("codeBlock", null, schema.text("const n = 1;")),
    schema.node("syncedBlock"),
    schema.node("blockquote", { size: "large" }, p("Not a top-level quote")),
  ]),
]);

function offsets(doc: PMNode, type: string) {
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === type) positions.push(pos);
  });
  return positions;
}

describe("editor document feature index", () => {
  it("projects nested structures and only eligible top-level quotes in native order", () => {
    const quote = schema.node("blockquote", { size: "large" }, p("A quotation"));
    const doc = schema.node("doc", null, [p("intro"), nested, quote, p("— Author"), nested]);
    const index = documentFeatures(doc);
    const pos = (entry: { pos: number }) => entry.pos;
    expect(index.singleIndents).toEqual(offsets(doc, "indentGroup"));
    expect(index.tabs.map(pos)).toEqual(offsets(doc, "tabSet"));
    expect(index.mirrors.map(pos)).toEqual(offsets(doc, "syncedBlock"));
    expect(index.headings.map(pos)).toEqual(offsets(doc, "heading"));
    expect(index.pageRows.map(pos)).toEqual(offsets(doc, "mention").map(n => n - 2));
    expect(index.code.map(pos)).toEqual(offsets(doc, "codeBlock"));
    expect(index.equations.map(pos)).toEqual(
      [...offsets(doc, "blockMath"), ...offsets(doc, "inlineMath")].sort((a, b) => a - b),
    );
    const start = doc.child(0).nodeSize + nested.nodeSize;
    expect(index.quotes).toEqual([{ node: quote, pos: start, index: 2 }]);
    expect(pullQuoteDecorations(doc).find().map(d => d.from)).toEqual([start, start + quote.nodeSize]);
  });

  it("shares a single scan on selection, repositions on edits and keeps old snapshots valid", () => {
    const doc = schema.node("doc", null, [...Array<PMNode>(850).fill(p("hello")), nested]);
    const state = EditorState.create({ doc });
    const before = documentFeatures(doc);
    const selection = state.apply(state.tr.setSelection(TextSelection.create(doc, 3)));
    expect(documentFeatures(selection.doc)).toBe(before);
    const edited = selection.apply(selection.tr.insertText("123"));
    const after = documentFeatures(edited.doc);
    expect(after).not.toBe(before);
    expect(after.equations[0].node).toBe(before.equations[0].node);
    expect(after.equations[0].pos).toBe(before.equations[0].pos + 3);
    expect(documentFeatures(doc)).toBe(before);
  });

  it("distinguishes edits from inserts, replacements and reorders", () => {
    const row = (id: string) => schema.node("paragraph", { id }, schema.text(id));
    const rows = [row("a"), row("b")];
    const doc = schema.node("doc", null, rows);
    const state = EditorState.create({ doc });
    expect(sameTopLevelIds(doc, state.tr.insertText("x", 2).doc)).toBe(true);
    expect(sameTopLevelIds(doc, state.tr.insert(0, row("new")).doc)).toBe(false);
    expect(sameTopLevelIds(doc, state.tr.setNodeAttribute(0, "id", "x").doc)).toBe(false);
    expect(sameTopLevelIds(doc, schema.node("doc", null, [...rows].reverse()))).toBe(false);
  });

  it("server-renders the same desktop lead and comment marks without an editor session", () => {
    const content = { type: "doc", content: [
      { ...p("hello").toJSON(), attrs: { id: "first" } },
      nested.toJSON(),
    ] };
    const anchors = [{ blockId: "first", commentId: "note", from: 0, to: 2, quote: "he" }];
    const html = renderToStaticMarkup(createElement(PageEditor, {
      desktopReadAt: 1, pageId: "test", workspaceId: "ws", workspaceSlug: "slug",
      initialContent: content, commentAnchors: anchors,
    }));
    expect(html).toEqual(renderToStaticMarkup(createElement(DocumentLead, { content, anchors })));
    expect(html).toContain("latent-comment-highlight");
  });
});

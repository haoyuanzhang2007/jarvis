import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DocumentLead } from "./document-lead";

function render(...content: unknown[]) {
  return renderToStaticMarkup(<DocumentLead content={{ type: "doc", content }} />);
}
const paragraph = (text: string) => ({type: "paragraph", content: [{type:"text", text}]});

describe("the short document preview shown before the editor mounts", () => {
  it("preserves simple marks and whitespace without creating an editable surface", () => {
    const output = render(
      { type: "paragraph", content: [
        { type: "text", text: "<html>", marks: [{type:"bold"}] },
        { type: "hardBreak" },
        { type: "text", text: "两个  空格" },
      ] },
      { type: "paragraph" },
      { type: "heading", attrs: {level: 3}, content: [{type:"text", text:"Notes"}] },
      paragraph("folded"),
    );
    expect(output).toContain("<strong>&lt;html&gt;</strong><br/>两个  空格");
    expect(output).toContain("<p><br/></p><h3>Notes</h3>");
    expect(output).toContain("inert");
    expect(output).not.toMatch(/<html>|ProseMirror|contenteditable|folded/);
  });

  it("shows verified quotes across marks, with no active comment controls", () => {
    const doc = { type: "doc", content: [
      { type: "paragraph", attrs: { id: "a" }, content: [
        { type: "text", text: "读这一" },
        { type: "text", text: "段文字", marks: [{ type: "bold" }] },
      ] },
    ] };
    const anchored = { blockId: "a", commentId: "secret-id", from: 0, to: 2, relocate: true };
    const html = renderToStaticMarkup(
      <DocumentLead content={doc} anchors={[
        { ...anchored, quote: "一段" },
        { ...anchored, quote: "没有" },
        { ...anchored, quote: "这一", from: 1, to: 3 },
      ]} />,
    );
    expect(html).toContain('读<span class="latent-comment-highlight">这一</span>');
    expect(html).toContain('<strong><span class="latent-comment-highlight">段</span>文字</strong>');
    expect(html).not.toMatch(/secret-id|data-comment-id|没有/);
  });

  it("does not guess at stale, repeated or duplicate block anchors", () => {
    const a = { ...paragraph("same same"), attrs: { id: "a" } };
    const anchor = { blockId: "a", commentId: "note", from: 1, to: 5, quote: "same", relocate: true };
    const html = (content: unknown[], from: number) => renderToStaticMarkup(
      <DocumentLead content={{ type: "doc", content }} anchors={[{ ...anchor, from, to: from + 4 }]} />,
    );
    expect(html([a], 1)).not.toContain("highlight");
    expect(html([a, a], 0)).not.toContain("highlight");
    expect(html([a], 5)).toContain('same <span class="latent-comment-highlight">same</span>');
  });

  it("stops before dynamic blocks, toggle headings and unsupported marks", () => {
    const start = paragraph("Ready");
    for (const item of [
      null, { type: "interactiveVisual" },
      { type: "heading", attrs: { toggleHeading: true } },
      { type: "heading", attrs: { level: "object" } },
      { type: "paragraph", content: [{type:"text", text:"Link", marks:[{type:"link"}]}] },
      { type: "paragraph", content: [null] },
    ]) {
      expect(render(start, item, paragraph("After"))).toEqual(render(start));
    }
  });

  it("bounds work and markup independently of total document length", () => {
    const text = paragraph("sample");
    expect(render(...Array(850).fill(text)).match(/sample/g)).toHaveLength(96);
    expect(render(text, paragraph("a".repeat(20_000)))).toEqual(render(text));
    const fragmented = { type:"paragraph", content: Array(513).fill({ type: "hardBreak" }) };
    expect(render(fragmented)).toEqual(render());
  });
});

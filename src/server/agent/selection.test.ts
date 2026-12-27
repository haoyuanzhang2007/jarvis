import { describe, expect, it } from "vitest";
import { docToMarkdown } from "@/lib/blocks";
import { contentHashOf } from "@/lib/page-snapshots";
import type { SelectionRange } from "@/lib/agent-selection";
import { fromMarkdown } from "./documents";
import { replaceSelection, resolveSelection } from "./selection";

const pageId = "target";
function select(content: unknown, range: SelectionRange) {
  return resolveSelection({ pageId, range, hash: contentHashOf(content) }, pageId, content);
}

const text = (a: number[], from: number, to: number, b = a): SelectionRange => ({
  kind: "text", from: { path: a, offset: from }, to: { path: b, offset: to },
});

describe("selection editing", () => {
  it("replaces only the second identical phrase, preserving the link, bold and following emoji", () => {
    const marks = [{ type: "bold" }, { type: "link", attrs: { href: "https://example.org" } }];
    const block = { type: "paragraph", attrs: { id: "abc" }, content: [
      { type: "text", text: "word " }, { type: "text", text: "word", marks },
      { type: "text", text: "🪻" },
    ] };
    const doc = { type: "doc", content: [block] };
    const { anchor, context } = select(doc, text([0], 5, 9));
    expect(context.markdown).toBe("[**word**](https://example.org)");
    const after = replaceSelection(doc, anchor, { text: "name" });
    expect(after.content[0]).toEqual({ ...block, content: [
      block.content[0], { type: "text", text: "name", marks }, block.content[2],
    ] });
    expect(doc.content[0].content[1].text).toBe("word");
    expect(() => select(doc, text([0], 5, 10))).toThrow("selection changed");
    expect(() => replaceSelection(after, anchor, { text: "name" })).toThrow("selection changed");
  });

  it("revises part of one item in a nested list without changing its neighbors", () => {
    const doc = fromMarkdown("- [ ] A\n- [x] B\n- [ ] C");
    const { anchor } = select(doc, text([0, 1, 0], 0, 1));
    const after = replaceSelection(doc, anchor, { text: "Done" });
    expect(docToMarkdown(after)).toContain("- [x] Done");
    expect(after.content[0].content?.[0]).toEqual(doc.content[0].content?.[0]);
    expect(after.content[0].content?.[2]).toEqual(doc.content[0].content?.[2]);
    const other = select(doc, text([0, 1, 0], 0, 1, [0, 2, 0]));
    expect(other.context).toMatchObject({ canReplace: false });
    expect(other.context.markdown).not.toContain(" A");
    expect(() => replaceSelection(doc, other.anchor, { text: "unsure" })).toThrow("nested");
  });

  it("retains both ends of a multi-paragraph selection, keeping block references stable", () => {
    const doc = fromMarkdown("Keep first\n\nmiddle\n\nlast ending\n\nunchanged");
    const { anchor, context } = select(doc, text([0], 5, 4, [2]));
    expect(context.markdown).toBe("first\n\nmiddle\n\nlast");
    const after = replaceSelection(doc, anchor, { markdown: "alpha\n\nbeta" });
    expect(docToMarkdown(after)).toBe("Keep alpha\n\nbeta ending\n\nunchanged");
    expect(after.content[0].attrs).toEqual(doc.content[0].attrs);
    expect(after.content[1].attrs).toEqual(doc.content[2].attrs);
    expect(after.content[2]).toEqual(doc.content[3]);
    expect(docToMarkdown(replaceSelection(doc, anchor, { text: "" }))).toBe("Keep  ending\n\nunchanged");
  });

  it("handles a block range without dropping the following paragraph", () => {
    const doc = fromMarkdown("Header\n\none\n\ntwo\n\nafter");
    const { anchor } = select(doc, { kind: "blocks", first: 1, last: 2 });
    const after = replaceSelection(doc, anchor, { markdown: "## Rewritten\n\n- [ ] task" });
    expect(docToMarkdown(after)).toBe("Header\n\n## Rewritten\n\n- [ ] task\n\nafter");
    expect(after.content[1].attrs?.id).toBe(doc.content[1].attrs?.id);
    expect(after.content[3]).toEqual(doc.content[3]);
    expect(new Set(after.content.map(n => n.attrs?.id)).size).toBe(4);
  });

  it("rejects stale, empty, backwards or out of bounds ranges and mismatched payloads", () => {
    const doc = fromMarkdown("test");
    for (const range of [text([0], 0, 0), text([0], 2, 1), text([0], 0, 8), text([1], 0, 2), text([0, 0], 0, 1)]) {
      expect(() => select(doc, range)).toThrow("selection changed");
    }
    const { anchor } = select(doc, text([0], 0, 2));
    expect(() => replaceSelection(doc, anchor, { text: "hi", markdown: "test" })).toThrow("exactly one");
    expect(() => replaceSelection(doc, anchor, { text: "hi\nthere" })).toThrow("Markdown");
    expect(() => replaceSelection(doc, anchor, {})).toThrow("exactly one");
  });
});

describe("nested visual selection",()=>{
  const doc={type:"doc",content:[
    {type:"tabSet",attrs:{id:"root"},content:[
      {type:"tabPanel",attrs:{label:"Original"},content:[{type:"paragraph",content:[{type:"text",text:"Keep this private context"}]}]},
      {type:"tabPanel",attrs:{label:"Result"},content:[
        {type:"paragraph",content:[{type:"text",text:"Leave these words intact"}]},
        {type:"interactiveVisual",attrs:{version:1,id:"nested",kind:"html",source:"",surface:"block",binding:{databaseId:"local",fields:[]}}},
      ]}
    ]},
    {type:"paragraph",attrs:{id:"after"}}
  ]};
  const range:SelectionRange={kind:"blocks",first:0,last:0,visualPath:[1,1]};
  it("updates only the selected visual and keeps the program's local data binding and root",()=>{
    const {anchor,context}=select(doc,range);
    expect(context.blockIds).toEqual(["root"]);
    expect(context.markdown).not.toContain("Keep this");
    expect(context.markdown).not.toContain("local");
    const next=replaceSelection(doc,anchor,{markdown:"```html-live\n<input type='range'>\n```"});
    expect(next.content[0].content?.[1].content?.[1]).toMatchObject({type:"interactiveVisual",attrs:{id:"nested",surface:"block",binding:{databaseId:"local"},source:"<input type='range'>"}});
    expect(next.content[0].content?.[0]).toEqual(doc.content[0].content?.[0]);
    expect(next.content[0].content?.[1].content?.[0]).toEqual(doc.content[0].content?.[1].content?.[0]);
    expect(next.content[1]).toEqual(doc.content[1]);
    expect(()=>replaceSelection(next,anchor,{text:"invalid"})).toThrow();
  });
  it("rejects stale paths, non-visual targets, mixed roots and replacements that break the panel",()=>{
    const {anchor}=select(doc,range);
    expect(()=>select(doc,{...range,visualPath:[1,0]})).toThrow();
    expect(()=>select(doc,{...range,visualPath:[1,3]})).toThrow();
    expect(()=>select(doc,{...range,last:1})).toThrow();
    expect(()=>replaceSelection(doc,anchor,{text:"ordinary text"})).toThrow();
    expect(()=>replaceSelection(doc,anchor,{markdown:"```html-live\n<b>Result</b>\n```\n\nAnother paragraph."})).toThrow();
  });
});

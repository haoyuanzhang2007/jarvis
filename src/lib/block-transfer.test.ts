import { describe, expect, it } from "vitest";
import { transferBlocks, transferChecksum, readBody, type DocumentBody } from "./block-transfer";

const doc = (...content: DocumentBody["content"]): DocumentBody => ({ type: "doc", content });
const p = (id: string, mention?: string) => ({
  type: "paragraph", attrs: { id },
  content: [
    { type: "text", marks: [{ type: "bold" }], text: id },
    ...(mention ? [{ type: "mention", attrs: { type: "block", id: mention } }] : []),
  ],
});
const request = { fromId: "from", toId: "to", sourceHash: "saved", path: [], first: 0, count: 1 };
const newId = () => "fresh";
const trailing = { type: "paragraph", attrs: { id: "tail" } };

describe("transferring saved block runs", () => {
  it("preserves marks and rewrites only the cross-page ends of block references", () => {
    const source = doc(p("a", "c"), p("b", "a"), p("c", "b"));
    const target = doc(p("a"));
    const next = transferBlocks(source, target, { ...request, count: 2 }, newId)!;
    expect(next.anchor).toBe("fresh");
    expect(next.to.content.map(node => node.attrs?.id)).toEqual(["a", "fresh", "b"]);
    expect(next.to.content[1].content?.[0]).toEqual(p("a").content[0]);
    expect(next.to.content[1].content?.[1].attrs).toMatchObject({ id: "c", pageId: "from" });
    expect(next.to.content[2].content?.[1].attrs).toMatchObject({ id: "fresh", pageId: null });
    expect(next.from.content[0].content?.[1].attrs).toMatchObject({ id: "b", pageId: "to" });
    expect(source.content).toEqual([p("a", "c"), p("b", "a"), p("c", "b")]);
    expect(target).toEqual(doc(p("a")));
  });

  it("repairs destination references when moving a block back to its original page", () => {
    const out = transferBlocks(doc(p("a"), p("b", "a")), doc(p("c")), request, newId)!;
    const back = transferBlocks(out.to, out.from, { ...request, fromId: "to", toId: "from", first: 1 }, newId)!;
    expect(back.to.content[0].content?.[1].attrs).toMatchObject({ id: "a", pageId: null });
  });

  it("moves a single checked item, with nested children, and does not split its sibling", () => {
    const item = (checked: boolean) => ({ type: "taskItem", attrs: { checked }, content: [p("task")] });
    const list = { type: "taskList", attrs: { id: "tasks" }, content: [item(false), item(true)] };
    let id = 0;
    const next = transferBlocks(doc(list, trailing), readBody(null)!, { ...request, first: 1, path: [0] },
      () => ["fresh", "tail"][id++])!;
    expect(next.to.content).toEqual([{ ...list, attrs: { id: "fresh" }, content: [item(true)] }, trailing]);
    expect(next.from.content).toEqual([{ ...list, content: [item(false)] }, trailing]);
  });

  it("keeps a usable source document and replaces a blank destination", () => {
    const list = { type: "bulletList", attrs: { id: "b" }, content: [{ type: "listItem", content: [p("item")] }] };
    const result = transferBlocks(doc(list), readBody(null)!, { ...request, path: [0] }, newId)!;
    expect(result.from).toEqual(readBody(null));
    expect(result.to).toEqual(doc(list, { type: "paragraph", attrs: { id: "fresh" } }));
  });

  it("transfers children separately, preserving the anchor of a newly childless parent",()=>{
    const title={...p("Title"),attrs:{id:null}};
    const parent={type:"indentGroup",attrs:{id:"parent"},content:[title,p("a"),p("b")]};
    const result=transferBlocks(doc(parent),doc(p("dest")),{...request,path:[0],first:1,count:2},newId)!;
    expect(result.from).toEqual(doc({...title,attrs:{id:"parent"}}));
    expect(result.to).toEqual(doc(p("dest"),p("a"),p("b")));
    expect(transferBlocks(doc(parent),doc(),{...request,path:[0]},newId)).toBeNull();
    expect(parent.content.length).toBe(3);
  });

  it("checks the same content before and after root attributes are stripped", () => {
    const source = doc(p("a"));
    expect(transferChecksum({ ...source, attrs: { id: null } })).toBe(transferChecksum(source));
    expect(transferChecksum(doc(p("b")))).not.toBe(transferChecksum(source));
  });

  it("rejects a stale range, a partial paragraph and a same-page drop", () => {
    for (const delta of [{ path: [0] }, { first: 2 }, { count: 0 }, { count: 3 }, { toId: "from" }]) {
      expect(transferBlocks(doc(p("test")), doc(), { ...request, ...delta }, newId)).toBeNull();
    }
  });
});

import { afterEach, expect, it, vi } from "vitest";
import { Schema } from "@tiptap/pm/model";
import { addressImportedDocument, DocumentParts } from "./document-parts";
import { blockPages } from "./block-pages";
import { reindex } from "./window-transactions";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    text: { group: "inline" },
    paragraph: {
      group: "block",
      attrs: { id: { default: null } },
      content: "inline*",
    },
    heading: {
      group: "block",
      attrs: { id: { default: null } },
      content: "inline*",
    },
  },
});
function setup() {
  const content = Array.from({ length: 780 }, (_, i) => ({
    type: i === 130 ? "heading" : "paragraph",
    attrs: { id: "line_" + i },
    content: [{ type: "text", text: "text " + i }],
  }));
  const source = new DocumentParts(
    "workspace",
    "page",
    { type: "doc", content: content.slice(0, 128) },
    {
      count: content.length,
      revision: "30",
      slots: content
        .slice(128)
        .map((b, i) =>
          i === 2 || i === 651 ? b : ([b.attrs.id, 15] as [string, number]),
        ),
    },
  );
  const doc = schema.nodeFromJSON(source.seed);
  const runs = blockPages(doc, source);
  const read = vi.fn(async (url: string) => {
    const params = new URL(url, "http://localhost").searchParams;
    const start = Number(params.get("start"));
    const count = Number(params.get("count"));
    const parts = Array.from({ length: count }, (_, i) => ({
      part: start + i,
      body: content.slice((start + i) * 128, (start + i + 1) * 128),
    }));
    return Response.json({ revision: "30", parts });
  });
  vi.stubGlobal("fetch", read);
  return { doc, runs, source, read, content };
}
afterEach(() => {
  vi.unstubAllGlobals();
});
it("keeps even a two-line pending run inert, deduplicates overlapping ranges and never skips an unresolved row in a save", async () => {
  const { doc, runs, source, read, content } = setup();
  const tiny = runs.find((r) => r.start === 128)!;
  expect(tiny.live).toBe(false);
  expect(tiny.rows).toHaveLength(2);
  expect(source.resolve(doc.child(129))).toBeUndefined();
  await Promise.all([source.load(128, 350), source.load(150, 300)]);
  expect(read).toHaveBeenCalledTimes(1);
  expect(source.resolve(doc.child(129))?.textContent).toBe("text 129");
  expect(() => source.complete(doc)).toThrow();
  expect(() => source.baseline()).toThrow();
  await source.load();
  expect(source.complete(doc).toJSON()).toEqual({ type: "doc", content });
  expect(JSON.parse(source.baseline())).toEqual({ type: "doc", content });
  expect(read).toHaveBeenCalledTimes(2);
});
it("rejects stale reads, invalid order and incomplete parts; a fresh retry works", async () => {
  const { doc, source, read, content } = setup();
  const body = content.slice(128, 256);
  for (const reply of [
    { revision: "31", parts: [{ part: 1, body }] },
    { revision: "30", parts: [{ part: 1, body: body.slice(1) }] },
    { revision: "30", parts: [{ part: 1, body: body.slice().reverse() }] },
  ]) {
    read.mockResolvedValueOnce(Response.json(reply));
    await expect(source.load(128, 255)).rejects.toThrow();
    expect(source.resolve(doc.child(129))).toBeUndefined();
  }
  await source.load(128, 255);
  expect(source.resolve(doc.child(129))?.textContent).toBe("text 129");
});
it("moves untouched windows across splits and joins and never restores text into a new empty row", async () => {
  const { doc, source, runs } = setup();
  const cols = doc.content.content.slice();
  const before = runs.length;
  cols.splice(10, 0, schema.node("paragraph", { id: "created" }));
  const next = schema.node("doc", {}, cols);
  reindex(runs, next, false);
  expect(runs).toHaveLength(before - 1);
  expect(runs.find((r) => r.start === 129)?.live).toBe(false);
  expect(
    runs
      .flatMap((p) => p.rows)
      .every((row) => next.nodeAt(row.pos) === row.node),
  ).toBe(true);
  cols.splice(10, 1);
  reindex(runs, doc, false);
  expect(runs.find((r) => r.start === 128)?.rows[0].node).toBe(doc.child(128));
  await source.load();
  cols[610] = schema.node("paragraph", { id: "line_610" });
  const edited = source.complete(schema.node("doc", {}, cols));
  expect(edited.child(610).textContent).toBe("");
  expect(edited.child(611).textContent).toBe("text 611");
});

it("addresses anonymous imports without mutating the source, including an extra terminal caret", async () => {
  const content = Array.from({ length: 256 }, (_, i) => ({
    type: i === 255 ? "heading" : "paragraph",
    content: [{ type: "text", text: "old " + i }],
  }));
  const original = JSON.stringify({type:"doc",content});
  const source = new DocumentParts("ws", "anon", {type:"doc",content:content.slice(0,128)}, {
    count:256, revision:"9", slots:content.slice(128).map(row => row.type === "heading" ? row : [null, 15]),
  });
  vi.stubGlobal("fetch", async () => Response.json({revision:"9",parts:[{part:1,body:content.slice(128)}]}));
  const doc = schema.nodeFromJSON({...source.seed,content:[...source.seed.content!,{type:"paragraph"}]});
  blockPages(doc,source);
  expect(source.resolve(doc.child(233))).toBeUndefined();
  await source.load();
  expect(source.baseline()).toBe(original);
  const resolved = source.complete(doc);
  expect(resolved.child(233).textContent).toBe("old 233");
  expect(resolved.child(233).attrs.id).toBe(doc.child(233).attrs.id);
  const streamed = schema.nodeFromJSON(addressImportedDocument("anon", {type:"doc",content}));
  for (let i = 0; i < content.length; i++)
    expect(streamed.child(i).eq(resolved.child(i))).toBe(true);
  expect(resolved.child(255).textContent).toBe("old 255");
  expect(resolved.childCount).toBe(257);
  expect(JSON.stringify({type:"doc",content})).toBe(original);
});

it("leaves short notes, partial IDs and the persisted import untouched", () => {
  const row = {type:"heading", attrs:{level:2}};
  const small = {type:"doc", content:[row]};
  const legacy = {type:"doc", content:Array.from({length:512}, () => row)};
  const partial = {...legacy, content:[...legacy.content, {type:"paragraph", attrs:{id:"saved"}}]};
  expect(addressImportedDocument("page", small)).toBe(small);
  expect(addressImportedDocument("page", partial)).toBe(partial);
  const before = JSON.stringify(legacy);
  const seeded = addressImportedDocument("page", legacy) as typeof legacy;
  expect(seeded.content[300].attrs).toEqual({level:2, id:"blk_page_300"});
  expect(JSON.stringify(legacy)).toBe(before);
});

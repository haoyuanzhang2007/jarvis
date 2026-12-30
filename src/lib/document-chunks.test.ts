import { describe, expect, it } from "vitest";
import {
  BLOCKS_PER_CHUNK, FIRST_BLOCKS, MIN_WINDOW_BLOCKS, collectDocument,
  routeSeed, type DocumentStream,
} from "./document-chunks";
import { readDocumentSeed } from "./document-wire";

function body(count: number) {
  return {type:"doc", attrs:{id:null}, content:Array.from({length:count}, (_,i) => ({
    type:"paragraph", attrs:{id:String(i)}, content:[
      {type:"text", text:"笔记 </script> $L1\n🔎 " + i, marks:[{type:"bold"}]},
    ],
  }))};
}

describe("one authorized snapshot in multiple document chunks", () => {
  it.each([256, 257, 464, 850, 4000])("preserves %i blocks, marks, escapes and root attributes", async count => {
    const doc = body(count);
    const seed = routeSeed(doc,true);
    if (!("tail" in seed)) throw Error("Missing stream");
    expect(JSON.parse(seed.head).content).toHaveLength(FIRST_BLOCKS);
    const [a,b] = seed.tail.tee();
    const current = { ...seed, tail:a };
    const once = collectDocument(current);
    expect(collectDocument(current)).toBe(once);
    expect(await once).toEqual(doc);
    expect(JSON.parse(seed.head).content).toHaveLength(FIRST_BLOCKS);
    const reader = b.getReader();
    let n = FIRST_BLOCKS;
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      const [offset,items] = JSON.parse(next.value);
      expect(offset).toBe(n);
      expect(items.length).toBeLessThanOrEqual(BLOCKS_PER_CHUNK);
      n += items.length;
    }
    expect(n).toBe(count);
  });
  it("leaves site, shared, and small documents on the existing path", () => {
    for (const [count, owner] of [[900,false],[MIN_WINDOW_BLOCKS-1,true]] as const) {
      const value = body(count);
      const seed = routeSeed(value,owner);
      if ("tail" in seed) throw Error("Unexpected stream");
      expect(readDocumentSeed(seed)).toEqual(value);
    }
  });
  it.each([[],["not JSON"],["[90,[]]"],["[80,[{}]]"]])("rejects a missing, invalid or partial tail %#", async (...parts: string[]) => {
    const seed = routeSeed(body(400),true) as DocumentStream;
    const tail = new ReadableStream<string>({start(c){ parts.forEach(item => c.enqueue(item)); c.close(); }});
    await expect(collectDocument({...seed, tail})).rejects.toThrow();
  });
});

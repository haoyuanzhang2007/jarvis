import { expect, it } from "vitest";
import { documentSeed, readDocumentSeed } from "./document-wire";

it("sends one owner body and preserves every block, mark and literal Flight-like string", () => {
  const doc = { type: "doc", content: Array.from({ length: 850 }, (_, i) => ({
    type: "paragraph", attrs: { id: String(i), textAlign: null },
    content: [{ type: "text", text: "$L1 </script> 数学 🗂 " + i, marks: [{ type: "bold" }] }],
  })) };
  const seed = documentSeed(doc, true);
  expect(Object.keys(seed)).toEqual(["desktopJson"]);
  expect(readDocumentSeed(seed)).toEqual(doc);
  expect(readDocumentSeed(seed)).not.toBe(doc);
  expect(readDocumentSeed(documentSeed(doc, false))).toBe(doc);
});

it("never treats raw user data as a wire discriminator", () => {
  for (const content of [null, undefined, false, "", '{"type":"doc"}', { desktopJson: "<" }]) {
    for (const owner of [true, false])
      expect(readDocumentSeed(documentSeed(content, owner))).toEqual(content);
  }
});

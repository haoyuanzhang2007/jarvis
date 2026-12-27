import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { BlockIds } from "./extensions/block-ids";
import { revealHeadingParents } from "./extensions/custom-blocks";

const schema = getSchema([StarterKit, BlockIds]);
const h = (id: string, level: number) => schema.node("heading", { id, level }, schema.text(id));
const p = (id: string) => schema.node("paragraph", { id }, schema.text(id));
const doc = schema.node("doc", {}, [
  h("parent", 1), h("inner", 2), p("text"), h("peer", 2), p("more"),
  h("other", 1), p("last"),
]);

describe("following a link under folded headings", () => {
  const before = new Set(["parent", "inner", "peer", "other"]);
  it("opens just the ancestors of a block, retaining sibling folds", () => {
    expect(revealHeadingParents(doc, before, "text")).toEqual(new Set(["peer", "other"]));
    expect(revealHeadingParents(doc, before, "more")).toEqual(new Set(["inner", "other"]));
    expect(before.size).toBe(4);
  });

  it("keeps the target heading itself folded", () => {
    expect(revealHeadingParents(doc, before, "inner")).toEqual(new Set(["inner", "peer", "other"]));
  });

  it("leaves a missing target and unrelated folds alone", () => {
    expect(revealHeadingParents(doc, before, "deleted")).toEqual(before);
    expect(revealHeadingParents(doc, before, "parent")).toEqual(before);
  });
});

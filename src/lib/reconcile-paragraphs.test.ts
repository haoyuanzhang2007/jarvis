import { describe, expect, it } from "vitest";
import type { JSONContent } from "@tiptap/core";
import { reconcileParagraphs } from "./reconcile-paragraphs";

const p = (id: string, text: string): JSONContent =>
  ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
const doc = (...content: JSONContent[]) => ({ type: "doc", content });
const a = p("a", "甲"), b = p("b", "乙"), c = p("c", "丙");
const card = { type: "bookmark", attrs: { id: "k", title: "招聘" } };
const one = p("a", "甲一"), two = p("b", "乙二");

describe("independent edits in two windows", () => {
  it("keeps marks, line breaks and a third unchanged atom intact on both sides", () => {
    const left = { ...one, content: [{ type: "text", marks: [{ type: "bold" }], text: "甲一" }] };
    const right = { ...two, content: [...two.content!, { type: "hardBreak" }] };
    const base = doc(a, card, b);
    const x = doc(left, card, b), y = doc(a, card, right);
    expect(reconcileParagraphs(base, x, y)).toEqual(doc(left, card, right));
    expect(reconcileParagraphs(base, y, x)).toEqual(doc(left, card, right));
    expect(base).toEqual(doc(a, card, b));
  });

  it("can clear a paragraph and edit an existing heading without changing its level", () => {
    const h = { ...a, type: "heading", attrs: { id: "a", level: 1 } };
    const changed = { ...h, content: one.content };
    const empty = { type: "paragraph", attrs: { id: "b" } };
    expect(reconcileParagraphs(doc(h, b), doc(changed, b), doc(h, empty))).toEqual(doc(changed, empty));
  });

  it.each([
    ["same block", doc(a, b), doc(one, b), doc(p("a", "甲三"), b)],
    ["two changes on one side", doc(a, b), doc(one, two), doc(a, b)],
    ["moved", doc(a, b), doc(one, b), doc(two, a)],
    ["added", doc(a, b), doc(one, b), doc(a, two, c)],
    ["deleted", doc(a, b), doc(one, b), doc(a)],
    ["missing id", doc(a, b, { type: "paragraph" }), doc(one, b, c), doc(a, two, c)],
    ["duplicate id", doc(a, b, b), doc(one, b, b), doc(a, two, b)],
    ["changed attribute", doc(a, b), doc(one, b), doc(a, { ...two, attrs: { id: "b", blockColor: "red" } })],
    ["type change", doc(a, b), doc(one, b), doc(a, { ...two, type: "heading" })],
    ["embedded atom", doc(a, b), doc(one, b), doc(a, { ...two, content: [{ type: "mention" }] })],
    ["bookmark", doc(a, card), doc(one, card), doc(a, { ...card, attrs: { id: "k", title: "职位" } })],
    ["document metadata", doc(a, b), doc(one, b), { ...doc(a, two), attrs: { other: true } }],
  ] as const)("leaves %s for explicit review", (_, before, left, right) => {
    expect(reconcileParagraphs(before, left, right)).toBeNull();
  });
});

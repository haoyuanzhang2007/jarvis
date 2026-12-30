import { Schema } from "@tiptap/pm/model";
import { expect, it } from "vitest";
import { blockPages, pageRange } from "./block-pages";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    text: { group: "inline" },
    paragraph: { group: "block", content: "inline*" },
    heading: { group: "block", content: "inline*" },
    embedded: { group: "block", content: "paragraph+" },
    inlineMath: {
      group: "inline",
      inline: true,
      attrs: { latex: { default: "x" } },
    },
  },
});
const p = (i: number) => schema.node("paragraph", {}, [schema.text(String(i))]);
it("partitions consecutive paragraphs only, preserving original positions and the entire model", () => {
  const rows = Array.from({ length: 3000 }, (_, i) => p(i));
  rows[300] = schema.node("heading", {}, [schema.text("chapter")]);
  rows[600] = schema.node("embedded", {}, [p(0)]);
  rows[2000] = schema.node("paragraph", {}, [schema.node("inlineMath")]);
  const doc = schema.node("doc", {}, rows);
  const before = doc.toJSON();
  const pages = blockPages(doc);
  expect(pages[0].live).toBe(true);
  expect(pages.at(-1)?.live).toBe(true);
  expect(pages.filter((p) => p.live).length).toBeLessThan(6);
  const entries = pages.flatMap((g) => g.rows);
  expect(entries.every((e) => doc.nodeAt(e.pos) === e.node)).toBe(true);
  expect(entries.some((e) => e.node === rows[300])).toBe(false);
  expect(entries.some((e) => e.node === rows[600])).toBe(false);
  expect(entries.some((e) => e.node === rows[2000])).toBe(true);
  expect(doc.toJSON()).toEqual(before);
  expect(blockPages(schema.node("doc", {}, rows.slice(0, 100)))).toHaveLength(
    0,
  );
});
it("finds the landing run for forward and reverse jumps in logarithmic time", () => {
  const groups = blockPages(
    schema.node(
      "doc",
      {},
      Array.from({ length: 4096 }, (_, i) => p(i)),
    ),
  );
  for (const i of [0, 12, 127, 58, 1, 92, 0]) {
    let reads = 0;
    const range = pageRange(groups, i * 1000 - 100, i * 1000 + 1800, (j) => {
      reads++;
      return j * 1000;
    });
    expect(range).toEqual([
      Math.max(0, i - 1),
      Math.min(groups.length - 1, i + 1),
    ]);
    expect(reads).toBeLessThan(20);
  }
});

it("caps the amount of formula work in each window increment", () => {
  const rows = Array.from({ length: 500 }, () =>
    schema.node("paragraph", {}, [schema.node("inlineMath")]),
  );
  const pages = blockPages(schema.node("doc", {}, rows));
  expect(pages.length).toBeGreaterThan(60);
  expect(pages.every((page) => page.rows.length <= 8)).toBe(true);
});

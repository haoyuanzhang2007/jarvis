import { expect, it } from "vitest";
import { readArticle } from "./article";
import { editDocument, fromMarkdown, readBlocks } from "./documents";
import { docToMarkdown, type RichNode } from "@/lib/blocks";

const block = (id: string, text: string): RichNode => ({
  type: "paragraph",
  attrs: { id },
  content: [{ type: "text", text }],
});
const doc = (...content: RichNode[]) => ({ type: "doc", content });

it("uses one compact pass per chunk and preserves the final key after hundreds of blocks", () => {
  const body = doc(
    ...Array.from({ length: 850 }, (_, i) =>
      block("p" + i, "Observation " + i + " – " + "值".repeat(65)),
    ),
  );
  let result = readArticle(body),
    calls = 0;
  const ids: string[] = [];
  for (;;) {
    expect(JSON.stringify(result).length).toBeLessThan(27000);
    ids.push(...result.blocks.map((b) => b.blockId));
    expect(++calls).toBeLessThan(8);
    if (result.nextOffset === null) break;
    expect(result.continueWith).toMatchObject({
      offset: result.nextOffset,
      mode: "article",
    });
    result = readArticle(body, result.nextOffset, result.nextCharOffset ?? 0);
  }
  expect(ids).toEqual(body.content.map((b) => b.attrs?.id));
});
it("continues an escape-heavy, multilingual block without gaps or broken unicode", () => {
  const text = '🌳\\林地"'.repeat(17_000);
  const body = doc(block("a", text));
  let result = readArticle(body),
    all = "";
  for (let i = 0; i < 20; i++) {
    expect(JSON.stringify(result).length).toBeLessThan(26_000);
    const chunk = result.blocks[0].text;
    expect(chunk).not.toMatch(/[\uD800-\uDFFF]/u);
    all += chunk;
    if (result.nextOffset === null) break;
    expect(result.nextOffset).toEqual(0);
    result = readArticle(body, result.nextOffset, result.nextCharOffset ?? 0);
  }
  expect(all).toEqual(text);
  expect(() => readArticle(body, 0, 1)).toThrow("continuation");
});
it("keeps captions and nested text but excludes active source from the article projection", () => {
  const media = {
    type: "image",
    attrs: { id: "photo", caption: "Orchid", src: "data:omitted" },
  };
  const visual = {
    type: "interactiveVisual",
    attrs: {
      id: "v",
      version: 1,
      kind: "html",
      title: "Rainfall",
      source: "<div>omit me</div>",
      height: null,
      state: null,
    },
  };
  const body = doc(media, visual, {
    type: "blockquote",
    attrs: { id: "q" },
    content: [block("p", "Nested note"), visual],
  });
  const view = readArticle(body);
  expect(view.blocks[1].blockId).toEqual("v");
  expect(JSON.stringify(view)).toContain("Rainfall");
  expect(JSON.stringify(view)).toContain("Orchid");
  expect(JSON.stringify(view)).toContain("Nested note");
  expect(JSON.stringify(view)).not.toMatch(/omit me|data:omitted/);
  expect(JSON.stringify(readBlocks(body, 1))).toContain("omit me");
  expect(readArticle(body, 0, 0, "q").blocks[0].text).toBe("Nested note");
});

const edit = (content: unknown, passages: unknown) =>
  editDocument(content, { action: "revise_passages", passages });
it("can swap literal terms in the same paragraph and keep protected structure", () => {
  const original = fromMarkdown(
    "**Blue** and Red\n\nSecond paragraph.\n\nAmber and Blue.",
  );
  const first = String(original.content[0].attrs?.id);
  const changed = edit(original, [
    { blockId: first, find: "Red", text: "Blue" },
    { blockId: first, find: "Blue", text: "Red" },
    { find: "Second", text: "Review" },
  ]);
  expect(docToMarkdown(changed)).toContain("**Red** and Blue");
  expect(docToMarkdown(changed)).toContain("Review paragraph.");
  expect(changed.content[2]).toEqual(original.content[2]);
  expect(changed.content[0].attrs).toEqual(original.content[0].attrs);
});
it("identifies nested siblings on the same original snapshot", () => {
  const original = doc({
    type: "blockquote",
    attrs: { id: "q" },
    content: [block("a", "May"), block("b", "May")],
  });
  const [a, b] = readArticle(original, 0, 0, "q").blocks;
  const result = edit(original, [
    { blockId: a.blockId, find: "May", text: "June" },
    { blockId: b.blockId, find: "May", text: "July" },
  ]);
  expect(result.content[0].content?.map((c) => c.content?.[0]?.text)).toEqual([
    "June",
    "July",
  ]);
  expect(() =>
    edit(result, [{ blockId: a.blockId, find: "June", text: "May" }]),
  ).toThrow("changed");
});
it("rejects the entire batch when one target is absent, foreign, overlapping, ambiguous, invalid, or a match only after another edit", () => {
  const original = fromMarkdown("Rainfall\n\nOther rain rain.");
  const snapshot = structuredClone(original);
  for (const item of [
    { find: "snow", text: "clear" },
    { find: "Other", text: "A", blockId: "elsewhere" },
    { find: "fall", text: "rise" },
    { find: "rain", text: "now" },
    { find: "melt", text: "ok" },
    { find: "Other", text: "new\nline" },
    { find: "Other", text: "A", admin: true },
  ]) {
    expect(() =>
      edit(original, [{ find: "Rainfall", text: "melt" }, item]),
    ).toThrow();
    expect(original).toEqual(snapshot);
  }
  expect(() =>
    edit(
      original,
      Array.from({ length: 65 }, () => ({ find: "x", text: "y" })),
    ),
  ).toThrow();
});
it("can replace exact repeated passages only with explicit all", () => {
  const original = fromMarkdown("First pending.\n\nSecond pending.");
  expect(
    docToMarkdown(
      edit(original, [{ find: "pending", text: "checked", all: true }]),
    ),
  ).toBe("First checked.\n\nSecond checked.");
});

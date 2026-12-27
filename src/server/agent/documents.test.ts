import { describe, expect, it } from "vitest";
import { editDocument, editBlocks, fromMarkdown, readBlocks, replaceText } from "./documents";
import { changedText } from "./local-documents";

describe("surgical document edits", () => {
  it("retains neighboring mentions, media, identifiers and unrelated marks", () => {
    const media = { type: "image", attrs: { id: "blk_img", src: "/a.jpg" } };
    const mention = { type: "mention", attrs: { label: "A page", id: "p", type: "page" } };
    const marks = [{ type: "bold" }];
    const node = { type: "paragraph", attrs: { id: "blk_text" }, content: [
      { type: "text", text: "fi", marks }, { type: "text", text: "r" }, { type: "text", text: "st!" }, mention,
    ] };
    const body = { type: "doc", content: [node, media] };
    const edited = editDocument(body, { action: "replace_text", find: "first", text: "next" });
    expect(edited.content[0]).toEqual({ ...node, content: [
      { type: "text", text: "next", marks }, { type: "text", text: "!" }, mention,
    ] });
    expect(edited.content[1]).toEqual(media);
    expect(node.content[0]).toMatchObject({ text: "fi" });
  });
  it("changes a checked state without rewriting other tasks, their marks or labels", () => {
    const doc = fromMarkdown("- [ ] Review\n- [ ] **Review**");
    const [tasks] = readBlocks(doc, 0).blocks;
    expect(tasks.tasks?.map(item => item.taskIndex)).toEqual([0, 1]);
    const input = { action: "set_checked", checked: true, blockId: tasks.blockId };
    expect(() => editDocument(doc, input)).toThrow("taskIndex");
    const result = editDocument(doc, { ...input, taskIndex: 1 });
    expect(result.content[0].content?.[0]).toEqual(doc.content[0].content?.[0]);
    expect(result.content[0].content?.[1]).toEqual({ ...doc.content[0].content?.[1], attrs: { checked: true } });
    expect(result.content[0].attrs).toEqual(doc.content[0].attrs);
  });

  it("moves before and after stable ids and gives a duplicate its own id", () => {
    const doc = fromMarkdown("A\n\nB\n\nC\n\nD");
    const [a, b, c, d] = readBlocks(doc, 0).blocks.map(n => n.blockId);
    const next = editDocument(doc, { action: "move_block", blockId: a, afterBlockId: c });
    expect(next.content.map(n => n.attrs?.id)).toEqual([b, c, a, d]);
    const moved = editDocument(next, { action: "move_block", blockId: d, beforeBlockId: b });
    expect(moved.content.map(n => n.attrs?.id)).toEqual([d, b, c, a]);
    const copy = editDocument(moved, { action: "duplicate_block", blockId: b });
    expect(copy.content[1].content).toEqual(copy.content[2].content);
    expect(copy.content[1].attrs?.id).not.toBe(copy.content[2].attrs?.id);
    expect(() => editDocument(doc, { action: "move_block", blockId: a, beforeBlockId: a })).toThrow();
  });

  it("requires unique matches and honors explicit block identifiers", () => {
    const doc = fromMarkdown("one\n\none");
    const { blocks } = readBlocks(doc, 0);
    const args = { action: "replace_text", find: "one", text: "two" };
    expect(() => editDocument(doc, args)).toThrow("Multiple");
    const next = editDocument(doc, { ...args, blockId: blocks[1].blockId });
    expect(next.content[0]).toEqual(doc.content[0]);
    expect(next.content[1].content?.[0].text).toBe("two");
    expect(() => editDocument(doc, { ...args, blockId: "missing" })).toThrow();
  });
  it("rejects unsupported executable embeds and malformed tables", () => {
    for (const block of [{ type: "iframe" }, { type: "table", content: [{ type: "paragraph" }] },
      { type: "paragraph", content: [{ type: "text", text: "link", marks: [{ type: "link", attrs: { href: "javascript:void(0)" } }] }] }]) {
      expect(() => editBlocks(null, { blocks: [block] }, "append_blocks")).toThrow();
    }
  });
  it("bounds document size before expanding large literal matches", () => {
    const content = [{ type: "paragraph", content: [{ type: "text", text: "x".repeat(4900) }] }];
    expect(() => replaceText(content, "x", "y".repeat(50000), true)).toThrow();
    expect(() => changedText("x".repeat(100000), { action: "replace_text", find: "x", text: "y".repeat(1000), all: true })).toThrow();
  });
  it("preserves a file BOM, LF/CRLF convention and literal replacement syntax", () => {
    const first = "\uFEFFFirst\r\nSecond\r\n";
    expect(changedText(first, { action: "replace_text", find: "First\nSecond", text: "$&\nNext" })).toBe("\uFEFF$&\r\nNext\r\n");
    expect(() => changedText("abc", { action: "replace_text", find: "abc", text: "" })).toThrow();
    expect(() => changedText("abc", { action: "append", text: "\u0000" })).toThrow();
  });
});

describe("page reads through the local tools", () => {
  it("reassembles a large paragraph and then visits the following block exactly once", () => {
    const text = "a".repeat(11999) + "😀" + "表格".repeat(9200);
    const page = fromMarkdown(text + "\n\nEND");
    const first = readBlocks(page, 0);
    expect(first).toMatchObject({ nextOffset: 0, nextCharOffset: 11999 });
    let next = first;
    const parts = [...first.blocks];
    for (let i = 0; next.nextOffset !== null && i < 8; i++) {
      next = readBlocks(page, next.nextOffset, next.nextCharOffset ?? 0);
      expect(JSON.stringify(next).length).toBeLessThan(30000);
      parts.push(...next.blocks);
    }
    expect(parts.at(-1)?.markdown).toEqual("END");
    expect(parts.slice(0, -1).map(part => part.markdown).join("")).toEqual(text);
    expect(parts.some(part => part.markdown.includes("�"))).toBe(false);
    expect(() => readBlocks(page, 0, 12000)).toThrow("nextCharOffset");
  });
  it("visits more than eighty short blocks without repeating a cursor", () => {
    const doc = fromMarkdown(Array.from({ length: 161 }, (_, i) => String(i)).join("\n\n"));
    expect(readBlocks(doc, 0).nextOffset).toBe(80);
    expect(readBlocks(doc, 80).nextOffset).toBe(160);
    expect(readBlocks(doc, 160).nextOffset).toBeNull();
  });
});


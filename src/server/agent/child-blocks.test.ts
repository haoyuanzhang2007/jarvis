import { describe, it, expect } from "vitest";
import type { BlockDoc, RichNode } from "@/lib/blocks";
import { locate } from "./child-blocks";
import {
  editDocument,
  editBlocks,
  readBlocks,
  fromMarkdown,
} from "./documents";
import { formatPreview } from "./format-preview";

const word = (text: string): RichNode => ({
  type: "paragraph",
  content: [{ type: "text", text, marks: [{ type: "bold" }] }],
});
const group = (type: string, ...content: RichNode[]): RichNode => ({
  type,
  content,
});
const page = (...content: RichNode[]): BlockDoc => ({
  type: "doc",
  content: content.map((node, i) => ({
    ...node,
    attrs: { ...node.attrs, id: "group" + i },
  })),
});
const children = (body: unknown, key?: string) =>
  readBlocks(body, 0, 0, key).blocks.map((block) => block.blockId);
const columns = page(
  group(
    "columns",
    group("column", word("Pending"), word("A")),
    group("column", word("Pending"), word("B")),
  ),
  word("Overview"),
);
const [root, tail] = children(columns);
const [left, right] = children(columns, root);
const [leftTitle, first] = children(columns, left);
const [rightTitle, second] = children(columns, right);

describe("editing children via read_page", () => {
  it("identifies a repeated word by column and retains every other node", () => {
    const args = {
      action: "replace_text",
      blockId: rightTitle,
      find: "Pending",
      text: "Approved",
    };
    const result = editDocument(columns, args);
    const expected = structuredClone(columns);
    expected.content[0].content![1].content![0] = word("Approved");
    expect(result).toEqual(expected);
    expect(() => editDocument(result, { ...args, blockId: leftTitle })).toThrow(
      /changed/,
    );
    expect(() => readBlocks(result, 0, 0, left)).toThrow(/changed/);
    expect(readBlocks(result, 0, 0, root).blocks[1].markdown).toContain(
      "Approved",
    );
    expect(readBlocks(columns, 0, 0, right).blocks[0].markdown).toBe(
      "**Pending**",
    );
  });
  it("moves within and between columns, protecting the container and stale handles", () => {
    const result = editDocument(columns, {
      action: "move_block",
      blockId: first,
      beforeBlockId: second,
    });
    const [a, b] = children(result, root);
    expect(readBlocks(result, 0, 0, a).blocks).toHaveLength(1);
    expect(
      readBlocks(result, 0, 0, b).blocks.map((node) => node.markdown),
    ).toEqual(["**Pending**", "**A**", "**B**"]);
    const move = (blockId: string, afterBlockId: string) => () =>
      editDocument(columns, { action: "move_block", blockId, afterBlockId });
    expect(move(root, second)).toThrow(/inside itself/);
    expect(move(second, right)).toThrow(/inside/);
    expect(move(right, tail)).toThrow(/inside/);
    expect(() => locate(columns.content, "child:2.3:bogus")).toThrow();
  });
  it("generates a localized preview of styles inside a column", () => {
    const args = {
      action: "style",
      blockId: rightTitle,
      lastBlockId: second,
      italic: true,
    };
    const edited = editBlocks(columns, args, "format_blocks");
    const preview = formatPreview(columns, edited, args);
    expect(preview?.after).toMatch(/Italic/);
    expect(preview?.zh?.after).toContain("斜体");
    expect(edited.content[0].content![0]).toEqual(
      columns.content[0].content![0],
    );
    expect(() =>
      editBlocks(columns, { ...args, blockId: first }, "format_blocks"),
    ).toThrow(/siblings/);
  });
  it("inserts into a group without overriding its title and collapses the last empty indentation", () => {
    const doc = page(group("indentGroup", word("Parent"), word("Child")));
    const [parentId] = children(doc);
    const [titleId, childId] = children(doc, parentId);
    expect(() =>
      editDocument(doc, { action: "remove_block", blockId: titleId }),
    ).toThrow(/title/);
    expect(() =>
      editBlocks(doc, { action: "indent", blockId: childId }, "format_blocks"),
    ).toThrow(/title/);
    const appended = editDocument(doc, {
      action: "prepend",
      parentBlockId: parentId,
      markdown: "New",
    });
    expect(
      readBlocks(appended, 0, 0, parentId).blocks.map((b) => b.markdown),
    ).toEqual(["**Parent**", "New", "**Child**"]);
    expect(
      editDocument(doc, { action: "remove_block", blockId: childId }),
    ).toEqual(page(word("Parent")));
  });
  it("addresses cells and tasks without permitting an invalid table or list structure", () => {
    const doc = fromMarkdown(
      "| A | B |\n|---|---|\n| Same | Same |\n\n- [ ] Same\n- [ ] Same",
    );
    const [table, list] = children(doc);
    const [, row] = children(doc, table);
    const [, cell] = children(doc, row);
    const [, task] = children(doc, list);
    const result = editDocument(doc, {
      action: "replace_text",
      find: "Same",
      text: "Yes",
      blockId: cell,
    });
    expect(readBlocks(result, 0).blocks[0].markdown).toMatch(/Same\s*\|\s*Yes/);
    expect(() =>
      editDocument(doc, { action: "remove_block", blockId: cell }),
    ).toThrow(/inside/);
    const marked = editDocument(doc, {
      action: "set_checked",
      checked: true,
      blockId: task,
    });
    expect(
      readBlocks(marked, 0).blocks[1].tasks?.map((t) => t.checked),
    ).toEqual([false, true]);
    expect(() =>
      editDocument(doc, {
        action: "append",
        parentBlockId: row,
        markdown: "extra",
      }),
    ).toThrow(/inside/);
  });
  it("paginates and revalidates nested content without exposing synced or inline nodes", () => {
    const body = page(
      group(
        "blockquote",
        ...Array.from({ length: 85 }, (_, i) => word("Item " + i)),
      ),
      group("syncedBlock", word("Not an editable child")),
    );
    const [quote, sync] = children(body);
    const result = readBlocks(body, 0, 0, quote);
    expect(result.nextOffset).toBe(80);
    const next = readBlocks(body, 80, 0, quote);
    expect(next.blocks[0].markdown).toContain("Item 80");
    expect(next.nextOffset).toBeNull();
    expect(() => readBlocks(body, 0, 0, next.blocks[0].blockId)).toThrow(
      /readable/,
    );
    expect(() => readBlocks(body, 0, 0, sync)).toThrow(/readable/);
  });
});

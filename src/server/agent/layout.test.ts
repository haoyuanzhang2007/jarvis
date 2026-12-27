import { describe, expect, it } from "vitest";
import {
  editBlocks,
  editDocument,
  fromMarkdown,
  readBlocks,
} from "./documents";
import { formatPreview } from "./format-preview";
import { prosemirrorToText, type BlockDoc, type RichNode } from "@/lib/blocks";
import { blockFormat } from "./layout";
const a = {
  type: "paragraph",
  attrs: { id: "a" },
  content: [{ type: "text", text: "Title", marks: [{ type: "bold" }] }],
};
const media = {
  type: "image",
  attrs: { id: "media", src: "/api/files/pic.png" },
};
const mention = {
  type: "mention",
  attrs: { id: "target", type: "page", label: "Link" },
};
const b = {
  type: "paragraph",
  attrs: { id: "b" },
  content: [{ type: "text", text: "North" }, mention],
};
const c = {
  type: "paragraph",
  attrs: { id: "c" },
  content: [{ type: "text", text: "South" }],
};
const doc: BlockDoc = { type: "doc", content: [a, b, c, media] };
const change = (input: unknown, args: Record<string, unknown>) =>
  editBlocks(input, args, "format_blocks");

describe("MCP layout", () => {
  it.each(["columns", "quote", "callout", "toggle"])(
    "groups %s and lifts with no lost blocks or marks",
    (action) => {
      const args = { blockId: "a", lastBlockId: "c", action };
      const edited = change(doc, args);
      expect(edited.content).toHaveLength(2);
      expect(edited.content[1]).toEqual(media);
      expect(edited.content[0].attrs?.id).toBe("a");
      expect(prosemirrorToText(edited)).toBe(prosemirrorToText(doc));
      expect(readBlocks(edited, 0).blocks[0].markdown).toContain("North");
      expect(change(edited, { blockId: "a", action: "unwrap" })).toEqual(doc);
      expect(formatPreview(doc, edited, args)?.zh?.after).toContain("North");
    },
  );
  it("distributes consecutive blocks by count and changes widths independently", () => {
    const args = {
      blockId: "a",
      lastBlockId: "c",
      action: "columns",
      widths: [2, 1],
      columnSizes: [1, 2],
    };
    const grouped = change(doc, args);
    const [first, second] = grouped.content[0].content!;
    expect(first.attrs?.width).toBeCloseTo(4 / 3, 3);
    expect(second.content).toEqual([b, c]);
    const resized = change(grouped, {
      blockId: "a",
      action: "resize_columns",
      widths: [1, 1],
    });
    expect(resized.content[0].content?.[0].attrs?.width).toBe(1);
    expect(resized.content[0].content?.[1].content).toEqual([b, c]);
    expect(formatPreview(doc, grouped, args)?.zh?.after).toContain("67% / 33%");
    expect(readBlocks(grouped, 0).blocks[0].format?.columns?.[1].blocks).toBe(
      2,
    );
  });
  it("turns headings into collapsible headings and back with stable IDs", () => {
    const next = change(doc, {
      blockId: "a",
      action: "toggle_heading",
      level: 2,
    });
    expect(next.content[0]).toMatchObject({
      type: "heading",
      attrs: { id: "a", level: 2, toggleHeading: true },
    });
    expect(change(next, { blockId: "a", action: "paragraph" })).toEqual(doc);
  });
  it("edits an old summary and a new toggle body without mixing them", () => {
    const old = {
      type: "doc",
      content: [
        { type: "toggle", attrs: { id: "a", summary: "Title" }, content: [b] },
      ],
    };
    const next = editDocument(old, {
      action: "replace_text",
      find: "Title",
      text: "Label",
    });
    expect(next.content[0].attrs?.summary).toBe("Label");
    expect(next.content[0].content).toEqual([b]);
    const group = change(doc, {
      action: "toggle",
      blockId: "b",
      summary: "Focus",
      open: false,
    });
    const opened = change(group, {
      action: "set_open",
      blockId: "b",
      open: true,
    });
    expect(opened.content[1]).toMatchObject({
      attrs: { titleFirst: true, open: true },
      content: [
        { type: "paragraph", content: [{ text: "Focus" }] },
        { type: "paragraph", content: b.content },
      ],
    });
    expect(readBlocks(opened, 0).blocks[1].markdown).toContain(
      "<summary>Focus</summary>",
    );
  });
  it("validates newly generated nested Tiptap content and drops unsafe attributes", () => {
    const result = editBlocks(
      null,
      {
        blocks: [
          {
            type: "columns",
            content: [
              {
                type: "column",
                content: [
                  {
                    type: "toggle",
                    attrs: { summary: "Safe", onclick: "bad" },
                    content: [a],
                  },
                ],
              },
              { type: "column", content: [{ type: "callout", content: [c] }] },
            ],
          },
        ],
      },
      "append_blocks",
    );
    expect(prosemirrorToText(result)).toBe("Safe\nTitle\nSouth");
    expect(JSON.stringify(result)).not.toContain('"onclick"');
    expect(JSON.stringify(result)).not.toContain('"bad"');
    expect(() =>
      editBlocks(
        null,
        {
          blocks: [
            { type: "columns", content: [{ type: "column", content: [a] }] },
          ],
        },
        "append_blocks",
      ),
    ).toThrow();
    expect(() =>
      editBlocks(
        null,
        { blocks: [{ type: "toggle", content: [media] }] },
        "append_blocks",
      ),
    ).toThrow();
  });
  it("refuses reversed ranges, invalid group sizes, raw CSS and invalid links", () => {
    for (const args of [
      { action: "columns", columns: 9 },
      { action: "columns", columnSizes: [1, 1] },
      { action: "columns", widths: [0, 1] },
      { action: "callout", emoji: "not an icon" },
      { action: "toggle", lastBlockId: "a", blockId: "b" },
      { action: "heading", blockId: "media" },
      { action: "style", color: "red;display:none" },
      { action: "style", link: "javascript:alert(0)" },
    ]) {
      expect(() => change(doc, { blockId: "a", ...args })).toThrow();
    }
  });
});

describe("MCP rich text styling", () => {
  const input = fromMarkdown("A **blue** note and blue eyes.");
  const id = input.content[0].attrs?.id;
  it("targets a phrase split across multiple marks", () => {
    const args = {
      action: "style",
      blockId: id,
      find: "blue note",
      color: "purple",
      underline: true,
    };
    const changed = change(input, args);
    const match = changed.content[0].content!.filter((n) =>
      n.marks?.some((m) => m.type === "underline"),
    );
    expect(match.map((n) => n.text)).toEqual(["blue", " note"]);
    expect(blockFormat(match[0]).styles).toEqual([
      "bold",
      "underline",
      "color=purple",
    ]);
    expect(blockFormat(match[1]).styles).toEqual(["underline", "color=purple"]);
    expect(formatPreview(input, changed, args)?.zh?.after).toContain("紫色");
    expect(prosemirrorToText(changed)).toBe(prosemirrorToText(input));
  });
  it("rejects ambiguous matches and never crosses mention boundaries", () => {
    const args = { action: "style", blockId: id, find: "blue", italic: true };
    expect(() => change(input, args)).toThrow("Multiple");
    const changed = change(input, { ...args, all: true });
    expect(
      changed.content[0].content?.filter((n) =>
        n.marks?.some((m) => m.type === "italic"),
      ),
    ).toHaveLength(2);
    const split: RichNode = {
      type: "paragraph",
      attrs: { id: "abc" },
      content: [
        { type: "text", text: "bl" },
        mention,
        { type: "text", text: "ue" },
      ],
    };
    expect(() =>
      change({ type: "doc", content: [split] }, { ...args, blockId: "abc" }),
    ).toThrow("matching");
  });
});

describe("MCP parent and child blocks",()=>{
  it("groups a consecutive run under its preceding parent, preserving ids, mentions and media",()=>{
    const request={blockId:"b",lastBlockId:"media",action:"indent"};
    const result=change(doc,request);
    expect(result.content).toHaveLength(1);
    expect(result.content[0]).toMatchObject({type:"indentGroup",attrs:{id:"a"}});
    expect(blockFormat(result.content[0]).childCount).toBe(3);
    expect(result.content[0].content?.slice(1)).toEqual([b,c,media]);
    expect(change(result,{blockId:"a",action:"outdent"})).toEqual(doc);
    expect(formatPreview(doc,result,request)?.zh?.after).toContain("嵌套块");
    expect(()=>change(doc,{blockId:"a",action:"indent"})).toThrow();
    expect(()=>change(doc,{blockId:"a",action:"outdent"})).toThrow();
  });
});

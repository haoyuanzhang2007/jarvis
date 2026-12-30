import { getSchema, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import { history, redo, undo } from "@tiptap/pm/history";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, it, expect } from "vitest";
import {
  BlockIds,
  ensureBlockIds,
  blockIdsTransaction,
} from "./extensions/block-ids";
import { ChatShare, chatTurns } from "./extensions/chat-share";
import { conversationCard } from "@/lib/chat-import/document";
import { docToMarkdown, prosemirrorToText } from "@/lib/blocks";
import { docToMarkdownFidelity } from "@/lib/markdown-fidelity";
import { documentToHtml } from "@/lib/html-export";
import { XPost } from "./extensions/x-post";
import { pasteLink, pasteMenuChoices } from "./paste-link";
import { replacePostLink } from "./x-post-insert";
import { commentHighlightDecorations } from "./extensions/comment-highlights";
import { selectionSpans, blockComment } from "./block-comment";
import { discussionIndex } from "@/lib/discussion-spans";
import { readBlocks } from "@/server/agent/documents";
import { blockKeys, locate } from "@/server/agent/child-blocks";
import { shouldFoldPost } from "@/components/x-post/folding";
import {
  searchableBlocks,
  decorateMatches,
} from "./extensions/find-highlights";

const schema = getSchema([
  StarterKit,
  BlockIds,
  XPost,
  ChatShare,
  Image,
  ...["embed", "bookmark"].map((name) =>
    Node.create({ name, group: "block", atom: true }),
  ),
]);
const url = "https://x.com/author/status/123?s=20";
const image = {
  type: "image",
  attrs: { src: "/api/files/workspace/photo.png", id: "picture", alt: "Map" },
};
const text = {
  type: "paragraph",
  content: [{ type: "text", text: "A long-form article" }],
};
const post = {
  type: "xPost",
  attrs: { author: "Author", url },
  content: [text, image],
};
const paragraph = (s: string, id: string) =>
  schema.node("paragraph", { id }, s ? schema.text(s) : []);
function paste(line = "", at = 1, value = url) {
  const doc = schema.node("doc", null, [
    paragraph(line, "original"),
    paragraph("Notes", "unchanged"),
  ]);
  const before = EditorState.create({
    doc,
    selection: TextSelection.create(doc, at),
    plugins: [history()],
  });
  const result = pasteLink(before, value)!;
  const state = before.apply(result.tr);
  const target = { ...result.match, doc: state.doc };
  return { before, state, target };
}
describe("X as one editable block", () => {
  it("offers the provider choice in desktop paste order only for status links", () => {
    for (const link of [
      url,
      "twitter.com/author/status/123",
      "https://x.com/i/web/status/123/photo/1",
    ]) {
      const { state, target } = paste("", 1, link);
      expect(pasteMenuChoices(state, target, true)).toEqual([
        "mention",
        "xpost",
        "bookmark",
        "link",
      ]);
      expect(pasteMenuChoices(state, target, false)).not.toContain("xpost");
    }
    const { state, target } = paste("", 1, "https://x.com/author");
    expect(pasteMenuChoices(state, target, true)).toEqual([
      "mention",
      "link",
      "bookmark",
    ]);
    const moved = state.apply(
      state.tr.setSelection(TextSelection.create(state.doc, 1)),
    );
    expect(pasteMenuChoices(moved, target, true)).toEqual([]);
  });
  it("undoes a single link replacement and keeps neighbouring content and ids", () => {
    const { state, target } = paste();
    let current = state.apply(replacePostLink(state, target, post)!);
    const after = current.doc;
    expect(after.childCount).toBe(2);
    expect(after.child(0).type.name).toBe("xPost");
    expect(after.child(0).attrs.id).toBe("original");
    expect(after.child(1)).toBe(state.doc.child(1));
    expect(current.selection.$from.parent).toBe(after.child(1));
    expect(undo(current, (tr) => (current = current.apply(tr)))).toBe(true);
    expect(current.doc.eq(state.doc)).toBe(true);
    expect(redo(current, (tr) => (current = current.apply(tr)))).toBe(true);
    expect(current.doc.eq(after)).toBe(true);
  });
  it("preserves text on either side of an inline paste, refusing a changed source", () => {
    const { state, target } = paste("AB", 2);
    const result = replacePostLink(state, target, post)!;
    expect(
      result.doc.toJSON().content.map((n: { type: string }) => n.type),
    ).toEqual(["paragraph", "xPost", "paragraph", "paragraph"]);
    expect(result.doc.firstChild?.textContent).toBe("A");
    expect(result.doc.firstChild?.attrs.id).toBe("original");
    expect(result.doc.child(2).textContent).toBe("B");
    expect(result.selection.$from.parentOffset).toBe(0);
    const changed = state.apply(state.tr.insertText("?", target.from + 3));
    expect(replacePostLink(changed, target, post)).toBeNull();
  });
  it("preserves the typing point or a backwards selection while the fetch finishes", () => {
    const { state, target } = paste("前言正文段落", 3);
    const complete = (anchor: number, head = anchor) => {
      const moved = state.apply(
        state.tr.setSelection(TextSelection.create(state.doc, anchor, head)),
      );
      return replacePostLink(moved, target, post)!;
    };
    expect(complete(2).insertText("补").doc.firstChild?.textContent).toBe(
      "前补言",
    );
    expect(
      complete(target.to + 1)
        .insertText("补")
        .doc.child(2).textContent,
    ).toBe("正补文段落");
    const selected = complete(target.to + 3, target.to + 1);
    expect(selected.selection.$anchor.parentOffset).toBe(3);
    expect(selected.selection.$head.parentOffset).toBe(1);
    expect(selected.insertText("补").doc.child(2).textContent).toBe("正补落");
  });
  it("re-keys photos in copied posts and quotes without giving ids to ordinary inner text", () => {
    const nested = schema.nodeFromJSON({
      ...post,
      content: [
        text,
        image,
        { ...post, attrs: { ...post.attrs, quoted: true } },
      ],
    });
    const doc = schema.node("doc", null, [nested, nested]);
    let serial = 0;
    const next = ensureBlockIds(doc, () => "id" + ++serial);
    expect(next.doc.child(0).child(0).attrs.id).toBeNull();
    expect(next.doc.child(0).child(1).attrs.id).toBe("picture");
    expect(discussionIndex(next.doc.toJSON()).size).toBe(6);
    expect(ensureBlockIds(next.doc, () => "unused").doc).toBe(next.doc);
    const state = EditorState.create({ doc });
    const tr = blockIdsTransaction(
      [state.tr.insertText("x", 2)],
      state,
      () => "id" + ++serial,
    )!;
    expect(discussionIndex(tr.doc.toJSON()).size).toBe(6);
  });
  it("keeps text ranges and photo threads distinct and resolves the exact MCP attachment", () => {
    const { state, target } = paste();
    const doc = replacePostLink(state, target, post)!.doc;
    const plain = doc.toJSON();
    const { spans } = selectionSpans(doc, 4, 13);
    expect(spans).toEqual([
      { blockId: "original", from: 2, to: 11, quote: "long-form" },
    ]);
    expect(blockComment(doc, "picture")).toMatchObject({
      blockId: "picture",
      spans: [],
    });
    const path = discussionIndex(plain).get("picture")!.photoPath!;
    expect(path).toEqual([0, 1]);
    const key = blockKeys(plain.content, path.slice(0, -1))(path.at(-1)!);
    expect(locate(plain.content, key).node.attrs?.id).toBe("picture");
    expect(readBlocks(plain, 0, 0, "original").blocks[1].blockId).toBe(key);
    const highlight = commentHighlightDecorations(
      doc,
      [{ commentId: "second", blockId: "picture", photo: true }],
      "second",
    );
    const rows = highlight.find();
    expect(rows.length).toBe(1);
    expect(doc.nodeAt(rows[0].from)?.attrs.id).toBe("picture");
    expect(rows[0].to - rows[0].from).toBe(1);
  });
  it("uses a viewport-relative fold limit and can reveal full text for find", () => {
    expect(shouldFoldPost(500, 550)).toBe(false);
    expect(shouldFoldPost(800, 1000)).toBe(false);
    expect(shouldFoldPost(935, 1000)).toBe(true);
    expect(shouldFoldPost(970, 1490)).toBe(true);
    const { state, target } = paste();
    const doc = replacePostLink(state, target, post)!.doc;
    const found = searchableBlocks(doc).find((b) =>
      b.text.includes("long-form"),
    )!;
    const decorations = decorateMatches(doc, {
      doc,
      matches: [{ blockId: found.id, start: 2, end: 11, snippet: found.text }],
      current: 0,
    });
    expect(decorations.find().some((d) => d.from === 0 && d.spec.reveal)).toBe(
      true,
    );
  });
});

describe("ChatGPT conversation cards", () => {
  const source =
    "https://chatgpt.com/share/12345678-1234-5678-9012-123456789abc";
  const conversation = {
    title: "Lecture [1] <test>",
    source,
    missing: 1,
    turns: [
      { role: "user" as const, body: "问题" },
      {
        role: "assistant" as const,
        body: "**第一段**\n\n```python\nprint(1)\n```",
      },
      { role: "user" as const, body: "再举例" },
      { role: "assistant" as const, body: "[最后一条](https://example.org)" },
    ],
  };
  it("offers embedding on public share links in editable contexts", () => {
    for (const link of [
      source,
      source.replace("https://", ""),
      source.replace("chatgpt.com", "chat.openai.com") + "?ref=1#end",
    ]) {
      const { state, target } = paste("", 1, link);
      expect(pasteMenuChoices(state, target, true)).toEqual([
        "chatShare",
        "mention",
        "bookmark",
        "link",
      ]);
      expect(pasteMenuChoices(state, target, false)).not.toContain("chatShare");
      expect(
        replacePostLink(state, target, conversationCard(conversation, true))
          ?.doc.firstChild?.attrs.url,
      ).toBe(source);
    }
    for (const link of [
      source.replace("/share/", "/g/fake/c/"),
      source.replace(".com", ".com.invalid"),
      source.slice(0, -1),
    ]) {
      const { state, target } = paste("", 1, link);
      expect(pasteMenuChoices(state, target, true)).not.toContain("chatShare");
      expect(
        replacePostLink(state, target, conversationCard(conversation, true)),
      ).toBeNull();
    }
  });
  it("allows a local transcript only on the same private conversation", () => {
    for (const path of ["/c/", "/g/g-p-0000-course/c/"]) {
      const url = source.replace("/share/", path);
      const { state, target } = paste("", 1, url);
      expect(pasteMenuChoices(state, target, true)).toContain("chatShare");
      expect(
        replacePostLink(state, target, conversationCard(conversation, true)),
      ).toBeNull();
      const card = conversationCard({ ...conversation, source: url }, true);
      expect(
        replacePostLink(state, target, card)?.doc.firstChild?.attrs.url,
      ).toBe(url);
    }
  });
  it("keeps each speaker, code, source, final message and one undo step", () => {
    const { state, target } = paste("", 1, source);
    const block = conversationCard(conversation, true);
    let current = state.apply(replacePostLink(state, target, block)!);
    const doc = current.doc;
    expect(doc.firstChild?.attrs).toMatchObject({
      id: "original",
      messages: 4,
      missing: 1,
      url: source,
    });
    expect(doc.firstChild?.textContent).toBe(
      "你问题ChatGPT第一段print(1)你再举例ChatGPT最后一条",
    );
    const plain = doc.toJSON();
    expect(schema.nodeFromJSON(plain).eq(doc)).toBe(true);
    expect(prosemirrorToText(plain)).toContain("最后一条");
    expect(JSON.stringify(plain)).toContain("codeBlock");
    for (const exported of [
      docToMarkdown(plain),
      docToMarkdownFidelity(plain),
      documentToHtml(plain.content),
    ]) {
      expect(exported).toContain(source);
      expect(exported).toContain("最后一条");
    }
    expect(documentToHtml(plain.content)).not.toContain("<test>");
    expect(readBlocks(plain, 0, 0, "original").blocks.length).toBeGreaterThan(
      4,
    );
    const found = searchableBlocks(doc).find((b) =>
      b.text.includes("最后一条"),
    )!;
    expect(
      decorateMatches(doc, {
        doc,
        matches: [{ blockId: found.id, start: 0, end: 4, snippet: found.text }],
        current: 0,
      })
        .find()
        .some((d) => d.from === 0 && d.spec.reveal),
    ).toBe(true);
    expect(undo(current, (tr) => (current = current.apply(tr)))).toBe(true);
    expect(current.doc.eq(state.doc)).toBe(true);
  });
  it.each([true, false])(
    "styles only the imported speakers and their prompts (zh %s)",
    (zh) => {
      const card = schema.nodeFromJSON(conversationCard(conversation, zh));
      const doc = schema.node("doc", null, [card]);
      const parts = chatTurns(card);
      expect(parts.map((x) => x.part)).toEqual([
        "user",
        "prompt",
        "assistant",
        "separator",
        "user",
        "prompt",
        "assistant",
      ]);
      expect(
        parts
          .filter((x) => x.part === "prompt")
          .map((x) => doc.nodeAt(x.from)?.textContent),
      ).toEqual(["问题", "再举例"]);
      for (const { from, to } of parts)
        expect(doc.nodeAt(from)?.nodeSize).toBe(to - from);
    },
  );
  it("copies exactly one turn, excluding speaker names and inter-turn rules", () => {
    const card = schema.nodeFromJSON(
      conversationCard(
        {
          ...conversation,
          turns: [
            { role: "user", body: "First paragraph\n\n- One\n- Two" },
            {
              role: "assistant",
              body: "**Hello**\n\n### Details\n\nMore text",
            },
            { role: "assistant", body: "A follow-up" },
            { role: "user", body: "Next question" },
          ],
        },
        false,
      ),
    );
    const doc = schema.node("doc", null, [paragraph("intro", "intro"), card]);
    const offset = doc.firstChild!.nodeSize;
    const parts = chatTurns(card);
    const messages = parts.flatMap(({ to, bodySize }) => {
      if (!bodySize) return [];
      const content = doc
        .slice(offset + to, offset + to + bodySize)
        .content.toJSON();
      return [docToMarkdownFidelity({ type: "doc", content })];
    });
    expect(parts.filter((p) => p.part === "prompt")).toHaveLength(3);
    expect(messages).toEqual([
      expect.stringMatching(/First paragraph[\s\S]*One[\s\S]*Two/),
      expect.stringMatching(/Hello[\s\S]*Details[\s\S]*More text/),
      "A follow-up",
      "Next question",
    ]);
    expect(messages.join("")).not.toMatch(/ChatGPT|You|intro|---/);
  });
  it("keeps a loose ordered list together and restarts after prose and speakers", () => {
    const block = conversationCard(
      {
        ...conversation,
        turns: [
          {
            role: "assistant",
            body: "1. First\n\n2. Second\n\n3. Third\n\nNew paragraph\n\n1. Restart",
          },
          { role: "user", body: "1. New question" },
        ],
      },
      false,
    );
    const lists = block.content?.filter((x) => x.type === "orderedList");
    expect(lists?.map((x) => x.content?.length)).toEqual([3, 1, 1]);
    schema.nodeFromJSON(block).check();
  });
  it("refuses stale links and oversized conversations without truncating", () => {
    const { state, target } = paste("前后", 2, source);
    const changed = state.apply(state.tr.insertText("x", target.from + 1));
    expect(
      replacePostLink(changed, target, conversationCard(conversation, true)),
    ).toBeNull();
    expect(() =>
      conversationCard(
        {
          ...conversation,
          turns: [{ role: "assistant", body: "文".repeat(680000) }],
        },
        true,
      ),
    ).toThrow("large");
    expect(state.doc.textContent).toContain("前" + source + "后");
  });
});

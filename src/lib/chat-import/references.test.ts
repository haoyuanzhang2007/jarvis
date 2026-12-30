import { describe, it, expect, vi } from "vitest";
import { readPasted } from "@/components/chat-import/reader";
import { conversationFromJSON, conversationFromText } from "./transcript";
import { conversationsFromHTML } from "./html";
import { readConversations, jsonScanner } from "./archive";
import { withReferences, webLink } from "./references";
import { conversationDoc } from "./document";

const cite = "\uE200cite\uE202turn1search1\uE202turn1search2\uE201";
const chip =
  '\uE200entity\uE202["city","杭州","hidden location context"]\uE201';
const ref = {
  type: "grouped_webpages",
  matched_text: cite,
  items: [
    {
      title: "现场记录",
      url: "https://example.org/field?utm_source=chatgpt.com",
      snippet: "irrelevant snippet",
    },
    { title: "Updated", url: "https://example.org/field" },
    {
      title: "指南 [第二版]",
      url: "https://example.org/manual_(2026)?q=field&utm_campaign=demo",
    },
    {
      title: "hidden reference",
      url: "https://example.org/hidden",
      is_hidden: true,
    },
    { title: "secret", url: "https://a:b@example.invalid/x" },
    { title: "unsupported", url: "file:///local/test" },
  ],
};
const answer = {
  author: { role: "assistant" },
  channel: "final",
  content: {
    content_type: "text",
    parts: [
      chip + "的样本。" + cite + "。",
      { text: "hidden part", is_hidden: true },
      { text: "hidden channel", channel: "analysis" },
    ],
  },
  metadata: {
    content_references: [
      ref,
      {
        type: "webpage",
        matched_text: "\uE200cite\uE202unused\uE201",
        url: "https://example.org/unused",
      },
      { type: "file", matched_text: cite, url: "https://example.org/local" },
      {
        ...ref,
        is_reasoning: true,
        items: [{ title: "hidden", url: "https://example.org/private" }],
      },
    ],
    search_result_groups: [{ url: "https://example.org/history" }],
  },
};
const messages = [
  { role: "user", content: "哪一站？" },
  { role: "tool", content: "hidden action" },
  answer,
];
const body =
  "杭州的样本。[现场记录](https://example.org/field) [指南 ［第二版］](https://example.org/manual_%282026%29?q=field)。";

describe("visible references from chat exports", () => {
  it("keeps only explicitly referenced public web links as native link marks without navigation", () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("unexpected request"));
    try {
      const chat = conversationFromJSON({ messages })!;
      expect(chat.turns).toEqual([
        { role: "user", body: "哪一站？" },
        { role: "assistant", body },
      ]);
      const doc = conversationDoc(chat, { zh: true });
      const links = doc.content
        .flatMap((block) => block.content ?? [])
        .flatMap((span) => span.marks ?? [])
        .filter((m) => m.type === "link");
      expect(links.map((m) => m.attrs?.href)).toEqual([
        "https://example.org/field",
        "https://example.org/manual_%282026%29?q=field",
      ]);
      expect(JSON.stringify(doc)).not.toMatch(
        /hidden|private|snippet|utm_|secret|unsupported|unused|history|[\uE200-\uE204]/,
      );
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
  it("handles pretty JSON and a direct array of turns consistently from file, clipboard and split input", async () => {
    const raw = JSON.stringify(messages, null, 2);
    const pasted = await readPasted("w", raw, "");
    const collected: unknown[] = [];
    await readConversations(new File([raw], "conversation.json"), (item) =>
      collected.push(item.turns),
    );
    const parser = jsonScanner((item) => collected.push(item.turns));
    for (const c of raw) parser.write(c);
    parser.finish();
    expect(collected).toEqual([pasted.turns, pasted.turns]);
    expect(pasted.turns[1].body).toBe(body);
  });
  it("does not turn unrenderable exports into unfiltered JSON or executable source", async () => {
    for (const raw of [
      {
        messages: [
          { role: "assistant", channel: "analysis", content: "private text" },
        ],
      },
      [{ role: "tool", content: "hidden" }],
      {
        mapping: {
          first: {
            message: {
              author: { role: "assistant" },
              content: { parts: ["private text"] },
              metadata: { is_hidden: true },
            },
          },
        },
      },
      { conversations: [{ messages: [] }] },
    ])
      await expect(readPasted("w", JSON.stringify(raw), "")).rejects.toThrow(
        "empty",
      );
    const plain = JSON.stringify({ data: [1, 2, 3] });
    expect((await readPasted("w", plain, "")).turns).toEqual([
      { role: "text", body: plain },
    ]);
  });
  it("does not attach a link to a different token or amplify references without a bound", () => {
    expect(
      withReferences("X" + cite, [{ ...ref, matched_text: "unrelated" }], {
        left: 100,
      }),
    ).toBe("X");
    const budget = { left: 100 };
    const repeated = withReferences(cite.repeat(1000), [ref], budget);
    expect(repeated.length).toBeLessThanOrEqual(100);
    expect(repeated).not.toContain("turn1search1");
    expect(
      withReferences(
        "\uE200entity\uE202[]\uE201X\uE200filecite\uE202turn0file1\uE201",
        [],
        { left: 20 },
      ),
    ).toBe("X");
    for (const invalid of [
      "java\nscript:abc",
      "https://a:b@example.org/x",
      "https://example.\norg",
      "//remote",
      null,
    ])
      expect(webLink(invalid)).toBeNull();
  });
  it("uses visible line breaks in preformatted user messages and strips hidden controls in code", () => {
    const html =
      '<div class="whitespace-pre-wrap" data-message-author-role="user">A<br>B<em hidden>Hidden</em><button>Copy</button><script>Hidden()</script></div>' +
      '<article data-turn="assistant"><div data-message-author-role="tool">Hidden</div><p style="display: none !important">Hidden</p>' +
      '<pre><code class="language-py">x=1<span aria-hidden="true">Copy</span></code></pre><p>OK</p></article>';
    expect(conversationsFromHTML(html, true)[0].turns).toEqual([
      { role: "user", body: "A\nB" },
      { role: "assistant", body: "```py\nx=1\n```\n\nOK" },
    ]);
  });
  it("keeps role-like lines in a fence beginning on the same line as a role", () => {
    const result = conversationFromText(
      "You: show syntax\nAssistant: ```txt\nUser: a\nAssistant: b\n```\n你说：谢谢！",
    );
    expect(result.turns).toEqual([
      { role: "user", body: "show syntax" },
      { role: "assistant", body: "```txt\nUser: a\nAssistant: b\n```" },
      { role: "user", body: "谢谢！" },
    ]);
  });
});

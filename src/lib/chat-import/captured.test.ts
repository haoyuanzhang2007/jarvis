import { expect, it, vi } from "vitest";
import { attachPictures, capturedChat } from "./captured";
import { conversationCard } from "./document";
const source =
  "https://chatgpt.com/g/g-p-1-one/c/01234567-89ab-cdef-0123-456789abcdef";
const id = "01234567-1234-4321-abcd-123456789abc";
const raw = {
  phase: "finish",
  title: "ChatGPT - Example",
  rows: [
    { role: "user", html: "<p>how?</p>", slots: [] },
    {
      role: "assistant",
      html:
        '<p>42 <math><annotation encoding="application/x-tex">x^2</annotation></math></p><p>JARVISMEDIA' +
        id +
        '</p><table><tr><td>A</td></tr><tr><td>2.5</td></tr></table><pre data-language="python"><code>x = 1\n\n  y</code></pre>',
      slots: [{ id, kind: "image", alt: "plot" }],
    },
    { role: "user", html: "<p>how?</p>", slots: [] },
    {
      role: "assistant",
      html: '<pre data-language="html-live"><code>&lt;script&gt;</code></pre>',
      slots: [],
    },
  ],
};
it("keeps repeated messages, literal code, math and inline attachment order", async () => {
  const { chat, pictures } = capturedChat(
    { ...raw, images: { [id]: "/9j/AA==" } },
    source,
    true,
  );
  expect(chat.title).toBe("Example");
  expect(chat.turns).toHaveLength(4);
  expect(chat.turns[1].body).toContain("\\(x^2\\)");
  expect(chat.turns[1].body).toContain("x = 1\n\n  y");
  const request = vi.fn(async () => Response.json({ url: "/api/files/img" }));
  vi.stubGlobal("fetch", request);
  try {
    const card = await attachPictures(
      conversationCard(chat, true),
      pictures,
      "w",
      true,
      new AbortController().signal,
    );
    const types = card.content?.map((n) => n.type) ?? [];
    expect(types.indexOf("image")).toBeGreaterThan(0);
    expect(types.indexOf("table")).toBeGreaterThan(types.indexOf("image"));
    expect(types).not.toContain("interactiveVisual");
    expect(JSON.stringify(card)).not.toContain("JARVISMEDIA");
    expect(request).toHaveBeenCalledWith("/api/upload", expect.anything());
  } finally {
    vi.unstubAllGlobals();
  }
});
it("keeps an unavailable attachment at its original position", async () => {
  const { chat, pictures } = capturedChat(raw, source, true);
  const card = await attachPictures(
    conversationCard(chat, true),
    pictures,
    "w",
    true,
    new AbortController().signal,
  );
  expect(card.attrs?.missing).toBe(1);
  expect(JSON.stringify(card)).toContain("plot · 查看原对话");
  expect(capturedChat(raw, source, false).chat.turns[1].unavailable).toEqual([
    "image",
  ]);
});
it("rejects partial, mismatched or non-conversation captures", () => {
  for (const other of [
    { ...raw, phase: "wait" },
    { ...raw, rows: [{ role: "assistant", html: "", slots: [] }] },
    { ...raw, rows: [{ role: "system", html: "A", slots: [] }] },
  ])
    expect(() => capturedChat(other, source, true)).toThrow("incomplete");
  expect(() => capturedChat(raw, "https://example.org/", true)).toThrow(
    "incomplete",
  );
});

it("restores two observed numeric states inside one rendered answer", () => {
  const state = (x: string, y: string) =>
    [
      "Choose A?Choose B?",
      "One",
      x,
      "Two",
      y,
      "Total:",
      "\\[ O=" + x + "X+" + y + "Y \\]",
    ].join("\n");
  const widget = {
    id,
    first: state("0.75", "0.25"),
    second: state("0.25", "0.75"),
  };
  const { chat } = capturedChat(
    {
      phase: "finish",
      rows: [
        {
          role: "assistant",
          html: "<p>before</p><p>JARVISCHOICE" + id + "</p><p>after</p>",
          slots: [],
          widgets: [widget],
        },
      ],
    },
    source,
    true,
  );
  const card = conversationCard(chat, true);
  const toggle = card.content?.find((n) => n.type === "interactiveVisual");
  expect(toggle?.attrs?.kind).toBe("html");
  expect(toggle?.attrs?.source).toContain("width:75%");
  expect(toggle?.attrs?.source).toContain("width:25%");
  expect(JSON.stringify(card)).not.toContain("JARVISCHOICE");
  const reversed = {
    ...widget,
    initial: 1,
    first: widget.second,
    second: widget.first,
  };
  const replay = capturedChat(
    {
      phase: "finish",
      rows: [
        {
          role: "assistant",
          html: "<p>JARVISCHOICE" + id + "</p>",
          slots: [],
          widgets: [reversed],
        },
      ],
    },
    source,
    true,
  );
  const same = conversationCard(replay.chat, true).content?.find(
    (n) => n.type === "interactiveVisual",
  );
  expect(same?.attrs?.source).toBe(toggle?.attrs?.source);
});

it("attaches a late virtualized answer to its original question", () => {
  const rows = [
    ["user", "q1", 0],
    ["user", "q2", 1],
    ["assistant", "a2", 1],
    ["assistant", "a1", 0],
  ].map(([role, html, group]) => ({ role, html, group, slots: [] }));
  const { chat } = capturedChat({ phase: "finish", rows }, source, true);
  expect(chat.turns.map((t) => t.body)).toEqual(["q1", "a1", "q2", "a2"]);
});

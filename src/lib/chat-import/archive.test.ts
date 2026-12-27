import { describe, it, expect, vi } from "vitest";
import JSZip from "jszip";
import { type Conversation } from "./transcript";
import {
  readConversations,
  createImportSession,
  jsonScanner,
  type ImportReply,
} from "./archive";

const thread = (title: string, body = title + " 🌊") => ({
  title,
  messages: [{ role: "user", content: body }],
});
const prefix = thread("first", '南山 🏕 "记录" '.repeat(3800));
const records = [
  prefix,
  { conversations: [thread("second"), thread("third ⚙️")] },
  thread("第四条"),
];
const raw = "\uFEFF \n" + JSON.stringify(records, null, 2);

async function verifyPicks(file: File) {
  const items: {
    title: string;
    slot: Parameters<typeof readConversations>[2];
  }[] = [];
  await readConversations(file, (value, slot) =>
    items.push({ title: value.title, slot }),
  );
  expect(items.map((item) => item.title)).toEqual([
    "first",
    "second",
    "third ⚙️",
    "第四条",
  ]);
  for (const i of [2, 3, 1, 0]) {
    const selected: Conversation[] = [];
    await readConversations(file, (item) => selected.push(item), items[i].slot);
    expect(selected).toHaveLength(1);
    expect(selected[0].title).toBe(items[i].title);
    expect(
      selected[0].turns[0].body ===
        (i ? items[i].title + " 🌊" : prefix.messages[0].content.trim()),
    ).toBe(true);
  }
}

describe("selecting a conversation outside the in-memory cache", () => {
  it("uses byte ranges across UTF-8 chunks, BOM, escaped quotes and nested conversation groups", async () => {
    const file = new File([raw], "conversations.json");
    const stream = vi.spyOn(file, "stream");
    const slice = vi.spyOn(file, "slice");
    await verifyPicks(file);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(slice).toHaveBeenCalledTimes(4);
    const [start, end] = slice.mock.calls[0];
    expect(start).toBeGreaterThan(65536);
    expect(end! - start!).toBeLessThan(1024);
  });
  it("reads the correct ZIP member even if object ordinals repeat across members", async () => {
    const zip = new JSZip();
    const encoder = new TextEncoder();
    zip.file(
      "ignored/chat.html",
      "<article data-turn='assistant'>Unrelated</article>",
    );
    zip.file(
      "data/conversations-0.json",
      encoder.encode("\uFEFF" + JSON.stringify(records.slice(0, 2))),
    );
    zip.file(
      "data/conversations-1.json",
      encoder.encode(JSON.stringify(records.slice(2))),
    );
    const file = new File(
      [
        await zip.generateAsync({
          type: "arraybuffer",
          compression: "DEFLATE",
        }),
      ],
      "export.zip",
    );
    await verifyPicks(file);
  });
  it("keeps precise UTF-8 positions when a scan is split between both halves of a pair", () => {
    const small =
      "\uFEFF[\n" +
      JSON.stringify(thread("🌊")) +
      ",\n" +
      JSON.stringify(thread("中文")) +
      "]";
    const bytes = new TextEncoder().encode(small),
      names: string[] = [];
    const scan = jsonScanner((_, part) => {
      const data = bytes.slice(part!.start, part!.end);
      const entry = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(data),
      );
      names.push(entry.title);
    });
    for (let i = 0; i < small.length; i++) scan.write(small[i]);
    scan.finish();
    expect(names).toEqual(["🌊", "中文"]);
  });
  it("discards partially scanned messages after a truncated file or dangling separator", async () => {
    for (const end of ["", ",]", ","]) {
      const received: ImportReply[] = [];
      const session = createImportSession((value) => received.push(value));
      const file = new File(
        ["[" + JSON.stringify(thread("Private")) + end],
        "invalid.json",
      );
      await session({ type: "read", file });
      await session({ type: "pick", id: 0 });
      expect(received).toEqual([
        { type: "error", issue: "format" },
        { type: "error", issue: "empty" },
      ]);
    }
  });
  it("keeps stale worker results and private location data out of the next list", async () => {
    const replies: ImportReply[] = [];
    const session = createImportSession((reply) => replies.push(reply));
    const first = new File([raw], "old.json");
    const second = new File(
      [JSON.stringify([thread("current"), thread("next")])],
      "new.json",
    );
    const old = session({ type: "read", file: first });
    await session({ type: "read", file: second });
    await old;
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatchObject({
      type: "list",
      entries: [{ title: "current" }, { title: "next" }],
    });
    expect(JSON.stringify(replies)).not.toMatch(
      /new\.json|\.range|location|old\.json/,
    );
    await session({ type: "pick", id: 2 });
    expect(replies.at(-1)).toEqual({ type: "error", issue: "empty" });
    await session({ type: "pick", id: 1 });
    expect(replies.at(-1)).toMatchObject({
      type: "result",
      conversation: { title: "next" },
    });
  });
});

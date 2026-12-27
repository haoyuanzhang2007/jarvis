import { describe, expect, it } from "vitest";
import { consumeChat } from "./chat-stream";
import { nativeSelection, type AgentStreamEvent } from "./agent-changes";

function split(text: string, type = "application/x-ndjson; charset=utf-8") {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
      controller.close();
    },
  }), { headers: { "content-type": type } });
}

describe("agent response stream", () => {
  it("keeps split multibyte characters and separates the answer from trusted receipts", async () => {
    const frames = [
      { type: "activity", event: { name: "edit_page", state: "started" } },
      { type: "text", delta: '中文 ✍️\n{"type":"change"}' },
      { type: "change", change: { id: "saved", tool: "edit_page", label: "笔记" } },
      { type: "end" },
    ];
    const received: AgentStreamEvent[] = [];
    await consumeChat(split(frames.map(f => JSON.stringify(f)).join("\n")), f => received.push(f));
    expect(received).toEqual(frames);
  });
  it("signals an interrupted stream even if one change has already been written", async () => {
    const received: AgentStreamEvent[] = [];
    await expect(consumeChat(split('{"type":"change","change":{"id":"saved"}}\n'), f => received.push(f))).rejects.toThrow("interrupted");
    expect(received).toHaveLength(1);
  });
  it("never parses an ordinary model response as tool events", async () => {
    const received: AgentStreamEvent[] = [];
    const text = '{"type":"change","change":{"id":"pretend"}}';
    await consumeChat(split(text, "text/plain"), f => received.push(f));
    expect(received.every(f => f.type === "text")).toBe(true);
  });
});

describe("native selections", () => {
  it("accepts only bounded, path-free display metadata and de-duplicates grants", () => {
    const item = { handle: "a".repeat(64), name: "笔记.md", size: 32 };
    const payload = { files: [
      { ...item, path: "/Users/person/private" }, item, { ...item, name: "/tmp/file.txt", handle: "b".repeat(64) },
      { ...item, size: 1_048_577, handle: "c".repeat(64) }, { ...item, handle: "../../draft" },
    ] };
    expect(nativeSelection(payload)).toEqual({ files: [item], skipped: true });
  });
});

import { getSchema, type EditorEvents } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState } from "@tiptap/pm/state";
import { afterEach, expect, it, vi } from "vitest";
import { Bookmark } from "./extensions/bookmark";
import { BlockIds } from "./extensions/block-ids";
import { choosePaste, pasteLink } from "./paste-link";
import { changeLinkStyle } from "./link-block";
import { prepareBookmarkPreview, readBookmarkPreview, takeBookmarkPreview } from "./bookmark-preview";

const schema = getSchema([StarterKit, BlockIds, Bookmark]);
const url = "https://example.org/one#here";
const destination = { workspaceId: "ws", pageId: "page" };

afterEach(() => vi.unstubAllGlobals());

it("only queues the exact locally created bookmark, once, never a reloaded copy", () => {
  const state = EditorState.create({ schema });
  const { tr, match } = pasteLink(state, url)!;
  const pasted = state.apply(tr);
  const pick = choosePaste(pasted, { ...match, doc: pasted.doc }, "bookmark")!;
  const next = pasted.apply(pick);
  const node = next.doc.firstChild!;
  const event = { transaction: pick, nextState: next };
  prepareBookmarkPreview(event as EditorEvents["beforeTransaction"]);
  expect(takeBookmarkPreview(schema.nodeFromJSON(node.toJSON()))).toBe(false);
  expect(takeBookmarkPreview(node)).toBe(true);
  expect(takeBookmarkPreview(node)).toBe(false);
  const change = changeLinkStyle(next, 0, url, "https://jarvis.local", "embed")!;
  const changed = next.apply(change);
  prepareBookmarkPreview({ transaction: change, nextState: changed } as EditorEvents["beforeTransaction"]);
  expect(takeBookmarkPreview(changed.doc.firstChild!)).toBe(true);
});

it("emits text as it arrives, decodes split UTF-8 and accepts only local workspace files", async () => {
  let send!: ReadableStreamDefaultController;
  const stream = new ReadableStream({
    start(controller) {
      send = controller;
    },
  });
  const fetcher = vi.fn(async () => new Response(stream));
  vi.stubGlobal("fetch", fetcher);
  const show = vi.fn(),
    controller = new AbortController();
  const preview = readBookmarkPreview(url, destination, controller.signal, show);
  const bytes = new TextEncoder().encode('{"title":"示例页","description":"阅读摘要"}\n');
  for (const byte of bytes) send.enqueue(Uint8Array.of(byte));
  await vi.waitFor(() => expect(show).toHaveBeenCalledWith({ title: "示例页", description: "阅读摘要" }));
  send.enqueue(
    new TextEncoder().encode('{"icon":"/api/files/ws/a.webp","image":"/api/files/other/p.webp"}\n'),
  );
  send.close();
  await expect(preview).resolves.toEqual({
    title: "示例页",
    description: "阅读摘要",
    icon: "/api/files/ws/a.webp",
  });
  expect(fetcher).toHaveBeenCalledOnce();
});

it("discards a late preview after cancellation", async () => {
  vi.stubGlobal("fetch", () => new Response('{"title":"Late"}\n'));
  const show = vi.fn(),
    controller = new AbortController();
  const preview = readBookmarkPreview(url, destination, controller.signal, show);
  controller.abort();
  await expect(preview).rejects.toMatchObject({ name: "AbortError" });
  expect(show).not.toHaveBeenCalled();
});

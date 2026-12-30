import { createContentComponent, type ReactRenderer } from "@tiptap/react";
import { describe, expect, it, vi } from "vitest";
import { documentPortals } from "./document-portals";

// createPortal validates a container's DOM node type. No real document is
// needed to compare the two stores, since neither mounts the React tree.
function renderer(text: string) {
  return { element: { nodeType: 1 }, reactElement: text } as unknown as ReactRenderer;
}

describe.each([
  ["Tiptap", createContentComponent],
  ["desktop", documentPortals],
] as const)("%s document portals", (_name, createStore) => {
  it("publishes a stable snapshot immediately and batches subscriber calls", async () => {
    const store = createStore();
    const empty = store.getServerSnapshot();
    const notify = vi.fn();
    const stop = store.subscribe(notify);
    store.setRenderer("31", renderer("A"));
    store.setRenderer("15", renderer("B"));
    const first = store.getSnapshot();
    expect(store.getServerSnapshot()).toBe(first);
    expect(Object.keys(empty)).toEqual([]);
    expect(Object.values(first).map(p => [p.key, p.children])).toEqual([["15", "B"], ["31", "A"]]);
    store.setRenderer("31", renderer("C"));
    expect(store.getSnapshot()["15"]).toBe(first["15"]);
    expect(store.getSnapshot()["31"].children).toBe("C");
    expect(first["31"].children).toBe("A");
    expect(notify).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(notify).toHaveBeenCalledTimes(1);
    store.removeRenderer("31");
    stop();
    await Promise.resolve();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(Object.keys(store.getSnapshot())).toEqual(["15"]);
    expect(Object.keys(first)).toEqual(["15", "31"]);
  });

  it("keeps prior reads intact across a batch mount and unmount", () => {
    const store = createStore();
    for (let i = 0; i < 500; i++) store.setRenderer(String(i), renderer(String(i)));
    const full = store.getSnapshot();
    for (let i = 0; i < 500; i++) store.removeRenderer(String(i));
    expect(Object.keys(full)).toHaveLength(500);
    expect(Object.keys(store.getSnapshot())).toHaveLength(0);
  });
});

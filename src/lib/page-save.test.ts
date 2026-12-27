import { expect, it, vi } from "vitest";
import { contentHashOf } from "./page-snapshots";
import { markPagesCommitted, localEditTime, subscribeLocalEdits } from "./page-commits";
import { pageSaveSnapshot, saveInOrder, staleDesktopPage, waitForPageSave } from "./page-save";

it("holds a second save for the same page until its first write finishes", async () => {
  let release!: (ok: boolean) => void;
  const first = saveInOrder("a", () => new Promise<boolean>(resolve => { release = resolve; }));
  const second = vi.fn(async () => true);
  const done = saveInOrder("a", second);
  await expect(saveInOrder("b", async () => true)).resolves.toBe(true);
  expect(second).not.toHaveBeenCalled();
  release(true);
  await expect(first).resolves.toBe(true);
  await expect(done).resolves.toBe(true);
  expect(second).toHaveBeenCalledOnce();
});

it("does not let an earlier failed write prevent a retry", async () => {
  const failed = saveInOrder("retry", async () => { throw new Error("offline"); });
  const retried = saveInOrder("retry", async () => true);
  await expect(failed).rejects.toThrow("offline");
  await expect(retried).resolves.toBe(true);
});

it("defers reopening a row until the last queued edit has been saved", async () => {
  let release!: (ok: boolean) => void;
  const first = saveInOrder("row", () => new Promise<boolean>(resolve => { release = resolve; }));
  const events: string[] = [];
  const second = saveInOrder("row", async () => { events.push("write"); return true; });
  const read = waitForPageSave("row").then(() => events.push("read"));
  await waitForPageSave("other");
  expect(events).toEqual([]);
  release(true);
  await Promise.all([first, second, read]);
  expect(events).toEqual(["write", "read"]);
});

it("checks only stale or still saving local pages on history navigation", async () => {
  let finish!: (success: boolean) => void;
  const write = saveInOrder("history", () => new Promise<boolean>(resolve => { finish = resolve; }));
  expect(staleDesktopPage("history", 200)).toBe(true);
  expect(staleDesktopPage("other", 100)).toBe(false);
  markPagesCommitted(["history"], 210);
  finish(true);
  await write;
  expect(staleDesktopPage("history", 209)).toBe(true);
  expect(staleDesktopPage("history", 210)).toBe(true);
  expect(staleDesktopPage("history", 211)).toBe(false);
});

it("publishes only the confirmed local edit time and does not attribute remote writes to this user", () => {
  const notify = vi.fn();
  const stop = subscribeLocalEdits(notify);
  markPagesCommitted(["remote"], 800);
  expect(localEditTime("remote")).toBeUndefined();
  expect(notify).not.toHaveBeenCalled();
  const stamp = new Date(900).toISOString();
  markPagesCommitted(["mine"], 940, stamp);
  expect(notify).toHaveBeenCalledOnce();
  expect(localEditTime("mine")).toBe(stamp);
  stop();
  markPagesCommitted(["other"], 950, new Date(945).toISOString());
  expect(notify).toHaveBeenCalledOnce();
  expect(localEditTime("mine")).toBe(stamp);
});

it("includes another write enqueued after a return navigation began", async () => {
  let finish!: () => void;
  const events: string[] = [];
  void saveInOrder("again", () => new Promise<boolean>(resolve => { finish = () => resolve(true); }));
  const back = waitForPageSave("again").then(() => events.push("read"));
  const write = saveInOrder("again", async () => { await Promise.resolve(); events.push("last"); return true; });
  finish();
  await Promise.all([write, back]);
  expect(events).toEqual(["last", "read"]);
});

it("keeps consecutive editor saves and AI selections on the same persisted revision", () => {
  const block = {
    type: "paragraph", attrs: { id: "a", blockColor: null },
    content: [{ type: "text", text: "一", marks: [{ type: "link", attrs: { href: "javascript:void(0)" } }] }],
  };
  const editor = JSON.stringify({ type: "doc", attrs: { id: null }, content: [block] });
  const stored = { content: [{ ...block, content: [{ type: "text", text: "一", marks: [{ type: "link", attrs: {} }] }] }], type: "doc" };
  const first = pageSaveSnapshot(editor);
  if (!first.ok) throw new Error(first.error);
  expect(contentHashOf(JSON.parse(first.payload))).toEqual(contentHashOf(stored));
  expect(contentHashOf(JSON.parse(editor))).not.toEqual(contentHashOf(stored));
  expect(pageSaveSnapshot(first.payload)).toEqual(first);
  expect(pageSaveSnapshot(editor.replace("一", "二"))).not.toEqual(first);
  expect(pageSaveSnapshot("not a document").ok).toBe(false);
});

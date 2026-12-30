import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { liveEditors, lockedEditors, type LiveDocument } from "@/lib/live-pages";
import { readyToReload, refreshIfStaying, reloadAfterSaving } from "@/lib/editor-reload";
import { trackRowWrite } from "@/lib/row-sync";
import { editorTool, EditorTools } from "./tool-recovery";

const flush = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/live-pages", () => ({
  flushLivePages: flush,
  liveEditors: new Map(),
  lockedEditors: new Set(),
}));

function register(id = "main") {
  const doc = {
    editor: { isDestroyed: false, view: { composing: false } },
    pending: vi.fn(() => false),
  };
  liveEditors.set(id, doc as unknown as LiveDocument);
  return doc;
}

describe("reloading after an interrupted editor tool download", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    flush.mockReset();
    liveEditors.clear();
    lockedEditors.clear();
  });

  it("does not add a wrapper, notice or placeholder to an ordinary page", () => {
    const html = renderToStaticMarkup(
      <EditorTools locale="zh" pageId="main" allowReload><p>原文</p></EditorTools>,
    );
    expect(html).toBe("<p>原文</p>");
  });

  it("defers an optional tool, retries a missing chunk and reuses its successful load", async () => {
    const load = vi.fn(async () => () => null).mockRejectedValueOnce(new Error("offline"));
    const Tool = editorTool(load);
    expect(renderToStaticMarkup(<Tool />)).toBe("");
    expect(load).not.toHaveBeenCalled();
    expect(await Tool.preload()).toBe(false);
    expect(await Promise.all([Tool.preload(), Tool.preload()])).toEqual([true, true]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("requires a registered editor and successful flush", async () => {
    expect(await readyToReload("main")).toBe(false);
    expect(flush).not.toHaveBeenCalled();
    register();
    flush.mockResolvedValueOnce(false);
    expect(await readyToReload("main")).toBe(false);
    flush.mockRejectedValueOnce(new Error("write failed"));
    expect(await readyToReload("main")).toBe(false);
    expect(await readyToReload("main")).toBe(true);
  });

  it("keeps the window if a second pane changes while saving", async () => {
    register();
    const peek = register("peek");
    const ready = readyToReload("main");
    peek.pending.mockReturnValue(true);
    expect(await ready).toBe(false);
    peek.pending.mockReturnValue(false);
    peek.editor.view.composing = true;
    expect(await readyToReload("main")).toBe(false);
    peek.editor.view.composing = false;
    lockedEditors.add("peek");
    expect(await readyToReload("main")).toBe(false);
  });

  it("does not reload a different document after navigation or remount", async () => {
    register();
    const ready = readyToReload("main");
    const replacement = register();
    expect(await ready).toBe(false);
    replacement.editor.isDestroyed = true;
    expect(await readyToReload("main")).toBe(false);
  });

  it("waits for a view resize started during an editor flush and stays on failure", async () => {
    const location = { href: "/w/table", reload: vi.fn() };
    vi.stubGlobal("window", { location });
    for (const ok of [false, true]) {
      const width = Promise.withResolvers<{ error: string } | { ok: true }>();
      flush.mockImplementationOnce(async () => {
        trackRowWrite(width.promise);
        return true;
      });
      const pending = reloadAfterSaving();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(location.reload).not.toHaveBeenCalled();
      width.resolve(ok ? { ok: true } : { error: "Read only" });
      expect(await pending).toBe(ok);
    }
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it("refreshes a saved title only if no navigation will update the sidebar", async () => {
    const location = { href: "/w/main", reload: vi.fn() };
    vi.stubGlobal("window", { location });
    register();
    const refresh = vi.fn();
    refreshIfStaying(refresh);
    expect(refresh).toHaveBeenCalledOnce();
    for (const saved of [true, false]) {
      refresh.mockClear();
      flush.mockImplementationOnce(async () => {
        refreshIfStaying(refresh);
        expect(refresh).not.toHaveBeenCalled();
        return saved;
      });
      expect(await reloadAfterSaving()).toBe(saved);
      await Promise.resolve(); // the sidebar subscribes during the flush
      expect(refresh).toHaveBeenCalledTimes(saved ? 0 : 1);
    }
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it("combines menu and keyboard requests and never reloads after a failed save", async () => {
    const location = { href: "/w/main", reload: vi.fn() };
    vi.stubGlobal("window", { location });
    register();
    expect(await Promise.all([reloadAfterSaving(), reloadAfterSaving("main")])).toEqual([true, true]);
    expect(flush).toHaveBeenCalledOnce();
    expect(location.reload).toHaveBeenCalledOnce();
    flush.mockResolvedValueOnce(false);
    expect(await reloadAfterSaving()).toBe(false);
    const pending = reloadAfterSaving();
    location.href = "/w/next";
    expect(await pending).toBe(false);
    expect(location.reload).toHaveBeenCalledOnce();
  });
});

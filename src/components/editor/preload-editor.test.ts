import { afterEach, describe, expect, it, vi } from "vitest";

const stubs = vi.hoisted(() => ({
  editor: vi.fn(),
  controls: vi.fn(async () => []),
  discussions: vi.fn(async () => true),
}));

vi.mock("./page-editor", () => ({ PageEditor: stubs.editor, preloadEditingTools: stubs.controls }));
vi.mock("../deferred-comment-panel", () => ({ preloadDesktopDiscussions: stubs.discussions }));
vi.mock("../page-title", () => ({}));
vi.mock("../version-history", () => ({}));
vi.mock("../deferred-backlinks", () => ({}));
vi.mock("../discussions/display", () => ({}));
vi.mock("../discussions/document", () => ({}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.resetModules();
});

describe("editor code preloading", () => {
  it("prepares the desktop controls once without creating a document view", async () => {
    vi.stubGlobal("isTauri", true);
    vi.stubGlobal("navigator", {});
    const { preloadEditor, loadedEditor } = await import("./preload-editor");
    const first = preloadEditor();
    expect(preloadEditor()).toBe(first);
    await first;
    await preloadEditor();
    expect(stubs.controls).toHaveBeenCalledTimes(1);
    expect(stubs.discussions).toHaveBeenCalledTimes(1);
    expect(stubs.editor).not.toHaveBeenCalled();
    expect(loadedEditor()).toBe(stubs.editor);
  });

  it("keeps optional tools out of web hover preloading", async () => {
    vi.stubGlobal("isTauri", false);
    vi.stubGlobal("navigator", {});
    const { preloadEditor, loadedEditor } = await import("./preload-editor");
    await preloadEditor();
    expect(stubs.controls).not.toHaveBeenCalled();
    expect(stubs.discussions).not.toHaveBeenCalled();
    expect(loadedEditor()).toBe(stubs.editor);
  });

  it("respects data saver even in a desktop webview", async () => {
    vi.stubGlobal("isTauri", true);
    vi.stubGlobal("navigator", { connection: { saveData: true } });
    const { preloadEditor, loadedEditor } = await import("./preload-editor");
    expect(preloadEditor()).toBeUndefined();
    expect(loadedEditor()).toBeUndefined();
    expect(stubs.controls).not.toHaveBeenCalled();
    expect(stubs.discussions).not.toHaveBeenCalled();
  });
});

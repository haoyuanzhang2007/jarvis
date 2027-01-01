import { describe, expect, it, vi } from "vitest";
import { flushTitles, pageTitleSave, registerTitle, titlesSaved } from "./page-title-save";

describe("page title editing", () => {
  it("serializes rapid renames against the acknowledged title and shares a blur with reload", async () => {
    const writer = pageTitleSave("Old");
    const first = Promise.withResolvers<boolean>();
    const rename = vi.fn<(old: string, next: string) => Promise<boolean>>().mockResolvedValue(true)
      .mockImplementationOnce(() => first.promise);
    const dispose = registerTitle(writer, () => writer.save(rename));
    try {
      writer.edit("First");
      const blur = writer.save(rename);
      const reload = flushTitles();
      writer.edit("Second");
      const later = writer.save(rename);
      expect(titlesSaved()).toBe(false);
      await Promise.resolve();
      expect(rename.mock.calls).toEqual([["Old", "First"]]);
      expect(writer.receive("Old")).toBe(false);
      first.resolve(true);
      expect(await Promise.all([blur, reload, later])).toEqual([true, true, true]);
      expect(rename.mock.calls).toEqual([["Old", "First"], ["First", "Second"]]);
      expect(writer.current()).toBe("Second");
      expect(titlesSaved()).toBe(true);
    } finally {
      dispose();
    }
  });

  it("doesn't adopt a newer conflict guard while the local title is dirty", async () => {
    const writer = pageTitleSave("Before");
    const rename = vi.fn<(old: string, next: string) => Promise<boolean>>().mockResolvedValue(false);
    writer.edit("Draft");
    expect(writer.receive("Concurrent")).toBe(false);
    expect(await writer.save(rename)).toBe(false);
    expect(writer.dirty()).toBe(true);
    expect(writer.current()).toBe("Before");
    expect(rename.mock.calls).toEqual([["Before", "Draft"]]);
    writer.edit("Concurrent");
    expect(writer.receive("Concurrent")).toBe(true);
    expect(writer.dirty()).toBe(false);
  });

  it("doesn't release a reload if the title changes while waiting for its write", async () => {
    const writer = pageTitleSave("Old");
    const rename = vi.fn(async () => true);
    const dispose = registerTitle(writer, () => writer.save(rename));
    try {
      writer.edit("First");
      const flushing = flushTitles();
      writer.edit("Later");
      expect(await flushing).toBe(true);
      expect(titlesSaved()).toBe(false);
      expect(await flushTitles()).toBe(true);
      expect(titlesSaved()).toBe(true);
      expect(rename).toHaveBeenCalledTimes(2);
    } finally {
      dispose();
    }
  });

  it("keeps a failed rename for retry, and never writes a blank or unchanged name", async () => {
    const writer = pageTitleSave("Untitled");
    const rename = vi.fn(async () => true);
    for (const text of ["  ", "Untitled"]) {
      writer.edit(text);
      expect(await writer.save(rename)).toBe(true);
    }
    expect(rename).not.toHaveBeenCalled();
    rename.mockRejectedValueOnce(new Error("offline"));
    writer.edit("Actual");
    expect(await writer.save(rename)).toBe(false);
    expect(writer.dirty()).toBe(true);
    expect(await writer.save(rename)).toBe(true);
    expect(writer.current()).toBe("Actual");
    expect(writer.dirty()).toBe(false);
  });
});

describe("saving a focused title", () => {
  function field() {
    vi.useFakeTimers();
    const writer = pageTitleSave("旧标题");
    const rename = vi.fn<(old: string, next: string) => Promise<boolean>>().mockResolvedValue(true);
    const dispose = registerTitle(writer, () => writer.save(rename));
    return {writer, rename, dispose};
  }

  it("does not save pinyin even if the user pauses, then saves one confirmed name", async () => {
    const {writer, rename, dispose} = field();
    try {
      writer.edit("新");
      await vi.advanceTimersByTimeAsync(400);
      writer.composition(true);
      writer.edit("新biao'ti");
      await vi.advanceTimersByTimeAsync(2200);
      expect(await flushTitles()).toBe(false);
      expect(writer.receive("旧标题")).toBe(false);
      expect(rename).not.toHaveBeenCalled();
      writer.composition(false);
      writer.edit("新标");
      await vi.advanceTimersByTimeAsync(400);
      writer.edit("新标题");
      await vi.advanceTimersByTimeAsync(599);
      expect(rename).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(rename.mock.calls).toEqual([["旧标题", "新标题"]]);
      expect(titlesSaved()).toBe(true);
      expect(await flushTitles()).toBe(true);
      expect(rename).toHaveBeenCalledTimes(1);
    } finally { dispose(); vi.useRealTimers(); }
  });

  it.each([true, false])("flushes only committed words on unmount (marked text %s)", async marked => {
    const {writer, rename, dispose} = field();
    try {
      writer.edit("已确认");
      if (marked) {
        writer.composition(true);
        writer.edit("已确认hou");
      }
      dispose();
      await vi.advanceTimersByTimeAsync(0);
      expect(rename.mock.calls).toEqual([["旧标题","已确认"]]);
      await vi.advanceTimersByTimeAsync(1500);
      expect(rename).toHaveBeenCalledTimes(1);
      expect(titlesSaved()).toBe(true);
    } finally { dispose(); vi.useRealTimers(); }
  });

  it("keeps a blank field editable during a pause and never retries a failed idle save on close", async () => {
    const {writer, rename, dispose} = field();
    try {
      writer.edit("   ");
      await vi.advanceTimersByTimeAsync(2000);
      expect(rename).not.toHaveBeenCalled();
      expect(writer.dirty()).toBe(true);
      rename.mockResolvedValue(false);
      writer.edit("保留草稿");
      await vi.advanceTimersByTimeAsync(900);
      expect(writer.dirty()).toBe(true);
      writer.composition(true);
      dispose();
      await vi.advanceTimersByTimeAsync(1500);
      expect(rename).toHaveBeenCalledTimes(1);
    } finally { dispose(); vi.useRealTimers(); }
  });
});

import { describe, expect, it } from "vitest";
import {
  DRAFT_MAX_AGE_MS,
  clearDraft,
  clearMatchingDraft,
  draftKey,
  keepLocalVersion,
  localVersions,
  readDraft,
  writeDraft,
  type DraftStorage,
} from "./draft-store";

function memory(): DraftStorage & Pick<Storage, "length" | "key"> & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
}

describe("draft-store", () => {
  it("keeps the full rich versions apart from autosaves, pages and workspaces", () => {
    const storage = memory();
    const first = JSON.stringify({ type: "doc", content: [{ type: "bookmark", attrs: { title: "招聘" } }] });
    expect(keepLocalVersion(storage, "w", "p", first, 100)).toBe(true);
    expect(keepLocalVersion(storage, "w", "p", "second", 200)).toBe(true);
    writeDraft(storage, "p", "different editor");
    clearMatchingDraft(storage, "p", "stale");
    expect(readDraft(storage, "p")?.payload).toBe("different editor");
    clearMatchingDraft(storage, "p", "different editor");
    expect(readDraft(storage, "p")).toBeNull();
    expect(localVersions(storage, "w", "p", 220)).toEqual([
      { payload: "second", savedAt: 200 }, { payload: first, savedAt: 100 },
    ]);
    expect(localVersions(storage, "w2", "p", 220)).toEqual([]);
    expect(localVersions(storage, "w", "p2", 220)).toEqual([]);
  });

  it("expires old versions without skipping adjacent entries or later saves", () => {
    const storage = memory();
    for (const at of [100, 101, 102, 200]) keepLocalVersion(storage, "w", "p", String(at), at);
    expect(localVersions(storage, "w", "p", 105 + DRAFT_MAX_AGE_MS)).toEqual([{ payload: "200", savedAt: 200 }]);
    expect(storage.length).toBe(2);
  });

  it("requires a readable, byte-identical backup even on silent storage failure", () => {
    const storage = memory();
    writeDraft(storage, "p", "still editing");
    for (const setItem of [
      () => { throw new Error("quota"); },
      () => {},
      (key: string, value: string) => storage.data.set(key, value.replace("kept", "other")),
    ]) expect(keepLocalVersion({ ...storage, setItem }, "w", "p", "kept")).toBe(false);
    expect(readDraft(storage, "p")?.payload).toBe("still editing");
  });

  it("round-trips a draft and clears it", () => {
    const storage = memory();
    writeDraft(storage, "page-1", '{"type":"doc"}', 1000);
    expect(readDraft(storage, "page-1", 2000)).toEqual({
      payload: '{"type":"doc"}',
      savedAt: 1000,
    });
    clearDraft(storage, "page-1");
    expect(readDraft(storage, "page-1", 2000)).toBeNull();
  });

  it("discards malformed and stale drafts", () => {
    const storage = memory();
    storage.setItem(draftKey("bad"), "not json");
    expect(readDraft(storage, "bad")).toBeNull();

    writeDraft(storage, "old", "payload", 1000);
    expect(readDraft(storage, "old", 1000 + DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(storage.getItem(draftKey("old"))).toBeNull();
  });

  it("never throws when storage is unavailable", () => {
    const broken: DraftStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readDraft(broken, "p")).toBeNull();
    expect(() => writeDraft(broken, "p", "{}")).not.toThrow();
    expect(() => clearDraft(broken, "p")).not.toThrow();
  });
});

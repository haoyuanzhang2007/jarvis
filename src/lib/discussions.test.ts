import { describe, it, expect } from "vitest";
import { blockThreads, commentDisplay, fitThreadCards } from "./discussions";
describe("desktop inline comments", () => {
  it("collapses replies and multiple threads on the same block into one count", () => {
    const root = { id: "a", resolved: false, blockId: "p", replies: [1, 2] };
    const groups = blockThreads([
      root,
      { ...root, id: "b", replies: [] },
      { ...root, id: "c", blockId: null },
      { ...root, id: "d", resolved: true },
      { ...root, id: "e", blockId: "x" },
    ]);
    expect(groups.size).toBe(2);
    expect(groups.get("p")?.size).toBe(4);
    expect(groups.get("p")?.records.map((t) => t.id)).toEqual(["a", "b"]);
  });
  it("keeps standalone text reactions out of the written discussion count", () => {
    const note = { id: "note", blockId: "p", body: "✅", replies: [], resolved: false };
    const reacts = { ...note, id: "reaction", body: "" };
    expect(blockThreads([reacts]).size).toBe(0);
    expect(blockThreads([reacts, note], true).get("p")?.records).toEqual([reacts, note]);
    expect(blockThreads([reacts, note]).get("p")).toEqual({ records: [note], size: 1 });
  });
  it("stacks actual measured heights without reducing nearby comments to icons", () => {
    const inputs = [
      { id: "b", top: 120, height: 91.4 },
      { id: "a", top: 110, height: 46.5 },
      { id: "c", top: 198, height: 80 },
    ];
    expect(fitThreadCards(inputs).map((r) => [r.id, r.top])).toEqual([
      ["a", 110],
      ["b", 163],
      ["c", 261],
    ]);
    expect(fitThreadCards(inputs, "b").map((r) => r.top)).toEqual([
      67, 120, 218,
    ]);
    expect(fitThreadCards(inputs, "c").map((r) => r.top)).toEqual([
      47, 100, 198,
    ]);
    expect(inputs[0].id).toBe("b");
    expect(commentDisplay("minimal")).toBe("minimal");
    expect(commentDisplay("bad")).toBe("default");
  });
  it("prefers the reading order of selections on the same line, even for a large open reply", () => {
    const inputs = [
      { id: "last", top: 16, height: 36, order: 12 },
      { id: "first", top: 16, height: 560, order: 7 },
      { id: "end", top: 735, height: 55 },
    ];
    expect(fitThreadCards(inputs, "last").map((r) => [r.id, r.top])).toEqual([
      ["first", 0],
      ["last", 566],
      ["end", 735],
    ]);
    expect(fitThreadCards(inputs, "first").map((r) => r.top)).toEqual([
      16, 582, 735,
    ]);
  });
  it("keeps the first same-line card steady while the next one yields to the reply field", () => {
    const cards = [
      { id: "first", top: 66, height: 138, order: 4 },
      { id: "next", top: 66, height: 74, order: 9 },
    ];
    const before = fitThreadCards(cards, undefined, 10);
    cards[0].height += 41;
    const opened = fitThreadCards(cards, "first", 10, 0, { bottom: 600, height: 600 });
    expect(opened.map(row => row.id)).toEqual(["first", "next"]);
    expect(opened[0].top).toBe(before[0].top);
    expect(opened[1].top).toBe(before[1].top + 41);
  });
  it("leaves space between every adjacent pair when the rail changes size", () => {
    for (let length = 0; length < 35; length++) {
      const items = Array.from({ length }, (_, i) => ({
        id: String(i),
        top: ((i * 117) % 381) - 8,
        height: ((i * i * 13) % 300) + 8,
      }));
      const placed = fitThreadCards(items, String(length >> 1));
      expect(placed.length).toBe(length);
      expect(
        placed.every(
          (r, i) =>
            r.top >= (i ? placed[i - 1].top + placed[i - 1].height + 6 : 0),
        ),
      ).toBe(true);
    }
  });
  it("constrains a long reply in place without changing the order of neighbouring passages", () => {
    const boxes = [
      { id: "a", height: 82, top: 92 },
      { id: "b", height: 59, top: 92 },
      { id: "agent", height: 534, top: 149 },
    ];
    const placed = fitThreadCards(boxes, "agent", 6, -233, {
      bottom: 307,
      height: 541,
    });
    expect(placed.map((r) => r.id)).toEqual(["a", "b", "agent"]);
    expect(placed[2].limit).toBe(387);
    expect(placed[2].top + placed[2].height).toBe(307);
    expect(placed[0].top).toBe(-233);
  });
});

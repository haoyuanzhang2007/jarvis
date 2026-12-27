import { expect, it, describe } from "vitest";
import {
  advanceTableWindow,
  rowOffsets,
  rowParts,
  tableWindow,
  tallRowThreshold,
} from "./table-window";

describe("Virtual table geometry", () => {
  const keys = Array.from({ length: 1000 }, (_, i) => "k" + i);
  const sizes = new Map(
    keys.filter((_, i) => i % 5 === 0).map((k, i) => [k, [36, 74, 170][i % 3]]),
  );
  const offsets = rowOffsets(keys, sizes, 36);
  it("windows the first page of a tall column but leaves the same number of table rows intact", () => {
    const firstPage = rowOffsets(keys.slice(0, 34), new Map(), 126);
    const tall = tableWindow(firstPage, 0, 720, undefined, tallRowThreshold);
    expect(tall.start).toBe(0);
    expect(tall.end).toBeGreaterThanOrEqual(6);
    expect(tall.end).toBeLessThan(20);
    expect(tableWindow(firstPage, 0, 720).end).toBe(34);
  });

  it("keeps short tables in full and preserves height for wraps and offscreen focus", () => {
    expect(tableWindow(offsets.slice(0, 21), 100, 300)).toEqual({
      start: 0,
      end: 20,
    });
    const bounds = tableWindow(offsets, 12000, 12720);
    const items = rowParts(offsets, bounds, [4, 3, 3, -1, 999, 880, 1000]);
    const rows = items.flatMap((part) =>
      part.type === "row" ? [part.index] : [],
    );
    expect(rows.slice(0, 2)).toEqual([3, 4]);
    expect(rows.slice(-2)).toEqual([880, 999]);
    expect(rows.length).toBeLessThan(42);
    expect(
      items.reduce(
        (sum, item) =>
          sum +
          (item.type === "gap"
            ? item.height
            : offsets[item.index + 1] - offsets[item.index]),
        0,
      ),
    ).toBe(offsets.at(-1));
  });
  it("covers every intersecting row across a resize, scrollbar jumps and small wheel ticks", () => {
    let prev;
    for (const top of [
      -2200, -10, 0, 220, 222, 1234, 35000, 29999, 2930, 800, 131, 9, 100000,
    ]) {
      const bottom = top + (top % 6 === 0 ? 1280 : 525);
      const bounds = tableWindow(offsets, top, bottom, prev);
      const list = rowParts(offsets, bounds, []);
      const drawn = new Set(
        list.flatMap((p) => (p.type === "row" ? [p.index] : [])),
      );
      const needed = keys.flatMap((_, i) =>
        offsets[i] < bottom && offsets[i + 1] > top ? [i] : [],
      );
      expect(needed.every((i) => drawn.has(i))).toBe(true);
      expect(drawn.size).toBeLessThan(61);
      prev = bounds;
    }
  });
  it("reuses an overscanned window, clamps after filtering and follows stable ids on sort", () => {
    const prev = tableWindow(offsets, 5862, 6552);
    expect(tableWindow(offsets, 5882, 6572, prev)).toBe(prev);
    const rows = rowParts(offsets.slice(0, 17), prev, [950]);
    expect(rows).toEqual([
      { type: "gap", key: "gap:0", start: 0, end: 16, height: offsets[16] },
    ]);
    expect(
      rowOffsets(
        ["c", "a", "b"],
        new Map([
          ["a", 50],
          ["c", 70],
        ]),
        36,
      ),
    ).toEqual([0, 70, 120, 156]);
  });
});

it("reuses both edge spacers during scroll with or without a pinned row", () => {
  const offsets = Array.from({ length: 201 }, (_, i) => i * 36);
  function spacers(start: number, pins: number[]) {
    const parts = rowParts(offsets, { start, end: start + 37 }, pins);
    return parts.filter(part => part.type === "gap").map(part => part.key);
  }
  expect(spacers(15, [])).toEqual(spacers(30, []));
  expect(spacers(18, [0, 199])).toEqual(spacers(27, [0, 199]));
  const pinned = [4, 7, 167];
  const keys = spacers(18, pinned);
  expect(new Set(keys).size).toBe(5);
  expect(spacers(29, pinned)).toEqual(keys);
});

it("renders the whole visible region on a wheel jump and limits speculative work", () => {
  const offsets = rowOffsets(
    Array.from({ length: 1600 }, (_, i) => String(i)),
    new Map(),
    36,
  );
  let current = { start: 0, end: 24 };
  let before = 0;
  for (const top of [
    -200, 0, 80, 720, 1440, 3600, 5760, 10000, 70, 1000, 50000, 56920, 65000, 0,
    3, 100, 160,
  ]) {
    const direction = top >= before ? 1 : -1;
    let turns = 0;
    do {
      const next = advanceTableWindow(
        offsets,
        top,
        top + 720,
        current,
        direction,
      );
      const bounds = next.window;
      expect(bounds.end - bounds.start).toBeLessThan(62);
      if (!next.exposed) {
        expect(bounds.end - current.end).toBeLessThanOrEqual(4);
        expect(current.start - bounds.start).toBeLessThanOrEqual(4);
      }
      if (top < offsets.at(-1)!) {
        expect(bounds.start * 36).toBeLessThanOrEqual(Math.max(0, top));
        expect(bounds.end * 36).toBeGreaterThanOrEqual(
          Math.min(top + 720, offsets.at(-1)!),
        );
      }
      current = bounds;
      if (!next.more) break;
      expect(++turns).toBeLessThan(8);
    } while (true);
    before = top;
  }
});

it("coalesces small wheel events without dropping exposed rows or keeping a stale filter", () => {
  const offsets = rowOffsets(
    Array.from({ length: 500 }, (_, i) => String(i)),
    new Map(),
    36,
  );
  let range = { start: 0, end: 24 };
  let writes = 0;
  for (let top = 0; top < 5400; top += 10) {
    const next = advanceTableWindow(offsets, top, top + 705, range, 1);
    if (range !== next.window) writes++;
    range = next.window;
    expect(range.start * 36).toBeLessThanOrEqual(top);
    expect(range.end * 36).toBeGreaterThanOrEqual(top + 705);
  }
  expect(writes).toBeLessThan(48);
  const filtered = advanceTableWindow(
    offsets.slice(0, 168),
    5000,
    5705,
    range,
    1,
  );
  expect(filtered.window.end).toBe(167);
  expect(filtered.window.start * 36).toBeLessThanOrEqual(5000);
});

it("warms the next wheel step after jumping to either edge in the opposite direction", () => {
  const offsets = Array.from({ length: 401 }, (_, i) => i * 36);
  for (const start of [true, false]) {
    const top = start ? -220 : 400 * 36 - 720;
    let bounds = { start: 187, end: 223 };
    for (let turn = 0; turn < 8; turn++) {
      const plan = advanceTableWindow(
        offsets,
        top,
        top + 720,
        bounds,
        start ? -1 : 1,
      );
      bounds = plan.window;
      if (!plan.more) break;
    }
    const next = top + (start ? 720 : -720);
    expect(
      advanceTableWindow(offsets, next, next + 720, bounds, start ? 1 : -1)
        .exposed,
    ).toBe(false);
  }
});

it("opens with a bounded first screen and covers an immediate scroll or tall viewport", () => {
  const offsets = rowOffsets(
    Array.from({ length: 500 }, (_, i) => String(i)),
    new Map(),
    36,
  );
  const initial = { start: 0, end: 16 };
  const opening = advanceTableWindow(offsets, -259, 420, initial, 1, true);
  expect(opening.window).toBe(initial);
  expect(opening.more).toBe(false);
  const tall = advanceTableWindow(offsets, -259, 1620, initial, 1, true);
  expect(tall.window.end * 36).toBeGreaterThan(1620);
  const jump = advanceTableWindow(offsets, 540, 1240, initial, 1, true);
  expect(jump.exposed).toBe(true);
  expect(jump.window.start * 36).toBeLessThanOrEqual(540);
  expect(jump.window.end * 36).toBeGreaterThan(1240);
  const wheel = advanceTableWindow(offsets, -210, 469, initial, 1);
  expect(wheel.window.end).toBeGreaterThan(16);
  expect(wheel.more).toBe(true);
});

import { describe, expect, it } from "vitest";
import {
  COMMAND_HEADING_HEIGHT, COMMAND_LIST_PADDING, COMMAND_ROW_HEIGHT,
  commandGroups, commandRows, commandScrollTop,
} from "./command-window";

describe("grouped command list", () => {
  const groups = commandGroups([9, 1000, 12, 8, 3]);
  const height = 463;
  it("keeps the final row above the footer and the first row below its label", () => {
    let scroll = 0;
    for (const active of [0, 9, 510, 1008, 1010, 1031, 1029, 500, 9, 0]) {
      scroll = commandScrollTop(groups, active, scroll, height);
      const group = groups.find(g => active >= g.offset && active < g.offset + g.count)!;
      const y = group.rowTop + (active - group.offset) * COMMAND_ROW_HEIGHT - scroll;
      expect(y).toBeGreaterThanOrEqual(COMMAND_HEADING_HEIGHT);
      expect(y + COMMAND_ROW_HEIGHT).toBeLessThanOrEqual(height - COMMAND_LIST_PADDING);
      expect(commandScrollTop(groups, active, scroll, height)).toBe(scroll);
    }
    expect(scroll).toBe(0);
  });
  it("renders every visible row plus a single pinned descendant after a manual scroll", () => {
    for (const active of [0, 109, 563, 1008, 1031]) {
      for (const top of [0, 233, 12996.5, 35900, 36847]) {
        const mounted = groups.flatMap(group =>
          commandRows(group, { top, height }, active, true)
            .map(index => group.offset + index));
        expect(mounted.filter(index => index === active)).toHaveLength(1);
        expect(mounted).toEqual([...new Set(mounted)].sort((a,b) => a-b));
        expect(mounted.length).toBeLessThan(48);
        for (const group of groups) {
          for (let i = 0; i < group.count; i++) {
            const y = group.rowTop + i * COMMAND_ROW_HEIGHT - top;
            if (y + COMMAND_ROW_HEIGHT > 0 && y < height) expect(mounted).toContain(group.offset + i);
          }
        }
      }
    }
  });
  it("uses the slash menu’s row size across section separators and late groups", () => {
    const sections = commandGroups([13, 6, 180], 33, { padding: 0, heading: 34, gap: 11 });
    expect(sections.map(g => g.rowTop)).toEqual([34, 508, 751]);
    for (const top of [0, 375, 503.5, 731, 1700, 5042, 6390]) {
      const indexes = sections.flatMap(group =>
        commandRows(group, { top, height: 260 }, 0, true, 33).map(i => i + group.offset));
      expect(indexes[0]).toBe(0);
      expect(new Set(indexes).size).toBe(indexes.length);
      for (const group of sections) {
        for (let i = 0; i < group.count; i++) {
          const y = group.rowTop + i * 33 - top;
          if (y + 33 > 0 && y < 260) expect(indexes).toContain(group.offset + i);
        }
      }
    }
  });
  it("handles an empty scope, small groups and an unmeasured viewport", () => {
    expect(commandScrollTop([], 3, 20, 0)).toBe(20);
    expect(commandRows(groups[4], {top:0, height}, 0, false)).toEqual([0,1,2]);
    expect(commandRows(groups[4], {top:0, height:0}, 1030, true)).toEqual([1]);
  });
});

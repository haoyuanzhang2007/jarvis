import { describe, expect, it } from "vitest";
import { moveDivider } from "@/lib/fit-columns";

describe("table dividers", () => {
  it("moves just the adjacent boundary when space permits", () => {
    const widths = [48, 120, 264, 271];
    expect(moveDivider(widths, 2, -32)).toEqual([48, 120, 232, 303]);
    expect(moveDivider(widths, 1, 16.8)).toEqual([48, 137, 247, 271]);
    expect(widths).toEqual([48, 120, 264, 271]);
  });

  it("leaves each column usable, even when the pointer leaves the grid", () => {
    const widths = [48, 120, 264, 271];
    expect(moveDivider(widths, 0, 76)).toEqual([124, 48, 260, 271]);
    expect(moveDivider(widths, 1, -4000)).toEqual([48, 48, 336, 271]);
    for (const i of [0, 1, 2]) {
      for (const dx of [-450, -1, 0, 30, 840]) {
        const moved = moveDivider(widths, i, dx);
        expect(Math.min(...moved)).toBeGreaterThanOrEqual(48);
        expect(moved.reduce((a, b) => a + b)).toBe(703);
        expect(moved.slice(0, i)).toEqual(widths.slice(0, i));
      }
    }
  });

  it("respects the database limits for both sides of a divider", () => {
    expect(moveDivider([180, 120, 220], 0, 80, 80, 800)).toEqual([260, 80, 180]);
    expect(moveDivider([180, 790, 220], 0, -45, 80, 800)).toEqual([135, 800, 255]);
    expect(moveDivider([780, 120, 220], 0, 60, 80, 800)).toEqual([800, 100, 220]);
    expect(moveDivider([160, 800], 1, 90, 80, 800)).toEqual([160, 800]);
  });

  it("allows the outside edge to change the table width", () => {
    expect(moveDivider([51, 75], 1, 80)).toEqual([51, 155]);
    expect(moveDivider([194], 0, -200)).toEqual([48]);
  });
});

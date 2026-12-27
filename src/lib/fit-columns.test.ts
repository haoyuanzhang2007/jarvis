import { describe, expect, it } from "vitest";
import { fitColumns, lineMeasure } from "./fit-columns";

describe("fitting tabular content", () => {
  it("keeps dates readable and shares room between both prose columns", () => {
    const [era, period, development, nature] = fitColumns(703, [43, 118.3, 423, 511]);
    expect(era).toBe(48);
    expect(period).toBe(119);
    expect(development).toBeGreaterThan(period * 2);
    expect(nature).toBeGreaterThan(development);
    expect(era + period + development + nature).toBe(703);
  });

  it("bounds a long unbroken token, respects minimums and redistributes at a maximum", () => {
    expect(fitColumns(800, [])).toEqual([]);
    expect(fitColumns(65, [0, Infinity, NaN])).toEqual([48, 48, 48]);
    expect(fitColumns(199.9, [5, 5, 5])).toEqual([67, 66, 66]);
    expect(fitColumns(760, [110, 395], 80, 400)).toEqual([360, 400]);
    expect(fitColumns(900, [100, 100], 80, 400)).toEqual([400, 400]);
    expect(fitColumns(703, [43, 118, 423, 300000])[2]).toBeGreaterThan(200);
  });

  it("uses the entire integer budget without rounding overflow on narrow or wide screens", () => {
    for (let n = 1; n < 16; n++) {
      const needs = Array.from({ length: n }, (_, i) => ((i + 1) ** 3 % 807) + 0.45);
      for (let width = 300; width < 4000; width += 157) {
        const out = fitColumns(width, needs, 48, 640);
        expect(out.every(px => Number.isInteger(px) && px >= 48 && px <= 640)).toBe(true);
        expect(out.reduce((a, b) => a + b, 0)).toBe(Math.max(n * 48, Math.min(n * 640, width)));
      }
    }
  });

  it("measures the longest visible line and supports CJK text without a browser", () => {
    const measure = lineMeasure(null);
    expect(measure("第一列\r\nx")).toBe(measure("第一列"));
    expect(measure("中文")).toBeGreaterThan(measure("ii"));
  });
});

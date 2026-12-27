import { describe, expect, it } from "vitest";
import { nearestRowY } from "./block-gutter";

describe("document margin row targeting", () => {
  const rows = [
    { top: 90, bottom: 120 },
    { top: 120, bottom: 150 },
    { top: 0, bottom: 0 },
    { top: 182, bottom: 220 },
    { top: 222, bottom: 252 },
  ];
  const at = (y: number) => nearestRowY(rows.length, y, i => rows[i]);
  it("splits heading whitespace regardless of pointer travel direction", () => {
    expect(at(149)).toBe(149);
    expect(at(155)).toBe(147);
    expect(at(165)).toBe(147);
    expect(at(166)).toBe(185);
    expect(at(180)).toBe(185);
    expect(at(182)).toBe(182);
    expect(at(221)).toBe(225);
  });
  it("does not move hits in the title or underneath the final paragraph", () => {
    expect(at(65)).toBe(65);
    expect(at(270)).toBe(270);
    expect(nearestRowY(0, 20, () => rows[0])).toBe(20);
  });
  it("finds a row among thousands with a bounded number of layout reads", () => {
    let reads = 0;
    const y = nearestRowY(10_000, 158_463, i => {
      reads++;
      return { top: 32 * i, bottom: 32 * i + 30 };
    });
    expect(y).toBe(158_467);
    expect(reads).toBeLessThan(16);
  });
});

import { expect, it } from "vitest";
import { createEquationCache, equationLayout } from "./equation-layout";

it("reuses only successful layout, respecting display mode and locale-specific errors", () => {
  const read = createEquationCache();
  const x = read("x", "inline");
  expect(read("x", "inline", true)).toBe(x);
  expect(read("x", "block")).toEqual(equationLayout("x", "block"));
  expect(read("x", "block")).not.toBe(x);
  for (const source of ["", "\\frac{x}{", "\\input{test}", "\\documentclass{article}"]) {
    expect(read(source, "inline")).not.toBe(read(source, "inline"));
    expect(read(source, "inline", true)).toEqual(equationLayout(source, "inline", true));
  }
});

it("bounds rendered markup and evicts the least recently viewed equation", () => {
  const read = createEquationCache(100_000, 2);
  const a = read("a", "inline");
  const b = read("b", "inline");
  expect(read("a", "inline")).toBe(a);
  read("c", "inline");
  expect(read("a", "inline")).toBe(a);
  expect(read("b", "inline")).not.toBe(b);
  const small = createEquationCache(a.html.length);
  expect(small("a", "inline")).not.toBe(small("a", "inline"));
  const one = createEquationCache(a.html.length + b.html.length);
  const old = one("a", "inline");
  one("b", "inline");
  expect(one("a", "inline")).not.toBe(old);
});

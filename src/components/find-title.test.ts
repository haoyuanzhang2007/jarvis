import { expect, it } from "vitest";
import { titleReplacement, TITLE_MATCH } from "./find-title";

const range = (start: number, end: number, blockId = TITLE_MATCH) => ({
  start,
  end,
  blockId,
  snippet: "",
});

it("replaces only title ranges, keeping unicode and body positions separate", () => {
  expect(
    titleReplacement(
      "🧭 词 词",
      [range(3, 4), range(5, 6), range(0, 3, "1")],
      "方向",
    ),
  ).toBe("🧭 方向 方向");
  expect(titleReplacement("abc", [range(0, 2)], "$&")).toBe("$&c");
  expect(titleReplacement("abc", [range(0, 2)], "")).toBe("c");
});

it("rejects stale, overlapping and empty ranges before changing the document", () => {
  for (const ranges of [
    [range(0, 4)],
    [range(1, 1)],
    [range(-1, 2)],
    [range(0, 2), range(1, 3)],
    [range(2, 3), range(0, 1)],
  ]) {
    expect(titleReplacement("abc", ranges, "z")).toBeNull();
  }
});

it("does not let the server truncate a replacement or clear the page's name", () => {
  for (const source of ["", "    ", "x".repeat(501)])
    expect(titleReplacement("x", [range(0, 1)], source)).toBeNull();
  expect(titleReplacement("x", [range(0, 1)], "x".repeat(500))).toHaveLength(
    500,
  );
});
